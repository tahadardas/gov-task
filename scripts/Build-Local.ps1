#Requires -Version 5.1
[CmdletBinding()]
param([switch]$SkipAndroid, [string]$OutputDirectory = '', [ValidateSet(0,17,21)][int]$AndroidJavaToolchainVersion = 0)
. (Join-Path $PSScriptRoot 'Common.ps1')
$root = Split-Path -Parent $PSScriptRoot
$out = if ($OutputDirectory) { [IO.Path]::GetFullPath($OutputDirectory) } else { Join-Path $root 'artifacts\LocalLan' }
New-Item -ItemType Directory -Force -Path $out | Out-Null
$dotnet = Resolve-Tool 'dotnet'
$npm = Resolve-Tool 'npm'
$lockPath = Join-Path $out '.build.lock'
try { $buildLock = [IO.File]::Open($lockPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None) }
catch { throw 'Build output is locked or has an unresolved prior build lock; choose a new output directory or reconcile manually.' }
Push-Location $root
try {
  & $dotnet publish (Join-Path $root 'src/Server/TaskManagement.Api/TaskManagement.Api.csproj') -c Release -o (Join-Path $out 'api')
  if ($LASTEXITCODE -ne 0) { throw 'API publish failed' }
  Push-Location src\Web
  try {
    & $npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    & $npm run crypto:assets
    if ($LASTEXITCODE -ne 0) { throw 'crypto:assets failed; build official WASM assets with Build-Crypto.ps1 -SkipAndroid -BuildWeb first.' }
    & $npm run build
    if ($LASTEXITCODE -ne 0) { throw 'web build failed' }
  } finally { Pop-Location }
  $webOut = Join-Path $out 'web'; New-Item -ItemType Directory -Force $webOut | Out-Null; Copy-Item src\Web\dist\* $webOut -Recurse -Force
  $wasm = Join-Path $webOut 'crypto/tm_crypto_bg.wasm'
  $glue = Join-Path $webOut 'crypto/tm_crypto.js'
  foreach ($file in @($wasm,$glue)) { if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-Item -LiteralPath $file).Length -eq 0) { throw 'Built web is missing required crypto assets; refusing incomplete package.' } }
  $wwwroot = Join-Path $out 'api/wwwroot'
  New-Item -ItemType Directory -Force -Path $wwwroot | Out-Null
  Copy-Item src\Web\dist\* $wwwroot -Recurse -Force
  foreach ($name in @('index.html','crypto/tm_crypto.js','crypto/tm_crypto_bg.wasm')) {
    if ((Get-FileHash -LiteralPath (Join-Path $webOut $name)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $wwwroot $name)).Hash) { throw 'Same-origin API wwwroot copy verification failed.' }
  }
  if (-not $SkipAndroid) {
    if ($AndroidJavaToolchainVersion -eq 0) {
      $java = Resolve-Tool 'java'
      # Java prints version to stderr; do not turn successful output into a PS5 NativeCommandError.
      $javaProcess = Start-BinaryProcess $java @('-version') $false $true
      try {
        $javaOut = $javaProcess.StandardOutput.ReadToEndAsync()
        $javaError = $javaProcess.StandardError.ReadToEndAsync()
        $javaProcess.WaitForExit()
        $javaVersion = $javaOut.GetAwaiter().GetResult() + $javaError.GetAwaiter().GetResult()
        if ($javaProcess.ExitCode -ne 0 -or $javaVersion -notmatch 'version\s+"(17|21)\.') { throw 'Use an installed JDK17/21, or explicitly supply -AndroidJavaToolchainVersion with a matching configured toolchain.' }
      } finally { $javaProcess.Dispose() }
      $AndroidJavaToolchainVersion = [int]$Matches[1]
    }
    $toolchainArgument = '-PjavaToolchainVersion=' + $AndroidJavaToolchainVersion
    $sdk = Resolve-AndroidSdk
    $previousAndroidHome = $env:ANDROID_HOME
    Push-Location src\Android
    try {
      $env:ANDROID_HOME = $sdk
      if ($env:OS -eq 'Windows_NT') { & .\gradlew.bat :app:assembleDebug :app:assembleRelease $toolchainArgument --no-daemon }
      else { $sh = Resolve-Tool 'sh'; & $sh ./gradlew :app:assembleDebug :app:assembleRelease $toolchainArgument --no-daemon }
      if ($LASTEXITCODE -ne 0) { throw 'Android debug/unsigned release build failed' }
    } finally { $env:ANDROID_HOME = $previousAndroidHome; Pop-Location }
    $sourceApk = Join-Path $root 'src/Android/app/build/outputs/apk/release/app-release-unsigned.apk'
    if (-not (Test-Path -LiteralPath $sourceApk -PathType Leaf)) { throw 'Expected unsigned release APK absent; no signed/debug APK is substituted.' }
    $apk = Join-Path $out 'GovTask-release-unsigned.apk'
    Copy-Item -LiteralPath $sourceApk -Destination $apk -Force
    (Get-FileHash $apk -Algorithm SHA256).Hash | Set-Content (Join-Path $out 'GovTask-release-unsigned.apk.sha256') -Encoding ASCII
    $debugSource = Join-Path $root 'src/Android/app/build/outputs/apk/debug/app-debug.apk'
    if (-not (Test-Path -LiteralPath $debugSource -PathType Leaf)) { throw 'Expected debug APK absent; no release APK is substituted.' }
    $debugApk = Join-Path $out 'GovTask-debug.apk'
    Copy-Item -LiteralPath $debugSource -Destination $debugApk -Force
    (Get-FileHash $debugApk -Algorithm SHA256).Hash | Set-Content (Join-Path $out 'GovTask-debug.apk.sha256') -Encoding ASCII
  }
  # Include review-only Linux templates, portable recovery tools and their SQL contract.
  # Build/Start scripts still target a source checkout; no deployment is executed here.
  $operatorScripts = Join-Path $out 'scripts'
  New-Item -ItemType Directory -Force -Path $operatorScripts | Out-Null
  Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.ps1' -File | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $operatorScripts -Force }
  foreach ($directory in @('linux','sql')) {
    $destination = Join-Path $out "deploy/$directory"
    New-Item -ItemType Directory -Force -Path $destination | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $root "deploy/$directory") -File | Where-Object { $_.Extension -in '.md','.service','.template','.sql','.json' } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $destination -Force }
  }
  $operatorDocs = Join-Path $out 'docs'
  New-Item -ItemType Directory -Force -Path $operatorDocs | Out-Null
  foreach ($name in @('OPERATOR-GUIDE-AR.md','THREAT-MODEL-AR.md','DISASTER-RECOVERY-AR.md','INCIDENT-RESPONSE-AR.md')) {
    Copy-Item -LiteralPath (Join-Path $root "docs/$name") -Destination $operatorDocs -Force
  }
  $migrationBundle = Join-Path $out 'src/Server/TaskManagement.Api/Database/Migrations'
  New-Item -ItemType Directory -Force -Path $migrationBundle | Out-Null
  foreach ($migration in @(Get-MigrationFiles)) { Copy-Item -LiteralPath $migration.FullName -Destination $migrationBundle -Force }
  $forbidden = Get-ChildItem $out -Recurse -File | Where-Object { $_.Extension -in '.pfx','.pem','.key','.jks','.keystore' }
  if ($forbidden) { throw 'Secret-like files in output; review manually. Existing files were not deleted.' }
  Write-Host "Build output: $out (API wwwroot contains the web/WASM for one HTTPS origin). APK, when requested, is unsigned and not installable as an approved release."
} finally { Pop-Location; $buildLock.Dispose(); Remove-Item -LiteralPath $lockPath -Force }
