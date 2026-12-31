-- Apply only as the reviewed migration owner (BYPASSRLS); never as a service login.
BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)) THEN
  RAISE EXCEPTION 'migration owner must bypass forced RLS';
 END IF;
END $$;
ALTER TABLE jobs.reminder
 ADD COLUMN created_by uuid REFERENCES auth.app_user(id),
 ADD COLUMN repeat_every_seconds integer CHECK(repeat_every_seconds BETWEEN 60 AND 2592000),
 ADD COLUMN repeat_count integer NOT NULL DEFAULT 1 CHECK(repeat_count BETWEEN 1 AND 1000),
 ADD COLUMN occurrences_processed integer NOT NULL DEFAULT 0 CHECK(occurrences_processed BETWEEN 0 AND 1000),
 ADD COLUMN last_outcome text CHECK(last_outcome IN ('emitted','skipped')),
 ADD CONSTRAINT reminder_recurrence_valid CHECK(repeat_count=1 OR repeat_every_seconds IS NOT NULL),
 ADD CONSTRAINT reminder_occurrence_limit CHECK(occurrences_processed<=repeat_count);
UPDATE jobs.reminder SET created_by=recipient_id;
ALTER TABLE jobs.outbox DROP CONSTRAINT outbox_reminder_id_key;
ALTER TABLE jobs.outbox
 ADD COLUMN occurrence integer NOT NULL DEFAULT 0 CHECK(occurrence>=0),
 ADD COLUMN lease_token uuid,
 ADD COLUMN lease_until timestamptz,
 ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 ADD COLUMN next_attempt timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN published_at timestamptz,
 ADD CONSTRAINT outbox_reminder_occurrence UNIQUE(reminder_id,occurrence);
CREATE INDEX outbox_delivery_due_idx ON jobs.outbox(next_attempt,id) WHERE published_at IS NULL;
CREATE TABLE jobs.reminder_occurrence(
 reminder_id uuid NOT NULL REFERENCES jobs.reminder(id), occurrence integer NOT NULL,
 consumed_count integer NOT NULL CHECK(consumed_count>0),
 outcome text NOT NULL CHECK(outcome IN ('emitted','skipped')),
 processed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(reminder_id,occurrence)
);
ALTER TABLE jobs.reminder_occurrence ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs.reminder_occurrence FORCE ROW LEVEL SECURITY;
CREATE POLICY occurrence_backup ON jobs.reminder_occurrence FOR SELECT TO rt_backup USING(true);
GRANT SELECT ON jobs.reminder_occurrence TO rt_backup;
-- Owners can see their task's schedules. Members see only their own recipient rows.
DROP POLICY reminder_api ON jobs.reminder;
CREATE POLICY reminder_read ON jobs.reminder FOR SELECT TO rt_api USING(
 recipient_id=auth.user_id() OR EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id AND t.owner_id=auth.user_id()
 AND current_setting('gov.role',true) IN ('principal','manager')));
-- All writes use narrow reviewed functions, including owner-wide due-date rescheduling.
REVOKE INSERT,UPDATE ON jobs.reminder FROM rt_api;
CREATE FUNCTION jobs.create_reminder(task_in uuid,id_in uuid,recipient_in uuid,kind_in text,run_in timestamptz,
 interval_in integer,count_in integer,hash_in bytea) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,jobs,core,auth AS $$
