// The dashboard's server. It runs directly on the computer, not in Docker, because the page and its
// agent have to work before Docker is installed. It listens on 127.0.0.1 only.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { GOALS, nextStep, plan } from './advisor.js';
import { answer, needsOwnTab, onApprovals, pendingApprovals } from './approvals.js';
import { buildGraph, runTurn } from './agent/graph.js';
import { findSecret, secretWarning } from './agent/secrets.js';
import { ExtraError, addressOf, chooseTools, connectServer, removeServer, restoreServers, serverList } from './agent/extra.js';
import { prepare, runTool } from './agent/tools.js';
import { KINDS, NETWORKS, NODES, TUNING, nodeById } from './catalog.js';
import { getNode, getComputers, getSecret, setNoRealMoney, setSite } from './config.js';
import { ConnectError, connectNode, connectionOf, disconnectNode } from './connected.js';
import { connectFound, connectNew, findNodes, lookAgain, wanted } from './finder.js';
import { OtherError } from './other.js';
import { listDrafts, onDraft } from './psbt.js';
import { logs } from './docker.js';
import { forgetExtra, joinCommunity } from './ecash.js';
import { BoardError, board, join, leave, scoreView, tick, track, useTor, usesTor } from './score.js';
import { refusal, siteAllowed, sites } from './site.js';
import { wallet, WalletError } from './lightning.js';
import { harness, harnessGuide, mcpHandler } from './mcp.js';
import { deleteLocal, localState, offers, onLocal, stopLocal } from './models/local.js';
import { PROVIDERS, ModelError, activeModel, connectKey, connectLocal, disconnectModel, explain, listModels, rawError, restoreModel } from './models/providers.js';
import { aboutUser, changeMemory, chatOf, forget as forgetMemory, keep, memoryView, rememberFrom } from './memory.js';
import { findLatest } from './versions.js';
import { overTor } from './tor.js';
import { keepOnion, newOnion, onVisitor, onionHost, onionView, turnOnion } from './onion.js';
import { NodeError, checkUpdates, forget, mustFind, snapshot } from './nodes.js';
import { COMMAND, NAME, SERVICE, later, short } from './package.js';
import { DATA, ROOT } from './paths.js';
import { RealMoneyError, hidden, mustAccept, mustShow, payRisks, risksOf, visible } from './realmoney.js';
import { run } from './run.js';
import { getVoice, removeVoice, stopVoice, voiceFile, voiceState } from './voice.js';
import { RPC, callMethod, methodOf, riskFor, terminalCommand } from './rpc/index.js';

const PORT = Number(process.env.PORT) || 2009; // the year of the first block
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.bin': 'application/octet-stream', '.pack': 'application/octet-stream' };
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);
const SITES = sites();
// ElevenLabs: only if the visitor gives the page a key of their own for its voice (public/voice.js).
// wasm-unsafe-eval: the robot voice runs in the page (public/robot-voice/). It allows WebAssembly, not eval.
const CSP = (frame) => `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' https://api.elevenlabs.io; frame-ancestors ${frame}; frame-src ${frame}; base-uri 'none'; form-action 'none'`;

// ---------------------------------------------------------------- live events for the page

