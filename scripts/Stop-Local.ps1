[CmdletBinding()]
param([switch]$StopDatabase)
$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root 'artifacts\LocalLan\runtime\pids.json'
if (-not (Test-Path $pidFile)) { Write-Host 'No session started by Start-Local.ps1.'; exit 0 }
$state = Get-Content $pidFile -Raw | ConvertFrom-Json
function Stop-Tree([int]$ParentId) {
  $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $ParentId" -ErrorAction SilentlyContinue
  foreach ($child in $children) { Stop-Tree ([int]$child.ProcessId) }
  $p = Get-Process -Id $ParentId -ErrorAction SilentlyContinue
  if ($p) { Stop-Process -Id $p.Id -ErrorAction SilentlyContinue -Force; Write-Host "Stopped PID $($p.Id)" }
}
foreach ($id in @($state.Api, $state.Web)) { Stop-Tree ([int]$id) }
# cmd/npm may have detached a child while shutting down; only match processes started from this workspace.
$rootPattern = [regex]::Escape($root)
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -match $rootPattern -and ($_.Name -match 'dotnet|node|npm|cmd') } | ForEach-Object { Stop-Process -Id ([int]$_.ProcessId) -ErrorAction SilentlyContinue -Force }
Remove-Item $pidFile -Force
if ($StopDatabase) {
  $pgCtl = 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe'; $data = Join-Path $root 'artifacts\LocalLan\runtime\pgdata'
  if ((Test-Path $pgCtl) -and (Test-Path (Join-Path $data 'PG_VERSION'))) { & $pgCtl -D $data -m fast -w stop; if ($LASTEXITCODE -eq 0) { Write-Host 'Stopped LocalLan PostgreSQL.' } }
}
