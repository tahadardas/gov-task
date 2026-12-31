#Requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Origin)
. (Join-Path $PSScriptRoot 'Common.ps1')
$originValue = Assert-HttpsOrigin $Origin
$root = Split-Path -Parent $PSScriptRoot
$dotnet = Resolve-Tool 'dotnet'
$npm = Resolve-Tool 'npm'
& $dotnet build (Join-Path $root 'src\Server\TaskManagement.Api\TaskManagement.Api.csproj') -c Release
if ($LASTEXITCODE -ne 0) { throw 'API build failed' }
Push-Location (Join-Path $root 'src\Web')
try { & $npm run build; if ($LASTEXITCODE -ne 0) { throw 'Web build failed' } } finally { Pop-Location }
# Never disable certificate validation or fall back to HTTP.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$health = Invoke-WebRequest "$originValue/health/live" -UseBasicParsing
if ($health.StatusCode -ne 200) { throw 'HTTPS liveness check failed' }
# The backend owns the required schema version; do not pin it in the operator script.
$ready = Invoke-WebRequest "$originValue/health/ready" -UseBasicParsing
if ($ready.StatusCode -ne 200) { throw 'HTTPS database readiness check failed' }
$page = Invoke-WebRequest "$originValue/" -UseBasicParsing
if ($page.StatusCode -ne 200 -or $page.Headers['Content-Type'] -notmatch 'text/html') { throw 'Web is not served at the same HTTPS origin.' }
Write-Host 'Build and trusted HTTPS health/web smoke checks passed; not an authentication, authorization or E2EE acceptance test.'
