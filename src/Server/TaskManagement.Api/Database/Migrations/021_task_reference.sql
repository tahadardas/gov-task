-- Human-readable task references (T-YYYY-000123) for new tasks. Existing references are unchanged.
-- The counter is global and monotonic; gaps after rolled-back inserts are expected and harmless.
BEGIN;
CREATE SEQUENCE IF NOT EXISTS core.task_reference_seq AS bigint START 1 INCREMENT 1 NO CYCLE;
GRANT USAGE ON SEQUENCE core.task_reference_seq TO rt_api;
INSERT INTO core.schema_version(version) VALUES(21);
COMMIT;