const pages = new Set();
const recent = []; // what a connected tool did lately, for a page that opens later
function broadcast(event) {
  if (event.type === 'tool' || event.type === 'connected') { recent.push({ ...event, at: Date.now() }); if (recent.length > 30) recent.shift(); }
  for (const res of pages) sse(res, event);
}
const sse = (res, event) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`); };
const openSse = (res) => res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
onApprovals(() => broadcast({ type: 'approvals', list: pendingApprovals() }));
onDraft((draft) => broadcast({ type: 'draft', draft }));
onLocal((s) => broadcast({ type: 'local', state: s }));

const graph = buildGraph(activeModel);
const mcp = mcpHandler({ version: VERSION, onActivity: broadcast });

// ---------------------------------------------------------------- what the page asks for

// The package updates itself with the command that started it, so all this does is say that there is news.
let newer = null;
async function lookForNewer() {
  try {
    const { version } = await (await (usesTor() ? overTor : fetch)(`${process.env.BITCOINER_REGISTRY || 'https://registry.npmjs.org'}/${NAME}/latest`, { signal: AbortSignal.timeout(20000) })).json();
    if (/^\d+\.\d+\.\d+$/.test(version) && later(version, VERSION)) newer = { version, command: COMMAND };
  } catch { /* no internet, or not today */ }
}

const counted = (s) => { for (const a of track(s)) broadcast({ type: 'achievement', ...a }); };
const running = async () => (await snapshot(0)).nodes.filter((x) => x.container === 'running').map((x) => x.id);
async function newNodes() { try { if ((await connectNew(running)).length) forget(); } catch (e) { console.error('nodes:', e.message); } }
async function keepScore() { try { for (const a of await tick(await snapshot())) broadcast({ type: 'achievement', ...a }); } catch (e) { console.error('score:', e.message); } }
const modelInfo = () => ({ active: activeModel()?.info || null, local: localState(), harness: { ...harness, connected: Date.now() - harness.lastSeen < 10 * 60000 && !!harness.name } });
class Refused extends Error {}
/** Asked from inside the site or from the .onion address, and allowed only in the dashboard's own tab on its computer. */
class OwnTab extends Error { constructor(where) { super(refusal(where, true)); } }

const GET = {
  '/api/status': async (q, far) => { const s = visible(await snapshot()), m = modelInfo(); return { ...s, nodes: s.nodes.map((n) => (n.kind === 'tor' ? { ...n, onion: !!onionHost(), far } : n)), next: nextStep(s, { needsModel: !m.active && !m.harness.connected && m.local.phase === 'idle' }), model: m, approvals: pendingApprovals(), version: VERSION, newer }; },
  '/api/catalog': async () => ({
    kinds: KINDS, networks: NETWORKS, goals: GOALS, tuning: Object.fromEntries(Object.entries(TUNING).map(([k, { args, ...t }]) => [k, t])),
    nodes: NODES.map((n) => ({ id: n.id, label: n.label, kind: n.kind, network: n.network, port: n.port, defaultMode: n.defaultMode, needs: n.needs, with: n.with, risks: risksOf(n), modes: Object.fromEntries(Object.entries(n.modes).map(([k, { args, ...m }]) => [k, m])) })),
  }),
  '/api/plan': async (q) => plan(await snapshot(), { goals: (q.goals || '').split(',').filter(Boolean), extraGB: Number(q.extra) || 0 }),
  '/api/logs': async (q) => { mustFind(q.node); if (connectionOf(q.node)) throw new NodeError('Its log is where that node runs.'); return { text: await logs(q.node, 200) }; },
  '/api/methods': async (q) => ({ version: RPC[q.kind]?.version, methods: (RPC[q.kind]?.methods || []).map((m) => ({ ...m, risk: riskFor(q.kind, m.name) })) }),
  '/api/models': async () => ({
    offers: offers(), ...modelInfo(), harnesses: harnessGuide(`http://127.0.0.1:${PORT}/mcp`),
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, note: p.note, keyUrl: p.keyUrl, custom: !!p.custom, saved: !!getSecret(id) })),
  }),
  '/api/site': async () => ({ sites: SITES, allowed: siteAllowed(), folder: SERVICE ? short(DATA) : 'data', restart: SERVICE ? COMMAND : null }),
  // For src/cli.js: what answers here, and whose settings it uses.
  '/api/hello': async (q, far) => { if (far) throw new Refused(); return { name: NAME, version: VERSION, pid: process.pid, service: SERVICE, data: path.resolve(DATA) }; },
  '/api/onion': async (q, far) => { const v = onionView(); return far ? { on: v.on } : v; },
  '/api/tools': async () => serverList(),
  '/api/computers': async () => ({ computers: getComputers() }),
  '/api/drafts': async () => ({ drafts: listDrafts() }),
  '/api/memory': async () => memoryView(),
  '/api/memory/chat': async (q) => ({ messages: chatOf(q.id)?.messages || [] }),
  '/api/score': async () => { counted(await snapshot()); const v = scoreView(); return { ...v, nodes: v.nodes.filter((n) => !hidden(n.id)) }; },
  // By the .onion address the browser's voice speaks: the robot's files are too big for Tor.
  '/api/voice': async (q, far) => ({ ...voiceState(), offered: !far }),
  '/api/board': async () => board(),
  '/api/activity': async () => ({ recent }),
};

