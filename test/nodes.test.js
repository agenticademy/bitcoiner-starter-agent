import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { test } from 'node:test';
import './helpers.js';
const { NODES, nodeArgs, modeSizeGB, nodeById } = await import('../src/catalog.js');
const { envText } = await import('../src/config.js');
const { riskOf } = await import('../src/rpc/risk.js');
const { RPC, searchMethods, terminalCommand, readable } = await import('../src/rpc/index.js');
const { changeNode, explainFailure, walletWait } = await import('../src/nodes.js');
const compose = readFileSync(new URL('../docker/compose.yml', import.meta.url), 'utf8');

test('every node is a service in compose.yml, with the same defaults', () => {
  for (const n of NODES) {
    assert.match(compose, new RegExp(`^  ${n.id}:`, 'm'), n.id);
    const port = new RegExp(`\\$\\{${n.env}_PORT:-(\\d+)\\}:(\\d+)`).exec(compose);
    assert.deepEqual([Number(port[1]), Number(port[2])], [n.port, n.innerPort], n.id);
    const def = new RegExp(`\\$\\{${n.env}_ARGS:-([^}]*)\\}`).exec(compose);
    if (def) assert.equal(def[1], nodeArgs(n).join(' '), n.id);
  }
});
test('no two nodes share a port', () => {
  const ports = NODES.flatMap((n) => [n.port, ...Object.values(n.extraPorts || {})]);
  assert.equal(new Set(ports).size, ports.length);
});
test('compose publishes every port on this computer only, except the one of a Tor relay that the user chose', () => {
  for (const m of compose.matchAll(/^\s+ports: \[(.+)\]$/gm)) for (const p of m[1].split(', ')) if (!p.startsWith('"${TOR_RELAY_HOST:-127.0.0.1}:')) assert.match(p, /^"127\.0\.0\.1:/);
  assert.equal(compose.split('TOR_RELAY_HOST').length, 2);
});
test('modes and settings become arguments', () => {
  const btc = nodeById('btc-signet');
  assert.deepEqual(nodeArgs(btc, { mode: 'pruned', prune_gb: 5, dbcache: 4000 }), ['-prune=5000', '-dbcache=4000']);
  assert.ok(!nodeArgs(btc, { mode: 'full', prune_gb: 5 }).some((a) => a.startsWith('-prune')));
  assert.equal(modeSizeGB(btc, 'pruned', { prune_gb: 12 }), 18);
  assert.match(envText({ 'btc-signet': { port: 39000 } }), /^BTC_SIGNET_PORT=39000$/m);
});
test('the agent can never call a method that touches keys or coins', () => {
  for (const m of ['sendtoaddress', 'sendall', 'send', 'dumpprivkey', 'listdescriptors', 'gethdkeys', 'importdescriptors', 'walletpassphrase', 'signrawtransactionwithkey', 'sendrawtransaction', 'stop', 'getnewaddress', 'dumptxoutset']) assert.equal(riskOf('bitcoin', m), 'user', m);
  for (const m of ['sendcoins', 'payinvoice', 'openchannel', 'closechannel', 'closeallchannels', 'unlock', 'create', 'bakemacaroon', 'printmacaroon', 'exportchanbackup', 'wallet', 'stop']) assert.equal(riskOf('lightning', m), 'user', m);
  assert.equal(riskOf('bitcoin', 'something_new'), 'user');
  assert.equal(riskOf('bitcoin', 'getblockchaininfo'), 'read');
  assert.equal(riskOf('bitcoin', 'setban'), 'change');
});
test('the method lists match the software and are searchable', () => {
  assert.ok(RPC.bitcoin.methods.length > 140 && RPC.lightning.methods.length > 80);
  assert.equal(searchMethods('bitcoin', 'fee estimate')[0].name, 'estimatesmartfee');
  assert.equal(searchMethods('lightning', 'listchannels')[0].name, 'listchannels');
});
test('terminal commands quote what a shell would change', () => {
  assert.equal(terminalCommand(nodeById('btc-mainnet'), 'sendtoaddress', ['bc1qx', "a'; rm -rf ~"]), `docker exec -it -u bitcoin bitcoiner-btc-mainnet-1 bitcoin-cli -chain=main sendtoaddress bc1qx 'a'\\''; rm -rf ~'`);
});
test('known failures are explained', () => {
  assert.match(explainFailure('Error: Disk space is too low!').cause, /disk space/);
  assert.match(explainFailure('Bind for 127.0.0.1:8332 failed: port is already allocated').fix, /port/);
  assert.equal(explainFailure('UpdateTip: new best=000'), null);
});

test('the cache cannot take more than half the memory', { skip: totalmem() >= 32e9 }, () => assert.rejects(changeNode('btc-signet', 'dbcache', 16000), /half its memory/));

test('only a mainnet Lightning node ever asks for a wallet and its 24 words', () => {
  for (const id of ['lnd-regtest', 'lnd-signet', 'lnd-testnet4']) for (const w of ['NON_EXISTING', 'LOCKED']) { const s = walletWait(nodeById(id), w); assert.equal(s.state, 'starting'); assert.doesNotMatch(s.note, /24 words|password/); }
  assert.match(walletWait(nodeById('lnd-mainnet'), 'NON_EXISTING').note, /24 words/);
  assert.match(walletWait(nodeById('lnd-mainnet'), 'LOCKED').note, /password/);
  assert.equal(walletWait(nodeById('lnd-regtest'), 'RPC_ACTIVE'), null);
  assert.equal(walletWait(nodeById('lnd-mainnet'), 'LOCKED', true).state, 'attention');
});

test('a model gets amounts in sats and fee rates in sats per vbyte, and never converts them', () => {
  const r = (m, v) => readable('bitcoin', m, v);
  assert.equal(r('estimatesmartfee', { feerate: 0.000001, blocks: 6 }).feerate, '0.000001 BTC per kvB = 0.1 sats per vbyte');
  assert.equal(r('estimatesmartfee', { feerate: 0.00012345 }).feerate, '0.00012345 BTC per kvB = 12.345 sats per vbyte');
  assert.deepEqual(r('getmempoolinfo', { size: 3, mempoolminfee: 1e-6, minrelaytxfee: 0.00001, total_fee: 0.5 }), { size: 3, mempoolminfee: '0.000001 BTC per kvB = 0.1 sats per vbyte', minrelaytxfee: '0.00001 BTC per kvB = 1 sats per vbyte', total_fee: '0.5 BTC = 50,000,000 sats' });
  assert.equal(r('getnetworkinfo', { relayfee: 0.00000100, incrementalfee: 0.000001 }).relayfee, '0.000001 BTC per kvB = 0.1 sats per vbyte');
  assert.deepEqual(r('getmempoolentry', { vsize: 141, fees: { base: 0.00000282 } }), { vsize: 141, fees: { base: '0.00000282 BTC = 282 sats' } });
  assert.deepEqual(r('gettxout', { value: 50, coinbase: true, confirmations: 7 }), { value: '50 BTC = 5,000,000,000 sats', coinbase: true, confirmations: 7 });
  assert.deepEqual(r('getblockstats', { avgfee: 282 }), { avgfee: 282 }); assert.equal(r('getblockcount', 5), 5);
});

test('people find a method with their own words', () => {
  for (const [q, name] of [['minimum fee rate mempool', 'getmempoolinfo'], ['fee estimate', 'estimatesmartfee'], ['balance of an address', 'scantxoutset'], ['connected peers', 'getpeerinfo'], ['sync progress', 'getblockchaininfo']]) assert.ok(searchMethods('bitcoin', q).slice(0, 3).some((m) => m.name === name), `${q}: ${searchMethods('bitcoin', q).slice(0, 5).map((m) => m.name)}`);
});
