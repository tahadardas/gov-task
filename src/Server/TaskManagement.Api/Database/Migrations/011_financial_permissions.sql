BEGIN;
CREATE FUNCTION core.enforce_finance_writer() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
BEGIN
 IF NEW.channel='FINANCE' AND NEW.can_write AND NEW.removed_at IS NULL AND NOT EXISTS(
  SELECT 1 FROM auth.device d JOIN core.task t ON t.id=NEW.task_id WHERE d.id=NEW.device_id AND
  (d.user_id=t.owner_id OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=t.id AND m.person_id=d.user_id AND m.removed_at IS NULL AND m.money_access IN('write','approve')))
 ) THEN RAISE EXCEPTION 'financial write permission missing' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.enforce_finance_writer() FROM PUBLIC;
CREATE TRIGGER finance_writer_guard BEFORE INSERT OR UPDATE ON core.channel_device FOR EACH ROW EXECUTE FUNCTION core.enforce_finance_writer();
INSERT INTO core.schema_version(version) VALUES(11);
COMMIT;
