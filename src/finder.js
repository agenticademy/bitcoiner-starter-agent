// "Find my nodes": looks for Bitcoin Core, LND, ord and Nostr relays that already run, on this
// computer or on one other computer the user names, and connects them all to look at. It reads the
// list of running programs, their settings files, and the credentials made for reading: Bitcoin
// Core's .cookie and LND's readonly.macaroon. It never scans a network and never asks for admin.macaroon.
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { NODES, nodeById } from './catalog.js';
import { getComputers, getSecret, setComputer } from './config.js';
import { ConnectError, canSpend, certOf, connectionOf, cookiePlaces, file, keep, macaroonPlace, placeOf, whoIs, withPort } from './connected.js';
import { OtherError, PATHS, closeTunnels, hostName, readFiles, runOn } from './other.js';
import { hidden } from './realmoney.js';

const NETS = ['mainnet', 'testnet4', 'signet', 'regtest'], RPC = { mainnet: 8332, testnet4: 48332, signet: 38332, regtest: 18443 };
const posix = path.posix;

// ---------------------------------------------------------------- what runs there

const PROGRAM = /(?:^|\/)(bitcoind|bitcoin-qt|lnd|ord|strfry)$/i, KIND = { bitcoind: 'bitcoin', 'bitcoin-qt': 'bitcoin', lnd: 'lightning', ord: 'ord', strfry: 'nostr' };
// Programs with their arguments, the ports they listen on, and containers (never their environment,
// which may hold passwords). On Linux a container's program shows among the others, so it is left out there.
const LOOK = `sh -c '${PATHS}; echo "home $HOME"; echo "system $(uname -s)"
ps -axww -o pid= -o args= | grep -E "(^|[/ ])(bitcoind|[Bb]itcoin-[Qq]t|lnd|ord|strfry)( |\\$)" | grep -v grep | while read -r p l; do grep -qE "docker|containerd|libpod|kubepods" "/proc/$p/cgroup" 2>/dev/null || echo "program $p $l"; done
if command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP -sTCP:LISTEN -Fpn 2>/dev/null | sed "s/^/listen /"; fi
if command -v ss >/dev/null 2>&1; then ss -ltnpH 2>/dev/null | sed "s/^/socket /"; fi
if command -v docker >/dev/null 2>&1; then ids=$(docker ps -q --no-trunc 2>/dev/null </dev/null); if [ -n "$ids" ]; then docker inspect -f "{{json .Name}} {{json .Config.Image}} {{json .Path}} {{json .Args}} {{json .NetworkSettings.Ports}} {{json (index .Config.Labels \\"com.docker.compose.project\\")}}{{range .Mounts}} {{json .Destination}}{{end}}" $ids 2>/dev/null </dev/null | sed "s/^/container /"; fi; fi'`;

