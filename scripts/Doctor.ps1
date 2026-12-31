#Requires -Version 5.1
[CmdletBinding()]
param([int]$HttpsPort = 8443)
. (Join-Path $PSScriptRoot 'Common.ps1')
foreach ($tool in @('dotnet','node','npm','java','cargo','adb','psql','pg_dump','pg_restore','age','openssl','mkcert','minisign','apksigner')) {
    try { $path = Resolve-Tool $tool; Write-Host "[FOUND] $tool : $path (version/provenance still require verification)" }
    catch { Write-Warning "[BLOCKED] $tool unavailable" }
}
if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {
    $listener = Get-NetTCPConnection -LocalPort $HttpsPort -State Listen -ErrorAction SilentlyContinue
    if ($listener) { Write-Warning "HTTPS port $HttpsPort already occupied." }
}
Write-Host 'Read-only checks. Required: external DB services/secrets/TLS, separate runtime/identity/scheduler accounts and optional distinct read-only rt_audit account, sorted migrations and one HTTPS origin. No admin bootstrap, elevation, trust-store/firewall/SDK-licence changes. Test CA/signing each need explicit owner consent and external key paths.'
