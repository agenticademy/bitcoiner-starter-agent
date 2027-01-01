// The private .onion address: its keys, and what the server lets through from there. Tor itself is made up here.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import './helpers.js';
const { base32, visitorKeys } = await import('../src/onion.js');
const { refusal } = await import('../src/site.js');

test('the keys are what Tor and Tor Browser read', () => {
  assert.equal(base32(Buffer.from('foobar')), 'mzxw6ytboi'); assert.equal(base32(Buffer.from('f')), 'my');
  const { lock, key } = visitorKeys();
  for (const k of [lock, key]) assert.match(k, /^[a-z2-7]{52}$/);
  assert.notEqual(lock, key); assert.notEqual(visitorKeys().key, key);
});
test('each place has its own words for a refusal', () => {
  assert.match(refusal('far', true), /computer where the dashboard runs/); assert.match(refusal(true, true), /own tab/);
  assert.match(refusal('far'), /^REFUSED.*\.onion/); assert.match(refusal(true), /^REFUSED.*website/);
});

const windows = process.platform === 'win32'; // a made-up docker is a script with a #! line
const PORT = 20994, NAME = 'a'.repeat(56), dir = mkdtempSync(path.join(os.tmpdir(), 'bitcoiner-')), log = path.join(dir, 'asked');
let server, door;
before(async () => {
  if (windows) return;
  const fake = path.join(dir, 'docker');
  writeFileSync(fake, `#!${process.execPath}
const a = process.argv.slice(2), { appendFileSync, readFileSync } = require('node:fs');
if (a[0] === 'info') console.log(JSON.stringify({ ServerVersion: '29', OperatingSystem: 'Docker Desktop', MemTotal: 8e9, NCPU: 4 }));
else if (a[0] === 'volume') console.log('bitcoiner_btc-regtest');
else if (a.includes('getent')) console.log('192.168.65.254  STREAM host.docker.internal');
else if (a[0] === 'exec' && a[1] === '-i') {
  const q = readFileSync(0, 'utf8').trim(); appendFileSync(${JSON.stringify(log)}, q + '\\n');
  console.log('250 OK'); if (q.startsWith('ADD_ONION')) console.log('250-ServiceID=${NAME}\\n250-PrivateKey=ED25519-V3:c2VjcmV0'); console.log('250 OK');
}
`); chmodSync(fake, 0o755);
  mkdirSync(path.join(dir, 'data')); writeFileSync(path.join(dir, 'data', 'config.json'), '{"nodes":{"btc-regtest":{"started":true}}}');
  server = spawn(process.execPath, ['src/server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT, BITCOINER_DOCKER: fake, BITCOINER_DATA: path.join(dir, 'data'), BITCOINER_CHECK_UPDATES: '0' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/catalog`); return; } catch { await new Promise((r) => setTimeout(r, 200)); } }
});
after(() => server?.kill());
const ask = (port, { host, body, ...o }) => new Promise((ok, no) => { const r = http.request({ host: '127.0.0.1', port, method: body ? 'POST' : 'GET', ...o, headers: { Host: host, ...(body ? { 'Content-Type': 'application/json', 'X-Dashboard': 'page', Origin: `http://${host}` } : {}) } }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => ok({ status: res.statusCode, text: t })); }); r.on('error', no); r.end(body && JSON.stringify(body)); });
const here = (route, body) => ask(PORT, { host: `localhost:${PORT}`, path: route, body }), there = (route, body, host = `${NAME}.onion`) => ask(door, { host, path: route, body });

test('it is made with a lock, on a door of its own, and its secrets stay out of the settings', { skip: windows }, async () => {
  const v = JSON.parse((await here('/api/onion', { on: true })).text);
  assert.equal(v.address, `${NAME}.onion`); assert.match(v.key, /^[a-z2-7]{52}$/);
  const add = /^ADD_ONION NEW:ED25519-V3 Flags=Detach,V3Auth Port=80,192\.168\.65\.254:(\d+) ClientAuthV3=([a-z2-7]{52})$/m.exec(readFileSync(log, 'utf8'));
  door = Number(add[1]); assert.notEqual(door, PORT); assert.notEqual(add[2], v.key);
  const settings = readFileSync(path.join(dir, 'data', 'config.json'), 'utf8');
  assert.ok(!settings.includes(v.key) && !settings.includes('c2VjcmV0'));
});
test('the dashboard opens there, and nothing there passes for this computer', { skip: windows }, async () => {
  assert.equal((await there('/')).status, 200); assert.equal((await there('/api/status')).status, 200);
  assert.equal((await there('/api/status', undefined, `localhost:${PORT}`)).status, 403);
  assert.equal((await ask(PORT, { host: `${NAME}.onion`, path: '/' })).status, 403);
  for (const p of ['/mcp', '/embed', '/connect']) assert.equal((await there(p)).status, 404, p);
  assert.equal((await there('/api/hello')).status, 403, 'the folder of the settings stays here'); assert.equal((await there('/api/quit', {})).status, 409, 'and only this computer stops it');
});
test('from there: no key to read, nothing deleted, no mainnet, and no way to change the address', { skip: windows }, async () => {
  assert.deepEqual(JSON.parse((await there('/api/onion')).text), { on: true });
  for (const [route, body] of [['/api/onion', { on: false }], ['/api/onion', { renew: true }], ['/api/act', { tool: 'start_node', args: { node: 'btc-mainnet' }, yes: true }], ['/api/act', { tool: 'delete_node_data', args: { node: 'btc-regtest' }, yes: true }], ['/api/tools/connect', { url: 'https://example.com' }]]) {
    const r = await there(route, body); assert.equal(r.status, 409, r.text); assert.match(r.text, /computer where the dashboard runs/);
  }
});
test('turned off, the door is shut', { skip: windows }, async () => {
  assert.deepEqual(JSON.parse((await here('/api/onion', { on: false })).text), { on: false, address: null, key: null });
  assert.match(readFileSync(log, 'utf8'), new RegExp(`DEL_ONION ${NAME}`));
  await assert.rejects(there('/'));
});
