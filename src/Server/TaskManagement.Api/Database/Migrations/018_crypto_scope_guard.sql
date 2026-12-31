BEGIN;
-- Reinstall the critical context boundary here as well: deployments which
-- already applied an earlier015 must receive the hardening without rewriting it.
CREATE OR REPLACE FUNCTION auth.user_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
 SELECT s.user_id FROM auth.session s JOIN auth.app_user u ON u.id=s.user_id
 JOIN auth.device d ON d.id=s.device_id AND d.user_id=s.user_id
 WHERE s.id=nullif(current_setting('gov.session_id',true),'')::uuid
 AND s.user_id=nullif(current_setting('gov.user_id',true),'')::uuid
 AND s.device_id=nullif(current_setting('gov.device_id',true),'')::uuid
 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.enabled AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL
$$;
CREATE OR REPLACE FUNCTION auth.device_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
 SELECT s.device_id FROM auth.session s JOIN auth.app_user u ON u.id=s.user_id
 JOIN auth.device d ON d.id=s.device_id AND d.user_id=s.user_id
 WHERE s.id=nullif(current_setting('gov.session_id',true),'')::uuid
 AND s.user_id=nullif(current_setting('gov.user_id',true),'')::uuid
 AND s.device_id=nullif(current_setting('gov.device_id',true),'')::uuid
 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.enabled AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION auth.user_id(),auth.device_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.user_id(),auth.device_id() TO rt_api,rt_identity,rt_scheduler;
