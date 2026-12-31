#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Destination,
    [Parameter(Mandatory=$true)][string]$BackupService,
    [Parameter(Mandatory=$true)][string]$RecipientFile,
    [string]$CiphertextDirectory,
    [Parameter(Mandatory=$true)][switch]$ConfirmWritersQuiesced
)
. (Join-Path $PSScriptRoot 'Common.ps1')
if (-not $ConfirmWritersQuiesced) { throw 'Stop/quiesce API, identity, scheduler and file writers before taking a consistent backup.' }
$destinationPath = Assert-OutsideRepository $Destination
$recipientPath = Assert-OutsideRepository $RecipientFile
if (-not (Test-Path -LiteralPath $recipientPath -PathType Leaf)) { throw 'External age public recipient file required (never the private identity).' }
if (Select-String -LiteralPath $recipientPath -Pattern 'AGE-SECRET-KEY|PRIVATE KEY' -Quiet) { throw 'Recipient file contains a private key; refused.' }
$connection = Assert-PgService $BackupService
$dump = Resolve-Tool 'pg_dump'
$age = Resolve-Tool 'age'
if ((Invoke-PgSql $connection "SELECT count(*) FROM pg_roles r WHERE pg_has_role(current_user,r.oid,'MEMBER') AND (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication)") -ne '0') { throw 'Backup account or its role memberships must not confer administrative, BYPASSRLS or replication privileges. No exception is available.' }
if ((Invoke-PgSql $connection "SELECT pg_has_role(current_user,'rt_backup','MEMBER') AND NOT (pg_has_role(current_user,'rt_api','MEMBER') OR pg_has_role(current_user,'rt_identity','MEMBER') OR pg_has_role(current_user,'rt_scheduler','MEMBER'))") -ne 't') { throw 'Use a dedicated read-only rt_backup login, separate from API, identity and scheduler roles.' }
if ((Invoke-PgSql $connection "SELECT (SELECT count(*) FROM pg_namespace n WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' AND pg_has_role(current_user,n.nspowner,'MEMBER')) + (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' AND pg_has_role(current_user,c.relowner,'MEMBER')) + (SELECT count(*) FROM pg_database WHERE datname=current_database() AND pg_has_role(current_user,datdba,'MEMBER'))") -ne '0') { throw 'Backup account must not own or inherit ownership of the database, schemas or relations.' }
$schemaVersion = [int](Invoke-PgSql $connection 'SELECT max(version) FROM core.schema_version')
if ($schemaVersion -lt 10) { throw 'Backup read policies/grants from migration 010 are required; apply migrations with a separate operator before backup.' }
if ([int](Invoke-PgSql $connection 'SELECT count(*) FROM core.schema_version') -ne $schemaVersion) { throw 'Schema version history has gaps; operator review required.' }
if ((Invoke-PgSql $connection "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','v','m','f') AND (NOT has_table_privilege(current_user,c.oid,'SELECT') OR has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))") -ne '0') { throw 'Backup needs SELECT on every application relation and no write/DDL table privileges.' }
# --enable-row-security must not silently omit rows after a future policy change.
# Require the reviewed unconditional SELECT policy for rt_backup and refuse restrictive
# policies applying to this actor. More complex policies need independent operator review.
if ((Invoke-PgSql $connection "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' AND c.relrowsecurity AND (NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polcmd='r' AND p.polpermissive AND (SELECT oid FROM pg_roles WHERE rolname='rt_backup')=ANY(p.polroles) AND pg_get_expr(p.polqual,p.polrelid)='true') OR EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid=c.oid AND p.polcmd IN ('r','*') AND NOT p.polpermissive AND EXISTS (SELECT 1 FROM unnest(p.polroles) role_id WHERE CASE WHEN role_id=0 THEN true ELSE pg_has_role(current_user,role_id,'MEMBER') END)))") -ne '0') { throw 'Backup RLS policy is missing, restricted or changed; refusing a potentially incomplete dump. Apply/review backup policies, never bypass RLS.' }
$sourceDirectory = $null
if ($CiphertextDirectory) {
    $sourceDirectory = Assert-OutsideRepository $CiphertextDirectory
    if (-not (Test-Path -LiteralPath $sourceDirectory -PathType Container)) { throw 'Ciphertext directory missing.' }
}
$package = Join-Path $destinationPath ('govtask-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ') + '-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $package -Force | Out-Null
$entries = New-Object 'System.Collections.Generic.List[object]'
try {
    $databaseFile = Join-Path $package 'database.dump.age'
    # Dump the dedicated application DB, including extensions and cross-schema dependencies.
    # Never include cluster globals/role passwords or external secret files.
    # auth includes sensitive hashes/protected MFA state: protect the recovery key accordingly.
    # Raw pg_dump archive travels directly into age's binary stdin, with no plaintext file.
    Invoke-BinaryPipe $dump @('-w','--dbname',$connection,'--format=custom','--no-owner','--no-acl','--enable-row-security') $age @('--encrypt','--recipients-file',$recipientPath,'--output',$databaseFile)
    $entries.Add(@{ Kind = 'database'; File = 'database.dump.age'; Sha256 = (Get-FileHash -LiteralPath $databaseFile -Algorithm SHA256).Hash })
    if ($sourceDirectory) {
        $filesDirectory = Join-Path $package 'files'
        New-Item -ItemType Directory -Path $filesDirectory | Out-Null
        $base = $sourceDirectory.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
        # Reparse directories must be rejected before recursive traversal.
        $pending = New-Object 'System.Collections.Generic.Stack[string]'
        $pending.Push($sourceDirectory)
        while ($pending.Count -gt 0) {
            foreach ($item in Get-ChildItem -LiteralPath $pending.Pop() -Force) {
                if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Symlink/junction in ciphertext store refused.' }
                if ($item.PSIsContainer) { $pending.Push($item.FullName); continue }
                $relative = $item.FullName.Substring($base.Length).Replace('\','/')
                $fileName = 'files/' + [Guid]::NewGuid().ToString('N') + '.age'
                $output = Join-Path $package $fileName
                $before = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
                & $age --encrypt --recipients-file $recipientPath --output $output -- $item.FullName
                if ($LASTEXITCODE -ne 0) { throw 'Ciphertext file encryption failed.' }
                $after = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
                if ($before -ne $after) { throw 'Ciphertext store changed during backup. Quiesce writers and retry.' }
                $entries.Add(@{ Kind = 'ciphertext'; File = $fileName; RelativePath = $relative; Sha256 = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash; ContentSha256 = $before })
            }
        }
    }
    $manifest = Join-Path $package 'manifest.json'
    @{ Format = 'govtask-age-v1'; CreatedAtUtc = [DateTime]::UtcNow.ToString('o'); SchemaVersion = $schemaVersion; RowSecurityEnabled = $true; Scope = 'dedicated application database including extensions + optional application ciphertext files; includes protected authentication records; no cluster globals or external secret files'; Entries = @($entries.ToArray()) } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $manifest -Encoding UTF8
    $hash = (Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash
    $hash | Set-Content -LiteralPath (Join-Path $package 'manifest.sha256') -Encoding ASCII
    Write-Host "Encrypted package complete: $package"
    Write-Host "Record this manifest hash in a separate trusted inventory: $hash"
    Write-Host 'Quiesce writers for DB/files consistency. The hash is not a signature. Keep the private age recovery identity separately/offline.'
} catch {
    # Keep partial ciphertext for diagnosis; without a manifest this is never a complete backup.
    Write-Warning "Incomplete encrypted package: $package. Do not restore it."
    throw
}
