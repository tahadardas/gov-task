-- Performance experiment only; apply exclusively to a gov_task_perf_* database.
-- Backend migration ownership remains with the parent session.
DO $$ BEGIN
 IF current_database() NOT LIKE 'gov_task_perf_%' THEN RAISE EXCEPTION 'performance database required'; END IF;
END $$;
CREATE INDEX task_metadata_page_idx ON core.task(due_at,id);
ANALYZE core.task;
