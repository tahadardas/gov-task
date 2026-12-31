BEGIN;
ALTER TABLE auth.session ADD COLUMN client text NOT NULL DEFAULT 'unknown' CHECK(client IN ('web','android','unknown'));
ALTER TABLE auth.device ADD COLUMN mls_credential bytea;
ALTER TABLE core.membership_update ADD COLUMN device_ids uuid[];
ALTER TABLE core.membership_update ADD COLUMN writer_ids uuid[];
ALTER TABLE core.membership_update ADD COLUMN welcome_hash bytea;
CREATE TABLE core.key_package (
 id uuid PRIMARY KEY, device_id uuid NOT NULL REFERENCES auth.device(id), package bytea NOT NULL CHECK(octet_length(package) BETWEEN 1 AND 16384),
 fingerprint bytea NOT NULL UNIQUE, expires_at timestamptz NOT NULL, consumed_at timestamptz
);
ALTER TABLE core.key_package ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.key_package FORCE ROW LEVEL SECURITY;
CREATE POLICY key_package_self ON core.key_package TO rt_api USING(device_id=auth.device_id()) WITH CHECK(device_id=auth.device_id());
GRANT SELECT,INSERT ON core.key_package TO rt_api;
CREATE TABLE core.welcome (
 update_id uuid NOT NULL REFERENCES core.membership_update(id), device_id uuid NOT NULL REFERENCES auth.device(id),
 sealed_welcome bytea NOT NULL CHECK(octet_length(sealed_welcome) BETWEEN 1 AND 1048576),
 PRIMARY KEY(update_id,device_id)
);
ALTER TABLE core.welcome ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.welcome FORCE ROW LEVEL SECURITY;
CREATE POLICY welcome_self ON core.welcome FOR SELECT TO rt_api USING(device_id=auth.device_id());
GRANT SELECT ON core.welcome TO rt_api;
DROP POLICY obstacle_work_scope ON core.obstacle;
CREATE POLICY obstacle_read ON core.obstacle FOR SELECT TO rt_api USING(EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=obstacle.task_id AND c.kind='WORK'));
CREATE POLICY obstacle_insert ON core.obstacle FOR INSERT TO rt_api WITH CHECK(created_by=auth.user_id() AND EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=obstacle.task_id AND c.kind='WORK'));
CREATE POLICY obstacle_update ON core.obstacle FOR UPDATE TO rt_api USING(EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=obstacle.task_id AND c.kind='WORK')) WITH CHECK(EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=obstacle.task_id AND c.kind='WORK'));
-- This transports MLS bytes; clients must validate them with OpenMLS/pinned authority before merging.
-- The migration owner of this function needs BYPASSRLS; no runtime role receives it.
CREATE FUNCTION core.apply_membership(task uuid,kind_in text,base bigint,update_in uuid,devices uuid[],writes uuid[],commit_in bytea,welcome_in bytea)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
DECLARE owner uuid; current_epoch bigint; u uuid; d uuid; device uuid; prior core.membership_update;
BEGIN
 u=auth.user_id();d=auth.device_id();
 IF NOT EXISTS(SELECT 1 FROM auth.session s JOIN auth.app_user a ON a.id=s.user_id JOIN auth.device dv ON dv.id=s.device_id
 WHERE s.id=nullif(current_setting('gov.session_id',true),'')::uuid AND s.user_id=u AND s.device_id=d AND s.expires_at>now() AND s.revoked_at IS NULL AND a.enabled AND a.role IN('principal','manager') AND dv.revoked_at IS NULL) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 SELECT owner_id INTO owner FROM core.task WHERE id=task;
 IF owner IS DISTINCT FROM u THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF cardinality(devices) NOT BETWEEN 1 AND 50 OR cardinality(devices)<>(SELECT count(DISTINCT x) FROM unnest(devices)x) OR NOT writes<@devices
 OR octet_length(commit_in) NOT BETWEEN 1 AND 1048576 THEN RAISE EXCEPTION 'invalid membership' USING ERRCODE='22023'; END IF;
 SELECT epoch INTO current_epoch FROM core.channel WHERE task_id=task AND kind=kind_in FOR UPDATE;
 SELECT * INTO prior FROM core.membership_update WHERE id=update_in;
 IF prior.id IS NOT NULL THEN
  IF prior.task_id<>task OR prior.channel<>kind_in OR prior.base_epoch<>base OR prior.sealed_commit<>commit_in OR prior.device_ids<>devices OR prior.writer_ids<>writes
  OR prior.welcome_hash IS DISTINCT FROM public.digest(welcome_in,'sha256') THEN RAISE EXCEPTION 'idempotency conflict' USING ERRCODE='23505'; END IF;
  RETURN base+1;
 END IF;
 IF current_epoch IS NULL OR current_epoch<>base THEN RAISE EXCEPTION 'epoch conflict' USING ERRCODE='40001'; END IF;
 FOREACH device IN ARRAY devices LOOP
  IF NOT EXISTS(SELECT 1 FROM auth.device dv JOIN auth.app_user a ON a.id=dv.user_id
   WHERE dv.id=device AND dv.approved_at IS NOT NULL AND dv.revoked_at IS NULL AND a.enabled
   AND (a.id=owner OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=task AND m.person_id=a.id AND m.removed_at IS NULL))
   AND (kind_in<>'FINANCE' OR a.id=owner OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=task AND m.person_id=a.id AND m.money_access IN ('read','write','approve') AND m.removed_at IS NULL))
   AND (kind_in<>'RESTRICTED' OR dv.managed)) THEN RAISE EXCEPTION 'ineligible device' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF kind_in='RESTRICTED' AND NOT EXISTS(SELECT 1 FROM auth.session s JOIN auth.device dv ON dv.id=s.device_id WHERE s.id=nullif(current_setting('gov.session_id',true),'')::uuid AND s.client='android' AND dv.managed) THEN RAISE EXCEPTION 'restricted unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO core.membership_update(id,task_id,channel,base_epoch,sealed_commit,created_by,device_ids,writer_ids,welcome_hash) VALUES(update_in,task,kind_in,base,commit_in,d,devices,writes,public.digest(welcome_in,'sha256'));
 UPDATE core.channel_device SET removed_at=now() WHERE task_id=task AND channel=kind_in AND removed_at IS NULL AND NOT device_id=ANY(devices);
 INSERT INTO core.channel_device(task_id,channel,device_id,can_write) SELECT task,kind_in,x,x=ANY(writes) FROM unnest(devices)x
 ON CONFLICT(task_id,channel,device_id) DO UPDATE SET removed_at=NULL,can_write=EXCLUDED.can_write;
 IF welcome_in IS NOT NULL THEN
  INSERT INTO core.welcome(update_id,device_id,sealed_welcome) SELECT update_in,x,welcome_in FROM unnest(devices)x;
 END IF;
 UPDATE core.channel SET epoch=base+1,frozen=false WHERE task_id=task AND kind=kind_in;
 RETURN base+1;
END $$;
REVOKE ALL ON FUNCTION core.apply_membership(uuid,text,bigint,uuid,uuid[],uuid[],bytea,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.apply_membership(uuid,text,bigint,uuid,uuid[],uuid[],bytea,bytea) TO rt_api;
INSERT INTO core.schema_version(version) VALUES(6);
COMMIT;
