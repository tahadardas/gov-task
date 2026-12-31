[CmdletBinding()]
param([int]$ApiPort = 5080)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Write-Host "GovTask local doctor: $root"
$pg18 = Test-Path 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
$checks = @(
  @{ Name = '.NET 10'; Test = { Test-Path 'C:\Users\BIG\.dotnet\dotnet.exe' } },
  @{ Name = 'Node.js'; Test = { $null -ne (Get-Command node -ErrorAction SilentlyContinue) } },
  @{ Name = 'Java 17+'; Test = { $null -ne (Get-Command java -ErrorAction SilentlyContinue) } },
  @{ Name = 'Android SDK adb'; Test = { $null -ne (Get-Command adb -ErrorAction SilentlyContinue) } },
  @{ Name = 'PostgreSQL 18 client'; Test = { $pg18 -or $null -ne (Get-Command psql -ErrorAction SilentlyContinue) } }
)
foreach ($check in $checks) { if (& ($check.Test)) { Write-Host "[OK]   $($check.Name)" -ForegroundColor Green } else { Write-Host "[INFO] $($check.Name) unavailable; affected path is blocked" -ForegroundColor Yellow } }
$listener = Get-NetTCPConnection -LocalPort $ApiPort -State Listen -ErrorAction SilentlyContinue
if ($listener) { Write-Host "[WARN] port $ApiPort is used by PID $($listener.OwningProcess)" -ForegroundColor Yellow } else { Write-Host "[OK]   port $ApiPort is available" -ForegroundColor Green }
Write-Host "[INFO] Doctor does not create or modify a database."
