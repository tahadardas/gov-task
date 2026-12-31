-- Backup sees ciphertext + identity hashes/protected MFA seeds, not E2EE keys.
-- Use pg_dump --enable-row-security; never give backup SUPERUSER/BYPASSRLS or ownership.
BEGIN;
GRANT USAGE ON SCHEMA core,auth,jobs TO rt_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA core,auth,jobs TO rt_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA core,jobs TO rt_backup;
DO $$ DECLARE table_name text; namespace_name text; BEGIN
 FOR namespace_name,table_name IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN('core','jobs','auth') AND c.relkind='r' AND c.relrowsecurity LOOP
  EXECUTE format('CREATE POLICY backup_read ON %I.%I FOR SELECT TO rt_backup USING(true)',namespace_name,table_name);
 END LOOP;
END $$;
-- Identity tables are accessible only to the isolated identity role and read-only backup role.
DO $$ DECLARE table_name text; BEGIN
 FOREACH table_name IN ARRAY ARRAY['app_user','device','session','device_challenge'] LOOP
  EXECUTE format('ALTER TABLE auth.%I ENABLE ROW LEVEL SECURITY',table_name);
  EXECUTE format('ALTER TABLE auth.%I FORCE ROW LEVEL SECURITY',table_name);
  EXECUTE format('CREATE POLICY identity_service ON auth.%I TO rt_identity USING(true) WITH CHECK(true)',table_name);
  EXECUTE format('CREATE POLICY backup_read ON auth.%I FOR SELECT TO rt_backup USING(true)',table_name);
 END LOOP;
END $$;
INSERT INTO core.schema_version(version) VALUES(10);
COMMIT;
