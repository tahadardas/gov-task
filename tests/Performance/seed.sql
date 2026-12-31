-- SYNTHETIC PERFORMANCE ONLY: not usable password/TOTP material, not cryptographic envelopes.
-- Execute only as migration administrator in the newly created performance database.
BEGIN;
DO $$ BEGIN
 IF current_database() NOT LIKE 'gov_task_perf_%' THEN RAISE EXCEPTION 'performance database required'; END IF;
END $$;
CREATE FUNCTION pg_temp.fixture_id(prefix text,n integer) RETURNS uuid LANGUAGE sql IMMUTABLE
AS $$ SELECT md5(prefix || n::text)::uuid $$;
INSERT INTO auth.app_user(id,user_name,display_name,password_hash,totp_protected,role)
SELECT pg_temp.fixture_id('perf-user-',i),'perf-only-'||i,'Synthetic user '||i,
 'PERFORMANCE_ONLY_INVALID_HASH','PERFORMANCE_ONLY_INVALID_TOTP',
 CASE WHEN i=0 THEN 'principal' ELSE 'employee' END FROM generate_series(0,10) i;
INSERT INTO auth.device(id,user_id,credential,approved_at,approved_by,managed)
SELECT pg_temp.fixture_id('perf-device-',i),pg_temp.fixture_id('perf-user-',i),
 decode(repeat('ab',64),'hex'),now(),pg_temp.fixture_id('perf-user-',0),true FROM generate_series(0,10) i;
INSERT INTO auth.session(id,user_id,device_id,expires_at)
SELECT pg_temp.fixture_id('perf-session-',i),pg_temp.fixture_id('perf-user-',i),
 pg_temp.fixture_id('perf-device-',i),now()+interval '1 hour' FROM generate_series(0,10) i;
INSERT INTO core.task(id,public_reference,encrypted_payload,phase,priority,due_at,owner_id,assigned_at)
SELECT pg_temp.fixture_id('perf-task-',i),'PERF-'||lpad(i::text,5,'0'),decode(repeat('cd',512),'hex'),
 (ARRAY['assigned','active','review','closed','cancelled'])[1+i%5]::core.task_phase,
 (1+i%4)::smallint,timestamptz '2026-12-01 00:00:00+00'+i*interval '1 minute',
 pg_temp.fixture_id('perf-user-',0),now() FROM generate_series(1,10000) i;
INSERT INTO core.task_member(task_id,person_id,owner_id,chat,lead)
SELECT pg_temp.fixture_id('perf-task-',i),pg_temp.fixture_id('perf-user-',1+(i+j)%10),
 pg_temp.fixture_id('perf-user-',0),true,j=0 FROM generate_series(1,10000) i CROSS JOIN generate_series(0,1) j;
INSERT INTO core.channel(task_id,kind,epoch,next_sequence,frozen)
SELECT id,'WORK',0,CASE WHEN public_reference='PERF-00001' THEN 1001 ELSE 11 END,false FROM core.task;
INSERT INTO core.channel_device(task_id,channel,device_id,can_write)
SELECT m.task_id,'WORK',d.id,true FROM core.task_member m JOIN auth.device d ON d.user_id=m.person_id
UNION ALL SELECT t.id,'WORK',pg_temp.fixture_id('perf-device-',0),true FROM core.task t;
-- One hot task has 1,000 packets; 9,900 tasks have 10 each. Total exactly 100,000.
INSERT INTO core.packet(id,task_id,channel,kind,epoch,sequence_no,sender_device,sealed_payload,idempotency_key,payload_hash)
SELECT pg_temp.fixture_id('perf-packet-',i),pg_temp.fixture_id('perf-task-',CASE WHEN i<=1000 THEN 1 ELSE 101+(i-1001)/10 END),
 'WORK','application',0,CASE WHEN i<=1000 THEN i ELSE 1+(i-1001)%10 END,
 pg_temp.fixture_id('perf-device-',0),decode(repeat('ef',1024),'hex'),
 pg_temp.fixture_id('perf-idempotency-',i),decode(repeat('12',32),'hex') FROM generate_series(1,100000) i;
INSERT INTO jobs.reminder(id,task_id,recipient_id,kind,run_at)
SELECT pg_temp.fixture_id('perf-reminder-',i),pg_temp.fixture_id('perf-task-',1+(i-1)%10000),
 pg_temp.fixture_id('perf-user-',1+i%10),'due',now()-interval '1 day'+i*interval '1 second'
 FROM generate_series(1,60000) i;
COMMIT;
ANALYZE;
