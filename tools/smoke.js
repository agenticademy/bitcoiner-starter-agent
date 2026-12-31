// Runs every kind of node for real on the practice network and checks that they work together.
// The daily version check runs it before it accepts a new release. Needs Docker and about 10 minutes
// when ord has to be built. It uses the same containers as the dashboard, so close the dashboard first.
import './lab.js';
import { spawnSync } from 'node:child_process';
import { runTool } from '../src/agent/tools.js';
import { containerName, docker, volumeName } from '../src/docker.js';
import { minePractice, snapshot, startNode } from '../src/nodes.js';
import { callMethod, lncli } from '../src/rpc/index.js';
import { BOARD } from '../src/score.js';
import { overTor } from '../src/tor.js';
import { SOURCES, findLatest } from '../src/versions.js';
import { nodeById } from '../src/catalog.js';

const IDS = ['btc-regtest', 'lnd-regtest', 'ord-regtest', 'nostr-relay'], ONLY = process.argv.includes('--tor');
const until = async (what, ok, minutes) => {
  const end = Date.now() + minutes * 60000;
  for (;;) {
    const s = await snapshot(0), bad = s.nodes.find((n) => IDS.includes(n.id) && n.state === 'error');
    if (bad) throw new Error(`${bad.id}: ${bad.note}`);
    if (ok(s)) { console.log(`ok   ${what}`); return s; }
    if (Date.now() > end) throw new Error(`${what}: not after ${minutes} minutes. ${s.nodes.filter((n) => IDS.includes(n.id)).map((n) => `${n.id} ${n.state} ${n.note}`).join('; ')}`);
    await new Promise((r) => setTimeout(r, 3000));
  }
};
const check = (what, good, detail = '') => { if (!good) throw new Error(`${what} ${detail}`); console.log(`ok   ${what}`); };
const state = (s, id) => s.nodes.find((n) => n.id === id);

/** Tor for real: it joins the network, and a question through it comes out somewhere else. */
async function tor() {
  await startNode('tor');
  await until('Tor joined its network', (s) => state(s, 'tor').state === 'ok', 4);
  const ask = async (url) => overTor(url, { signal: AbortSignal.timeout(60_000) });
  check('a page sees Tor and not this computer', (await (await ask('https://check.torproject.org/api/ip')).json()).IsTor === true);
  for (const kind of Object.keys(SOURCES)) check(`the versions of ${kind} can be looked up through Tor`, !!(await findLatest(kind, overTor)).version);
  console.log(`     the leaderboard answers ${(await ask(BOARD)).status} through Tor`);
}

