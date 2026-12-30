// Answers the page as src/server.js does, but inside the browser and from made-up nodes. The agent
// is the real one: src/agent/graph.js with its tools, its approvals and its locks.
import './context.js';
import { GOALS, brief, nextStep, plan } from '../src/advisor.js';
import { KINDS, NETWORKS, NODES, TUNING, nodeById } from '../src/catalog.js';
import { buildGraph, runTurn } from '../src/agent/graph.js';
import { findSecret, secretWarning } from '../src/agent/secrets.js';
import { ExtraError, chooseTools, connectServer, prepareAny, removeServer, restoreServers, serverList } from '../src/agent/extra.js';
import { prepare, runTool } from '../src/agent/tools.js';
import { aboutUser, changeMemory, chatOf, forget as forgetMemory, keep, memoryView, rememberFrom } from '../src/memory.js';
import { NodeError, snapshot } from '../src/nodes.js';
import { achievementsOf, emptyBook } from '../src/score-rules.js';
import { RPC, callMethod, methodOf, riskFor } from '../src/rpc/index.js';
import { logs } from './docker.js';
import { connectLocal, disconnectLocal, localState, offers, onLocal, removeLocal, stopLocal } from './model.js';
import { phrases } from './phrases.js';
import { WalletError, wallet } from './wallet.js';

export const MAINNET = 'Mainnet is real money, so the practice version leaves it out. Set up your own dashboard to run it.';
const CHANGES = new Set(['start_node', 'restart_node', 'change_node', 'delete_node_data']);
/** The real checks, and one more: no mainnet node pretends to run here. */
const check = async (tool, args, opts) => (CHANGES.has(tool) && nodeById(args?.node)?.network === 'mainnet' ? { error: MAINNET } : opts?.person ? prepare(tool, args, opts) : prepareAny(tool, args, opts));

let model = null, page = null; // the visitor's model, and the page's event listener
const keys = () => import('./key.js');
const tell = (event) => page?.onmessage?.({ data: JSON.stringify(event) });
onLocal((state) => tell({ type: 'local', state }));
const graph = buildGraph(() => model || phrases, { prepare: check });
const modelInfo = () => ({ active: model?.info || null, local: localState(), harness: { connected: false } });

// Made-up nodes earn nothing, so there is no score here. The leaderboard is the real one, to look at.
let last = null, asked = 0;
const EVERY = 5 * 60_000;
async function board(refresh) {
  if (!last || (refresh && Date.now() - asked >= EVERY)) {
    let r = null;
    try { r = await fetch('/api/node-scores'); } catch { /* no internet */ }
    if (!r?.ok) throw new NodeError(r?.status === 503 ? 'The leaderboard is not open right now.' : 'I cannot reach the leaderboard. Try again later.');
    last = { ...(await r.json()), you: null }; asked = Date.now();
  }
  return { ...last, wait: Math.max(0, asked + EVERY - Date.now()) };
}

