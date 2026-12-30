// Points and achievements: what earns, what does not, and what goes to the leaderboard.
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import http from 'node:http';
import { after, test } from 'node:test';
import { computer } from './helpers.js';

let answer = null; const heard = [];
const site = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  heard.push({ method: req.method, body, signature: req.headers['x-signature'], message: body && JSON.parse(body) });
  const [code, value] = answer(heard.at(-1)); res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value));
}).listen(0, '127.0.0.1');
await new Promise((ok) => site.once('listening', ok));
after(() => site.close());
process.env.BITCOINER_BOARD = `http://127.0.0.1:${site.address().port}/`;
const { DAY, HOUR, count, emptyBook } = await import('../src/score-rules.js');
const { board, join, leave, scoreView, sight, tick, track } = await import('../src/score.js');

const T0 = Date.UTC(2027, 0, 1), up = (...ids) => ({ up: ids.map((id) => ({ id, since: T0 })) });
test('a start pays, and then every whole day: 2 on mainnet and Nostr, 1 on test networks, 0 on regtest', () => {
  const pays = (id, days) => count(emptyBook(), up(id), T0 + days * DAY).points;
  assert.deepEqual(['btc-mainnet', 'lnd-mainnet', 'nostr-relay', 'btc-signet', 'lnd-testnet4', 'btc-regtest', 'lnd-regtest', 'nonsense'].map((id) => pays(id, 0)), [2, 2, 2, 1, 1, 0, 0, 0]);
  assert.equal(pays('btc-mainnet', 0.99), 2); assert.equal(pays('btc-mainnet', 1), 4); assert.equal(pays('btc-signet', 30.5), 31);
});
test('looking often or seldom gives the same points', () => {
  let often = emptyBook();
  for (let h = 0; h <= 240; h++) often = count(often, up('btc-signet', 'lnd-mainnet'), T0 + h * HOUR);
  assert.equal(often.points, count(emptyBook(), up('btc-signet', 'lnd-mainnet'), T0 + 240 * HOUR).points);
});
test('a full sync pays 10 once per network', () => {
  let b = count(emptyBook(), { synced: ['signet', 'regtest'] }, T0);
  b = count(b, { synced: ['signet', 'mainnet'] }, T0 + DAY);
  assert.equal(b.points, 20); assert.ok(b.badges.includes('sync'));
});
test('a stop starts the days again, a quick restart does not, and restarts never pay more than staying up', () => {
  const at = (b, since, now) => count(b, { up: [{ id: 'btc-mainnet', since }] }, now);
  const b = at(emptyBook(), T0, T0 + 3 * DAY);
  assert.equal(at(b, T0 + 3 * DAY + HOUR / 2, T0 + 4 * DAY).nodes['btc-mainnet'].days, 4, 'an update');
  const again = at(b, T0 + 3 * DAY + 5 * HOUR, T0 + 4 * DAY);
  assert.equal(again.nodes['btc-mainnet'].days, 0); assert.equal(again.nodes['btc-mainnet'].best, 3); assert.equal(again.points, b.points);
  let restless = emptyBook(), t = T0;
  while (t < T0 + 30 * DAY) { restless = at(restless, t, t + 60_000); restless = at(restless, t, t + 24.5 * HOUR); t += 26 * HOUR; }
  assert.ok(restless.points <= at(emptyBook(), T0, t).points, `${restless.points}`);
});
test('achievements stay once earned, and the three kinds have to be up together', () => {
  let b = count(emptyBook(), up('btc-signet', 'lnd-signet'), T0 + 8 * DAY);
  assert.ok(b.badges.includes('week') && !b.badges.includes('trio') && !b.badges.includes('mainnet'));
  b = count(b, up('btc-signet', 'lnd-signet', 'nostr-relay'), T0 + 8 * DAY);
  assert.ok(b.badges.includes('trio'));
  b = count(b, { up: [{ id: 'btc-signet', since: T0 + 20 * DAY }] }, T0 + 20 * DAY);
  assert.ok(b.badges.includes('week'));
});
test('only a node that answers counts, and its age comes from Docker, from itself, or from being watched', () => {
  const { nodes } = computer({ nodes: {
    'btc-mainnet': { state: 'starting', startedAt: T0 }, 'btc-signet': { state: 'syncing', startedAt: T0, blocks: 5 }, 'btc-testnet4': { state: 'ok', uptime: 100, blocks: 9 },
    'lnd-signet': { state: 'ok', connected: 'pi:8080', height: 1 }, 'lnd-mainnet': { state: 'attention', note: 'Nothing answers' }, 'btc-regtest': { state: 'ok', startedAt: T0, blocks: 9 } } });
  const now = T0 + DAY, seen = { nodes: { 'lnd-signet': { start: T0 + 5, seen: now - HOUR } } };
  assert.deepEqual(sight(nodes, seen, now), { up: [{ id: 'btc-signet', since: T0 }, { id: 'btc-testnet4', since: now - 100_000 }, { id: 'lnd-signet', since: T0 + 5 }], synced: ['testnet4'] });
});

const T1 = Date.now(), table = { total: 1, players: [{ rank: 1, name: 'Hal', points: 4, best: 1, badges: 2 }] };
const mine = computer({ nodes: { 'btc-mainnet': { state: 'ok', startedAt: T1 - DAY, blocks: 900_000 }, 'lnd-mainnet': { state: 'ok', startedAt: T1, height: 1, pubkey: '02secret', onchainSat: 1234567, alias: 'my-node' } } });
test('nothing goes out until the user joins', async () => {
  assert.deepEqual(track(mine, T1).map((a) => a.id), ['start', 'day', 'sync', 'mainnet']);
  assert.equal(scoreView(T1).points, 4 + 2 + 10);
  await tick(mine, T1);
  assert.equal(heard.length, 0);
});
test('joining sends which nodes are up and for how long, signed, and nothing else', async () => {
  answer = () => [200, { board: table, you: table.players[0] }];
  const b = await join('Hal', T1), { message, body, signature } = heard.at(-1);
  assert.equal(b.you.name, 'Hal'); assert.deepEqual(scoreView(T1).member, { name: 'Hal' });
  assert.deepEqual(Object.keys(message).sort(), ['at', 'do', 'id', 'name', 'synced', 'up', 'v']);
  assert.deepEqual(message.up, [{ id: 'btc-mainnet', for: DAY / 1000 }, { id: 'lnd-mainnet', for: 0 }]);
  assert.ok(verify(null, Buffer.from(body), createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: message.id }, format: 'jwk' }), Buffer.from(signature, 'base64url')));
  assert.doesNotMatch(body, /secret|1234567|my-node/);
});
test('it asks again only after five minutes, and by itself twice a day', async () => {
  const n = heard.length;
  assert.equal((await board({ refresh: true }, T1 + 60_000)).wait, 4 * 60_000); assert.equal(heard.length, n);
  await board({ refresh: true }, T1 + 6 * 60_000); assert.equal(heard.length, n + 1); assert.equal(heard.at(-1).message.do, 'in');
  await tick(mine, T1 + 7 * HOUR); assert.equal(heard.length, n + 1);
  await tick(mine, T1 + 13 * HOUR); assert.equal(heard.length, n + 2);
});
test('refusals are explained, and leaving forgets the key', async () => {
  answer = () => [409, { error: 'taken' }];
  await assert.rejects(join('Hal', T1 + DAY), /already has that name/);
  answer = () => [200, { board: { total: 0, players: [] }, you: null }];
  await leave(T1 + DAY); assert.equal(scoreView(T1 + DAY).member, null);
  assert.equal(scoreView(T1 + DAY).points, 16, 'the points here stay');
});
