#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$PackageDirectory,
    [Parameter(Mandatory=$true)][string]$ManifestPath,
    [Parameter(Mandatory=$true)][string]$SignaturePath,
    [Parameter(Mandatory=$true)][string]$TrustedPublicKeyFile,
    [ValidateSet('openssl-ed25519','minisign')][string]$Scheme='openssl-ed25519',
    [string]$VerificationScratchDirectory=''
)
. (Join-Path $PSScriptRoot 'Common.ps1')
$public=Assert-KeyOutsidePackage $TrustedPublicKeyFile $PackageDirectory
foreach ($path in @($ManifestPath,$SignaturePath)) { if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Detached manifest/signature must be real files.' } }
if ((Get-Item -LiteralPath $ManifestPath).Length -gt 8MB) { throw 'Manifest exceeds reviewed bound.' }
$signatureLength=(Get-Item -LiteralPath $SignaturePath).Length
if (($Scheme -eq 'openssl-ed25519' -and $signatureLength -ne 64) -or $signatureLength -gt 4096 -or $signatureLength -eq 0) { throw 'Invalid detached signature size.' }
# Authenticate and parse the SAME bytes, never re-read an attacker-swappable download.
# Scratch holds only public signed metadata; the package and provided keys remain read-only.
if (-not $VerificationScratchDirectory) {
    $VerificationScratchDirectory=[IO.Path]::GetTempPath()
    if ($env:OS -ne 'Windows_NT') { $VerificationScratchDirectory=Invoke-CheckedTool (Resolve-Tool 'realpath') @($VerificationScratchDirectory) -CaptureOutput }
}
$scratchParent=Assert-OutsideRepository $VerificationScratchDirectory
$packageRoot=[IO.Path]::GetFullPath($PackageDirectory).TrimEnd('\','/')
if ($scratchParent.Equals($packageRoot,[StringComparison]::OrdinalIgnoreCase) -or $scratchParent.StartsWith($packageRoot+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Verification scratch must be outside the package; verification does not modify package files.' }
$scratch=Join-Path $scratchParent ('govtask-verify-'+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
Protect-PrivateDirectory $scratch
$message=Join-Path $scratch 'manifest.json'; $detached=Join-Path $scratch 'signature'
$bytes=[IO.File]::ReadAllBytes([IO.Path]::GetFullPath($ManifestPath))
[IO.File]::WriteAllBytes($message,$bytes)
[IO.File]::WriteAllBytes($detached,[IO.File]::ReadAllBytes([IO.Path]::GetFullPath($SignaturePath)))
# Verify authentic bytes against an independently supplied public key BEFORE JSON processing.
try {
if ($Scheme -eq 'openssl-ed25519') {
    $tool=Resolve-Tool 'openssl'
    $description=Invoke-CheckedTool $tool @('pkey','-pubin','-in',$public,'-text','-noout') -CaptureOutput
    if ($description -notmatch '^ED25519 Public-Key:') { throw 'Expected an external Ed25519 public key.' }
    Invoke-CheckedTool $tool @('pkeyutl','-verify','-rawin','-pubin','-inkey',$public,'-in',$message,'-sigfile',$detached)
} else { Invoke-CheckedTool (Resolve-Tool 'minisign') @('-V','-q','-m',$message,'-p',$public,'-x',$detached) }
$manifest=[Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
if ($manifest.Format -ne 'govtask-release-v1' -or $manifest.Scheme -ne $Scheme -or -not $manifest.ReleaseId -or $manifest.ReleaseId -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$') { throw 'Unsupported release manifest.' }
if (@($manifest.PSObject.Properties.Name | Where-Object { $_ -notin @('Format','Scheme','ReleaseId','Entries') }).Count -gt 0) { throw 'Unknown manifest field.' }
$entries=@($manifest.Entries)
if ($entries.Count -eq 0 -or $entries.Count -gt 10000) { throw 'Invalid inventory size.' }
$seen=@{}
foreach ($entry in $entries) {
    if (@($entry.PSObject.Properties.Name | Where-Object { $_ -notin @('File','Sha256','Length') }).Count -gt 0) { throw 'Unknown inventory field.' }
    Assert-ReleaseName ([string]$entry.File)
    if ($seen.ContainsKey([string]$entry.File) -or $entry.Sha256 -isnot [string] -or $entry.Sha256 -cnotmatch '^[a-f0-9]{64}$' -or $entry.Length -is [string] -or [decimal]$entry.Length -lt 0 -or [decimal]$entry.Length -ne [decimal][long]$entry.Length) { throw 'Duplicate filename or noncanonical SHA256/size.' }
    $seen[[string]$entry.File]=$entry
}
$actual=@(Get-ReleaseInventory $PackageDirectory)
if ($actual.Count -ne $entries.Count) { throw 'Missing/unlisted package file.' }
foreach ($file in $actual) {
    if (-not $seen.ContainsKey($file.File) -or $file.Sha256 -cne $seen[$file.File].Sha256 -or $file.Length -ne $seen[$file.File].Length) { throw 'Unlisted/missing/tampered release file.' }
}
Write-Host "VERIFIED: $($manifest.ReleaseId), $($actual.Count) files; manifest SHA256=$((Get-FileHash -LiteralPath $message -Algorithm SHA256).Hash). Package was not modified, uploaded or deployed."
Write-Host 'Deployer must independently enforce approved release/version/expiry and reverify immutable files immediately before cutover. Browser JS self-check cannot defeat a compromised host; RESTRICTED remains blocked in browsers.'
} finally { foreach ($file in @($message,$detached)) { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force } }; Remove-Item -LiteralPath $scratch }
