import { WorkerCrypto } from "../../src/crypto/WorkerCrypto";
import workerBundleUrl from "../../src/crypto/crypto.worker?worker&url";
import "../../src/styles.css";
import "../../src/theme.css";
const output = document.getElementById("result")!;
const scope = "eead13c8-739b-4878-b6a9-1427cf2a5b5d:4344cfd7-4528-40cf-b7f1-47f4c834534d";
async function run() {
  let provider: WorkerCrypto | null = null;
  try {
    let trustedTypesEnforced = false;
    try { const untrusted = new Worker(workerBundleUrl, { type: "module" }); untrusted.terminate(); }
    catch (error) { trustedTypesEnforced = error instanceof TypeError; }
    if (!trustedTypesEnforced || !Reflect.get(globalThis, "trustedTypes")) throw new Error("Trusted Types enforcement missing");
    provider = new WorkerCrypto();
    let authenticatedInitializationBlocked = false;
    try { await provider.initialize(scope); } catch { authenticatedInitializationBlocked = true; }
    if (!authenticatedInitializationBlocked) throw new Error("Unauthenticated scoped initialization must be blocked");
    await provider.initializeSmoke();
    const smoke = await provider.smoke();
    let restrictedBlocked = false;
    try { await provider.call({ op: "group.create", identity: "", group_id: "smoke:RESTRICTED" }); } catch { restrictedBlocked = true; }
    if (!restrictedBlocked || !isSecureContext) throw new Error("Crypto safety boundary failed");
    const data = btoa("synthetic cross-worker persistence probe");
    const sealed = await provider.call({ op: "local.seal", aad: "cross-worker-smoke-v1", data });
    if (typeof sealed.data !== "string") throw new Error("Crypto smoke seal failed");
    // Smoke is deliberately ephemeral: no authenticated account vault is opened.
    provider.close();
    const reopened = new WorkerCrypto();
    try {
      await reopened.initializeSmoke();
      let separateKey = false; try { await reopened.call({ op: "local.open", aad: "cross-worker-smoke-v1", data: sealed.data }); } catch { separateKey = true; } if (!separateKey) throw new Error("Ephemeral workers must not share keys");
      await reopened.smoke();
    } finally { reopened.close(); }
    output.textContent = JSON.stringify({ passed: true, secureContext: isSecureContext, trustedTypesEnforced, ...smoke, restrictedBlocked, authenticatedInitializationBlocked, ephemeral: true });
  } catch { output.textContent = JSON.stringify({ passed: false, secureContext: isSecureContext, error: "Official crypto worker smoke failed" }); }
  finally { provider?.close(); }
}
void run();
