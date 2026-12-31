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

## Current schema 020 run (supersedes historical results above)

The earlier evidence and verification commands above remain unchanged. `run.sh` now
defaults to **schema020**; explicitly select **baseline007** to reproduce the old schema
and optional index experiment rather than applying newer migrations to the old fixtures:

```sh
zsh tests/Performance/run.sh                         # fresh database, all 001–020
PERF_SCHEMA_MODE=baseline007 zsh tests/Performance/run.sh
PERF_SCHEMA_MODE=baseline007 PERF_CANDIDATE_INDEX=1 zsh tests/Performance/run.sh
python3 tests/Performance/verify.py tests/Performance/results/schema020/benchmark.json
```

The checked-in current run used:

```sh
PERF_OUTPUT_DIR="$PWD/tests/Performance/results/schema020" zsh tests/Performance/run.sh
```

For future runs, prefer the default unique output directory; the fixed-output command
above records how this reference archive was produced and would replace that archive.
No old benchmark or candidate evidence is overwritten by the default command.

`seed-020.mjs` generates an actual WASM authority and 11 signed/verified DeviceCerts,
using real P-256 SPKI and MLS public keys, one admin principal and ten nonadmin employees.
Only public authority, signed public credentials and requested public-key/expiry/admin
metadata enter the database. Private keys and identity blobs are never exported, logged
or written to disk/database/server. `seed-020.sql` seeds only WORK data and the exact
historical row volumes. All users/password/TOTP/session provisioning is administrator SQL,
performance-only and non-login—not a test of API login or certificate enrollment.

Current measurements use current API projections (`owner_id` metadata, and packet
`idempotency_key,sender_device`), validated live tuple getters and global metadata policy.
The principal sees 10,000 tasks; the employee sees 2,000. Bad user/device/session tuple
proposals return NULL identities, zero task/packet rows and no metadata-all permission;
the valid outsider sees no hot-task packets. Separate runtime/scheduler roles own no tables,
have no SUPERUSER/BYPASSRLS/CREATEDB/CREATEROLE/REPLICATION or identity-role membership.

Current worker case calls **the actual `jobs.dispatch_due(100)` function**: 100 processed,
60 emitted and 40 skipped due to closed/cancelled task phases. This differs from the old
unconditional expanded body; the timing comparisons are not equivalent worker workloads.
Every worker EXPLAIN and independently timed query rolls back. A supplementary scheduler
EXPLAIN records the exact due-selection SQL/index before each function call; it warms and
locks the selected rows and is **not an introspected PL/pgSQL inner plan**. Function-call
plans expose a Result node and total execution/buffers, not internal statement plans.
There are 144 measured plans plus 36 supplementary due-selection plans, never unbounded.

Migration 008 already provides `task_metadata_page_idx`; schema020 does not run the
candidate-index script or introduce further indexes. `verify-fixtures-020.mjs` performs
a separate read-only audit of all stored certificate signatures and exact public fields,
current API projections, public root, one-hour live sessions and unchanged counts after
rollback. Its output also snapshots permission/crypto function definitions and source hashes.

Current evidence is in `results/schema020/`: `benchmark.json`, `summary.json`,
`certificate-fixture.json`, and `fixture-verification.json`. Build on 2026-12-31 succeeded
with zero warnings/errors; the old historical OpenAPI warning is not a current warning.
No old API test suite, UI, Android, HTTP endpoint or acceptance database was run/modified.
