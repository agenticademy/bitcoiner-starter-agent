// "Find my nodes": reading what runs, and an ssh that is only a script here.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import './helpers.js';

const windows = process.platform === 'win32', dir = mkdtempSync(path.join(os.tmpdir(), 'finder-'));
const fake = path.join(dir, 'ssh'), told = path.join(dir, 'told');
process.env.BITCOINER_SSH = fake;
const { argsOf, connectFound, connectNew, findNodes, lookAgain, options, settings, wanted } = await import('../src/finder.js');
const { connectionOf, disconnectNode } = await import('../src/connected.js');
const { closeTunnels, hostName, readFiles } = await import('../src/other.js');
const { nodeById } = await import('../src/catalog.js');
const { callMethod } = await import('../src/rpc/index.js');
const { snapshot } = await import('../src/nodes.js');
const { brief } = await import('../src/advisor.js');

test('what runs is read from its command line, also with a space in a path', () => {
  assert.deepEqual(argsOf('/opt/bin/bitcoind -conf=/a/b.conf -datadir=/Volumes/My Disk/btc -server'), ['/opt/bin/bitcoind', '-conf=/a/b.conf', '-datadir=/Volumes/My Disk/btc', '-server']);
  assert.deepEqual(options(['lnd', '--lnddir', '/x', '--bitcoin.signet', '--restlisten=0.0.0.0:8080']), { lnddir: '/x', 'bitcoin.signet': '1', restlisten: '0.0.0.0:8080' });
  const c = settings('# hi\nsignet=1\nrpcport=1\n[signet]\nrpcport = 38000 # mine\nrpccookiefile=/c/k\n');
  assert.equal(c[''].signet, '1'); assert.equal(c.signet.rpcport, '38000'); assert.equal(c.signet.rpccookiefile, '/c/k');
});
test('only a plain host name gets to ssh, and only plain paths to the other computer', async () => {
  for (const ok of ['mini', 'ana@mac-mini.local', 'ssh ana@10.0.0.5']) assert.ok(hostName(ok));
  for (const no of ['', '-oProxyCommand=x', 'a b', 'a;b', 'a$(b)', 'a@-b', '`x`', "a'b", 'a\nb', 'ssh://a']) assert.throws(() => hostName(no), /after ssh/, no);
  await assert.rejects(readFiles('mini', [{ path: '/a\n/b' }]), /not valid/);
  await assert.rejects(readFiles('mini', [{ path: '/a', container: '-x' }]), /not valid/);
});

// The other computer: a Bitcoin node, two ord servers and a relay, all behind one small web server.
let server, port, cookie = 'first';
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url === '/status') return res.end(JSON.stringify({ chain: 'testnet4', height: 7, inscriptions: 1, runes: 0 }));
    if (/nostr/.test(req.headers.accept || '')) return res.end(JSON.stringify({ name: 'r', supported_nips: [1, 11], software: 'https://x/strfry.git', version: '1' }));
    if (req.headers.authorization !== `Basic ${Buffer.from(`__cookie__:${cookie}`).toString('base64')}`) { res.writeHead(401); return res.end(); }
    const { method } = JSON.parse(body);
    return res.end(JSON.stringify({ result: { getblockchaininfo: { chain: 'signet', blocks: 5, headers: 5 }, getblockcount: 5 }[method] ?? {}, error: null }));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  port = server.address().port;
  // Plays ssh: writes down what it was given, lists programs, reads cookies, and carries -L with node.
  writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs'), net = require('net'), a = process.argv.slice(2), dash = a.indexOf('--');
