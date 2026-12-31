#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$UnsignedApk,
    [Parameter(Mandatory=$true)][string]$Destination,
    [Parameter(Mandatory=$true)][string]$OwnerKeystoreFile,
    [Parameter(Mandatory=$true)][string]$KeystorePasswordEnvironment,
    [string]$KeyPasswordEnvironment,
    [string]$KeyAlias,
    [Parameter(Mandatory=$true)][switch]$ConfirmOwnerSigning
)
. (Join-Path $PSScriptRoot 'Common.ps1')
if (-not $ConfirmOwnerSigning) { throw 'Explicit owner signing approval required; no keystore/debug/production key is generated.' }
if (-not (Test-Path -LiteralPath $UnsignedApk -PathType Leaf) -or [IO.Path]::GetFileName($UnsignedApk) -notmatch '(?i)release.*unsigned\.apk$' -or [IO.Path]::GetFileName($UnsignedApk) -match '(?i)debug' -or (Get-Item -LiteralPath $UnsignedApk).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Owner-approved unsigned release APK required; no debug substitution.' }
$key=Assert-OutsideRepository $OwnerKeystoreFile
if (-not (Test-Path -LiteralPath $key -PathType Leaf)) { throw 'Owner keystore missing.' }
$destinationPath=Assert-OutsideRepository $Destination
if (Test-Path -LiteralPath $destinationPath) { throw 'Signed APK destination already exists.' }
$pass=Assert-PasswordEnvironment $KeystorePasswordEnvironment
$keyPass=if ($KeyPasswordEnvironment) { Assert-PasswordEnvironment $KeyPasswordEnvironment } else { $pass }
$arguments=@('sign','--ks',$key,'--ks-pass',$pass,'--key-pass',$keyPass,'--out',$destinationPath)
if ($KeyAlias) { if ($KeyAlias -notmatch '^[A-Za-z0-9._-]+$') { throw 'Unsupported keystore alias.' }; $arguments+=@('--ks-key-alias',$KeyAlias) }
$arguments+=$UnsignedApk
$tool=Resolve-Tool 'apksigner'
Invoke-CheckedTool $tool $arguments
Invoke-CheckedTool $tool @('verify','--verbose',$destinationPath)
Write-Host "APK signature verified: $destinationPath; SHA256=$((Get-FileHash -LiteralPath $destinationPath -Algorithm SHA256).Hash). Not uploaded/deployed; no SDK/NDK licence acceptance or claim of managed-device/RESTRICTED approval."
