// Real money: nothing starts or pays on mainnet before the risks are accepted, and the switch hides it all.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { computer } from './helpers.js';
const { NODES } = await import('../src/catalog.js');
const { setNoRealMoney } = await import('../src/config.js');
const { HIDDEN_AGENT, isReal, mustAccept, payRisks, risksOf, startRisks, visible } = await import('../src/realmoney.js');
const { answer, askUser, pendingApprovals } = await import('../src/approvals.js');
const { prepare } = await import('../src/agent/tools.js');

const PORT = 20998, BASE = `http://127.0.0.1:${PORT}`;
let server;
before(async () => {
  server = spawn(process.execPath, ['src/server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT, BITCOINER_DOCKER: '/no/such/docker', BITCOINER_DATA: mkdtempSync(path.join(os.tmpdir(), 'bitcoiner-')) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { await fetch(`${BASE}/api/catalog`); return; } catch { await new Promise((r) => setTimeout(r, 200)); } }
});
after(() => server.kill());
beforeEach(() => setNoRealMoney(false));
const get = async (p) => { const r = await fetch(BASE + p); return { status: r.status, ...(await r.json()) }; };
const post = async (p, body) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': 'page' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const real = NODES.filter((n) => n.network === 'mainnet').map((n) => n.id);

test('every mainnet node has risks to accept, and no other node has', () => {
  assert.ok(real.length >= 3);
  for (const n of NODES) { assert.equal(isReal(n), real.includes(n.id), n.id); assert.equal(!!risksOf(n), isReal(n)); assert.equal(!!payRisks(n), isReal(n)); }
  for (const id of real) { const r = startRisks([NODES.find((n) => n.id === id)]); assert.ok(r.length >= 3, id); assert.match(r.join(' '), /afford to lose/); }
  assert.match(startRisks([{ kind: 'new', network: 'mainnet', risk: 'Its own line.' }])[0], /own line/);
});
test('only a clear yes to the risks counts', () => {
  const n = NODES.find((x) => x.id === 'lnd-mainnet');
  for (const body of [undefined, {}, { accepted: false }, { accepted: 'true' }, { accepted: 1 }]) assert.throws(() => mustAccept(n, body), /accept/);
  mustAccept(n, { accepted: true }); mustAccept(NODES.find((x) => x.id === 'lnd-signet'), {});
});
test('a waiting approval about real money needs the tick, not only the yes', async () => {
  const said = askUser({ title: 'Start?', risks: ['r'] }), [a] = pendingApprovals();
  assert.deepEqual(a.risks, ['r']);
  assert.equal(answer(a.id, true), false); assert.equal(answer(a.id, true, 'yes'), false); assert.equal(pendingApprovals().length, 1);
  assert.equal(answer(a.id, true, true), true); assert.equal(await said, 'yes');
});
test('restarting a mainnet node that is off starts it, so it shows the risks too', async () => {
  assert.ok((await prepare('restart_node', { node: 'btc-mainnet' }, { person: true })).ask.risks.length);
  assert.equal((await prepare('restart_node', { node: 'btc-signet' }, { person: true })).ask ?? null, null);
});
test('the server refuses to move real money without it, and lets test coins through', async () => {
  for (const step of ['receive', 'send/confirm', 'channel/confirm']) {
    const no = await post(`/api/wallet/lnd-mainnet/${step}`, {}); assert.equal(no.status, 400, step); assert.match(no.error, /accept them first/);
    assert.doesNotMatch((await post(`/api/wallet/lnd-mainnet/${step}`, { accepted: true })).error, /accept them first/, step);
    assert.doesNotMatch((await post(`/api/wallet/lnd-signet/${step}`, {})).error, /accept them first/, step);
  }
  const m = await post('/api/call', { node: 'lnd-mainnet', method: 'SendPaymentSync', yes: true });
  if (!m.error) { assert.ok(m.risks.length); assert.equal(m.terminal, undefined); }
});
test('no real money mode hides every mainnet node, also from the agent, and says what still runs', async () => {
  const snap = computer({ nodes: { 'btc-mainnet': { state: 'ready' } } });
  assert.equal(visible(snap).nodes.length, NODES.length);
  setNoRealMoney(true);
  const v = visible(snap);
  assert.deepEqual(v.nodes.filter((n) => real.includes(n.id)), []); assert.equal(v.nodes.length, NODES.length - real.length);
  assert.equal(v.hiddenRunning, 1); assert.equal(v.noRealMoney, true);
  for (const node of real) for (const tool of ['start_node', 'stop_node', 'read_logs']) assert.equal((await prepare(tool, { node })).error, HIDDEN_AGENT, `${tool} ${node}`);
});
test('the switch holds on the server, and turning it off brings everything back', async () => {
  assert.equal((await get('/api/status')).noRealMoney, false);
  assert.equal((await post('/api/real-money', { hide: true })).hidden, true);
  const s = await get('/api/status');
  assert.equal(s.noRealMoney, true); assert.equal(s.nodes.length, NODES.length - real.length);
  for (const [p, body] of [['/api/act', { tool: 'start_node', args: { node: 'btc-mainnet' }, yes: true, accepted: true }], ['/api/call', { node: 'btc-mainnet', method: 'getblockcount' }], ['/api/wallet/lnd-mainnet/receive', { accepted: true }]]) { const r = await post(p, body); assert.equal(r.status, 400, p); assert.match(r.error, /No real money mode is on/, p); }
  await post('/api/real-money', { hide: false });
  assert.equal((await get('/api/status')).nodes.length, NODES.length);
});
