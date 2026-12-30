// The leaderboard through Tor: a small SOCKS5 door stands in for Tor.
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { after, test } from 'node:test';
import './helpers.js';

const asked = []; let refuse = 0, status = 200, direct = 0;
const site = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  if (!asked.some((a) => a.port === req.socket.remotePort)) direct++;
  if (req.url === '/moved') { res.writeHead(301, { Location: 'http://elsewhere.invalid/api' }); return res.end(); }
  res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(status === 200 ? JSON.stringify({ total: 0, players: [], got: body }) : '<html>');
}).listen(0, '127.0.0.1');
const tor = net.createServer((s) => {
  s.on('error', () => {});
  s.once('data', () => {
    s.write(Buffer.from([5, 0]));
    s.once('data', (b) => {
      const host = b.subarray(5, 5 + b[4]).toString();
      if (refuse) return s.end(Buffer.from([5, refuse, 0, 1, 0, 0, 0, 0, 0, 0]));
      const out = net.connect(site.address().port, '127.0.0.1', () => {
        asked.push({ host, kind: b[3], port: out.localPort });
        // In pieces, as a network may give it.
        s.write(Buffer.from([5, 0, 0])); setTimeout(() => { s.write(Buffer.from([1, 0, 0, 0, 0, 0, 0])); s.pipe(out).pipe(s); }, 5);
      });
      out.on('error', () => s.destroy());
    });
  });
}).listen(0, '127.0.0.1');
await Promise.all([site, tor].map((s) => new Promise((ok) => (s.listening ? ok() : s.once('listening', ok)))));
after(() => { site.close(); site.closeAllConnections(); tor.close(); });
process.env.BITCOINER_TOR = `127.0.0.1:${tor.address().port}`;
process.env.BITCOINER_BOARD = 'http://leaderboard.invalid/api';
const { overTor, NO_TOR } = await import('../src/tor.js');
const { board, scoreView, useTor } = await import('../src/score.js');

test('the site name goes to Tor as a name, and the answer comes back', async () => {
  const r = await overTor('http://leaderboard.invalid/api', { method: 'POST', body: '{"é":1}' });
  assert.equal((await r.json()).got, '{"é":1}'); assert.deepEqual([asked[0].host, asked[0].kind], ['leaderboard.invalid', 3]);
});
test('a page that moved is followed through Tor too', async () => {
  assert.equal((await overTor('http://leaderboard.invalid/moved')).status, 200);
  assert.equal(asked.at(-1).host, 'elsewhere.invalid'); assert.equal(direct, 0);
});
test('once chosen, the leaderboard is asked only through Tor', async () => {
  assert.equal(scoreView().tor, false);
  await useTor(true); assert.equal(scoreView().tor, true);
  const n = asked.length; await board(); assert.equal(asked.length, n + 1); assert.equal(direct, 0);
});
test('a refusal by the site or by Tor is explained', async () => {
  const later = Date.now() + 6 * 60_000;
  status = 403; await assert.rejects(board({ refresh: true }, later), /through Tor just now/); status = 200;
  refuse = 4; await assert.rejects(board({ refresh: true }, later), /did not get through/); refuse = 0;
});
test('without Tor nothing goes out, and it cannot be turned on', async () => {
  await new Promise((ok) => tor.close(ok));
  await assert.rejects(board({ refresh: true }, Date.now() + 6 * 60_000), { message: NO_TOR });
  assert.equal(direct, 0);
  await useTor(false); await assert.rejects(useTor(true), { message: NO_TOR }); assert.equal(scoreView().tor, false);
});
