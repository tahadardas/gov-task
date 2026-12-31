# Actual browser evidence

`crypto-diagnostic-light.png` and `crypto-diagnostic-dark.png` are current captures
from the real production-built **ephemeral** crypto smoke fixture on loopback
HTTPS with strict CSP and Trusted Types. It proves unauthenticated account-key
initialization is blocked, while a separate ephemeral worker can perform official
WASM operations. It does not open a user vault or claim persisted user-key recovery.
The local, unmodified Noto Sans Arabic font is actually loaded.

These are **crypto diagnostics only**, not login/dashboard/task-management
screenshots. No authenticated CRUD coverage is claimed by these images. The
separate earlier real API journey is recorded precisely in `IMPLEMENTATION-STATE.md`.
The fixture uses synthetic probe data, never production task data.

The dark capture uses Chrome's system color-scheme emulation, exercising the
actual CSS `prefers-color-scheme: dark` rule; no inline styles or theme mocks.

`live-finance.png` is a real authenticated manager UI capture from the approved
separate synthetic fixture: independently verified approved80/20/15USD totals115USD,
pending40EUR kept separate, and TMA2 invoice evidence. The cancelled extra80USD
draft caused by a driver readiness race remains visible; it was not deleted to
hide the failed test. This is fresh-profile acceptance, not old-key recovery.
It does not claim native private-file saving, complete workflow or MFA/recovery.

`live-client-recovery.png` is the actual authenticated historical cache on a NEW
approved device of the same synthetic user. The old wrapping key is absent from
that profile. Real UI export/import recovered known chat and finance contents,
and the included TMA2 invoice file passed its known SHA256 inside the worker.
Reload preserved the cache under the new wrapped state key/AAD. Authority recovery
matched the unchanged independent pin; no old MLS identity/certificate was cloned.
The screenshot explicitly marks a chat attachment pointer whose ciphertext was
not present on the source, rather than claiming its file bytes were recovered.
The recovery key is separately owner-held; no secret values appear in the image.
This is not recovery of the original lost fixture, native private saving, or
current group/financial authorization.
