#Requires -Version 5.1
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$failed = $false
foreach ($file in Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.ps1') {
    $tokens = $null; $errors = $null
    [System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$errors) | Out-Null
    if ($errors.Count -gt 0) { $failed = $true; $errors | ForEach-Object { Write-Warning "$($file.Name): $($_.Message)" } }
    else { Write-Host "PASS $($file.Name)" }
}
if ($failed) { throw 'PowerShell static syntax checks failed.' }
Write-Host 'Static parser only; does not execute scripts, validate dependencies or prove PS 5.1 runtime compatibility when run under pwsh.'
