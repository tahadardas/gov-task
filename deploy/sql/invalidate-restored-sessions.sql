-- Run only on an OFFLINE restored database; psql -v ON_ERROR_STOP=1 --single-transaction.
-- Reviewed state contract through 020_identity_roles.sql; older snapshots remain supported.
-- Restore role owns these restored tables (--no-owner). Disable FORCE for this
-- transaction's owner-only quarantine writes, then restore it before commit.
-- No runtime grant or persistent RLS bypass is introduced. Fail on hidden rows.
ALTER TABLE core.channel NO FORCE ROW LEVEL SECURITY;
ALTER TABLE jobs.reminder NO FORCE ROW LEVEL SECURITY;
ALTER TABLE auth.session NO FORCE ROW LEVEL SECURITY;
ALTER TABLE auth.device NO FORCE ROW LEVEL SECURITY;
ALTER TABLE auth.device_challenge NO FORCE ROW LEVEL SECURITY;
DO $$ DECLARE columns_found integer; BEGIN
  SELECT count(*) INTO columns_found FROM information_schema.columns
  WHERE table_schema='jobs' AND table_name='outbox' AND column_name IN('next_attempt','published_at','lease_token','lease_until');
  IF EXISTS(SELECT 1 FROM core.schema_version WHERE version=16) AND columns_found<>4 THEN
    RAISE EXCEPTION 'restored outbox schema needs review';
  END IF;
  IF columns_found=4 THEN EXECUTE 'ALTER TABLE jobs.outbox NO FORCE ROW LEVEL SECURITY'; END IF;
END $$;
-- Disable FORCE on all known optional tables before session/device triggers can cascade.
DO $$ DECLARE name text; BEGIN
  FOREACH name IN ARRAY ARRAY['refresh_family','refresh_token','mfa_pending','mfa_backup_code','recovery_ticket'] LOOP
    IF to_regclass('auth.'||name) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE auth.%I NO FORCE ROW LEVEL SECURITY',name);
    END IF;
  END LOOP;
END $$;
SET LOCAL row_security = off;
-- A recovery connection must not inherit an application actor. 012 audit triggers
-- intentionally record metadata-only revocations with a NULL actor for recovery.
DO $$ BEGIN
  PERFORM set_config('gov.user_id','',true);
  PERFORM set_config('gov.device_id','',true);
  PERFORM set_config('gov.session_id','',true);
  PERFORM set_config('gov.role','',true);
END $$;
DO $$ DECLARE name text; remaining bigint; BEGIN
  FOREACH name IN ARRAY ARRAY['refresh_family','refresh_token','mfa_pending','mfa_backup_code','recovery_ticket'] LOOP
    IF to_regclass('auth.'||name) IS NULL THEN CONTINUE; END IF;
    IF name='refresh_family' THEN
      EXECUTE 'UPDATE auth.refresh_family SET revoked_at=COALESCE(revoked_at,now())';
    ELSIF name='mfa_pending' THEN
      EXECUTE 'UPDATE auth.mfa_pending SET revoked_at=COALESCE(revoked_at,now()), consumed_at=COALESCE(consumed_at,now()), protected_seed=NULL';
    ELSE
      EXECUTE format('UPDATE auth.%I SET revoked_at=COALESCE(revoked_at,now()), consumed_at=COALESCE(consumed_at,now())',name);
    END IF;
    EXECUTE format('SELECT count(*) FROM auth.%I WHERE revoked_at IS NULL',name) INTO remaining;
    IF remaining<>0 THEN RAISE EXCEPTION 'restored recovery state is active'; END IF;
    IF name<>'refresh_family' THEN
      EXECUTE format('SELECT count(*) FROM auth.%I WHERE consumed_at IS NULL',name) INTO remaining;
      IF remaining<>0 THEN RAISE EXCEPTION 'restored recovery token is reusable'; END IF;
    END IF;
    IF name='mfa_pending' THEN
      EXECUTE 'SELECT count(*) FROM auth.mfa_pending WHERE protected_seed IS NOT NULL' INTO remaining;
      IF remaining<>0 THEN RAISE EXCEPTION 'pending MFA seed remains'; END IF;
    END IF;
  END LOOP;
END $$;
UPDATE auth.session SET revoked_at = COALESCE(revoked_at, now());
UPDATE auth.device_challenge SET consumed_at = COALESCE(consumed_at, now());
-- Rollback may resurrect removed devices or pre-removal channel epochs: fail closed.
UPDATE auth.device SET revoked_at = COALESCE(revoked_at, now());
UPDATE core.channel SET frozen = true;
-- Prevent replay of reminders after rollback; regenerate only after operator review.
UPDATE jobs.reminder SET cancelled_at = COALESCE(cancelled_at, now()), lease_until = NULL
WHERE completed_at IS NULL;
DO $$ DECLARE columns_found integer; BEGIN
  SELECT count(*) INTO columns_found FROM information_schema.columns
  WHERE table_schema='jobs' AND table_name='outbox' AND column_name IN('next_attempt','published_at','lease_token','lease_until');
  IF columns_found=4 THEN
    -- Pause, do not pretend a notification was delivered. Resume only after operator review.
    EXECUTE 'UPDATE jobs.outbox SET next_attempt=''infinity''::timestamptz,lease_token=NULL,lease_until=NULL WHERE published_at IS NULL';
    IF EXISTS(SELECT 1 FROM jobs.outbox WHERE published_at IS NULL AND
       (next_attempt IS DISTINCT FROM 'infinity'::timestamptz OR lease_token IS NOT NULL OR lease_until IS NOT NULL)) THEN
      RAISE EXCEPTION 'restored outbox remains dispatchable';
    END IF;
    EXECUTE 'ALTER TABLE jobs.outbox FORCE ROW LEVEL SECURITY';
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM auth.session WHERE revoked_at IS NULL)
     OR EXISTS (SELECT 1 FROM auth.device_challenge WHERE consumed_at IS NULL)
     OR EXISTS (SELECT 1 FROM auth.device WHERE revoked_at IS NULL)
     OR EXISTS (SELECT 1 FROM core.channel WHERE NOT frozen)
     OR EXISTS (SELECT 1 FROM jobs.reminder WHERE completed_at IS NULL AND cancelled_at IS NULL)
  THEN RAISE EXCEPTION 'restored state is not quarantined'; END IF;
END $$;
ALTER TABLE core.channel FORCE ROW LEVEL SECURITY;
ALTER TABLE jobs.reminder FORCE ROW LEVEL SECURITY;
ALTER TABLE auth.session FORCE ROW LEVEL SECURITY;
ALTER TABLE auth.device FORCE ROW LEVEL SECURITY;
ALTER TABLE auth.device_challenge FORCE ROW LEVEL SECURITY;
DO $$ DECLARE name text; BEGIN
  FOREACH name IN ARRAY ARRAY['refresh_family','refresh_token','mfa_pending','mfa_backup_code','recovery_ticket'] LOOP
    IF to_regclass('auth.'||name) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE auth.%I FORCE ROW LEVEL SECURITY',name);
    END IF;
  END LOOP;
END $$;