fs.appendFileSync(${JSON.stringify(told)}, JSON.stringify(a.slice(dash)) + '\\n');
const l = a.indexOf('-L');
if (a[dash + 1] === 'ana@closed') { console.error('ana@closed: Permission denied (publickey).'); process.exit(255); }
if (l > 0) { const [h, p, th, tp] = a[l + 1].split(':'); net.createServer((s) => { const t = net.connect(tp, th); s.pipe(t).pipe(s); s.on('error', () => {}); t.on('error', () => s.destroy()); }).listen(p, h, () => console.log('ready')); process.stdin.on('end', () => process.exit()).resume(); }
else { let i = ''; process.stdin.on('data', (d) => { i += d; }).on('end', () => {
  if (i.trim()) { const w = i.split('\\n'); for (let n = 0; n + 1 < w.length; n += 2) console.log('f' + (/signet.cookie$/.test(w[n + 1]) ? fs.readFileSync(${JSON.stringify(path.join(dir, 'cookie'))}).toString('hex') : /b.conf$/.test(w[n + 1]) ? Buffer.from('signet=1\\n[signet]\\nrpcport=${port}\\nrpccookiefile=/h/signet.cookie').toString('hex') : '')); }
  else console.log('home /h\\nsystem Darwin\\nprogram 11 /opt/bitcoind -conf=/h/b.conf\\nprogram 12 /opt/ord --testnet4 server\\nprogram 13 strfry relay\\nprogram 14 /opt/lnd\\nlisten p11\\nlisten n127.0.0.1:${port}\\nlisten p12\\nlisten n*:${port}\\nlisten p13\\nlisten n127.0.0.1:${port}');
}); }
`);
  chmodSync(fake, 0o755);
  writeFileSync(path.join(dir, 'cookie'), '__cookie__:first');
});
after(() => { closeTunnels(); server.close(); });

test('one search finds them all, and one press connects them, to look at', { skip: windows }, async () => {
  const r = await findNodes('ana@mini');
  assert.deepEqual(r.nodes.map((n) => [n.node, n.state]), [['btc-signet', 'free'], ['ord-testnet4', 'free'], ['nostr-relay', 'free']]);
  assert.match(r.missed[0].why, /readonly\.macaroon/);
  assert.doesNotMatch(JSON.stringify(r), /cookie__|"secret"|\/h\//);
  assert.throws(() => connectFound('another'), /old/);
  assert.deepEqual(connectFound(r.id), ['btc-signet', 'ord-testnet4', 'nostr-relay']);
  const s = Object.fromEntries((await snapshot(0)).nodes.map((n) => [n.id, n]));
  assert.equal(s['btc-signet'].connected, `mini, port ${port}`);
  assert.equal(s['ord-testnet4'].state, 'ok'); assert.equal(s['nostr-relay'].name, 'r');
  assert.doesNotMatch(JSON.stringify(s), /ana@|\/h\/|first/); // a model sees this
  // The commands are the same for every computer: the host is one argument, and no path is in them.
  const { readFileSync } = await import('node:fs');
  for (const l of readFileSync(told, 'utf8').trim().split('\n').map((x) => JSON.parse(x))) { assert.equal(l[1], 'ana@mini'); assert.equal(l.length, 3); assert.doesNotMatch(l[2], /\/h\/|signet\.cookie|macaroon/); }
  assert.deepEqual((await findNodes('ana@mini')).nodes.map((n) => n.state), ['connected', 'connected', 'connected']);
});
test('a node that restarted has a new cookie, and it is read again', { skip: windows }, async () => {
  assert.equal(await callMethod('btc-signet', 'getblockcount'), 5);
  cookie = 'second'; writeFileSync(path.join(dir, 'cookie'), '__cookie__:second');
  assert.equal(await callMethod('btc-signet', 'getblockcount'), 5);
  for (const id of ['btc-signet', 'ord-testnet4', 'nostr-relay']) { disconnectNode(nodeById(id)); assert.equal(connectionOf(id), null); }
});
test('a node that starts later on a computer they chose connects by itself, unless they took it off', { skip: windows }, async () => {
  const none = async () => [], later = (n) => ({ now: Date.now() + n * 3600_000 });
  assert.deepEqual(await connectNew(none, later(1)), [], 'not before a yes');
  lookAgain('ana@mini', true);
  wanted('nostr-relay', false, 'ana@mini');
  assert.deepEqual(await connectNew(async () => ['ord-testnet4'], later(2)), ['btc-signet'], 'not the one taken off, nor a card in use');
  assert.deepEqual(await connectNew(none, later(2)), [], 'not again so soon');
  assert.equal(connectionOf('btc-signet').ssh, 'ana@mini');
  const { readFileSync } = await import('node:fs'), { DATA } = await import('../src/paths.js');
  assert.match(brief(await snapshot(0)), /btc-signet: .*runs elsewhere/, 'the agent knows about it');
  assert.doesNotMatch(readFileSync(path.join(DATA, 'config.json'), 'utf8'), /__cookie__:/, 'no credential beside the address');
  lookAgain('ana@mini', false); disconnectNode(nodeById('btc-signet'));
  assert.deepEqual(await connectNew(none, later(4)), [], 'not after they stop it');
});
test('a computer that does not let us in says what to do', { skip: windows }, async () => {
  await assert.rejects(findNodes('ana@closed'), /ssh-copy-id ana@closed/);
  await assert.rejects(findNodes('ana@closed'), { command: 'ssh-copy-id ana@closed' }, 'the page offers it to copy');
  assert.ok(existsSync(told));
});
