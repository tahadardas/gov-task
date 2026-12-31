# FROZEN Web unit — uncommitted, ready for parent commit/push

## Authoritative final status (2026-12-31)

Source is frozen at the user's request. No more feature or acceptance expansion.
This is a stable **unit checkpoint**, not complete production/project approval.
The parent owns commit/push on the actual working branch; this unit made no commits,
no root/server/Android source edits, and no server guard relaxation. Server020 is
the validated contract; parent reports its immutable source commit as `10168d5`.
Observed branch at freeze: `implementation/security-hardening` (not `main`). Web
changes are uncommitted; no git add/commit/push was performed by this unit.

Final commands, run from `src/Web` once after source freeze:

| Command | Observed result |
| --- | --- |
| `npm test` | **107 tests /12 files PASS** |
| `npm run build` | **PASS**, production `src/Web/dist/` |
| `npm audit --audit-level=low` | **0 vulnerabilities** |
| `git diff --check -- src/Web` (repository root) | PASS at checkpoint |

Nonfatal build warnings remain: lazy PDF/fontkit chunk >500kB, upstream SignalR
PURE annotations, and statically/dynamically shared modules not split into chunks.

### Completed real UI/API/WASM acceptance

- Manager/employee HTTPS cookie/password/MFA/P256 device login; worker authority,
  independent fingerprint/SAS, signed enrollment and five key-package receipts.
- Typed task + three genesis commits, real assignment + three channel add commits,
  receiving Welcome/decrypted contents, own receipt, recurring reminder, two-browser
  MLS chat, TMA2 upload/decrypt/private-save gate, encrypted obstacle create/resolve.
- Finance **approved80/20/15USD =115USD**, separate **pending40EUR**, independently
  verified immutable approval proofs, TMA2 invoice linked without another expense.
- Explicit encrypted client archive download, separately owner-held recovery key,
  same-user NEW approved profile import with **old wrapping key absent**; recovered
  **21 historical messages +1 cached file** with known SHA256, matching unchanged
  principal authority, persisted reload, no cloned MLS identity/certificate/writer.
- Actual wrong-key UI import rejects after password/MFA/P256 step-up; unit tests
  additionally reject wrong user/authority/origin, tampering/truncation/limits and
  show signed-revoked old identity cannot publish/read the fresh group.
- Latest review resume: owner returned first review to active, employee submitted
  the second encrypted review. Final safe read from both browsers: **phase3/review,
  revision6**, HTTP200; each observed transition returned200; no visible pending
  packet retry controls and no loading mutation remained. This is **not closure**.

### Remaining / known issues — NOT accepted as complete

- `finish-resume` ended after a background **HTTP429** following the second review.
  Last mutation was reconciled without replay; task remains review/revision6.
  Full close and four-history/packet matching final assertion remain unrun. Generic
  notices/in-flight sync are coalesced, but bursty whole-flow limiting still occurs.
- PDF/XLSX bytes are real and unit-tested; report export/audit/print **live UI phase
  has not run**. No `live-reports.png` or saved live PDF/XLSX is claimed.
- Private plaintext chooser/save/ACL acceptance remains unverified. Prior macOS
  accessibility check returned false; no chooser was mocked or bypassed. No public
  plaintext download fallback and no saved/printed-file claim.
- Comprehensive BOLA/no-finance/old-epoch/idempotency/CSRF/revocation live phase,
  MFA rotation/one-use backup-login/staff recovery-ticket phase, live role/owner
  transfer and cross-tab refresh acceptance remain unrun. Implemented scripts are
  not evidence until executed. Microphone policy denies browser recording.
- Original lost incognito keys/content remain irrecoverable without a pre-loss
  archive + separately held key. That original fixture was never reset/replaced.
- The cancelled extra80USD draft from a driver loading race remains visibly in
  financial history. No record was deleted to hide a failure. An uncached chat-file
  pointer is marked unavailable; only the actually archived invoice bytes recovered.

