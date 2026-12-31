# API v1 — implemented surface

Same HTTPS origin for Web/API. All API routes require a live approved-device session except explicitly public `auth/csrf`, `auth/challenge`, and `auth/login`. `/health/live` is public liveness; `/health/ready` checks the migration floor. There is **no local-token endpoint** or fallback dataset.

OpenAPI: authenticated manager `GET /api/v1/openapi/v1.json`. Errors are sanitized `{code}` or framework validation responses; unauthorized objects normally return404. Mutation success follows durable transaction commit. Web uses a15-minute HttpOnly/Secure/Strict cookie with `X-CSRF-Token`; Android uses a15-minute bearer token, not cookies/query-string tokens. No refresh endpoint exists yet.

## Identity
- `GET auth/csrf` → `{token}`; `GET auth/challenge?deviceId=UUID` → `{id,challenge}` Base64 random32bytes.
- `POST auth/login` → request `{userName,password,deviceId,totp,challengeId,deviceSignature,client:"web"|"android"}`. Signature is P256/SHA256 DER over decoded challenge. Web gets a cookie; Android gets `{accessToken,expiresAt}`. Unapproved devices, reused challenge/TOTP, disabled users and revoked sessions are rejected.
- `GET auth/me`, `POST auth/logout`, `POST auth/password` `{currentPassword,newPassword,totp}`.
- Manager: `GET/POST auth/users`; user creation requires `{userName,displayName,password,role,totpSecret,deviceId,devicePublicKey}` with explicit trusted provisioning; no default seeds/passwords.
- Manager: `PUT auth/users/{id}/enabled` `{enabled}`; no self-disable. Privileged-user changes/device approvals require the principal.
- `GET auth/devices`, manager `POST auth/devices/approve` `{userId,deviceId,devicePublicKey}`, owner/manager `DELETE auth/devices/{id}`. Revocation atomically cancels sessions and freezes affected channels.

## Tasks
- `GET tasks?limit=1..100&phase=0..5&afterDueAt=ISO&afterId=UUID` → `{items,nextCursor:{dueAt,id}|null}`. Both cursor fields or neither. Metadata only.
- `GET tasks/{id}`, `/members`, `/history?afterRevision=N`, `GET dashboard`.
- Manager `POST tasks` `{encryptedPayload,priority:1..4,dueAt,idempotencyKey,timeZone:"Asia/Damascus"}` →201 `{id,publicReference,phase,revision}`. Payload max1MiB, due UTC; draft only.
- Owner/manager `PUT tasks/{id}` `{priority,dueAt,expectedRevision,encryptedPayload:null|Base64}`. Content edit only in draft; due-dependent reminders cancel/reschedule atomically.
- Owner/manager `POST tasks/{id}/assign` `{members:[UUID],expectedRevision}`; all members must exist and be enabled.
- Member `POST tasks/{id}/acknowledge` `{expectedRevision}` acknowledges **only the caller**, never another user. Opening a task does not acknowledge it.
- `POST tasks/{id}/transition` `{phase,expectedRevision,encryptedReason:null|Base64}`. Review→closed/return and reopen require owner; returns/cancellations need encrypted reasons. Phase values:0draft,1assigned,2active,3review,4closed,5cancelled.

## MLS transport and files
- Owner/manager `PUT tasks/{id}/members/{personId}/finance` `{access:"none"|"read"|"write"|"approve"}`; independent from channel enrollment, freezes FINANCE pending rekey.
- `POST crypto/key-packages` `{id,package,expiresAt}`; manager `POST tasks/{id}/channels/{kind}/key-packages/{deviceId}/claim` consumes one package.
- Owner/manager `POST tasks/{id}/channels/{kind}/membership` `{id,baseEpoch,devices,writers,commit,welcome}` atomically records transport/roster/epoch. Retries match the durable request. Clients must verify actual MLS commit and pinned credentials **before merging**; the server does not decrypt or certify opaque commit validity.
- `GET tasks/{id}/channels/{kind}/welcome` for enrolled device.
- `POST tasks/{id}/packets` `{channel,kind:"application",epoch,sequence,ciphertextBase64,idempotencyKey}` → committed `{id,sequence}`. Server assigns sequence; client sequence is not trusted. Max1MiB. Current epoch, unfrozen channel and write membership required.
- `GET tasks/{id}/packets?channel=CHAT&after=N&limit=1..100` → durable cursor page, never all messages.
- `POST tasks/{taskId}/channels/{kind}/attachments/{fileId}?epoch=N` binary `application/octet-stream`, TMA2 envelope max25MiB **including overhead**. Client file UUID binds AAD. Retry hash must match; no public download URLs.
- `GET` same attachment path streams encrypted bytes to authorized channel members. Server cannot inspect encrypted file type or authenticate AEAD without keys. Executable-file checks, sensitive filename/metadata encryption and content authentication belong in clients and are not complete in the operational UI.

Channels:WORK/CHAT/FINANCE/RESTRICTED. Creating a task does not implicitly enroll any device. RESTRICTED requires managed devices/native session and is unavailable to ordinary browsers/personal devices. Web/Android task-content journeys remain disabled until client integration is complete.

## Operations
- `GET/POST tasks/{id}/reminders` `{id,runAt,kind}`, `DELETE .../reminders/{reminderId}`; persistent jobs/Outbox, UTC, generic notifications. Recurrence/escalation configuration is not complete.
- `GET/POST tasks/{id}/obstacles` `{id,encryptedDescription,severity,followUpAt}`, `POST .../obstacles/{obstacleId}/resolve` `{encryptedResolution,expectedRevision}`; WORK membership required.
- `GET/POST tasks/{id}/expenses` `{id,encryptedDetails}`, `POST .../expenses/{expenseId}/state` `{state,expectedRevision,encryptedReason}`. FINANCE required. Never self-approve; concurrent approvals/payment retries cannot duplicate history. Immutable details after approval; no plaintext amount/currency columns.
- `GET notifications?after=N` → generic persisted Outbox page; not proof of reading.
- Manager `GET reports?period=daily|weekly|monthly&at=ISO` → Damascus-bounded metadata only, historical balances and distinct task counts. Sensitive financial reports/PDF/Excel client export remain unfinished.
- SignalR `/api/v1/updates`: `Subscribe(taskId,channel)` validates live session/task/channel, max64 subscriptions. Only generic `Updated` events; clients synchronize persisted packets via API. No bearer query-string support or direct group-name join.
