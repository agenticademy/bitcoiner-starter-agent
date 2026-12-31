// The state of every node, and what can be done with them: start, stop, restart, change, delete.
import { totalmem } from 'node:os';
import { KINDS, NETWORKS, NODES, PRUNE_DEFAULT_GB, TUNING, hasMode, modeSizeGB, needsOf, nodeById, tunes } from './catalog.js';
import { getNode, getVersion, setNode, setVersion, startVersion } from './config.js';
import { SOURCES, findLatest, isSkipped, newer } from './versions.js';
import { containers, dockerState, exec, innerDisk, logs, removeData, stop, volumes } from './docker.js';
import { borrows, bringUp, forgetExtra, readExtra, takeBack } from './ecash.js';
import { jobs, startJob } from './jobs.js';
import { connectionOf, placeOf } from './connected.js';
import { bitcoinCli, lncli, page, relayInfo, torInfo } from './rpc/index.js';
import { gb, nextFreePort, nodeSpace, portFree, systemInfo } from './system.js';

export const modeOf = (node) => (hasMode(node, getNode(node.id).mode) ? getNode(node.id).mode : node.defaultMode);
export const portOf = (node) => getNode(node.id).port || node.port;
export const sizeOf = (node, mode = modeOf(node)) => modeSizeGB(node, mode, getNode(node.id));
const needsNode = (node, mode = modeOf(node)) => needsOf(node, mode)[0] || null;
const leansOn = (id, n) => needsOf(nodeById(n.id), hasMode(nodeById(n.id), n.mode) ? n.mode : undefined).includes(id);
const json = (r) => { if (r.code !== 0) throw new Error(r.err || r.out || 'no answer'); return JSON.parse(r.out); };

// ---------------------------------------------------------------- reading one node

const samples = new Map(); // id → [{ t, p }], to estimate how long a sync will take
function eta(id, progress) {
  const list = samples.get(id) || [];
  const now = Date.now();
  if (list.length && progress < list.at(-1).p) list.length = 0;
  if (!list.length || now - list.at(-1).t > 10000) list.push({ t: now, p: progress });
  while (list.length > 60) list.shift();
  samples.set(id, list);
  const a = list[0], b = list.at(-1);
  if (b.t - a.t < 60000 || b.p - a.p < 1e-6) return null;
  return Math.round(((1 - b.p) / (b.p - a.p)) * ((b.t - a.t) / 1000));
}

