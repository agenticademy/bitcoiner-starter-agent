// The website's version: the real page and agent, in a bundle for the browser, with every node off.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import './helpers.js';
const { HERE, ROOT, options } = await import('../practice/bundle.js');

const out = mkdtempSync(path.join(os.tmpdir(), 'practice-'));
await build({ ...options, entryPoints: { backend: path.join(HERE, 'backend.js') }, outdir: out, outExtension: { '.js': '.mjs' } });
const { ELSEWHERE, events, fetchHere } = await import(pathToFileURL(path.join(out, 'backend.mjs')).href);
events();
const get = async (p) => (await fetchHere(p)).json();
const post = async (p, body) => { const r = await fetchHere(p, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
let thread = 0;
async function say(text, t = `t${++thread}`, extra = {}) {
  const raw = await (await fetchHere('/api/chat', { method: 'POST', body: JSON.stringify({ thread: t, text, ...extra }) })).text();
  const list = raw.split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
  return { thread: t, list, answer: list.findLast((e) => e.type === 'answer')?.text, tools: list.filter((e) => e.type === 'tool' && e.status !== 'running').map((e) => e.name) };
}

test('nothing in the bundle asks for Node.js', () => {
  for (const f of readdirSync(out, { recursive: true }).filter((x) => x.endsWith('.mjs'))) assert.doesNotMatch(readFileSync(path.join(out, f), 'utf8'), /^import .*from "node:/m, f);
});
test('every node starts off: nothing is simulated', async () => {
  const s = await get('/api/status');
  assert.equal(s.nodes.length, 19);
  assert.ok(s.nodes.every((n) => n.state === 'off' && !n.hasData));
});
test('starting a node, from a button or from the agent, leads to the real setup', async () => {
  for (const tool of ['start_node', 'mine_practice_blocks']) { const r = await post('/api/act', { tool, args: { node: 'btc-regtest' } }); assert.equal(r.error, ELSEWHERE); assert.equal(r.install, true); }
  assert.equal((await post('/api/call', { node: 'btc-signet', method: 'getblockcount' })).error, ELSEWHERE);
  for (const words of ['Set up my first node', 'start the bitcoin signet node', 'mine 10 blocks', 'inicia un nodo']) { const r = await say(words); assert.match(r.answer, /your own computer/, words); assert.deepEqual(r.tools, []); }
});
test('it says what each node needs, and never spends or takes seed words', async () => {
  assert.match((await say('What do I need?')).answer, /signet\*\*: about \d+ GB/);
  assert.match((await say('Explain the test networks')).answer, /Regtest/);
  assert.match((await say('send 100 sats to bob')).answer, /never send/);
  assert.match((await say('Do you ever touch my keys?')).answer, /never ask/);
  const r = await say(`my words are ${'abandon '.repeat(11)}about`);
  assert.equal(r.list.length, 1); assert.equal(r.list[0].type, 'secret');
});
test('an unknown request says what it knows', async () => { assert.match((await say('sing me a song')).answer, /did not understand/); });
test('the page starts with an empty ring, and the character loads first', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'page-'));
  process.argv[2] = path.join(dir, 'out'); await import('../practice/build.js');
  const page = readFileSync(path.join(dir, 'out', 'index.html'), 'utf8');
  assert.ok(page.indexOf('early.js') < page.indexOf('class="character"') && page.indexOf('class="character"') < page.indexOf('src="app.js"'));
  assert.match(page, /<button id="agent"[^>]*><\/button>/, 'nothing is drawn inside the ring');
});
test('all three ways to add a model are there, and an API key works from the page', async () => {
  const { providers, offers } = await get('/api/models');
  assert.deepEqual(providers.map((p) => p.id), ['anthropic', 'openai', 'openrouter', 'google']);
  assert.ok(offers.models.length);
  const page = readFileSync(new URL('../public/model.js', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /!practice && el\('div\.tabs'/);
  assert.match(page, /if \(!agree\.checked && \(key\.value \|\| !p\.custom\)\) throw/, 'a key waits for the yes about charges');
  assert.match(page, /TABS = \{\n  free: .*'Most private'\],\n  tool: .*\n  key: /); // the private one comes first
  assert.match((await post('/api/model/key', { provider: 'openai' })).error, /Paste your API key/);

  const real = globalThis.fetch, asked = [];
  const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'gpt-5-mini', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    asked.push({ url: String(url), key: new Headers(init.headers).get('authorization') });
    if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'gpt-5-mini' }] });
    const probe = body.tools?.some((t) => t.function.name === 'report_ready');
    return new Response([chunk(probe ? { role: 'assistant', tool_calls: [{ index: 0, id: 'x', type: 'function', function: { name: 'report_ready', arguments: '{"ready":true}' } }] } : { role: 'assistant', content: 'Hello from a real model.' }), chunk({}, probe ? 'tool_calls' : 'stop'), 'data: [DONE]\n\n'].join(''), { headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    assert.equal((await post('/api/model/key', { provider: 'openai', apiKey: 'test-key-1234' })).ok, true);
    const { active } = await get('/api/models');
    assert.equal(active.label, 'OpenAI'); assert.equal(active.keyEnd, '1234');
    assert.equal((await say('how are you?')).answer, 'Hello from a real model.');
    assert.ok(asked.every((a) => a.url.startsWith('https://api.openai.com/v1/') && a.key === 'Bearer test-key-1234'));
    await post('/api/model/disconnect', {});
    assert.equal((await get('/api/models')).active, null);
  } finally { globalThis.fetch = real; }
});

