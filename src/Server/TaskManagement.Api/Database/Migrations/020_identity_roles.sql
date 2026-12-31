BEGIN;
ALTER TABLE core.task_member ALTER CONSTRAINT member_task_owner_fk DEFERRABLE INITIALLY IMMEDIATE;
CREATE FUNCTION core.transfer_owner(task_in uuid,owner_in uuid,revision_in bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
DECLARE actor uuid; old_owner uuid; old_revision bigint; target uuid; chat_right boolean; money_right text;
BEGIN
 actor=auth.user_id();
 SELECT t.owner_id,t.revision INTO old_owner,old_revision FROM core.task t WHERE t.id=task_in FOR UPDATE;
 IF old_revision IS NULL THEN RAISE EXCEPTION 'task not found' USING ERRCODE='22023'; END IF;
 IF actor IS NULL OR NOT coalesce(auth.has_permission('task.metadata.all') OR old_owner=actor AND auth.has_permission('task.assign'),false)
 THEN RAISE EXCEPTION 'owner transfer forbidden' USING ERRCODE='42501'; END IF;
 IF old_revision<>revision_in THEN RAISE EXCEPTION 'owner transfer revision conflict' USING ERRCODE='40001'; END IF;
 IF owner_in IS NULL OR owner_in=old_owner OR owner_in='00000000-0000-0000-0000-000000000000' THEN RAISE EXCEPTION 'invalid owner transfer' USING ERRCODE='22023'; END IF;
 SELECT u.id INTO target FROM auth.app_user u WHERE u.id=owner_in AND u.enabled AND u.role IN('principal','manager') FOR UPDATE;
 IF target IS NULL THEN RAISE EXCEPTION 'new owner must be active principal/manager' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=task_in AND c.epoch>0 AND NOT EXISTS(
  SELECT 1 FROM core.channel_device cd JOIN auth.device d ON d.id=cd.device_id
  WHERE cd.task_id=c.task_id AND cd.channel=c.kind AND cd.removed_at IS NULL AND d.user_id=owner_in
  AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL AND d.mls_credential IS NOT NULL AND d.requested_mls_public_key IS NOT NULL
  AND d.mls_admin AND d.mls_expires_at>now() AND (c.kind<>'RESTRICTED' OR d.managed)))
 THEN RAISE EXCEPTION 'new owner needs existing admin crypto membership in every initialized channel' USING ERRCODE='42501'; END IF;
 SELECT coalesce(bool_or(cd.channel='CHAT'),false),CASE WHEN coalesce(bool_or(cd.channel='FINANCE' AND cd.can_write),false) THEN 'write'
  WHEN coalesce(bool_or(cd.channel='FINANCE'),false) THEN 'read' ELSE 'none' END INTO chat_right,money_right
 FROM core.channel_device cd JOIN auth.device d ON d.id=cd.device_id WHERE cd.task_id=task_in AND cd.removed_at IS NULL
 AND d.user_id=old_owner AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL AND d.mls_credential IS NOT NULL AND d.mls_expires_at>now();
 SET CONSTRAINTS member_task_owner_fk DEFERRED;
 UPDATE core.task SET owner_id=owner_in,revision=revision+1,changed_at=now() WHERE id=task_in;
 UPDATE core.task_member SET owner_id=owner_in WHERE task_id=task_in;
 -- A former owner's actual crypto membership may need a metadata participant
 -- row to remain usable. Never create a channel member or preserve implicit
 -- owner-only approval powers; money rights derive solely from existing CDs.
 IF EXISTS(SELECT 1 FROM core.channel_device cd JOIN auth.device d ON d.id=cd.device_id WHERE cd.task_id=task_in AND cd.removed_at IS NULL
  AND d.user_id=old_owner AND d.revoked_at IS NULL AND d.mls_credential IS NOT NULL AND d.mls_expires_at>now()) THEN
  INSERT INTO core.task_member(task_id,person_id,owner_id,lead,chat,money_access)
  VALUES(task_in,old_owner,owner_in,false,chat_right,money_right)
  ON CONFLICT(task_id,person_id) DO UPDATE SET owner_id=EXCLUDED.owner_id,removed_at=NULL,
   lead=CASE WHEN core.task_member.removed_at IS NULL THEN core.task_member.lead ELSE false END,
   chat=EXCLUDED.chat,money_access=EXCLUDED.money_access;
 ELSE
  UPDATE core.task_member SET money_access='none' WHERE task_id=task_in AND person_id=old_owner;
 END IF;
 SET CONSTRAINTS member_task_owner_fk IMMEDIATE;
 INSERT INTO core.audit_event(actor_device,action,entity_type,entity_id,context)
 VALUES(auth.device_id(),'task.owner_transferred','task',task_in,jsonb_build_object('oldOwnerId',old_owner,'newOwnerId',owner_in,'revision',old_revision+1));
 RETURN old_revision+1;
