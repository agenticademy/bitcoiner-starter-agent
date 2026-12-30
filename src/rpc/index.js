// The methods of every kind of node: search them, and call the ones the agent may call.
import { readFileSync } from 'node:fs';
import { containerName, docker, exec, web } from '../docker.js';
import { nodeById } from '../catalog.js';
import { getNode } from '../config.js';
import { askBitcoin, askLnd, askRelay, askWeb, connectionOf } from '../connected.js';
import { riskOf } from './risk.js';

const load = (name) => JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), 'utf8'));
export const RPC = { bitcoin: load('bitcoin'), lightning: load('lightning'), ord: load('ord'), nostr: load('nostr'), tor: load('tor') };

export const methodOf = (kind, name) => RPC[kind]?.methods.find((m) => m.name === name);
export const riskFor = (kind, name) => (kind === 'bitcoin' || kind === 'lightning' ? riskOf(kind, name) : methodOf(kind, name)?.risk || 'user');

// Words people use that the official descriptions leave out.
const ALSO = {
  getmempoolinfo: 'minimum min fee rate accept mempool size waiting transactions', getnetworkinfo: 'relay fee version connections', estimatesmartfee: 'fee rate estimate confirm',
  getblockchaininfo: 'sync progress pruned height disk', getblockhash: 'block number height', getpeerinfo: 'peers connected', getrawtransaction: 'look up find transaction', getmempoolentry: 'transaction mempool waiting',
  'tor-status': 'connected bootstrap private', 'relay-status': 'reachable port bandwidth fingerprint', 'new-circuits': 'identity path',
  scantxoutset: 'balance unspent coins address', gettxoutsetinfo: 'supply utxo unspent', gettxout: 'unspent coin spent', getinfo: 'sync alias pubkey version', listchannels: 'channels capacity', feereport: 'routing fees earned', walletbalance: 'coins balance', channelbalance: 'lightning balance',
};
export function searchMethods(kind, query = '') {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const scored = RPC[kind].methods.map((m) => {
    const name = m.name.toLowerCase(), text = `${m.group} ${m.about}`.toLowerCase(), also = (ALSO[m.name] || '').split(' ');
    return { m, score: words.reduce((s, w) => s + (name === w ? 6 : name.includes(w) ? 3 : 0) + (text.includes(w.replace(/s$/, '')) ? 1 : 0) + (also.some((x) => x.replace(/s$/, '') === w.replace(/s$/, '')) ? 3 : 0), 0) };
  });
  return (words.length ? scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score) : scored).map((s) => s.m);
}

