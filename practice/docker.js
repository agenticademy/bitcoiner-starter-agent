// Stands in for src/docker.js on the website: the same functions, answered by the made-up computer
// in world.js. src/nodes.js, the tools and the agent run on top of it unchanged.
import { NODES, nodeById } from '../src/catalog.js';
import { boot, coins, diskBytes, halt, height, mine, services, wipe } from './world.js';
import { VERSIONS } from 'practice:data';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const ok = (out) => ({ code: 0, out: typeof out === 'string' ? out : JSON.stringify(out), err: '' });
const no = (err, code = 1) => ({ code, out: '', err });

export const containerName = (service) => `bitcoiner-${service}-1`;
export const dockerState = async () => ({ state: 'running', version: 'practice', desktop: true, memBytes: 16e9 });
export const desktopDisk = () => ({ folder: null, limitBytes: null });
export const openDocker = async () => ok('');
export const innerDisk = async () => null;
export const containers = async () => Object.fromEntries(Object.entries(services).filter(([, s]) => s.data)
  .map(([id, s]) => [id, { state: s.running ? 'running' : 'exited', startedAt: s.startedAt, exitCode: 0, oom: false, error: '', ports: [] }]));
export const volumes = async () => new Set(Object.keys(services).filter((id) => services[id].data));

export async function up(ids, onLine = () => {}) {
  for (const id of ids) {
    if (!services[id].data) { onLine('Pulling the practice image'); await wait(1400); }
    onLine('Starting'); await wait(900);
    boot(id);
  }
  return {};
}
export async function stop(id) { await wait(900); halt(id); return {}; }
export async function removeData(id, users) { await wait(900); for (const x of [id, ...users]) wipe(x); return {}; }

export async function logs(id, lines = 40) {
  const n = nodeById(id), s = services[id];
  if (!s.data) return '';
  const t = (min) => new Date(Date.now() - min * 60_000).toISOString().slice(0, 19), h = n.network ? height(n.network) : null;
  const say = {
    bitcoin: () => [`${n.label} (practice, not real), version ${VERSIONS.bitcoin.version}`, 'Opening the block database', 'Block database opened', ...Array.from({ length: 6 }, (_, i) => `UpdateTip: height=${Math.max(h.blocks - 5 + i, 0)} progress=${h.progress.toFixed(4)}`)],
    lightning: () => [`${n.label} (practice, not real), version ${VERSIONS.lightning.version}`, 'Wallet opened', `Following the chain, block ${h.blocks}`, `Channels: ${coins[id].channels}`],
    ord: () => [`${n.label} (practice, not real), version ${VERSIONS.ord.version}`, `Indexed up to block ${h.blocks}`],
    nostr: () => ['Private relay (practice, not real)', 'Listening on port 7777', 'No connections yet'],
    tor: () => ['Tor (practice, not real)', 'Bootstrapped 100% (done): Done'],
  }[n.kind]();
  return say.map((l, i) => `${t(say.length - i)} ${l}`).slice(-lines).join('\n');
}

// ---------------------------------------------------------------- what the programs inside answer

const NOT_HERE = (m) => `The practice nodes have no answer ready for ${m}. A node of your own does.`;
const address = (n) => `practice-address-of-${n.id}`;

