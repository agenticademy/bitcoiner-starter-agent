// Tor as a node: how it starts, what its answers mean, and that it earns no points.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computer } from './helpers.js';
const { nodeById } = await import('../src/catalog.js');
const { envText, setNode } = await import('../src/config.js');
const { torState } = await import('../src/nodes.js');
const { nextStep } = await import('../src/advisor.js');
const { emptyBook } = await import('../src/score-rules.js');
const { scoreView, sight, usesTor } = await import('../src/score.js');
const { doors } = await import('../src/tor.js');
const tor = nodeById('tor');

test('it is only a client, never a relay or an exit, and an old choice of relay does nothing', () => {
  assert.deepEqual(Object.keys(tor.modes), ['private']);
  assert.match(envText({}), /^TOR_ARGS=--ClientOnly 1$/m);
  const env = envText({ tor: { mode: 'relay', relay_port: 9100 } });
  assert.match(env, /^TOR_ARGS=--ClientOnly 1$/m); assert.doesNotMatch(env, /9100|0\.0\.0\.0/);
});

const facts = { version: '0.4.9.18', 'status/bootstrap-phase': 'NOTICE BOOTSTRAP PROGRESS=100 TAG=done', 'network-liveness': 'up', uptime: '500', 'traffic/read': '10', 'traffic/written': '20' };
test('it is ready when Tor has joined its network', () => {
  assert.equal(torState(facts).state, 'ok');
  const early = { ...facts, 'status/bootstrap-phase': 'NOTICE BOOTSTRAP PROGRESS=45', uptime: '9' };
  assert.deepEqual([torState(early).state, /45%/.test(torState(early).note)], ['starting', true]);
  assert.equal(torState({ ...early, 'status/bootstrap-phase': 'WARN BOOTSTRAP PROGRESS=14 WARNING="refused"', uptime: '400' }).state, 'attention');
  assert.equal(torState({ ...facts, 'network-liveness': 'down' }).state, 'attention');
});
test('it earns no points', () => {
  const now = Date.now();
  assert.deepEqual(sight([{ id: 'tor', kind: 'tor', startedAt: now - 9e6, ...torState(facts) }], emptyBook(), now).up, []);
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
