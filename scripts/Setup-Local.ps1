#Requires -Version 5.1
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$MigrationService)
. (Join-Path $PSScriptRoot 'Common.ps1')
$connection = Assert-PgService $MigrationService
$migrations = @(Get-MigrationFiles)
# The DBA creates rt_api before 001 (001 grants to this pre-existing role).
# Identity and scheduler roles/accounts are distinct; no logins/passwords are generated here.
if ((Invoke-PgSql $connection "SELECT count(*) FROM pg_roles WHERE rolname = 'rt_api' AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls") -ne '1') {
    throw 'DBA must pre-provision least-privilege rt_api before migration 001.'
}
$psql = Resolve-Tool 'psql'
$versionTable = Invoke-PgSql $connection "SELECT to_regclass('core.schema_version') IS NOT NULL"
$applied = @()
if ($versionTable -eq 't') { $applied = @((Invoke-PgSql $connection 'SELECT version FROM core.schema_version ORDER BY version') -split "`n" | Where-Object { $_ } | ForEach-Object { [int]$_ }) }
foreach ($file in $migrations) {
    $number = [int]$file.Name.Substring(0,3)
    if ($applied -contains $number) { Write-Host "Already applied: $($file.Name)"; continue }
    if (@($applied | Where-Object { $_ -gt $number }).Count -gt 0) { throw 'Migration history has a gap; operator review required.' }
    & $psql -X -w -d $connection -v ON_ERROR_STOP=1 -f $file.FullName
    if ($LASTEXITCODE -ne 0) { throw "Migration $($file.Name) failed. Do not launch the application." }
    if ((Invoke-PgSql $connection "SELECT count(*) FROM core.schema_version WHERE version=$number") -ne '1') { throw 'Migration did not record its schema version.' }
    $applied += $number
}
Write-Host 'Migrations applied. No cluster, administrator, runtime login, password, JWT key or firewall rule was created.'