/** The exact command a person can paste in a terminal. */
export function terminalCommand(node, method, params = []) {
  const quoted = params.map((p) => (/^[\w.:=@/-]+$/.test(p) ? p : `'${String(p).replace(/'/g, `'\\''`)}'`)).join(' ');
  const c = containerName(node.id), tail = `${method}${quoted ? ` ${quoted}` : ''}`;
  if (node.kind === 'bitcoin') return `docker exec -it -u bitcoin ${c} bitcoin-cli -chain=${chainOf(node)} ${tail}`;
  if (node.kind === 'lightning') return `docker exec -it ${c} lncli --network=${node.network} ${tail}`;
  if (node.kind === 'nostr') return `docker exec -it -w /app ${c} ./${tail.startsWith('strfry') ? tail : `strfry ${tail}`}`;
  if (node.kind === 'tor') return `docker logs ${c}`;
  return `curl -H 'Accept: application/json' http://127.0.0.1:${getNode(node.id).port || node.port}/${[method, ...params].join('/')}`;
}

const chainOf = (node) => (node.network === 'mainnet' ? 'main' : node.network);
/** Both answer { code, out, err }, from a node in Docker or from one the user connected. */
export const bitcoinCli = (node, args, opts = {}) => (connectionOf(node.id) ? askBitcoin(node, args, opts) : exec(node.id, ['bitcoin-cli', `-chain=${chainOf(node)}`, '-rpcclienttimeout=25', ...args], { user: 'bitcoin', timeout: 30000, ...opts }));
// readonly: with LND's own read-only credential, so LND itself refuses to spend, sign or make an address.
export const lncli = (node, args, { readonly = false, ...opts } = {}) => (connectionOf(node.id) ? askLnd(node, args, opts) : exec(node.id, ['lncli', `--network=${node.network}`,
  ...(readonly ? [`--macaroonpath=/root/.lnd/data/chain/bitcoin/${node.network}/readonly.macaroon`] : []), ...args], { timeout: 30000, ...opts }));

const cleanError = (text) => text.replace(/^\[lncli\]\s*/gm, '').replace(/rpc error: code = \w+ desc = /g, '').replace(/^error code: -?\d+\s*error message:\s*/i, '').trim().slice(0, 500);
const parse = (text) => { try { return JSON.parse(text); } catch { return text; } };

// Bitcoin Core writes amounts in BTC and fee rates in BTC per 1,000 vbytes. Small models get the zeros wrong when they convert.
const RATES = /^(feerate|mempoolminfee|minrelaytxfee|incrementalrelayfee|relayfee|incrementalfee|minfeefilter|estimated_feerate|effective-feerate|paytxfee|chunk_?feerate|blockmintxfee)$/;
const AMOUNTS = /^(value|amount|fee|total_fee|total_amount|total_unspendable_amount|base|modified|ancestor|descendant|chunk|chunkfee|balance|prevout_spent|new_outputs_ex_coinbase|coinbase|unspendable|genesis_block|bip30|scripts|unclaimed_rewards)$/;
const plain = (n) => (Math.round(n * 1e8) / 1e8).toFixed(8).replace(/\.?0+$/, '');
/** The same result with sats beside every BTC amount, and sats per vbyte beside every fee rate. */
export function withSats(value, key = '') {
  if (Array.isArray(value)) return value.map((v) => withSats(v, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withSats(v, k)]));
  if (typeof value !== 'number') return value;
  if (RATES.test(key)) return `${plain(value)} BTC per kvB = ${Math.round(value * 1e8) / 1000} sats per vbyte`;
  if (AMOUNTS.test(key)) return `${plain(value)} BTC = ${Math.round(value * 1e8).toLocaleString('en-US')} sats`;
  return value;
}
/** What a model reads. The page shows the answer as the node gave it. */
export const readable = (kind, method, result) => (kind === 'bitcoin' && !/^getblock(stats|template)$/.test(method) ? withSats(result) : result);

/** Calls a method and returns its result. Throws an Error a person can read. The callers check its risk first; on Lightning, LND checks it again. */
export async function callMethod(id, method, params = []) {
  const node = nodeById(id);
  const args = params.map((p) => (typeof p === 'string' ? p : JSON.stringify(p)));
  if (args.length > 12 || args.some((a) => a.length > 4000 || a.includes('\0'))) throw new Error('Too many or too long parameters.');
  if (node.kind === 'bitcoin' || node.kind === 'lightning') {
    if (!/^[a-z][a-z0-9._-]*$/i.test(method)) throw new Error('That is not a method name.');
    // lncli's own options could point it at another node, or at a file.
    if (node.kind === 'lightning' && args.some((a) => /^--?(rpcserver|lnddir|tlscertpath|no-macaroons|macaroon\w*|network|chain|profile|socksproxy|metadata|insecure)\b/.test(a))) throw new Error('That option is not allowed here.');
    const r = node.kind === 'bitcoin' ? await bitcoinCli(node, [method, ...args]) : await lncli(node, [method, ...args], { readonly: riskOf('lightning', method) !== 'change' });
    if (r.code !== 0) throw new Error(cleanError(r.err || r.out) || `${method} failed`);
    return parse(r.out);
  }
  if (node.kind === 'ord') {
    const path = [method, ...args].map(encodeURIComponent).join('/').replace(/%3A/gi, ':');
    const r = await page(node, path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    if (!r.ok) throw new Error(text.trim().slice(0, 300) || `ord answered ${r.status}: not found`);
    return parse(text);
  }
  if (node.kind === 'tor') return torMethod(id, method);
  if (method === 'relay-info') return relayInfo(node);
  const filter = JSON.stringify(parse(args[0] || '{}'));
  if (!filter.startsWith('{')) throw new Error('The filter must be a JSON object, like {"kinds":[1]}.');
  if (connectionOf(id)) {
    if (method === 'count') return askRelay(node, 'COUNT', JSON.parse(filter));
    if (method === 'scan') return askRelay(node, 'REQ', { ...JSON.parse(filter), limit: Math.min(JSON.parse(filter).limit || 20, 20) });
    throw new Error(`${method} works only where the relay runs.`);
  }
  if (method === 'db-info') return (await inApp(id, ['info'])).out;
  if (method === 'count') return Number((await inApp(id, ['scan', '--count', filter])).out) || 0;
  if (method === 'scan') return (await inApp(id, ['scan', JSON.stringify({ ...JSON.parse(filter), limit: Math.min(JSON.parse(filter).limit || 20, 20) })])).out.split('\n').filter(Boolean).map(parse);
  throw new Error(`Unknown method ${method}.`);
}

// Tor answers on a control port that only its container reaches, to whoever can read its cookie. The cookie never leaves the container.
const TOR_ASK = `c=$(od -An -tx1 -v /var/lib/tor/control_auth_cookie | tr -d ' \\n') && { printf 'AUTHENTICATE %s\\r\\n' "$c"; for q in "$@"; do printf '%s\\r\\n' "$q"; done; printf 'QUIT\\r\\n'; } | nc -w 5 127.0.0.1 9051`;
/** The answers to some GETINFO questions: { question: text }. One that Tor has no answer for is left out. */
export async function torInfo(id, asks) {
  const r = await exec(id, ['sh', '-c', TOR_ASK, 'tor', ...asks.map((a) => `GETINFO ${a}`)], { timeout: 15000 });
  if (!/^250 OK/m.test(r.out)) throw new Error(cleanError(r.err || r.out).split('\n').pop() || 'Tor does not answer.');
  return Object.fromEntries([...r.out.matchAll(/^250-([^=\r\n]+)=(.*?)\r?$/gm)].map((m) => [m[1], m[2]]));
}
/** Without an address of its own, Tor says "reached" before it has tried anything. */
export const torReached = (i) => !!i['address/v4'] && i['status/reachability-succeeded/or'] === '1';
/** It used its share of the month. */
export const torRests = (i) => !!i['accounting/hibernating'] && i['accounting/hibernating'] !== 'awake';
const TOR_FACTS = ['version', 'status/bootstrap-phase', 'network-liveness', 'uptime', 'traffic/read', 'traffic/written'];
async function torMethod(id, method) {
  if (method === 'tor-status') return torInfo(id, TOR_FACTS);
  if (method === 'relay-status') {
    const i = await torInfo(id, ['fingerprint', 'address/v4', 'status/reachability-succeeded/or', 'accounting/hibernating', 'accounting/bytes', 'accounting/interval-end']);
    if (!i.fingerprint) throw new Error('It runs in private mode, so it is not a relay.');
    return { fingerprint: i.fingerprint, reachedFromInternet: torReached(i), resting: torRests(i), monthBytesReadWritten: i['accounting/bytes'], monthEnds: i['accounting/interval-end'] };
  }
  if (method === 'new-circuits') { const r = await exec(id, ['sh', '-c', TOR_ASK, 'tor', 'SIGNAL NEWNYM'], { timeout: 15000 }); if ((r.out.match(/^250 OK/gm) || []).length < 2) throw new Error('Tor did not take it.'); return 'New connections take a new path from now on.'; }
  throw new Error(`Unknown method ${method}.`);
}

async function inApp(id, args) {
  const r = await docker(['exec', '-w', '/app', containerName(id), './strfry', ...args], { timeout: 20000 });
  if (r.code !== 0) throw new Error(cleanError(r.err).split('\n').pop());
  return r;
}
/** A web page of an ord server or a relay, from Docker or from one the user connected. */
export const page = (node, path, opts) => (connectionOf(node.id) ? askWeb(node, path, opts) : web(getNode(node.id).port || node.port, path, opts));
export async function relayInfo(node) {
  const r = await page(node, '', { headers: { Accept: 'application/nostr+json' }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`the relay answered ${r.status}`);
  return r.json();
}
