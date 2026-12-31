# Crypto content recovery v1 — not MFA account recovery

This is an explicit owner-authorized **client history archive**, not a server backup, account recovery ticket, or permission to decrypt other users' content. It is implemented in `data/ContentRecovery.kt` and the authorized `OperationalCrypto` state engine. No server/Web changes are required or made.

## Owner procedure

1. While the original device still has an approved session, current native enrollment and independently pinned organization root, choose a random 32-byte recovery key. Secure it **separately**, in owner-protected offline custody. The UI never saves it, copies it to a clipboard, or sends it to an API. The owner must explicitly confirm separate custody before creating an archive.
2. Create the ciphertext archive in app-private, backup-excluded `no_backup/content-recovery/<archiveId>.tmcr`. Copy **only that ciphertext**, using an owner-authorized private transfer procedure. No automatic public sharing/SAF upload/export or plaintext bundle exists. An archive kept only on the lost device is not an off-device backup.
3. Obtain normal login/device approval for a **new device of the same user**. Account/MFA recovery may be needed first, but does not recover crypto content. Generate a fresh MLS identity, obtain a new certificate and independently pin the same root. Future channels require authorized fresh Welcome/membership; importing history does not enroll the old writer.
4. Select the owner-authorized ciphertext archive through the document picker (or use authorized operator private transfer). Staging reads only a bounded versioned ciphertext envelope into private storage; it does not decrypt, authenticate an owner or unlock the app. Enter the separately held key after unlocking and confirm owner authorization. Import verifies version, size, owner/user, organization/root, AEAD integrity and private TMA2 attachments before saving any history.

There is no production ShareIntent, automatic cloud upload, plaintext export or automatic key sharing. The picker permits **ciphertext import only**, never plaintext bundle import. Duplicate IDs with different ciphertext are not overwritten. The emulator driver demonstrates direct private ciphertext transfer between **distinct APK/Keystore UIDs**, not physical-phone/document-provider UI acceptance. Off-device ciphertext copying still requires an owner-authorized transfer policy/procedure; archive creation itself is app-private.

## Proposed shared contract (Web coordination required)

Canonical organization ID: lowercase hex SHA-256 of the pinned 32-byte public root. `userId` is the authenticated immutable user UUID, not username/role. UTF-8 JSON without whitespace is used for AAD.

Envelope (UTF-8 JSON):

```json
{"format":"gov.taskmgmt.content-recovery","version":1,"archiveId":"UUID","organizationId":"ROOT_SHA256_HEX","userId":"USER_UUID","ciphertext":"BASE64_RUST_LOCAL_SEAL"}
```

Archive AAD is the exact array:

```text
["gov.taskmgmt.content-recovery",1,organizationId,userId,archiveId]
```

`ciphertext` is the existing trusted Rust `local.seal` AES-256-GCM result with the separately held 32-byte recovery key. The key is not part of the envelope, bundle, API, preferences, logs or archive descriptor. A random native nonce authenticates the full versioned bundle. The decrypted bundle exists only inside the authorized crypto process: matching header fields, `publicRoot`, `sourceDevice`, creation time, old state key/native identity/groups, previously verified caches, task/finance metadata, private TMA2 ciphertext files and `authoritySecret:null`. Session/access/refresh tokens, MFA seeds/codes/tickets, report keys and recovery keys are excluded. No plaintext bundle is written to disk or exported.

Limits: 6 MiB decrypted bundle, 9 MiB encoded envelope, at most 100 files/5000 message records, and the normal complete TMA2 envelope limit. Captured private file ciphertext totals are limited to 3 MiB. Large histories/attachments must be retained separately or split by an approved future policy; this is **not** a full-size attachment transport regression. Uncached server files are not downloaded automatically or claimed recoverable offline.

## Import separation and guarantees

- Import requires a new approved same-user device, fresh certified identity and matching pinned root; possession of a metadata manager/principal role is not decryption authority.
- Only verified cached messages with persisted received/server-saved/delivered status are restored as historical records. Unsaved drafts/uncertain sends are not replayed. Finance metadata is historical, not a new approval or complete financial total. Sender labels/delivery status are not freshly proven by importing an archive.
- Historical message text, finance caches and file-key pointers are encrypted again using trusted Rust `local.seal` with the **fresh device's state key**, then persisted within its **new account/server/device-bound Keystore AES-GCM vault**. History AAD is `["gov.taskmgmt.content-recovery.history",1,organizationId,userId,newDeviceId,archiveId]`.
- Original TMA2 file ciphertext is stored only privately under the new scope. Its key remains in the newly encrypted historical payload. Import verifies native TMA2 authentication, original file AAD, size and available SHA-256; internal preview checks magic/bounds and is purged on lock.
- Old `stateKey`, identity, signatures, groups, certificates, packages, ratchets, cursors and outbox are **never installed in active state**. Archived opaque native state is not used to decrypt previously uncached packets or write future epochs. New device identity, groups and outbox remain unchanged. No credentials are cloned or automatically re-added.
- This Android client has no principal authority-secret store or approved authority-custody policy. V1 exports `authoritySecret:null` and **rejects non-null authority imports even for a principal**. A future primary-authority restore must separately require current principal role, matching public root and explicit approved custody policy; no present claim is made.
- Full loss of device keys **and** separately held recovery key/valid archive makes content irrecoverable. MFA reset, server backups, permission grants and principal ownership cannot reconstruct these secrets.

## Acceptance boundaries

`ContentApiJourneyTest` / `ANDROID_CONTENT_ONLY=1 node src/Android/tools/live-api.mjs` exercise real Android/native → Production TLS/API/DB, backup followed by scoped synthetic local loss, actual old-session revocation, native successor-epoch refusal, and import on a distinct approved same-user APK/Keystore device. Assertions compare known old CHAT, FINANCE cache and TMA2 plaintext hashes, reject wrong key/user/root/version/size/tamper, retain fresh writer state and read history across process restart. See the latest passing evidence in `artifacts/operational-build.json`; a test implementation alone is not proof of a passing run.

The Web agent must independently adopt/test this contract. A lost original Web profile is **not** claimed recovered. Neither emulator nor Node/WASM establishes actual browser UI, physical-phone/hardware-backed keys or production recovery acceptance.
