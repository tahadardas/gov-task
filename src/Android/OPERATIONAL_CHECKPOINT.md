# Android operational checkpoint (not production acceptance)

Scope: `src/Android/**` only. No server/Web edits, commits, production keys or deployment.

## FROZEN stable checkpoint

Android source is frozen for the **parent's non-main branch commit/push**. No child commit/push was made. The final combined run completed successfully with the current source; no known build/test error remains. No further feature expansion or historical fixture-suite runs are planned.

- Exact command (repository root): `python3 src/Android/tools/combined-acceptance.py`.
- **18 JVM tests,12 selected actual arm64 component tests**; debug/test/unsigned-release APKs and debug/release lint passed (warnings remain).
- Live host checks: **30 manager,11 employee,5 account recovery,33 crypto content recovery**. These are separate fixture check counts, not physical-phone/browser/UI acceptance or89 independent product requirements.
- Six actual current WASM↔Android Rust/JNI TMA2 pairs passed, including **26,207,981-byte plaintext /26,214,400-byte complete envelope**, mutation/AAD/key/truncation/reordering and one-byte-over negatives. Actual native instrumentation returned `OK (1 test)`.
- Content recovery passed actual pre-loss backup, scoped synthetic loss, certified old-device API revocation, native old-writer encryption/new-epoch decryption refusal, private ciphertext transfer to a **new approved same-user APK/Keystore UID**, matching known Android/peer CHAT, FINANCE cache and TMA2 file plaintext hashes, wrong-key/user/root/version/size/tamper rejection, unchanged fresh writer state and restart persistence. Ciphertext document staging/same-ID overwrite/plaintext-bundle rejection also passed. No original lost Web profile is claimed recovered.
- Both JNI ABI hashes matched the receipt inside **both final APKs**. Packaged resource-table/network XML inspection verified **release system-only trust**, no user/debug integration CA or debug fixture paths. No TLS/hostname override was used.
- Final debug APK SHA-256: `16474b9a1037b2d27a0f534b1fc69c467b3cb0a1e88ee735b68a9547a4615f02`.
- Final unsigned-release APK SHA-256: `84f6614625b7c69d95bc7212f64176f8186c8947d69cbda7e46a27c900060a3e`.
- Public records: `artifacts/combined-acceptance.json`, `artifacts/operational-build.json`. Private combined evidence: `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/android-combined-acceptance-9vgugcpg`; disposable keys/tokens/passwords/private fixtures remain outside Git.
- Every fixture API server exited and its isolated DB/roles were cleaned up. The owned emulator was explicitly stopped by `adb -s emulator-5554 emu kill`, returning `OK`; its process completion was reported. Private evidence was preserved.

The runner invokes this exact targeted Gradle command from `src/Android` (with `ANDROID_HOME=$HOME/Library/Android/sdk`):

```sh
sh ./gradlew :app:testDebugUnitTest :app:assembleDebug \
  :app:assembleDebugAndroidTest :app:lintDebug :app:assembleRelease \
  :app:lintRelease :app:connectedDebugAndroidTest -PjavaToolchainVersion=21 \
  '-Pandroid.testInstrumentationRunnerArguments.class=gov.taskmgmt.app.NativeRenewalTest,gov.taskmgmt.app.NativeOperationalTest,gov.taskmgmt.app.OperationalVaultTest,gov.taskmgmt.app.PrivateArtifactTest,gov.taskmgmt.app.AppLockTest,gov.taskmgmt.app.SessionSecurityTest' \
  '-Dorg.gradle.jvmargs=-Xmx4096m -Dfile.encoding=UTF-8' \
  --max-workers=2 --console=plain
```

**Parent staging note:** root `.gitignore` ignores `artifacts/` and `*.pem`. Explicitly include only the non-secret Android JSON provenance records and `app/src/debug/res/raw/local_integration_ca.pem` (a generated disposable **public certificate only**) if committing this checkpoint; otherwise a clean debug build lacks the resource referenced by the debug trust XML. Do **not** force-add broad artifact/PEM trees. The private CA key, production keystores, tokens, recovery keys and private runtime fixtures must never be staged. No new secret-bearing screenshots were made. README describes this debug-only trust and the verified release exclusion.

