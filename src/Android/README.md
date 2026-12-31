# Android client

> **Current implementation:** real Kotlin/Compose authenticated task/chat/finance/native-E2EE workflows, private attachments/reports, MFA/account recovery/management forms, encrypted recipient receipts and separate client content-recovery archives. See [OPERATIONAL_CHECKPOINT.md](OPERATIONAL_CHECKPOINT.md), [CONTENT_RECOVERY.md](CONTENT_RECOVERY.md) and `artifacts/operational-build.json` for current evidence and limits. No production/physical-phone/browser acceptance claim.

**FROZEN stable checkpoint:**18 JVM tests,12 selected arm64 component tests, manager/employee/account-recovery/content-recovery live journeys (**30/11/5/33** host checks), and six actual WASM↔Rust/JNI attachment pairs including the full 25 MiB encrypted envelope and one-byte-over rejection. Content recovery passed new approved same-user device import, historical chat/FINANCE/TMA2 hashes, archive negatives and no old-writer cloning. Final combined build/lint/packaged-JNI/release-trust verification passed; owned emulator and fixture API servers stopped. The parent will commit/push a non-main branch; no child commit/push. Android/Node support encrypted `message.receipt`; the current Web peer does not, so browser delivery compatibility remains unresolved.

The fixture uses isolated Production Kestrel/PostgreSQL and unchanged auth/rate/TLS guards. A disposable public integration CA is **debug-only**; its private key stays outside the repository. Release trusts system CAs only. `ANDROID_EMPLOYEE_ONLY=1` and `ANDROID_RECOVERY_ONLY=1` use distinct APK/Keystore UIDs, not cloned manager identities. Run `python3 src/Android/tools/combined-acceptance.py` from the repository root with a running owned emulator/test database for the final combined build/live/native validation. Test keys/fixtures/logs remain private; the runner stops the owned emulator after success.

The debug overlay references `app/src/debug/res/raw/local_integration_ca.pem`, a disposable **public certificate**, not its private key. Root Git ignores `*.pem`/`artifacts/`: the parent must explicitly include that public debug resource and selected non-secret provenance JSON records, never force-add broad trees. The live fixture regenerates the certificate before its TLS run. Both packaged final release JNI ABIs and **release exclusion of the fixture CA/user trust** were verified; debug is not for production data. Current APK hashes and private evidence paths are in `artifacts/operational-build.json`.

Content recovery is not MFA recovery: a separately held random owner recovery key plus a pre-loss encrypted archive can restore known historical caches/private files on a fresh approved same-user device. It cannot resurrect a revoked MLS writer, recover all lost keys, restore an original Web profile, or authorize primary-root custody. No external plaintext export/printing is enabled.

The Kotlin/Compose client has separate UI, lifecycle ViewModel, navigation, repository, and HTTPS API packages. Configure the trusted HTTPS server origin (or `/api/v1` address) on the sign-in screen. No demo tasks, development token endpoint, certificate bypass, or plaintext content submission is used.

## Historical early implementation notes (superseded; not current API/security claims)

Everything below records the early font/dashboard/old-library checkpoint. Its old APK hashes, no-refresh/no-MLS statements, TMA1 evidence and pending live-API statements do **not** describe the current implementation. Use the linked operational record above instead.

### Bundled Arabic typography and early APKs

Unmodified variable Noto Sans Arabic is bundled at `app/src/main/res/font/noto_sans_arabic.ttf` (SHA-256 `63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e`). Its complete SIL Open Font License 1.1 is packaged at `app/src/main/assets/fonts/OFL.txt`. Font and license were copied byte-for-byte from the supplied design assets and verified inside both built APKs. `ui/AppTypography.kt` applies the family to every Material typography role; the Android window theme also uses the bundled font. Common navigation/login/lock labels live in `res/values/strings.xml`. No government emblem or external-brand icon was introduced.

Final font-bearing artifacts, built with Java 21 / JVM 17 target:
- Debug: `app/build/outputs/apk/debug/app-debug.apk`, SHA-256 `a2d402624f18362cd69859b6d30782fdb1df830346f931b4b0ea1ae8a5ffc32d`.
- Unsigned release: `app/build/outputs/apk/release/app-release-unsigned.apk`, SHA-256 `2f030aa028c71835f885375e4637198c5d22d9bcea03ec2a479759a2457118ab`.

Targeted `assembleDebug`, `assembleRelease`, `assembleDebugAndroidTest`, `lintDebug`, and `lintRelease` passed after the font changes. The full instrumentation suite was not rerun; the earlier security/native/interop evidence remains as documented below. Only the explicit screenshot helper was run, returning `OK (1 test)`.

Actual emulator-display captures:
- `artifacts/screenshots/android-login.png`
- `artifacts/screenshots/android-locked.png`
- `artifacts/screenshots/capture-instrumentation.log`

