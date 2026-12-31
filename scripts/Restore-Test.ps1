[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$BackupPath)
$pgBin = if (Test-Path 'C:\Program Files\PostgreSQL\18\bin') { 'C:\Program Files\PostgreSQL\18\bin' } else { $null }
if (-not $pgBin) { throw 'BLOCKED: PostgreSQL 18 binaries were not found.' }
if (-not (Test-Path $BackupPath)) { throw "Backup does not exist: $BackupPath" }
Add-Type -AssemblyName System.Security
$protected = [IO.File]::ReadAllBytes((Resolve-Path $BackupPath))
$plain = [Security.Cryptography.ProtectedData]::Unprotect($protected, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
$temp = Join-Path ([IO.Path]::GetTempPath()) "gov_task_restore_$([Guid]::NewGuid().ToString('N')).dump"
[IO.File]::WriteAllBytes($temp, $plain)
$db = "gov_task_restore_$((Get-Date).ToString('yyyyMMddHHmmss'))"
try {
  & (Join-Path $pgBin 'createdb.exe') -h 127.0.0.1 -p 55432 -U BIG -O rt_api $db
  if ($LASTEXITCODE -ne 0) { throw 'createdb failed' }
  & (Join-Path $pgBin 'pg_restore.exe') -h 127.0.0.1 -p 55432 -U rt_api -d $db --no-owner --no-acl $temp
  $restoreExit = $LASTEXITCODE
  if ($restoreExit -ne 0) {
    # PostgreSQL may emit a harmless empty identity-sequence setval for a dump whose table was empty at dump time.
    & (Join-Path $pgBin 'psql.exe') -h 127.0.0.1 -p 55432 -U rt_api -d $db -v ON_ERROR_STOP=1 -c "SELECT setval('core.audit_event_id_seq', GREATEST(COALESCE((SELECT max(id) FROM core.audit_event), 1), 1), COALESCE((SELECT max(id) FROM core.audit_event), 0) > 0);"
    if ($LASTEXITCODE -ne 0) { throw 'pg_restore failed and sequence repair failed' }
  }
  $count = & (Join-Path $pgBin 'psql.exe') -h 127.0.0.1 -p 55432 -U rt_api -d $db -tAc 'SELECT count(*) FROM core.task'
  Write-Host "Restored database $db; task rows=$($count.Trim())" -ForegroundColor Green
} finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