Remaining acceptance gaps: physical phone/hardware-backed keys; actual browser/lost-profile/receipt interoperability; full management/principal-ticket visual journeys and broader CRUD negatives; dedicated Android TLS-negative journeys; approved off-device export/printing and primary-authority custody policy. All keys lost without a separately held key and valid pre-loss archive remains irrecoverable. These are explicit gaps, not build/test errors or a reason to delay the stable parent checkpoint.

## Implemented

- Actual authenticated metadata/task/dashboard calls; explicit `auth/me.permissions` rather than manager-role grants.
- Keystore-protected access **and refresh** tokens. Fresh device challenge proof for refresh, single-flight rotation, durable in-flight marker; uncertain outcomes clear session secrets and attempt logout without reusing the old token. Operational encrypted outbox is retained.
- Approved-device P-256 proof and fingerprint/operator provisioning. Organization-root SHA-256 must be independently confirmed before pinning. Rust verifies the signed device certificate; user/device/auth SPKI/MLS public key/admin/personal-device status and expiry are checked. Signed revocations are checked/applied; rollback/un-revocation is rejected.
- Identity plus five key-package private states are committed before publication. Package publication uncertainty is retained rather than generating replacements or blindly retrying a non-idempotent endpoint.
- One account/server/device-bound Keystore AES-256-GCM SQLite snapshot holds Rust identity/group state, encrypted inbox/outbox/cache, own-message copies and cursors. FULL synchronous SQLite transactions and private AtomicFile ciphertext files preserve state-before-transmit. No raw key SQL columns, logging, public files or backups.
- Shared Web namespace `taskId:channel`; exact message/file AAD arrays `[1,taskId,channel,messageId]` / `[2,taskId,channel,fileId]`. Application packets use Rust on a state copy and are accepted only after kind, sender, epoch, AAD and shared payload validation. A disguised commit never replaces the group state. Explicit local quarantine retains ciphertext and leaves the native blob unchanged; read-cache deletion preserves ratchets and pending outbox.
- Old-epoch packets are processed before successor commits. Welcome, sequential commit, cursor and own-message persistence are atomic. Offline plaintext drafts remain inside the encrypted snapshot. Uncertain old-epoch requests are reconciled or held; only definitive stale-epoch rejection permits re-encryption.
- Manager task creation prepares independent WORK/CHAT/FINANCE groups and encrypted draft, submits explicit self-update membership, then publishes fresh WORK details. Pending create/membership requests retain stable IDs and support explicit resume. Assignment uses actual users/devices/key-package claims, with fresh details after WORK membership changes. No RESTRICTED on personal phones.
- Actual CHAT/replies; FINANCE exact BigDecimal values (shared USD/EUR/SYP currencies), per-currency totals over loaded verified expenses only, independent financial permissions/rosters, no self-approval, atomic expense/state API requests with encrypted proofs and stable IDs. HTTP success is `savedServer`, not recipient delivery/read.
- Operational attachments use **Rust TMA2 JSON only**, no JCA/TMA1 fallback. `NativeJsonBinary` avoids giant UTF-16/base64 copies and bounds native pointer reads per operation. Private file import, magic/image bounds, internal PDF/image preview, same-task expense invoice links, encrypted metadata/key/filename, atomic private ciphertext before upload; decoded previews purge on app lock. Actual native maximum: 26,207,981-byte plaintext / 26,214,400-byte complete encrypted envelope (400 chunks), with one-byte-over rejection.
- Actual authorized reports/audit API calls. Native PDF and standard OOXML XLSX generation, Keystore-encrypted private artifacts, private preview and encrypted archive descriptors. No financial period totals invented from metadata. Audit verifies segment hashes only, not external anchoring. External printing/sharing/SAF/cloud export is disabled pending approved policy.
- Existing biometric/device-PIN app lock, immediate background/idle purge, FLAG_SECURE, disabled backup, HTTPS validation and release system-only trust remain. Debug explicitly warns about user-installed CAs and its disposable public fixture CA; the fixture CA private key stays outside the repository and release excludes the fixture CA.
- MFA begin/confirm, encrypted backup codes, password changes, key-bound one-use account recovery and principal ticket/manager staff/device/profile/permission/role forms use actual APIs. Live account/MFA evidence is distinct from form visual acceptance.
- Encrypted `message.receipt` controls validate immutable intended-recipient snapshots and authenticated sender/task/channel/target IDs. They queue only after cache/native state persistence and never receipt other receipts. Actual Node/WASM encrypted receipts marked Android file delivery; HTTP/SignalR alone never means delivered. Current Web code has no receipt handler.
- Explicit separately keyed, ciphertext-only client history archives and fresh same-user-device historical import are implemented; see [CONTENT_RECOVERY.md](CONTENT_RECOVERY.md). No old writer credentials/groups/outbox are installed in active state. Account/MFA recovery alone does not recover crypto content. Non-null primary authority-secret import fails closed pending approved custody policy.

