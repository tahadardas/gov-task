# Node/WASM ↔ Android native interoperability

**Latest status:** `group.renew_credential` source changes supersede the previously copied JNI source snapshot. Updated Rust tests **35/35**, WASM release/glue, Node staged-renewal smoke and both Android ABI candidate builds passed. New candidates were **not copied**; installed JNI still represents the pre-renewal snapshot. New build/source receipt: `tests/Crypto/android-renewal-build-receipt.json`. Actual Android renewal/TMA2/browser interoperability is not yet proven.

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

The original project's **NDK r29 stable (`29.0.14206865`)** was checked against current official metadata, without upgrading to r30:

- <https://developer.android.com/ndk/downloads>
- <https://dl.google.com/android/repository/repository2-3.xml>

The macOS standalone ZIP metadata is `android-ndk-r29-darwin.zip`, 1,049,519,838 bytes, **published SHA-1** `03d29fbb57e3c05a7d53597dd011d856c1456a4f`. The approved bootstrap model is authentic Google HTTPS + verification against that published SHA-1, followed by computing/pinning a **locally measured** SHA-256 for subsequent builds. SHA-1 is not collision-resistant; the SHA-256 pin must never be called an official published checksum. An official SHA-256 requirement was unnecessarily imposed in the earlier r30 investigation and has now been removed. TLS verification is never disabled. No r29 archive was downloaded and no local archive SHA-256 exists yet.

The official page requires accepting the Android SDK License Agreement **before downloading**. Current stable r29 metadata references `android-sdk-license`; SHA-1 of the fetched license text is `9002c006f4b8d9a16e715a9fa4df30ddb8abf9d9`. A fresh read of the installed SDK's accepted-license file contains only `24333f8a63b6825ea9c5514f83c2829b004d1fee`, not the fetched text's hash. Thus **r29 remains blocked by license approval**, not by a checksum-policy demand. No new license was accepted or acceptance file modified. Explicit approval of the current agreement is needed before downloading/using the NDK. Session-local fetched stable metadata/license files are `T/opencode/tm-ndk-r29-package.xml` and `T/opencode/tm-ndk-r29-license.txt` under the approved temporary root.

The isolated official Rust targets **were successfully installed and verified**: `aarch64-linux-android` and `x86_64-linux-android` alongside the existing WASM/host targets. No Android JNI file was overwritten.

Prepared `tests/Crypto/build-android-native.py` (help/preflight syntax checked, **cross-build not run**):

```sh
python3 tests/Crypto/build-android-native.py \
  --ndk "$APPROVED_VERIFIED_NDK" --rustc "$OFFICIAL_RUSTC" \
  --cargo /opt/homebrew/bin/cargo --api 26 \
  --ndk-receipt "$NDK_RECEIPT_JSON" --work "$FRESH_PRIVATE_BUILD_WORK"
```

Receipt fields: `archive_url`, `archive_path`, `checksum_source_url`, `published_sha1`, `actual_sha1`, `pinned_sha256`, `sha256_origin: "locally-measured"`. The script pins canonical Google HTTPS URLs and the official r29 SHA-1 above, rehashes the local archive against both published SHA-1 and local SHA-256 pin, and explicitly labels the verification sources. It performs **both** locked release builds, checks ELF machine, exported C ABI symbols and LOAD alignment ≥16 KiB, and detects source/lock changes during compilation. **By default it builds/reports only and copies no JNI file.** Inform the parent after both successful builds; only an explicitly coordinated `--copy-jni` run backs up both previous files, stages/hash-verifies replacements and replaces the two authorized `.so` paths. Build logs, ELF reports, compiler/NDK/API/flags, source/lock hashes and output hashes are retained in the private work directory; copying also retains old hashes/backups. Two file replacements cannot be filesystem-atomic; backups and provenance are retained for recovery. The script does not download NDK or accept licenses.

API 26 is the explicitly requested minimum for these standalone library builds; the current Android app and `scripts/Build-Crypto.ps1` use API 28. Use `--api 28` to reproduce that existing script's setting. Both use `-C link-arg=-Wl,-z,max-page-size=16384`; no Android source/build-setting was modified. Successful ELF builds would still require Android TMA2 instrumentation afterward to prove runtime behavior.

### Explicit approval received; installation/build in progress

The parent relayed explicit user approval after review of the current fetched r29/SDK license, limited to **local installation, builds and tests; no deployment/signing**. Consent was recorded in `T/opencode/tm-ndk-r29-consent.json`, and only the isolated temporary SDK `T/opencode/tm-ndk-r29-isolated-sdk/licenses/android-sdk-license` was populated with the approved hash. The user's normal SDK acceptance file was not altered. The earlier license gate is therefore resolved.

The authenticated HTTPS standalone r29 download was started with a twenty-minute limit, followed by published SHA-1 verification, local SHA-256 receipt generation, and extraction into `T/opencode/tm-ndk-r29-standalone/`. No checksum/build success is claimed until actual completion. Candidates will be built with the default **no-copy** builder; the parent must coordinate with the active Android agent before authorizing JNI replacement.