### Evidence and private reproducibility

- `src/Web/tests/browser/evidence/live-finance.png` — actual totals/invoice/cancelled
  extra draft, no authentication or recovery secrets.
- `src/Web/tests/browser/evidence/live-client-recovery.png` — actual historical
  cache on new device; empty secret fields and no recovery key in the screenshot.
- `crypto-diagnostic-light.png`, `crypto-diagnostic-dark.png` and
  `crypto-smoke-current.json` in that directory are **ephemeral CSP/WASM diagnostics**,
  not authenticated management acceptance.
- Fresh private fixture: `/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode/gov-web-live-020-a12b`.
  Preserve `results.json`, completion JSON, `finish-progress.json`, DB/config/keyring,
  public CA/private TLS files and mode700 `profiles/{root,peer,recovery}`. Credentials,
  private keys and trust stay outside tracked source; do not print these files.
- Its `client-cipher-archives/` contains only explicit random-name encrypted backup.
  The owner-held key is in a **different private directory outside this fixture**;
  never copy it into the archive/repository or publish it in output.
- Original `src/Web/runtime/browser-api/` is ignored and preserved unchanged.
- Reproduction drivers: `scripts/live-journey.mjs`, `scripts/live-client-backup.mjs`,
  `scripts/live-ui.mjs`; use the existing fixture, not bootstrap/reset. All acceptance
  uses real React controls/API/official Rust; no fake fetch/crypto/service handlers.
- All own long-lived test processes are now **stopped**: verified root/peer/recovery
  Chrome instances closed through CDP `Browser.close`; own API helper received
  SIGTERM and exited cleanly. All four background completion notifications arrived.
  `lsof` found no listener on59446/9224/9225/9226. No database/profile/key/trust deletion
  or broad process kill was used; no unnecessary acceptance script remains running.
- Final candidate-path check found no private fixture/key/certificate/profile files
  in tracked or unignored Web candidates. Final whitespace check passed. Recovery
  key values were never printed or included in the evidence screenshots.

## Current code

- Real same-origin cookie login with nonexportable P-256 device proof, CSRF on
  mutations, permission-driven metadata UI, device-named cross-tab Web Lock
  refresh, no readable access/refresh tokens or old-refresh replay.
- Authenticated worker initialization validates `/auth/me`, account/device IDs,
  real nonexportable local CryptoKeys and private/public key-pair proof **before**
  opening persisted keys. Smoke uses a separate ephemeral mode.
- Worker-only authority generation/signing and encrypted IndexedDB state;
  independent authority fingerprint and two-key SAS approval; signed revocations;
  identity/key-package publication; strict current-owner-member renewal using
  official `group.renew_credential` and unchanged devices/writer roster.
- UUID-before-encryption task creation, explicit three-channel genesis/self
  enrollment, encrypted details/chat/replies, lazy authorized title decryption,
  durable cipher inbox/outbox/cache, serialized locks, CAS state, bounded sync.
- Application packet processing validates a returned **copy**, accepts only
  `application`/`own_message`, checks sender/epoch/context and exact own cache.
  Smuggled commits never persist their returned state. Explicit local quarantine
  preserves the cipher and advances only the cursor after consent, not MLS epoch
  or server frozen state. Generic decrypt cannot open internal state namespaces.
- WORK transition/obstacle commands now go **directly to the atomic domain API**
  with epoch/message idempotency and the same MLS cipher; no duplicate ordinary
  packet POST. Control acceptance requires canonical packet + matching protected
  domain history/entity proof, actor, cipher, epoch, packet ID and revision.
- FINANCE creation/decisions use atomic domain endpoints. BigInt sums require
  authenticated creator and independent immutable approval proof; currencies and
  pending amounts stay separate. Invoice evidence is not another expense.
