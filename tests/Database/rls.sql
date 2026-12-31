\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.app_user(id,user_name,display_name,password_hash,totp_protected,role) VALUES
('10000000-0000-0000-0000-000000000001','testmanager','synthetic','unused','unused','principal'),
('10000000-0000-0000-0000-000000000002','testemployee','synthetic','unused','unused','employee'),
('10000000-0000-0000-0000-000000000003','testoutsider','synthetic','unused','unused','employee');
INSERT INTO auth.device(id,user_id,credential,approved_at) SELECT ('20000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,('10000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,decode(repeat('ab',32),'hex'),now() FROM generate_series(1,3)n;
INSERT INTO auth.session(id,user_id,device_id,expires_at) SELECT ('30000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,('10000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,('20000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,now()+interval '1 hour' FROM generate_series(1,3)n;
INSERT INTO core.task(id,public_reference,encrypted_payload,priority,due_at,owner_id) VALUES('40000000-0000-0000-0000-000000000001','synthetic-rls',decode('aabb','hex'),1,now(),'10000000-0000-0000-0000-000000000001');
INSERT INTO core.task_member(task_id,person_id,chat,owner_id) VALUES('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',true,'10000000-0000-0000-0000-000000000001');
SET LOCAL ROLE test_runtime;
DO $$ BEGIN
 BEGIN PERFORM count(*) FROM auth.app_user; RAISE EXCEPTION 'runtime read identity secrets'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT auth.bind_session('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000002');
DO $$ BEGIN IF (SELECT count(*) FROM core.task)<>1 THEN RAISE EXCEPTION 'employee cannot see assigned task'; END IF; END $$;
SELECT auth.bind_session('10000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000003');
DO $$ BEGIN IF EXISTS(SELECT 1 FROM core.task) THEN RAISE EXCEPTION 'BOLA outsider leak'; END IF; END $$;
DO $$ BEGIN
 BEGIN PERFORM auth.bind_session('10000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000003');RAISE EXCEPTION 'device mismatch accepted'; EXCEPTION WHEN invalid_authorization_specification THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE test_identity;
DO $$ BEGIN IF (SELECT count(*) FROM auth.app_user WHERE id IN('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000003'))<>3 THEN RAISE EXCEPTION 'identity RLS denied service'; END IF; END $$;
RESET ROLE;
SET LOCAL ROLE rt_backup;
DO $$ BEGIN IF (SELECT count(*) FROM auth.app_user WHERE id IN('10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000003'))<>3 THEN RAISE EXCEPTION 'backup RLS incomplete'; END IF; IF NOT EXISTS(SELECT 1 FROM core.task WHERE id='40000000-0000-0000-0000-000000000001') THEN RAISE EXCEPTION 'backup task RLS incomplete'; END IF; END $$;
RESET ROLE;
ROLLBACK;
-- All test data and context are gone; next connection transaction is anonymous.
BEGIN;
SET LOCAL ROLE test_runtime;
DO $$ BEGIN IF nullif(current_setting('gov.user_id',true),'') IS NOT NULL THEN RAISE EXCEPTION 'pooled context leak'; END IF; IF EXISTS(SELECT 1 FROM core.task) THEN RAISE EXCEPTION 'anonymous DB leak'; END IF; END $$;
ROLLBACK;
SELECT 'PASS RLS: assigned visibility, outsider exclusion, device mismatch, transaction context reset' AS result;
