BEGIN;
-- PostgreSQL also exposes a whole-row column named "task"; prefer the explicitly declared
-- function variables in the reviewed membership function, never attacker-supplied SQL.
ALTER FUNCTION core.apply_membership(uuid,text,bigint,uuid,uuid[],uuid[],bytea,bytea) SET plpgsql.variable_conflict='use_variable';
DROP POLICY reminder_api ON jobs.reminder;
CREATE POLICY reminder_api ON jobs.reminder TO rt_api
 USING(recipient_id=auth.user_id() OR EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id AND t.owner_id=auth.user_id()))
 WITH CHECK(EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id AND (t.owner_id=auth.user_id() OR recipient_id=auth.user_id())));
CREATE FUNCTION core.set_finance_access(task_in uuid,person_in uuid,access_in text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
BEGIN
 IF access_in NOT IN('none','read','write','approve') OR NOT EXISTS(SELECT 1 FROM core.task WHERE id=task_in AND owner_id=auth.user_id())
 OR NOT EXISTS(SELECT 1 FROM auth.app_user WHERE id=auth.user_id() AND enabled AND role IN('principal','manager')) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 UPDATE core.task_member SET money_access=access_in WHERE task_id=task_in AND person_id=person_in AND removed_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'member missing' USING ERRCODE='22023'; END IF;
 UPDATE core.channel SET frozen=true WHERE task_id=task_in AND kind='FINANCE';
 IF access_in='none' THEN UPDATE core.channel_device SET removed_at=now() WHERE task_id=task_in AND channel='FINANCE' AND device_id IN(SELECT id FROM auth.device WHERE user_id=person_in); END IF;
END $$;
REVOKE ALL ON FUNCTION core.set_finance_access(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.set_finance_access(uuid,uuid,text) TO rt_api;
CREATE FUNCTION core.claim_key_package(task_in uuid,kind_in text,device_in uuid) RETURNS bytea
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,core,auth AS $$
DECLARE result bytea;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM core.task WHERE id=task_in AND owner_id=auth.user_id()) OR NOT EXISTS(SELECT 1 FROM auth.app_user WHERE id=auth.user_id() AND enabled AND role IN('principal','manager'))
 OR NOT EXISTS(SELECT 1 FROM auth.device d JOIN auth.app_user u ON u.id=d.user_id WHERE d.id=device_in AND d.approved_at IS NOT NULL AND d.revoked_at IS NULL AND u.enabled AND (u.id=auth.user_id() OR EXISTS(SELECT 1 FROM core.task_member m WHERE m.task_id=task_in AND m.person_id=u.id AND m.removed_at IS NULL AND (kind_in<>'FINANCE' OR m.money_access<>'none'))) AND(kind_in<>'RESTRICTED' OR d.managed))
 THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 WITH chosen AS(SELECT id FROM core.key_package WHERE device_id=device_in AND consumed_at IS NULL AND expires_at>now() ORDER BY expires_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE core.key_package SET consumed_at=now() WHERE id IN(SELECT id FROM chosen) RETURNING package INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION core.claim_key_package(uuid,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.claim_key_package(uuid,text,uuid) TO rt_api;
INSERT INTO core.schema_version(version) VALUES(7);
COMMIT;
