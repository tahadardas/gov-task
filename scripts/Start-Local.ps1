#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Origin,
    [Parameter(Mandatory=$true)][string]$SecretsFile,
    [Parameter(Mandatory=$true)][string]$RuntimeDirectory,
    [string]$CertificatePath,
    [switch]$AllowLan,
    [switch]$AllowFirewallChange,
    [string]$FirewallRemoteAddress
)
. (Join-Path $PSScriptRoot 'Common.ps1')
$originValue = Assert-HttpsOrigin $Origin
if (Get-ChildItem Env: | Where-Object { $_.Name -like 'Security__TrustedProxies*' -and $_.Value }) { throw 'Direct HTTPS startup refuses inherited trusted-proxy settings. Remove them or use a separately reviewed proxy service configuration.' }
if (Get-ChildItem Env: | Where-Object { $_.Name -like 'SourceKeys*' -and $_.Value }) { throw 'API startup refuses inherited SourceKeys; server-held E2EE authority/private material is forbidden.' }
$uri = [Uri]$originValue
$runtime = Assert-OutsideRepository $RuntimeDirectory
$secretPath = Assert-OutsideRepository $SecretsFile
if (-not (Test-Path -LiteralPath $secretPath -PathType Leaf)) { throw 'External secrets JSON is required.' }
$config = Get-Content -LiteralPath $secretPath -Raw | ConvertFrom-Json
$allowed = @('ConnectionStrings__TaskDb', 'ConnectionStrings__IdentityDb', 'ConnectionStrings__SchedulerDb', 'ConnectionStrings__AuditDb', 'Jwt__Key', 'Security__KeyRingPath', 'ASPNETCORE_Kestrel__Certificates__Default__Password')
foreach ($property in $config.PSObject.Properties) { if ($property.Name -notin $allowed) { throw "Unexpected secret configuration field: $($property.Name)" } }
foreach ($name in @('ConnectionStrings__TaskDb','ConnectionStrings__IdentityDb','ConnectionStrings__SchedulerDb','Jwt__Key','Security__KeyRingPath')) {
    if (-not $config.PSObject.Properties[$name] -or [string]::IsNullOrWhiteSpace([string]$config.$name)) { throw "External $name is required." }
}
try { $keyBytes = [Convert]::FromBase64String([string]$config.Jwt__Key) } catch { throw 'JWT key must be valid base64.' }
if ($keyBytes.Length -lt 32) { throw 'JWT signing secret must decode to at least 32 operator-generated random bytes.' }
$keyRing = Assert-OutsideRepository ([string]$config.Security__KeyRingPath)
if (-not [IO.Path]::IsPathRooted([string]$config.Security__KeyRingPath) -or -not (Test-Path -LiteralPath $keyRing -PathType Container)) { throw 'Provision an existing absolute external protected DataProtection key ring directory.' }
$users = @()
$connectionNames = @('ConnectionStrings__TaskDb','ConnectionStrings__IdentityDb','ConnectionStrings__SchedulerDb')
if ($config.PSObject.Properties['ConnectionStrings__AuditDb'] -and -not [string]::IsNullOrWhiteSpace([string]$config.ConnectionStrings__AuditDb)) { $connectionNames += 'ConnectionStrings__AuditDb' }
foreach ($name in $connectionNames) {
    $builder = New-Object System.Data.Common.DbConnectionStringBuilder
    # DbConnectionStringBuilder is IDictionary: PS property assignment can add a
    # dictionary entry named ConnectionString instead of calling the CLR setter.
    try { $builder.set_ConnectionString([string]$config.$name) } catch { throw 'Invalid external database connection string.' }
    $user = $null
    foreach ($alias in @('Username','User ID','UserId','User')) { if ($builder.ContainsKey($alias)) { $user = [string]$builder[$alias]; break } }
    if ([string]::IsNullOrWhiteSpace($user)) { throw 'Each database connection must explicitly name its separate user.' }
    $users += $user
}
if (@($users | Select-Object -Unique).Count -ne $connectionNames.Count) { throw 'Production requires distinct TaskDb, IdentityDb, SchedulerDb and optional read-only AuditDb accounts.' }
Write-Host 'Production worker enabled with separate SchedulerDb account; backend startup guards require PostgreSQL18+, non-superuser/non-owner runtime roles.'
if (-not $CertificatePath) { throw 'An externally provisioned trusted TLS PFX is required.' }
$certificate = Assert-OutsideRepository $CertificatePath
if (-not (Test-Path -LiteralPath $certificate -PathType Leaf)) { throw 'TLS certificate file missing.' }
$isLoopback = $uri.IsLoopback
if (-not $isLoopback -and -not $AllowLan) { throw 'Non-loopback origin requires explicit -AllowLan consent.' }
if ($AllowFirewallChange -and (-not $AllowLan -or -not $FirewallRemoteAddress -or $FirewallRemoteAddress -eq 'Any' -or $FirewallRemoteAddress -eq '*')) { throw 'Firewall change needs -AllowLan and an explicit restricted -FirewallRemoteAddress (IP or CIDR).' }
$root = Split-Path -Parent $PSScriptRoot
$dll = Join-Path $root 'artifacts\LocalLan\api\TaskManagement.Api.dll'
$web = Join-Path $root 'artifacts\LocalLan\api\wwwroot'
if (-not (Test-Path -LiteralPath $dll) -or -not (Test-Path -LiteralPath $web)) { throw 'Run Build-Local.ps1 before startup.' }
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
$pidPath = Join-Path $runtime 'pids.json'
if (Test-Path -LiteralPath $pidPath) { throw 'Existing session state found; explicitly stop/reconcile it before restarting.' }
$dotnet = Resolve-Tool 'dotnet'
$saved = @{}
$values = @{
    ASPNETCORE_ENVIRONMENT = 'Production'
    ASPNETCORE_URLS = "https://$(if ($isLoopback) { if ($uri.Host -match ':') { '[::1]' } else { '127.0.0.1' } } else { '0.0.0.0' }):$($uri.Port)"
    ASPNETCORE_Kestrel__Certificates__Default__Path = $certificate
    Security__PublicOrigin = $originValue
    ConnectionStrings__AuditDb = ''
    AllowedHosts = $uri.Host
    ASPNETCORE_WEBROOT = $web
}
foreach ($property in $config.PSObject.Properties) { $values[$property.Name] = [string]$property.Value }
try {
    foreach ($name in $values.Keys) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process'); [Environment]::SetEnvironmentVariable($name, $values[$name], 'Process') }
    # No cmd shell: credentials are inherited environment values, never command-line arguments.
    $process = Start-Process -FilePath $dotnet -ArgumentList (ConvertTo-ProcessArgument $dll) -WorkingDirectory $root -PassThru -RedirectStandardOutput (Join-Path $runtime 'api.out.log') -RedirectStandardError (Join-Path $runtime 'api.err.log')
    $state = @{ Api = $process.Id; StartTimeUtc = $process.StartTime.ToUniversalTime().ToString('o'); Executable = $dotnet; Origin = $originValue; FirewallRule = $null }
    $state | ConvertTo-Json | Set-Content -LiteralPath $pidPath -Encoding UTF8
    if ($AllowFirewallChange) {
        $rule = 'GovTask-' + [Guid]::NewGuid().ToString('N')
        New-NetFirewallRule -Name $rule -DisplayName $rule -Direction Inbound -Action Allow -Protocol TCP -LocalPort $uri.Port -Program $dotnet -RemoteAddress $FirewallRemoteAddress -Profile Private | Out-Null
        $state.FirewallRule = $rule
        $state | ConvertTo-Json | Set-Content -LiteralPath $pidPath -Encoding UTF8
    }
    Write-Host "HTTPS API started at $originValue with required separately configured scheduler. No separate HTTP/Vite origin, automatic bootstrap/admin or firewall change without consent. Run Test-Local.ps1 before use."
} finally { foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process') } }