## Current binary provenance

Current renewal-capable NDK29/Rust candidate, exclusively copied by this Android agent after the explicit handover:

- arm64-v8a SHA-256 `b80b5274650e4e69097203d12523334917a77cfbde5548328ae4751eea84465e`
- x86_64 SHA-256 `bc6807000986e2998e71bac8cdcaf2db6de9b209bbc399492e7dd8b2ae665dcf`
- Receipt: `tests/Crypto/android-renewal-build-receipt.json`. All recorded source/lock hashes and candidate/WASM hashes were verified before copy, no Gradle task was running, and both final JNI hashes were verified.
- Android copy/runtime record: `artifacts/renewal-jni-copy.json`. Previous8f5/47b libraries are preserved outside the repository at `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/android-before-renewal-x0xmr8qt` (owner-only directory).

No Rust/server/Web source was edited or compiled by this agent. Ordinary credential replacement remains blocked: an explicit owner/manager renewal requires actual crypto membership and `crypto.manage`, validates current root/device/user/signing/auth key/role, stages `group.renew_credential`, commits the returned identity and group together before membership POST, and merges only after the durable API acknowledgement. Other channels need their own renewal. Employee direct membership renewal is blocked; authorized manager remove/re-add/fresh-Welcome coordination is required. Earlier TMA1 and pre-renewal8f5/47b evidence is historical.

## Actual verification

- Debug/unsigned-release APKs, Android test APK and full debug/release lint passed after current JNI handover (warnings remain).
- **Current checkpoint:18 Android JVM tests and12 selected arm64 component tests passed.** Tests cover recovery AAD, contracts/shared019 schemas, bounded binary codec, receipt binding, exact finance/no self-approval, permissions/refresh, owner/lead/revision, renewal, XLSX and audit; current debug/release APKs/test APK and lint passed (warnings remain).
- **Seven actual arm64 emulator component tests passed** with renewal JNI: atomic encrypted vault/account binding, uncertain refresh persistence, durable native MLS/commit-packet rejection, signed-root certificate/revocation removal, encrypted report/PDF preview purge, image magic/private preview cleanup, and genuine expired-leaf renewal. The latter uses a real four-second certificate expiry (no clock override), verifies blocked encryption before merge, atomic identity/group persistence and peer decryption afterward; device/user/MLS-key switches and revocation are rejected.
- Native policy distinction discovered by the first renewal-test failure: a **pure authority-signed admin downgrade is permitted by Rust**. The corrected test records that policy result and verifies the Android authenticated-role binding rejects it for an unchanged manager actor. No blanket native “all signed role changes rejected” claim is made.
- Current `NativeTma2InteropTest` returned `OK (1 test)` and six actual WASM↔Rust/JNI pairs passed at 0,1,65536,65537,131073,26207981 bytes, including mutation/wrong-AAD/wrong-key/truncation/reordering rejection and one-byte-over limits. This is current full-boundary JNI evidence, not the earlier reference-only run.
- **Latest renewal JNI/WASM evidence:** `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/android-renewal-native-tma2-v0qhavpu` (`android-tma2-instrumentation.log`, `android-renewal-instrumentation.log`, `verification.json`, `artifact-provenance.json`). Both selected classes separately returned `OK (1 test)`. Current installed arm64 hash is b80b…; current Web WASM hash is `ae8e8f388c5d4b2438642c3b5f11d6b9ee92ba56206ad8b5b3a530e92d8da031`. Disposable test keys/fixtures are private (0700 directory/0600 files), never published or transferred through Android public storage.
- Historical pre-renewal proof: `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/android-r29-native-tma2-gyo9c286`.
- Full current native boundary evidence: `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/android-full-native-tma2-c8qwbbro`, repeated after manager/employee/recovery/build tests in `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/android-combined-acceptance-_zjm1ac9/full-native-tma2`. The latter parent runner initially failed fixture transfer because Gradle uninstalled the debug app; explicit APK installation repaired that test setup, then native runtime and WASM verification passed. Do not call the interrupted runner an automatically completed combined run.
- Actual trusted Production TLS/API/DB manager journey passed all three Android phases with30 host checks (including BOLA, TMA2,019 review/obstacle, finance isolation/approval, encrypted receipts, restart, signed revocation/rekey and MFA/backup replay). Separate employee APK/Keystore UID passed11 checks with actual Welcome/read/own acknowledgement/chat and same-device remove/re-add/new Welcome. Separate account-recovery APK/Keystore UID passed5 checks with principal-issued key binding, certified old-session revocation and **401** one-use replay. Private logs: `android-combined-acceptance-_zjm1ac9` under the approved external temp directory. Earlier five-check recovery evidence before the stricter status assertion is superseded.