async function readBitcoin(node) {
  const one = await bitcoinCli(node, ['getblockchaininfo'], { timeout: 12000 });
  if (one.code !== 0) {
    const text = one.err || one.out;
    if (/-28|Loading|Verifying|Rewinding|Replaying|Starting|cookie|connect to the server/i.test(text)) return { state: 'starting', note: /message:\s*(.+)/s.exec(text)?.[1]?.trim().slice(0, 100) || 'Opening its database.' };
    throw new Error(text);
  }
  const chain = JSON.parse(one.out);
  const [net, mem, up_] = await Promise.all([['getnetworkinfo'], ['getmempoolinfo'], ['uptime']].map(async (a) => json(await bitcoinCli(node, a))));
  const regtest = node.network === 'regtest';
  const tipAge = Math.round(Date.now() / 1000 - chain.time);
  const behind = Math.max(chain.headers - chain.blocks, 0);
  // Before the first headers arrive Core reports progress 1 on an empty chain, so ask for blocks too.
  const syncing = !regtest && (chain.initialblockdownload || behind > 1);
  const progress = regtest ? 1 : Math.min(chain.verificationprogress ?? 0, 1);
  const stale = !regtest && tipAge > (node.network === 'mainnet' ? 2 : 6) * 3600;
  return {
    state: syncing ? 'syncing' : !regtest && (net.connections === 0 || stale) ? 'attention' : 'ok',
    note: !regtest && net.connections === 0 ? 'No peers yet. A new node can take a few minutes to find some.' : !syncing && stale ? 'No new block for a while.' : '',
    blocks: chain.blocks, headers: chain.headers, behind, progress, etaSeconds: syncing ? eta(node.id, progress) : null,
    tipAge, bestHash: chain.bestblockhash, peers: net.connections, peersIn: net.connections_in, peersOut: net.connections_out,
    mempoolTx: mem.size, mempoolBytes: mem.bytes, diskBytes: chain.size_on_disk, pruned: chain.pruned,
    version: net.subversion.replace(/\//g, '').replace('Satoshi:', 'Bitcoin Core '), uptime: up_,
    warnings: [chain.warnings].flat().filter(Boolean).join(' '),
  };
}

/** What a wallet that is not open means. On a test network LND makes its own and says NON_EXISTING meanwhile, so only mainnet asks the user for one. */
export function walletWait(node, wallet, connected = false) {
  if (!['NON_EXISTING', 'LOCKED'].includes(wallet)) return null;
  if (connected) return { state: 'attention', wallet, note: 'Its wallet is locked. Unlock it where that node runs.' };
  if (node.network !== 'mainnet') return { state: 'starting', wallet, note: 'LND is making its practice wallet.' };
  return { state: 'wallet', wallet, note: wallet === 'LOCKED' ? 'Its wallet is locked. Unlock it with your password.' : 'It needs a wallet, and only you can create it: you choose the password and write down the 24 words.' };
}
async function readLightning(node, all) {
  const st = await lncli(node, ['state'], { timeout: 10000 });
  let wallet = null;
  try { wallet = JSON.parse(st.out).state; } catch { /* not up yet */ }
  if (!wallet) return { state: 'starting', note: 'LND is starting.' };
  const wait = walletWait(node, wallet, !!connectionOf(node.id));
  if (wait) return wait;
  const info = await lncli(node, ['getinfo'], { timeout: 12000, readonly: true });
  if (info.code !== 0) return { state: 'starting', wallet, note: 'LND is opening its wallet.' };
  const i = JSON.parse(info.out);
  const [bal, ch] = await Promise.all([['walletbalance'], ['channelbalance']].map(async (a) => json(await lncli(node, a, { readonly: true }))));
  const own = all[node.needs];
  const nodeHeight = modeOf(node) === 'own-node' && own?.blocks !== undefined ? own.blocks : null;
  const regtest = node.network === 'regtest';
  // LND calls itself synced only when the newest block is recent, which a practice chain rarely is.
  const synced = i.synced_to_chain || (regtest && nodeHeight !== null && i.block_height >= nodeHeight);
  return {
    state: synced ? 'ok' : 'syncing', wallet, height: i.block_height, nodeHeight, progress: nodeHeight ? Math.min(i.block_height / nodeHeight, 1) : null,
    note: !synced ? 'Following the chain.' : '',
    syncedChain: i.synced_to_chain, syncedGraph: i.synced_to_graph, peers: i.num_peers, alias: i.alias, pubkey: i.identity_pubkey,
    channels: i.num_active_channels, channelsPending: i.num_pending_channels, channelsInactive: i.num_inactive_channels,
    onchainSat: Number(bal.confirmed_balance || 0), onchainPendingSat: Number(bal.unconfirmed_balance || 0),
    localSat: Number(ch.local_balance?.sat || 0), remoteSat: Number(ch.remote_balance?.sat || 0), version: `LND ${i.version.split(' ')[0]}`,
  };
}

async function readOrd(node, all) {
  let s;
  try {
    const r = await page(node, 'status', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    s = await r.json();
  } catch (e) { if (connectionOf(node.id)) throw e; return { state: 'starting', note: 'ord opens its page once the first blocks are indexed.' }; }
  const own = connectionOf(node.id), nodeHeight = all[node.needs]?.blocks ?? null, height = s.height ?? 0;
  const lag = nodeHeight === null ? (own ? 0 : null) : nodeHeight - height; // the Bitcoin node behind a connected ord may not be here
  return {
    state: s.unrecoverably_reorged ? 'error' : lag === null ? 'attention' : lag > 2 ? 'syncing' : 'ok',
    note: s.unrecoverably_reorged ? 'ord stopped after a deep chain reorganization, further back than its saved points. Only its own index must be rebuilt: delete the data of ord, not of Bitcoin, and start it again.' : lag === null ? `Its Bitcoin node, ${node.needs}, is not answering.` : '',
    height, nodeHeight, behind: lag, progress: nodeHeight ? Math.min(height / nodeHeight, 1) : null, etaSeconds: lag > 2 ? eta(node.id, height / nodeHeight) : null,
    inscriptions: s.inscriptions, cursed: s.cursed_inscriptions, runes: s.runes, uptime: s.uptime?.secs,
    indexes: { inscriptions: s.inscription_index, runes: s.rune_index, addresses: s.address_index, sats: s.sat_index }, version: own ? 'ord' : `ord ${getVersion('ord').version}`,
  };
}

async function readRelay(node) {
  try {
    const i = await relayInfo(node), what = connectionOf(node.id) ? /([\w-]+)(\.git)?$/.exec(i.software || '')?.[1] || 'relay' : 'strfry';
    return { state: 'ok', name: i.name, about: i.description, nips: i.supported_nips, version: `${what} ${i.version || ''}`.trim(), limits: i.limitation };
  } catch (e) { if (connectionOf(node.id)) throw e; return { state: 'starting', note: 'The relay is starting.' }; }
}
async function readTor(node) {
  try { return torState(await torInfo(node.id)); } catch { return { state: 'starting', note: 'Tor is starting.' }; }
}
/** What Tor's answers mean. */
export function torState(i) {
  const phase = i['status/bootstrap-phase'] || '', percent = Number(/PROGRESS=(\d+)/.exec(phase)?.[1] || 0), up = Number(i.uptime || 0);
  const base = { version: `Tor ${i.version || ''}`.trim(), uptime: up, readBytes: Number(i['traffic/read'] || 0), writtenBytes: Number(i['traffic/written'] || 0) };
  if (percent < 100) {
    const stuck = up > 180 && /WARNING=/.test(phase);
    return { ...base, state: stuck ? 'attention' : 'starting', note: stuck ? `It gets no further than ${percent}% of the way into the Tor network. Your connection may be down, or your network may block Tor.` : `Finding its way into the Tor network, ${percent}%.` };
  }
  const lost = i['network-liveness'] === 'down';
  return { ...base, connectedTor: true, state: lost ? 'attention' : 'ok', ...(lost ? { note: 'It lost the Tor network. Check your internet connection.' } : {}) };
}
/** How much a node's data takes: measured inside its container, and remembered for when it is off. */
const DATA_DIRS = { bitcoin: '/home/bitcoin/.bitcoin', lightning: '/root/.lnd', ord: '/data', nostr: '/app/strfry-db', tor: '/var/lib/tor', federation: '/data', gateway: '/data', cashu: '/data', ark: '/data' };
const measured = new Map(); // id → time of the last measure
async function measure(node) {
  if (Date.now() - (measured.get(node.id) || 0) < 5 * 60000) return;
  measured.set(node.id, Date.now());
  const r = await exec(node.id, ['du', '-sk', DATA_DIRS[node.kind]], { timeout: 60000 });
  const now = Number(/^(\d+)/.exec(r.out)?.[1]) * 1024, before = getNode(node.id).diskBytes || 0;
  if (now > 0 && (!before || Math.abs(now - before) > Math.max(before * 0.02, 5e6))) setNode(node.id, { diskBytes: now });
}
const extra = (node, all) => readExtra(node, portOf(node), all[node.needs]).catch((e) => { if (/fetch failed|aborted|timeout/i.test(e.message)) return { state: 'starting', note: `${KINDS[node.kind].software} is starting.` }; throw e; });
const READERS = { bitcoin: readBitcoin, lightning: readLightning, ord: readOrd, nostr: readRelay, tor: readTor, federation: extra, gateway: extra, cashu: extra, ark: extra };

/** Known problems a container's last words point to, in plain language, with the fix when there is one. */
export function explainFailure(text) {
  const known = [
    [/no space left on device|Disk space is too low|ENOSPC/i, 'It ran out of disk space.', 'Free some space, or switch it to a smaller mode.'],
    [/rebuild the database using -reindex to go back to unpruned|You need to rebuild the database/i, 'Its data was made in pruned mode, and it now runs in full mode.', 'Go back to pruned mode, or delete its data and download it again.'],
    [/Prune mode is incompatible with -txindex/i, 'Pruned mode and the transaction index cannot go together.', 'Pick one of the two modes again.'],
    [/Corrupted block database|Error opening block database|corruption/i, 'Its database is damaged.', 'Delete its data and start again. If this repeats, check the drive.'],
    [/Cannot obtain a lock on (data )?directory/i, 'Another copy is using the same data.', 'Stop the other one first.'],
    [/index mode was set|unable to create.*neutrino|backend.*(changed|mismatch)/i, 'Its wallet was made with the other mode.', 'Go back to the mode it had.'],
    [/Unable to connect to bitcoind|bitcoind[^\n]*connection refused|failed to connect to Bitcoin Core/i, 'It cannot reach its Bitcoin node.', 'Start the Bitcoin node of the same network first.'],
    [/-txindex/i, 'It needs its Bitcoin node to keep a transaction index.', 'Set that Bitcoin node to full mode.'],
    [/LND credential is missing/i, 'It has no credential of LND yet.', 'Start it from its card.'],
    [/exec format error|does not match the (detected|specified)[^\n]* platform/i, 'Its software is made for Intel and AMD processors, and this Docker does not emulate them.', 'In Docker Desktop, turn on Rosetta or QEMU emulation in the settings.'],
    [/port is already allocated|address already in use/i, 'Another program uses its port.', 'Give it another port.'],
  ];
  const hit = known.find(([re]) => re.test(text));
  return hit ? { cause: hit[1], fix: hit[2] } : null;
}

/** A node the user runs outside this dashboard: only looked at. */
async function readConnected(node, all) {
  const base = {
    id: node.id, label: node.label, kind: node.kind, network: node.network, connected: placeOf(connectionOf(node.id)), mode: 'connected', modeLabel: 'Your own node',
    port: portOf(node), portUse: node.portUse, sizeGB: 0, needs: null, hasData: false, settings: {}, diskBytes: 0, container: null, startedAt: null, job: null,
  };
  try { return { ...base, ...(await READERS[node.kind](node, all)) }; }
  catch (e) { const note = String(e.message).split('\n').pop().slice(0, 260); return { ...base, state: 'attention', note: /fetch failed|aborted|timeout/i.test(note) ? `Nothing answers at ${base.connected}.` : note }; }
}

// ---------------------------------------------------------------- the whole picture

let cache = { t: 0, data: null, pending: null };
export const forget = () => { cache.t = 0; };

/** Everything the page and the agent need to know, at most 4 seconds old. */
export async function snapshot(maxAge = 4000) {
  if (cache.data && Date.now() - cache.t < maxAge) return cache.data;
  cache.pending ??= collect().then((d) => { cache = { t: Date.now(), data: d, pending: null }; return d; }, (e) => { cache.pending = null; throw e; });
  return cache.pending;
}

async function collect() {
  const [sys, dock] = await Promise.all([systemInfo(), dockerState()]);
  const running = dock.state === 'running';
  const [cons, vols] = running ? await Promise.all([containers(), volumes()]) : [{}, new Set()];
  const read = {};
  const readOne = async (node) => {
    if (connectionOf(node.id)) return readConnected(node, read);
    const c = cons[node.id], job = jobs.get(node.id), mode = modeOf(node);
    // A volume alone says little: Docker also makes it, empty, for the nodes that would read it.
    const hasData = vols.has(node.id) && (!!c || !!getNode(node.id).started);
    const base = {
      id: node.id, label: node.label, kind: node.kind, network: node.network, mode, modeLabel: node.modes[mode].label,
      port: portOf(node), portUse: node.portUse, restPort: node.extraPorts ? getNode(node.id).restPort || node.extraPorts.REST : undefined,
      sizeGB: sizeOf(node), needs: needsNode(node), hasData, settings: tuningOf(node), diskBytes: hasData ? getNode(node.id).diskBytes || 0 : 0, container: c?.state || null, startedAt: c?.startedAt || null,
      job: job && (!job.done || Date.now() - job.endedAt < 120000) ? { action: job.action, line: job.line, done: job.done, error: job.error, startedAt: job.startedAt } : null,
    };
    if (job && !job.done) return { ...base, state: job.action === 'stop' || job.action === 'delete' ? 'stopping' : 'starting', note: jobNote(job) };
    if (!c || c.state === 'created' || c.state === 'exited' || c.state === 'dead') {
      const failed = job?.error || (c && c.state !== 'created' && ![0, 137, 143].includes(c.exitCode));
      if (!failed && !c?.oom) return { ...base, state: 'off', note: '' };
      const text = job?.error || (c?.oom ? 'It ran out of memory.' : await logs(node.id, 15));
      const known = explainFailure(text);
      return { ...base, state: 'error', note: known ? `${known.cause} ${known.fix}` : job?.error || c?.error || text.split('\n').pop().slice(0, 200) };
    }
    // A mint gives up and tries again while LND is not ready. That is not a problem of the mint.
    if (borrows(node) && !['ok', 'syncing'].includes(read[node.needs]?.state)) return { ...base, state: 'starting', note: `Waiting for ${node.needs}.` };
    if (c.state === 'restarting') {
      const known = explainFailure(await logs(node.id, 25));
      return { ...base, state: 'error', note: known ? `${known.cause} ${known.fix}` : 'It keeps stopping right after it starts. Its log says why.' };
    }
    if (c.state === 'running') measure(node).catch(() => {});
    try { const r = { ...base, ...(await READERS[node.kind](node, read)) }; return { ...r, diskBytes: Math.max(r.diskBytes || 0, base.diskBytes) || undefined }; }
    catch (e) { return { ...base, state: 'attention', note: `It runs but does not answer: ${String(e.message).split('\n').pop().slice(0, 160)}` }; }
  };
  // Bitcoin first: the others compare their height with it. Then what waits for Lightning.
  const late = ['federation', 'gateway', 'cashu', 'ark'];
  for (const kinds of [['bitcoin'], Object.keys(KINDS).filter((k) => k !== 'bitcoin' && !late.includes(k)), late]) {
    await Promise.all(NODES.filter((n) => kinds.includes(n.kind)).map(async (n) => { read[n.id] = await readOne(n); }));
  }
  const up1 = NODES.find((n) => cons[n.id]?.state === 'running');
  const space = await nodeSpace(dock, up1 ? await innerDisk(up1.id) : null, sys);
  return { at: Date.now(), system: sys, docker: dock, space, nodes: NODES.map((n) => read[n.id]), updates: updates() };
}
const jobNote = (j) => (j.line && /pull|download|extract/i.test(j.line) ? 'Downloading its software.' : /build|compil|#\d+/i.test(j.line) ? 'Building its software. The first time takes a while.' : j.action === 'stop' ? 'Saving its data before it stops.' : j.action === 'delete' ? 'Deleting its data.' : 'Starting.');

function tuningOf(node) {
  const saved = getNode(node.id), out = {};
  for (const [k, t] of Object.entries(TUNING)) {
    if (!tunes(t, node) || (t.mode && t.mode !== modeOf(node))) continue;
    out[k] = saved[k] ?? t.start ?? (k === 'prune_gb' ? PRUNE_DEFAULT_GB[node.network] : null);
  }
  return out;
}

// ---------------------------------------------------------------- acting

export class NodeError extends Error {}
export function mustFind(id) {
  const node = nodeById(id);
  if (!node) throw new NodeError(`There is no node called "${id}". The nodes are: ${NODES.map((n) => n.id).join(', ')}.`);
  return node;
}
/** Only the nodes in Docker can be started, stopped and changed here. */
function mustRun(id) {
  const node = mustFind(id);
  if (connectionOf(id)) throw new NodeError(`${id} is a node you connected. I only look at it: start, stop and change it where it runs.`);
  return node;
}

/** Refuses while Docker is still working on one of these nodes, so two jobs never cross. */
function idle(ids) {
  const id = ids.find((x) => jobs.get(x) && !jobs.get(x).done);
  if (id) throw new NodeError(`${id} is still ${{ start: 'starting', stop: 'stopping', restart: 'restarting', delete: 'being deleted' }[jobs.get(id).action]}. Wait until that ends, then try again.`);
}

/** What starting a node would do: what else starts, the space it takes, and any reason not to. now: a snapshot, only for tests. */
export async function checkStart(id, wantedMode, now) {
  const node = mustRun(id), snap = now || await snapshot();
  const mode = wantedMode || modeOf(node);
  if (!hasMode(node, mode)) throw new NodeError(`${node.label} has no mode "${mode}". Its modes are: ${Object.keys(node.modes).join(', ')}.`);
  if (snap.docker.state !== 'running') throw new NodeError(snap.docker.state === 'missing' ? 'Docker is not installed yet, and every node runs in Docker.' : 'Docker is not running. Start it first.');
  const seen = (n) => snap.nodes.find((x) => x.id === n.id);
  const list = [], problems = [];
  // What a node needs goes before it, and what that needs before that.
  const add = (n, m) => { if (list.some((x) => x.node.id === n.id)) return; for (const id of needsOf(n, m)) { const base = nodeById(id); if (!spends(n, base, seen(base))) add(base, baseModeOf(n, base)); } list.push({ node: n, mode: m }); };
  const baseModeOf = (node, base) => {
    if (connectionOf(base.id)) throw new NodeError(borrows(node) ? `${node.label} pays from its LND, so ${base.id} has to run in this dashboard. The one you connected is only looked at.` : node.kind === 'lightning' ? `${node.label} can only join a Bitcoin node that runs in this dashboard, and ${base.id} is one you connected. Start it in light mode, which needs none.` : `${node.label} reads the files of its Bitcoin node, so ${base.id} would have to run in this dashboard. The one you connected does not.`);
    let baseMode = modeOf(base);
    if (node.needsMode && baseMode !== node.needsMode) {
      if (seen(base).hasData) throw new NodeError(`${node.label} needs ${base.id} in full mode, and ${base.id} already has pruned data. Delete the data of ${base.id} and start it in full mode, or leave ${node.label} out.`);
      baseMode = node.needsMode;
    }
    return baseMode;
  };
  add(node, mode);
  if (mode !== modeOf(node)) checkModeChange(node, mode, snap);
  let needGB = 0;
  for (const x of list) {
    const s = seen(x.node), size = modeSizeGB(x.node, x.mode, getNode(x.node.id));
    needGB += s.state === 'ok' ? 0 : Math.max(size - (s.diskBytes || 0) / 1e9, 0); // what still has to download
  }
  // Nodes that are still downloading will take their share too.
  const promised = snap.nodes.filter((n) => n.state === 'syncing' && !list.some((x) => x.node.id === n.id)).reduce((s, n) => s + Math.max(n.sizeGB - (n.diskBytes || 0) / 1e9, 0), 0);
  const freeGB = snap.space.free === null ? null : gb(snap.space.free);
  const leftGB = freeGB === null ? null : Math.round(freeGB - promised - needGB);
  if (leftGB !== null && leftGB < 10) problems.push(`It needs about ${Math.round(needGB)} GB, and there are ${Math.round(freeGB)} GB free${promised > 1 ? `, of which other nodes still need ${Math.round(promised)} GB` : ''}.`);
  if (snap.space.fs === 'exfat') problems.push('Docker keeps its data on an exFAT drive, which can damage node databases. Use a drive formatted as APFS (Mac), ext4 (Linux) or NTFS (Windows).');
  const ramGB = snap.nodes.filter((n) => !['off', 'error'].includes(n.state) && !list.some((x) => x.node.id === n.id)).reduce((s, n) => s + nodeById(n.id).ramGB, 0) + list.reduce((s, x) => s + x.node.ramGB, 0);
  if (snap.docker.memBytes && ramGB > (snap.docker.memBytes / 1e9) * 0.9) problems.push(`With the nodes already running it would want about ${ramGB.toFixed(1)} GB of memory, and Docker has ${gb(snap.docker.memBytes)} GB.`);
  return { node, mode, list, running: list.map((x) => x.node.id).filter((i) => !['off', 'error'].includes(snap.nodes.find((n) => n.id === i).state)), needGB: Math.round(needGB * 10) / 10, freeGB, leftGB, problems, firstTime: !seen(node).hasData,
    // Nodes that would join mainnet for the first time, and whether old blocks would be deleted.
    newReal: list.filter((x) => x.node.network === 'mainnet' && !seen(x.node).hasData), prunes: mode !== modeOf(node) && mode === 'pruned' && seen(node).hasData };
}

/** On mainnet a node that pays from LND starts only beside one that already runs, with its wallet open and no more in its channels than the cap. */
function spends(node, base, now) {
  if (node.network !== 'mainnet' || !borrows(node) || now.connected) return false;
  if (!['ok', 'syncing'].includes(now.state)) throw new NodeError(`${node.label} pays from ${base.id}. Start ${base.id} first, and open its wallet.`);
  const cap = tuningOf(node).cap_sat;
  if (now.localSat > cap) throw new NodeError(`Your channels hold ${now.localSat.toLocaleString('en-US')} sats, and the cap of ${node.label} is ${cap.toLocaleString('en-US')}. The gateway could spend all of it, so raise the cap in its options only if you accept that, or keep less in your channels.`);
  return true;
}

function checkModeChange(node, mode, snap) {
  const using = snap.nodes.filter((n) => nodeById(n.id).needsMode && nodeById(n.id).needs === node.id && !['off', 'error'].includes(n.state));
  if (node.kind === 'bitcoin' && mode === 'pruned' && using.length) throw new NodeError(`${using[0].id} is running and needs ${node.id} in full mode. Stop it first.`);
  if (!snap.nodes.find((n) => n.id === node.id).hasData) return;
  if (node.kind === 'bitcoin' && mode === 'full') throw new NodeError(`${node.id} threw away its old blocks when it was pruned, so it cannot become full again. Delete its data first; it will then download everything again.`);
  if (node.kind === 'lightning') throw new NodeError(`The wallet of ${node.id} was made in its current mode, and LND does not allow switching. Delete its data first (that deletes the wallet), or keep the mode.`);
}

/** Another program may already use a node's port (a node you run outside Docker, for example). */
async function settlePorts(node) {
  const moved = [];
  const cons = await containers();
  if (cons[node.id]?.state === 'running') return moved;
  const taken = new Set(NODES.filter((n) => n.id !== node.id).flatMap((n) => [portOf(n), getNode(n.id).restPort || n.extraPorts?.REST]));
  const settle = async (now, key, name) => {
    if (await portFree(now)) return;
    let p = now;
    do { p = await nextFreePort(p + 1); } while (taken.has(p));
    setNode(node.id, { [key]: p });
    moved.push(`Port ${now} is already used by another program on this computer, so ${node.id} now uses ${p} for ${name}.`);
  };
  await settle(portOf(node), 'port', node.portUse);
  if (node.extraPorts) await settle(getNode(node.id).restPort || node.extraPorts.REST, 'restPort', 'REST');
  return moved;
}

/** Starts a node, and first the ones it needs. Returns at once; the job goes on. */
export async function startNode(id, wantedMode) {
  const plan = await checkStart(id, wantedMode);
  const notes = [], ids = plan.list.map((x) => x.node.id);
  idle(ids);
  // A program with no data here yet starts on the newest release. One with data waits for a yes.
  const { nodes } = await snapshot();
  for (const kind of new Set(plan.list.map((x) => x.node.kind))) {
    if (nodes.some((n) => n.kind === kind && n.hasData)) {
      const { version } = getVersion(kind);
      if (isSkipped(kind, version) && plan.list.some((x) => x.node.kind === kind && !nodes.find((n) => n.id === x.node.id).hasData)) notes.push(`It uses ${KINDS[kind].software} ${version}, like your other ${KINDS[kind].software} nodes with data. That release can freeze while it syncs for the first time. A new one will show an Update button here.`);
      continue;
    }
    const before = getVersion(kind).version, { version } = startVersion(kind, latest[kind]);
    if (version !== before) notes.push(`It uses ${KINDS[kind].software} ${version}, ${newer(version, before) ? 'the newest official release' : `because ${before} can freeze while it syncs for the first time`}.`);
  }
  for (const { node, mode } of plan.list) {
    setNode(node.id, { mode, started: true });
    notes.push(...await settlePorts(node));
  }
  startJob(ids, 'start', (line) => bringUp(ids, line).finally(forget));
  forget();
  return { started: ids, notes, plan };
}
export async function stopNode(id) {
  const node = mustRun(id), snap = await snapshot();
  const users = snap.nodes.filter((n) => !n.connected && leansOn(id, n) && !['off', 'error'].includes(n.state)).map((n) => n.id);
  idle([id]);
  startJob(id, 'stop', (line) => stop(id, line).finally(forget));
  forgetExtra(id); forget();
  return { stopped: node.id, users };
}
export async function restartNode(id) {
  mustRun(id);
  if ((await snapshot()).nodes.find((n) => n.id === id).container !== 'running') { await startNode(id); return { restarted: id }; }
  idle([id]);
  startJob(id, 'restart', async (line) => { const r = await stop(id, line); forgetExtra(id); return r.error ? r : bringUp([id], line).finally(forget); });
  forget();
  return { restarted: id };
}
export async function deleteNodeData(id) {
  mustRun(id);
  const snap = await snapshot();
  const users = snap.nodes.filter((n) => { const x = nodeById(n.id); return (x.needs === id || x.with?.includes(id)) && n.container; }), up1 = users.filter((n) => !['exited', 'created', 'dead'].includes(n.container)).map((n) => n.id);
  if (up1.length) throw new NodeError(`Stop ${up1.join(' and ')} first: ${up1.length > 1 ? 'they are' : 'it is'} connected to the data of ${id}.`);
  idle([id, ...users.map((n) => n.id)]);
  startJob(id, 'delete', async (line) => {
    try { await takeBack(nodeById(id)); const r = await removeData(id, users.map((n) => n.id), line); if (!r.error) setNode(id, { started: undefined, diskBytes: undefined }); return r; }
    finally { forgetExtra(id); samples.delete(id); measured.delete(id); forget(); }
  });
  forget();
  return { deleting: id };
}

// ---------------------------------------------------------------- new releases

const latest = {}; // kind → { version, value, notes }
/** Asks the official sources for new releases. Never fails: without internet nothing changes. */
export async function checkUpdates(find = findLatest) {
  await Promise.all(Object.keys(SOURCES).map(async (kind) => { try { latest[kind] = await find(kind); } catch (e) { console.error(`new version of ${KINDS[kind].software}: ${e.message}`); } }));
  forget();
  return updates();
}
/** Releases newer than what this computer runs: [{ kind, software, from, to, notes }] */
export const updates = () => Object.keys(SOURCES).filter((k) => latest[k] && newer(latest[k].version, getVersion(k).version))
  .map((kind) => ({ kind, software: KINDS[kind].software, from: getVersion(kind).version, to: latest[kind].version, notes: latest[kind].notes }));

/** Moves a program to its newest release and restarts its running nodes. Returns what it did. */
export async function updateSoftware(kind) {
  const u = updates().find((x) => x.kind === kind);
  if (!u) return { unchanged: true, version: getVersion(kind).version };
  const ids = (await snapshot()).nodes.filter((n) => n.kind === kind && n.container === 'running').map((n) => n.id);
  idle(ids);
  setVersion(kind, latest[kind]);
  if (ids.length) startJob(ids, 'restart', (line) => bringUp(ids, line).finally(forget));
  forget();
  return { ...u, restarting: ids };
}

/** Changes a mode, port or setting. A running node restarts to use it. */
export async function changeNode(id, setting, value) {
  const node = mustRun(id), snap = await snapshot(), seen = snap.nodes.find((n) => n.id === id);
  idle([id]);
  if (setting === 'mode') {
    if (!hasMode(node, value)) throw new NodeError(`${node.label} has no mode "${value}". Its modes are: ${Object.keys(node.modes).join(', ')}.`);
    if (value === modeOf(node)) return { unchanged: true, message: `${id} is already in that mode.` };
    checkModeChange(node, value, snap);
    setNode(id, { mode: value });
  } else if (setting === 'port') {
    const p = Number(value);
    if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new NodeError('A port is a whole number from 1024 to 65535.');
    if (p !== portOf(node) && (!(await portFree(p)) || NODES.some((n) => n.id !== id && portOf(n) === p))) throw new NodeError(`Port ${p} is taken. ${await nextFreePort(p + 1)} is free.`);
    setNode(id, { port: p });
  } else {
    const t = Object.hasOwn(TUNING, setting) && TUNING[setting], v = Number(value);
    if (!t || !tunes(t, node)) throw new NodeError(`${id} has no setting "${setting}". It has: ${['mode', 'port', ...Object.keys(TUNING).filter((k) => tunes(TUNING[k], node))].join(', ')}.`);
    if (t.mode && modeOf(node) !== t.mode) throw new NodeError(`${setting} only applies in ${t.mode} mode.`);
    if (!Number.isInteger(v) || v < t.min || v > t.max) throw new NodeError(`${setting} is a whole number from ${t.min} to ${t.max}${t.unit ? ` ${t.unit}` : ''}.`);
    const half = Math.floor(totalmem() / 2e6);
    if (setting === 'dbcache' && v > half) throw new NodeError(`${v} MB is too much for this computer. The most is half its memory, ${half} MB.`);
    setNode(id, { [setting]: v });
  }
  const restart = seen.container === 'running';
  if (restart) { forgetExtra(id); startJob(id, 'restart', (line) => bringUp([id], line).finally(forget)); }
  forget();
  return { changed: { [setting]: value }, restarting: restart };
}

/** Mines blocks on the practice network, to a throwaway wallet or to the practice LND. */
export async function minePractice(count = 1, toLightning = false) {
  const node = mustRun('btc-regtest'), n = Math.min(Math.max(Math.round(Number(count) || 1), 1), 200);
  const cli = async (...a) => { const r = await bitcoinCli(node, a); if (r.code !== 0) throw new NodeError((r.err || r.out).split('\n').pop()); return r.out; };
  let address;
  if (toLightning) {
    const r = await lncli(nodeById('lnd-regtest'), ['newaddress', 'p2tr']);
    if (r.code !== 0) throw new NodeError('Start lnd-regtest first.');
    address = JSON.parse(r.out).address;
  } else {
    if (!JSON.parse(await cli('listwallets')).includes('practice')) await cli('createwallet', 'practice').catch(() => cli('loadwallet', 'practice'));
    address = await cli('-rpcwallet=practice', 'getnewaddress');
  }
  await cli('generatetoaddress', String(n), address);
  // Mined coins can be spent only after 100 more blocks.
  if (toLightning) await cli('generatetoaddress', '100', 'bcrt1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqdku202');
  forget();
  return { mined: toLightning ? n + 100 : n, height: Number(await cli('getblockcount')) };
}
export { KINDS, NETWORKS };
