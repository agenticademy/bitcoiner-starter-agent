// agenticademy.org may show the dashboard after one yes. These are the promises around that.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import './helpers.js';
const { sites } = await import('../src/site.js');
const { prepare } = await import('../src/agent/tools.js');

const PORT = 20991;
let server;
const raw = (options, body) => new Promise((resolve, reject) => { const r = http.request({ host: '127.0.0.1', port: PORT, ...options }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, text: t, csp: res.headers['content-security-policy'] || '' })); }); r.on('error', reject); r.end(body); });
const post = (route, body, from = 'embed', headers = {}) => raw({ path: route, method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': from, ...headers } }, JSON.stringify(body));
const framedBy = (route) => raw({ path: route, headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' } });
before(async () => {
  server = spawn(process.execPath, ['src/server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT, BITCOINER_CHECK_UPDATES: '0', BITCOINER_DOCKER: '/no/such/docker', BITCOINER_SITE: '', BITCOINER_DATA: mkdtempSync(path.join(os.tmpdir(), 'bitcoiner-')) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { await raw({ path: '/api/site' }); return; } catch { await new Promise((r) => setTimeout(r, 200)); } }
});
after(() => server.kill());

test('before the yes, the site gets only the page that asks for it', async () => {
  const r = await framedBy('/embed');
  assert.equal(r.status, 200); assert.match(r.text, /connect\.js/); assert.doesNotMatch(r.text, /app\.js/);
  assert.equal((await post('/api/act', { tool: 'check_setup', args: {} })).status, 403);
  for (const p of ['/api/find', '/api/connect']) assert.equal((await post(p, { host: 'x' })).status, 403, p);
  assert.equal((await post('/api/site', { allow: true })).status, 403, 'the frame cannot approve itself');
  for (const h of [{ Origin: 'https://agenticademy.org' }, { 'Sec-Fetch-Site': 'cross-site' }]) assert.equal((await post('/api/site', { allow: true }, 'page', h)).status, 403, 'nor can the site');
});
test('only agenticademy.org may frame it, and only that one page', async () => {
  assert.match((await framedBy('/embed')).csp, /frame-ancestors https:\/\/agenticademy\.org;/);
  for (const p of ['/', '/connect', '/index.html', '/connect.html']) { assert.equal((await framedBy(p)).status, 403, p); assert.match((await raw({ path: p })).csp, /frame-ancestors 'none'/, p); }
  assert.deepEqual(sites(''), ['https://agenticademy.org']);
  assert.deepEqual(sites('http://localhost:3000'), ['https://agenticademy.org', 'http://localhost:3000']);
  for (const bad of ['*', 'https:', 'http://evil.example', 'https://a.example/x', "https://a.example; script-src *"]) assert.throws(() => sites(bad), bad);
});
test('no website reads from it or sends to it, the approved one included', async () => {
  assert.equal((await post('/api/site', { allow: true }, 'page')).status, 200);
  assert.match((await framedBy('/embed')).text, /app\.js/);
  for (const site of ['cross-site', 'same-site']) for (const p of ['/api/status', '/api/events', '/api/logs?node=btc-signet', '/app.js']) assert.equal((await raw({ path: p, headers: { 'Sec-Fetch-Site': site, 'Sec-Fetch-Mode': 'no-cors' } })).status, 403, `${site} ${p}`);
  assert.equal((await raw({ path: '/api/status', headers: { Origin: 'https://agenticademy.org' } })).status, 403);
  for (const p of ['/api/act', '/api/chat', '/mcp']) assert.equal((await post(p, {}, 'embed', { Origin: 'https://agenticademy.org' })).status, 403, p);
});
test('on the site, no yes deletes data or changes mainnet', async () => {
  for (const args of [{ node: 'btc-mainnet' }, { node: 'lnd-mainnet' }]) {
    const own = await prepare('restart_node', args, { person: true }), framed = await prepare('restart_node', args, { person: true, framed: true });
    assert.ok(own.ask?.ownTab, 'its own tab asks'); assert.match(framed.error, /own tab/);
    assert.match((await prepare('restart_node', args, { framed: true })).error, /REFUSED/, 'the agent too');
  }
  for (const yes of [false, true]) assert.equal((await post('/api/act', { tool: 'restart_node', args: { node: 'btc-mainnet' }, yes })).status, 409);
  for (const p of ['send/preview', 'send/confirm', 'channel/preview', 'channel/confirm', 'receive']) assert.equal((await post(`/api/wallet/lnd-mainnet/${p}`, { token: 'x' })).status, 409, p);
  for (const p of ['connect', 'choose', 'remove']) assert.equal((await post(`/api/tools/${p}`, { url: 'https://example.com/mcp' })).status, 409, p);
  assert.equal((await prepare('restart_node', { node: 'btc-regtest' }, { framed: true })).error, undefined, 'practice nodes work');
});
test('nodes can be found and connected without leaving the site, once it is approved', async () => {
  assert.equal((await post('/api/find', { host: 'a b' })).status, 400, 'it looks at the name it was given');
  assert.match((await post('/api/find', { host: 'a b' })).text, /after ssh/);
  assert.equal((await post('/api/find/connect', { id: 'made-up' })).status, 400);
  const r = await post('/api/connect', { node: 'btc-signet', url: 'http://127.0.0.1:9/' });
  assert.equal(r.status, 400); assert.doesNotMatch(r.text, /ownTab/);
  for (const p of ['/api/find', '/api/connect']) assert.equal((await post(p, { host: 'x' }, 'embed', { Origin: 'https://agenticademy.org' })).status, 403, 'the site itself still cannot ask');
});
test('seed words stop on the site too, and the yes can be taken back', async () => {
  const words = `${'abandon '.repeat(11)}about`;
  assert.match((await post('/api/chat', { thread: 'a', text: words })).text, /"type":"secret"/);
  assert.equal((await post('/api/site', { allow: false })).status, 200);
  assert.doesNotMatch((await framedBy('/embed')).text, /app\.js/);
});
