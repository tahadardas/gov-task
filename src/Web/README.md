# Authenticated Web client

Run `npm ci`, `npm test`, `npm run crypto:assets`, then `npm run build`.
Serve `dist/` and `/api/v1/*` on the same configured HTTPS origin. The development
proxy is not an authentication-security bypass. Noto Sans Arabic is bundled
unchanged from `design/fonts/`; `/fonts/OFL.txt` carries its SIL OFL license.
CSS system dark mode uses the shared government palette; no CDN or inline styles.
The WORK control-frame client targets atomic **019** domain APIs and **020** staff
roles/owner transfer. Its transition
and obstacle requests must not also post an ordinary packet. See
`IMPLEMENTATION-STATE.md` for verified fresh-profile core results, the preserved
original browser-context loss, and remaining live checks. The approved separate
fixture does not recover the original keys; do not claim unrun paths or relax guards.

## Device identity, worker and trust

### Explicit client content backup (not server/account recovery)

The Devices page can explicitly export a versioned client archive using official
Rust `local.seal` (AES-256-GCM) inside the authenticated worker. Creation/import
require normal password + fresh TOTP + approved P-256 device reauthentication.
The archive binds the same user, HTTPS organisation origin, independently pinned
authority fingerprint, source device and archive ID in canonical AAD.

The worker alone bundles the raw state key with encrypted identity/group/cache/
outbox state and TMA2 ciphertext files, then encrypts it under a random32-byte
external recovery key. Only ciphertext and the **one-time external recovery key**
reach the UI. Keep that key in separate owner-held storage, never localStorage,
the server, or the archive directory. Saving is explicit: private picker or a
random-name **ciphertext-only** download; no plaintext/public attachment fallback.
The archive is limited to16MiB (8MiB inner bundle), at most3 imported histories.

Import needs a **different approved device of the same logged-in user** and the
same independent authority pin. It reencrypts a historical cache/key-pointer store
under the new local state key and scope AAD, atomically. Old identity, credentials,
group blobs and outbox are sealed historical source material, not live writer
state or network authorization. Future use needs a fresh identity, certificate
and Welcome. A current principal may explicitly recover the institution authority
only after Rust derives a public key matching the unchanged pin; no root replacement.
Backup codes are excluded so consumed MFA material cannot be resurrected.
Keep each original encrypted archive and its separately held key: this first
format exports the current live device state, not recursively imported archives.

This cannot recover the original lost fixture: it had no earlier usable archive
and separately held recovery key. Browser JS/WASM cannot reliably zeroize strings
or enforce filesystem ACLs, and remains unsupported for RESTRICTED.

Login uses a persisted **nonexportable** P-256 key and a fresh challenge signature
(WebCrypto P1363 converted to DER). Password, TOTP, backup login code and recovery
ticket fields are never written to localStorage. Access/refresh cookies are
HttpOnly/Secure/Strict and stay unreadable to JavaScript.

Before opening an account/device vault, the worker verifies actual `/auth/me`
and the matching local nonexportable P-256 identity. The worker's state key is
wrapped with nonexportable AES-256-GCM in IndexedDB, bound by account/device AAD.
Diagnostics have a **separate ephemeral mode**: they cannot initialize operational
state or open a persisted user vault without authentication.

The primary principal creates the Ed25519 authority inside the worker. Its private
key stays inside the encrypted state document; only its public key, signed
certificates and signed revocations leave. Another device cannot overwrite the
root and cannot manufacture a replacement recovery root. Every client explicitly
pins an independently verified SHA-256 authority fingerprint. Device approval
requires an independently entered official Rust SAS binding **both** MLS and
P-256 keys, not blindly trusting an enrollment request from the server.

The signed certificate is verified against the user/device, actual login SPKI,
MLS key and pinned root. Identity updates and five one-time key packages are
persisted before publication. Signed cumulative revocation lists are verified
before channel synchronization/rekey. Metadata permissions never imply crypto
membership; `RESTRICTED` is rejected in ordinary browsers.

**Raw state keys/plaintext exist in worker JS/WASM memory during operations.**
JS strings cannot be reliably erased. This design does not defeat same-origin
XSS, malicious extensions or a compromised browser. Generic diagnostic decrypt
cannot open the authority/identity/group/state-key AAD namespaces. No portable
private-key backup, full state rollback protection or managed-device guarantee
is claimed.

## Durable encrypted workflow

The worker serializes with account and per-group Web Locks and persists a sealed
document using revision compare-and-swap. Identity, MLS groups, cipher inbox,
outbox, cursor and encrypted plaintext cache move atomically. TMA2 binary outbox
and its sealed metadata/state commit together in the same IndexedDB transaction.

Task creation chooses a UUID before encryption, creates WORK/CHAT/FINANCE groups,
encrypts title/description with actual OpenMLS, commits local state, then POSTs
only opaque ciphertext and public metadata. After durable acceptance it publishes
explicit genesis self-update commits and a fresh WORK details packet. Assignment
uses real enabled employees, independent finance access, durable claim tickets
and certified-device add/remove commits. Merge occurs only after a durable HTTP
receipt or exact journal reconciliation. New members process their actual Welcome;
details are resent at the new epoch. There is no implicit manager decryption.
Owner-manager credential renewal stages updated identity/group atomically using
the official `group.renew_credential`; it is a pure self-update with no Welcome,
recipient changes or implicit writer grant. It is published only by an authorized
current owner crypto member and merged only after durable acceptance. Other
devices update their identity/key packages and require the owner's explicit
remove/re-add/Welcome workflow, not a fake self-renew success.

