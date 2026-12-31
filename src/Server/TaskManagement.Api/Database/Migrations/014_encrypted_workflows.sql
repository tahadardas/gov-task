-- Enrolled channel transport, reliable claims, and atomic financial ciphertext packets.
BEGIN;
CREATE FUNCTION auth.crypto_device_valid() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth AS $$ SELECT EXISTS(SELECT 1 FROM auth.device WHERE id=auth.device_id() AND revoked_at IS NULL AND mls_credential IS NOT NULL AND mls_expires_at>now()) $$;
REVOKE ALL ON FUNCTION auth.crypto_device_valid() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.crypto_device_valid() TO rt_api;
DROP POLICY key_package_self ON core.key_package;
CREATE POLICY key_package_self ON core.key_package TO rt_api USING(device_id=auth.device_id()) WITH CHECK(device_id=auth.device_id() AND auth.crypto_device_valid());
ALTER FUNCTION core.apply_membership(uuid,text,bigint,uuid,uuid[],uuid[],bytea,bytea) RENAME TO apply_membership_enrolled;
REVOKE EXECUTE ON FUNCTION core.apply_membership_enrolled(uuid,text,bigint,uuid,uuid[],uuid[],bytea,bytea) FROM rt_api;
CREATE FUNCTION core.apply_membership(task uuid,kind_in text,base bigint,update_in uuid,devices uuid[],writes uuid[],commit_in bytea,welcome_in bytea) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
BEGIN
 IF NOT auth.crypto_device_valid() THEN RAISE EXCEPTION 'verified credential required' USING ERRCODE='42501'; END IF;
 RETURN core.apply_membership_enrolled(task,kind_in,base,update_in,devices,writes,commit_in,welcome_in);
END $$;
REVOKE ALL ON FUNCTION core.apply_membership(uuid,text,bigint,uuid,uuid[],uuid[],bytea,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.apply_membership(uuid,text,bigint,uuid,uuid[],uuid[],bytea,bytea) TO rt_api;
DROP POLICY channel_read ON core.channel;
CREATE POLICY channel_read ON core.channel FOR SELECT TO rt_api USING(auth.crypto_device_valid() AND EXISTS(SELECT 1 FROM core.channel_device d WHERE d.task_id=channel.task_id AND d.channel=kind AND d.device_id=auth.device_id() AND d.removed_at IS NULL));
CREATE TABLE core.key_package_claim (
 actor_device uuid NOT NULL REFERENCES auth.device(id), ticket uuid NOT NULL,
 task_id uuid NOT NULL REFERENCES core.task(id), channel text NOT NULL, device_id uuid NOT NULL REFERENCES auth.device(id),
 package bytea NOT NULL, PRIMARY KEY(actor_device,ticket)
);
ALTER TABLE core.key_package_claim ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.key_package_claim FORCE ROW LEVEL SECURITY;
CREATE POLICY backup_read ON core.key_package_claim FOR SELECT TO rt_backup USING(true);
GRANT SELECT ON core.key_package_claim TO rt_backup;
CREATE FUNCTION core.claim_key_package(task_in uuid,kind_in text,device_in uuid,ticket_in uuid) RETURNS bytea
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
DECLARE prior core.key_package_claim; result bytea;
BEGIN
 IF kind_in NOT IN('WORK','CHAT','FINANCE','RESTRICTED') OR NOT auth.crypto_device_valid()
 OR NOT EXISTS(SELECT 1 FROM auth.device WHERE id=device_in AND revoked_at IS NULL AND mls_credential IS NOT NULL AND mls_expires_at>now())
 OR NOT EXISTS(SELECT 1 FROM core.task WHERE id=task_in AND owner_id=auth.user_id()) THEN RAISE EXCEPTION 'verified credential required' USING ERRCODE='42501'; END IF;
 IF ticket_in IS NOT NULL THEN
  IF ticket_in='00000000-0000-0000-0000-000000000000' THEN RAISE EXCEPTION 'invalid ticket' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(auth.device_id()::text||ticket_in::text,0));
  SELECT * INTO prior FROM core.key_package_claim WHERE actor_device=auth.device_id() AND ticket=ticket_in;
  IF prior.ticket IS NOT NULL THEN
   IF prior.task_id<>task_in OR prior.channel<>kind_in OR prior.device_id<>device_in THEN RAISE EXCEPTION 'ticket conflict' USING ERRCODE='23505'; END IF;
   RETURN prior.package;
  END IF;
 END IF;
 result=core.claim_key_package(task_in,kind_in,device_in);
 IF result IS NOT NULL AND ticket_in IS NOT NULL THEN INSERT INTO core.key_package_claim VALUES(auth.device_id(),ticket_in,task_in,kind_in,device_in,result); END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION core.claim_key_package(uuid,text,uuid,uuid) FROM PUBLIC;
-- Only the credential-gated, retry-safe surface is callable by runtime.
REVOKE EXECUTE ON FUNCTION core.claim_key_package(uuid,text,uuid) FROM rt_api;
GRANT EXECUTE ON FUNCTION core.claim_key_package(uuid,text,uuid,uuid) TO rt_api;
CREATE FUNCTION core.finance_packet(task_in uuid,key_in uuid,epoch_in bigint,payload_in bytea,decision_in boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
DECLARE ch core.channel; packet_id uuid;
BEGIN
 SELECT * INTO ch FROM core.channel WHERE task_id=task_in AND kind='FINANCE' FOR UPDATE;
 IF NOT auth.crypto_device_valid() OR NOT EXISTS(SELECT 1 FROM core.channel_device WHERE task_id=task_in AND channel='FINANCE' AND device_id=auth.device_id() AND removed_at IS NULL AND (can_write OR decision_in AND EXISTS(SELECT 1 FROM auth.app_user WHERE id=auth.user_id() AND role IN('principal','manager')) AND (EXISTS(SELECT 1 FROM core.task_member WHERE task_id=task_in AND person_id=auth.user_id() AND money_access='approve' AND removed_at IS NULL) OR EXISTS(SELECT 1 FROM core.task WHERE id=task_in AND owner_id=auth.user_id())))) THEN RAISE EXCEPTION 'finance permission missing' USING ERRCODE='42501'; END IF;
 IF ch.epoch IS NULL OR ch.frozen OR ch.epoch<>epoch_in THEN RAISE EXCEPTION 'epoch conflict' USING ERRCODE='40001'; END IF;
 IF key_in IS NULL OR key_in='00000000-0000-0000-0000-000000000000' OR octet_length(payload_in) NOT BETWEEN 1 AND 1048576 THEN RAISE EXCEPTION 'invalid packet' USING ERRCODE='22023'; END IF;
 packet_id=gen_random_uuid();
 INSERT INTO core.packet(id,task_id,channel,kind,epoch,sequence_no,sender_device,sealed_payload,idempotency_key,payload_hash)
 VALUES(packet_id,task_in,'FINANCE','application',ch.epoch,ch.next_sequence,auth.device_id(),payload_in,key_in,public.digest(payload_in,'sha256'));
 UPDATE core.channel SET next_sequence=next_sequence+1 WHERE task_id=task_in AND kind='FINANCE';
 PERFORM core.queue_packet(packet_id);
 RETURN packet_id;
END $$;
REVOKE ALL ON FUNCTION core.finance_packet(uuid,uuid,bigint,bytea,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.finance_packet(uuid,uuid,bigint,bytea,boolean) TO rt_api;
INSERT INTO core.schema_version(version) VALUES(14);
COMMIT;
