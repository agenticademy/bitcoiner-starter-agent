// The practice version: the real agent and tools, in a bundle for the browser, on made-up nodes.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import './helpers.js';
const { HERE, options } = await import('../practice/bundle.js');

const out = mkdtempSync(path.join(os.tmpdir(), 'practice-'));
await build({ ...options, entryPoints: { backend: path.join(HERE, 'backend.js') }, outdir: out, outExtension: { '.js': '.mjs' } });
const { MAINNET, events, fetchHere } = await import(pathToFileURL(path.join(out, 'backend.mjs')).href);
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
test('the page learns which node each step and each question is about, to open its card', async () => {
  const height = await say('Which block is signet at?');
  assert.deepEqual(height.tools, ['call_method'], 'the example the page suggests works');
  assert.equal(height.list.find((e) => e.type === 'tool').args.node, 'btc-signet');
  const wipe = await say('Delete the bitcoin regtest data');
  assert.equal(wipe.list.find((e) => e.type === 'approval').asks[0].node, 'btc-regtest');
});
test('it shows every node, and says it is made up', async () => {
  const s = await get('/api/status');
  assert.equal(s.nodes.length, 14);
  assert.match(`${s.system.system} ${s.system.chip}`, /practice.*not/i);
  assert.equal(s.nodes.find((n) => n.id === 'btc-regtest').state, 'ok');
  assert.equal(s.nodes.find((n) => n.id === 'btc-signet').state, 'syncing');
});
test('mainnet stays out, from a button and from the agent', async () => {
  const r = await post('/api/act', { tool: 'start_node', args: { node: 'lnd-mainnet' } });
  assert.equal(r.error, MAINNET); assert.equal(r.install, true);
  assert.equal((await say('start the bitcoin mainnet node')).answer, MAINNET);
});
test('the agent uses the real tools', async () => {
  const before = (await get('/api/status')).nodes.find((n) => n.id === 'btc-regtest').blocks;
  const r = await say('mine 10 blocks');
  assert.deepEqual(r.tools, ['mine_practice_blocks']);
  assert.match(r.answer, new RegExp(`block ${before + 10}`));
});
test('it asks before deleting, and a no is a no', async () => {
  const r = await say('delete the data of the nostr relay'), ask = r.list.find((e) => e.type === 'approval').asks[0];
  assert.match(ask.title, /Delete all data of nostr-relay/);
  const after = await say('', r.thread, { decisions: { [ask.id]: 'no' } });
  assert.match(after.answer, /left it as it is/);
  assert.equal((await get('/api/status')).nodes.find((n) => n.id === 'nostr-relay').hasData, true);
});
test('it never spends, and stops seed words', async () => {
  assert.match((await say('send 100 sats to bob')).answer, /never send/);
  const r = await say(`my words are ${'abandon '.repeat(11)}about`);
  assert.equal(r.list.length, 1); assert.equal(r.list[0].type, 'secret');
});
test('the wallet refuses anything that looks real', async () => {
  for (const to of ['lnbc1000n1pexample', 'bc1qexample', 'someone@example.com', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT']) assert.match((await post('/api/wallet/lnd-regtest/send/preview', { to, amount: 10 })).error, /practice version/, to);
  const p = await post('/api/wallet/lnd-regtest/send/preview', { to: 'practice-coffee-shop', amount: 10 });
  assert.equal((await post('/api/wallet/lnd-regtest/send/confirm', { token: p.token })).ok, true);
  assert.match((await post('/api/wallet/lnd-regtest/send/confirm', { token: p.token })).error, /already used/);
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
test('another agent of the browser gets a conversation of its own, outside the memory', async () => {
  await post('/api/memory', { on: true, about: 'I am new.' });
  const mine = await say('mine 1 block'), other = await say('mine 1 block', undefined, { outside: true });
  assert.deepEqual(other.tools, ['mine_practice_blocks']);
  const kept = (await get('/api/memory')).chats.map((c) => c.id);
  assert.ok(kept.includes(mine.thread)); assert.ok(!kept.includes(other.thread));
  await post('/api/memory/forget', {}); await post('/api/memory', { on: false });
});
test('a server of tools has the same rules on the page', async () => {
  assert.match((await post('/api/tools/connect', { url: 'http://example.com/mcp' })).error, /https:\/\//);
  const { own, servers } = await get('/api/tools'); assert.equal(own, 15); assert.deepEqual(servers, []);
});
