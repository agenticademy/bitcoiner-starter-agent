// How nodes earn points and achievements. Nothing here reads a file, a clock or the network, because
// two sides run it: this dashboard, and the leaderboard at agenticademy.org, which keeps its own copy
// and counts by its own clock. Change both together.
//
// A node earns its daily points when it starts and again after every whole day without a stop:
// 2 on mainnet, 1 on a test network, 0 on regtest. The Fedimint gateway earns nothing on mainnet: points must never be
// a reason to put money at risk for others. The practice federation, which only serves the gateway, earns nothing. A Bitcoin node that finishes checking its chain
// earns 10 more, once per network.
export const HOUR = 3600_000, DAY = 24 * HOUR;
export const SYNC_POINTS = 10;
/** A restart this short keeps the run going, so nobody has to choose between points and an update. */
export const GRACE = HOUR;
const SAME = 5 * 60_000; // two readings of one start time can differ by a little

/** Points a day. The Nostr relay has no network of its own and holds real notes, so it counts as mainnet. */
export function weightOf(id) {
  if (id === 'nostr-relay') return 2;
  const network = /^(?:btc|lnd|ord)-(mainnet|signet|testnet4)$/.exec(id)?.[1];
  if (/^(?:gateway|cashu|ark)-signet$/.test(id)) return 1;
  return network ? (network === 'mainnet' ? 2 : 1) : 0;
}
export const SYNC_NETWORKS = ['mainnet', 'signet', 'testnet4'];

const kindOf = (id) => id.split('-')[0];
const best = (book) => Math.max(0, ...Object.values(book.nodes).map((n) => n.best));
const running = (book, now) => Object.entries(book.nodes).filter(([, n]) => now - n.seen < HOUR);
const long = (days) => (book) => best(book) >= days;
/** In the order they usually come. Every one is about keeping a node up, not about how much was done. */
export const ACHIEVEMENTS = [
  { id: 'start', name: 'Lights on', about: 'Start a node that counts, on a test network or mainnet.', has: (b) => Object.keys(b.nodes).length > 0 },
  { id: 'day', name: 'Around the clock', about: 'Keep one node up for a whole day.', days: 1, has: long(1) },
  { id: 'sync', name: 'Verified, not trusted', about: 'Check a whole Bitcoin chain with your own node.', has: (b) => b.synced.length > 0 },
  { id: 'mainnet', name: 'The real thing', about: 'Keep a mainnet node up for a whole day.', has: (b) => Object.entries(b.nodes).some(([id, n]) => id.endsWith('-mainnet') && n.best >= 1) },
  { id: 'week', name: 'A steady week', about: 'Keep one node up for 7 days without a stop.', days: 7, has: long(7) },
  { id: 'trio', name: 'Bitcoin, Lightning and Nostr', about: 'Keep one of each up at the same time, all for 7 days.', has: (b, now) => { const k = new Set(running(b, now).filter(([, n]) => n.days >= 7).map(([id]) => kindOf(id))); return ['btc', 'lnd', 'nostr'].every((x) => k.has(x)); } },
  { id: 'month', name: 'Thirty days', about: 'Keep one node up for 30 days without a stop.', days: 30, has: long(30) },
  { id: 'chains', name: 'Every chain', about: 'Check all three chains: mainnet, signet and testnet4.', has: (b) => SYNC_NETWORKS.every((n) => b.synced.includes(n)) },
  { id: 'hundred', name: 'One hundred days', about: 'Keep one node up for 100 days without a stop.', days: 100, has: long(100) },
  { id: 'year', name: 'A whole year', about: 'Keep one node up for 365 days without a stop.', days: 365, has: long(365) },
];

/** What is kept: totals and each node's current run. No list of what happened when. */
export const emptyBook = () => ({ points: 0, nodes: {}, synced: [], badges: [] });

/**
 * Adds what is up right now to the book, and returns the new book.
 * up: the nodes that answer and when each one started. synced: networks fully checked.
 * @param {any} book
 * @param {{ up?: { id: string, since: number }[], synced?: string[] }} seen
 * @param {number} now
 */
export function count(book, seen, now) {
  const { up = [], synced = [] } = seen;
  const next = { ...book, nodes: { ...book.nodes }, synced: [...book.synced], badges: [...book.badges] };
  for (const { id, since } of up) {
    const pay = weightOf(id), was = next.nodes[id];
    if (!pay || !Number.isFinite(since)) continue;
    const from = Math.min(since, now), goesOn = was && (from <= was.start + SAME || from - was.seen <= GRACE);
    let n = goesOn ? { ...was } : { start: from, days: 0, best: was?.best || 0, paid: was?.paid ?? null };
    // The points of a start come at most once a day, or stopping and starting would pay more than staying up.
    if (!goesOn && (n.paid === null || from - n.paid >= DAY)) { next.points += pay; n.paid = from; }
    const days = Math.floor((now - n.start) / DAY);
    if (days > n.days) { next.points += (days - n.days) * pay; n = { ...n, days, best: Math.max(n.best, days), paid: n.start + days * DAY }; }
    next.nodes[id] = { ...n, seen: now };
  }
  for (const network of synced) if (SYNC_NETWORKS.includes(network) && !next.synced.includes(network)) { next.synced.push(network); next.points += SYNC_POINTS; }
  for (const a of ACHIEVEMENTS) if (!next.badges.includes(a.id) && a.has(next, now)) next.badges.push(a.id);
  return next;
}
export const bestDays = best;
/** Every achievement, with whether it is earned and how far a run is on the way to it. */
export const achievementsOf = (book) => ACHIEVEMENTS.map(({ id, name, about, days }) => ({ id, name, about, has: book.badges.includes(id), goal: days || null, days: days ? Math.min(best(book), days) : null }));
