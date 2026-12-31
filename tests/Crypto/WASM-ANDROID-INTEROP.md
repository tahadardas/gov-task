# Node/WASM ↔ Android native interoperability

`wasm-android-interop.mjs` replaces the Windows InteropTool while matching the **unchanged** existing Android `InteropTest.kt`. Each Android method runs in a separate instrumentation process, exercising persisted Android state. No mock Android output counts as proof.

Generate Web glue into `src/Crypto/target/wasm-bindgen-web/`. The driver loads that exact glue/WASM using `initSync` under Node; this is **not browser UI/worker validation**. Existing `.so` files may lag the current Rust API: this harness uses original MLS commands and the legacy `TMA1` C ABI only. It does not require Android `expected_aad` or TMA2 support. The WASM receiver does enforce expected reply AAD.

## Sequence

Choose a fresh private `WORK` directory outside the repository. Install debug app and androidTest APKs, then execute:

| Android instrumentation method | After collecting its `out.json`, run from repo root |
|---|---|
| `step1_createIdentity` | `node tests/Crypto/wasm-android-interop.mjs w1 "$WORK"` |
| `step2_enroll` | `node tests/Crypto/wasm-android-interop.mjs w2 "$WORK"` |
| `step3_joinReadReply` | `node tests/Crypto/wasm-android-interop.mjs w3 "$WORK"` |
| `step4_afterRestart` | `node tests/Crypto/wasm-android-interop.mjs w4 "$WORK"` |
| `step5_removed` | `node tests/Crypto/wasm-android-interop.mjs verify "$WORK"` |

Before steps 2–5, push current `WORK/in.json` into the app's `files/interop/in.json`. After **every** instrumentation step, require exit/log result `OK (1 test)` and collect app `files/interop/out.json` as `WORK/out.json`. Archive logs alongside the fixtures before the next step overwrites output. Use the actual installed package, normally `gov.taskmgmt.app.debug`:

```sh
adb -s "$SERIAL" push "$WORK/in.json" /data/local/tmp/tm-in.json
adb -s "$SERIAL" shell "run-as $PKG sh -c 'mkdir -p files/interop && cp /data/local/tmp/tm-in.json files/interop/in.json'"
adb -s "$SERIAL" shell "am instrument -w -e class gov.taskmgmt.app.InteropTest#$METHOD $PKG.test/androidx.test.runner.AndroidJUnitRunner"
adb -s "$SERIAL" shell "run-as $PKG cat files/interop/out.json" > "$WORK/out.json"
```

Do not push `in.json` before the first method when no input exists. Do not transfer `wasm-state.json` to Android. It contains disposable test secrets; never commit or publish it. This flow generates the employee's identity/key on actual Android, then signs its MLS key inside WASM. It does not impersonate Android using a WASM-created employee identity.

## Exact fixture schema

All binary values below are standard Base64 JSON strings. `group_id` is fixed internally to `task:interop:CHAT`; Android sender expectations require `manager-pc` and `android-phone`.

1. Android output: `{ "mls_key": string }`.
   WASM input for Android step2: `{ "credential": string, "authority": string }`.
2. Android output: `{ "key_package": string }`.
   WASM input for Android step3: `{ "welcome": string, "message": string, "image": string, "pdf": string, "voice": string }`.
   The MLS plaintext is `{ "text": "رسالة سرية تجريبية من الحاسوب", "image": {"key": string, "sha256": string}, "pdf": {...}, "voice": {...} }`, AAD UTF-8 `m1`. Each external attachment is TMA1.
3. Android output: `{ "message": string, "attachment": string }`.
   The reply's MLS plaintext is `{ "text": "تم الاستلام من الهاتف", "key": string, "sha256": string }`, AAD UTF-8 `m2`.
   WASM verifies the real MLS sender, reply/AAD and decrypted attachment hash, saves `android-step3-output.json`, then emits `{ "message": string }` for step4 (plaintext `رسالة بعد إعادة التشغيل`, AAD `m3`).
4. Android output: `{ "text": "رسالة بعد إعادة التشغيل" }`.
   WASM input for step5: `{ "commit": string, "message": string }` (removes `android-phone`, then encrypts `بعد الإزالة`, AAD `m4`).
5. Android output: `{ "result": "decrypt_failed" }`.
   Final WASM verification emits `verification.json` containing actual WASM SHA-256 and checks. Passing fixture checks alone are insufficient without passing Android instrumentation logs and identification/hash of the `.so` used.

## Current tool locations

The current session's isolated official Rust compiler:

`/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/tm-rustup/toolchains/1.101.0-aarch64-apple-darwin/bin/rustc`

Set `RUSTC` to it with `/opt/homebrew/bin/cargo build --locked --release --target wasm32-unknown-unknown` from `src/Crypto`. No `--sysroot` override is needed. The installed isolated CLI is:

`/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/tm-wasm-bindgen/bin/wasm-bindgen`