const POST = {
  // The page's own buttons run the same actions as the agent, with the same questions.
  '/api/act': async ({ tool, args, yes, accepted }, framed) => {
    const p = await prepare(tool, args, { person: true, framed });
    if (p.ownTab) throw new OwnTab(framed);
    if (p.error) throw new NodeError(p.error);
    if (p.ask && (!yes || (p.ask.risks && accepted !== true))) return { ask: p.ask };
    const r = await runTool(tool, p.args);
    if (!r.ok) throw new NodeError(r.text.replace(/^It did not work: /, ''));
    return { text: r.text };
  },
  // A person may also run methods that need a yes. Those that touch keys or coins stay in a terminal.
  '/api/call': async ({ node, method, params = [], yes, accepted }, framed) => {
    const n = mustFind(node);
    if (!methodOf(n.kind, method)) throw new NodeError(`There is no method "${method}".`);
    const risk = riskFor(n.kind, method), list = params.map(String);
    if (risk === 'user' && connectionOf(node)) throw new NodeError('This one can touch keys, coins or files, so run it yourself where that node runs.');
    if (risk === 'user' && payRisks(n) && accepted !== true) return { risks: payRisks(n) };
    if (risk === 'user') return { terminal: terminalCommand(n, method, list) };
    if (risk === 'change' && framed && n.network === 'mainnet') throw new OwnTab(framed);
    if (risk === 'change' && !yes) return { ask: { title: `Run ${method} on ${node}?`, detail: methodOf(n.kind, method).about } };
    try { return { result: await callMethod(node, method, list) }; } catch (e) { throw new NodeError(e.message); }
  },
  // Nodes the user already runs. The agent has no tool for this: only a person types a password.
  // It works inside the site too: the browser keeps the site from reading what is typed here, and a
  // connected node is only ever looked at.
  '/api/connect': async ({ node, ...how }) => {
    if (node === 'tor') throw new NodeError('Tor runs in this dashboard. To use another one, start it with BITCOINER_TOR=host:port.');
    const n = mustFind(node), now = (await snapshot(0)).nodes.find((x) => x.id === node);
    if (!KINDS[n.kind].own) throw new NodeError(`${KINDS[n.kind].software} runs in this dashboard. One from elsewhere cannot be connected.`);
    if (now.container === 'running') throw new NodeError(`Stop ${node} here first. A card shows one node: the one in this dashboard, or yours.`);
    await connectNode(n, how); forget(); return { ok: true };
  },
  // A community asks its gateway to pay with the user's channels, so only a person joins one.
  '/api/gateway/join': async ({ node, invite, accepted }, framed) => {
    const n = mustFind(node);
    if (n.kind !== 'gateway') throw new NodeError('Only a Fedimint gateway joins a community.');
    if (framed && n.network === 'mainnet') throw new OwnTab(framed);
    mustAccept(n, { accepted });
    try { return await joinCommunity(n, invite); } catch (e) { throw new NodeError(e.message); } finally { forgetExtra(node); forget(); }
  },
  // Looks for them, here or on the one computer the user names, and connects what they choose.
  '/api/find': async ({ host }) => findNodes(host, await running()),
  '/api/find/connect': async ({ id, replace, look, host }) => {
    const connected = connectFound(String(id), !!replace);
    if (host && look !== undefined) lookAgain(host, look);
    forget(); return { connected };
  },
  '/api/find/again': async ({ host, look }) => { lookAgain(host, look); return { computers: getComputers() }; },
  '/api/disconnect': async ({ node }) => { const n = mustFind(node); wanted(node, false); disconnectNode(n); forget(); return { ok: true }; },
  // The switch at the top of the page. It only hides: a node that runs goes on running.
  '/api/real-money': async ({ hide }) => { setNoRealMoney(hide === true); broadcast({ type: 'real-money' }); return { hidden: hide === true }; },
  '/api/approve': async ({ id, yes, accepted }, framed) => { if (framed && yes && needsOwnTab(id)) throw new OwnTab(framed); return { ok: answer(id, !!yes, accepted === true) }; },
  // The user's yes to showing this dashboard on the site. The framed page can only take it back.
  '/api/site': async ({ allow }, framed) => { if (allow && framed) throw new OwnTab(framed); setSite(!!allow); broadcast({ type: 'site', allowed: !!allow }); return { allowed: !!allow }; },
  // A clean end, so nothing starts it again. The nodes keep running in Docker.
  '/api/quit': async (_, framed) => { if (framed) throw new OwnTab(framed); setTimeout(() => process.exit(0), 100); return { ok: true }; },
  // The address for Tor Browser. Only from this computer, where its key is shown.
  '/api/onion': async ({ on, renew }, framed) => { if (framed) throw new OwnTab(framed); await (renew ? newOnion() : turnOnion(on === true)); return onionView(); },
  // Tools of others. Not from inside the site: a page around this one could cover it to trick a click.
  '/api/tools/connect': async ({ url, token }, framed) => {
    if (framed) throw new OwnTab(framed);
    if (HOSTS.has(new URL(addressOf(url)).host)) throw new ExtraError('That is this dashboard. The agent already has its tools.');
    return connectServer({ url, token });
  },
  '/api/tools/choose': async (b, framed) => { if (framed) throw new OwnTab(framed); chooseTools(b); return { ok: true }; },
  '/api/tools/remove': async (b, framed) => { if (framed) throw new OwnTab(framed); removeServer(b); return { ok: true }; },
  '/api/memory': async ({ on, about }) => { if (about && findSecret(String(about))) throw new NodeError('That looks like a secret, so I did not save it.'); return changeMemory({ on, about }); },
  '/api/memory/forget': async ({ id }) => { for (const c of id ? [{ id: String(id) }] : memoryView().chats) await graph.checkpointer.deleteThread(c.id); return forgetMemory(id && String(id)); },
  '/api/voice/get': async () => { getVoice(); return voiceState(); },
  '/api/voice/stop': async () => { stopVoice(); return voiceState(); },
  '/api/voice/remove': async () => { removeVoice(); return voiceState(); },
  '/api/board/refresh': async () => board({ refresh: true }),
  '/api/board/join': async ({ name }) => { counted(await snapshot(0)); return join(name); },
  '/api/board/leave': async () => { await leave(); return { ok: true }; },
  '/api/board/tor': async ({ on }) => { await useTor(on === true); return { ok: true }; },
  '/api/model/key': async (b) => ({ model: await connectKey(b) }),
  '/api/model/list': async ({ provider, baseURL, apiKey }) => {
    if (!PROVIDERS[provider]) throw new ModelError('Unknown provider.');
    return listModels({ provider, baseURL }, String(apiKey || '').trim() || getSecret(provider) || '');
  },
  '/api/model/local': async ({ id }) => { connectLocal(id).then(() => broadcast({ type: 'model' }), () => {}); return { started: true }; },
  '/api/model/stop': async () => { stopLocal(); return { ok: true }; },
  '/api/model/disconnect': async ({ forgetKey }) => { disconnectModel({ forgetKey }); return { ok: true }; },
  '/api/model/delete': async ({ id }) => { if (activeModel()?.info.id === id) disconnectModel(); deleteLocal(id); return { ok: true }; },
};

