[CmdletBinding()]
param([int]$ApiPort = 5080)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dotnet = if (Test-Path 'C:\Users\BIG\.dotnet\dotnet.exe') { 'C:\Users\BIG\.dotnet\dotnet.exe' } else { 'dotnet' }
& $dotnet build (Join-Path $root 'src\Server\TaskManagement.Api\TaskManagement.Api.csproj') -c Release
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Push-Location (Join-Path $root 'src\Web'); npm run build; $webExit = $LASTEXITCODE; Pop-Location
if ($webExit -ne 0) { exit $webExit }
$health = Invoke-RestMethod "http://127.0.0.1:$ApiPort/api/v1/health" -ErrorAction Stop
if ($health.status -ne 'ok') { throw 'API health check failed' }
$runtime = Invoke-RestMethod "http://127.0.0.1:$ApiPort/api/v1/runtime" -ErrorAction Stop
$tasks = Invoke-RestMethod "http://127.0.0.1:$ApiPort/api/v1/tasks" -ErrorAction Stop
$psql = if (Test-Path 'C:\Program Files\PostgreSQL\18\bin\psql.exe') { 'C:\Program Files\PostgreSQL\18\bin\psql.exe' } else { $null }
if ($psql) { $dbCount = (& $psql -h 127.0.0.1 -p 55432 -U rt_api -d gov_task_local -tAc 'SELECT count(*) FROM core.task').Trim(); Write-Host "API/web passed; PostgreSQL row count=$dbCount; mode=$($runtime.mode). HTTPS is still not configured." -ForegroundColor Green } else { Write-Host "API/web passed; PostgreSQL client unavailable; HTTPS is still not configured." -ForegroundColor Yellow }