- TMA2 only, 25 MiB envelope bound, worker-side encoding/transfers, file magic
  checks before/after, UUID AAD, binary outbox/state committed in one IndexedDB
  transaction. No blob script, unsafe PDF/HTML preview or public download URL.
- Automatic attachment `link.download` was removed. Verified plaintext remains
  only in memory pending explicit private File System Access picker consent;
  unsupported saving has no public-folder fallback. Names are MIME-forced and
  neutralize executable/bidi/Windows tricks. Browser ACL limits are stated.
- Real metadata editing, assignment/rekey reconciliation, recurrence/recipient
  reminders, SignalR persisted-cursor updates, permission grants, audit hashes.
- User security/MFA rotation, encrypted backup-code cache, approved-device backup
  login, principal physical-key recovery tickets and staff key-bound claims.
  No primary-account HTTP bypass or automatic private-root recovery.
- Permission/audit-gated real PDF/OOXML file generation, explicit private saving,
  real browser print dialog; audit means request, not proof of saving/printing.

## Verified

- `npm test`: **107 tests / 12 files passed** at the current checkpoint. Actual Node WebCrypto and official
  Rust WASM: two-peer MLS, wrong AAD, own-message cache semantics, smuggled commit
  rejection, TMA2, pure credential renewal, domain proof tampering, exact money,
  real parseable licensed-font PDF and OOXML. No fake fetch/crypto handlers.
- `npm run build`: passed. Known nonfatal bundle warnings: lazy PDF/fontkit export
  chunk exceeds 500 kB; SignalR upstream pure-comment annotations.
- `npm audit --audit-level=low`: **zero vulnerabilities**.
- `git diff --check -- src/Web`: passed at the current checkpoint.
- Current actual HTTPS Chrome ephemeral fixture passes full CSP/Trusted Types,
  authenticated-key initialization rejection, official WASM operations, separate
  ephemeral-key isolation and RESTRICTED rejection. It has zero inline styles.
  Updated light/dark evidence and `crypto-smoke-current.json` record only this
  diagnostic, not authenticated CRUD coverage.
- Earlier actual isolated Chrome/Kestrel/PostgreSQL journey passed real login,
  primary authority, explicit fingerprint pinning, certificate/key packages,
  encrypted task creation/self-enrollment and chat. No credentials/private keys
  were printed. Those observations predate the final init/SAS/019 hardening;
  do not misrepresent them as coverage of every current path.

## Preserved original failure / fresh acceptance resume

The isolated fixture is `runtime/browser-api/` (ignored, mode-0600 synthetic
credentials/config; never acceptance DB). The parent explicitly validated020;
the preserved DB was upgraded with `WEB_CONFIRMED_SCHEMA=20 WEB_020_VALIDATED=true`
and its real TLS `/health/ready` returned **200**. No startup guard was relaxed.

The preserved historical failure is **loss of the original Chrome browser context**.
`context-status` returned
`{"savedContextPreserved":false,"savedTargetPreserved":false}`. The driver refuses
to create a replacement context or overwrite original trust/key files. Its
P-256 private key and encrypted authority lived in that now-gone isolated context;
the server has only public keys/hashes. Password/seed/DB records cannot legitimately
recover them, and the pinned organisation root must not be overwritten.

The original test DB/config/fingerprint files remain preserved. The user approved
a **fresh separate synthetic DB and dedicated persistent browser profiles**. That
new fixture is `gov-web-live-020-a12b` in the approved private OpenCode temp directory,
on `https://127.0.0.1:59446` with root/peer CDP ports9224/9225. Its public synthetic
CA was installed through normal macOS user trust, without TLS bypass flags.
New-profile acceptance is **not recovery of the lost original keys/content**.

Use `node scripts/e2ee-browser-api.mjs resume` with a long-lived background timeout
after that version decision. Protected `api-output.log` is retained on failure;
do not print it wholesale. Browser driver commands operate a separate Chrome
context and real React forms, not fake services. Preserve its account/device keys
and expected fingerprint when restarting.

