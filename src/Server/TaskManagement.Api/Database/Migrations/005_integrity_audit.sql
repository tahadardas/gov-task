BEGIN;
ALTER TABLE core.task_member ADD COLUMN owner_id uuid;
UPDATE core.task_member m SET owner_id=t.owner_id FROM core.task t WHERE t.id=m.task_id;
ALTER TABLE core.task ADD CONSTRAINT task_owner_identity UNIQUE(id,owner_id);
ALTER TABLE core.task_member ADD CONSTRAINT member_task_owner_fk FOREIGN KEY(task_id,owner_id) REFERENCES core.task(id,owner_id) ON DELETE RESTRICT;
DROP POLICY member_read ON core.task_member;
CREATE POLICY member_read ON core.task_member FOR SELECT TO rt_api USING(person_id=auth.user_id() OR owner_id=auth.user_id());
DROP POLICY member_insert ON core.task_member;
CREATE POLICY member_insert ON core.task_member FOR INSERT TO rt_api WITH CHECK(owner_id=auth.user_id() AND EXISTS(SELECT 1 FROM core.task t WHERE t.id=task_id AND t.owner_id=auth.user_id()));
ALTER TABLE core.expense ADD CONSTRAINT expense_task_identity UNIQUE(id,task_id);
ALTER TABLE core.attachment ADD CONSTRAINT attachment_expense_same_task FOREIGN KEY(expense_id,task_id) REFERENCES core.expense(id,task_id);
ALTER TABLE core.audit_event ADD COLUMN previous_hash bytea;
ALTER TABLE core.audit_event ADD COLUMN event_hash bytea;
-- Existing audit history is retained as legacy. The first v2 event anchors its own genesis.
CREATE FUNCTION core.audit_chain() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,core,public AS $$
DECLARE prior bytea;
BEGIN
 PERFORM pg_advisory_xact_lock(864202);
 -- Assign the chain order after the lock; sequence defaults can be allocated out of commit order.
 NEW.id=nextval('core.audit_event_id_seq');
 SELECT event_hash INTO prior FROM core.audit_event WHERE event_hash IS NOT NULL ORDER BY id DESC LIMIT 1;
 NEW.previous_hash=coalesce(prior,decode(repeat('00',32),'hex'));
 NEW.event_hash=public.digest(NEW.previous_hash || convert_to(jsonb_build_object(
 'id',NEW.id,'device',NEW.actor_device,'action',NEW.action,'type',NEW.entity_type,'entity',NEW.entity_id,
 'context',NEW.context,'created',NEW.created_at AT TIME ZONE 'UTC')::text,'UTF8'),'sha256');
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION core.audit_chain() FROM PUBLIC;
CREATE TRIGGER audit_chain_before BEFORE INSERT ON core.audit_event FOR EACH ROW EXECUTE FUNCTION core.audit_chain();
INSERT INTO core.schema_version(version) VALUES(5);
COMMIT;
