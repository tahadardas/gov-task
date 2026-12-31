#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$PackageDirectory,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$')][string]$ReleaseId,
    [Parameter(Mandatory=$true)][string]$OwnerPrivateKeyFile,
    [Parameter(Mandatory=$true)][string]$TrustedPublicKeyFile,
    [Parameter(Mandatory=$true)][switch]$ConfirmOwnerSigning,
    [ValidateSet('openssl-ed25519','minisign')][string]$Scheme='openssl-ed25519',
    [string]$PrivateKeyPasswordEnvironment
)
. (Join-Path $PSScriptRoot 'Common.ps1')
if (-not $ConfirmOwnerSigning) { throw 'Explicit owner approval required. No signing key is generated.' }
$private=Assert-KeyOutsidePackage $OwnerPrivateKeyFile $PackageDirectory
$public=Assert-KeyOutsidePackage $TrustedPublicKeyFile $PackageDirectory
$output=Assert-OutsideRepository $OutputDirectory
$package=[IO.Path]::GetFullPath($PackageDirectory).TrimEnd('\','/')
if ($output.Equals($package,[StringComparison]::OrdinalIgnoreCase) -or $output.StartsWith($package+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Detached signing output must be separate from the package.' }
if (Test-Path -LiteralPath $output) { throw 'Use a NEW external signing output directory; signatures are not overwritten.' }
$entries=@(Get-ReleaseInventory $PackageDirectory)
$tool=if ($Scheme -eq 'minisign') { Resolve-Tool 'minisign' } else { Resolve-Tool 'openssl' }
$passArgs=@('-passin','stdin')
if ($PrivateKeyPasswordEnvironment) {
    if ($Scheme -ne 'openssl-ed25519') { throw 'Minisign path requires an owner-approved unencrypted key (-W); no invented password environment integration.' }
    $passArgs=@('-passin',(Assert-PasswordEnvironment $PrivateKeyPasswordEnvironment))
}
if ($Scheme -eq 'openssl-ed25519' -and -not $PrivateKeyPasswordEnvironment -and (Get-Content -LiteralPath $private -TotalCount 1) -match 'ENCRYPTED') { throw 'Encrypted owner key requires a password environment variable NAME; no interactive password prompt or argument value.' }
New-Item -ItemType Directory -Path $output | Out-Null
Protect-PrivateDirectory $output
$manifest=Join-Path $output 'release-manifest.json'; $signature=Join-Path $output 'release-manifest.sig'
[IO.File]::WriteAllText($manifest,(@{ Format='govtask-release-v1'; Scheme=$Scheme; ReleaseId=$ReleaseId; Entries=$entries } | ConvertTo-Json -Depth 5),(New-Object Text.UTF8Encoding($false)))
if ($Scheme -eq 'openssl-ed25519') {
    # DER contains PUBLIC material only; compare exact Ed25519 SPKI from owner key to the external pin.
    $derived=Join-Path $output 'owner-public.der'; $expected=Join-Path $output 'trusted-public.der'
    try {
        Invoke-CheckedTool $tool (@('pkey','-in',$private,'-pubout','-outform','DER','-out',$derived)+$passArgs) -InputText ''
        Invoke-CheckedTool $tool @('pkey','-pubin','-in',$public,'-outform','DER','-out',$expected)
        $bytes=[IO.File]::ReadAllBytes($derived)
        if ($bytes.Length -ne 44 -or ([BitConverter]::ToString($bytes[0..11])).Replace('-','').ToLowerInvariant() -ne '302a300506032b6570032100' -or (Get-FileHash -LiteralPath $derived).Hash -ne (Get-FileHash -LiteralPath $expected).Hash) { throw 'Owner key is not Ed25519 or does not match the independently trusted public key.' }
        Invoke-CheckedTool $tool (@('pkeyutl','-sign','-rawin','-inkey',$private,'-in',$manifest,'-out',$signature)+$passArgs) -InputText ''
    } finally { foreach ($file in @($derived,$expected)) { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force } } }
} else {
    # -W never prompts/decrypts an encrypted secret key. Owner provides an appropriate protected key file.
    Invoke-CheckedTool $tool @('-S','-q','-W','-m',$manifest,'-s',$private,'-x',$signature)
}
& (Join-Path $PSScriptRoot 'Verify-Release.ps1') -PackageDirectory $PackageDirectory -ManifestPath $manifest -SignaturePath $signature -TrustedPublicKeyFile $public -Scheme $Scheme -VerificationScratchDirectory $output
Write-Host "Owner-approved detached signature: $output. No key generation, upload, trust change or deployment; signer and deployer remain separate."
