// Nodes the user already runs, on this computer or another one: Bitcoin Core over RPC, LND over REST,
// ord and a Nostr relay over the web. The dashboard only looks at them. It never starts, stops or
// changes them, and LND gets a read-only credential, so LND itself refuses a payment. finder.js looks
// for them, and other.js reaches them over SSH. practice/ has none of this.
import { readFileSync } from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { getNode, getSecret, setNode, setSecret } from './config.js';
import { OtherError, closeTunnels, readFiles, tunnel } from './other.js';

export class ConnectError extends Error {}
/** { url, user?, cookie?, macaroon?, cert?, ssh?, container? }. With ssh, url and cookie are as seen from that computer. */
export const connectionOf = (id) => getNode(id).connected || null;
export const withPort = (u) => `${u.hostname}:${u.port || (u.protocol === 'https:' ? 443 : 80)}`;
export const placeOf = (c) => { const u = new URL(c.url); return c.ssh ? `${c.ssh.split('@').pop()}, port ${withPort(u).split(':').pop()}` : u.host; };
/** Its address from here. */
export async function addressOf(c) {
  if (!c.ssh) return c.url;
  const u = new URL(c.url), port = await tunnel(c.ssh, withPort(u));
  return `${u.protocol}//127.0.0.1:${port}/`;
}
const secretName = (id) => `node ${id}`;
export const file = (p, how) => { try { return readFileSync(p, how); } catch { return null; } };

// ---------------------------------------------------------------- where programs keep their files

const HOME = os.homedir(), DIRS = { darwin: path.join(HOME, 'Library', 'Application Support'), win32: process.env.LOCALAPPDATA || HOME }[process.platform] || HOME;
const inDir = (name) => (process.platform === 'linux' ? path.join(HOME, `.${name.toLowerCase()}`) : path.join(DIRS, name));
const BITCOIN_DIRS = [inDir('Bitcoin'), ...(process.platform === 'win32' ? [path.join(process.env.APPDATA || HOME, 'Bitcoin')] : [])];
export const cookiePlaces = (network) => BITCOIN_DIRS.map((d) => path.join(d, network === 'mainnet' ? '' : network, '.cookie'));
const LND_DIR = inDir('Lnd');
export const macaroonPlace = (network) => path.join(LND_DIR, 'data', 'chain', 'bitcoin', network, 'readonly.macaroon');

// ---------------------------------------------------------------- asking them

// Bitcoin Core writes a new cookie at every start. One on this computer is read every time; one in a
// container or on another computer is kept in memory, and read again when the node refuses it.
const cookies = new Map();
async function loginOf(c, password, again) {
  if (!c.cookie) return `${c.user}:${password || ''}`;
  if (!c.ssh && !c.container) return file(c.cookie, 'utf8')?.trim();
  const key = `${c.ssh} ${c.container} ${c.cookie}`;
  if (again || !cookies.has(key)) cookies.set(key, (await readFiles(c.ssh || null, [{ path: c.cookie, container: c.container }]))[0]?.toString().trim());
  if (!cookies.get(key)) cookies.delete(key);
  return cookies.get(key);
}

const failed = (err, code = 1) => ({ code, out: '', err });
const CHAIN = { mainnet: 'main', signet: 'signet', testnet4: 'testnet4', regtest: 'regtest' };

