-- EXPLAIN ANALYZE on 10k tasks showed the phase-leading index cannot serve
-- the unfiltered keyset order. See docs/PERFORMANCE-AR.md for baseline/candidate evidence.
BEGIN;
CREATE INDEX task_metadata_page_idx ON core.task(due_at,id);
INSERT INTO core.schema_version(version) VALUES(8);
COMMIT;
