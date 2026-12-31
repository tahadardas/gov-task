BEGIN;
GRANT EXECUTE ON FUNCTION auth.bind_session(uuid,uuid,uuid) TO rt_identity;
CREATE FUNCTION auth.record_identity_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,auth,core AS $$
DECLARE actor uuid; event text;
BEGIN
 actor=nullif(current_setting('gov.device_id',true),'')::uuid;
 event=TG_TABLE_NAME||CASE WHEN TG_OP='INSERT' THEN '.created' ELSE '.updated' END;
 IF TG_TABLE_NAME='session' THEN
  IF TG_OP='INSERT' THEN actor=NEW.device_id; ELSE IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN event='session.revoked'; END IF; END IF;
 ELSIF TG_TABLE_NAME='device' AND TG_OP='UPDATE' THEN
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN event='device.revoked'; END IF;
 ELSIF TG_TABLE_NAME='app_user' AND TG_OP='UPDATE' THEN
  IF NEW.enabled<>OLD.enabled THEN event=CASE WHEN NEW.enabled THEN 'user.enabled' ELSE 'user.disabled' END;
  ELSIF NEW.failed_logins>OLD.failed_logins THEN event='user.login_failed'; END IF;
 END IF;
 -- Never copy NEW/OLD row JSON: it contains hashes, MFA seeds or credentials.
 INSERT INTO core.audit_event(actor_device,action,entity_type,entity_id) VALUES(actor,event,TG_TABLE_NAME,NEW.id);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION auth.record_identity_event() FROM PUBLIC;
CREATE TRIGGER identity_user_audit AFTER INSERT OR UPDATE ON auth.app_user FOR EACH ROW EXECUTE FUNCTION auth.record_identity_event();
CREATE TRIGGER identity_device_audit AFTER INSERT OR UPDATE ON auth.device FOR EACH ROW EXECUTE FUNCTION auth.record_identity_event();
CREATE TRIGGER identity_session_audit AFTER INSERT OR UPDATE ON auth.session FOR EACH ROW EXECUTE FUNCTION auth.record_identity_event();
INSERT INTO core.schema_version(version) VALUES(12);
COMMIT;
