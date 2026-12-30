// Keeps the points and achievements of the nodes on this computer, and the place on the leaderboard
// if the user takes one. It keeps totals and each node's current run in data/score.json, not a history.
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { NODES } from './catalog.js';
import { getNode, getScore, getSecret, setScore, setSecret } from './config.js';
import { ACHIEVEMENTS, DAY, HOUR, achievementsOf, bestDays, count, emptyBook, weightOf } from './score-rules.js';
import { NO_TOR, TorError, overTor, torReady } from './tor.js';

export const BOARD = process.env.BITCOINER_BOARD || 'https://agenticademy.org/api/node-scores';
const EVERY = 5 * 60_000; // how often the leaderboard may be asked, and it refuses more on its side
const CHECK_IN = 12 * HOUR;
const UNWATCHED = 26 * HOUR; // see sinceOf

const load = () => ({ book: emptyBook(), board: null, ...getScore() });

// ---------------------------------------------------------------- what is up

/** It started and answers. A node with no peers yet answers too; one that only opens its files does not. */
const isUp = (n) => (n.kind === 'tor' ? n.state === 'ok' && !!n.relay?.reached : ['ok', 'syncing'].includes(n.state) || (n.state === 'attention' && [n.blocks, n.height, n.name].some((v) => v !== undefined)));
/**
 * When it started. Docker knows for its own nodes, also for the days the dashboard was closed. A node
 * the user connected may say how long it has been up (Bitcoin Core and ord do). LND and relays do not,
 * so their run counts from when the dashboard first saw them, while it sees them at least once a day.
 */
function sinceOf(n, was, now) {
  // A relay counts from when the internet first reached it, not from when it started.
  if (n.kind === 'tor') return was && (n.startedAt <= was.seen || n.startedAt - was.seen <= HOUR) ? was.start : now;
  if (n.startedAt) return n.startedAt;
  if (n.uptime) return now - n.uptime * 1000;
  return was && now - was.seen <= UNWATCHED ? was.start : now;
}
export function sight(nodes, book, now) {
  return {
    up: nodes.filter((n) => weightOf(n.id) && isUp(n)).map((n) => ({ id: n.id, since: sinceOf(n, book.nodes[n.id], now) })),
    synced: nodes.filter((n) => n.kind === 'bitcoin' && n.network !== 'regtest' && n.state === 'ok' && n.blocks > 0).map((n) => n.network),
  };
}
/** Counts what a snapshot shows. Returns the achievements that are new. */
export function track({ nodes }, now = Date.now()) {
  const kept = load(), book = count(kept.book, sight(nodes, kept.book, now), now);
  setScore({ ...kept, book });
  return ACHIEVEMENTS.filter((a) => book.badges.includes(a.id) && !kept.book.badges.includes(a.id)).map(({ id, name }) => ({ id, name }));
}

/** What the page shows. */
export function scoreView(now = Date.now()) {
  const { book, board } = load(), days = bestDays(book);
  return {
    points: book.points, best: days,
    nodes: Object.entries(book.nodes).filter(([, n]) => now - n.seen < HOUR).map(([id, n]) => ({ id, label: NODES.find((x) => x.id === id)?.label || id, pays: weightOf(id), days: n.days, next: n.start + (n.days + 1) * DAY })),
    achievements: achievementsOf(book),
    member: board ? { name: board.name } : null, tor: usesTor(),
  };
}

// ---------------------------------------------------------------- the leaderboard

export class BoardError extends Error {}
const SAYS = {
  closed: 'The leaderboard is not open right now. Your points here are safe.',
  name: 'Pick a name of 2 to 20 letters, numbers, spaces, - or _.',
  taken: 'Someone already has that name. Try another one.',
  busy: 'Many people are joining right now. Try again in a while.',
  full: 'The leaderboard is full for now.',
  soon: 'You can refresh once every 5 minutes.',
  gone: 'You are not on the leaderboard any more. Join again to come back.',
};
let last = null, asked = 0, sent = 0; // the board as it was, when it was asked for, and when the last message went out

