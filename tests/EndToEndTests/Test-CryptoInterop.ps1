#Requires -Version 5.1
# Proves MLS interoperability between Windows (C# binding) and a real Android
# runtime (JNA binding). Needs a running emulator or a phone with USB debugging.
param([string]$Serial)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$dotnet = if (Test-Path "$env:USERPROFILE\.dotnet\dotnet.exe") { "$env:USERPROFILE\.dotnet\dotnet.exe" } else { 'dotnet' }
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
if (-not $Serial) {
    $Serial = (& $adb devices | Select-String '^(\S+)\s+device$' | Select-Object -First 1).Matches.Groups[1].Value
}
if (-not $Serial) { throw 'لا يوجد هاتف أو محاكي متصل عبر ADB' }
$pkg = 'gov.taskmgmt.app.debug'
$work = Join-Path $env:TEMP "tm-interop-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory $work | Out-Null

& $dotnet build "$PSScriptRoot\InteropTool" -c Release --nologo -v q
if ($LASTEXITCODE -ne 0) { throw 'فشل بناء أداة التشغيل البيني' }
$tool = "$PSScriptRoot\InteropTool\bin\Release\net10.0\InteropTool.dll"

Push-Location "$root\src\Android"
try {
    $env:ANDROID_SERIAL = $Serial
    & .\gradlew.bat :app:installDebug :app:installDebugAndroidTest --console=plain -q
    if ($LASTEXITCODE -ne 0) { throw 'فشل تثبيت تطبيق الاختبار' }
}
finally { Pop-Location }

function Push-Input {
    if (-not (Test-Path "$work\in.json")) { return }
    & $adb -s $Serial push "$work\in.json" /data/local/tmp/tm-in.json | Out-Null
    & $adb -s $Serial shell "run-as $pkg sh -c 'mkdir -p files/interop && cp /data/local/tmp/tm-in.json files/interop/in.json'"
    & $adb -s $Serial shell rm /data/local/tmp/tm-in.json
}
function Invoke-Android($method) {
    Push-Input
    $out = & $adb -s $Serial shell "am instrument -w -e class gov.taskmgmt.app.InteropTest#$method $pkg.test/androidx.test.runner.AndroidJUnitRunner"
    if (($out -join "`n") -notmatch 'OK \(1 test\)') { $out | Write-Host; throw "فشلت خطوة Android: $method" }
    Write-Host "android $method ok"
    $json = & $adb -s $Serial shell "run-as $pkg cat files/interop/out.json"
    [IO.File]::WriteAllText("$work\out.json", ($json -join ''), (New-Object Text.UTF8Encoding $false))
}
function Invoke-Windows($step) {
    & $dotnet $tool $step $work
    if ($LASTEXITCODE -ne 0) { throw "فشلت خطوة Windows: $step" }
}

try {
    Invoke-Android 'step1_createIdentity'
    Invoke-Windows 'w1'
    Invoke-Android 'step2_enroll'
    Invoke-Windows 'w2'
    Invoke-Android 'step3_joinReadReply'
    Invoke-Windows 'w3'
    Invoke-Android 'step4_afterRestart'
    Invoke-Windows 'w4'
    Invoke-Android 'step5_removed'
    $release = (& $adb -s $Serial shell getprop ro.build.version.release) -join ''
    Write-Host "نجح إثبات التشفير المتبادل بين Windows و Android $release ($Serial)" -ForegroundColor Green
}
finally {
    & $adb -s $Serial shell "run-as $pkg rm -rf files/interop" 2>$null
    Remove-Item -Recurse -Force $work
}