These show the real Compose Activity on Pixel_9_Pro_XL, not a mock renderer. `ScreenshotCaptureTest` verifies `FLAG_SECURE` remains set; screenshots were taken by the host emulator's display capture rather than an Android screenshot API. The login is empty, and the locked screen uses a disposable locally encrypted test token solely to display the lock gate. No real credentials/task data were used and no successful server login is implied. Test state was cleared afterward. The native libraries are unchanged; these final APKs still do **not** prove Android TMA2/current Rust hardening.

## API contract

- `GET /health/live`: `{status}` actual server health metadata (no fabricated runtime/database claims).
- `GET /api/v1/auth/challenge?deviceId=UUID`: `{id,challenge}`; challenge is 32 random bytes encoded as Base64.
- `POST /api/v1/auth/login`: `{userName,password,deviceId,totp,challengeId,deviceSignature,client:"android"}` → `{accessToken,expiresAt}` (ISO-8601 expiry). `deviceSignature` is Base64 ASN.1 DER SHA256withECDSA over the decoded challenge, signed by the installation's non-exportable Keystore P-256 key.
- `GET /api/v1/auth/me`: `{userId,deviceId,sessionId,role}`.
- `GET /api/v1/dashboard`: `{active,dueToday,overdue,awaitingReceipt,awaitingReview,urgentObstacles}`; required nonnegative integer totals over all tasks authorized by server RLS for the authenticated actor. Day boundaries are defined by the server in Damascus time.
- `POST /api/v1/auth/logout`: revokes the active bearer session.
- `GET /api/v1/tasks[?afterDueAt=…&afterId=…]`: `{items,nextCursor}`; cursor is `{dueAt,id}` or null. Each item contains `id`, `publicReference`, numeric `phase`/`priority`, ISO-8601 `dueAt`, and `revision`.
- `POST /api/v1/tasks/{id}/acknowledge`: `{expectedRevision}`. A conflict is shown to the user; refreshing is required before retrying.

Home statistics come exclusively from the authenticated `/api/v1/dashboard` response for every authenticated role, including manager/employee. They are never computed from loaded task pages. Refresh/login/unlock/acknowledgement refresh the dashboard; failed requests show unavailable/error status without replacing missing totals with zeros or page-derived counts. Counts are purged when the app locks. Task lists and calendar entries remain explicitly limited to loaded pages, with additional pages fetched on request; calendar dates use the device time zone. Task details show metadata only. Network failures never fall back to sample data. A 401 clears the session and returns to sign-in; a failed logout still clears local credentials and reports the server error (remote revocation is not guaranteed during an outage).

## Security and integration limits

Access token, server binding, and expiry are encrypted together with AES-GCM using a non-exportable Android Keystore key. Only ciphertext is persisted. The installation ID and configured server address are non-secret preferences. Credentials are not saved in instance state or logged. Backup/device transfer is excluded, screenshots are blocked with `FLAG_SECURE`, and both build types reject cleartext transport. Release trusts only system CAs. Production must use a publicly/system-trusted TLS certificate. There is no TLS opt-out.

Restored sessions start **locked** without decrypting the token or fetching task data. Returning from the background (including configuration changes), or five minutes without interaction, locks the session, cancels pending work, removes the in-memory token, and purges identity/task/detail/page caches. Opening the session requires Android BiometricPrompt (strong biometric or device credential), with device-PIN confirmation fallback on older Android versions. Cancellation/unavailable authentication leaves it locked. Set a secure device PIN/password if no biometric is enrolled. This local app lock is not an extra per-request Keystore authentication requirement; network work does not show authentication prompts. Token expiry still requires full server sign-in.

For local LAN testing **debug only**, `app/src/debug/res/xml/network_security_config.xml` permits user-installed CAs while preserving HTTPS certificate/hostname validation. The debug login screen warns explicitly. Manually verify the operator's CA fingerprint through a trusted channel before consenting to install it in Android's certificate settings; never install an unknown CA. No automatic CA installation, custom trust-all manager, or TLS bypass exists. This overlay is not packaged in release.

The login screen exposes the random persisted device UUID and Base64 X509 SPKI public key for manual trusted operator provisioning. There is no automatic enrollment or approval endpoint. Approve this UUID/key pair through a trusted administrative channel before login. A reinstall or invalidated signing key requires fresh approval. Sessions are server-issued for 15 minutes; expiry returns the client to sign-in on its next authenticated action. No token refresh is implemented.

The existing Rust/OpenMLS native libraries and `core/crypto/CryptoCore.kt` JNA bridge are retained unchanged. **MLS API integration remains blocked:** the server must supply authenticated group/key-package enrollment, Welcome/commit exchange, durable group state and epoch/sequence synchronization, and encrypted task-content retrieval before task creation, content decryption, attachments, or chat can be enabled. Base64 or JSON encoding is not encryption; this client does not send a placeholder `encryptedPayload`.

**Native provenance warning:** packaged `libtm_crypto.so` files are pre-existing binaries, not rebuilt from the concurrently hardened Rust source. They support the older TMA1 format, not the new TMA2 hardening. No Android NDK was initially available and no native rebuild was performed. Passing native instrumentation establishes the retained ABI only, not current-source cryptographic assurance. Do not enable sensitive content operations or claim current Rust hardening in the APK until both ABIs are rebuilt, provenance recorded, and current-format interop tests pass.

