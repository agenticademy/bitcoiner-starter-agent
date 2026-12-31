// The Fedimint, Cashu and Ark nodes: what they may touch, what starts with them, and who may start them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { computer } from './helpers.js';
const { ALL_NODES, KINDS, NODES, TUNING, needsOf, nodeArgs, nodeById, tunes } = await import('../src/catalog.js');
const { GRANTS, borrows, joinCommunity } = await import('../src/ecash.js');
const { envText } = await import('../src/config.js');
const { changeNode, checkStart } = await import('../src/nodes.js');
const { RPC, riskFor, terminalCommand } = await import('../src/rpc/index.js');
const { prepare } = await import('../src/agent/tools.js');
const { weightOf } = await import('../src/score-rules.js');
const { payRisks, startRisks } = await import('../src/realmoney.js');
const compose = readFileSync(new URL('../docker/compose.yml', import.meta.url), 'utf8');
const service = (id) => compose.split(new RegExp(`^  ${id}:$`, 'm'))[1].split(/^  [a-z#]/m)[0];
const NEW = ['federation', 'gateway', 'cashu', 'ark'];

test('the credential LND gives cannot spend on-chain, open channels, sign or make another', () => {
  for (const [kind, grants] of Object.entries(GRANTS)) for (const g of grants.split(' ')) assert.ok(['info:read', 'invoices:read', 'invoices:write', 'offchain:read', 'offchain:write', 'onchain:read'].includes(g), `${kind} ${g}`);
  const keys = ALL_NODES.filter(borrows).map((n) => n.key);
  assert.ok(keys.every((k) => k > 0)); assert.equal(new Set(keys).size, keys.length); // 0 is LND's own, and shared ones could not be taken back apart
});
test('no container gets the data of LND, and none holds a password', () => {
  for (const n of ALL_NODES.filter((x) => NEW.includes(x.kind))) {
    const s = service(n.id); assert.doesNotMatch(s, /"lnd-[a-z0-9]+:/, n.id); assert.doesNotMatch(s, /password|secret|mnemonic/i, n.id);
  }
});
test('the practice network has them only for our own test, and mainnet has only the gateway', () => {
  const seen = NODES.filter((n) => NEW.includes(n.kind)).map((n) => n.id).sort();
  assert.deepEqual(seen, ['ark-signet', 'cashu-signet', 'federation-signet', 'gateway-mainnet', 'gateway-signet']);
});
test('a gateway on signet brings its Lightning node and its practice community', () => {
  assert.deepEqual(needsOf(nodeById('gateway-signet')), ['lnd-signet', 'federation-signet']);
  assert.deepEqual(needsOf(nodeById('gateway-mainnet')), ['lnd-mainnet']);
  assert.deepEqual(needsOf(nodeById('ark-signet')), ['btc-signet']);
});
test('the mainnet gateway always has a cap', async () => {
  const n = nodeById('gateway-mainnet');
  assert.deepEqual(nodeArgs(n), ['--cap', '100000']);
  assert.match(envText({ 'gateway-mainnet': { cap_sat: 25000 } }), /^GATEWAY_MAINNET_ARGS=--cap 25000$/m);
  assert.match(service('gateway-mainnet'), /GATEWAY_MAINNET_ARGS:---cap 100000/);
  assert.equal(tunes(TUNING.cap_sat, nodeById('gateway-signet')), false);
  for (const v of [0, -1, 1e9, 'none', 10000.5]) await assert.rejects(changeNode('gateway-mainnet', 'cap_sat', v), /whole number/);
  assert.match(readFileSync(new URL('../docker/fedimint/gateway.sh', import.meta.url), 'utf8'), /On mainnet the gateway runs only with a cap/);
});
test('the mainnet gateway starts only beside a Lightning node that is open and under the cap', async () => {
  const at = (lnd) => computer({ nodes: { 'lnd-mainnet': lnd } });
  await assert.rejects(checkStart('gateway-mainnet', undefined, at({ state: 'off' })), /Start lnd-mainnet first/);
  await assert.rejects(checkStart('gateway-mainnet', undefined, at({ state: 'wallet', container: 'running' })), /open its wallet/);
  await assert.rejects(checkStart('gateway-mainnet', undefined, at({ state: 'ok', container: 'running', localSat: 100001 })), /100,001 sats, and the cap/);
  const plan = await checkStart('gateway-mainnet', undefined, at({ state: 'ok', container: 'running', localSat: 100000 }));
  assert.deepEqual(plan.list.map((x) => x.node.id), ['gateway-mainnet']); // it never starts or restarts the wallet with real money
});
test('no model starts, changes or deletes the mainnet gateway, not even with a yes', async () => {
  for (const [tool, args] of [['start_node', {}], ['restart_node', {}], ['change_node', { setting: 'cap_sat', value: 10000000 }], ['delete_node_data', {}]]) assert.match((await prepare(tool, { node: 'gateway-mainnet', ...args })).error, /^REFUSED: gateway-mainnet pays with real money/, tool);
  assert.match(startRisks([nodeById('gateway-mainnet')]).join(' '), /without asking you/); assert.ok(payRisks(nodeById('gateway-mainnet')).length > 3);
});
test('what moves ecash or shows a key is only for the person', () => {
  for (const [kind, names] of Object.entries({ gateway: ['connect-fed', 'leave-fed', 'cfg', 'ecash pegin', 'ecash pegout', 'seed', 'stop'], federation: ['print-secret', 'module lnv2 send', 'join'], ark: ['get-mnemonic', 'rpc trigger-round'], cashu: ['mint', 'melt', 'swap'] })) for (const m of names) assert.equal(riskFor(kind, m), 'user', `${kind} ${m}`);
  for (const kind of NEW) for (const m of RPC[kind].methods) if (/secret|seed|mnemonic|peg|send/.test(m.name)) assert.equal(riskFor(kind, m.name), 'user', m.name);
  assert.equal(terminalCommand(nodeById('gateway-signet'), 'seed'), 'docker exec -it bitcoiner-gateway-signet-1 bash /cli.sh seed');
});
test('an invite code is checked before anything runs', async () => {
  for (const bad of ['', 'fed1', 'lnbc1xyz', 'fed11abc; rm x', '--help', `fed11${'b'.repeat(40)}`]) await assert.rejects(joinCommunity(nodeById('gateway-signet'), bad), /starts with fed1/, bad);
});
test('points: 1 a day on signet, none for a mainnet gateway or the practice community', () => {
  for (const id of ['gateway-signet', 'cashu-signet', 'ark-signet']) assert.equal(weightOf(id), 1, id);
  for (const id of ['gateway-mainnet', 'federation-signet', 'cashu-mainnet', 'ark-mainnet', 'gateway-regtest']) assert.equal(weightOf(id), 0, id);
});
test('only nodes that can be looked at from outside can be connected', () => {
  for (const kind of NEW) assert.ok(!KINDS[kind].own, kind);
  for (const kind of ['bitcoin', 'lightning', 'ord', 'nostr']) assert.ok(KINDS[kind].own, kind);
});
