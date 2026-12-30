// The made-up computer behind the practice dashboard: which nodes run, their chains and their coins.
// Nothing here is real, and it all resets when the page closes. Numbers are round on purpose.
import { NODES, nodeById } from '../src/catalog.js';

const now = () => Date.now();
const SYNC_MS = 4 * 60_000; // a practice sync takes four minutes, not days
const TIP = { signet: 300_000, testnet4: 120_000, mainnet: 900_000 };

/** service → { running, data, startedAt, disk } */
export const services = Object.fromEntries(NODES.map((n) => [n.id, { running: false, data: false, startedAt: null, disk: 0 }]));
/** network → { blocks, tipAt } or, while it syncs, { from, since } */
const chains = { regtest: { blocks: 144, tipAt: now() - 4 * 60_000 } };
/** Lightning nodes: play money, in sats */
export const coins = {};
const emptyWallet = () => ({ onchain: 0, pending: 0, local: 0, remote: 0, channels: 0, opening: [], waiting: [], payments: [], txs: [] });

export const height = (network) => {
  const c = chains[network];
  if (!c) return { blocks: 0, headers: 0, progress: 0, tipAge: 0 };
  if (network === 'regtest') return { blocks: c.blocks, headers: c.blocks, progress: 1, tipAge: Math.round((now() - c.tipAt) / 1000) };
  const p = Math.min(c.from + (services[`btc-${network}`].running ? (now() - c.since) / SYNC_MS : 0), 1), blocks = Math.floor(TIP[network] * p);
  return { blocks, headers: TIP[network], progress: p, tipAge: Math.round((1 - p) * 2 * 365 * 86400) + 240 };
};

export function boot(id) {
  const s = services[id], n = nodeById(id);
  if (n.kind === 'bitcoin') {
    if (n.network === 'regtest') chains.regtest ||= { blocks: 0, tipAt: now() };
    else chains[n.network] = { from: chains[n.network]?.from || 0, since: now() };
  }
  if (n.kind === 'lightning') coins[id] ||= emptyWallet();
  Object.assign(s, { running: true, data: true, startedAt: now() });
}
export function halt(id) {
  const n = nodeById(id);
  if (n.kind === 'bitcoin' && n.network !== 'regtest' && chains[n.network]) chains[n.network].from = height(n.network).progress;
  services[id].running = false;
}
export function wipe(id) {
  const n = nodeById(id);
  halt(id);
  Object.assign(services[id], { data: false, startedAt: null });
  if (n.kind === 'bitcoin') delete chains[n.network];
  if (n.kind === 'lightning') delete coins[id];
}
export const diskBytes = (id) => {
  const n = nodeById(id);
  if (n.kind === 'bitcoin') return n.network === 'regtest' ? 18e6 : n.modes.full.sizeGB * 1e9 * height(n.network).progress;
  return ['nostr', 'tor'].includes(n.kind) ? 2e6 : 60e6;
};

const reward = (h) => Math.floor(5_000_000_000 / 2 ** Math.floor(h / 150)); // regtest halves every 150 blocks
/** Mines on the practice chain. Payments and channels that were waiting go through. */
export function mine(count, to) {
  const c = chains.regtest, w = coins['lnd-regtest'];
  for (let i = 0; i < count; i++) {
    c.blocks++;
    if (!w) continue;
    if (to === 'lnd-regtest') { w.onchain += reward(c.blocks); if (i === 0) w.txs.unshift({ at: now() / 1000, sat: reward(c.blocks) * count, height: c.blocks }); }
    settle(w, c.blocks);
  }
  c.tipAt = now();
}
export function settle(w, h) {
  for (const p of w.waiting) if (h > p.height) { w.onchain += p.sat; w.pending -= p.sat; p.done = true; }
  for (const o of w.opening) if (h >= o.height + 3) { w.local += o.sat; w.channels++; o.done = true; }
  w.waiting = w.waiting.filter((p) => !p.done); w.opening = w.opening.filter((o) => !o.done);
}

// What a visitor finds: a practice network with some coins, a relay, and a test node half way.
for (const id of ['btc-regtest', 'lnd-regtest', 'nostr-relay', 'btc-signet']) boot(id);
chains.signet.from = 0.62;
Object.assign(coins['lnd-regtest'], {
  onchain: 1_000_000, local: 600_000, remote: 400_000, channels: 1,
  payments: [{ at: now() / 1000 - 5400, out: true, sat: 2100, fee: 1, status: 'paid' }, { at: now() / 1000 - 9000, out: false, sat: 5000, memo: 'Practice coffee', status: 'received' }],
  txs: [{ at: now() / 1000 - 12000, sat: 1_600_000, height: 101 }],
});
for (const [i, id] of ['btc-regtest', 'lnd-regtest', 'nostr-relay', 'btc-signet'].entries()) services[id].startedAt = now() - (90 - i) * 60_000;