function bitcoin(n, [method, ...args]) {
  const h = height(n.network);
  const answers = {
    getblockchaininfo: () => ({ chain: n.network, blocks: h.blocks, headers: h.headers, bestblockhash: `practice-block-${h.blocks}`, time: Math.round(Date.now() / 1000) - h.tipAge, verificationprogress: h.progress, initialblockdownload: n.network !== 'regtest' && h.progress < 1, size_on_disk: Math.round(diskBytes(n.id)), pruned: false, warnings: [] }),
    getnetworkinfo: () => ({ subversion: `/Satoshi:${VERSIONS.bitcoin.version}/`, connections: n.network === 'regtest' ? 0 : 10, connections_in: 0, connections_out: n.network === 'regtest' ? 0 : 10 }),
    getmempoolinfo: () => ({ loaded: true, size: n.network === 'regtest' ? coins['lnd-regtest']?.waiting.length || 0 : 42, bytes: n.network === 'regtest' ? 0 : 12000 }),
    uptime: () => Math.round((Date.now() - services[n.id].startedAt) / 1000),
    getblockcount: () => h.blocks, getconnectioncount: () => (n.network === 'regtest' ? 0 : 10), getdifficulty: () => 1,
    getbestblockhash: () => `practice-block-${h.blocks}`, getpeerinfo: () => [], getrawmempool: () => [], listwallets: () => ['practice'],
    estimatesmartfee: () => ({ feerate: 0.00001, blocks: Number(args[0]) || 6 }),
    getblockhash: () => (Number(args[0]) <= h.blocks ? `practice-block-${Number(args[0])}` : null),
    getnewaddress: () => address(n), ping: () => '', setnetworkactive: () => true,
    generatetoaddress: () => { mine(Number(args[0]), args[1] === address(nodeById('lnd-regtest')) ? 'lnd-regtest' : null); return []; },
  };
  if (!Object.hasOwn(answers, method)) return no(NOT_HERE(method));
  const r = answers[method]();
  return r === null ? no('Block height out of range') : ok(r);
}
function lightning(n, [method]) {
  const w = coins[n.id], h = height(n.network), young = Date.now() - services[n.id].startedAt < 2500, tip = n.network === 'regtest' ? h.blocks : 300_000;
  const answers = {
    state: () => ({ state: young ? 'WAITING_TO_START' : 'SERVER_ACTIVE' }),
    getinfo: () => ({ version: `${VERSIONS.lightning.version}-beta`, alias: 'practice', identity_pubkey: 'practice-node-key', block_height: tip, synced_to_chain: true, synced_to_graph: true, num_peers: w.channels ? 1 : 0, num_active_channels: w.channels, num_pending_channels: w.opening.length, num_inactive_channels: 0 }),
    walletbalance: () => ({ total_balance: String(w.onchain + w.pending), confirmed_balance: String(w.onchain), unconfirmed_balance: String(w.pending) }),
    channelbalance: () => ({ local_balance: { sat: String(w.local) }, remote_balance: { sat: String(w.remote) } }),
    listchannels: () => ({ channels: Array.from({ length: w.channels }, (_, i) => ({ active: true, peer_alias: `practice-peer-${i + 1}` })) }),
    pendingchannels: () => ({ pending_open_channels: w.opening.map((o) => ({ channel: { capacity: String(o.sat) } })) }),
    listpeers: () => ({ peers: [] }), feereport: () => ({ day_fee_sum: '0' }),
    newaddress: () => ({ address: address(n) }),
  };
  return Object.hasOwn(answers, method) ? ok(answers[method]()) : no(NOT_HERE(method));
}

/** The control port of Tor. The practice one is always connected, and as a relay always reached. */
function tor(asks) {
  const up = Math.round((Date.now() - services.tor.startedAt) / 1000), moved = up * 21_000;
  const facts = { version: VERSIONS.tor.version, 'status/bootstrap-phase': `NOTICE BOOTSTRAP PROGRESS=${up < 4 ? 60 : 100}`, 'network-liveness': 'up', uptime: up, 'traffic/read': moved, 'traffic/written': moved, fingerprint: 'PRACTICE', 'address/v4': 'practice', 'status/reachability-succeeded/or': 1, 'accounting/enabled': 1, 'accounting/hibernating': 'awake', 'accounting/bytes': `${moved} ${moved}`, 'accounting/interval-end': 'the next month' };
  return ok(['250 OK', ...asks.flatMap((a) => (a.startsWith('GETINFO ') ? [`250-${a.slice(8)}=${facts[a.slice(8)]}`, '250 OK'] : a.startsWith('SIGNAL') ? ['250 OK'] : [])), '250 closing connection'].join('\r\n'));
}

export async function exec(id, args) {
  if (!services[id].running) return no('the container is not running');
  const n = nodeById(id), [program, ...rest] = args, words = rest.filter((a) => !/^-(chain|rpc|-network|-macaroonpath)/.test(a));
  if (program === 'du') return ok(`${Math.round(diskBytes(id) / 1024)}\t/data`);
  if (n.kind === 'tor') return tor(rest);
  return program === 'bitcoin-cli' ? bitcoin(n, words) : program === 'lncli' ? lightning(n, words) : no(NOT_HERE(program));
}
/** Only the relay's own tool is called this way. */
export async function docker(args) {
  const [tool, what] = args.slice(args.indexOf('./strfry') + 1);
  return tool === 'info' ? ok('practice relay, 0 events') : what === '--count' ? ok('0') : ok('');
}
export async function web(port, path) {
  const n = NODES.find((x) => x.port === port && ['ord', 'nostr'].includes(x.kind)), s = n && services[n.id];
  if (!s?.running || Date.now() - s.startedAt < 2500) throw new Error('not up yet');
  if (n.kind === 'nostr') return Response.json({ name: 'practice-relay', description: 'A practice relay', supported_nips: [1, 2, 4, 9, 11, 28, 40, 70, 77], version: VERSIONS.nostr.version, limitation: {} });
  if (path !== 'status' && path !== 'blockcount') return new Response(NOT_HERE(path), { status: 404 });
  const { blocks } = height(n.network);
  return Response.json(path === 'blockcount' ? blocks : { height: blocks, inscriptions: 0, cursed_inscriptions: 0, runes: 0, inscription_index: true, rune_index: true, address_index: false, sat_index: false, uptime: { secs: 60 } });
}
