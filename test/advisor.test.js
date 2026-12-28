import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computer } from './helpers.js';
const { brief, dockerGuide, nextStep, plan, planText } = await import('../src/advisor.js');
const ids = (p) => p.run.map((r) => `${r.id}:${r.mode}`);

test('a small drive gets the small modes, and a drive size to buy', () => {
  const p = plan(computer({ freeGB: 80, totalGB: 256 }), { goals: ['sovereign'] });
  assert.deepEqual(ids(p), ['btc-mainnet:pruned']);
  assert.equal(p.storage.driveGB, 2000);
});
test('adding a drive makes room for the full node', () => {
  assert.deepEqual(ids(plan(computer({ freeGB: 80 }), { goals: ['sovereign'], extraGB: 2000 })), ['btc-mainnet:full']);
});
test('the order of the goals decides who gets the space', () => {
  const small = computer({ freeGB: 62, totalGB: 256 });
  assert.ok(ids(plan(small, { goals: ['ordinals', 'sovereign'] })).includes('ord-testnet4:runes'));
  assert.ok(!ids(plan(small, { goals: ['ordinals', 'sovereign'] })).includes('btc-mainnet:pruned'));
  assert.deepEqual(ids(plan(small, { goals: ['sovereign', 'ordinals'] })), ['btc-mainnet:pruned']);
});
test('ord is never planned over a pruned node', () => {
  for (let freeGB = 5; freeGB < 200; freeGB += 5) {
    const got = ids(plan(computer({ freeGB }), { goals: ['ordinals'] }));
    assert.ok(!got.some((x) => x.startsWith('ord')) || got.includes('btc-testnet4:full'), `${freeGB} GB: ${got}`);
  }
});
test('what still has to download is not counted as free', () => {
  const p = plan(computer({ freeGB: 60, totalGB: 256, nodes: { 'btc-signet': { state: 'syncing', hasData: true, mode: 'full', sizeGB: 30, diskBytes: 2e9 } } }), { goals: ['sovereign'] });
  assert.deepEqual(ids(p), []);
});
test('the plan never uses more than the space left', () => {
  for (let freeGB = 0; freeGB < 3000; freeGB += 37) { const p = plan(computer({ freeGB, totalGB: 4000, memGB: 64 })); assert.ok(p.totalGB <= Math.max(freeGB - p.keepFreeGB, 0) + 0.1, `${freeGB}`); }
});
test('a big external drive on exFAT comes with a warning', () => {
  const t = planText(plan(computer({ freeGB: 50, drives: [{ mount: '/Volumes/BIG', fs: 'exfat', free: 1900e9, total: 2000e9, external: true }] }), { goals: ['sovereign'] }));
  assert.match(t, /\/Volumes\/BIG/); assert.match(t, /exfat, which is not safe/);
});
test('the next step follows the state of the computer', () => {
  assert.equal(nextStep(computer({ docker: 'missing' })).id, 'install-docker');
  assert.equal(nextStep(computer({ docker: 'stopped' })).action.do, 'open_docker');
  assert.equal(nextStep(computer()).id, 'first-node');
  assert.equal(nextStep(computer({ nodes: { 'btc-regtest': { state: 'ok', blocks: 0 } } })).id, 'mine');
  assert.equal(nextStep(computer({ nodes: { 'btc-signet': { state: 'error', note: 'x' } } })).id, 'fix-btc-signet');
  assert.match(nextStep(computer({ nodes: { 'lnd-mainnet': { state: 'wallet', wallet: 'NON_EXISTING' } } })).command, /create$/);
});
test('Docker guides pick the right download', () => {
  assert.match(dockerGuide({ platform: 'darwin', appleSilicon: true }).button.url, /mac\/main\/arm64/);
  assert.match(dockerGuide({ platform: 'darwin', appleSilicon: false }).button.url, /mac\/main\/amd64/);
  assert.match(dockerGuide({ platform: 'win32', arch: 'x64' }).button.url, /win\/main\/amd64/);
});
test('the brief sends a model to the node for a Lightning balance', () => {
  const snap = computer({});
  Object.assign(snap.nodes.find((n) => n.id === 'lnd-regtest'), { state: 'ok', height: 200, channels: 0, onchainSat: 5000 });
  const line = brief(snap).split('\n').find((l) => l.startsWith('- lnd-regtest'));
  assert.match(line, /walletbalance/); assert.doesNotMatch(line, /5000/);
});
test('the brief for a model is short and names what is off', () => {
  const b = brief(computer({ docker: 'missing' }));
  assert.match(b, /NOT INSTALLED/); assert.match(b, /never started: .*btc-mainnet/); assert.ok(b.length < 1500);
});
