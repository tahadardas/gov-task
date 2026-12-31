BEGIN;
ALTER TABLE jobs.outbox ADD COLUMN packet_id uuid REFERENCES core.packet(id);
ALTER TABLE jobs.outbox ADD CONSTRAINT outbox_packet_recipient UNIQUE(packet_id,recipient_id);
CREATE FUNCTION core.queue_packet(packet_in uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,auth,jobs AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM core.packet WHERE id=packet_in AND sender_device=auth.device_id()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 INSERT INTO jobs.outbox(recipient_id,task_id,packet_id)
 SELECT DISTINCT dv.user_id,p.task_id,p.id FROM core.packet p
 JOIN core.channel_device cd ON cd.task_id=p.task_id AND cd.channel=p.channel AND cd.removed_at IS NULL
 JOIN auth.device dv ON dv.id=cd.device_id AND dv.revoked_at IS NULL
 JOIN auth.app_user u ON u.id=dv.user_id AND u.enabled
 WHERE p.id=packet_in ON CONFLICT(packet_id,recipient_id) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION core.queue_packet(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.queue_packet(uuid) TO rt_api;
CREATE INDEX challenge_expiry_idx ON auth.device_challenge(expires_at,id);
CREATE FUNCTION auth.prune_challenges() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,auth AS $$
DECLARE affected integer;
BEGIN
 WITH expired AS(SELECT id FROM auth.device_challenge WHERE expires_at<now()-interval '1 hour' ORDER BY expires_at,id LIMIT 1000)
 DELETE FROM auth.device_challenge WHERE id IN(SELECT id FROM expired);
 GET DIAGNOSTICS affected=ROW_COUNT;RETURN affected;
END $$;
REVOKE ALL ON FUNCTION auth.prune_challenges() FROM PUBLIC;
GRANT USAGE ON SCHEMA auth TO rt_scheduler;
GRANT EXECUTE ON FUNCTION auth.prune_challenges() TO rt_scheduler;
INSERT INTO core.schema_version(version) VALUES(9);
COMMIT;
