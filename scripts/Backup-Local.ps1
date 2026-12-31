[CmdletBinding()]
param([string]$Destination = '')
$root = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($Destination)) { $Destination = Join-Path $root 'artifacts\LocalLan\backups' }
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
$pg = if (Test-Path 'C:\Program Files\PostgreSQL\18\bin\pg_dump.exe') { 'C:\Program Files\PostgreSQL\18\bin\pg_dump.exe' } else { $null }
if (-not $pg) { throw 'BLOCKED: PostgreSQL 18 pg_dump was not found.' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'; $temp = Join-Path $Destination "gov_task_$stamp.dump"; $output = "$temp.dpapi"
try {
  & $pg -h 127.0.0.1 -p 55432 -U rt_backup -d gov_task_local -Fc -f $temp
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed' }
  Add-Type -AssemblyName System.Security
  $plain = [IO.File]::ReadAllBytes($temp)
  $protected = [Security.Cryptography.ProtectedData]::Protect($plain, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
  [IO.File]::WriteAllBytes($output, $protected)
} finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
Get-FileHash $output -Algorithm SHA256 | Format-List
Write-Host "Encrypted DPAPI backup: $output" -ForegroundColor Green
