BEGIN;
ALTER TABLE core.task_transition ADD COLUMN message_id uuid;
ALTER TABLE core.task_transition ADD COLUMN packet_id uuid REFERENCES core.packet(id);
ALTER TABLE core.task_transition ADD COLUMN epoch bigint CHECK(epoch>=0);
ALTER TABLE core.obstacle ADD COLUMN description_epoch bigint CHECK(description_epoch>=0);
ALTER TABLE core.obstacle ADD COLUMN description_packet_id uuid REFERENCES core.packet(id);
ALTER TABLE core.obstacle ADD COLUMN resolution_message_id uuid;
ALTER TABLE core.obstacle ADD COLUMN resolution_epoch bigint CHECK(resolution_epoch>=0);
ALTER TABLE core.obstacle ADD COLUMN resolution_packet_id uuid REFERENCES core.packet(id);
ALTER TABLE core.obstacle ADD CONSTRAINT obstacle_task_identity UNIQUE(id,task_id);
CREATE TABLE core.obstacle_event (
 id uuid PRIMARY KEY,obstacle_id uuid NOT NULL,task_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES auth.app_user(id),
 sealed_resolution bytea NOT NULL,revision bigint NOT NULL,message_id uuid NOT NULL,epoch bigint NOT NULL CHECK(epoch>=0),
 packet_id uuid NOT NULL REFERENCES core.packet(id),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(obstacle_id,task_id) REFERENCES core.obstacle(id,task_id),UNIQUE(obstacle_id,revision)
);
ALTER TABLE core.obstacle_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.obstacle_event FORCE ROW LEVEL SECURITY;
CREATE POLICY obstacle_event_read ON core.obstacle_event FOR SELECT TO rt_api USING(EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=obstacle_event.task_id AND c.kind='WORK'));
CREATE POLICY obstacle_event_insert ON core.obstacle_event FOR INSERT TO rt_api WITH CHECK(actor_id=(SELECT auth.user_id()) AND EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=obstacle_event.task_id AND c.kind='WORK'));
CREATE POLICY backup_read ON core.obstacle_event FOR SELECT TO rt_backup USING(true);
GRANT SELECT,INSERT ON core.obstacle_event TO rt_api;
GRANT SELECT ON core.obstacle_event TO rt_backup;
CREATE FUNCTION core.work_packet(task_in uuid,key_in uuid,epoch_in bigint,payload_in bytea) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
DECLARE ch core.channel; packet_id uuid;
BEGIN
 SELECT * INTO ch FROM core.channel WHERE task_id=task_in AND kind='WORK' FOR UPDATE;
 IF NOT auth.crypto_device_valid() OR NOT EXISTS(SELECT 1 FROM core.channel_device d WHERE d.task_id=task_in AND d.channel='WORK' AND d.device_id=auth.device_id() AND d.removed_at IS NULL AND d.can_write)
 THEN RAISE EXCEPTION 'WORK write membership required' USING ERRCODE='42501'; END IF;
 IF ch.epoch IS NULL OR ch.frozen OR ch.epoch<>epoch_in THEN RAISE EXCEPTION 'WORK stale epoch or frozen' USING ERRCODE='40001'; END IF;
 IF key_in IS NULL OR key_in='00000000-0000-0000-0000-000000000000' OR epoch_in IS NULL OR octet_length(payload_in) NOT BETWEEN 1 AND 1048576 THEN RAISE EXCEPTION 'invalid WORK packet' USING ERRCODE='22023'; END IF;
 packet_id=gen_random_uuid();
 INSERT INTO core.packet(id,task_id,channel,kind,epoch,sequence_no,sender_device,sealed_payload,idempotency_key,payload_hash)
 VALUES(packet_id,task_in,'WORK','application',ch.epoch,ch.next_sequence,auth.device_id(),payload_in,key_in,public.digest(payload_in,'sha256'));
 UPDATE core.channel SET next_sequence=next_sequence+1 WHERE task_id=task_in AND kind='WORK';
 PERFORM core.queue_packet(packet_id);RETURN packet_id;
END $$;
REVOKE ALL ON FUNCTION core.work_packet(uuid,uuid,bigint,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.work_packet(uuid,uuid,bigint,bytea) TO rt_api;
CREATE FUNCTION core.work_responsible(task_in uuid,person_in uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
 SELECT EXISTS(SELECT 1 FROM core.task t JOIN auth.app_user u ON u.id=person_in AND u.enabled WHERE t.id=task_in
 AND (t.owner_id=auth.user_id() OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=t.id AND m.person_id=auth.user_id() AND m.removed_at IS NULL))
 AND (t.owner_id=person_in OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=t.id AND m.person_id=person_in AND m.removed_at IS NULL)))