END $$;
REVOKE ALL ON FUNCTION core.transfer_owner(uuid,uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.transfer_owner(uuid,uuid,bigint) TO rt_api;
-- Direct runtime UPDATE must not bypass the transfer's crypto/permission/FK checks.
CREATE FUNCTION core.guard_owner_transfer() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,core AS $$
BEGIN
 IF NEW.owner_id IS DISTINCT FROM OLD.owner_id AND current_user IS DISTINCT FROM
  (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid='core.transfer_owner(uuid,uuid,bigint)'::regprocedure)
 THEN RAISE EXCEPTION 'use secure owner transfer' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.guard_owner_transfer() FROM PUBLIC;
CREATE TRIGGER secure_owner_transfer BEFORE UPDATE OF owner_id ON core.task FOR EACH ROW EXECUTE FUNCTION core.guard_owner_transfer();
CREATE FUNCTION auth.apply_common_role_change(user_in uuid,role_in text,revision_in bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,auth,core AS $$
DECLARE actor uuid; old_role text; old_revision bigint;
BEGIN
 actor=auth.user_id();
 IF actor IS NULL OR actor=user_in OR NOT EXISTS(SELECT 1 FROM auth.app_user u WHERE u.id=actor AND u.enabled AND u.role='principal')
 THEN RAISE EXCEPTION 'principal other-user role change required' USING ERRCODE='42501'; END IF;
 SELECT u.role,u.revision INTO old_role,old_revision FROM auth.app_user u WHERE u.id=user_in AND u.enabled FOR UPDATE;
 IF old_role NOT IN('employee','technical','manager') OR role_in NOT IN('employee','technical','manager') OR old_role=role_in OR old_role IS NULL OR role_in IS NULL
 THEN RAISE EXCEPTION 'principal governance or unsupported role change' USING ERRCODE='42501'; END IF;
 IF old_revision<>revision_in THEN RAISE EXCEPTION 'role revision conflict' USING ERRCODE='40001'; END IF;
 IF role_in<>'manager' THEN
  IF EXISTS(SELECT 1 FROM core.task WHERE owner_id=user_in) THEN RAISE EXCEPTION 'owned tasks require secure transfer' USING ERRCODE='42501'; END IF;
  IF EXISTS(SELECT 1 FROM auth.device d WHERE d.user_id=user_in AND d.mls_credential IS NOT NULL AND
   (d.revoked_at IS NULL OR NOT EXISTS(SELECT 1 FROM auth.organisation o WHERE d.id=ANY(o.revoked_devices))))
  THEN RAISE EXCEPTION 'signed revocations required' USING ERRCODE='42501'; END IF;
  UPDATE auth.device SET revoked_at=coalesce(revoked_at,now()),mls_admin=false WHERE user_id=user_in;
  UPDATE core.channel SET frozen=true WHERE (task_id,kind) IN(SELECT cd.task_id,cd.channel FROM core.channel_device cd JOIN auth.device d ON d.id=cd.device_id WHERE d.user_id=user_in AND cd.removed_at IS NULL);
  UPDATE core.channel_device SET removed_at=now() WHERE device_id IN(SELECT id FROM auth.device WHERE user_id=user_in) AND removed_at IS NULL;
 ELSE
  UPDATE auth.device SET mls_admin=false WHERE user_id=user_in;
  -- Clearing money grants must not leave stale FINANCE writers/readers behind.
  UPDATE core.channel SET frozen=true WHERE kind='FINANCE' AND task_id IN(SELECT cd.task_id FROM core.channel_device cd JOIN auth.device d ON d.id=cd.device_id WHERE d.user_id=user_in AND cd.channel='FINANCE' AND cd.removed_at IS NULL);
  UPDATE core.channel_device SET removed_at=now() WHERE channel='FINANCE' AND device_id IN(SELECT id FROM auth.device WHERE user_id=user_in) AND removed_at IS NULL;
 END IF;
 DELETE FROM auth.user_permission WHERE user_id=user_in;
 UPDATE core.task_member SET money_access='none' WHERE person_id=user_in;
 UPDATE auth.refresh_family SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=user_in;
 UPDATE auth.session SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=user_in;
 UPDATE auth.app_user SET role=role_in,revision=revision+1 WHERE id=user_in;
 INSERT INTO core.audit_event(actor_device,action,entity_type,entity_id,context)
 VALUES(auth.device_id(),'user.role_changed','user',user_in,jsonb_build_object('oldRole',old_role,'newRole',role_in,'revision',old_revision+1));
 RETURN old_revision+1;
END $$;
REVOKE ALL ON FUNCTION auth.apply_common_role_change(uuid,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.apply_common_role_change(uuid,text,bigint) TO rt_identity;
CREATE FUNCTION auth.has_owned_tasks(user_in uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,auth,core AS $$
 SELECT EXISTS(SELECT 1 FROM core.task WHERE owner_id=user_in)
 WHERE EXISTS(SELECT 1 FROM auth.app_user WHERE id=auth.user_id() AND role='principal' AND enabled)
$$;
REVOKE ALL ON FUNCTION auth.has_owned_tasks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.has_owned_tasks(uuid) TO rt_identity;
CREATE FUNCTION auth.governance_blocks_revocation(devices_in uuid[],user_in uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
 SELECT EXISTS(SELECT 1 FROM auth.app_user u WHERE u.enabled AND u.role='principal' AND EXISTS(
 SELECT 1 FROM auth.device d WHERE d.user_id=u.id AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL))
 AND NOT EXISTS(SELECT 1 FROM auth.app_user u WHERE u.enabled AND u.role='principal' AND u.id IS DISTINCT FROM user_in AND EXISTS(
 SELECT 1 FROM auth.device d WHERE d.user_id=u.id AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL AND NOT d.id=ANY(devices_in)))
$$;
REVOKE ALL ON FUNCTION auth.governance_blocks_revocation(uuid[],uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.governance_blocks_revocation(uuid[],uuid) TO rt_identity;
-- Root custody/rotation is deliberately not modelled by a checkbox. Until a
-- dedicated governance workflow exists, principal device/account revocations
-- fail closed even when another principal could still authenticate.
CREATE FUNCTION auth.principal_governance_targeted(devices_in uuid[],user_in uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
 SELECT EXISTS(SELECT 1 FROM auth.app_user u WHERE u.role='principal' AND (u.id=user_in OR EXISTS(
 SELECT 1 FROM auth.device d WHERE d.user_id=u.id AND d.revoked_at IS NULL AND d.id=ANY(devices_in))))
$$;
REVOKE ALL ON FUNCTION auth.principal_governance_targeted(uuid[],uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.principal_governance_targeted(uuid[],uuid) TO rt_identity;
INSERT INTO core.schema_version(version) VALUES(20);
COMMIT;