const turns = new Map(); // conversation id → AbortController of the turn in progress
async function chat(req, res, body, framed) {
  const id = String(body.thread || '').slice(0, 64), text = String(body.text || '').slice(0, 8000).trim();
  if (!id || (!text && !body.decisions)) return json(res, 400, { error: 'Write a message.' });
  const secret = findSecret(text);
  if (secret) { openSse(res); sse(res, { type: 'secret', text: secretWarning(secret) }); return res.end(); }
  if (!activeModel()) return json(res, 409, { error: 'Connect a model first.' });
  turns.get(id)?.abort();
  const ctl = new AbortController();
  turns.set(id, ctl);
  openSse(res);
  res.on('close', () => ctl.abort());
  // What another agent of the browser asks stays out of the user's memory, and does not get to see it.
  const outside = !!body.outside, past = outside ? [] : chatOf(id)?.messages || [];
  if (text && !outside) { keep(id, 'me', text); if (rememberFrom(text)) sse(res, { type: 'remembered' }); }
  const say = (e) => { if (e.type === 'answer' && !outside) keep(id, 'it', e.text); sse(res, e); };
  try { await runTurn(graph, id, { text, decisions: body.decisions, about: outside ? '' : aboutUser(), past, framed, outside }, say, ctl.signal); }
  catch (e) { if (!ctl.signal.aborted) { console.error('chat:', rawError(e)); sse(res, { type: 'error', text: explain(e) }); } }
  finally { if (turns.get(id) === ctl) turns.delete(id); res.end(); }
}

