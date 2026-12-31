BEGIN;
ALTER TABLE auth.device ADD COLUMN requested_mls_public_key bytea CHECK(octet_length(requested_mls_public_key)=32);
ALTER TABLE auth.device ADD COLUMN mls_expires_at timestamptz;
-- Do not grandfather older login-only transport rosters into encrypted access.
-- Retain history and require an explicit, certified membership commit after upgrade.
UPDATE core.channel SET frozen=true WHERE (task_id,kind) IN(
 SELECT cd.task_id,cd.channel FROM core.channel_device cd JOIN auth.device d ON d.id=cd.device_id
 WHERE cd.removed_at IS NULL AND (d.mls_credential IS NULL OR d.requested_mls_public_key IS NULL OR d.mls_expires_at IS NULL));
UPDATE core.channel_device SET removed_at=now() WHERE removed_at IS NULL AND device_id IN(
 SELECT id FROM auth.device WHERE mls_credential IS NULL OR requested_mls_public_key IS NULL OR mls_expires_at IS NULL);
CREATE TABLE auth.organisation (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), public_key bytea CHECK(octet_length(public_key)=32),
 revocation_sequence bigint NOT NULL DEFAULT 0 CHECK(revocation_sequence>=0), signed_revocations bytea,
 revoked_devices uuid[] NOT NULL DEFAULT '{}'
);
INSERT INTO auth.organisation(id) VALUES(true);
ALTER TABLE auth.organisation ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth.organisation FORCE ROW LEVEL SECURITY;
CREATE POLICY identity_service ON auth.organisation TO rt_identity USING(true) WITH CHECK(true);
CREATE POLICY backup_read ON auth.organisation FOR SELECT TO rt_backup USING(true);
GRANT SELECT,UPDATE ON auth.organisation TO rt_identity;
GRANT SELECT ON auth.organisation TO rt_backup;
CREATE FUNCTION auth.pin_crypto_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.public_key IS NOT NULL AND NEW.public_key IS DISTINCT FROM OLD.public_key THEN RAISE EXCEPTION 'authority immutable' USING ERRCODE='42501'; END IF;
 IF NEW.revocation_sequence<OLD.revocation_sequence OR NOT OLD.revoked_devices<@NEW.revoked_devices THEN RAISE EXCEPTION 'revocations cannot regress' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION auth.pin_crypto_authority() FROM PUBLIC;
CREATE TRIGGER authority_pin BEFORE UPDATE ON auth.organisation FOR EACH ROW EXECUTE FUNCTION auth.pin_crypto_authority();
-- SECURITY DEFINER protects the crypto admission boundary even for direct runtime SQL.
CREATE FUNCTION core.enforce_crypto_member() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
BEGIN
 IF NEW.removed_at IS NULL AND NOT EXISTS(
  SELECT 1 FROM auth.device d JOIN auth.app_user u ON u.id=d.user_id JOIN core.task t ON t.id=NEW.task_id
  WHERE d.id=NEW.device_id AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL AND u.enabled
  AND d.mls_credential IS NOT NULL AND d.requested_mls_public_key IS NOT NULL AND d.mls_expires_at>now()
  AND (u.id=t.owner_id OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=t.id AND m.person_id=u.id AND m.removed_at IS NULL
   AND (NEW.channel<>'CHAT' OR m.chat) AND (NEW.channel<>'FINANCE' OR m.money_access IN('read','write','approve'))))
  AND (NEW.channel<>'RESTRICTED' OR d.managed)
 ) THEN RAISE EXCEPTION 'verified credential or role missing' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.enforce_crypto_member() FROM PUBLIC;
CREATE TRIGGER crypto_member_guard BEFORE INSERT OR UPDATE ON core.channel_device FOR EACH ROW EXECUTE FUNCTION core.enforce_crypto_member();
-- The owner may manage metadata, but content still requires live WORK membership.
CREATE FUNCTION core.task_content(task_in uuid) RETURNS bytea LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
 SELECT t.encrypted_payload FROM core.task t WHERE t.id=task_in AND EXISTS(
 SELECT 1 FROM core.channel_device d JOIN auth.device dv ON dv.id=d.device_id
 WHERE d.task_id=t.id AND d.channel='WORK' AND d.device_id=auth.device_id() AND d.removed_at IS NULL
 AND dv.revoked_at IS NULL AND dv.mls_credential IS NOT NULL AND dv.mls_expires_at>now())
$$;
REVOKE ALL ON FUNCTION core.task_content(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.task_content(uuid) TO rt_api;
INSERT INTO core.schema_version(version) VALUES(13);
COMMIT;
