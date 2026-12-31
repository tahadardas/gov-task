import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
const approved = "/private/var/folders/xj/l64x4ld12pq83z89h0hcppl00000gn/T/opencode"; const directory = path.resolve(process.env.WEB_TEST_DIR ?? ""); if (!directory.startsWith(approved + path.sep)) throw new Error("Persistent synthetic profiles require the approved private temp directory");
const action = process.argv[2] ?? "root";
if (action === "trust-ca") {
  // Normal macOS user trust for this NEW public synthetic CA, not ignored certificate errors.
  const ca = path.join(directory, "ca.crt"); readFileSync(ca); const result = spawnSync("security", ["add-trusted-cert", "-r", "trustRoot", "-k", path.join(process.env.HOME, "Library/Keychains/login.keychain-db"), ca], { encoding: "utf8" }); if (result.status !== 0) throw new Error("Normal user CA trust failed; no TLS-bypass flags are permitted"); console.info("Synthetic public CA added through normal user trust; no private key imported or logged");
} else {
  if (!["root", "peer", "recovery"].includes(action)) throw new Error("Unknown persistent profile"); const port = action === "root" ? 9224 : action === "peer" ? 9225 : 9226; const profile = path.join(directory, "profiles", action); mkdirSync(profile, { recursive: true, mode: 0o700 }); chmodSync(profile, 0o700); const output = openSync(path.join(directory, `chrome-${action}.log`), "a", 0o600);
  const binary = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const browser = spawn(binary, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "about:blank"], { stdio: ["ignore", output, output] }); console.info(`Dedicated persistent ${action} profile started on CDP ${port}; directory mode700, no TLS bypass`); browser.once("exit", code => { process.exitCode = code ?? 0; }); process.on("SIGTERM", () => browser.kill("SIGTERM")); process.on("SIGINT", () => browser.kill("SIGTERM"));
}
