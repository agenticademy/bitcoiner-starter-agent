// The dashboard's server. It runs directly on the computer, not in Docker, because the page and its
// agent have to work before Docker is installed. It listens on 127.0.0.1 only.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { GOALS, nextStep, plan } from './advisor.js';
import { answer, onApprovals, pendingApprovals } from './approvals.js';
import { buildGraph, runTurn } from './agent/graph.js';
import { findSecret, secretWarning } from './agent/secrets.js';
import { prepare, runTool } from './agent/tools.js';
import { KINDS, NETWORKS, NODES, TUNING } from './catalog.js';
import { getSecret } from './config.js';
import { logs } from './docker.js';
import { wallet, WalletError } from './lightning.js';
import { harness, harnessGuide, mcpHandler } from './mcp.js';
import { deleteLocal, localState, offers, onLocal, stopLocal } from './models/local.js';
import { PROVIDERS, ModelError, activeModel, connectKey, connectLocal, disconnectModel, explain, listModels, restoreModel } from './models/providers.js';
import { NodeError, checkUpdates, mustFind, snapshot } from './nodes.js';
import { ROOT } from './paths.js';
import { run } from './run.js';
import { RPC, callMethod, methodOf, riskFor, terminalCommand } from './rpc/index.js';

const PORT = Number(process.env.PORT) || 2009; // the year of the first block
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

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
onLocal((s) => broadcast({ type: 'local', state: s }));

const graph = buildGraph(activeModel);
const mcp = mcpHandler({ version: VERSION, onActivity: broadcast });

// ---------------------------------------------------------------- what the page asks for

const modelInfo = () => ({ active: activeModel()?.info || null, local: localState(), harness: { ...harness, connected: Date.now() - harness.lastSeen < 10 * 60000 && !!harness.name } });
class Refused extends Error {}

const GET = {
  '/api/status': async () => { const s = await snapshot(); return { ...s, next: nextStep(s), model: modelInfo(), approvals: pendingApprovals(), version: VERSION }; },
  '/api/catalog': async () => ({
    kinds: KINDS, networks: NETWORKS, goals: GOALS, tuning: Object.fromEntries(Object.entries(TUNING).map(([k, { args, ...t }]) => [k, t])),
    nodes: NODES.map((n) => ({ id: n.id, label: n.label, kind: n.kind, network: n.network, defaultMode: n.defaultMode, needs: n.needs, modes: Object.fromEntries(Object.entries(n.modes).map(([k, { args, ...m }]) => [k, m])) })),
  }),
  '/api/plan': async (q) => plan(await snapshot(), { goals: (q.goals || '').split(',').filter(Boolean), extraGB: Number(q.extra) || 0 }),
  '/api/logs': async (q) => { mustFind(q.node); return { text: await logs(q.node, 200) }; },
  '/api/methods': async (q) => ({ version: RPC[q.kind]?.version, methods: (RPC[q.kind]?.methods || []).map((m) => ({ ...m, risk: riskFor(q.kind, m.name) })) }),
  '/api/models': async () => ({
    offers: offers(), ...modelInfo(), harnesses: harnessGuide(`http://127.0.0.1:${PORT}/mcp`),
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, note: p.note, keyUrl: p.keyUrl, custom: !!p.custom, saved: !!getSecret(id) })),
  }),
  '/api/activity': async () => ({ recent }),
};

