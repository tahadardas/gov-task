#Requires -Version 5.1
[CmdletBinding()]
param([switch]$SkipAndroid, [switch]$BuildWeb)
. (Join-Path $PSScriptRoot 'Common.ps1')
$cargo = Resolve-Tool 'cargo'
$root = Split-Path $PSScriptRoot -Parent
$crypto = Join-Path $root 'src\Crypto'
$targetDirectory = Join-Path $crypto 'target'
$rustup = $null; $bindgen = $null; $ndkBin = $null

if ($BuildWeb) {
    $rustup = Resolve-Tool 'rustup'
    $bindgen = Resolve-Tool 'wasm-bindgen'
    $manifest = Get-Content -LiteralPath (Join-Path $crypto 'tm-crypto\Cargo.toml') -Raw
    $match = [regex]::Match($manifest, 'wasm-bindgen\s*=\s*"=(\d+\.\d+\.\d+)"')
    if (-not $match.Success) { throw 'Pinned wasm-bindgen crate version not found; review toolchain.' }
    $version = & $bindgen --version
    if ($LASTEXITCODE -ne 0 -or ($version -join ' ').Trim() -ne "wasm-bindgen $($match.Groups[1].Value)") { throw 'Install a trusted wasm-bindgen CLI matching the pinned crate version (PATH/CARGO_HOME/WASM_BINDGEN_BIN).' }
}

# Preflight before any build/copy: missing NDK must never leave a falsely successful JNI update.
if (-not $SkipAndroid) {
    $ndk = $null
    if ($env:ANDROID_NDK_HOME) { $ndk = $env:ANDROID_NDK_HOME }
    else {
        $sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Android\Sdk' } else { throw 'Android requested: set ANDROID_HOME/ANDROID_SDK_ROOT or ANDROID_NDK_HOME; or explicitly use -SkipAndroid.' }
        $ndkRoot = Join-Path $sdk 'ndk'
        if (Test-Path -LiteralPath $ndkRoot -PathType Container) {
            $entry = Get-ChildItem -LiteralPath $ndkRoot -Directory | Where-Object { $_.Name -match '^\d+(\.\d+)+$' } | Sort-Object { [version]$_.Name } | Select-Object -Last 1
            if ($entry) { $ndk = $entry.FullName }
        }
    }
    if (-not $ndk -or -not (Test-Path -LiteralPath $ndk -PathType Container)) { throw 'Android NDK is missing; no native Android libraries were updated.' }
    $hostTag = 'windows-x86_64'
    if ($env:OS -ne 'Windows_NT') {
        $uname = Resolve-Tool 'uname'
        $system = & $uname -s
        if ($LASTEXITCODE -ne 0) { throw 'Cannot identify NDK host.' }
        $hostTag = if ($system -eq 'Darwin') { 'darwin-x86_64' } elseif ($system -eq 'Linux') { 'linux-x86_64' } else { throw 'Unsupported NDK host.' }
    }
    $ndkBin = Join-Path $ndk "toolchains/llvm/prebuilt/$hostTag/bin"
    $suffix = if ($env:OS -eq 'Windows_NT') { '.cmd' } else { '' }
    foreach ($name in @("aarch64-linux-android28-clang$suffix", "x86_64-linux-android28-clang$suffix")) {
        if (-not (Test-Path -LiteralPath (Join-Path $ndkBin $name) -PathType Leaf)) { throw 'NDK linker unavailable for both required ABIs; no JNI libraries were updated.' }
    }
    if (-not $rustup) { $rustup = Resolve-Tool 'rustup' }
}