/** Answers like bitcoin-cli: { code, out, err }. */
export async function askBitcoin(node, args, { timeout = 30000 } = {}, c = connectionOf(node.id), password = getSecret(secretName(node.id))) {
  const [method, ...params] = args.filter((a) => !/^-(chain|rpc)/.test(a));
  const value = (p) => { try { const v = JSON.parse(p); return typeof v === 'number' && String(v) !== p ? p : v; } catch { return p; } };
  let r, url;
  try { url = await addressOf(c); } catch (e) { return failed(e.message); }
  const ask = async (again) => {
    const login = await loginOf(c, password, again);
    if (!login) throw new ConnectError('I cannot read its .cookie file. Is it running?');
    return fetch(url, { method: 'POST', redirect: 'error', headers: { Authorization: `Basic ${Buffer.from(login).toString('base64')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '1.0', id: 'dashboard', method, params: params.map(value) }), signal: AbortSignal.timeout(timeout) });
  };
  try {
    r = await ask();
    if (r.status === 401 && c.cookie && (c.ssh || c.container)) r = await ask(true);
  } catch (e) { return failed(e instanceof ConnectError || e instanceof OtherError ? e.message : `Nothing answers at ${placeOf(c)}.`); }
  if (r.status === 401 || r.status === 403) return failed(r.status === 401 ? 'It refused the user name or password.' : 'It does not accept this computer. Add rpcallowip to its bitcoin.conf.');
  const j = await r.json().catch(() => null);
  if (!j) return failed(`What answers at ${placeOf(c)} is not Bitcoin Core.`);
  if (j.error) return failed(`error code: ${j.error.code}\nerror message:\n${j.error.message}`);
  return { code: 0, out: typeof j.result === 'string' ? j.result : JSON.stringify(j.result), err: '' };
}

const enc = encodeURIComponent;
const REST = {
  state: () => '/v1/state', getinfo: () => '/v1/getinfo', walletbalance: () => '/v1/balance/blockchain', channelbalance: () => '/v1/balance/channels',
  listchannels: () => '/v1/channels', pendingchannels: () => '/v1/channels/pending', closedchannels: () => '/v1/channels/closed', listpeers: () => '/v1/peers',
  feereport: () => '/v1/fees', getnetworkinfo: () => '/v1/graph/info', version: () => '/v2/versioner/version',
  getnodeinfo: ([key]) => `/v1/graph/node/${enc(String(key).replace(/^--pub_key=/, ''))}`, getchaninfo: ([id]) => `/v1/graph/edge/${enc(String(id).replace(/^--chan_id=/, ''))}`,
  decodepayreq: ([pr]) => `/v1/payreq/${enc(String(pr).replace(/^--pay_req=/, ''))}`,
};
/** Answers like lncli, for the commands that only read. */
export async function askLnd(node, args, { timeout = 30000 } = {}, c = connectionOf(node.id), macaroon = getSecret(secretName(node.id))) {
  const [method, ...rest] = args.filter((a) => !/^--(network|macaroonpath)=/.test(a));
  if (!Object.hasOwn(REST, method)) return failed(`${method} is not available for a node you connected. Run it where that node runs.`);
  const key = c.macaroon ? file(c.macaroon)?.toString('hex') : macaroon;
  let u;
  try { u = new URL(await addressOf(c)); } catch (e) { return failed(e.message); }
  return new Promise((resolve) => {
    // Trusts only the certificate seen when the user connected it. LND signs its own.
    const q = https.request({ host: u.hostname, port: u.port, path: REST[method](rest), ca: c.cert, checkServerIdentity: () => undefined, headers: key ? { 'Grpc-Metadata-macaroon': key } : {}, timeout }, (r) => {
      let t = ''; r.setEncoding('utf8'); r.on('data', (d) => { if (t.length < 2_000_000) t += d; });
      r.on('end', () => { let j; try { j = JSON.parse(t); } catch { return resolve(failed(`What answers at ${placeOf(c)} is not LND.`)); } resolve(r.statusCode === 200 ? { code: 0, out: t, err: '' } : failed(j.message || `LND answered ${r.statusCode}.`)); });
    });
    q.on('timeout', () => q.destroy(new Error('timeout')));
    q.on('error', (e) => resolve(failed(/certificate|self.signed/i.test(e.message) ? 'Its certificate changed. If you renewed it, connect the node again.' : `Nothing answers at ${placeOf(c)}.`)));
    q.end();
  });
}

/** Reads a web address of an ord server or a relay the user connected. */
export async function askWeb(node, path, opts, c = connectionOf(node.id)) { return fetch(`${await addressOf(c)}${path}`, { redirect: 'error', ...opts }); }

/** Reads events from a relay: asks, collects and closes. It has no way to publish one. */
export async function askRelay(node, type, filter, c = connectionOf(node.id)) {
  const ws = new WebSocket((await addressOf(c)).replace(/^http/, 'ws')), events = [];
  return new Promise((resolve, reject) => {
    const end = (f, v) => { clearTimeout(timer); ws.close(); f(v); };
    const timer = setTimeout(() => end(reject, new Error('The relay did not answer in time.')), 15000);
    ws.onopen = () => ws.send(JSON.stringify([type, 'look', filter]));
    ws.onerror = () => end(reject, new Error('The relay does not answer.'));
    ws.onmessage = (m) => {
      let a; try { a = JSON.parse(m.data); } catch { return; }
      if (a[0] === 'EVENT') events.push(a[2]);
      else if (a[0] === 'EOSE') end(resolve, events);
      else if (a[0] === 'COUNT') end(resolve, a[2]?.count ?? 0);
      else if (a[0] === 'CLOSED' || a[0] === 'NOTICE') end(reject, new Error(`The relay refused: ${String(a.at(-1)).slice(0, 200)}`));
    };
  });
}

// ---------------------------------------------------------------- connecting one

function address(text, wanted) {
  let u;
  text = text.replace(/^ws(s?):/, 'http$1:');
  try { u = new URL(/^\w+:\/\//.test(text) ? text : `${wanted}//${text}`); } catch { throw new ConnectError('That address is not valid. It looks like 127.0.0.1:8332 or umbrel.local:8332.'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || (u.pathname !== '/' && u.pathname !== '')) throw new ConnectError('Write only the address and port, like 127.0.0.1:8332.');
  // Without https the password travels in the clear, so only at home.
  const home = /^(localhost|\[::1\]|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|[a-z0-9-]+(\.local|\.lan|\.home)?)$/i.test(u.hostname);
  if (u.protocol === 'http:' && !home) throw new ConnectError('For a node outside your home network, use https:// or a private network such as Tailscale, so nothing travels in the clear.');
  return u;
}
const seenCert = (u) => new Promise((resolve, reject) => {
  const s = tls.connect({ host: u.hostname, port: Number(u.port), servername: net(u.hostname) ? undefined : u.hostname, rejectUnauthorized: false, timeout: 8000 }, () => { const c = s.getPeerCertificate(); s.end(); resolve(`-----BEGIN CERTIFICATE-----\n${c.raw.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`); });
  const no = () => { s.destroy(); reject(new ConnectError(`No LND answers at ${u.host}. It needs its REST port, usually 8080.`)); };
  s.on('error', no); s.on('timeout', no);
});
const net = (host) => /^[\d.]+$|:/.test(host);

const other = (node, network) => `That one runs on ${network}, not on ${node.network}. Connect it on the card of its own network.`;
const oneOf = (chain) => Object.entries(CHAIN).find(([, v]) => v === chain)?.[0] || chain;
/** Asks a node who it is, and returns its network. Throws what a person can read. */
export async function whoIs(kind, c, secret = null) {
  if (kind === 'bitcoin') {
    const r = await askBitcoin(null, ['getblockchaininfo'], { timeout: 10000 }, c, secret);
    if (r.code !== 0 && !/-28/.test(r.err)) throw new ConnectError(r.err.split('\n').pop());
    return r.code === 0 ? oneOf(JSON.parse(r.out).chain) : null; // null: still starting
  }
  if (kind === 'lightning') {
    const r = await askLnd(null, ['getinfo'], { timeout: 10000 }, c, secret);
    if (r.code !== 0 && !/locked|not yet ready|starting/i.test(r.err)) throw new ConnectError(r.err);
    return (r.code === 0 && JSON.parse(r.out).chains?.[0]?.network) || null;
  }
  const what = kind === 'ord' ? 'an ord server' : 'a Nostr relay', headers = { Accept: kind === 'ord' ? 'application/json' : 'application/nostr+json' };
  let j;
  try { const r = await askWeb(null, kind === 'ord' ? 'status' : '', { headers, signal: AbortSignal.timeout(10000) }, c); j = await r.json().catch(() => ({})); }
  catch (e) { throw new ConnectError(e instanceof OtherError ? e.message : `Nothing answers at ${placeOf(c)}.`); }
  if (kind === 'ord' ? !j.chain : !Array.isArray(j.supported_nips)) throw new ConnectError(`What answers at ${placeOf(c)} is not ${what}${kind === 'ord' ? ', or its JSON API is off' : ''}.`);
  return kind === 'ord' ? j.chain : null;
}
export const certOf = async (c) => seenCert(new URL(await addressOf(c)));
/** LND writes what a macaroon may do in plain words inside it. */
export const canSpend = (hex) => /write|generate/.test(Buffer.from(hex, 'hex').toString('latin1'));

/** Tries the connection, and keeps it only if it answers and is the right network. */
export async function connectNode(node, { url, user, password, macaroon, found } = {}) {
  const u = address(String(url || `127.0.0.1:${node.extraPorts ? 8080 : node.port}`).trim(), node.kind === 'lightning' ? 'https:' : 'http:');
  let c = { url: u.href }, secret = null;
  if (node.kind === 'bitcoin') {
    if (found) { c.cookie = cookiePlaces(node.network).find((p) => file(p)); if (!c.cookie) throw new ConnectError('I found no Bitcoin Core of this network on this computer. Write its user name and password instead.'); } else {
      if (!user) throw new ConnectError('Write the user name and password from its bitcoin.conf (rpcuser and rpcpassword).');
      c.user = String(user); secret = String(password || '');
    }
  } else if (node.kind === 'lightning') {
    u.protocol = 'https:';
    c = { url: u.href };
    if (found) { c.macaroon = macaroonPlace(node.network); if (!file(c.macaroon)) throw new ConnectError('I found no LND of this network on this computer. Paste its read-only macaroon instead.'); } else {
      secret = String(macaroon || '').replace(/\s+/g, '').toLowerCase();
      if (!/^0201036c6e64[0-9a-f]{40,}$/.test(secret)) throw new ConnectError('Paste readonly.macaroon as hex. On its computer: od -An -tx1 -v readonly.macaroon | tr -d " \\n"');
      if (canSpend(secret)) throw new ConnectError('That macaroon can spend or change things, so I did not keep it. Give me readonly.macaroon, which can only look.');
    }
    c.cert = await certOf(c);
  }
  const network = await whoIs(node.kind, c, secret);
  if (network && node.network && network !== node.network) throw new ConnectError(other(node, network));
  keep(node, c, secret);
}
export function keep(node, c, secret = null) { disconnectNode(node); setSecret(secretName(node.id), secret); setNode(node.id, { connected: c }); }
export function disconnectNode(node) {
  const c = connectionOf(node.id);
  setSecret(secretName(node.id), null); setNode(node.id, { connected: undefined });
  if (c?.ssh) closeTunnels(c.ssh, withPort(new URL(c.url)));
}
