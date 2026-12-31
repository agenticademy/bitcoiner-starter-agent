// The model file kept in memory when a browser has no room for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HeldFile } from '../practice/held.js';

const MB = 1024 * 1024, file = new Uint8Array(130 * MB); // two whole parts and a bit
for (let i = 0; i < file.length; i += 4093) file[i] = i % 251;
const asked = [];
/** Answers like Hugging Face, and loses the connection after `cut` bytes. */
function serve({ cut = Infinity, ranges = true } = {}) {
  globalThis.fetch = async (url, { headers }) => {
    const from = ranges ? Number(/bytes=(\d+)-/.exec(headers.Range || '')?.[1] || 0) : 0; asked.push(from);
    let at = from;
    return new Response(new ReadableStream({ pull(c) {
      if (at - from >= cut) return c.error(new TypeError('network error'));
      if (at >= file.length) return c.close();
      c.enqueue(file.slice(at, at += 5 * MB + 7));
    } }, { highWaterMark: 0 }), { status: from ? 206 : 200 });
  };
}
const same = async (f, a, b) => assert.ok(Buffer.from(await f.slice(a, b).arrayBuffer()).equals(Buffer.from(file.slice(a, b))), `${a} to ${b}`);
const real = globalThis.fetch; test.after(() => { globalThis.fetch = real; });

test('after a lost connection it goes on where it was, and reads back whole', async () => {
  const f = new HeldFile('https://x.invalid/m.gguf', file.length);
  serve({ cut: 40 * MB }); await assert.rejects(f.download(), /network/);
  const got = f.size; assert.ok(got > 0 && got < file.length);
  const seen = []; serve(); await f.download(undefined, (n) => seen.push(n));
  assert.equal(asked.at(-1), got); assert.equal(f.size, file.length); assert.equal(seen.at(-1), file.length);
  await same(f, 0, 1000); await same(f, 64 * MB - 5, 64 * MB + 5); await same(f, 60 * MB, 129 * MB); await same(f, 129 * MB, 140 * MB);
  assert.equal(f.slice(129 * MB, 140 * MB).size, MB);
});
test('a server that sends it all again does not spoil it', async () => {
  const f = new HeldFile('https://x.invalid/m.gguf', file.length);
  serve({ cut: 20 * MB }); await assert.rejects(f.download());
  serve({ ranges: false }); await f.download(); await same(f, 0, file.length);
});
test('a file of another size is refused', async () => {
  serve(); await assert.rejects(new HeldFile('https://x.invalid/m.gguf', file.length + 1).download(), /incomplete/);
  serve(); await assert.rejects(new HeldFile('https://x.invalid/m.gguf', file.length - 1).download(), /longer/);
});
