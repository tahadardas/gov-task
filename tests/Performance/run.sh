#!/bin/zsh
set -euo pipefail
ROOT="${0:A:h:h:h}"
HOST="${PERF_PGHOST:-${TMPDIR}gov-task-security/pgsocket}"
PORT="${PERF_PGPORT:-55439}"
DB="gov_task_perf_$(date +%Y%m%d%H%M%S)_${RANDOM}"
ADMIN="$(id -un)"
[[ "$DB" == gov_task_perf_* ]] || exit 1
[[ "$(stat -f '%Lp' "$HOST")" == 700 ]] || { print -u2 'Expected private mode-700 socket directory'; exit 1; }
OUTPUT="${PERF_OUTPUT_DIR:-$ROOT/tests/Performance/results/$DB}"
mkdir -p "$OUTPUT"
createdb -h "$HOST" -p "$PORT" -U "$ADMIN" "$DB"
print "Created dedicated synthetic database: $DB (retained for inspection)"
for migration in "$ROOT"/src/Server/TaskManagement.Api/Database/Migrations/*.sql(N); do
  psql -X -v ON_ERROR_STOP=1 -h "$HOST" -p "$PORT" -U "$ADMIN" -d "$DB" -f "$migration" > /dev/null
done
psql -X -v ON_ERROR_STOP=1 -h "$HOST" -p "$PORT" -U "$ADMIN" -d "$DB" -f "$ROOT/tests/Performance/seed.sql" > /dev/null
export PERF_PGHOST="$HOST" PERF_PGPORT="$PORT" PERF_PGDATABASE="$DB"
DOTNET="${PERF_DOTNET:-/opt/homebrew/opt/dotnet@10/bin/dotnet}"
"$DOTNET" run --project "$ROOT/tests/Performance/Performance.csproj" -c Release -- "$OUTPUT"
if [[ "${PERF_CANDIDATE_INDEX:-0}" == 1 ]]; then
  psql -X -v ON_ERROR_STOP=1 -h "$HOST" -p "$PORT" -U "$ADMIN" -d "$DB" -f "$ROOT/tests/Performance/candidate-index.sql"
  "$DOTNET" run --project "$ROOT/tests/Performance/Performance.csproj" -c Release -- "$OUTPUT/candidate-index"
fi
python3 "$ROOT/tests/Performance/verify.py" "$OUTPUT/benchmark.json"
