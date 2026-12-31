import workerBundleUrl from "./crypto.worker?worker&url";

// TS's DOM library does not yet describe TrustedScriptURL. The value is passed
// unchanged to the Worker sink; it must not be converted back to a string.
type TrustedScriptURLValue = { toString(): string };
type Policy = { createScriptURL(value: string): TrustedScriptURLValue };
type Factory = { createPolicy(name: string, rules: { createScriptURL(value: string): string }): Policy };
let policy: Policy | null = null;

export function validateWorkerBundleUrl(value: string, expected: string, origin: string): string {
  const base = new URL(origin);
  const bundle = new URL(expected, base.origin);
  const candidate = new URL(value, base.origin);
  if (bundle.origin !== base.origin || candidate.origin !== base.origin || bundle.username || bundle.password || bundle.search || bundle.hash || !/^\/assets\/crypto\.worker-[A-Za-z0-9_-]+\.js$/.test(bundle.pathname) || value !== bundle.href || candidate.href !== bundle.href) {
    throw new Error("Only the exact same-origin production crypto worker bundle is allowed");
  }
  return bundle.href;
}

export function trustedWorkerScriptURL(): string | TrustedScriptURLValue {
  const origin = window.location.origin;
  const expected = new URL(workerBundleUrl, origin).href;
  validateWorkerBundleUrl(expected, expected, origin);
  const factory = (globalThis as typeof globalThis & { trustedTypes?: Factory }).trustedTypes;
  if (!factory) return expected; // Browsers without TT have no TT sink enforcement.
  if (!policy) policy = factory.createPolicy("gov-task-worker", {
    createScriptURL: value => validateWorkerBundleUrl(value, expected, origin)
  });
  // Policy denial throws: never fall back to an untrusted string.
  return policy.createScriptURL(expected);
}