DECLARE actor uuid:=auth.user_id(); owner uuid; old core.idempotency%ROWTYPE;
BEGIN
 IF actor IS NULL OR id_in IS NULL OR id_in='00000000-0000-0000-0000-000000000000' OR
 recipient_in IS NULL OR kind_in NOT IN ('scheduled','due','unacknowledged','obstacle','review','expense','escalation') OR
 run_in IS NULL OR NOT isfinite(run_in) OR count_in IS NULL OR count_in NOT BETWEEN 1 AND 1000 OR
 (interval_in IS NOT NULL AND interval_in NOT BETWEEN 60 AND 2592000) OR (count_in>1 AND interval_in IS NULL) OR
 hash_in IS NULL OR octet_length(hash_in)<>32 THEN RAISE EXCEPTION 'invalid reminder' USING ERRCODE='22023'; END IF;
 SELECT owner_id INTO owner FROM core.task WHERE id=task_in FOR UPDATE;
 IF owner IS NULL OR (owner<>actor AND NOT EXISTS(SELECT 1 FROM core.task_member WHERE task_id=task_in AND person_id=actor AND removed_at IS NULL)) THEN
  RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.app_user WHERE id=recipient_in AND enabled) OR
 (recipient_in<>owner AND NOT EXISTS(SELECT 1 FROM core.task_member WHERE task_id=task_in AND person_id=recipient_in AND removed_at IS NULL)) OR
 (actor<>owner AND recipient_in<>actor AND NOT(kind_in='escalation' AND recipient_in=owner)) OR
 (kind_in='escalation' AND recipient_in<>owner) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||':'||id_in::text,0));
 SELECT * INTO old FROM core.idempotency WHERE actor_id=actor AND key=id_in;
 IF FOUND THEN
  IF old.operation<>'reminder.create' OR old.entity_id<>id_in OR old.request_hash<>hash_in THEN
   RAISE EXCEPTION 'idempotency conflict' USING ERRCODE='23505'; END IF;
  RETURN id_in;
 END IF;
 IF run_in<=now() OR run_in>now()+interval '10 years' THEN RAISE EXCEPTION 'invalid reminder time' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM jobs.reminder WHERE task_id=task_in AND completed_at IS NULL AND cancelled_at IS NULL)>=100 THEN
  RAISE EXCEPTION 'reminder limit' USING ERRCODE='54000'; END IF;
 INSERT INTO core.idempotency(actor_id,key,operation,request_hash,entity_id) VALUES(actor,id_in,'reminder.create',hash_in,id_in);
 INSERT INTO jobs.reminder(id,task_id,recipient_id,kind,run_at,created_by,repeat_every_seconds,repeat_count)
 VALUES(id_in,task_in,recipient_in,kind_in,run_in,actor,interval_in,count_in);
 INSERT INTO core.audit_event(actor_device,action,entity_type,entity_id)
 VALUES(auth.device_id(),'reminder.created','task',task_in);
 RETURN id_in;
END $$;
CREATE FUNCTION jobs.cancel_reminder(task_in uuid,id_in uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,jobs,core,auth AS $$
DECLARE changed integer;
BEGIN
 UPDATE jobs.reminder r SET cancelled_at=now(),lease_until=NULL WHERE r.id=id_in AND r.task_id=task_in
 AND r.completed_at IS NULL AND r.cancelled_at IS NULL
 AND EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_in AND
 (t.owner_id=auth.user_id() OR (r.recipient_id=auth.user_id() AND EXISTS(
 SELECT 1 FROM core.task_member m WHERE m.task_id=t.id AND m.person_id=auth.user_id() AND m.removed_at IS NULL))));
 GET DIAGNOSTICS changed=ROW_COUNT; RETURN changed=1;
