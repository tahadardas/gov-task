[CmdletBinding()]
param([switch]$SkipAndroid)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'artifacts\LocalLan'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$dotnet = if (Test-Path 'C:\Users\BIG\.dotnet\dotnet.exe') { 'C:\Users\BIG\.dotnet\dotnet.exe' } else { 'dotnet' }
Push-Location $root
try {
  & $dotnet publish src\Server\TaskManagement.Api\TaskManagement.Api.csproj -c Release -o (Join-Path $out 'api')
  if ($LASTEXITCODE -ne 0) { throw 'API publish failed' }
  Push-Location src\Web; npm install --no-audit --no-fund; npm run build; if ($LASTEXITCODE -ne 0) { throw 'web build failed' }; Pop-Location
  $webOut = Join-Path $out 'web'; New-Item -ItemType Directory -Force $webOut | Out-Null; Copy-Item src\Web\dist\* $webOut -Recurse -Force
  if (-not $SkipAndroid) { Push-Location src\Android; & cmd /c gradlew.bat :app:assembleDebug --no-daemon; if ($LASTEXITCODE -ne 0) { throw 'Android build failed' }; Pop-Location; $apk = Join-Path $out 'GovTask-debug.apk'; Copy-Item src\Android\app\build\outputs\apk\debug\app-debug.apk $apk -Force; (Get-FileHash $apk -Algorithm SHA256).Hash | Set-Content (Join-Path $out 'GovTask-debug.apk.sha256') -Encoding ASCII }
  Get-ChildItem $out -Recurse -File | Where-Object { $_.Extension -in '.pfx','.pem','.key','.jks','.keystore' } | Remove-Item -Force
  Write-Host "Build output: $out"
} finally { Pop-Location }