Application AAD is UTF-8 JSON `[1,taskId,channel,messageId]`. Packet IDs and message
IDs are distinct. Commits are synchronized from the separately authorized commit
journal. Application transport accepts **only** Rust `application`/`own_message`
results; a smuggled commit's returned state is never persisted. Own messages
require the same local device and exact encrypted local cache, not invented
plaintext. A failed packet blocks the cursor with its cipher record. Explicit
local quarantine (bounded to 100) preserves the record and advances only the
packet cursor, never MLS state/epoch or the server's frozen flag.

Uncertain writes retain the original cipher and idempotency ID; no blind
re-encryption or edited plaintext under the same ID. Reconnect/manual retries
reconcile packets/commits/entities before replaying the exact request. Sync is
bounded to 100 pages. Titles decrypt lazily for the first five list rows and on
demand. SignalR uses cookies/CSRF and generic notifications only; content always
comes from persisted authenticated packets. No bearer query tokens are used.

Search/filter/sort is limited to the loaded page and available decrypted titles;
query text is not uploaded and server cursors are unchanged. Calendar and reminder
navigation use actual task metadata and persistent reminder APIs. Voice upload
uses authenticated TMA2/MLS. Recording requests no microphone access unless
Permissions Policy explicitly allows it; current server policy blocks recording.
Approved capture is bounded to60s, with real WAV encoding in the worker. No live
recording claim or CSP downgrade is made.

Key-package publication with a lost response currently requires backend same-ID
receipt/replay support; the client retains the original identity/packages and
does not regenerate them to hide uncertainty.

## Attachments and finance

Heavy attachment encoding occurs in the worker from transferred ArrayBuffers.
Only official TMA2, never legacy TMA1, is accepted; the encrypted envelope limit
is 25 MiB including overhead. File AAD is `[2,taskId,channel,fileId]`. File key,
name, MIME and size travel **inside** MLS. Executable/ELF/Mach-O/ZIP signatures
are rejected before encryption and after decryption; permitted signatures are
PNG/JPEG/PDF/WAV/OGG/MP3. No unsafe HTML/PDF preview or public plaintext download
URL is produced. User-requested decrypted downloads are ephemeral local blobs.

FINANCE records carry amount/currency/beneficiary in MLS. Expense UUID is message
ID; decisions bind expense ID/revision/state and their own message ID. Server
entity/event/packet changes must be atomic at the current epoch. Read-only
approvers use the decision endpoint, not arbitrary FINANCE packets. Invoice
messages are evidence linked to an existing expense, not another expense.
Totals use exact BigInt minor units, separate currencies and pending amounts.
Approval counts require a matching authenticated sender, immutable event,
ciphertext and revision and exclude self-approval. No financial totals are sent
to the server.

## Session, MFA, recovery and exports

Refresh is single-flight across tabs via a **device-named Web Lock**. Inside it,
the second tab rechecks `/auth/me` before making any POST. A fresh device proof
and CSRF protect every rotation. No grace period/reused refresh token is used.
Only non-secret session/uncertainty booleans are shared in localStorage. An
uncertain refresh is not retried; fresh login is required. Safe GETs can retry
after renewal; mutations reconcile their durable outbox first. Web Locks are a
required capability; absence fails closed.

Device/security UI supports MFA begin/confirm with fresh step-up, one-use backup
codes (encrypted worker storage or explicitly protected offline handling),
password changes, principal-issued physically verified recovery tickets and
key-bound staff claims. New-device recovery grants login only, not roles/MLS.
MFA confirmation requires fresh full login with the next unused code to regain
refresh. Losing all trusted primary devices requires a second trusted admin/
offline owner procedure; there is **no HTTP primary-account recovery bypass**.

Actual `/auth/me.permissions` gates metadata administration. Managers get no
implicit grants. Principal grant replacement is explicit. Audit reads use the
separate server audit account, verify local hashes and never invent an external
trust anchor or fallback to runtime DB access.

Report export requires explicit permission and a committed export-request audit
event before generating a real local PDF (licensed Arabic font) or OOXML XLSX.
XLSX uses inline strings, no formulas/macros. Files stay in memory until explicit
user consent and a private File System Access picker; no automatic public-folder
download. Browsers cannot verify OS ACL or agency approval of the chosen medium;
that limitation is stated. Unsupported private saving fails closed, while an
audited real browser print dialog is available. Audit records mean **requested**,
not proof that a file was saved/printed.

## Tests and actual browser evidence

Unit tests use actual Node WebCrypto and official Rust WASM, including two-peer
OpenMLS, wrong AAD, own-message behavior, smuggled commit rejection, TMA2, money
proofs and real parseable PDF/OOXML output. They do not replace fetch/crypto with
mocks. `tests/browser/` is an isolated strict-CSP/Trusted-Types ephemeral fixture,
separate from the app. Generated glue/WASM assets are ignored and copied by the
asset helper after the official wasm-bindgen build.

`scripts/e2ee-browser-api.mjs` creates only a new randomly named PostgreSQL DB
with isolated runtime/identity/scheduler/audit accounts and real Production
Kestrel TLS. `scripts/browser-driver.mjs` drives actual React forms in a separate
Chrome context; it does not fake HTTP or crypto. Synthetic test credentials are
mode-0600 files in ignored `runtime/`, never printed. The authenticated browser
journey has exercised login, primary authority, explicit pinning, real identity
enrollment/key packages, encrypted task creation, self-enrollment and chat. Other
paths are not claimed browser-verified until their own evidence is recorded.
