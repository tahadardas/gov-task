# Synthetic PostgreSQL performance

Run from the repository root, with the parent's already running isolated PostgreSQL 18.7 cluster:

```sh
zsh tests/Performance/run.sh
# Optional measured index experiment, only before a backend migration adds the same index:
PERF_CANDIDATE_INDEX=1 zsh tests/Performance/run.sh
python3 tests/Performance/verify.py
python3 tests/Performance/verify.py tests/Performance/results/candidate-index/benchmark.json
```

The script uses the current OS administrator over the private mode-700 Unix socket at
`$TMPDIR/gov-task-security/pgsocket`, port `55439`. It creates a unique `gov_task_perf_*`
database, applies all migration SQL files in sorted filename order, seeds and analyzes it,
then opens persistent Npgsql connections as existing `test_runtime` and `test_scheduler`
roles. It never creates/alters cluster roles, restarts the cluster, modifies other databases,
or changes backend code/migrations. The database is retained, not automatically deleted.

Overrides: `PERF_PGHOST`, `PERF_PGPORT`, `PERF_DOTNET`, `PERF_OUTPUT_DIR`.
New runs save evidence under `tests/Performance/results/<unique-database>/`, preserving
the checked-in reference run. An already seeded database can be measured again before
its one-hour fixtures expire:

```sh
PERF_PGHOST="$TMPDIR/gov-task-security/pgsocket" PERF_PGPORT=55439 \
PERF_PGDATABASE=<your-gov_task_perf_database> \
/opt/homebrew/opt/dotnet@10/bin/dotnet run \
  --project tests/Performance/Performance.csproj -c Release -- <new-output-directory>
```

Fixtures: 10 employees, one principal, 11 approved devices/live sessions, 10,000 tasks,
20,000 members with matching `owner_id`, 60,000 due reminders, 100,000 opaque 1-KiB
packets. One task has 1,000 packets so a real sequence cursor returns a full 100-row page.
Performance-only SQL identity/session setup is **not API authentication**, real encrypted
content, an E2EE test, or a production configuration. No application bypass is added.

Each case records one first-observed and 35 warm `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`
plans, plus separately executed client transactions. First-observed is **not cold storage**:
seeding, ANALYZE, and an RLS negative control precede measurement; caches are never flushed.
Client latency includes begin, live-session binding, query, full row consumption, rollback;
it excludes connection setup, HTTP/TLS, API serialization, cryptography, and disk durability
of commit. Worker SQL expands the current dispatch function body and rolls writes back;
the test asserts 100 actual notifications in that transaction.

`results/benchmark.json` contains all baseline plans/samples and exact SQL;
`results/summary.json` contains metrics, row counts, hardware, roles and indexes.
`results/candidate-index/` contains the same evidence after the sole `(due_at,id)` experiment.
See `docs/PERFORMANCE-AR.md` for results and limitations. No timing SLA is asserted.
