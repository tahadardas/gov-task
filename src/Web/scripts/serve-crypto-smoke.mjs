import { createServer } from "node:https";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, extname, sep } from "node:path";
const root = resolve(fileURLToPath(new URL("../dist-smoke/", import.meta.url)));
const key = await readFile(new URL("../runtime/crypto-smoke-key.pem", import.meta.url));
const cert = await readFile(new URL("../runtime/crypto-smoke-cert.pem", import.meta.url));
const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".ttf": "font/ttf", ".txt": "text/plain", ".wasm": "application/wasm", ".png": "image/png" };
createServer({ key, cert }, async (request, response) => {
  response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; require-trusted-types-for 'script'; trusted-types gov-task-worker");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cache-Control", "no-store");
  try {
    const path = new URL(request.url, "https://localhost").pathname;
    const file = resolve(root, path === "/" ? "tests/browser/index.html" : `.${path}`);
    if (!file.startsWith(root + sep) || request.method !== "GET") { response.writeHead(404); response.end(); return; }
    const content = await readFile(file);
    response.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream"); response.end(content);
  } catch { response.writeHead(404); response.end(); }
}).listen(5445, "127.0.0.1", () => console.info("HTTPS crypto smoke: https://127.0.0.1:5445"));
