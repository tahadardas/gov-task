#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${PGHOST:=${TMPDIR:?}/gov-task-security/pgsocket}"
: "${PGPORT:=55439}"
: "${PGUSER:=$(id -un)}"
export PGHOST PGPORT PGUSER
database="gov_task_scheduling_$(date +%Y%m%d%H%M%S)_$$"
createdb "$database"
psql -X -q -v ON_ERROR_STOP=1 -d "$database" -f tests/Scheduling/prepare.sql -f tests/Scheduling/fixture.sql
output="${TMPDIR:?}/gov-task-scheduling-tests-$$"
dotnet build tests/Scheduling/Scheduling.Tests.csproj -o "$output"
SCHEDULING_TEST_DB="Host=$PGHOST;Port=$PGPORT;Database=$database;Username=$PGUSER" dotnet "$output/Scheduling.Tests.dll"
echo "Synthetic database preserved: $database (no parent/acceptance database was modified)."