CREATE OR REPLACE FUNCTION auth.has_permission(code_in text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
 SELECT EXISTS(SELECT 1 FROM auth.app_user u WHERE u.id=(SELECT auth.user_id()) AND
 (u.role='principal' AND code_in IN('task.metadata.all','users.manage','devices.manage','reports.read','reports.export','audit.read','task.create','task.edit','task.assign','task.transition','finance.manage','crypto.manage')
 OR (u.role='manager' OR u.role='technical' AND code_in='audit.read') AND EXISTS(SELECT 1 FROM auth.user_permission p WHERE p.user_id=u.id AND p.code=code_in)))
$$;
REVOKE ALL ON FUNCTION auth.has_permission(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.has_permission(text) TO rt_api,rt_identity;
DROP POLICY task_read ON core.task;
CREATE POLICY task_read ON core.task FOR SELECT TO rt_api USING((SELECT auth.has_permission('task.metadata.all')) OR owner_id=(SELECT auth.user_id())
 OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=id AND m.person_id=(SELECT auth.user_id()) AND m.removed_at IS NULL));
DROP POLICY task_insert ON core.task;
CREATE POLICY task_insert ON core.task FOR INSERT TO rt_api WITH CHECK(owner_id=(SELECT auth.user_id()) AND (SELECT auth.has_permission('task.create')));
DROP POLICY member_read ON core.task_member;
CREATE POLICY member_read ON core.task_member FOR SELECT TO rt_api USING(person_id=(SELECT auth.user_id()) OR owner_id=(SELECT auth.user_id()) OR (SELECT auth.has_permission('task.metadata.all')));
DROP POLICY member_insert ON core.task_member;
CREATE POLICY member_insert ON core.task_member FOR INSERT TO rt_api WITH CHECK(owner_id=(SELECT auth.user_id()) AND (SELECT auth.has_permission('task.assign')));
DROP POLICY channel_device_read ON core.channel_device;
CREATE POLICY channel_device_read ON core.channel_device FOR SELECT TO rt_api USING(device_id=(SELECT auth.device_id()) AND removed_at IS NULL);
DROP POLICY channel_read ON core.channel;
CREATE POLICY channel_read ON core.channel FOR SELECT TO rt_api USING((SELECT auth.crypto_device_valid()) AND EXISTS(SELECT 1 FROM core.channel_device d
 WHERE d.task_id=channel.task_id AND d.channel=kind AND d.device_id=(SELECT auth.device_id()) AND d.removed_at IS NULL));
ALTER TABLE auth.device ADD COLUMN mls_admin boolean NOT NULL DEFAULT false;
-- Backfill only the previously verified, expiring certificate records. Invalid
-- legacy transport bytes remain non-admin and must be explicitly re-enrolled.
DO $$ DECLARE d record; body jsonb; BEGIN
 FOR d IN SELECT id,mls_credential FROM auth.device WHERE mls_credential IS NOT NULL AND mls_expires_at IS NOT NULL LOOP
  BEGIN
   body=convert_from(decode(convert_from(d.mls_credential,'UTF8')::jsonb->>'p','base64'),'UTF8')::jsonb;
   UPDATE auth.device SET mls_admin=coalesce((body->>'admin')::boolean,false) WHERE id=d.id;
  EXCEPTION WHEN invalid_text_representation OR character_not_in_repertoire OR invalid_parameter_value THEN NULL;
  END;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION core.apply_membership(task uuid,kind_in text,base bigint,update_in uuid,devices uuid[],writes uuid[],commit_in bytea,welcome_in bytea) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
DECLARE caller uuid; current_epoch bigint;
BEGIN
 caller=auth.device_id();
 IF NOT auth.has_permission('crypto.manage') OR NOT auth.crypto_device_valid()
 OR NOT EXISTS(SELECT 1 FROM auth.device d JOIN auth.app_user u ON u.id=d.user_id
 WHERE d.id=caller AND d.mls_admin AND u.id=auth.user_id() AND u.role IN('principal','manager'))
 OR NOT EXISTS(SELECT 1 FROM core.task t WHERE t.id=task AND t.owner_id=auth.user_id())
 THEN RAISE EXCEPTION 'crypto owner/admin permission required' USING ERRCODE='42501'; END IF;
 SELECT c.epoch INTO current_epoch FROM core.channel c WHERE c.task_id=task AND c.kind=kind_in FOR UPDATE;
 IF current_epoch=0 AND NOT caller=ANY(devices) THEN RAISE EXCEPTION 'genesis must explicitly enroll caller' USING ERRCODE='42501'; END IF;
 IF current_epoch>0 AND NOT EXISTS(SELECT 1 FROM core.channel_device cd WHERE cd.task_id=task AND cd.channel=kind_in AND cd.device_id=caller AND cd.removed_at IS NULL)
 THEN RAISE EXCEPTION 'existing crypto membership required' USING ERRCODE='42501'; END IF;
 RETURN core.apply_membership_enrolled(task,kind_in,base,update_in,devices,writes,commit_in,welcome_in);
END $$;
ALTER FUNCTION core.apply_membership(uuid,text,bigint,uuid,uuid[],uuid[],bytea,bytea) SET plpgsql.variable_conflict='use_variable';
-- Enforce financial capabilities and immutable data even for direct runtime DML.
CREATE FUNCTION core.guard_expense_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
DECLARE actor uuid; device uuid; may_write boolean; may_approve boolean; allowed boolean;
BEGIN
 actor=auth.user_id();device=auth.device_id();
 SELECT cd.can_write INTO may_write FROM core.channel_device cd JOIN core.channel c ON c.task_id=cd.task_id AND c.kind=cd.channel
 WHERE cd.task_id=NEW.task_id AND cd.channel='FINANCE' AND cd.device_id=device AND cd.removed_at IS NULL AND NOT c.frozen;
 IF actor IS NULL OR may_write IS NULL OR NOT auth.crypto_device_valid() THEN RAISE EXCEPTION 'finance membership missing' USING ERRCODE='42501'; END IF;
 IF TG_OP='INSERT' THEN
  IF NOT may_write OR NEW.submitted_by<>actor OR NEW.state<>'draft' OR NEW.revision<>1 OR NEW.approved_by IS NOT NULL OR NEW.created_at IS DISTINCT FROM now()
  OR NOT EXISTS(SELECT 1 FROM core.packet p JOIN core.channel c ON c.task_id=p.task_id AND c.kind=p.channel
    WHERE p.task_id=NEW.task_id AND p.channel='FINANCE' AND p.idempotency_key=NEW.id AND p.sender_device=device AND p.epoch=c.epoch AND p.sealed_payload=NEW.sealed_details)
  THEN RAISE EXCEPTION 'expense must bind own current-epoch ciphertext packet' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 IF (NEW.id,NEW.task_id,NEW.submitted_by,NEW.sealed_details,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.task_id,OLD.submitted_by,OLD.sealed_details,OLD.created_at)
 OR NEW.revision<>OLD.revision+1 OR (NEW.state<>'approved' AND NEW.approved_by IS DISTINCT FROM OLD.approved_by)
 OR (NEW.state='approved' AND NEW.approved_by IS DISTINCT FROM actor)
 THEN RAISE EXCEPTION 'expense immutable fields or revision' USING ERRCODE='42501'; END IF;
 may_approve=actor<>OLD.submitted_by AND EXISTS(SELECT 1 FROM auth.app_user u WHERE u.id=actor AND u.role IN('principal','manager'))
 AND (EXISTS(SELECT 1 FROM core.task t WHERE t.id=NEW.task_id AND t.owner_id=actor)
 OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=NEW.task_id AND m.person_id=actor AND m.money_access='approve' AND m.removed_at IS NULL));
 allowed=CASE
 WHEN OLD.state='draft' AND NEW.state IN('submitted','cancelled') THEN actor=OLD.submitted_by AND may_write
 WHEN OLD.state='submitted' AND NEW.state IN('approved','rejected') THEN may_approve
 WHEN OLD.state='approved' AND NEW.state='paid' THEN may_approve
 WHEN OLD.state IN('approved','paid') AND NEW.state='cancelled' THEN may_approve
 ELSE false END;
 IF NOT allowed THEN RAISE EXCEPTION 'expense transition forbidden' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.guard_expense_write() FROM PUBLIC;
