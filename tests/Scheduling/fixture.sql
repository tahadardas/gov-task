\set ON_ERROR_STOP on
INSERT INTO auth.app_user(id,user_name,display_name,password_hash,totp_protected,role,enabled) VALUES
 ('00000000-0000-0000-0000-000000000001','owner','owner','hash','protected','manager',true),
 ('00000000-0000-0000-0000-000000000002','member','member','hash','protected','employee',true),
 ('00000000-0000-0000-0000-000000000003','other','other','hash','protected','employee',true),
 ('00000000-0000-0000-0000-000000000004','disabled','disabled','hash','protected','employee',false);
INSERT INTO auth.device(id,user_id,credential,approved_at) SELECT
 ('00000000-0000-0000-0000-'||lpad((10+i)::text,12,'0'))::uuid,
 ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,decode(repeat('01',32),'hex'),now() FROM generate_series(1,4) i;
INSERT INTO auth.session(id,user_id,device_id,expires_at) SELECT
 ('00000000-0000-0000-0000-'||lpad((20+i)::text,12,'0'))::uuid,
 ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,
 ('00000000-0000-0000-0000-'||lpad((10+i)::text,12,'0'))::uuid,now()+interval '1 day' FROM generate_series(1,4) i;
INSERT INTO core.task(id,public_reference,encrypted_payload,phase,priority,due_at,owner_id) SELECT
 ('00000000-0000-0000-0000-'||lpad((30+i)::text,12,'0'))::uuid,'SCHED-'||i,decode('01','hex'),
 CASE i WHEN 2 THEN 'closed' WHEN 3 THEN 'closed' WHEN 4 THEN 'review' WHEN 5 THEN 'cancelled' ELSE 'active' END::core.task_phase,
 1,CASE WHEN i=7 THEN now()+interval '1 day' ELSE now()-interval '1 day' END,'00000000-0000-0000-0000-000000000001'
 FROM generate_series(1,8) i;
INSERT INTO core.task_member(task_id,person_id,money_access,removed_at) SELECT id,'00000000-0000-0000-0000-000000000002','read',
 CASE WHEN public_reference='SCHED-6' THEN now() ELSE NULL END FROM core.task;
INSERT INTO core.expense(id,task_id,submitted_by,sealed_details,state) VALUES
 ('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-000000000032','00000000-0000-0000-0000-000000000002',decode('01','hex'),'submitted');
INSERT INTO core.obstacle(id,task_id,created_by,severity,sealed_description) VALUES
 ('00000000-0000-0000-0000-000000000052','00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000002',1,decode('01','hex'));