END $$;
REVOKE ALL ON FUNCTION jobs.create_reminder(uuid,uuid,uuid,text,timestamptz,integer,integer,bytea),jobs.cancel_reminder(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION jobs.create_reminder(uuid,uuid,uuid,text,timestamptz,integer,integer,bytea),jobs.cancel_reminder(uuid,uuid) TO rt_api;
CREATE FUNCTION jobs.reschedule_due(task_in uuid,delta_in interval) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,jobs,core,auth AS $$
DECLARE affected integer;
BEGIN
 IF delta_in IS NULL OR NOT EXISTS(SELECT 1 FROM core.task WHERE id=task_in AND owner_id=auth.user_id()) THEN
  RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM core.task WHERE id=task_in FOR UPDATE;
 WITH changed AS(UPDATE jobs.reminder SET cancelled_at=now(),lease_until=NULL
 WHERE task_id=task_in AND kind='due' AND completed_at IS NULL AND cancelled_at IS NULL
 RETURNING recipient_id,kind,run_at,created_by,repeat_every_seconds,repeat_count,occurrences_processed)
 INSERT INTO jobs.reminder(id,task_id,recipient_id,kind,run_at,created_by,repeat_every_seconds,repeat_count,occurrences_processed)
 SELECT gen_random_uuid(),task_in,recipient_id,kind,greatest(now(),run_at+delta_in),created_by,
 repeat_every_seconds,repeat_count,occurrences_processed FROM changed;
 GET DIAGNOSTICS affected=ROW_COUNT;RETURN affected;
END $$;
REVOKE ALL ON FUNCTION jobs.reschedule_due(uuid,interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION jobs.reschedule_due(uuid,interval) TO rt_api;
CREATE OR REPLACE FUNCTION jobs.dispatch_due(batch_size integer) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,jobs,core,auth AS $$
DECLARE r record; t core.task%ROWTYPE; eligible boolean; consumed integer; occurrence_no integer; affected integer:=0;
BEGIN
 IF batch_size NOT BETWEEN 1 AND 100 OR batch_size IS NULL THEN RAISE EXCEPTION 'invalid batch' USING ERRCODE='22023'; END IF;
 FOR r IN SELECT * FROM jobs.reminder WHERE run_at<=now() AND completed_at IS NULL AND cancelled_at IS NULL
 AND (lease_until IS NULL OR lease_until<=now()) ORDER BY run_at,id LIMIT batch_size FOR UPDATE SKIP LOCKED LOOP
  SELECT * INTO t FROM core.task WHERE id=r.task_id;
  eligible:=EXISTS(SELECT 1 FROM auth.app_user WHERE id=r.recipient_id AND enabled) AND
   (t.owner_id=r.recipient_id OR EXISTS(SELECT 1 FROM core.task_member WHERE task_id=r.task_id AND person_id=r.recipient_id AND removed_at IS NULL));
  IF r.kind='expense' THEN
   eligible:=eligible AND EXISTS(SELECT 1 FROM core.expense WHERE task_id=r.task_id AND state IN ('submitted','approved')) AND
    (t.owner_id=r.recipient_id OR EXISTS(SELECT 1 FROM core.task_member WHERE task_id=r.task_id AND person_id=r.recipient_id AND removed_at IS NULL AND money_access<>'none'));
  ELSE
   eligible:=eligible AND t.phase NOT IN ('closed','cancelled') AND CASE r.kind
    WHEN 'scheduled' THEN true
    WHEN 'due' THEN t.due_at<=now()
    WHEN 'unacknowledged' THEN EXISTS(SELECT 1 FROM core.task_member WHERE task_id=r.task_id AND person_id=r.recipient_id AND removed_at IS NULL AND acknowledged_at IS NULL)
    WHEN 'obstacle' THEN EXISTS(SELECT 1 FROM core.obstacle WHERE task_id=r.task_id AND resolved_at IS NULL)
    WHEN 'review' THEN t.phase='review'
    WHEN 'escalation' THEN t.owner_id=r.recipient_id AND (t.due_at<=now() OR EXISTS(SELECT 1 FROM core.task_member WHERE task_id=r.task_id AND removed_at IS NULL AND acknowledged_at IS NULL) OR EXISTS(SELECT 1 FROM core.obstacle WHERE task_id=r.task_id AND resolved_at IS NULL))
    ELSE false END;
  END IF;
  consumed:=least(r.repeat_count-r.occurrences_processed,CASE WHEN r.repeat_every_seconds IS NULL THEN 1 ELSE
   least(1000,floor(extract(epoch FROM (now()-r.run_at))/r.repeat_every_seconds)+1)::integer END);
  occurrence_no:=r.occurrences_processed+consumed-1;
  IF eligible THEN
   INSERT INTO jobs.outbox(recipient_id,task_id,reminder_id,occurrence) VALUES(r.recipient_id,r.task_id,r.id,occurrence_no)
   ON CONFLICT(reminder_id,occurrence) DO NOTHING;
  END IF;
  INSERT INTO jobs.reminder_occurrence(reminder_id,occurrence,consumed_count,outcome)
  VALUES(r.id,occurrence_no,consumed,CASE WHEN eligible THEN 'emitted' ELSE 'skipped' END);
  UPDATE jobs.reminder SET occurrences_processed=r.occurrences_processed+consumed,
   completed_at=CASE WHEN NOT eligible OR r.occurrences_processed+consumed>=r.repeat_count THEN now() ELSE NULL END,
   run_at=CASE WHEN r.repeat_every_seconds IS NULL THEN r.run_at ELSE r.run_at+make_interval(secs=>consumed*r.repeat_every_seconds) END,
   lease_until=NULL,attempts=attempts+1,last_outcome=CASE WHEN eligible THEN 'emitted' ELSE 'skipped' END WHERE id=r.id;
  affected:=affected+1;
 END LOOP;
 RETURN affected;
END $$;
REVOKE ALL ON FUNCTION jobs.dispatch_due(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION jobs.dispatch_due(integer) TO rt_scheduler;
CREATE FUNCTION auth.live_notification_sessions(user_in uuid) RETURNS TABLE(session_id uuid) LANGUAGE sql SECURITY DEFINER
 SET search_path=pg_catalog,auth AS $$
 SELECT s.id FROM auth.session s JOIN auth.device d ON d.id=s.device_id AND d.user_id=s.user_id
 JOIN auth.app_user u ON u.id=s.user_id WHERE s.user_id=user_in AND u.enabled AND d.approved_at IS NOT NULL
 AND d.revoked_at IS NULL AND s.revoked_at IS NULL AND s.expires_at>now()
$$;
REVOKE ALL ON FUNCTION auth.live_notification_sessions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.live_notification_sessions(uuid) TO rt_scheduler;
CREATE FUNCTION jobs.claim_outbox(batch_size integer,token_in uuid) RETURNS TABLE(id bigint,recipient_id uuid,created_at timestamptz,lease_token uuid)
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,jobs AS $$
BEGIN
 IF batch_size IS NULL OR batch_size NOT BETWEEN 1 AND 100 OR token_in IS NULL THEN RAISE EXCEPTION 'invalid claim' USING ERRCODE='22023'; END IF;
 RETURN QUERY WITH due AS(SELECT o.id FROM jobs.outbox o WHERE o.published_at IS NULL AND o.next_attempt<=now()
 AND (o.lease_until IS NULL OR o.lease_until<=now()) ORDER BY o.next_attempt,o.id LIMIT batch_size FOR UPDATE SKIP LOCKED)
 UPDATE jobs.outbox o SET lease_token=token_in,lease_until=now()+interval '5 minutes',attempts=o.attempts+1
 FROM due WHERE o.id=due.id RETURNING o.id,o.recipient_id,o.created_at,o.lease_token;
END $$;
CREATE FUNCTION jobs.finish_outbox(id_in bigint,token_in uuid,success_in boolean) RETURNS boolean
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,jobs AS $$
DECLARE affected integer;
BEGIN
 UPDATE jobs.outbox SET published_at=CASE WHEN success_in THEN now() ELSE NULL END,
 next_attempt=CASE WHEN success_in THEN next_attempt ELSE now()+make_interval(secs=>least(300,power(2,least(attempts,9))*(0.75+random()*0.5))) END,
 lease_token=NULL,lease_until=NULL WHERE id=id_in AND lease_token=token_in AND published_at IS NULL;
 GET DIAGNOSTICS affected=ROW_COUNT; RETURN affected=1;
END $$;
REVOKE ALL ON FUNCTION jobs.claim_outbox(integer,uuid),jobs.finish_outbox(bigint,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION jobs.claim_outbox(integer,uuid),jobs.finish_outbox(bigint,uuid,boolean) TO rt_scheduler;
-- 010 already covers altered tables; explicit grants/policy above cover the newly created history table.
INSERT INTO core.schema_version(version) VALUES(16);
COMMIT;