## Remaining / explicit gaps

- Trusted live Android→Production TLS/Kestrel/PostgreSQL repository/native journeys now pass with isolated disposable provisioning and unchanged guards/rate limits. They are not full visual UI or physical-phone acceptance; parent/backend counts remain separate.
- Authenticated WORK controls require owner/responsible-lead authorization, a committed successor revision, and matching protected019 actor/message/epoch/revision/ciphertext/packet/phase pointers. Obstacle and expense controls also check their immutable entity/event pointers. Missing legacy proof pointers are rejected, never treated as domain completion.
- API019 and shared Web `obstacle.details` / `obstacle.resolution` schemas are now confirmed and wired. Creation/resolution use one atomic domain API request with current epoch/encrypted proof/message ID; no ordinary packet POST is duplicated. Protected obstacle/history/event actor, ciphertext, epoch, message and packet pointers are checked before accepting controls. General WORK file payloads remain undefined by the shared schema and are blocked; CHAT attachments and FINANCE invoices use the shared shapes.
- Android↔Node receipts have actual evidence; browser receipt schema/handler interoperability remains unresolved. Read-only packet-write policies may block receipt transport: retain pending/blocked state, never invent delivered.
- Account/MFA and employee rejoin have actual live journey evidence. Principal recovery-ticket/manager CRUD/roles forms still need visual acceptance and broader negative-case coverage; dedicated Android TLS-negative journeys remain pending. Content-recovery has a separately selected live test; use its latest passing artifact record, not source existence, as evidence.
- No x86 runtime, physical phone, actual browser UI/lost-Web-profile recovery, malicious-media OS sandbox, external export/printing, primary authority restore, or production acceptance claim. PDF uses private Android PdfRenderer, not an external viewer. All keys lost without a valid separately keyed pre-loss archive is irrecoverable.

## Reproduce targeted build

Current artifacts (both packaged JNI ABIs were independently hash-verified):
- Debug: `app/build/outputs/apk/debug/app-debug.apk`; unsigned release: `app/build/outputs/apk/release/app-release-unsigned.apk`. Current hashes/counts, live evidence and owned-emulator stop status are in `artifacts/operational-build.json`. Old hashes in README/historical records are superseded.
- `artifacts/renewal-component-tests.xml` is the historical seven-component report, not the current12-test selection. Final combined reproduction (running owned emulator + isolated test PostgreSQL required): `python3 src/Android/tools/combined-acceptance.py` from repository root. It includes manager, employee, account recovery, content recovery, build/unit/lint/components and full native boundary, then stops the owned emulator after success.

```sh
ANDROID_HOME="$HOME/Library/Android/sdk" sh ./gradlew \
  :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest \
  :app:lintDebug :app:assembleRelease :app:lintRelease \
  -PjavaToolchainVersion=21 --max-workers=2 \
  '-Dorg.gradle.jvmargs=-Xmx4096m -Dfile.encoding=UTF-8' --console=plain
```

New component-only device selection (do not indiscriminately run fixture-dependent historical InteropTest):

```sh
sh ./gradlew :app:connectedDebugAndroidTest -PjavaToolchainVersion=21 \
  '-Pandroid.testInstrumentationRunnerArguments.class=gov.taskmgmt.app.NativeRenewalTest,gov.taskmgmt.app.OperationalVaultTest,gov.taskmgmt.app.NativeOperationalTest,gov.taskmgmt.app.PrivateArtifactTest'
```

`tools/tma2-fixtures.mjs generate-native WORK` creates private native-safe fixtures; install the actual APKs, transfer fixtures directly into `run-as` private files, require `OK (1 test)` for `NativeTma2InteropTest`, collect private outputs, then `verify WORK`. Never publish fixture keys.