The page had been parked with `park` to stop workers/connections without disposing
its context. On resume, context and target were already gone; no cause is inferred
and no private-key extraction was attempted. If a context survives but its tab
disappears, the driver can recreate a tab in that **same context**, not a new one.

Observed fresh real UI/API/WASM passes: manager/employee cookie+P256+MFA login,
worker authority publication, independent root fingerprint pin, two-key SAS and
five key-package receipts; typed task creation and three genesis commits; durable
recurrence reminder; employee assignment with explicit FINANCE write grant and
three add commits; receiving Welcome/decryption and own receipt; two-browser MLS
chat; TMA2 upload and authorized decrypt/private-save gate; atomic encrypted
obstacle creation/resolution with matching domain proofs.

The FINANCE run was resumed without resetting keys/trust. All four intended
expenses are submitted. Actual owner UI inspection shows approved80/20/15USD
with valid independent proofs and totals **115.00USD approved /40.00EUR pending**.
The driver's immediate totals assertion raced the list reload; it now waits for
the verified totals. The completed `finance-approve` run passed mandatory totals,
TMA2 invoice linking without a new expense, and captured `live-finance.png`.
The screenshot visibly preserves the cancelled extra draft and correct totals.
`live-journey.mjs finance-resume` reconciles original durable outbox ciphertext
before skipping existing expenses. `finance-approve` skips completed submissions
and approvals, leaving the peer off the task to reduce generic update fan-out.
Remaining live checks include
final close, MFA/staff recovery, negative permissions/revocation, export/print,
native private saving and cross-tab refresh. Native chooser/ACL trust requires
real consent; do not replace it with auto-download or claim an enforceable ACL.

The first finance resume exposed a driver-only readiness race: it checked for
existing rows while the expense list was still loading and created an extra80USD
draft. That extra record was cancelled through the real UI with an encrypted
decision, **not deleted or hidden**; the original three submitted records remain.
The driver now waits for the fully loaded list and excludes cancelled records
from active-count assertions. The cancelled record remains visible in history.
The next resume created the40EUR draft, but clicked its disabled submission
button before the create mutation finished; no state request was sent. Scoped
clicks now wait for enabled controls, and form submission waits for enabled
fieldsets. The existing40EUR record is reused rather than recreated.

Observed test corrections preserve fixture state: datetime-local now uses browser
local time; an expired-cookie mutation was reconciled and explicitly retried with
the unchanged form after refresh; HTTP429 was not bypassed. Generic SignalR notices
are coalesced, and transient channel refreshes retain the last verified view and
composer instead of losing its retry ID. Authorization/verification failures clear
the decrypted view. Snapshot policy tests cover transient errors and fail-closed
authorization/crypto errors; the final frozen run passes107 tests.

Key-package publication still needs a same-ID/same-package replay receipt on the
backend after a lost response; the current client retains original packages and
refuses regeneration to hide uncertainty. Claim tickets are already durable.

No root/backend/Android source or root documentation edits and no commits were
made by this Web worker. All implementation changes are under `src/Web/**`.

## Additional independent UI work

### Explicit future client content recovery milestone

- `crypto/clientBackup.ts` is a worker-only official Rust local.seal archive codec;
  no new crypto or server-held private keys. The raw bundle includes the old state
  key and encrypted identity/groups/cache/outbox plus TMA2 cipher files, never
  returned unsealed to Main. A random external32-byte recovery key is shown once
  and held separately by the owner, not localStorage/server/with the archive.
- Creation/import use current same-actor cookie validation, verified local P256
  keys and explicit password/fresh-TOTP/device challenge reauthentication via the
  existing normal login endpoint. Independently pinned unchanged authority must
  match the live organisation. Version/user/origin/authority/source device/archive
  identity are canonical AAD; malformed/oversized archives reject.
