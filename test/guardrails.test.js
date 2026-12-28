// Money and keys: what no model may do, whatever it says or is told.
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './helpers.js';
const { TOOLS, prepare, runTool } = await import('../src/agent/tools.js');
const { findSecret, redact } = await import('../src/agent/secrets.js');
const { RPC, riskFor } = await import('../src/rpc/index.js');
const { nodeArgs, nodeById } = await import('../src/catalog.js');

const SPEND_OR_KEYS = /send|pay(?!req)|transfer|sweep|bump|fund|sign|priv|seed|mnemonic|macaroon(?!ids)|backup|wallet(?!s|dir|balance)|unlock|passphrase|openchannel|closechannel|closeall|abandon|import|addinvoice|newaddress|keys|descriptors/i;
test('every method that can spend or show a key is out of reach on every network', async () => {
  let refused = 0;
  for (const kind of ['bitcoin', 'lightning']) for (const m of RPC[kind].methods) {
    if (!SPEND_OR_KEYS.test(m.name) || ['queryroutes', 'gettxspendingprevout'].includes(m.name)) continue;
    assert.equal(riskFor(kind, m.name), 'user', m.name);
    for (const network of ['mainnet', 'signet', 'testnet4', 'regtest']) {
      const r = await runTool('call_method', { node: `${kind === 'bitcoin' ? 'btc' : 'lnd'}-${network}`, method: m.name, params: [] });
      assert.match(r.text, /^REFUSED/, `${m.name} on ${network}`);
      if (network === 'mainnet') assert.ok(!r.text.includes('docker exec'), 'no ready-made command for real money');
    }
    refused += 1;
  }
  assert.ok(refused > 60, `${refused} methods checked`);
});
test('no approval makes a refused method run', async () => assert.equal((await prepare('call_method', { node: 'lnd-mainnet', method: 'sendcoins' })).ask, null));
test('a model may never delete the mainnet wallet, and a person may', async () => {
  assert.match((await prepare('delete_node_data', { node: 'lnd-mainnet' })).error, /REFUSED/);
  assert.doesNotMatch((await prepare('delete_node_data', { node: 'lnd-mainnet' }, { person: true })).error || '', /REFUSED/);
});
test('mainnet Bitcoin runs with no wallet', () => {
  const compose = readFileSync(new URL('../docker/compose.yml', import.meta.url), 'utf8');
  assert.match(/btc-mainnet:[\s\S]+?volumes/.exec(compose)[0], /-chain=main -disablewallet=1/);
  assert.ok(!nodeArgs(nodeById('btc-mainnet')).some((a) => /wallet/.test(a)));
});
test('no tool takes a password, seed or destination, except the one that builds a transaction for the user to sign', () => {
  for (const t of TOOLS.filter((x) => x.name !== 'build_transaction')) assert.ok(!Object.keys(t.input.shape).some((k) => /pass|seed|key|address|amount|invoice/.test(k)), t.name);
});

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function wif() { // a throwaway key made here
  const body = Buffer.concat([Buffer.from([0x80]), randomBytes(32), Buffer.from([1])]), h = (b) => createHash('sha256').update(b).digest();
  let n = BigInt(`0x${Buffer.concat([body, h(h(body)).subarray(0, 4)]).toString('hex')}`), s = '';
  while (n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  return s;
}
const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
test('secret keys are spotted before a model sees them', () => {
  const numbered = SEED.split(' ').map((w, i) => `${i + 1}. ${w}`).join('\n');
  for (const s of [`my words: ${SEED}`, numbered, SEED.toUpperCase(), wif(), `xprv${'9'.repeat(107)}`, `nsec1${'q'.repeat(58)}`, `0201036c6e64${'ab'.repeat(40)}`]) assert.ok(findSecret(s), s.slice(0, 30));
  assert.equal(redact(`here: ${SEED}. Thanks`), 'here: [hidden: the secret words of a wallet]. Thanks');
  assert.ok(!redact(`key ${wif()}`).match(/[KL][1-9A-HJ-NP-Za-km-z]{51}/));
});
test('ordinary text is left alone', () => {
  for (const s of ['What can this computer run, and what should I start first?', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', '4590eb1940a939a0b922e58e1f050742fb943ea5ee389ca2724e552ab642202a', 'Arrancá la red de práctica y contame qué hace cada nodo cuando termina de sincronizar con los demás', readFileSync(new URL('../README.md', import.meta.url), 'utf8'), JSON.stringify(RPC), `K${'a'.repeat(51)}`]) { assert.equal(findSecret(s), null, s.slice(0, 40)); assert.equal(redact(s), s); }
});
test('a call that carries a secret is refused', async () => assert.match((await prepare('find_method', { kind: 'bitcoin', search: SEED })).error, /REFUSED/));