// ---------------------------------------------------------------- http

const json = (res, code, value) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };
async function readBody(req, max = 1_000_000) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Refused('too large'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new Refused('not JSON'); }
}

/**
 * Other websites open in the same browser must not reach this server. The Host check stops DNS
 * rebinding; the Origin check and the JSON content type stop forms and scripts of other sites.
 * far: it came by the .onion address, which has a door of its own (src/onion.js) and only its own name.
 */
function allowed(req, route, far) {
  const names = far ? new Set([onionHost()]) : HOSTS;
  if (!names.has(String(req.headers.host || '').toLowerCase())) return false;
  const { origin } = req.headers, from = req.headers['sec-fetch-site'];
  // Another site may link to a page here, or show /embed in a frame, which its CSP limits to SITES.
  if ((from === 'cross-site' || from === 'same-site') && (req.headers['sec-fetch-mode'] !== 'navigate' || route.startsWith('/api/') || (req.headers['sec-fetch-dest'] !== 'document' && route !== '/embed'))) return false;
  return origin === undefined || names.has(origin.replace(/^http:\/\//, '').toLowerCase());
}

async function handle(req, res, far = false) {
  const url = new URL(req.url, 'http://x'), route = url.pathname;
  if (!allowed(req, route, far)) return json(res, 403, { error: 'This dashboard only answers this computer.' });
  if (far && ['/mcp', '/embed', '/connect'].includes(route)) return json(res, 404, { error: 'not found' });
  if (route === '/mcp') return serveMcp(req, res);
  if (req.method === 'GET') {
    if (route === '/api/events') { openSse(res); pages.add(res); sse(res, { type: 'hello' }); newNodes(); const beat = setInterval(() => res.write(': beat\n\n'), 25000); res.on('close', () => { pages.delete(res); clearInterval(beat); }); return undefined; }
    const w = /^\/api\/wallet\/([a-z0-9-]+)\/(activity|invoice|peers)$/.exec(route);
    mustShow(w?.[1] || url.searchParams.get('node'));
    if (w && connectionOf(w[1])) throw new NodeError('This is a node you connected, and I only look at it.');
    if (w) return json(res, 200, await wallet(w[1], w[2], Object.fromEntries(url.searchParams)));
    if (Object.hasOwn(GET, route)) return json(res, 200, await GET[route](Object.fromEntries(url.searchParams), far));
    return serveFile(route, res);
  }
  if (req.method === 'POST') {
    // Only the page sends this header. A form or script of another site cannot, and it keeps a
    // connected coding tool from answering its own approvals by accident.
    if (!String(req.headers['content-type'] || '').startsWith('application/json') || !['page', 'embed'].includes(req.headers['x-dashboard']) || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) throw new Refused('refused');
    const framed = far ? 'far' : req.headers['x-dashboard'] === 'embed'; // 'far', or true when shown inside the site
    if (framed === true && !siteAllowed()) throw new Refused('not approved');
    const body = await readBody(req);
    if (route === '/api/chat') return chat(req, res, body, framed);
    const w = /^\/api\/wallet\/([a-z0-9-]+)\/(receive|(?:send|channel)\/(?:preview|confirm))$/.exec(route);
    mustShow(w?.[1] || body.node);
    if (w && connectionOf(w[1])) throw new NodeError('This is a node you connected, and I only look at it. Pay from its own wallet.');
    if (w && framed && nodeById(w[1])?.network === 'mainnet') throw new OwnTab(framed);
    if (w && !w[2].endsWith('preview')) mustAccept(nodeById(w[1]), body);
    if (w) return json(res, 200, await wallet(w[1], w[2], body));
    if (Object.hasOwn(POST, route)) return json(res, 200, await POST[route](body, framed));
  }
  return json(res, 404, { error: 'not found' });
}

async function serveMcp(req, res) {
  if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
  const body = await readBody(req);
  const headers = new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === 'string'));
  const r = await mcp(new Request(`http://127.0.0.1:${PORT}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) }), body);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  if (r.body) for await (const chunk of r.body) res.write(chunk);
  return res.end();
}

const PAGES = { '/': () => 'index.html', '/connect': () => 'connect.html', '/embed': () => (siteAllowed() ? 'index.html' : 'connect.html') };
async function serveFile(route, res) {
  const voice = route.startsWith('/robot-voice/') && voiceFile(route.slice(13));
  const file = voice || path.join(PUBLIC, Object.hasOwn(PAGES, route) ? PAGES[route]() : path.normalize(route)), type = TYPES[path.extname(file)];
  if (!type || (!voice && !file.startsWith(PUBLIC + path.sep))) return json(res, 404, { error: 'not found' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP(route === '/embed' ? SITES.join(' ') : "'none'"), 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    return res.end(data);
  } catch { return json(res, 404, { error: 'not found' }); }
}

const answerTo = (far) => (req, res) => {
  handle(req, res, far).catch((e) => {
    if (res.headersSent) return res.end();
    if (e instanceof OwnTab) return json(res, 409, { error: e.message, ownTab: true });
    const known = e instanceof NodeError || e instanceof RealMoneyError || e instanceof WalletError || e instanceof ConnectError || e instanceof OtherError || e instanceof ModelError || e instanceof BoardError || e instanceof ExtraError;
    if (!known && !(e instanceof Refused)) console.error(`${req.method} ${req.url.split('?')[0]}:`, e);
    return json(res, e instanceof Refused ? 403 : known ? 400 : 500, { error: known ? e.message : e instanceof Refused ? 'refused' : `Something went wrong inside the dashboard. ${SERVICE ? `This shows its log: ${COMMAND} logs` : 'Its terminal window says more.'}`, ...(e instanceof OtherError && e.command ? { command: e.command } : {}) });
  });
};
const server = createServer(answerTo(false));
onVisitor(answerTo(true));
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. If the dashboard is already open, go to http://localhost:${PORT}. Otherwise start it with another port: PORT=2010 npm start` : e.message);
  process.exit(1);
});
/** Asks for new versions once a day, and again in an hour if a source did not answer. On arrival it waits until something is started, so that a person can start Tor first. */
async function lookForUpdates() {
  let missed = false;
  const again = (ms) => { setTimeout(lookForUpdates, ms).unref(); };
  if (NODES.every((n) => !getNode(n.id).started)) return again(60_000);
  if (SERVICE) await lookForNewer();
  await checkUpdates(async (kind) => { try { return await findLatest(kind, usesTor() ? overTor : fetch); } catch (e) { missed = true; throw e; } });
  again((missed ? 1 : 24) * 3600_000);
}
server.listen(PORT, '127.0.0.1', () => {
  if (SERVICE) console.log(`${new Date().toISOString()} version ${VERSION} is ready on port ${PORT}`);
  else console.log(`\n  Bitcoiner Starter Agent is ready:  http://localhost:${PORT}\n  Keep this window open. Press Ctrl+C to close the dashboard; your nodes keep running.\n`);
  restoreModel(); newNodes(); restoreServers();
  keepScore(); setInterval(keepScore, 5 * 60_000).unref();
  keepOnion(); setInterval(keepOnion, 60_000).unref();
  if (process.env.BITCOINER_CHECK_UPDATES !== '0') lookForUpdates();
  if (process.argv.includes('--open')) {
    const url = `http://localhost:${PORT}`;
    if (process.platform === 'darwin') run('open', [url]);
    else if (process.platform === 'win32') run('cmd', ['/c', 'start', '', url]);
    else if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) run('xdg-open', [url]);
  }
});