/** Splits a command line. ps joins the arguments with spaces, so a path with a space is put back together. */
export function argsOf(line) {
  const out = [];
  for (const w of line.trim().split(' ')) {
    if (!out.length || w.startsWith('-') || !/^-{1,2}[\w.-]+=/.test(out.at(-1))) out.push(w); else out[out.length - 1] += ` ${w}`;
  }
  return out;
}
/** Settings from arguments: -name=value, --name=value, --name value. */
export function options(args) {
  const o = {};
  args.forEach((a, i) => { const m = /^--?([\w.-]+)(?:=(.*))?$/s.exec(a); if (m) o[m[1].toLowerCase()] ??= m[2] ?? (args[i + 1] && !args[i + 1].startsWith('-') ? args[i + 1] : '1'); });
  return o;
}
/** Settings files of Bitcoin Core and LND: { '': {...}, signet: {...} } by section. */
export function settings(text) {
  const all = { '': {} }; let at = all[''];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.replace(/^\s*[#;].*/, '').trim(), s = /^\[(.+)\]$/.exec(l), m = /^([\w.-]+)\s*=\s*(.*)$/.exec(l);
    if (s) at = all[s[1].toLowerCase()] ??= {}; else if (m) at[m[1].toLowerCase()] ??= m[2].replace(/\s+#.*$/, '').trim();
  }
  return all;
}

async function look(host) {
  if (!host && process.platform === 'win32') return { home: os.homedir(), system: 'Windows', programs: [], containers: [] };
  const seen = { home: null, system: '', programs: [], containers: [] }, ports = {};
  let pid = null;
  for (const line of (await runOn(host, LOOK)).split('\n')) {
    const i = line.indexOf(' '), word = line.slice(0, i), rest = line.slice(i + 1).trim();
    if (word === 'home') seen.home = rest;
    else if (word === 'system') seen.system = rest;
    else if (word === 'program') { const m = /^(\d+)\s+(.*)$/s.exec(rest); if (m) seen.programs.push({ pid: m[1], args: argsOf(m[2]) }); }
    else if (word === 'listen') { if (rest[0] === 'p') pid = rest.slice(1); else if (rest[0] === 'n') (ports[pid] ??= new Set()).add(rest.slice(1)); }
    else if (word === 'socket') { const at = rest.split(/\s+/)[3]; for (const m of rest.matchAll(/pid=(\d+)/g)) (ports[m[1]] ??= new Set()).add(at); }
    else if (word === 'container') { const v = jsons(rest); if (v?.length >= 6) seen.containers.push({ name: String(v[0]).slice(1), image: v[1], args: [v[2], ...(v[3] || [])], ports: v[4] || {}, project: v[5], folders: v.slice(6) }); }
  }
  // The program's own name decides, wherever it stands: "/Applications/Bitcoin-Qt.app/…/Bitcoin-Qt", "node ord".
  for (const p of seen.programs) { p.program = PROGRAM.exec(p.args[0])?.[1].toLowerCase(); p.listens = [...(ports[p.pid] || [])]; }
  seen.programs = seen.programs.filter((p) => p.program);
  return seen;
}
/** Several JSON values on one line. */
function jsons(line) {
  const out = []; let rest = line.trim();
  while (rest) {
    let end = rest.length, ok = false;
    for (let i = rest.indexOf(' '); ; i = rest.indexOf(' ', i + 1)) { end = i < 0 ? rest.length : i; try { out.push(JSON.parse(rest.slice(0, end))); ok = true; break; } catch { if (i < 0) break; } }
    if (!ok) return null;
    rest = rest.slice(end).trim();
  }
  return out;
}
/** "*:8080", "0.0.0.0:80", "[::1]:80", "192.168.1.5:80" → an address to reach it from that same computer. */
function reach(at) {
  const m = /^(.*):(\d+)$/.exec(at || ''); if (!m) return null;
  return `${['*', '0.0.0.0', '[::]', '', 'localhost'].includes(m[1]) ? '127.0.0.1' : m[1].replace(/%.*$/, '')}:${m[2]}`;
}
const published = (c, port) => { const p = c.ports[`${port}/tcp`]?.[0]; return p ? reach(`${p.HostIp || '0.0.0.0'}:${p.HostPort}`) : null; };

// ---------------------------------------------------------------- how to talk to each one

// Each gives { kind, at, cookie?, container?, user?, password?, macaroons? }, where at is host:port as seen from there.

/** Where a program keeps its data in a container: the usual homes, and every folder that is mounted. */
const inside = (folders, name, homes) => [...new Set([...homes.map((h) => posix.join(h, name)), ...folders.flatMap((f) => [f, posix.join(f, name)])])];

async function bitcoinOf(files, home, system, { args, container, folders = [] }) {
  const o = options(args), dirs = container ? inside(folders, '.bitcoin', ['/home/bitcoin', '/root', '/data', '/bitcoin']) : [system === 'Darwin' ? posix.join(home, 'Library/Application Support/Bitcoin') : posix.join(home, '.bitcoin')];
  let dir = o.datadir || dirs[0], conf = null;
  for (const d of o.datadir ? [o.datadir] : dirs) { const f = o.conf ? posix.resolve(d, o.conf) : posix.join(d, 'bitcoin.conf'); conf = await files(f, container); if (conf) { dir = d; break; } }
  const c = settings(conf), flag = (n) => o[n] ?? c[''][n], on = (v) => v !== undefined && v !== '0' && v !== 'false';
  const chain = flag('chain') || ['testnet4', 'signet', 'regtest'].find((n) => on(flag(n))) || 'main', network = chain === 'main' ? 'mainnet' : chain;
  if (!NETS.includes(network)) return null;
  const mine = c[chain] || {}, get = (n) => o[n] ?? mine[n] ?? (network === 'mainnet' || n !== 'rpcport' ? c[''][n] : undefined);
  dir = o.datadir || mine.datadir || c[''].datadir || dir;
  const net = network === 'mainnet' ? '' : network, port = Number(get('rpcport')) || RPC[network];
  const all = (d) => posix.resolve(d, net, get('rpccookiefile') || '.cookie');
  return { network, port, cookies: (o.datadir || conf ? [dir] : dirs).map(all), user: get('rpcuser'), password: get('rpcpassword') };
}
async function lndOf(files, home, system, { args, container, folders = [] }) {
  const o = options(args), dirs = container ? inside(folders, '.lnd', ['/root', '/home/lnd', '/data']) : [system === 'Darwin' ? posix.join(home, 'Library/Application Support/Lnd') : posix.join(home, '.lnd')];
  const tilde = (p) => p?.replace(/^~(?=\/)/, home || '~');
  let conf = null, dir = tilde(o.lnddir) || dirs[0];
  for (const d of o.lnddir ? [dir] : dirs) { conf = await files(tilde(o.configfile) || posix.join(d, 'lnd.conf'), container); if (conf) { dir = d; break; } }
  const c = Object.assign({}, ...Object.values(settings(conf))), get = (n) => o[n] ?? c[n];
  const nets = NETS.filter((n) => /^(1|true)$/.test(get(`bitcoin.${n}`) ?? '')), data = (d) => tilde(get('datadir')) || posix.join(d, 'data');
  const port = Number(/(\d+)$/.exec(get('restlisten') || '')?.[1]) || 8080;
  const macaroons = get('readonlymacaroonpath') ? [tilde(get('readonlymacaroonpath'))] : (o.lnddir || conf ? [dir] : dirs).flatMap((d) => (nets.length ? nets : NETS).map((n) => posix.join(data(d), 'chain', 'bitcoin', n, 'readonly.macaroon')));
  return { port, macaroons };
}

/** Looks on this computer (host null) or on another one. Returns what answered, and what was seen but did not. */
async function search(host) {
  const seen = await look(host), cache = new Map(), found = [], missed = [];
  const files = async (p, container) => { const k = `${container || ''} ${p}`; if (!cache.has(k)) cache.set(k, (await readFiles(host, [{ path: p, container }]))[0]); return cache.get(k); };
  const first = async (paths, container) => { const list = await readFiles(host, paths.map((p) => ({ path: p, container }))); const i = list.findIndex(Boolean); return i < 0 ? null : { path: paths[i], data: list[i] }; };
  const places = [
    ...seen.programs.map((p) => ({ kind: KIND[p.program], args: p.args, what: p.program, port: (n) => (p.listens.map(reach).find((a) => a?.endsWith(`:${n}`)) || `127.0.0.1:${n}`), listens: p.listens.map(reach).filter(Boolean) })),
    ...seen.containers.filter((c) => host || c.project !== 'bitcoiner').map((c) => {
      const name = c.args.map((a) => PROGRAM.exec(a)?.[1]).find(Boolean) || /(bitcoind?|lnd|ord|strfry)(?=[:@/-]|$)/i.exec(c.image)?.[1].replace(/^bitcoin$/i, 'bitcoind');
      return name && { kind: KIND[name.toLowerCase()], args: c.args, container: c.name, folders: c.folders, what: `${c.name} in Docker`, port: (n) => published(c, n), listens: Object.keys(c.ports).map((k) => published(c, parseInt(k, 10))).filter(Boolean) };
    }).filter(Boolean),
  ];
  await Promise.all(places.map(async (p) => {
    try {
      if (p.kind === 'bitcoin') {
        const b = await bitcoinOf(files, seen.home, seen.system, p); if (!b) return;
        const at = p.port(b.port), jar = await first(b.cookies, p.container);
        if (!at) throw new ConnectError(`its RPC port ${b.port} is not open outside its container`);
        if (!jar && !b.password) throw new ConnectError('I may not read its .cookie file');
        found.push({ kind: p.kind, c: { url: `http://${at}/`, ...(jar ? { cookie: jar.path } : { user: b.user || '' }), ...(p.container && jar ? { container: p.container } : {}), ...(host ? { ssh: host } : {}) }, secret: jar ? null : b.password, what: p.what });
      } else if (p.kind === 'lightning') {
        const l = await lndOf(files, seen.home, seen.system, p), at = p.port(l.port), m = await first(l.macaroons, p.container);
        if (!at) throw new ConnectError(`its REST port ${l.port} is not open outside its container`);
        if (!m) throw new ConnectError('I may not read its readonly.macaroon, or its wallet is not made yet');
        const secret = m.data.toString('hex');
        if (canSpend(secret)) throw new ConnectError('its readonly.macaroon can do more than read');
        found.push({ kind: p.kind, c: { url: `https://${at}/`, ...(host ? { ssh: host } : {}) }, secret, what: p.what });
      } else if (p.listens.length) found.push({ kind: p.kind, tries: p.listens.map((at) => ({ url: `http://${at}/`, ...(host ? { ssh: host } : {}) })), what: p.what });
      else if (p.args.includes('relay') || options(p.args)['http-port'] || p.args.includes('server')) throw new ConnectError('I cannot see which port it uses');
    } catch (e) { if (e instanceof OtherError) throw e; missed.push({ what: p.what, why: e.message }); }
  }));
  // Windows has none of those commands, so there it tries the usual folders and ports.
  if (!host && process.platform === 'win32') for (const n of NETS) {
    const cookie = cookiePlaces(n).find((p) => file(p)), macaroon = file(macaroonPlace(n));
    if (cookie) found.push({ kind: 'bitcoin', c: { url: `http://127.0.0.1:${RPC[n]}/`, cookie }, secret: null, what: `Bitcoin Core on ${n}` });
    if (macaroon && !canSpend(macaroon.toString('hex'))) found.push({ kind: 'lightning', c: { url: 'https://127.0.0.1:8080/' }, secret: macaroon.toString('hex'), what: `LND on ${n}` });
  }
  // Each one says who it is, and that decides its card.
  await Promise.all(found.map(async (f) => {
    let last = null;
    for (const c of f.tries || [f.c]) {
      try {
        if (f.kind === 'lightning') c.cert = await certOf(c);
        const network = await whoIs(f.kind, c, f.secret);
        f.c = c; f.node = f.kind === 'nostr' ? 'nostr-relay' : NODES.find((n) => n.kind === f.kind && n.network === network)?.id;
        if (!f.node) last = network ? `it runs on ${network}, which has no card here` : 'it is still starting, so try again in a minute';
        break;
      } catch (e) { last = e.message; }
    }
    if (!f.node) missed.push({ what: f.what, why: last });
  }));
  return { found: found.filter((f) => f.node), missed };
}

// ---------------------------------------------------------------- for the page

let last = null; // { id, at, found }: with the secrets, which never leave this process
const answers = (node) => whoIs(node.kind, connectionOf(node.id), getSecret(`node ${node.id}`) ?? null).then(() => true, () => false);

async function sorted(found, host, inDocker) {
  const taken = new Set();
  const list = await Promise.all(found.sort((a, b) => NODES.findIndex((n) => n.id === a.node) - NODES.findIndex((n) => n.id === b.node)).map(async (f) => {
    const node = nodeById(f.node), now = connectionOf(f.node);
    const same = now && now.url === f.c.url && (now.ssh || null) === host;
    f.state = inDocker.includes(f.node) ? 'busy' : same ? 'connected' : hidden(f.node) ? 'hidden' : now && (await answers(node)) ? 'other' : 'free';
    return { node: f.node, label: node.label, place: placeOf(f.c), state: f.state, f };
  }));
  for (const l of list) if (l.state === 'free') { if (taken.has(l.node)) l.f.state = l.state = 'twice'; taken.add(l.node); }
  return list;
}
/** Finds nodes and says which can be connected. inDocker: ids that run in this dashboard. */
export async function findNodes(where, inDocker = []) {
  const host = where ? hostName(where) : null, r = await search(host);
  forgetFound();
  const list = await sorted(r.found, host, inDocker);
  last = { id: randomUUID(), at: Date.now(), found: r.found };
  return { id: last.id, host, nodes: list.filter((l) => !hidden(l.node)).map(({ f, ...l }) => l), hidden: list.filter((l) => hidden(l.node)).length, missed: r.missed.map((m) => ({ what: m.what, why: String(m.why).slice(0, 240) })) };
}
/** Connects every free one of the last search. replace: also those whose card shows another node. */
export function connectFound(id, replace = false) {
  if (!last || last.id !== id || Date.now() - last.at > 10 * 60000) throw new ConnectError('That search is old. Look again.');
  const now = last.found.filter((f) => f.state === 'free' || (replace && f.state === 'other'));
  for (const f of now) keep(nodeById(f.node), f.c, f.secret ?? null);
  const kept = now.map((f) => f.node);
  for (const id of kept) wanted(id, true);
  forgetFound(new Set(now));
  return kept;
}
/** Closes the ways to the ones that were not connected. */
function forgetFound(kept = new Set()) {
  for (const f of last?.found || []) if (!kept.has(f) && f.c.ssh && f.state !== 'connected') closeTunnels(f.c.ssh, withPort(new URL(f.c.url)));
  last = null;
}

// ---------------------------------------------------------------- the ones that appear later

// What is connected stays connected: its address is kept in data/config.json and the way to it opens
// again by itself. This is for a node that starts later on another computer the user already chose.
const LOOK_EVERY = 30 * 60000;
let looked = 0, looking = null;
/** Connects the new nodes on the computers the user said yes to. Never one they took off, or one whose card is in use. */
export function connectNew(inDocker, { now = Date.now() } = {}) {
  if (looking) return looking;
  if (now - looked < LOOK_EVERY || (last && now - last.at < 10 * 60000)) return Promise.resolve([]); // their own search goes first
  looked = now;
  looking = (async () => {
    const added = [];
    for (const [host, { not = [] }] of Object.entries(getComputers()).filter(([, c]) => c.look)) {
      try {
        const { found } = await search(host), busy = await inDocker();
        for (const { f } of await sorted(found, host, busy)) {
          if (f.state === 'free' && !connectionOf(f.node) && !not.includes(f.node)) { keep(nodeById(f.node), f.c, f.secret ?? null); added.push(f.node); }
          else if (f.state !== 'connected') closeTunnels(host, withPort(new URL(f.c.url)));
        }
      } catch { /* it is off, or does not let us in: the next look tells */ }
    }
    return added;
  })().finally(() => { looking = null; });
  return looking;
}
/** The user's choice for a computer, made where they connect its nodes. */
export function lookAgain(host, look) { setComputer(hostName(host), { ...getComputers()[hostName(host)], look: !!look }); }
/** They took this node off its card, so it does not come back by itself; or they connected it again. */
export function wanted(id, yes, host = connectionOf(id)?.ssh) {
  const c = host && getComputers()[host];
  if (c) setComputer(host, { ...c, not: [...(c.not || []).filter((x) => x !== id), ...(yes ? [] : [id])] });
}
