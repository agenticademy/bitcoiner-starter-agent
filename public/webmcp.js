// WebMCP: an AI agent in this browser can ask this dashboard's agent, and see how the nodes are. It is
// a draft that Chrome is trying out, so this does nothing where the browser does not have it. The
// agent's rules do not change: what needs a yes waits for the person at this page.
import { askFromOutside } from './agent.js';
import { api } from './ui.js';
import { framed, practice } from './site.js';

const about = practice ? 'on a website, where no node runs: it explains how to set up real ones' : 'the user\'s own nodes, on this computer';
const TOOLS = [
  {
    name: 'get_node_status', description: `The state of every Bitcoin, Lightning, ord and Nostr node in this dashboard (${about}): running or off, block height and sync progress.`,
    inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: async () => ({ nodes: (await api('/api/status')).nodes.map((n) => ({ id: n.id, state: n.state, ...(n.state === 'off' ? {} : { block: n.blocks ?? n.height, progress: n.progress, note: n.note || undefined }) })) }),
  },
  {
    name: 'ask_node_agent', description: `Asks the agent of this dashboard (${about}) one thing in plain words, such as "start a signet node" or "why does ord fail?". It sees only this request, not the user's chat. Risky steps wait for the user's yes on the page. It never signs or sends coins.`,
    inputSchema: { type: 'object', properties: { request: { type: 'string', description: 'One complete request, up to 2000 characters. Never include seed words or keys.' } }, required: ['request'] },
    annotations: { readOnlyHint: false, untrustedContentHint: true },
    execute: async ({ request }) => {
      const text = String(request ?? '').trim();
      return !text || text.length > 2000 ? { error: 'Write a request of up to 2000 characters.' } : askFromOutside(text);
    },
  },
];
export function offerTools() {
  const mc = document.modelContext ?? navigator.modelContext;
  if (framed || typeof mc?.registerTool !== 'function') return;
  for (const t of TOOLS) { try { Promise.resolve(mc.registerTool(t)).catch(() => {}); } catch { /* another version of the draft */ } }
}
