BEGIN;
CREATE TABLE auth.user_permission (
 code text NOT NULL CHECK(code IN('users.manage','devices.manage','reports.read','reports.export','audit.read','task.create','task.edit','task.assign','task.transition','finance.manage','crypto.manage')),
 user_id uuid NOT NULL REFERENCES auth.app_user(id), granted_by uuid NOT NULL REFERENCES auth.app_user(id), PRIMARY KEY(user_id,code)
);
ALTER TABLE auth.user_permission ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.user_permission FORCE ROW LEVEL SECURITY;
CREATE POLICY identity_service ON auth.user_permission TO rt_identity USING(true) WITH CHECK(true);
CREATE POLICY backup_read ON auth.user_permission FOR SELECT TO rt_backup USING(true);
GRANT SELECT,INSERT,DELETE ON auth.user_permission TO rt_identity;
GRANT SELECT ON auth.user_permission TO rt_backup;
CREATE FUNCTION auth.audit_permission_change(user_in uuid) RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$ INSERT INTO core.audit_event(actor_device,action,entity_type,entity_id) VALUES(auth.device_id(),'user.permissions_changed','user',user_in) $$;
REVOKE ALL ON FUNCTION auth.audit_permission_change(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.audit_permission_change(uuid) TO rt_identity;
-- Approval is distinct from arbitrary FINANCE writing. Owners retain their explicit owner capability.
CREATE OR REPLACE FUNCTION core.enforce_finance_writer() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
BEGIN
 IF NEW.channel='FINANCE' AND NEW.can_write AND NEW.removed_at IS NULL AND NOT EXISTS(
 SELECT 1 FROM auth.device d JOIN core.task t ON t.id=NEW.task_id WHERE d.id=NEW.device_id AND
 (d.user_id=t.owner_id OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=t.id AND m.person_id=d.user_id AND m.removed_at IS NULL AND m.money_access='write'))
 ) THEN RAISE EXCEPTION 'financial write permission missing' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TABLE auth.refresh_family (
 id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.app_user(id),device_id uuid NOT NULL,
 client text NOT NULL CHECK(client IN('web','android')),expires_at timestamptz NOT NULL,revoked_at timestamptz,
 FOREIGN KEY(device_id,user_id) REFERENCES auth.device(id,user_id)
);
CREATE TABLE auth.refresh_token (
 hash bytea PRIMARY KEY CHECK(octet_length(hash)=32),family_id uuid NOT NULL REFERENCES auth.refresh_family(id),
 expires_at timestamptz NOT NULL,consumed_at timestamptz,revoked_at timestamptz
);
ALTER TABLE auth.session ADD COLUMN refresh_family_id uuid REFERENCES auth.refresh_family(id);
CREATE INDEX refresh_family_user_live ON auth.refresh_family(user_id) WHERE revoked_at IS NULL;
CREATE INDEX refresh_family_device_live ON auth.refresh_family(device_id) WHERE revoked_at IS NULL;
CREATE INDEX refresh_token_family ON auth.refresh_token(family_id);
CREATE INDEX session_refresh_family_live ON auth.session(refresh_family_id) WHERE revoked_at IS NULL;
ALTER TABLE auth.refresh_family ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.refresh_family FORCE ROW LEVEL SECURITY;
ALTER TABLE auth.refresh_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.refresh_token FORCE ROW LEVEL SECURITY;
CREATE POLICY identity_service ON auth.refresh_family TO rt_identity USING(true) WITH CHECK(true);
CREATE POLICY identity_service ON auth.refresh_token TO rt_identity USING(true) WITH CHECK(true);
CREATE POLICY backup_read ON auth.refresh_family FOR SELECT TO rt_backup USING(true);
CREATE POLICY backup_read ON auth.refresh_token FOR SELECT TO rt_backup USING(true);
GRANT SELECT,INSERT,UPDATE ON auth.refresh_family,auth.refresh_token TO rt_identity;
GRANT SELECT ON auth.refresh_family,auth.refresh_token TO rt_backup;
CREATE FUNCTION auth.invalidate_refresh() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,auth AS $$
BEGIN
 IF TG_TABLE_NAME='refresh_family' THEN
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
   UPDATE auth.refresh_token SET revoked_at=NEW.revoked_at WHERE family_id=NEW.id AND revoked_at IS NULL;
   UPDATE auth.session SET revoked_at=NEW.revoked_at WHERE refresh_family_id=NEW.id AND revoked_at IS NULL;
  END IF;
 ELSIF TG_TABLE_NAME='session' THEN
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN UPDATE auth.refresh_family SET revoked_at=NEW.revoked_at WHERE id=NEW.refresh_family_id AND revoked_at IS NULL; END IF;
 ELSIF TG_TABLE_NAME='device' THEN
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN UPDATE auth.refresh_family SET revoked_at=NEW.revoked_at WHERE device_id=NEW.id AND revoked_at IS NULL; END IF;
 ELSIF TG_TABLE_NAME='app_user' THEN
  IF NOT NEW.enabled OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN UPDATE auth.refresh_family SET revoked_at=now() WHERE user_id=NEW.id AND revoked_at IS NULL; END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION auth.invalidate_refresh() FROM PUBLIC;
