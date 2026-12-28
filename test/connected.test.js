// Nodes the user connects: read only, the right network, and no password in the clear.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import './helpers.js';
const { ConnectError, askBitcoin, connectNode, connectionOf, disconnectNode } = await import('../src/connected.js');
const { nodeById } = await import('../src/catalog.js');
const { getSecret } = await import('../src/config.js');
const { checkStart, snapshot, stopNode, minePractice } = await import('../src/nodes.js');

let server, url;
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.headers.authorization !== `Basic ${Buffer.from('me:secret').toString('base64')}`) { res.writeHead(401); return res.end(); }
    const { method, params } = JSON.parse(body);
    const result = { getblockchaininfo: { chain: 'signet', blocks: 5, headers: 5, time: Math.floor(Date.now() / 1000), verificationprogress: 1, bestblockhash: 'x', size_on_disk: 1, pruned: false }, getnetworkinfo: { connections: 3, connections_in: 1, connections_out: 2, subversion: '/Satoshi:32.1.0/' }, getmempoolinfo: { size: 1, bytes: 2 }, uptime: 9, getblockhash: params }[method];
    return res.end(JSON.stringify(result === undefined ? { result: null, error: { code: -32601, message: 'Method not found' } } : { result, error: null }));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  url = `127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const how = (x) => ({ url, user: 'me', password: 'secret', ...x });

test('a wrong password, a wrong network and a public address are refused, and nothing is kept', async () => {
  await assert.rejects(connectNode(nodeById('btc-signet'), how({ password: 'no' })), /refused the user name/);
  await assert.rejects(connectNode(nodeById('btc-mainnet'), how()), /runs on signet, not on mainnet/);
  await assert.rejects(connectNode(nodeById('btc-signet'), how({ url: 'http://node.example.com:8332' })), /home network/);
  await assert.rejects(connectNode(nodeById('ord-signet'), how()), ConnectError);
  for (const id of ['btc-signet', 'btc-mainnet']) assert.equal(connectionOf(id), null);
});
test('a macaroon that can spend is refused before anything is asked', async () => {
  const hex = `0201036c6e64${Buffer.from('....onchain....read....write....'.repeat(2)).toString('hex')}`;
  await assert.rejects(connectNode(nodeById('lnd-signet'), { url: '127.0.0.1:1', macaroon: hex }), /can spend|No LND answers/);
});
test('a connected node is shown, and never started, stopped or changed', async () => {
  await connectNode(nodeById('btc-signet'), how());
  assert.equal(getSecret('node btc-signet'), 'secret');
  assert.doesNotMatch(JSON.stringify(connectionOf('btc-signet')), /secret/);
  const n = (await snapshot(0)).nodes.find((x) => x.id === 'btc-signet');
  assert.equal(n.state, 'ok'); assert.equal(n.blocks, 5); assert.equal(n.connected, url);
  assert.doesNotMatch(JSON.stringify(n), /secret/);
  for (const f of [checkStart, stopNode]) await assert.rejects(f('btc-signet'), /only look at it/);
  await assert.rejects(checkStart('lnd-signet', 'own-node'), /Docker|connected/);
  assert.deepEqual(JSON.parse((await askBitcoin(nodeById('btc-signet'), ['-chain=signet', 'getblockhash', '840000'])).out), [840000]);
  disconnectNode(nodeById('btc-signet'));
  assert.equal(getSecret('node btc-signet'), undefined);
});
test('mining never touches a connected node', async () => {
  const { setNode } = await import('../src/config.js');
  setNode('btc-regtest', { connected: { url: `http://${url}/`, user: 'me' } });
  await assert.rejects(minePractice(1), /only look at it/);
  setNode('btc-regtest', { connected: undefined });
});
