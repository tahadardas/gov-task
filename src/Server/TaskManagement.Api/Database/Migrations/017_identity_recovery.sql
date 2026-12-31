BEGIN;
CREATE TABLE auth.mfa_pending (
 id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.app_user(id),device_id uuid NOT NULL,
 protected_seed text,expires_at timestamptz NOT NULL,consumed_at timestamptz,revoked_at timestamptz,
 FOREIGN KEY(device_id,user_id) REFERENCES auth.device(id,user_id)
);
CREATE TABLE auth.mfa_backup_code (
 id uuid PRIMARY KEY,user_id uuid NOT NULL REFERENCES auth.app_user(id),hash bytea NOT NULL UNIQUE CHECK(octet_length(hash)=32),
 consumed_at timestamptz,revoked_at timestamptz
);
CREATE INDEX mfa_backup_user ON auth.mfa_backup_code(user_id);
CREATE TABLE auth.recovery_ticket (
 id uuid PRIMARY KEY,hash bytea NOT NULL UNIQUE CHECK(octet_length(hash)=32),user_id uuid NOT NULL REFERENCES auth.app_user(id),
 device_id uuid NOT NULL,public_key bytea NOT NULL CHECK(octet_length(public_key) BETWEEN 32 AND 16384),
 issued_by uuid NOT NULL REFERENCES auth.app_user(id),expires_at timestamptz NOT NULL,consumed_at timestamptz,revoked_at timestamptz
);
CREATE INDEX recovery_ticket_user ON auth.recovery_ticket(user_id);
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['mfa_pending','mfa_backup_code','recovery_ticket'] LOOP
  EXECUTE format('ALTER TABLE auth.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE auth.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY identity_service ON auth.%I TO rt_identity USING(true) WITH CHECK(true)',tbl);
  EXECUTE format('CREATE POLICY backup_read ON auth.%I FOR SELECT TO rt_backup USING(true)',tbl);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON auth.%I TO rt_identity',tbl);
  EXECUTE format('GRANT SELECT ON auth.%I TO rt_backup',tbl);
  EXECUTE format('CREATE TRIGGER identity_metadata_audit AFTER INSERT OR UPDATE ON auth.%I FOR EACH ROW EXECUTE FUNCTION auth.record_identity_event()',tbl);
 END LOOP;
END $$;
CREATE FUNCTION auth.invalidate_mfa_recovery() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$
BEGIN
 IF NOT NEW.enabled OR NEW.password_hash IS DISTINCT FROM OLD.password_hash OR NEW.totp_protected IS DISTINCT FROM OLD.totp_protected THEN
  UPDATE auth.mfa_backup_code SET revoked_at=now() WHERE user_id=NEW.id AND revoked_at IS NULL;
  UPDATE auth.mfa_pending SET revoked_at=now(),protected_seed=NULL WHERE user_id=NEW.id AND consumed_at IS NULL AND revoked_at IS NULL;
  UPDATE auth.recovery_ticket SET revoked_at=now() WHERE user_id=NEW.id AND consumed_at IS NULL AND revoked_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION auth.invalidate_mfa_recovery() FROM PUBLIC;
CREATE TRIGGER user_mfa_recovery_revoke AFTER UPDATE ON auth.app_user FOR EACH ROW EXECUTE FUNCTION auth.invalidate_mfa_recovery();
INSERT INTO core.schema_version(version) VALUES(17);
COMMIT;