The download/extraction subsequently **completed successfully**: 1,049,519,838 bytes; published SHA-1 matched `03d29fbb57e3c05a7d53597dd011d856c1456a4f`; **locally measured** SHA-256 is `ce5e4b100ec5fe5be4eb3edcb2c02528824ff9cda3860f5304619be6c3da34d3`. NDK `source.properties` confirms `29.0.14206865`, and its Clang executable ran successfully. Receipt: `T/opencode/tm-ndk-r29-archive-receipt.json`; NDK root: `T/opencode/tm-ndk-r29-standalone/android-ndk-r29`. The twenty-minute-limit candidate build was started in **no-copy** mode with `--api 26`, work directory `T/opencode/tm-android-r29-candidates`; actual build completion is pending. Both existing JNI libraries were separately backed up and hash-verified under `T/opencode/tm-android-before-r29/`, with their previous hashes unchanged. No JNI file was replaced.

### Both ABI candidates completed — ready for parent-coordinated replacement

Both locked release builds subsequently **passed**, as did ELF machine, exported C ABI (`tm_call`, `tm_free`, `tm_attachment_seal`, `tm_attachment_open`) and LOAD alignment checks. Every LOAD segment has `0x4000` alignment. Both libraries depend only on Android system `libc.so` / `libdl.so`. Source/lock hashes were checked again after completion; both repo JNI files still exactly match their preserved backups. No JNI copy was performed.

Base: `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/tm-android-r29-candidates/`

| ABI | Candidate relative to base | SHA-256 |
|---|---|---|
| arm64-v8a | `target/aarch64-linux-android/release/libtm_crypto.so` | `8f5ed5b0fb94c85deb49380e22e8a9f3cc0fd5ddb1d0532cfb5fb7ac4d0b503d` |
| x86_64 | `target/x86_64-linux-android/release/libtm_crypto.so` | `47b13cb8b1c9f30cbcb2fb02b70a53d92bf9138790be3d754a1a5ddd6c149249` |

`provenance.json` records compiler/NDK/API/flags, exact commands, source and Cargo.lock SHA-256 values, tool hashes and output hashes. Build logs are `arm64-v8a-build.log` / `x86_64-build.log`; ELF reports are `arm64-v8a-elf.txt` / `x86_64-elf.txt`. Previous JNI files and their provenance are under sibling `tm-android-before-r29/`. Copying requires parent coordination with the actively working Android agent and explicit authorization; actual Android instrumentation must then validate TMA2 and interoperability before any runtime success claim.

### Parent-authorized coordinated copy completed

Both authorized repo JNI paths were subsequently replaced using individually atomic filesystem replacements after verifying source/lock hashes, candidate hashes, preserved backups, unchanged prior destinations and staged hashes. Final destination SHA-256 values match the table above. The prior files remain preserved under `tm-android-before-r29/`; no other Android source was edited. No recompile was necessary because the source/lock snapshot was unchanged. Public relative-path receipt: `tests/Crypto/android-native-copy-receipt.json`; private full-path receipt: `tm-android-r29-candidates/coordinated-copy-receipt.json`. The Android agent can now build/test actual runtime behavior with these current libraries. This copy is not a claim that instrumentation or TMA2 interoperability passed.

### Subsequent credential-renewal source update

New JSON operation: `group.renew_credential { key, identity, group_id, group, credential }` → `{ok:true, identity, group, base_epoch, commit, welcome:null}`. Persist returned identity/group atomically, submit commit for `base_epoch`, merge only after acceptance (discard on a lost race). Committed-leaf authority prevents an enrolled admin promotion from changing existing group membership prematurely. Expired-old recovery accepts only a proposal-free path update to a valid, same-root/same-user/device/signing-key certificate; revoked devices, ordinary expired applications, membership smuggling and identity/key switches are rejected. Details and tests are documented in `docs/CRYPTO-PROTOCOL-AR.md`.

Updated tests passed **35/35** and the Node WASM smoke verified staged renewal and subsequent peer decryption. New ABI work directory: `T/opencode/tm-android-r29-renewal-candidates/`. No new JNI copy is authorized/performed while the Android agent tests the prior installed candidate; source hashes in the older copy receipt remain historical and must not be cited as current-source-to-JNI equivalence.

Both updated locked Android release builds subsequently passed ELF/export/16 KiB checks. New candidates under `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/tm-android-r29-renewal-candidates/`:

| ABI | Relative candidate | SHA-256 |
|---|---|---|
| arm64-v8a | `target/aarch64-linux-android/release/libtm_crypto.so` | `b80b5274650e4e69097203d12523334917a77cfbde5548328ae4751eea84465e` |
| x86_64 | `target/x86_64-linux-android/release/libtm_crypto.so` | `bc6807000986e2998e71bac8cdcaf2db6de9b209bbc399492e7dd8b2ae665dcf` |

Source/lock and candidate hashes were rechecked; installed JNI remains unchanged. Updated WASM Web module SHA-256: `ae8e8f388c5d4b2438642c3b5f11d6b9ee92ba56206ad8b5b3a530e92d8da031`. New public build receipt: `tests/Crypto/android-renewal-build-receipt.json`; private build logs/ELF/source provenance remain in the candidate directory. Parent coordination/authorization is required before copying these new candidates. No daily-limit failure was encountered during this continuation.