Generate with `--target web --out-dir target/wasm-bindgen-web target/wasm32-unknown-unknown/release/tm_crypto.wasm`. These temporary tool locations are session-local, not portable project configuration. An Android rebuild additionally requires matching Rust Android targets and an NDK/linker; this harness does not rebuild Android binaries.

## Validation status before Android execution

`wasm-android-fixture-selfcheck.cjs` successfully exercised the full fixture contract with **both peers in Node/WASM**, including the raw legacy attachment C ABI. This checks the driver, not Android interoperability; its work directory is marked `SELF-CHECK-NOT-ANDROID.txt`. Do not use its synthetic peer outputs or `verification.json` as Android evidence.

No NDK is currently installed under `~/Library/Android/sdk/ndk`, so no Android native rebuild was attempted. Existing Android binaries must be treated as potentially older than current Rust sources; TMA2/strict new envelope enforcement cannot be claimed for them without rebuilding/testing.

SHA-256 of artifacts inspected before any actual Android run:

- WASM Web module: `4b63ed03e0032eac3b5cf50e3d6bcf27cac8cefbd58a36dd94c882fb77a50c0b`
- Android `x86_64/libtm_crypto.so`: `1f69afa75651a556442cfe678a1cf52e4c666b9d7d3104dd2df97b650c768fe4`
- Android `arm64-v8a/libtm_crypto.so`: `a2b082ea259a49a8420ee4ab9e3257024a9d8b7a66b265cd3d81d9b4e193ed59`

Archive the actually installed `.so` hash/ABI, emulator/device details, and all five passing instrumentation logs. Only then may successful driver checks be described as Node/WASM ↔ Android native interoperability; browser integration and TMA2 Android behavior remain separate claims.

## Subsequent native rebuild preparation — blocked before download

Official stable NDK r30 (`30.0.16248370`) was discovered from:

- <https://developer.android.com/ndk/downloads>
- <https://dl.google.com/android/repository/repository2-3.xml>

The macOS standalone ZIP metadata is `android-ndk-r30-darwin.zip`, 974,984,488 bytes, **published SHA-1** `c060be96767eefbb8e0a27796d6f43115fc1a0c4`. The published page/metadata do not provide SHA-256; requesting the official `.zip.sha256` sidecar returned **HTTP 404**. A locally calculated SHA-256 alone would not satisfy the requested verification against an official published SHA-256. No archive was downloaded and no checksum was invented.

The official page requires accepting the Android SDK License Agreement **before downloading**. The package references `android-sdk-license`; SHA-1 of the fetched license text is `9002c006f4b8d9a16e715a9fa4df30ddb8abf9d9`. The installed SDK's accepted-license file contains only `24333f8a63b6825ea9c5514f83c2829b004d1fee`, not the fetched text's hash. No new license was accepted or acceptance file modified. Explicit approval of the current agreement is needed before proceeding, together with an official published SHA-256 source (or explicit authorization to change the verification requirement). Session-local fetched metadata/license files are `T/opencode/tm-ndk-package.xml` and `T/opencode/tm-ndk-license.txt` under the approved temporary root.

The isolated official Rust targets **were successfully installed and verified**: `aarch64-linux-android` and `x86_64-linux-android` alongside the existing WASM/host targets. No Android JNI file was overwritten.

Prepared `tests/Crypto/build-android-native.py` (help/preflight syntax checked, **cross-build not run**):

```sh
python3 tests/Crypto/build-android-native.py \
  --ndk "$APPROVED_VERIFIED_NDK" --rustc "$OFFICIAL_RUSTC" \
  --cargo /opt/homebrew/bin/cargo --api 26 \
  --ndk-receipt "$NDK_RECEIPT_JSON" --work "$FRESH_PRIVATE_BUILD_WORK"
```

Receipt fields: `archive_url`, `archive_path`, `checksum_source_url`, `published_sha256`, `actual_sha256`. The script rehashes the local archive and rejects missing/nonmatching SHA-256 receipt values; the checksum source must be independently trusted, not invented. It performs **both** locked release builds, checks ELF machine, exported C ABI symbols and LOAD alignment ≥16 KiB, detects source/lock changes during compilation, backs up **both** previous JNI files, stages/hash-verifies replacements, and only then replaces the two authorized `.so` paths. Build logs, ELF reports, old binary hashes/backups, compiler/NDK/API/flags, source/lock hashes and output hashes are retained in the private work directory. Two file replacements cannot be filesystem-atomic; backups and provenance are retained for recovery. The script does not download NDK or accept licenses.

API 26 is the explicitly requested minimum for these standalone library builds; the current Android app and `scripts/Build-Crypto.ps1` use API 28. Use `--api 28` to reproduce that existing script's setting. Both use `-C link-arg=-Wl,-z,max-page-size=16384`; no Android source/build-setting was modified. Successful ELF builds would still require Android TMA2 instrumentation afterward to prove runtime behavior.
