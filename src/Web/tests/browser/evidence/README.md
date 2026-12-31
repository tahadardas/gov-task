# Actual browser evidence

`crypto-diagnostic-light.png` and `crypto-diagnostic-dark.png` are captured from
the real production-built crypto smoke fixture served on loopback HTTPS with
the backend's strict CSP and Trusted Types policy allowlist. The fixture uses
the bundled, unmodified Noto Sans Arabic font and real official WASM operations.

These are **crypto diagnostics only**, not login/dashboard/task-management
screenshots. No backend authentication, dashboard data, or CRUD browser coverage
is claimed. The fixture uses synthetic probe data, never production task data.

The dark capture uses Chrome's system color-scheme emulation, exercising the
actual CSS `prefers-color-scheme: dark` rule; no inline styles or theme mocks.
