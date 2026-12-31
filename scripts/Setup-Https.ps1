#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Origin,
    [Parameter(Mandatory=$true)][string]$KeyDirectory,
    [Parameter(Mandatory=$true)][string]$PfxPasswordEnvironment,
    [Parameter(Mandatory=$true)][switch]$ConfirmLocalTestCertificates,
    [ValidateSet('openssl','mkcert')][string]$Provider='openssl',
    [switch]$TrustCA,
    [switch]$ConfirmTrustStoreChange
)
. (Join-Path $PSScriptRoot 'Common.ps1')
if (-not $ConfirmLocalTestCertificates) { throw 'Only explicit LOCAL TEST CA/leaf provisioning is supported. No production CA or signing key is created.' }
$originValue=Assert-HttpsOrigin $Origin
$hostName=([Uri]$originValue).IdnHost.Trim('[',']')
$ip=$null; $isIp=[Net.IPAddress]::TryParse($hostName,[ref]$ip)
if ($hostName.Contains('%') -or (-not $isIp -and ($hostName -notmatch '^[A-Za-z0-9.-]+$' -or $hostName.Contains('*')))) { throw 'Specify one exact DNS/IP SAN without wildcards, zone identifiers or config syntax.' }
if ($TrustCA -and (-not $ConfirmTrustStoreChange -or $env:OS -ne 'Windows_NT')) { throw 'Trust change needs explicit owner consent and Windows CurrentUser Root support. On other OSes perform a separately authorised manual trust operation; this script never uses sudo.' }
$directory=Assert-OutsideRepository $KeyDirectory
if (Test-Path -LiteralPath $directory) { throw 'Use a NEW external test-key directory; existing CA/private material is never overwritten.' }
$pass=Assert-PasswordEnvironment $PfxPasswordEnvironment
if ([Environment]::GetEnvironmentVariable($PfxPasswordEnvironment,'Process').Length -lt 16) { throw 'Owner-provided test PFX password must be at least 16 characters.' }
$openssl=Resolve-Tool 'openssl'
$version=Invoke-CheckedTool $openssl @('version') -CaptureOutput
if ($version -notmatch '^OpenSSL [3-9]\.') { throw 'Trusted OpenSSL3+ required (no LibreSSL/legacy fallback).' }
$mkcert=$null; $certutil=$null
if ($Provider -eq 'mkcert') { $mkcert=Resolve-Tool 'mkcert' }
if ($TrustCA) { $certutil=Resolve-Tool 'certutil' }
New-Item -ItemType Directory -Path $directory | Out-Null
Protect-PrivateDirectory $directory
$ca=Join-Path $directory 'rootCA.pem'; $caKey=Join-Path $directory 'rootCA-key.pem'
$leaf=Join-Path $directory 'leaf.pem'; $leafKey=Join-Path $directory 'leaf.key'; $pfx=Join-Path $directory 'leaf.pfx'
if ($Provider -eq 'mkcert') {
    $saved=[Environment]::GetEnvironmentVariable('CAROOT','Process')
    try {
        [Environment]::SetEnvironmentVariable('CAROOT',$directory,'Process')
        # No -install: mkcert creates local test material only, never a trust-store change.
        Invoke-CheckedTool $mkcert @('-cert-file',$leaf,'-key-file',$leafKey,$hostName)
    } finally { [Environment]::SetEnvironmentVariable('CAROOT',$saved,'Process') }
} else {
    Invoke-CheckedTool $openssl @('req','-x509','-newkey','rsa:3072','-nodes','-keyout',$caKey,'-out',$ca,'-days','30','-sha256','-subj','/CN=GovTask LOCAL TEST CA ONLY','-addext','basicConstraints=critical,CA:TRUE,pathlen:0','-addext','keyUsage=critical,keyCertSign,cRLSign')
    $csr=Join-Path $directory 'leaf.csr'; $ext=Join-Path $directory 'leaf.ext'
    $san=if ($isIp) { "IP:$hostName" } else { "DNS:$hostName" }
    [IO.File]::WriteAllText($ext,"basicConstraints=critical,CA:FALSE`nkeyUsage=critical,digitalSignature,keyEncipherment`nextendedKeyUsage=serverAuth`nsubjectAltName=$san`n",(New-Object Text.UTF8Encoding($false)))
    Invoke-CheckedTool $openssl @('req','-new','-newkey','rsa:2048','-nodes','-keyout',$leafKey,'-out',$csr,'-subj','/CN=GovTask LOCAL TEST LEAF ONLY')
    Invoke-CheckedTool $openssl @('x509','-req','-in',$csr,'-CA',$ca,'-CAkey',$caKey,'-CAcreateserial','-out',$leaf,'-days','30','-sha256','-extfile',$ext)
}
Invoke-CheckedTool $openssl @('verify','-CAfile',$ca,$leaf)
$check=if ($isIp) { '-checkip' } else { '-checkhost' }
$hostCheck=Invoke-CheckedTool $openssl @('x509','-in',$leaf,'-noout',$check,$hostName) -CaptureOutput
if ($hostCheck -notmatch 'does match certificate' -or $hostCheck -match 'does NOT match') { throw 'Generated leaf does not match the requested DNS/IP.' }
$sanOutput=Invoke-CheckedTool $openssl @('x509','-in',$leaf,'-noout','-ext','subjectAltName') -CaptureOutput
$sanText=(($sanOutput -split "`n" | Select-Object -Skip 1) -join ' ').Trim()
$sanItems=@($sanText -split ',' | ForEach-Object { $_.Trim() })
if ($sanItems.Count -ne 1) { throw 'Expected exactly one user-specified SAN, not additional hosts.' }
if ($isIp) {
    if (-not $sanItems[0].StartsWith('IP Address:') -or -not ([Net.IPAddress]::Parse($sanItems[0].Substring(11))).Equals($ip)) { throw 'IP SAN differs from requested origin.' }
} elseif ($sanItems[0] -ne "DNS:$hostName") { throw 'DNS SAN differs from requested origin.' }
Invoke-CheckedTool $openssl @('pkcs12','-export','-in',$leaf,'-inkey',$leafKey,'-certfile',$ca,'-out',$pfx,'-passout',$pass)
if ($env:OS -ne 'Windows_NT') { Get-ChildItem -LiteralPath $directory -File | ForEach-Object { Invoke-CheckedTool (Resolve-Tool 'chmod') @('600',$_.FullName) } }
$metadata=@{ TestOnly=$true; Origin=$originValue; San=$hostName; Provider=$Provider; TrustChanged=$false; CaSha256=(Get-FileHash -LiteralPath $ca -Algorithm SHA256).Hash; LeafSha256=(Get-FileHash -LiteralPath $leaf -Algorithm SHA256).Hash }
if ($TrustCA) { Invoke-CheckedTool $certutil @('-user','-addstore','Root',$ca); $metadata.TrustChanged=$true }
$metadata | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $directory 'LOCAL-TEST-ONLY.json') -Encoding UTF8
Write-Host "LOCAL TEST ONLY: $directory; exact SAN=$hostName; PFX=$pfx. No production CA/signing key, firewall, elevation, APK/Git key copy or SDK licence acceptance."
Write-Host 'CA private key stays here. Only the PUBLIC root may be installed manually on authorised debug clients; release clients use approved system roots.'