- New approved same-user device import restores a historical cache and key pointers
  encrypted under the new local state key/scope AAD. Old identity/group/outbox remain
  sealed historical source data and never populate live state. Future MLS use needs
  fresh identity/certificate/Welcome. Explicit current-principal authority restore
  uses Rust authority.public and must match the unchanged pin; no automatic root
  replacement. Used MFA backup codes are excluded.
- Real Rust/WASM tests recover known chat, finance payloads and TMA2 bytes/hash after
  the old wrapping key is unavailable; reject wrong key/user/authority/origin, same
  old device, modification/truncation/limits; and prove signed-revoked old identity
  cannot publish or read the fresh group. A mismatched derived authority secret
  cannot be installed. All107 tests and the build pass; audit reports zero issues.
- Actual UI phases are in `scripts/live-client-backup.mjs`. The first export exposed
  an auth-refresh unmount bug: the one-time key disappeared before storage. No
  archive/key file was saved and original state/trust remained intact. Explicit
  backup now preserves the mounted form after reauthentication. Actual UI export
  passed: explicit random-name ciphertext download completed, and the one-time key
  was written only to separate owner-held private storage and hidden. The archive
  contains neither that key nor known chat plaintext. Import subsequently passed,
  as recorded below; it does not recover the original lost fixture.
- The first new-device approval driver selected the staff recovery-ticket form;
  native required-field validation stopped it and no API approval was sent. The
  selector is corrected to the ordinary device-approval form and the same new P256
  identity/profile is reused, without reset or a primary-account recovery bypass.
- Corrected device approval passed using the real ordinary UI; the new same-user
  profile independently pinned the unchanged published root. Actual wrong-key
  import after password/MFA/P256 step-up produced a crypto rejection and zero
  historical rows (not an authentication/rate-limit failure).
- Correct-key UI import recovered21 known historical messages and1 cached file on
  the new approved same-user profile, with no old wrapping key present. An initial
  file control incorrectly offered a chat pointer without archived ciphertext;
  the UI now explicitly distinguishes pointers from available cipher files and
  never fetches using old membership. The invoice file was included and its real
  worker TMA2 decrypt/magic/SHA256 matched the known synthetic source bytes.
- `import-resume` reused the committed import (no duplicate archive or key reset),
  verified unchanged primary authority public key, no old MLS identity/certificate,
  fresh enrollment still required, and persisted historical content after reload
  under the NEW wrapped state key/AAD. `live-client-recovery.png` captures the real
  authenticated cache. The old source fixture/trust and the original lost fixture
  remain untouched; this does not recover the original lost context.
- Recovery is a completed **content-recovery milestone**, not whole-project
  acceptance. Native private plaintext saving/ACL, remaining workflow close,
  comprehensive permissions/role/revocation and MFA/recovery/report UI checks remain
  unverified. Keep original archives/owner-held keys: this format does not recurse
  already imported histories into a new live-device backup.
- Same separate synthetic DB/profiles were resumed after their normal one-hour
  process timeout, with no reset. A third approved test profile uses CDP9226 and
  contains no original wrapping key. The original failed fixture remains untouched.

- Current-page-only query/priority/overdue filtering and deterministic sorting;
  no decrypted query text sent to the server, original API cursors preserved.
  Arabic search normalization is unit-tested.
- Actual `/reminders` navigation with paginated allowed tasks and a reusable
  reminder editor; calendar remains backed by real task metadata.
- Voice upload is a real TMA2/MLS chat operation. Recording is gated by Permissions
  Policy; the current server denies it, so no permission request/bypass is made.
  Approved capture is bounded to60s and PCM→WAV encoding occurs in the worker.
- Staff profile editing, primary stepped-up role changes and owner-transfer forms
  match020. Transfer checks actual admin MLS leaves in initialized visible groups;
  metadata/certificate approval alone is insufficient. No fake admin success.
- New tests cover bounded search/sort and real WAV bytes. Live roles/transfers,
   microphone and native save chooser remain **unverified**;
   the fresh manager/employee core passes are listed above.