const GET = {
  '/api/status': async () => { const s = await snapshot(1000); return { ...s, next: nextStep(s), model: modelInfo(), approvals: [] }; },
  '/api/catalog': async () => ({
    kinds: KINDS, networks: NETWORKS, goals: GOALS, tuning: Object.fromEntries(Object.entries(TUNING).map(([k, { args, ...t }]) => [k, t])),
    nodes: NODES.map((n) => ({ id: n.id, label: n.label, kind: n.kind, network: n.network, defaultMode: n.defaultMode, needs: n.needs, modes: Object.fromEntries(Object.entries(n.modes).map(([k, { args, ...m }]) => [k, m])) })),
  }),
  '/api/plan': async (q) => plan(await snapshot(), { goals: (q.goals || '').split(',').filter(Boolean), extraGB: Number(q.extra) || 0 }),
  '/api/logs': async (q) => ({ text: await logs(q.node, 200) }),
  '/api/methods': async (q) => ({ version: RPC[q.kind].version, methods: RPC[q.kind].methods.map((m) => ({ ...m, risk: riskFor(q.kind, m.name) })) }),
  '/api/models': async () => ({ offers: await offers(), ...modelInfo(), harnesses: [], providers: (await keys()).providers() }),
  '/api/tools': async () => serverList(),
  '/api/memory': async () => memoryView(),
  '/api/memory/chat': async (q) => ({ messages: chatOf(q.id)?.messages || [] }),
  '/api/score': async () => ({ points: 0, best: 0, nodes: [], achievements: achievementsOf(emptyBook()), member: null }),
  '/api/board': async () => board(),
  '/api/site': async () => ({ sites: ['https://agenticademy.org'], allowed: false }),
};
const POST = {
  '/api/memory': async ({ on, about }) => { if (about && findSecret(String(about))) throw new NodeError('That looks like a secret, so I did not save it.'); return changeMemory({ on, about }); },
  '/api/memory/forget': async ({ id }) => { for (const c of id ? [{ id }] : memoryView().chats) await graph.checkpointer.deleteThread(c.id); return forgetMemory(id); },
  '/api/board/refresh': async () => board(true),
  '/api/act': async ({ tool, args, yes }) => {
    const p = await check(tool, args, { person: true });
    if (p.error) throw new NodeError(p.error);
    if (p.ask && !yes) return { ask: p.ask };
    const r = await runTool(tool, p.args);
    if (!r.ok) throw new NodeError(r.text.replace(/^It did not work: /, ''));
    return { text: r.text };
  },
  '/api/call': async ({ node, method, params = [], yes }) => {
    const n = nodeById(node), risk = riskFor(n.kind, method);
    if (risk === 'user') throw new NodeError('This one can touch keys, coins or files. Your own dashboard gives you the command to run in your terminal.');
    if (risk === 'change' && !yes) return { ask: { title: `Run ${method} on ${node}?`, detail: methodOf(n.kind, method).about } };
    return { result: await callMethod(node, method, params.map(String)) };
  },
  '/api/tools/connect': async (b) => connectServer(b),
  '/api/tools/choose': async (b) => { chooseTools(b); return { ok: true }; },
  '/api/tools/remove': async (b) => { removeServer(b); return { ok: true }; },
  '/api/model/list': async (choice) => (await keys()).list(choice),
  '/api/model/key': async (choice) => { const m = await (await keys()).connectKey(choice); await disconnectLocal(); model = m; tell({ type: 'model' }); return { ok: true }; },
  '/api/model/local': async ({ id }) => { connectLocal(id).then(async (m) => { if (m) { model = m; (await keys()).forget(); } tell({ type: 'model' }); }); return { started: true }; },
  '/api/model/stop': async () => { stopLocal(); return { ok: true }; },
  '/api/model/disconnect': async () => { model = null; (await keys()).forget(); await disconnectLocal(); return { ok: true }; },
  '/api/model/delete': async ({ id }) => { if (model?.info.id === id) { model = null; await disconnectLocal(); } await removeLocal(id); return { ok: true }; },
};

const NOTE = 'This is the PRACTICE VERSION of the dashboard, inside a web page. These nodes, blocks and coins are made up, and mainnet is left out. To run real nodes, the user presses "Set it up on my computer" at the top of the page.';
function chat({ thread, text = '', decisions, outside = false }, signal) {
  const encode = new TextEncoder(), secret = findSecret(text);
  return new Response(new ReadableStream({
    async start(out) {
      const send = (e) => { try { out.enqueue(encode.encode(`data: ${JSON.stringify(e)}\n\n`)); } catch { /* the visitor pressed Stop */ } };
      if (secret) send({ type: 'secret', text: secretWarning(secret).replace('I did not send it to the model or save it.', 'I did not read or save it.') });
      else try {
        // What another agent of the browser asks stays out of the visitor's memory, and does not get to see it.
        const past = outside ? [] : chatOf(thread)?.messages || [];
        if (text && !outside) { keep(thread, 'me', text); if (rememberFrom(text)) send({ type: 'remembered' }); }
        await runTurn(graph, thread, { text, decisions, outside, about: outside ? '' : aboutUser(), past, setup: `${NOTE}\n${brief(await snapshot(0))}` }, (e) => { if (e.type === 'answer' && !outside) keep(thread, 'it', e.text); send(e); }, signal);
      }
      catch (e) { if (!signal?.aborted) { console.error(e); send({ type: 'error', text: model?.info.source === 'key' ? (await keys()).explain(e) : `The agent stopped: ${String(e.message).split('\n')[0].slice(0, 200)}` }); } }
      try { out.close(); } catch { /* already gone */ }
    },
  }));
}

const json = (value, status = 200) => Response.json(value, { status });
/** Stands in for fetch() in the page. */
export async function fetchHere(path, init = {}) {
  const url = new URL(path, 'http://x'), body = init.body ? JSON.parse(init.body) : null, route = url.pathname;
  try {
    if (route === '/api/chat') return chat(body, init.signal);
    const w = /^\/api\/wallet\/([a-z0-9-]+)\/(.+)$/.exec(route);
    if (w) return json(await wallet(w[1], w[2], body || Object.fromEntries(url.searchParams)));
    return json(await (body ? POST : GET)[route](body || Object.fromEntries(url.searchParams)));
  } catch (e) {
    if (!(e instanceof NodeError || e instanceof WalletError || e instanceof ExtraError || e.fromModel)) console.error(e);
    return json({ error: e.message, install: e.message === MAINNET }, 400);
  }
}
/** Stands in for the page's EventSource. */
export function events() { page = {}; return page; }
restoreServers();
let had = null;
try { had = sessionStorage.getItem('bitcoiner-key'); } catch { /* this browser keeps nothing */ }
if (had) model = (await keys()).restore();