CREATE TRIGGER expense_write_guard BEFORE INSERT OR UPDATE ON core.expense FOR EACH ROW EXECUTE FUNCTION core.guard_expense_write();
CREATE FUNCTION core.guard_expense_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
BEGIN
 IF NEW.actor_id IS DISTINCT FROM auth.user_id() OR NEW.revision<2 OR NEW.from_state=NEW.to_state OR NEW.id=NEW.expense_id
 OR NOT EXISTS(SELECT 1 FROM core.expense e WHERE e.id=NEW.expense_id AND e.revision=NEW.revision AND e.state=NEW.to_state)
 OR NEW.created_at IS DISTINCT FROM now() THEN RAISE EXCEPTION 'event must match actor and expense revision' USING ERRCODE='42501'; END IF;
 IF NEW.sealed_reason IS NOT NULL AND NOT EXISTS(SELECT 1 FROM core.packet p JOIN core.expense e ON e.task_id=p.task_id JOIN core.channel c ON c.task_id=p.task_id AND c.kind=p.channel
 WHERE e.id=NEW.expense_id AND p.channel='FINANCE' AND p.idempotency_key=NEW.id AND p.sender_device=auth.device_id() AND p.sealed_payload=NEW.sealed_reason AND p.epoch=c.epoch AND p.created_at=now())
 THEN RAISE EXCEPTION 'event ciphertext packet missing' USING ERRCODE='42501'; END IF;
 IF NEW.sealed_reason IS NULL AND NOT EXISTS(SELECT 1 FROM core.channel_device cd JOIN core.expense e ON e.task_id=cd.task_id
 WHERE e.id=NEW.expense_id AND cd.channel='FINANCE' AND cd.device_id=auth.device_id() AND cd.can_write AND cd.removed_at IS NULL)
 THEN RAISE EXCEPTION 'encrypted decision proof required for read-only approver' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.guard_expense_event() FROM PUBLIC;
CREATE TRIGGER expense_event_guard BEFORE INSERT ON core.expense_event FOR EACH ROW EXECUTE FUNCTION core.guard_expense_event();
CREATE FUNCTION core.require_expense_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM core.expense_event e WHERE e.expense_id=NEW.id AND e.revision=NEW.revision
 AND e.actor_id=auth.user_id() AND e.from_state=OLD.state AND e.to_state=NEW.state
 AND (NEW.state NOT IN('rejected','cancelled') OR e.sealed_reason IS NOT NULL))
 THEN RAISE EXCEPTION 'immutable matching expense event required' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION core.require_expense_event() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER expense_event_required AFTER UPDATE ON core.expense DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION core.require_expense_event();
INSERT INTO core.schema_version(version) VALUES(18);
COMMIT;
