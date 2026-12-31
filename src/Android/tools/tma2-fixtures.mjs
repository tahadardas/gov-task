// Run only with a fresh private external WORK directory; never publish fixtures (test keys).
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const [mode, directory] = process.argv.slice(2);
assert(['generate', 'generate-native', 'verify'].includes(mode) && directory);
const work = resolve(directory);
const generated = new URL('../../Crypto/target/wasm-bindgen-web/', import.meta.url);
const glue = await readFile(new URL('tm_crypto.js', generated), 'utf8');
const binding = await import(`data:text/javascript;base64,${Buffer.from(glue).toString('base64')}`);
const module = await readFile(new URL('tm_crypto_bg.wasm', generated));
binding.initSync({ module });
const b64 = bytes => Buffer.from(bytes).toString('base64');
function call(request) {
  const out = JSON.parse(binding.cryptoCall(JSON.stringify(request)));
  assert.equal(out.ok, true, `Rust operation ${request.op} failed`); return out;
}
if (mode === 'generate' || mode === 'generate-native') {
  const aad = b64(Buffer.from('[2,"f7fbb89f-76f7-4e95-bb59-9ef7d23f3d16","CHAT","2ef49680-52e6-4e49-8d15-22fc945c2a7f"]'));
  const items = [];
  const sizes = [0, 1, 65536, 65537, 131073, 26207981];
  for (const size of sizes) {
    const plain = Buffer.alloc(size); for (let i = 0; i < size; i++) plain[i] = i % 251;
    const encrypted = call({ op: 'attachment.seal', data: b64(plain), aad });
    const sealedFile = `case-${items.length}-wasm.bin`;
    await writeFile(join(work, sealedFile), Buffer.from(encrypted.data, 'base64'), { mode: 0o600 });
    items.push({ size, aad, key: encrypted.key, sealedFile });
  }
  await writeFile(join(work, 'in.json'), JSON.stringify({ engine: mode === 'generate-native' ? 'Rust JNI' : 'JCA reference', items }), { mode: 0o600 });
  console.log('Generated real WASM TMA2 fixtures including the full 25 MiB / 400-chunk encrypted-envelope boundary');
} else {
  const input = JSON.parse(await readFile(join(work, 'in.json')));
  const output = JSON.parse(await readFile(join(work, 'out.json')));
  assert.equal(input.items.length, output.items.length);
  assert.equal(input.engine, output.engine);
  assert.equal(output.oversizeRejected, true);
  for (let i = 0; i < input.items.length; i++) {
    const fixture = input.items[i], reply = output.items[i];
    const plain = Buffer.alloc(fixture.size); for (let j = 0; j < plain.length; j++) plain[j] = j % 251;
    assert.equal(call({ op: 'attachment.open', key: reply.key, data: b64(await readFile(join(work, `case-${i}-jca.bin`))), aad: fixture.aad }).data, b64(plain));
  }
  await writeFile(join(work, 'verification.json'), JSON.stringify({ runtime: `real WASM + Android ${output.engine} instrumentation`,
    wasmSha256: createHash('sha256').update(module).digest('hex'), fixtures: input.items.length,
    sizes: input.items.map(f => f.size), checks: [`WASM to Android ${output.engine}`, `Android ${output.engine} to WASM`, 'Android mutation/wrong-AAD/wrong-key/truncation/reordering rejection'],
    oversizeRejected: output.oversizeRejected, caveat: output.engine === 'Rust JNI' ? 'Actual full boundary on emulator; not real-phone/browser UI proof' : 'Reference-only; does not prove Android native behavior' }), { mode: 0o600 });
  console.log(`Verified real Android ${output.engine} replies in Rust WASM`);
}
