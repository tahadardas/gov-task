import { copyFile, mkdir } from "node:fs/promises";
const source = new URL("../../Crypto/target/wasm-bindgen-web/", import.meta.url);
const destination = new URL("../public/crypto/", import.meta.url);
await mkdir(destination, { recursive: true });
for (const file of ["tm_crypto.js", "tm_crypto_bg.wasm"]) {
  await copyFile(new URL(file, source), new URL(file, destination));
}
console.info("Copied official wasm-bindgen web assets. Operational E2EE requires authenticated, verified device enrollment.");