Push-Location $crypto
$saved = @{}
try {
    & $cargo build --release --locked -p tm-crypto --target-dir $targetDirectory
    if ($LASTEXITCODE -ne 0) { throw 'Host-native crypto build failed.' }
    Write-Host 'Host-native crypto built (this is not proof of a Windows DLL on another OS).'

    if ($BuildWeb) {
        # Official rustup target, not a custom compiler/sysroot or an automatic fallback.
        & $rustup target add wasm32-unknown-unknown
        if ($LASTEXITCODE -ne 0) { throw 'Official rustup WASM target installation failed.' }
        & $cargo build --release --locked -p tm-crypto --target wasm32-unknown-unknown --target-dir $targetDirectory
        if ($LASTEXITCODE -ne 0) { throw 'WASM crypto build failed; web assets were not updated.' }
        $wasm = Join-Path $targetDirectory 'wasm32-unknown-unknown/release/tm_crypto.wasm'
        if (-not (Test-Path -LiteralPath $wasm -PathType Leaf)) { throw 'Expected WASM build artifact missing.' }
        $staging = Join-Path $targetDirectory ('wasm-bindgen-web-staging-' + [Guid]::NewGuid().ToString('N'))
        & $bindgen --target web --out-name tm_crypto --out-dir $staging $wasm
        if ($LASTEXITCODE -ne 0) { throw 'wasm-bindgen web generation failed.' }
        foreach ($name in @('tm_crypto.js','tm_crypto_bg.wasm')) {
            $file = Join-Path $staging $name
            if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-Item -LiteralPath $file).Length -eq 0) { throw 'Incomplete wasm-bindgen output; existing web assets were not updated.' }
        }
        $destination = Join-Path $targetDirectory 'wasm-bindgen-web'
        New-Item -ItemType Directory -Force -Path $destination | Out-Null
        Get-ChildItem -LiteralPath $staging -File | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $destination -Force }
        Write-Host "Official wasm-bindgen web assets generated: $destination"
    }

    if (-not $SkipAndroid) {
        & $rustup target add aarch64-linux-android x86_64-linux-android
        if ($LASTEXITCODE -ne 0) { throw 'Official Android Rust targets unavailable.' }
        $values = @{
            CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER = (Join-Path $ndkBin "aarch64-linux-android28-clang$suffix")
            CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER = (Join-Path $ndkBin "x86_64-linux-android28-clang$suffix")
            CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS = '-C link-arg=-Wl,-z,max-page-size=16384'
            CARGO_TARGET_X86_64_LINUX_ANDROID_RUSTFLAGS = '-C link-arg=-Wl,-z,max-page-size=16384'
        }
        foreach ($name in $values.Keys) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process'); [Environment]::SetEnvironmentVariable($name,$values[$name],'Process') }
        $pairs = @(@('aarch64-linux-android','arm64-v8a'), @('x86_64-linux-android','x86_64'))
        foreach ($pair in $pairs) {
            & $cargo build --release --locked -p tm-crypto --target $pair[0] --target-dir $targetDirectory
            if ($LASTEXITCODE -ne 0) { throw "Android crypto build failed for $($pair[0]); no JNI libraries were copied." }
            if (-not (Test-Path -LiteralPath (Join-Path $targetDirectory "$($pair[0])/release/libtm_crypto.so") -PathType Leaf)) { throw 'Expected Android library missing; JNI was not updated.' }
        }
        # Copy only after both ABI builds succeed. A copy failure still fails the script.
        foreach ($pair in $pairs) {
            $destination = Join-Path $root "src/Android/app/src/main/jniLibs/$($pair[1])"
            New-Item -ItemType Directory -Force -Path $destination | Out-Null
            $source = Join-Path $targetDirectory "$($pair[0])/release/libtm_crypto.so"
            Copy-Item -LiteralPath $source -Destination $destination -Force
            $copied = Join-Path $destination 'libtm_crypto.so'
            if ((Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $copied).Hash) { throw 'JNI copy/hash verification failed.' }
        }
        Write-Host 'Both Android JNI libraries updated and hash-verified.'
    } else { Write-Host 'Android explicitly skipped; no JNI update claimed.' }
} finally {
    foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name,$saved[$name],'Process') }
    Pop-Location
}
