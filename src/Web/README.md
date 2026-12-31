# Web client

Use `npm ci`, `npm test`, and `npm run build`. Serve `dist/` and `/api/v1/*`
from the same configured HTTPS origin. The development proxy is not an
authentication-security bypass; production cookies and origin checks require HTTPS.

Vite bundles the unmodified local `design/fonts/NotoSansArabic.ttf`. Its SIL OFL
license is distributed at `/fonts/OFL.txt`; no CDN/font service is contacted.
System dark mode is handled only by CSS, using the shared government palette.

## Official WASM assets

After the official Rust/wasm-bindgen build, run `npm run crypto:assets` before
the web production build. It copies `src/Crypto/target/wasm-bindgen-web/tm_crypto.js`
and `tm_crypto_bg.wasm` into `public/crypto/`. Generated binaries are ignored.
Missing assets fail closed; no replacement crypto implementation is generated.

The worker requires same-origin `script-src`/`worker-src`/`connect-src`, correct
`application/wasm` MIME type, and the narrow `script-src 'wasm-unsafe-eval'` CSP
opt-in. Keep `require-trusted-types-for 'script'; trusted-types gov-task-worker`.
The named policy only accepts the exact same-origin, Vite-emitted production
worker bundle URL; it never authorizes arbitrary scripts. Missing/denied policy
creation fails closed. Worker diagnostics intentionally require a production
build rather than allowing development URLs. It does not need `'unsafe-eval'`, inline script, blob workers, or external
origins. `/crypto` performs a real diagnostic, not task creation.

## Security boundaries

- Passwords and TOTP enrollment seeds are not persisted. Enrollment requires
  explicit operator input and trusted independent transfer to the user.
- Browser login proves possession of a nonexportable P-256 key stored in
  IndexedDB. The operator must approve its exported public SPKI and device UUID.
- The Rust state key is wrapped with AES-256-GCM under a nonexportable browser
  key. Only the wrapped ciphertext/key metadata are persisted, scoped to the
  authenticated user and device. A new worker can reopen this vault.
- **Raw state keys and plaintext exist in worker JS/WASM memory during use.**
  JS strings cannot be reliably zeroized. IndexedDB/nonexportability do not
  defeat same-origin XSS, malicious extensions, or a compromised browser.
- The browser is not a managed device. `RESTRICTED` operations are rejected.
  No key backup/recovery or state rollback-protection protocol is implemented.
- Task creation and sensitive display remain unavailable until the server
  membership, Welcome, key-distribution, and atomic state-publication protocol
  is connected. Loading WASM does not enable them. Financial totals are exact
  client-only BigInt arithmetic, never server totals or guessed FX conversions.

## Browser smoke fixture

`npx --no-install vite build --config tests/browser/vite.config.ts` produces an
isolated fixture in ignored `dist-smoke/`, separate from the production app.
`node scripts/serve-crypto-smoke.mjs` serves it on loopback HTTPS port 5445 with
a strict CSP, using a local test certificate/key in ignored `runtime/`.
The fixture verifies official WASM identity/local operations, RESTRICTED
rejection, and opening ciphertext after a new worker reloads the persisted key.
It uses only synthetic random/test data and does not call the backend.