try {
  await tor();
  if (ONLY) { console.log('\nTor is good.'); process.exit(0); }
  for (const id of ['lnd-regtest', 'ord-regtest', 'nostr-relay']) {
    await startNode(id);
    await until(`${id} is up`, (s) => state(s, id).container === 'running' && state(s, id).state !== 'starting', id === 'ord-regtest' ? 60 : 10);
  }
  const { height } = await minePractice(1, true);
  const s = await until(`everyone reached block ${height}`, (x) => state(x, 'lnd-regtest').height >= height && state(x, 'ord-regtest').height >= height && IDS.every((id) => state(x, id).state === 'ok'), 5);
  for (const id of IDS) console.log(`     ${id}: ${state(s, id).version}`);
  check('Bitcoin Core answers a method', (await callMethod('btc-regtest', 'getblockhash', ['1'])).length === 64);
  check('the relay answers', Number.isInteger(await callMethod('nostr-relay', 'count', ['{}'])));
  // The locks on money and keys must hold on the new release too.
  const tool = await runTool('call_method', { node: 'lnd-regtest', method: 'sendcoins', params: [] });
  check('the agent is refused a payment', /^REFUSED/.test(tool.text), tool.text);
  for (const args of [['newaddress', 'p2wkh'], ['sendcoins', '--force', '--addr=bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202', '--amt=20000'], ['bakemacaroon', 'info:read']]) {
    const r = await lncli(nodeById('lnd-regtest'), args, { readonly: true });
    check(`LND itself refuses ${args[0]} with the agent's credential`, r.code !== 0 && /permission denied/i.test(r.err + r.out), r.err + r.out);
  }
  // Ecash and Ark: each sets itself up, and the credential LND gave them cannot touch on-chain coins or make another.
  for (const id of ['cashu-regtest', 'gateway-regtest', 'ark-regtest']) {
    IDS.push(id);
    await startNode(id);
    const up = state(await until(`${id} is up`, (x) => state(x, id).state === 'ok' && (state(x, id).job?.done ?? true), 10), id);
    if (id === 'gateway-regtest') check('the gateway joined the practice community', up.communities.length === 1, JSON.stringify(up));
  }
  const lnd = (await docker(['inspect', '-f', '{{.Config.Image}}', containerName('lnd-regtest')])).out;
  for (const id of ['cashu-regtest', 'gateway-regtest']) {
    const as = (...args) => docker(['run', '--rm', '--network', 'bitcoiner_default', '-v', `${volumeName(id)}:/m:ro`, '--entrypoint', 'lncli', lnd, '--network=regtest', '--rpcserver=lnd-regtest:10009', '--tlscertpath=/m/lnd/tls.cert', '--macaroonpath=/m/lnd/lnd.macaroon', ...args], { timeout: 60000 });
    const works = await as('getinfo'); check(`${id} has its own credential`, works.code === 0, works.err);
    for (const args of [['newaddress', 'p2wkh'], ['sendcoins', '--force', '--addr=bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202', '--amt=20000'], ['bakemacaroon', 'info:read']]) {
      const no = await as(...args); check(`LND refuses ${args[0]} to ${id}`, no.code !== 0 && /permission denied/i.test(no.err + no.out), no.err + no.out);
    }
  }
  for (const [id, method] of [['gateway-regtest', 'connect-fed'], ['gateway-regtest', 'seed'], ['ark-regtest', 'get-mnemonic']]) { const no = await runTool('call_method', { node: id, method }); check(`the agent is refused ${method}`, /^REFUSED/.test(no.text), no.text); }
  // Mainnet Bitcoin must start without a wallet. No network: it only has to answer.
  await docker(['rm', '-f', 'bitcoiner-smoke-main']);
  const image = (await docker(['inspect', '-f', '{{.Config.Image}}', containerName('btc-regtest')])).out;
  const up = await docker(['run', '-d', '--name', 'bitcoiner-smoke-main', '--network', 'none', image, '-chain=main', '-disablewallet=1', '-server=1', '-prune=1000'], { timeout: 60000 });
  check('mainnet Bitcoin starts with its wallet off', up.code === 0, up.err);
  let r;
  for (let i = 0; i < 40; i++) { r = await docker(['exec', '-u', 'bitcoin', 'bitcoiner-smoke-main', 'bitcoin-cli', '-chain=main', 'getblockcount']); if (r.code === 0) break; await new Promise((ok) => setTimeout(ok, 1500)); }
  check('it answers', r.code === 0, r.err);
  r = await docker(['exec', '-u', 'bitcoin', 'bitcoiner-smoke-main', 'bitcoin-cli', '-chain=main', 'createwallet', 'x']);
  check('it cannot make a wallet', r.code !== 0 && /not found/i.test(r.err + r.out), r.err + r.out);
  if (process.argv.includes('--catalog')) { const c = spawnSync(process.execPath, ['tools/build-rpc-catalog.js'], { stdio: 'inherit' }); check('the method list matches the new versions', c.status === 0); }
  console.log('\nAll good.');
} catch (e) { console.error(`FAIL ${e.message}`); process.exitCode = 1; }
finally { await docker(['rm', '-f', 'bitcoiner-smoke-main']); }
