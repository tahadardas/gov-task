#Requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$RuntimeDirectory, [switch]$AllowFirewallChange)
. (Join-Path $PSScriptRoot 'Common.ps1')
$runtime = Assert-OutsideRepository $RuntimeDirectory
$pidFile = Join-Path $runtime 'pids.json'
if (-not (Test-Path -LiteralPath $pidFile)) { Write-Host 'No recorded session.'; return }
$state = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
$process = Get-Process -Id ([int]$state.Api) -ErrorAction SilentlyContinue
if ($process) {
    if ($process.StartTime.ToUniversalTime().ToString('o') -ne $state.StartTimeUtc -or $process.Path -ne $state.Executable) { throw 'PID was reused or executable changed; refusing to stop an unrelated process.' }
    Stop-Process -Id $process.Id -ErrorAction Stop
}
if ($state.FirewallRule) {
    if (-not $AllowFirewallChange) { throw 'Process stopped; firewall rule remains. Repeat with explicit -AllowFirewallChange consent to remove the recorded rule.' }
    if ($state.FirewallRule -notmatch '^GovTask-[a-f0-9]{32}$') { throw 'Invalid recorded firewall rule.' }
    Remove-NetFirewallRule -Name $state.FirewallRule -ErrorAction Stop
}
Remove-Item -LiteralPath $pidFile -Force
Write-Host 'Recorded API process stopped. PostgreSQL and unrelated processes were not touched.'