$$;
REVOKE ALL ON FUNCTION core.work_responsible(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.work_responsible(uuid,uuid) TO rt_api;
-- Task history remains metadata-visible, but the ciphertext and even proof
-- pointers must cross a separate live WORK membership boundary.
REVOKE SELECT ON core.task_transition FROM rt_api;
GRANT SELECT(id,task_id,actor_id,from_phase,to_phase,revision,created_at) ON core.task_transition TO rt_api;
CREATE FUNCTION core.work_history_proof(transition_in bigint) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
 SELECT jsonb_build_object('encryptedReason',replace(encode(t.encrypted_reason,'base64'),E'\n',''),'messageId',t.message_id,'epoch',t.epoch,'packetId',t.packet_id)
 FROM core.task_transition t WHERE t.id=transition_in AND t.encrypted_reason IS NOT NULL AND auth.crypto_device_valid()
 AND EXISTS(SELECT 1 FROM core.channel_device d WHERE d.task_id=t.task_id AND d.channel='WORK' AND d.device_id=auth.device_id() AND d.removed_at IS NULL)
$$;
REVOKE ALL ON FUNCTION core.work_history_proof(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.work_history_proof(bigint) TO rt_api;
CREATE FUNCTION core.guard_work_proof() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
DECLARE task_in uuid; key_in uuid; packet_in uuid; epoch_in bigint; payload_in bytea;
BEGIN
 IF TG_TABLE_NAME='task_transition' THEN
  IF NEW.actor_id IS DISTINCT FROM auth.user_id() THEN RAISE EXCEPTION 'transition actor mismatch' USING ERRCODE='42501'; END IF;
  IF NEW.encrypted_reason IS NULL THEN
   IF NEW.message_id IS NOT NULL OR NEW.packet_id IS NOT NULL OR NEW.epoch IS NOT NULL THEN RAISE EXCEPTION 'unexpected proof pointer' USING ERRCODE='22023'; END IF;
   RETURN NEW;
  END IF;
  task_in=NEW.task_id;key_in=NEW.message_id;packet_in=NEW.packet_id;epoch_in=NEW.epoch;payload_in=NEW.encrypted_reason;
 ELSIF TG_TABLE_NAME='obstacle' THEN
  task_in=NEW.task_id;
  IF TG_OP='INSERT' THEN key_in=NEW.id;packet_in=NEW.description_packet_id;epoch_in=NEW.description_epoch;payload_in=NEW.sealed_description;
  ELSE
   IF (NEW.id,NEW.task_id,NEW.created_by,NEW.severity,NEW.responsible_id,NEW.follow_up_at,NEW.sealed_description,NEW.description_epoch,NEW.description_packet_id,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.task_id,OLD.created_by,OLD.severity,OLD.responsible_id,OLD.follow_up_at,OLD.sealed_description,OLD.description_epoch,OLD.description_packet_id,OLD.created_at)
   THEN RAISE EXCEPTION 'immutable obstacle description' USING ERRCODE='42501'; END IF;
   IF NOT coalesce(OLD.created_by=auth.user_id() OR OLD.responsible_id=auth.user_id() OR auth.has_permission('task.edit'),false) THEN RAISE EXCEPTION 'obstacle resolution permission missing' USING ERRCODE='42501'; END IF;
   key_in=NEW.resolution_message_id;packet_in=NEW.resolution_packet_id;epoch_in=NEW.resolution_epoch;payload_in=NEW.sealed_resolution;
   IF OLD.resolved_at IS NOT NULL OR NEW.resolved_at IS NULL OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'invalid obstacle resolution' USING ERRCODE='42501'; END IF;
  END IF;
 ELSE task_in=NEW.task_id;key_in=NEW.message_id;packet_in=NEW.packet_id;epoch_in=NEW.epoch;payload_in=NEW.sealed_resolution;
  IF NEW.actor_id IS DISTINCT FROM auth.user_id() THEN RAISE EXCEPTION 'obstacle event actor mismatch' USING ERRCODE='42501'; END IF;
 END IF;
 IF NOT auth.crypto_device_valid() OR key_in IS NULL OR packet_in IS NULL OR epoch_in IS NULL OR payload_in IS NULL OR NOT EXISTS(
  SELECT 1 FROM core.packet p JOIN core.channel c ON c.task_id=p.task_id AND c.kind=p.channel
  JOIN core.channel_device d ON d.task_id=c.task_id AND d.channel=c.kind AND d.device_id=auth.device_id()
  WHERE p.id=packet_in AND p.task_id=task_in AND p.channel='WORK' AND p.kind='application' AND p.idempotency_key=key_in AND p.epoch=epoch_in
  AND c.epoch=epoch_in AND NOT c.frozen AND d.removed_at IS NULL AND d.can_write AND p.sender_device=auth.device_id() AND p.sealed_payload=payload_in AND p.created_at=now())
 THEN RAISE EXCEPTION 'matching current-epoch WORK packet required' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.guard_work_proof() FROM PUBLIC;
CREATE TRIGGER transition_work_proof BEFORE INSERT ON core.task_transition FOR EACH ROW EXECUTE FUNCTION core.guard_work_proof();
CREATE TRIGGER obstacle_work_proof BEFORE INSERT OR UPDATE ON core.obstacle FOR EACH ROW EXECUTE FUNCTION core.guard_work_proof();
CREATE TRIGGER obstacle_event_work_proof BEFORE INSERT ON core.obstacle_event FOR EACH ROW EXECUTE FUNCTION core.guard_work_proof();
CREATE FUNCTION core.require_obstacle_event() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM core.obstacle_event e WHERE e.obstacle_id=NEW.id AND e.task_id=NEW.task_id AND e.revision=NEW.revision
 AND e.actor_id=auth.user_id() AND e.message_id=NEW.resolution_message_id AND e.packet_id=NEW.resolution_packet_id AND e.epoch=NEW.resolution_epoch AND e.sealed_resolution=NEW.sealed_resolution)
 THEN RAISE EXCEPTION 'immutable obstacle resolution event required' USING ERRCODE='42501'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION core.require_obstacle_event() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER obstacle_resolution_event AFTER UPDATE ON core.obstacle DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION core.require_obstacle_event();
INSERT INTO core.schema_version(version) VALUES(19);
COMMIT;
