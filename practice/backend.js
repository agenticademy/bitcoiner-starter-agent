// Answers the page as src/server.js does, but inside the browser, where no node runs. The agent is
// the real one: src/agent/graph.js with its approvals and its locks. Starting a node leads to the guide.
import './context.js';
import { GOALS } from '../src/advisor.js';
import { KINDS, NETWORKS, NODES, TUNING } from '../src/catalog.js';
import { buildGraph, runTurn } from '../src/agent/graph.js';
import { findSecret, secretWarning } from '../src/agent/secrets.js';
import { ExtraError, chooseTools, connectServer, prepareAny, removeServer, restoreServers, serverList } from '../src/agent/extra.js';
import { TOOLS } from '../src/agent/tools.js';
import { aboutUser, changeMemory, chatOf, forget as forgetMemory, keep, memoryView, rememberFrom } from '../src/memory.js';
import { NodeError, snapshot } from '../src/nodes.js';
import { achievementsOf, emptyBook } from '../src/score-rules.js';
import { setNoRealMoney } from './stand-ins.js';
import { risksOf, visible } from '../src/realmoney.js';
import { RPC, riskFor } from '../src/rpc/index.js';
import { connectLocal, disconnectLocal, localState, offers, onLocal, removeLocal, stopLocal } from './model.js';
import { phrases } from './phrases.js';

export const ELSEWHERE = 'Nodes run on your own computer, not in a web page. Press "Set it up on my computer" and I take you through it.';
/** Of the agent's own tools, only the one that looks up methods works without a node. */
const NEEDS_NODES = new Set(TOOLS.map((t) => t.name).filter((name) => name !== 'find_method'));
const check = async (tool, args, opts) => (NEEDS_NODES.has(tool) ? { error: ELSEWHERE } : prepareAny(tool, args, opts));
const elsewhere = async () => { throw new NodeError(ELSEWHERE); };

let model = null, page = null; // the visitor's model, and the page's event listener
const keys = () => import('./key.js');
const tell = (event) => page?.onmessage?.({ data: JSON.stringify(event) });
onLocal((state) => tell({ type: 'local', state }));
const graph = buildGraph(() => model || phrases, { prepare: check });
const modelInfo = () => ({ active: model?.info || null, local: localState(), harness: { connected: false } });

// No node runs here, so there is no score. The leaderboard is the real one, to look at.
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

/** Starts a free model. With a file, from the visitor's own disk: another browser may have downloaded it. */
export function startLocal(id, file) {
  connectLocal(id, file).then(async (m) => { if (m) { model = m; (await keys()).forget(); } tell({ type: 'model' }); });
  return { started: true };
}

const GET = {
  '/api/status': async () => ({ ...visible(await snapshot(1000)), next: {}, model: modelInfo(), approvals: [] }),
  '/api/catalog': async () => ({
    kinds: KINDS, networks: NETWORKS, goals: GOALS, tuning: Object.fromEntries(Object.entries(TUNING).map(([k, { args, ...t }]) => [k, t])),
    nodes: NODES.map((n) => ({ id: n.id, label: n.label, kind: n.kind, network: n.network, defaultMode: n.defaultMode, needs: n.needs, risks: risksOf(n), modes: Object.fromEntries(Object.entries(n.modes).map(([k, { args, ...m }]) => [k, m])) })),
  }),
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
  '/api/real-money': async ({ hide }) => { setNoRealMoney(hide); return { hidden: hide === true }; },
  '/api/act': elsewhere,
  '/api/call': elsewhere,
  '/api/tools/connect': async (b) => connectServer(b),
  '/api/tools/choose': async (b) => { chooseTools(b); return { ok: true }; },
  '/api/tools/remove': async (b) => { removeServer(b); return { ok: true }; },
  '/api/model/list': async (choice) => (await keys()).list(choice),
  '/api/model/key': async (choice) => { const m = await (await keys()).connectKey(choice); await disconnectLocal(); model = m; tell({ type: 'model' }); return { ok: true }; },
  '/api/model/local': async ({ id }) => startLocal(id),
  '/api/model/stop': async () => { stopLocal(); return { ok: true }; },
  '/api/model/disconnect': async () => { model = null; (await keys()).forget(); await disconnectLocal(); return { ok: true }; },
  '/api/model/delete': async ({ id }) => { if (model?.info.id === id) { model = null; await disconnectLocal(); } await removeLocal(id); return { ok: true }; },
};

const NOTE = 'You are on the WEBSITE, not on the user\'s computer: no node runs here and you cannot see their computer, its disk or Docker. Never say that a node is running. Answer questions about running nodes. To start or connect one, the user presses "Set it up on my computer" at the top of the page, which guides them through Docker, the download and the first start. Their own dashboard then shows here, with real nodes.';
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
        await runTurn(graph, thread, { text, decisions, outside, about: outside ? '' : aboutUser(), past, setup: NOTE }, (e) => { if (e.type === 'answer' && !outside) keep(thread, 'it', e.text); send(e); }, signal);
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
    return json(await (body ? POST : GET)[route](body || Object.fromEntries(url.searchParams)));
  } catch (e) {
    if (!(e instanceof NodeError || e instanceof ExtraError || e.fromModel)) console.error(e);
    return json({ error: e.message, install: e.message === ELSEWHERE }, 400);
  }
}
/** Stands in for the page's EventSource. */
export function events() { page = {}; return page; }
restoreServers();
let had = null;
try { had = sessionStorage.getItem('bitcoiner-key'); } catch { /* this browser keeps nothing */ }
if (had) model = (await keys()).restore();