/** A key made here, only for this. It proves that later messages come from the computer that joined. */
function identity(make) {
  let key = getSecret('leaderboard');
  if (!key && make) { key = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'); setSecret('leaderboard', key); }
  if (!key) return null;
  const secret = createPrivateKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'pkcs8' });
  return { secret, id: secret.export({ format: 'jwk' }).x };
}
async function ask(init) {
  const tor = usesTor();
  let r;
  try { r = await (tor ? overTor : fetch)(BOARD, { ...init, signal: AbortSignal.timeout(tor ? 60_000 : 20_000) }); }
  catch (e) { throw new BoardError(e instanceof TorError ? e.message : 'I cannot reach the leaderboard. Check your internet connection.'); }
  const body = await r.json().catch(() => ({}));
  if (r.ok) return body;
  throw Object.assign(new BoardError(SAYS[body.error] || (tor ? 'The site did not accept a message through Tor just now. Try again in a few minutes.' : 'The leaderboard did not accept that. Try again later.')), { code: body.error });
}
/** Sends which nodes that count are up and for how long. Never an address, an amount or a node's name. */
async function send(what, now) {
  const me = identity(what.do === 'join'), { book } = load();
  if (!me) throw new BoardError(SAYS.gone);
  sent = Math.max(now, sent + 1);
  const body = JSON.stringify({ v: 1, id: me.id, at: sent, ...what, ...(what.do === 'leave' ? {} : {
    up: Object.entries(book.nodes).filter(([, n]) => now - n.seen < 15 * 60_000).map(([id, n]) => ({ id, for: Math.round((now - n.start) / 1000) })),
    synced: book.synced,
  }) });
  return ask({ method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Signature': sign(null, Buffer.from(body), me.secret).toString('base64url') }, body });
}
const remember = (board) => setScore({ ...load(), board });
function took(r, now) { last = { ...r.board, you: r.you || null }; asked = now; return last; }

export async function join(name, now = Date.now()) {
  const r = await send({ do: 'join', name: String(name || '') }, now);
  remember({ name: r.you.name, at: now });
  return took(r, now);
}
export async function leave(now = Date.now()) {
  try { await send({ do: 'leave' }, now); } catch (e) { if (e.code !== 'gone') throw e; }
  setSecret('leaderboard', null); remember(null); last = null; asked = 0;
}
/**
 * Do the leaderboard and the look for new versions go only through Tor? What the user chose, and before
 * they choose, yes once they have started the Tor card. When it is off nothing goes out another way.
 */
export const usesTor = () => load().tor ?? !!getNode('tor').started;
/** The user's choice. It turns on only if there is a Tor to use. */
export async function useTor(on) {
  if (on) try { await torReady(); } catch { throw new BoardError(NO_TOR); }
  setScore({ ...load(), tor: !!on });
}
/** The board: from memory, or asked again if 5 minutes have passed. */
export async function board({ refresh = false } = {}, now = Date.now()) {
  if (last && (!refresh || now - asked < EVERY)) return { ...last, wait: Math.max(0, asked + EVERY - now) };
  const mine = load().board;
  let r = null;
  if (mine) {
    try { r = await send({ do: 'in' }, now); remember({ ...mine, at: now }); }
    catch (e) { if (e.code === 'gone') remember(null); else if (e.code !== 'soon') throw e; }
  }
  if (!r) r = { board: await ask({}), you: last?.you };
  return { ...took(r, now), wait: EVERY };
}
/** Every few minutes while the dashboard runs. Twice a day it also tells the leaderboard, if the user joined. */
export async function tick(snapshot, now = Date.now()) {
  const fresh = track(snapshot, now), mine = load().board;
  if (mine && now - mine.at >= CHECK_IN) await board({ refresh: true }, now).catch((e) => console.error('leaderboard:', e.message));
  return fresh;
}
