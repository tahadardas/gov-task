#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$BackupPath,
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Fa-f0-9]{64}$')][string]$ExpectedManifestSha256,
    [Parameter(Mandatory=$true)][string]$RecoveryIdentityFile,
    [Parameter(Mandatory=$true)][string]$RestoreService,
    [string]$SessionInvalidationSqlPath,
    [Parameter(Mandatory=$true)][switch]$ConfirmSigningKeysRotated,
    [Parameter(Mandatory=$true)][switch]$ConfirmServicesIsolated,
    [string]$CiphertextDestination
)
. (Join-Path $PSScriptRoot 'Common.ps1')
if (-not $ConfirmSigningKeysRotated) { throw 'Before restore, rotate external signing keys for all restored session issuers and stop/isolate application services.' }
if (-not $ConfirmServicesIsolated) { throw 'Restore requires an offline isolated target with application/identity/scheduler services stopped.' }
$package = Assert-OutsideRepository $BackupPath
$identity = Assert-OutsideRepository $RecoveryIdentityFile
$invalidation = Join-Path (Split-Path -Parent $PSScriptRoot) 'deploy\sql\invalidate-restored-sessions.sql'
foreach ($file in @($identity, $invalidation)) { if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Recovery identity or built-in session-invalidation SQL missing.' } }
$additionalInvalidation = $null
if ($SessionInvalidationSqlPath) {
    $additionalInvalidation = Assert-OutsideRepository $SessionInvalidationSqlPath
    if (-not (Test-Path -LiteralPath $additionalInvalidation -PathType Leaf)) { throw 'Additional external session-invalidation SQL missing.' }
}
$connection = Assert-PgService $RestoreService
if ((Invoke-PgSql $connection 'SELECT current_user') -in @('rt_api','rt_identity','rt_scheduler','rt_backup')) { throw 'Use a dedicated restore/migration account, not a runtime or backup account.' }
$age = Resolve-Tool 'age'
$restore = Resolve-Tool 'pg_restore'
$manifestPath = Join-Path $package 'manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw 'Complete manifest required.' }
Assert-OutsideRepository $manifestPath | Out-Null
if ((Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash -ne $ExpectedManifestSha256) { throw 'Manifest hash mismatch; obtain the expected hash from your separate trusted inventory.' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.Format -ne 'govtask-age-v1') { throw 'Unsupported backup format.' }
$databaseEntries = @($manifest.Entries | Where-Object { $_.Kind -eq 'database' })
if ($databaseEntries.Count -ne 1 -or $databaseEntries[0].File -ne 'database.dump.age') { throw 'Exactly one database archive required.' }
$seen = @{}
foreach ($entry in $manifest.Entries) {
    if ($entry.Kind -notin @('database','ciphertext') -or $entry.File -notmatch '^(database\.dump\.age|files/[a-f0-9]{32}\.age)$' -or $seen.ContainsKey($entry.File)) { throw 'Unsafe/duplicate manifest entry.' }
    $seen[$entry.File] = $true
    $path = Assert-OutsideRepository (Join-Path $package $entry.File)
    if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $entry.Sha256) { throw 'Encrypted archive hash mismatch/missing file.' }
}
$fileEntries = @($manifest.Entries | Where-Object { $_.Kind -eq 'ciphertext' })
$destination = $null
if ($fileEntries.Count -gt 0) {
    if (-not $CiphertextDestination) { throw 'CiphertextDestination required for this backup.' }
    $destination = Assert-OutsideRepository $CiphertextDestination
    if (Test-Path -LiteralPath $destination) { throw 'Ciphertext destination must be a new isolated directory; no files are overwritten.' }
    $relativeSeen = @{}
    foreach ($entry in $fileEntries) {
        $relative = [string]$entry.RelativePath
        if (-not $relative -or [IO.Path]::IsPathRooted($relative) -or $relative -match '[\\:]|(^|/)\.\.?(/|$)|[<>"|?*\x00-\x1f]' -or $relativeSeen.ContainsKey($relative)) { throw 'Unsafe/duplicate ciphertext relative path.' }
        $relativeSeen[$relative] = $true
        $target = Assert-OutsideRepository (Join-Path $destination $relative)
        if (-not $target.StartsWith($destination.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Ciphertext path escapes destination.' }
    }
}
# A DBA creates the isolated empty target beforehand, owned by a dedicated restore/migration role.
# Refuse restore into any database with user relations. No automatic createdb or --clean.
if ((Invoke-PgSql $connection "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','S','f')") -ne '0') { throw 'Restore target must be an empty isolated database.' }
Invoke-BinaryPipe $age @('--decrypt','--identity',$identity,(Join-Path $package 'database.dump.age')) $restore @('-w','--dbname',$connection,'--no-owner','--no-acl','--exit-on-error','--single-transaction')
$restoredVersion = [int](Invoke-PgSql $connection 'SELECT max(version) FROM core.schema_version')
if ($restoredVersion -lt 2 -or $restoredVersion -ne [int]$manifest.SchemaVersion) { throw 'Restored schema version does not match the trusted manifest; keep target offline.' }
# The reviewed contract quarantines access/refresh/MFA/recovery/channel/delivery state through020.
# Optional external SQL additionally revokes any separately installed refresh-token/issuer state.
$psql = Resolve-Tool 'psql'
& $psql -X -w -d $connection -v ON_ERROR_STOP=1 --single-transaction -f $invalidation
if ($LASTEXITCODE -ne 0) { throw 'Session invalidation failed. Target must remain offline; do not promote it.' }
if ($additionalInvalidation) {
    & $psql -X -w -d $connection -v ON_ERROR_STOP=1 --single-transaction -f $additionalInvalidation
    if ($LASTEXITCODE -ne 0) { throw 'Additional issuer/session invalidation failed; target must remain offline.' }
}
foreach ($entry in $fileEntries) {
    $target = Join-Path $destination $entry.RelativePath
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    & $age --decrypt --identity $identity --output $target -- (Join-Path $package $entry.File)
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $entry.ContentSha256) { throw 'Ciphertext file restore/hash failed; keep target isolated.' }
}
$count = Invoke-PgSql $connection 'SELECT count(*) FROM core.task'
Write-Host "Isolated restore completed; task rows=$count; ciphertext files=$($fileEntries.Count). No automatic promotion or account/key recovery was performed."
Write-Host 'Verify ACLs, reapply reviewed runtime grants, session revocation, application checks and client recovery before any cutover.'
