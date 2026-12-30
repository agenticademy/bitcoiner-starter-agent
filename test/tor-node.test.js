// Tor as a node: how it starts in each mode, what its answers mean, and when it earns points.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computer } from './helpers.js';
const { nodeById, nodeArgs } = await import('../src/catalog.js');
const { envText, setNode } = await import('../src/config.js');
const { torState } = await import('../src/nodes.js');
const { nextStep } = await import('../src/advisor.js');
const { emptyBook } = await import('../src/score-rules.js');
const { scoreView, sight, usesTor } = await import('../src/score.js');
const { doors } = await import('../src/tor.js');
const tor = nodeById('tor'), HOUR = 3600_000;

test('it opens nothing to the internet until the user chooses a relay, and it is never an exit', () => {
  assert.match(envText({}), /^TOR_ARGS=--ClientOnly 1$/m); assert.match(envText({}), /^TOR_RELAY_HOST=127\.0\.0\.1$/m);
  // Settings of a relay stay out of the private mode.
  assert.deepEqual(nodeArgs(tor, { mode: 'private', relay_port: 9100, relay_contact: 'me@example.org' }), ['--ClientOnly', '1']);
  const env = envText({ tor: { mode: 'relay', relay_port: 9100 } });
  assert.match(env, /^TOR_ARGS=--ExitRelay 0 .*--ORPort 0\.0\.0\.0:9100/m); assert.match(env, /^TOR_RELAY_HOST=0\.0\.0\.0$/m); assert.match(env, /^TOR_RELAY_PORT=9100$/m);
  assert.match(env, /--RelayBandwidthRate 16MBits .*--AccountingMax 500GBytes/);
});

const facts = { version: '0.4.9.18', 'status/bootstrap-phase': 'NOTICE BOOTSTRAP PROGRESS=100 TAG=done', 'network-liveness': 'up', uptime: '500', 'traffic/read': '10', 'traffic/written': '20' };
const relay = { ...facts, fingerprint: 'AB', 'address/v4': '203.0.113.5', 'status/reachability-succeeded/or': '1', 'accounting/hibernating': 'awake', 'accounting/bytes': '5 9', 'accounting/interval-end': '2027-02-01 00:00:00' };
test('private mode is ready when Tor has joined its network', () => {
  assert.equal(torState(facts, false).state, 'ok');
  const early = { ...facts, 'status/bootstrap-phase': 'NOTICE BOOTSTRAP PROGRESS=45', uptime: '9' };
  assert.deepEqual([torState(early, false).state, /45%/.test(torState(early, false).note)], ['starting', true]);
  assert.equal(torState({ ...early, 'status/bootstrap-phase': 'WARN BOOTSTRAP PROGRESS=14 WARNING="refused"', uptime: '400' }, false).state, 'attention');
  assert.equal(torState({ ...facts, 'network-liveness': 'down' }, false).state, 'attention');
});
test('a relay is fine only when the internet reaches it', () => {
  const ok = torState(relay, true, 9001);
  assert.deepEqual([ok.state, ok.relay.reached, ok.relay.monthBytes], ['ok', true, 9]);
  assert.ok(!JSON.stringify(ok).includes('203.0.113.5')); // the address stays in the container
  const shut = torState({ ...relay, 'status/reachability-succeeded/or': '0' }, true, 9001);
  assert.equal(shut.state, 'attention'); assert.match(shut.note, /forward TCP port 9001/);
  // Tor says "reached" while it does not know its own address yet.
  const { 'address/v4': _, ...unknown } = relay; assert.equal(torState(unknown, true, 9001).relay.reached, false);
  assert.match(torState({ ...relay, 'accounting/hibernating': 'hard' }, true, 9001).note, /rests until 2027-02-01/);
});
test('it earns points only as a relay that is reached, from that moment on', () => {
  const now = Date.now(), n = (over) => [{ id: 'tor', kind: 'tor', startedAt: now - 9 * HOUR, ...over }], book = emptyBook();
  assert.deepEqual(sight(n(torState(facts, false)), book, now).up, []);
  assert.deepEqual(sight(n(torState({ ...relay, 'status/reachability-succeeded/or': '0' }, true, 9001)), book, now).up, []);
  const on = n(torState(relay, true, 9001));
  assert.deepEqual(sight(on, book, now).up, [{ id: 'tor', since: now }]);
  const was = { ...book, nodes: { tor: { start: now - 5 * HOUR, seen: now - 2 * HOUR, days: 0, best: 0, paid: null } } };
  assert.equal(sight(on, was, now).up[0].since, now - 5 * HOUR); // the dashboard was closed, the relay was not
  assert.equal(sight([{ ...on[0], startedAt: now - 600_000 }], was, now).up[0].since, now); // it was off for more than an hour
});
test('on arrival Tor comes as a first step, and says who still sees the address', () => {
  const s = nextStep(computer());
  assert.equal(s.id, 'first-node'); assert.deepEqual(s.first.args, { node: 'tor' }); assert.match(s.first.still.join(' '), /agenticademy\.org.*Docker Hub/);
  const after = nextStep(computer({ nodes: { tor: { state: 'ok' } } }));
  assert.equal(after.id, 'first-node'); assert.equal(after.first, undefined); assert.match(after.text, /^Tor is connected/);
});
test('starting Tor turns it on for the leaderboard, and its port is tried first', () => {
  assert.equal(usesTor(), false);
  setNode('tor', { started: true, port: 9060 });
  assert.equal(scoreView().tor, true); assert.equal(doors()[0], '127.0.0.1:9060');
});
