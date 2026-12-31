BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN
  CREATE ROLE rt_backup NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
CREATE SCHEMA IF NOT EXISTS core;
CREATE TABLE IF NOT EXISTS core.schema_version(version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
DO $$ BEGIN
  CREATE TYPE core.task_phase AS ENUM ('draft','assigned','active','review','closed','cancelled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
CREATE TABLE IF NOT EXISTS core.task(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), public_reference text NOT NULL UNIQUE,
  encrypted_payload bytea NOT NULL CHECK(octet_length(encrypted_payload) BETWEEN 1 AND 94371840),
  phase core.task_phase NOT NULL DEFAULT 'draft', priority smallint NOT NULL CHECK(priority BETWEEN 1 AND 4),
  due_at timestamptz NOT NULL, time_zone text NOT NULL DEFAULT 'Asia/Damascus', revision bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_due_idx ON core.task(phase, due_at, id);
CREATE TABLE IF NOT EXISTS core.task_member(
  task_id uuid NOT NULL REFERENCES core.task(id) ON DELETE CASCADE, person_id uuid NOT NULL,
  lead boolean NOT NULL DEFAULT false, chat boolean NOT NULL DEFAULT false, money_access text NOT NULL DEFAULT 'none',
  acknowledged_at timestamptz, removed_at timestamptz, PRIMARY KEY(task_id, person_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS task_one_lead_idx ON core.task_member(task_id) WHERE lead AND removed_at IS NULL;
CREATE TABLE IF NOT EXISTS core.packet(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), task_id uuid NOT NULL REFERENCES core.task(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK(channel IN ('WORK','CHAT','FINANCE','RESTRICTED')), kind text NOT NULL,
  epoch bigint NOT NULL CHECK(epoch >= 0), sequence_no bigint NOT NULL CHECK(sequence_no > 0),
  sender_device uuid NOT NULL, sealed_payload bytea NOT NULL, idempotency_key uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(task_id, channel, sequence_no)
);
CREATE INDEX IF NOT EXISTS packet_task_idx ON core.packet(task_id, channel, sequence_no);
CREATE TABLE IF NOT EXISTS core.audit_event(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_device uuid, action text NOT NULL,
  entity_type text NOT NULL, entity_id uuid, context jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO core.schema_version(version) VALUES (1) ON CONFLICT DO NOTHING;
GRANT USAGE ON SCHEMA core TO rt_api;
GRANT SELECT, INSERT, UPDATE ON core.task, core.audit_event TO rt_api;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA core TO rt_api;
GRANT USAGE ON SCHEMA core TO rt_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA core TO rt_backup;
COMMIT;