const POST = {
  // The page's own buttons run the same actions as the agent, with the same questions.
  '/api/act': async ({ tool, args, yes }) => {
    const p = await prepare(tool, args, { person: true });
    if (p.error) throw new NodeError(p.error);
    if (p.ask && !yes) return { ask: p.ask };
    const r = await runTool(tool, p.args);
    if (!r.ok) throw new NodeError(r.text.replace(/^It did not work: /, ''));
    return { text: r.text };
  },
  // A person may also run methods that need a yes. Those that touch keys or coins stay in a terminal.
  '/api/call': async ({ node, method, params = [], yes }) => {
    const n = mustFind(node);
    if (!methodOf(n.kind, method)) throw new NodeError(`There is no method "${method}".`);
    const risk = riskFor(n.kind, method), list = params.map(String);
    if (risk === 'user') return { terminal: terminalCommand(n, method, list) };
    if (risk === 'change' && !yes) return { ask: { title: `Run ${method} on ${node}?`, detail: methodOf(n.kind, method).about } };
    try { return { result: await callMethod(node, method, list) }; } catch (e) { throw new NodeError(e.message); }
  },
  '/api/approve': async ({ id, yes }) => ({ ok: answer(id, !!yes) }),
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
async function chat(req, res, body) {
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
  try { await runTurn(graph, id, { text, decisions: body.decisions }, (e) => sse(res, e), ctl.signal); }
  catch (e) { if (!ctl.signal.aborted) { console.error('chat:', explain(e)); sse(res, { type: 'error', text: explain(e) }); } }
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
 */
function allowed(req) {
  if (!HOSTS.has(String(req.headers.host || '').toLowerCase())) return false;
  const { origin } = req.headers;
  return origin === undefined || HOSTS.has(origin.replace(/^http:\/\//, '').toLowerCase());
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), route = url.pathname;
  if (!allowed(req)) return json(res, 403, { error: 'This dashboard only answers this computer.' });
  if (route === '/mcp') return serveMcp(req, res);
  if (req.method === 'GET') {
    if (route === '/api/events') { openSse(res); pages.add(res); sse(res, { type: 'hello' }); const beat = setInterval(() => res.write(': beat\n\n'), 25000); res.on('close', () => { pages.delete(res); clearInterval(beat); }); return undefined; }
    const w = /^\/api\/wallet\/([a-z0-9-]+)\/(activity|invoice|peers)$/.exec(route);
    if (w) return json(res, 200, await wallet(w[1], w[2], Object.fromEntries(url.searchParams)));
    if (Object.hasOwn(GET, route)) return json(res, 200, await GET[route](Object.fromEntries(url.searchParams)));
    return serveFile(route, res);
  }
  if (req.method === 'POST') {
    // Only the page sends this header. A form or script of another site cannot, and it keeps a
    // connected coding tool from answering its own approvals by accident.
    if (!String(req.headers['content-type'] || '').startsWith('application/json') || req.headers['x-dashboard'] !== 'page' || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) throw new Refused('refused');
    const body = await readBody(req);
    if (route === '/api/chat') return chat(req, res, body);
    const w = /^\/api\/wallet\/([a-z0-9-]+)\/(receive|(?:send|channel)\/(?:preview|confirm))$/.exec(route);
    if (w) return json(res, 200, await wallet(w[1], w[2], body));
    if (Object.hasOwn(POST, route)) return json(res, 200, await POST[route](body));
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

async function serveFile(route, res) {
  const file = path.join(PUBLIC, route === '/' ? 'index.html' : path.normalize(route)), type = TYPES[path.extname(file)];
  if (!type || !file.startsWith(PUBLIC + path.sep)) return json(res, 404, { error: 'not found' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    return res.end(data);
  } catch { return json(res, 404, { error: 'not found' }); }
}

const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (res.headersSent) return res.end();
    const known = e instanceof NodeError || e instanceof WalletError || e instanceof ModelError;
    if (!known && !(e instanceof Refused)) console.error(`${req.method} ${req.url.split('?')[0]}:`, e);
    return json(res, e instanceof Refused ? 403 : known ? 400 : 500, { error: known ? e.message : e instanceof Refused ? 'refused' : 'Something went wrong inside the dashboard. Its terminal window says more.' });
  });
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. If the dashboard is already open, go to http://localhost:${PORT}. Otherwise start it with another port: PORT=2010 npm start` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Bitcoiner Starter Agent is ready:  http://localhost:${PORT}\n  Keep this window open. Press Ctrl+C to close the dashboard; your nodes keep running.\n`);
  restoreModel();
  if (process.env.BITCOINER_CHECK_UPDATES !== '0') { checkUpdates(); setInterval(checkUpdates, 24 * 3600_000).unref(); }
  if (process.argv.includes('--open')) {
    const url = `http://localhost:${PORT}`;
    if (process.platform === 'darwin') run('open', [url]);
    else if (process.platform === 'win32') run('cmd', ['/c', 'start', '', url]);
    else if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) run('xdg-open', [url]);
  }
});