CREATE TRIGGER refresh_family_revoke AFTER UPDATE ON auth.refresh_family FOR EACH ROW EXECUTE FUNCTION auth.invalidate_refresh();
CREATE TRIGGER session_refresh_revoke AFTER UPDATE ON auth.session FOR EACH ROW EXECUTE FUNCTION auth.invalidate_refresh();
CREATE TRIGGER device_refresh_revoke AFTER UPDATE ON auth.device FOR EACH ROW EXECUTE FUNCTION auth.invalidate_refresh();
CREATE TRIGGER user_refresh_revoke AFTER UPDATE ON auth.app_user FOR EACH ROW EXECUTE FUNCTION auth.invalidate_refresh();
-- GUCs carry a proposed tuple, never identity or role authority. A runtime DB
-- credential holder can change them, so each getter independently validates
-- the exact live tuple through the migration-owner SECURITY DEFINER boundary.
CREATE OR REPLACE FUNCTION auth.user_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
 SELECT s.user_id FROM auth.session s JOIN auth.app_user u ON u.id=s.user_id
 JOIN auth.device d ON d.id=s.device_id AND d.user_id=s.user_id
 WHERE s.id=nullif(current_setting('gov.session_id',true),'')::uuid
 AND s.user_id=nullif(current_setting('gov.user_id',true),'')::uuid
 AND s.device_id=nullif(current_setting('gov.device_id',true),'')::uuid
 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.enabled
 AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL
$$;
CREATE OR REPLACE FUNCTION auth.device_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
 SELECT s.device_id FROM auth.session s JOIN auth.app_user u ON u.id=s.user_id
 JOIN auth.device d ON d.id=s.device_id AND d.user_id=s.user_id
 WHERE s.id=nullif(current_setting('gov.session_id',true),'')::uuid
 AND s.user_id=nullif(current_setting('gov.user_id',true),'')::uuid
 AND s.device_id=nullif(current_setting('gov.device_id',true),'')::uuid
 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.enabled
 AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL
$$;
REVOKE ALL ON FUNCTION auth.user_id(),auth.device_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.user_id(),auth.device_id() TO rt_api,rt_identity,rt_scheduler;
CREATE FUNCTION auth.has_permission(code_in text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
 SELECT EXISTS(SELECT 1 FROM auth.app_user u WHERE u.id=(SELECT auth.user_id()) AND
 (u.role='principal' AND code_in IN('task.metadata.all','users.manage','devices.manage','reports.read','reports.export','audit.read','task.create','task.edit','task.assign','task.transition','finance.manage','crypto.manage')
 OR (u.role='manager' OR u.role='technical' AND code_in='audit.read') AND EXISTS(
 SELECT 1 FROM auth.user_permission p WHERE p.user_id=u.id AND p.code=code_in)))
$$;
REVOKE ALL ON FUNCTION auth.has_permission(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.has_permission(text) TO rt_api,rt_identity;
DROP POLICY task_read ON core.task;
CREATE POLICY task_read ON core.task FOR SELECT TO rt_api USING(
 (SELECT auth.has_permission('task.metadata.all')) OR owner_id=(SELECT auth.user_id())
 OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=id AND m.person_id=(SELECT auth.user_id()) AND m.removed_at IS NULL));
DROP POLICY task_insert ON core.task;
CREATE POLICY task_insert ON core.task FOR INSERT TO rt_api WITH CHECK(
 owner_id=(SELECT auth.user_id()) AND (SELECT auth.has_permission('task.create')));
DROP POLICY member_read ON core.task_member;
CREATE POLICY member_read ON core.task_member FOR SELECT TO rt_api USING(
 person_id=(SELECT auth.user_id()) OR owner_id=(SELECT auth.user_id()) OR (SELECT auth.has_permission('task.metadata.all')));
-- The existing composite FK (task_id,owner_id)->task(id,owner_id) already
-- enforces task ownership. Avoid a task/member policy cycle on INSERT.
DROP POLICY member_insert ON core.task_member;
CREATE POLICY member_insert ON core.task_member FOR INSERT TO rt_api WITH CHECK(
 owner_id=(SELECT auth.user_id()) AND (SELECT auth.has_permission('task.assign')));
DROP POLICY channel_device_read ON core.channel_device;
CREATE POLICY channel_device_read ON core.channel_device FOR SELECT TO rt_api USING(
 device_id=(SELECT auth.device_id()) AND removed_at IS NULL);
-- auth.crypto_device_valid itself uses the hardened device getter; this remains
-- crypto membership, never principal metadata privilege.
DROP POLICY channel_read ON core.channel;
CREATE POLICY channel_read ON core.channel FOR SELECT TO rt_api USING(
 (SELECT auth.crypto_device_valid()) AND EXISTS(SELECT 1 FROM core.channel_device d
 WHERE d.task_id=channel.task_id AND d.channel=kind AND d.device_id=(SELECT auth.device_id()) AND d.removed_at IS NULL));
INSERT INTO core.schema_version(version) VALUES(15);
COMMIT;
