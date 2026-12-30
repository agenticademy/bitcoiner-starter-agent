// Starts the real server as a newcomer's computer would see it: no Docker, no model.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const PORT = 20990, BASE = `http://127.0.0.1:${PORT}`;
let server;
before(async () => {
  server = spawn(process.execPath, ['src/server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT, BITCOINER_DOCKER: '/no/such/docker', BITCOINER_DATA: mkdtempSync(path.join(os.tmpdir(), 'bitcoiner-')) }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { await fetch(`${BASE}/api/catalog`); return; } catch { await new Promise((r) => setTimeout(r, 200)); } }
});
after(() => server.kill());
const raw = (options, body) => new Promise((resolve, reject) => { const r = http.request({ host: '127.0.0.1', port: PORT, ...options }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); }); r.on('error', reject); r.end(body); });
const post = (route, body, headers = {}) => raw({ path: route, method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': 'page', ...headers } }, JSON.stringify(body));

test('the page opens and helps before Docker is installed', async () => {
  assert.equal((await fetch(BASE)).status, 200);
  const s = await (await fetch(`${BASE}/api/status`)).json();
  assert.equal(s.docker.state, 'missing');
  assert.equal(s.next.id, 'install-docker');
  assert.equal(s.nodes.length, 14);
});
test('starting a node without Docker explains itself', async () => {
  const r = await post('/api/act', { tool: 'start_node', args: { node: 'btc-regtest' } });
  assert.equal(r.status, 400); assert.match(r.text, /Docker is not installed/);
});
test('every node tells the page its usual port', async () => {
  const { nodes } = await (await fetch(`${BASE}/api/catalog`)).json();
  assert.equal(nodes.length, 14); for (const n of nodes) assert.ok(n.port > 1000 && n.port < 65536, n.id);
  assert.equal(nodes.find((n) => n.id === 'btc-testnet4').port, 48332);
});
test('looking for nodes needs the page, and a host that is only a name', async () => {
  assert.equal((await post('/api/find', { host: 'x' }, { 'X-Dashboard': '' })).status, 403);
  for (const host of ['-oProxyCommand=true', 'a;b', 'a b']) { const r = await post('/api/find', { host }); assert.equal(r.status, 400); assert.match(r.text, /after ssh/); }
  assert.equal((await post('/api/find/connect', { id: 'made-up' })).status, 400);
});
test('chatting without a model says so', async () => assert.equal((await post('/api/chat', { thread: 'a', text: 'hi' })).status, 409));
test('other websites cannot reach it', async () => {
  assert.equal((await raw({ path: '/api/status', headers: { Host: 'evil.example' } })).status, 403);
  assert.equal((await post('/api/act', {}, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/mcp', {}, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await raw({ path: '/api/act', method: 'POST', headers: { 'Content-Type': 'text/plain' } }, '{}')).status, 403);
  assert.equal((await post('/api/act', {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await post('/api/act', {}, { 'X-Dashboard': '' })).status, 403);
});
test('files outside public/ stay private', async () => {
  for (const p of ['/../package.json', '/..%2f..%2fetc/passwd', '/%2e%2e/src/server.js', '/data/secrets.json']) assert.equal((await raw({ path: p })).status, 404, p);
});
test('coding tools connect over MCP, in both protocol versions', async () => {
  const headers = { Accept: 'application/json, text/event-stream' };
  const init = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } } }, headers);
  assert.equal(init.status, 200); assert.match(init.text, /"name":"bitcoiner"/);
  const list = await post('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, headers);
  assert.match(list.text, /recommend_nodes/);
  assert.equal((await (await fetch(`${BASE}/api/status`)).json()).model.harness.name, 'Claude Code');
  for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server/mcp', '/register']) assert.equal((await fetch(BASE + p)).status, 404);
});
test('the dashboard does not connect to itself as a server of tools', async () => {
  const self = await post('/api/tools/connect', { url: `${BASE.replace('127.0.0.1', 'localhost')}/mcp` });
  assert.equal(self.status, 400); assert.match(self.text, /already has its tools/);
});