test('an answer is read aloud as words: no code, links or signs, and not a whole page of it', async () => {
  const { languageOf, spoken } = await import('../public/speech.js');
  assert.equal(spoken('**Regtest** is `yours`:\n- See [the guide](https://example.org/x)\n- Mine a block\n```sh\nnpm start\n```'), 'Regtest is yours: See the guide. Mine a block.');
  const long = spoken('This is one sentence of the answer. '.repeat(60));
  assert.ok(long.length <= 900 && long.endsWith('.'));
  assert.deepEqual(['The node is ready and your blocks are synced.', 'El nodo está listo y los bloques están en tu computadora.', 'Le nœud est prêt et les blocs sont dans votre ordinateur.', 'Der Knoten ist bereit und die Blöcke sind da.', 'ノードの準備ができました。'].map((t) => languageOf(t)), ['en', 'es', 'fr', 'de', 'ja']);
  assert.equal(languageOf('Bitcoin', 'pt'), 'pt');
});
test('the robot voice takes an answer sentence by sentence, and none too long', async () => {
  const { sentences } = await import('../public/speech.js');
  assert.deepEqual(sentences('The node is ready. Is it synced? "Yes." Go on!'), ['The node is ready.', 'Is it synced?', '"Yes."', 'Go on!']);
  const long = `${'one word after another, '.repeat(30)}end.`, parts = sentences(long);
  assert.ok(parts.length > 2 && parts.every((p) => p.length <= 280)); assert.equal(parts.join(' '), long);
});
test('the page knows the size of the robot voice, and its files have their licenses', async () => {
  const { pack } = await import('../src/voice.js'), at = (...p) => path.join(ROOT, ...p), page = readFileSync(at('public', 'kokoro.js'), 'utf8');
  const espeak = at('node_modules', '@echogarden', 'espeak-ng-emscripten');
  assert.ok(page.includes(`bytes: ${pack(readFileSync(path.join(espeak, 'espeak-ng.js'), 'utf8'), readFileSync(path.join(espeak, 'espeak-ng.data'))).length} `));
  assert.ok(page.includes(`bytes: ${readFileSync(at('node_modules', 'onnxruntime-web', 'dist', 'ort-wasm-simd-threaded.wasm')).length} `));
  assert.match(readFileSync(at('public', 'robot-voice', 'COPYING.txt'), 'utf8'), /GNU GENERAL PUBLIC LICENSE/);
  for (const f of ['worker.js', 'phonemes.js']) assert.match(readFileSync(at('public', 'robot-voice', f), 'utf8'), /GPL-3\.0-or-later/);
});
test('another agent of the browser gets a conversation of its own, outside the memory', async () => {
  await post('/api/memory', { on: true, about: 'I am new.' });
  const mine = await say('What do I need?'), other = await say('What do I need?', undefined, { outside: true });
  assert.equal(other.answer, mine.answer);
  const kept = (await get('/api/memory')).chats.map((c) => c.id);
  assert.ok(kept.includes(mine.thread)); assert.ok(!kept.includes(other.thread));
  await post('/api/memory/forget', {}); await post('/api/memory', { on: false });
});
test('a server of tools has the same rules on the page', async () => {
  assert.match((await post('/api/tools/connect', { url: 'http://example.com/mcp' })).error, /https:\/\//);
  const { own, servers } = await get('/api/tools'); assert.equal(own, 15); assert.deepEqual(servers, []);
});
test('no real money mode works on the website too', async () => {
  const kept = new Map(); globalThis.localStorage ??= { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
  assert.ok((await get('/api/catalog')).nodes.find((n) => n.id === 'btc-mainnet').risks.start.length);
  await post('/api/real-money', { hide: true });
  const s = await get('/api/status'); assert.equal(s.noRealMoney, true); assert.ok(!s.nodes.some((n) => n.network === 'mainnet'));
  await post('/api/real-money', { hide: false }); assert.equal((await get('/api/status')).nodes.length, 19);
});
