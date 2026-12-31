BEGIN;
-- Reading a channel's RLS predicate also needs SELECT on its membership table.
GRANT SELECT ON core.channel_device TO rt_api;
-- Obstacles carry WORK content, not merely task metadata.
DROP POLICY task_scope ON core.obstacle;
CREATE POLICY obstacle_work_scope ON core.obstacle TO rt_api
 USING(EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=obstacle.task_id AND c.kind='WORK'))
 WITH CHECK(created_by=auth.user_id() AND EXISTS(SELECT 1 FROM core.channel c WHERE c.task_id=obstacle.task_id AND c.kind='WORK'));
INSERT INTO core.schema_version(version) VALUES(4);
COMMIT;
