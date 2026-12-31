#Requires -Version 5.1
# Builds the crypto core: Windows DLL and Android .so (arm64 for phones,
# x86_64 for the emulator). Files are saved as UTF-8 with BOM for PowerShell 5.1.
param([switch]$SkipAndroid)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$crypto = Join-Path $root 'src\Crypto'

Push-Location $crypto
try {
    cargo build --release --locked -p tm-crypto
    if ($LASTEXITCODE -ne 0) { throw 'فشل بناء مكتبة التشفير لنظام Windows' }

    if (-not $SkipAndroid) {
        $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
        $ndk = Get-ChildItem (Join-Path $sdk 'ndk') -Directory | Sort-Object { [version]$_.Name } | Select-Object -Last 1
        if (-not $ndk) { throw 'Android NDK غير مثبت' }
        $bin = Join-Path $ndk.FullName 'toolchains\llvm\prebuilt\windows-x86_64\bin'
        $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = "$bin\aarch64-linux-android26-clang.cmd"
        $env:CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER = "$bin\x86_64-linux-android26-clang.cmd"
        $env:CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS = '-C link-arg=-Wl,-z,max-page-size=16384'
        $env:CARGO_TARGET_X86_64_LINUX_ANDROID_RUSTFLAGS = '-C link-arg=-Wl,-z,max-page-size=16384'

        $jni = Join-Path $root 'src\Android\app\src\main\jniLibs'
        foreach ($pair in @(@('aarch64-linux-android', 'arm64-v8a'), @('x86_64-linux-android', 'x86_64'))) {
            cargo build --release --locked -p tm-crypto --target $pair[0]
            if ($LASTEXITCODE -ne 0) { throw "فشل بناء مكتبة التشفير للمعمارية $($pair[0])" }
            $dest = Join-Path $jni $pair[1]
            New-Item -ItemType Directory -Force $dest | Out-Null
            Copy-Item "target\$($pair[0])\release\libtm_crypto.so" $dest -Force
        }
    }
    Write-Host 'تم بناء مكتبة التشفير بنجاح' -ForegroundColor Green
}
finally { Pop-Location }
