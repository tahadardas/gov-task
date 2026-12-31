BEGIN;
GRANT SELECT ON core.schema_version TO rt_api;
-- Runtime may append history, but cannot update or delete historical financial/state records.
REVOKE UPDATE ON core.expense_event,core.task_transition FROM rt_api;
-- Database-backed jobs claim and produce a generic notification in one atomic statement.
CREATE FUNCTION jobs.dispatch_due(batch_size integer) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,jobs AS $$
DECLARE affected integer;
BEGIN
 IF batch_size NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'invalid batch'; END IF;
 WITH due AS (
  SELECT id,recipient_id,task_id FROM jobs.reminder
  WHERE run_at<=now() AND completed_at IS NULL AND cancelled_at IS NULL
  AND (lease_until IS NULL OR lease_until<now())
  ORDER BY run_at,id LIMIT batch_size FOR UPDATE SKIP LOCKED
 ), emitted AS (
  INSERT INTO jobs.outbox(recipient_id,task_id,reminder_id)
  SELECT recipient_id,task_id,id FROM due ON CONFLICT(reminder_id) DO NOTHING
 ), done AS (
  UPDATE jobs.reminder SET completed_at=now(),lease_until=NULL,attempts=attempts+1
  WHERE id IN(SELECT id FROM due) RETURNING id
 ) SELECT count(*) INTO affected FROM done;
 RETURN affected;
END $$;
REVOKE ALL ON FUNCTION jobs.dispatch_due(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION jobs.dispatch_due(integer) TO rt_scheduler;
INSERT INTO core.schema_version(version) VALUES(3);
COMMIT;
