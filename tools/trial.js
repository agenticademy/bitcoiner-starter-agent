// Throwaway: starts the public-network nodes on a runner, with no money anywhere.
import { randomBytes } from 'node:crypto';
import https from 'node:https';
import { snapshot, startNode, deleteNodeData, stopNode } from '../src/nodes.js';
import { docker } from '../src/docker.js';
const st = async (id) => (await snapshot(0)).nodes.find((n) => n.id === id), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function wait(id, states, min) {
  const end = Date.now() + min * 60000, t = Date.now(); let last = '';
  for (;;) {
    const n = await st(id), l = `${id} ${n.state} ${n.note || ''} ${n.job && !n.job.done ? n.job.line : ''} ${n.job?.error || ''}`;
    if (l !== last) console.log(Math.round((Date.now() - t) / 1000), l); last = l;
    if (states.includes(n.state) && (!n.job || n.job.done) && !n.job?.error) return n;
    if (Date.now() > end) throw new Error(`not in time: ${l}`);
    await sleep(3000);
  }
}
const rest = (port, path, body) => new Promise((ok, no) => { const r = https.request({ host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', rejectUnauthorized: false }, (s) => { let d = ''; s.on('data', (c) => { d += c; }); s.on('end', () => ok(JSON.parse(d))); }); r.on('error', no); r.end(body && JSON.stringify(body)); });
const show = (n) => console.log(JSON.stringify(n));
try {
  const what = process.argv[2];
  if (what === 'signet') {
    await startNode('gateway-signet'); show(await wait('gateway-signet', ['ok'], 25)); show(await st('federation-signet')); show(await st('lnd-signet'));
    await startNode('cashu-signet'); show(await wait('cashu-signet', ['ok'], 5));
    const macs = async () => (await docker(['exec', 'bitcoiner-lnd-signet-1', 'lncli', '--network=signet', 'listmacaroonids'])).out.replace(/\s+/g, '');
    console.log('ids', await macs());
    await stopNode('cashu-signet'); await wait('cashu-signet', ['off'], 2); await deleteNodeData('cashu-signet'); await sleep(8000);
    console.log('ids after deleting the mint', await macs(), (await st('cashu-signet')).hasData);
  }
  if (what === 'mainnet') {
    await startNode('lnd-mainnet'); const n = await wait('lnd-mainnet', ['wallet'], 10);
    await startNode('gateway-mainnet').then(() => { throw new Error('it started without a wallet'); }, (e) => console.log('refused:', e.message));
    const { cipher_seed_mnemonic } = await rest(n.restPort, '/v1/genseed');
    await rest(n.restPort, '/v1/initwallet', { wallet_password: randomBytes(16).toString('base64'), cipher_seed_mnemonic });
    show(await wait('lnd-mainnet', ['ok', 'syncing'], 40));
    await startNode('gateway-mainnet'); show(await wait('gateway-mainnet', ['ok'], 40));
  }
  if (what === 'ark') { await startNode('ark-signet'); await wait('btc-signet', ['ok', 'syncing'], 10); show(await wait('ark-signet', ['ok'], 12)); }
  process.exit(0);
} catch (e) { console.error('FAIL', e.message); process.exit(1); }
