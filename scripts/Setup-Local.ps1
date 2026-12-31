[CmdletBinding()]
param()
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'artifacts\LocalLan'
 $runtime = Join-Path $out 'runtime'
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
if (-not (Test-Path (Join-Path $out 'runtime\jwt.key'))) { $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider; $bytes = New-Object byte[] 64; $rng.GetBytes($bytes); $rng.Dispose(); [Convert]::ToBase64String($bytes) | Set-Content (Join-Path $out 'runtime\jwt.key') -Encoding ASCII }
$pgBin = if (Test-Path 'C:\Program Files\PostgreSQL\18\bin\postgres.exe') { 'C:\Program Files\PostgreSQL\18\bin' } else { $null }
if (-not $pgBin) { $pgCommand = Get-Command psql -ErrorAction SilentlyContinue; if ($pgCommand) { $pgBin = Split-Path $pgCommand.Source } }
if (-not $pgBin) { Write-Host 'PostgreSQL 18 was not found; database setup is blocked.' -ForegroundColor Yellow; exit 0 }
$data = Join-Path $runtime 'pgdata'; $log = Join-Path $runtime 'postgres.log'; $port = 55432
$listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($listener -and -not (Test-Path (Join-Path $data 'PG_VERSION'))) { throw "Port $port is already used by another process; refusing to touch it." }
if (-not (Test-Path (Join-Path $data 'PG_VERSION'))) { & (Join-Path $pgBin 'initdb.exe') -D $data --encoding=UTF8 --locale=C --auth=trust; if ($LASTEXITCODE -ne 0) { throw 'initdb failed' } }
& (Join-Path $pgBin 'pg_ctl.exe') -D $data status *> $null
if ($LASTEXITCODE -ne 0) { & (Join-Path $pgBin 'pg_ctl.exe') -D $data -o '"-p" "55432" "-h" "127.0.0.1"' -l $log -w start; if ($LASTEXITCODE -ne 0) { throw 'pg_ctl start failed' } }
$psql = Join-Path $pgBin 'psql.exe'; $createdb = Join-Path $pgBin 'createdb.exe'
$role = ("$(& $psql -h 127.0.0.1 -p $port -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='rt_api'")").Trim(); if ($role -ne '1') { & $psql -h 127.0.0.1 -p $port -d postgres -v ON_ERROR_STOP=1 -c 'CREATE ROLE rt_api LOGIN;' }
$backupRole = ("$(& $psql -h 127.0.0.1 -p $port -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='rt_backup'")").Trim(); if ($backupRole -ne '1') { & $psql -h 127.0.0.1 -p $port -d postgres -v ON_ERROR_STOP=1 -c 'CREATE ROLE rt_backup LOGIN;' } else { & $psql -h 127.0.0.1 -p $port -d postgres -v ON_ERROR_STOP=1 -c 'ALTER ROLE rt_backup LOGIN;' }
$db = (& $psql -h 127.0.0.1 -p $port -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='gov_task_local'").Trim(); if ($db -ne '1') { & $createdb -h 127.0.0.1 -p $port -O rt_api gov_task_local }
$schema = (& $psql -h 127.0.0.1 -p $port -d gov_task_local -tAc "SELECT to_regclass('core.schema_version')").Trim(); if ([string]::IsNullOrWhiteSpace($schema)) { & $psql -h 127.0.0.1 -p $port -d gov_task_local -v ON_ERROR_STOP=1 -f (Join-Path $root 'src\Server\TaskManagement.Api\Database\Migrations\001_initial.sql'); if ($LASTEXITCODE -ne 0) { throw 'migration failed' } }
& $psql -h 127.0.0.1 -p $port -d gov_task_local -v ON_ERROR_STOP=1 -c 'GRANT USAGE ON SCHEMA core TO rt_api, rt_backup; GRANT SELECT, INSERT, UPDATE ON core.task, core.audit_event TO rt_api; GRANT SELECT ON ALL TABLES IN SCHEMA core TO rt_backup;'
@{ CreatedAt = [DateTimeOffset]::UtcNow; Database = 'gov_task_local'; Port = $port; DataPath = $data; Note = 'Local-only cluster; no secrets or certificates are stored here.' } | ConvertTo-Json | Set-Content (Join-Path $runtime 'local-config.json') -Encoding UTF8
Write-Host "Local PostgreSQL ready on 127.0.0.1:$port; data path is $data" -ForegroundColor Green
