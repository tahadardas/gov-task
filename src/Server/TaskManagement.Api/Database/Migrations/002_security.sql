-- Apply with the migration account, never with the application's runtime login.
-- Existing orphan tasks remain invisible until explicitly assigned by an operator.
BEGIN;
DO $$ BEGIN
  CREATE ROLE rt_identity NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE ROLE rt_scheduler NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE ROLE rt_audit NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS jobs;
REVOKE ALL ON SCHEMA auth, jobs FROM PUBLIC;
CREATE TABLE auth.app_user (
  id uuid PRIMARY KEY, user_name text NOT NULL UNIQUE CHECK(length(user_name) BETWEEN 3 AND 100),
  display_name text NOT NULL CHECK(length(display_name) BETWEEN 1 AND 150),
  password_hash text NOT NULL, totp_protected text NOT NULL,
  role text NOT NULL CHECK(role IN ('principal','manager','employee','technical')),
  enabled boolean NOT NULL DEFAULT true, failed_logins integer NOT NULL DEFAULT 0,
  locked_until timestamptz, last_totp_step bigint NOT NULL DEFAULT -1,
  revision bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE auth.device (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.app_user(id) ON DELETE RESTRICT,
  credential bytea NOT NULL CHECK(octet_length(credential) BETWEEN 32 AND 16384),
  approved_at timestamptz, approved_by uuid REFERENCES auth.app_user(id) ON DELETE RESTRICT,
  revoked_at timestamptz, managed boolean NOT NULL DEFAULT false,
  UNIQUE(id,user_id)
);
CREATE TABLE auth.session (
  id uuid PRIMARY KEY, user_id uuid NOT NULL, device_id uuid NOT NULL,
  expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(device_id,user_id) REFERENCES auth.device(id,user_id) ON DELETE RESTRICT
);
CREATE INDEX session_live_idx ON auth.session(user_id,device_id,expires_at) WHERE revoked_at IS NULL;
CREATE TABLE auth.device_challenge (
 id uuid PRIMARY KEY, device_id uuid NOT NULL, challenge bytea NOT NULL CHECK(octet_length(challenge)=32),
 expires_at timestamptz NOT NULL, consumed_at timestamptz
);
CREATE FUNCTION auth.user_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('gov.user_id',true),'')::uuid
$$;
CREATE FUNCTION auth.device_id() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('gov.device_id',true),'')::uuid
$$;
-- Only an exact live session establishes context. SECURITY DEFINER has a fixed search_path.
CREATE FUNCTION auth.bind_session(u uuid,d uuid,s uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,auth AS $$
DECLARE r text;
BEGIN
 SELECT a.role INTO r FROM auth.app_user a JOIN auth.device dv ON dv.user_id=a.id
 JOIN auth.session ss ON ss.device_id=dv.id AND ss.user_id=a.id
 WHERE a.id=u AND dv.id=d AND ss.id=s AND a.enabled AND dv.approved_at IS NOT NULL
 AND dv.revoked_at IS NULL AND ss.revoked_at IS NULL AND ss.expires_at>now();
 IF r IS NULL THEN RAISE EXCEPTION 'invalid session' USING ERRCODE='28000'; END IF;
 PERFORM set_config('gov.user_id',u::text,true);
 PERFORM set_config('gov.device_id',d::text,true);
 PERFORM set_config('gov.session_id',s::text,true);
 PERFORM set_config('gov.role',r,true);
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION auth.bind_session(uuid,uuid,uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO rt_api;
GRANT EXECUTE ON FUNCTION auth.bind_session(uuid,uuid,uuid),auth.user_id(),auth.device_id() TO rt_api;
ALTER TABLE core.task ADD COLUMN owner_id uuid REFERENCES auth.app_user(id) ON DELETE RESTRICT;
ALTER TABLE core.task ADD COLUMN assigned_at timestamptz;
ALTER TABLE core.task ADD COLUMN closed_at timestamptz;
ALTER TABLE core.task ADD CONSTRAINT task_payload_v2 CHECK(octet_length(encrypted_payload) <= 1048576) NOT VALID;
-- Do not mutate historical membership or destroy history by deleting the task.
ALTER TABLE core.task_member DROP CONSTRAINT task_member_task_id_fkey;
ALTER TABLE core.task_member ADD FOREIGN KEY(task_id) REFERENCES core.task(id) ON DELETE RESTRICT;
ALTER TABLE core.task_member ADD CONSTRAINT member_user_v2 FOREIGN KEY(person_id) REFERENCES auth.app_user(id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE core.packet DROP CONSTRAINT packet_task_id_fkey;
ALTER TABLE core.packet ADD FOREIGN KEY(task_id) REFERENCES core.task(id) ON DELETE RESTRICT;
ALTER TABLE core.packet ADD COLUMN payload_hash bytea;
ALTER TABLE core.packet ADD CONSTRAINT packet_payload_v2 CHECK(octet_length(sealed_payload) BETWEEN 1 AND 1048576) NOT VALID;
CREATE INDEX task_owner_page_idx ON core.task(owner_id,due_at,id);
CREATE INDEX member_person_idx ON core.task_member(person_id,task_id) WHERE removed_at IS NULL;
CREATE TABLE core.task_transition (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, task_id uuid NOT NULL REFERENCES core.task(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES auth.app_user(id), from_phase core.task_phase NOT NULL,
 to_phase core.task_phase NOT NULL, encrypted_reason bytea, revision bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(task_id,revision)
);
CREATE TABLE core.channel (
 task_id uuid NOT NULL REFERENCES core.task(id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK(kind IN ('WORK','CHAT','FINANCE','RESTRICTED')),
 epoch bigint NOT NULL DEFAULT 0 CHECK(epoch>=0), next_sequence bigint NOT NULL DEFAULT 1,
 frozen boolean NOT NULL DEFAULT true, PRIMARY KEY(task_id,kind)
);
CREATE TABLE core.channel_device (
 task_id uuid NOT NULL, channel text NOT NULL, device_id uuid NOT NULL REFERENCES auth.device(id),
 can_write boolean NOT NULL DEFAULT false, removed_at timestamptz,
 PRIMARY KEY(task_id,channel,device_id), FOREIGN KEY(task_id,channel) REFERENCES core.channel(task_id,kind)
);
CREATE INDEX channel_device_active_idx ON core.channel_device(device_id,task_id,channel) WHERE removed_at IS NULL;
CREATE TABLE core.idempotency (
 actor_id uuid NOT NULL REFERENCES auth.app_user(id), key uuid NOT NULL, operation text NOT NULL,
 request_hash bytea NOT NULL, entity_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(actor_id,key)
);
CREATE TABLE core.obstacle (
 id uuid PRIMARY KEY, task_id uuid NOT NULL REFERENCES core.task(id), created_by uuid NOT NULL REFERENCES auth.app_user(id),
 severity smallint NOT NULL CHECK(severity BETWEEN 1 AND 4), sealed_description bytea NOT NULL CHECK(octet_length(sealed_description) BETWEEN 1 AND 1048576),
 sealed_resolution bytea, responsible_id uuid REFERENCES auth.app_user(id), follow_up_at timestamptz,
 resolved_at timestamptz, revision bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE core.expense (
 id uuid PRIMARY KEY, task_id uuid NOT NULL REFERENCES core.task(id), submitted_by uuid NOT NULL REFERENCES auth.app_user(id),
 sealed_details bytea NOT NULL CHECK(octet_length(sealed_details) BETWEEN 1 AND 1048576),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','approved','rejected','paid','cancelled')),
 approved_by uuid REFERENCES auth.app_user(id), revision bigint NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), CHECK(approved_by IS NULL OR approved_by<>submitted_by)
);
CREATE TABLE core.expense_event (
 id uuid PRIMARY KEY, expense_id uuid NOT NULL REFERENCES core.expense(id), actor_id uuid NOT NULL REFERENCES auth.app_user(id),
 from_state text NOT NULL, to_state text NOT NULL, sealed_reason bytea, revision bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(expense_id,revision)
);
CREATE TABLE core.attachment (
 id uuid PRIMARY KEY, task_id uuid NOT NULL, channel text NOT NULL,
 envelope_version smallint NOT NULL CHECK(envelope_version=2), sealed_payload bytea NOT NULL CHECK(octet_length(sealed_payload) BETWEEN 1 AND 26214400),
 sha256 bytea NOT NULL CHECK(octet_length(sha256)=32), created_by uuid NOT NULL REFERENCES auth.app_user(id),
 expense_id uuid REFERENCES core.expense(id), created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(task_id,channel) REFERENCES core.channel(task_id,kind)
);
CREATE TABLE jobs.reminder (
 id uuid PRIMARY KEY, task_id uuid NOT NULL REFERENCES core.task(id), recipient_id uuid NOT NULL REFERENCES auth.app_user(id),
 kind text NOT NULL CHECK(kind IN ('scheduled','due','unacknowledged','obstacle','review','expense','escalation')),
 run_at timestamptz NOT NULL, cancelled_at timestamptz, completed_at timestamptz,
 lease_until timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reminder_due_idx ON jobs.reminder(run_at,id) WHERE completed_at IS NULL AND cancelled_at IS NULL;
CREATE TABLE jobs.outbox (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, recipient_id uuid NOT NULL REFERENCES auth.app_user(id),
 task_id uuid REFERENCES core.task(id), reminder_id uuid UNIQUE REFERENCES jobs.reminder(id),
 created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz
);
CREATE INDEX outbox_cursor_idx ON jobs.outbox(recipient_id,id);
CREATE TABLE core.membership_update (
 id uuid PRIMARY KEY, task_id uuid NOT NULL, channel text NOT NULL, base_epoch bigint NOT NULL,
 sealed_commit bytea NOT NULL CHECK(octet_length(sealed_commit) BETWEEN 1 AND 1048576),
 created_by uuid NOT NULL REFERENCES auth.device(id), created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(task_id,channel) REFERENCES core.channel(task_id,kind), UNIQUE(task_id,channel,base_epoch)
);
-- Context cannot cross pooled connections: every bind is transaction-local.
ALTER TABLE core.task ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.task FORCE ROW LEVEL SECURITY;
CREATE POLICY task_read ON core.task FOR SELECT TO rt_api USING (
 owner_id=auth.user_id() OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=id AND m.person_id=auth.user_id() AND m.removed_at IS NULL));
CREATE POLICY task_insert ON core.task FOR INSERT TO rt_api WITH CHECK(owner_id=auth.user_id() AND current_setting('gov.role',true) IN ('principal','manager'));
CREATE POLICY task_update ON core.task FOR UPDATE TO rt_api USING (
 owner_id=auth.user_id() OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=id AND m.person_id=auth.user_id() AND m.removed_at IS NULL))
 WITH CHECK(owner_id=auth.user_id() OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=id AND m.person_id=auth.user_id() AND m.removed_at IS NULL));
ALTER TABLE core.task_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.task_member FORCE ROW LEVEL SECURITY;
CREATE POLICY member_read ON core.task_member FOR SELECT TO rt_api USING(person_id=auth.user_id());
CREATE POLICY member_insert ON core.task_member FOR INSERT TO rt_api WITH CHECK(EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id AND t.owner_id=auth.user_id()));
CREATE POLICY member_update ON core.task_member FOR UPDATE TO rt_api USING(person_id=auth.user_id()) WITH CHECK(person_id=auth.user_id());
ALTER TABLE core.channel_device ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.channel_device FORCE ROW LEVEL SECURITY;
CREATE POLICY channel_device_read ON core.channel_device FOR SELECT TO rt_api USING(device_id=auth.device_id() AND removed_at IS NULL);
ALTER TABLE core.channel ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.channel FORCE ROW LEVEL SECURITY;
CREATE POLICY channel_read ON core.channel FOR SELECT TO rt_api USING(EXISTS(SELECT 1 FROM core.channel_device d WHERE d.task_id=channel.task_id AND d.channel=kind AND d.device_id=auth.device_id() AND d.removed_at IS NULL));
CREATE POLICY channel_insert ON core.channel FOR INSERT TO rt_api WITH CHECK(EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id AND t.owner_id=auth.user_id()));
CREATE POLICY channel_update ON core.channel FOR UPDATE TO rt_api USING(EXISTS(SELECT 1 FROM core.channel_device d WHERE d.task_id=channel.task_id AND d.channel=kind AND d.device_id=auth.device_id() AND d.can_write AND d.removed_at IS NULL));
ALTER TABLE core.packet ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.packet FORCE ROW LEVEL SECURITY;
CREATE POLICY packet_read ON core.packet FOR SELECT TO rt_api USING(EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=packet.task_id AND c.kind=channel));
CREATE POLICY packet_insert ON core.packet FOR INSERT TO rt_api WITH CHECK(sender_device=auth.device_id() AND EXISTS(SELECT 1 FROM core.channel_device d WHERE d.task_id=packet.task_id AND d.channel=packet.channel AND d.device_id=auth.device_id() AND d.can_write AND d.removed_at IS NULL));
ALTER TABLE core.idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.idempotency FORCE ROW LEVEL SECURITY;
CREATE POLICY idempotency_self ON core.idempotency TO rt_api USING(actor_id=auth.user_id()) WITH CHECK(actor_id=auth.user_id());
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['obstacle','task_transition'] LOOP
  EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY task_scope ON core.%I TO rt_api USING(EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id)) WITH CHECK(EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id))',tbl);
 END LOOP;
 FOREACH tbl IN ARRAY ARRAY['expense','attachment','membership_update'] LOOP
  EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('CREATE POLICY channel_scope ON core.%I TO rt_api USING(EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=%I.task_id AND c.kind=%s)) WITH CHECK(EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=%I.task_id AND c.kind=%s))',tbl,tbl,CASE WHEN tbl='expense' THEN '''FINANCE''' ELSE tbl||'.channel' END,tbl,CASE WHEN tbl='expense' THEN '''FINANCE''' ELSE tbl||'.channel' END);
 END LOOP;
