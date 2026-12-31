# API contract v1

The API is served under `/api/v1` and never receives plaintext task content. `encryptedPayload` and `ciphertextBase64` are opaque client-side envelopes. All mutating routes require a validated bearer session and a device binding in the production deployment.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/v1/health` | Liveness without user data |
| GET | `/api/v1/runtime` | Local mode and ciphertext policy |
| POST | `/api/v1/auth/local-token` | Development-only loopback token; unavailable outside Development |
| GET | `/api/v1/tasks` | Stable task metadata list |
| POST | `/api/v1/tasks` | Create task from an encrypted envelope |
| POST | `/api/v1/tasks/{id}/acknowledge` | Explicit employee acknowledgement with revision check |
| POST | `/api/v1/tasks/{id}/packets` | Append an idempotent MLS/ciphertext packet |

Errors use RFC 7807-compatible JSON or a small `{ code, message }` object. Sensitive titles, names, filenames, tokens and message content are not accepted as route parameters or written to logs.

The local token endpoint is deliberately restricted to the Development environment and loopback IP. It is not a production authentication flow and must be removed or disabled in a production build.