Retained binary SHA-256:
- arm64-v8a: `a2b082ea259a49a8420ee4ab9e3257024a9d8b7a66b265cd3d81d9b4e193ed59`
- x86_64: `1f69afa75651a556442cfe678a1cf52e4c666b9d7d3104dd2df97b650c768fe4`

## Build

Requires JDK 17 toolchain, Android SDK platform 36, and access to the configured Gradle/Google/Maven repositories:

```sh
cd src/Android
ANDROID_HOME="$HOME/Library/Android/sdk" sh ./gradlew :app:assembleDebug :app:lintDebug
```

JDK 21 can also compile the same JVM 17 target using `-PjavaToolchainVersion=21`. When updating dependencies, regenerate dependency locks with Gradle `--write-locks`; do not hand-edit generated locks. Device tests require an emulator/device with a trusted HTTPS deployment implementing the contract above.

## Verification in this workspace

Verified with Java 21 and JVM 17 bytecode target:

```sh
ANDROID_HOME="$HOME/Library/Android/sdk" sh ./gradlew \
  :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest \
  :app:lintDebug :app:assembleRelease :app:lintRelease \
  -PjavaToolchainVersion=21 --max-workers=2 \
  '-Dorg.gradle.jvmargs=-Xmx4096m -Dfile.encoding=UTF-8' --console=plain
```

Four JVM contract tests passed, including required dashboard fields, 64-bit integer totals, and rejection of missing/negative counts. Final dashboard follow-up ran only the targeted `ApiContractTest`, `assembleDebug`, and `assembleRelease`, all successfully; no full instrumentation rerun. Full debug/release lint passed earlier after the font changes, with warnings. Release APK is unsigned, not a deployable signed production release. A first parallel debug/release attempt exceeded the original 2 GB Gradle heap; limiting workers and using 4 GB resolved it. `aapt2 dump xmltree` against built APKs confirmed debug permits `system` + `user` CAs and release contains only `system`; both have `cleartextTrafficPermitted=false`.

After capturing the screenshots, the owned emulator was explicitly stopped using `adb -s emulator-5554 emu kill` (returned `OK`). The APK paths/hashes above refer to the final dashboard-enabled build, not the earlier installed interop artifact.

Hardware-accelerated Pixel_9_Pro_XL emulator is available. Run standalone device tests without Windows-orchestrated fixtures:

```sh
ANDROID_HOME="$HOME/Library/Android/sdk" sh ./gradlew :app:connectedDebugAndroidTest \
  -PjavaToolchainVersion=21 --max-workers=2 \
  '-Dorg.gradle.jvmargs=-Xmx4096m -Dfile.encoding=UTF-8' \
  '-Pandroid.testInstrumentationRunnerArguments.class=gov.taskmgmt.app.SessionSecurityTest,gov.taskmgmt.app.AppLockTest,gov.taskmgmt.app.NativeCryptoSmokeTest'
```

Seven standalone tests passed on the emulator: Keystore persistence/tamper rejection, device signature/SPKI verification, cache purge/locked-operation rejection, idle timeout, actual Activity background/return and `FLAG_SECURE`, native attachment round-trip/tamper rejection, and native identity creation. Biometric success UI, local-CA HTTPS behavior, approved-device login, remote revocation, and real task acknowledgements still need end-to-end device validation. Native tests use the old packaged binaries as described above.

## Actual Node/WASM ↔ Android interop

Executed the unchanged five-step `InteropTest` with the driver documented in `tests/Crypto/WASM-ANDROID-INTEROP.md`. Each step ran in a separate Android instrumentation process and returned **`OK (1 test)`**; the driver's `w1`, `w2`, `w3`, `w4`, and `verify` all passed against real Android `out.json` files. This proves MLS sender/reply/AAD and TMA1 attachment interoperability, persisted state across process restart, and decryption refusal after removal. It is not browser-worker validation or Android TMA2/current-source hardening evidence.

Private evidence directory (local test artifacts, not for publication): `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/android-wasm-actual-ykqvx22i`. It contains `android-step1.log` through `android-step5.log`, driver logs, `verification.json`, and `artifact-provenance.json`. `wasm-state.json` contains disposable secrets and was **never transferred to Android or published**. The directory is owner-only (0700). Do not run the fixture-dependent `InteropTest` indiscriminately with the standalone suite.

Verified installed artifact provenance by reading the installed APK, not only the source directory:
- Pixel_9_Pro_XL emulator, `emulator-5554`, Android API 37, `arm64-v8a`.
- Installed APK SHA-256: `80fa84e8d108433945c6c3e8da4a43f859bbdc4b8106860c1e374c1fc340b55a`.
- Installed native SHA-256: `a2b082ea259a49a8420ee4ab9e3257024a9d8b7a66b265cd3d81d9b4e193ed59` (retained old binary).
- Generated Web WASM SHA-256: `4b63ed03e0032eac3b5cf50e3d6bcf27cac8cefbd58a36dd94c882fb77a50c0b`.