END $$;
ALTER TABLE core.expense_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.expense_event FORCE ROW LEVEL SECURITY;
CREATE POLICY expense_event_scope ON core.expense_event TO rt_api USING(EXISTS(SELECT 1 FROM core.expense e WHERE e.id=expense_id)) WITH CHECK(EXISTS(SELECT 1 FROM core.expense e WHERE e.id=expense_id));
ALTER TABLE jobs.reminder ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs.reminder FORCE ROW LEVEL SECURITY;
CREATE POLICY reminder_api ON jobs.reminder TO rt_api USING(recipient_id=auth.user_id()) WITH CHECK(recipient_id=auth.user_id() AND EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id));
CREATE POLICY reminder_worker ON jobs.reminder TO rt_scheduler USING(true) WITH CHECK(true);
ALTER TABLE jobs.outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs.outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY outbox_api ON jobs.outbox FOR SELECT TO rt_api USING(recipient_id=auth.user_id());
CREATE POLICY outbox_worker ON jobs.outbox TO rt_scheduler USING(true) WITH CHECK(true);
REVOKE ALL ON core.audit_event FROM rt_api;
GRANT INSERT ON core.audit_event TO rt_api;
ALTER TABLE core.audit_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_event FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_insert ON core.audit_event FOR INSERT TO rt_api WITH CHECK(actor_device=auth.device_id());
CREATE POLICY audit_read ON core.audit_event FOR SELECT TO rt_audit USING(true);
GRANT USAGE ON SCHEMA core,auth TO rt_identity;
GRANT SELECT,INSERT,UPDATE ON auth.app_user,auth.device,auth.session,auth.device_challenge TO rt_identity;
GRANT SELECT,UPDATE ON core.channel_device,core.channel TO rt_identity;
-- Trusted identity service validates assignment targets without exposing the identity schema to runtime.
CREATE FUNCTION auth.active_users(ids uuid[]) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,auth AS $$ SELECT count(*)::integer FROM auth.app_user WHERE id=ANY(ids) AND enabled $$;
REVOKE ALL ON FUNCTION auth.active_users(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.active_users(uuid[]) TO rt_api;
CREATE POLICY device_revoke_identity ON core.channel_device TO rt_identity USING(true) WITH CHECK(true);
CREATE POLICY channel_freeze_identity ON core.channel TO rt_identity USING(true) WITH CHECK(true);
GRANT SELECT,INSERT,UPDATE ON core.task_member,core.channel,core.packet,core.idempotency,core.obstacle,core.expense,core.attachment TO rt_api;
GRANT SELECT,INSERT ON core.task_transition,core.expense_event,core.membership_update TO rt_api;
GRANT USAGE ON SCHEMA jobs TO rt_api,rt_scheduler;
GRANT SELECT,INSERT,UPDATE ON jobs.reminder TO rt_api;
GRANT SELECT ON jobs.outbox TO rt_api;
GRANT SELECT,INSERT,UPDATE ON jobs.reminder,jobs.outbox TO rt_scheduler;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA core TO rt_api;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA jobs TO rt_scheduler;
GRANT USAGE ON SCHEMA core TO rt_audit;
GRANT SELECT ON core.audit_event TO rt_audit;
INSERT INTO core.schema_version(version) VALUES(2);
COMMIT;
