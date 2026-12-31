// The agent's "model" until the visitor loads a real one: it knows a few requests, picks the same
// tools a model would, and says so when it does not understand. Everything around it (the graph,
// the tools, the approvals, the locks) is the real agent.
import { AIMessage } from '@langchain/core/messages';
import { textOf } from '../src/agent/graph.js';
import { withoutSetup } from '../src/agent/prompt.js';
import { NODES, NODE_IDS } from '../src/catalog.js';
import { askGuide } from './hooks.js';

const NETWORK = [['regtest', /regtest|practice|pr[aá]ctica/i], ['testnet4', /testnet/i], ['signet', /signet/i], ['mainnet', /mainnet|real/i]];
function nodeIn(text) {
  const exact = NODE_IDS.find((id) => text.toLowerCase().includes(id));
  if (exact) return exact;
  const kind = /\btor\b/i.test(text) ? 'tor' : /nostr|relay/i.test(text) ? 'nostr' : /lightning|lnd/i.test(text) ? 'lightning' : /\bord\b|inscription|rune/i.test(text) ? 'ord' : /bitcoin|btc|node|nodo/i.test(text) ? 'bitcoin' : null;
  const network = NETWORK.find(([, re]) => re.test(text))?.[0];
  if (kind === 'nostr') return 'nostr-relay';
  if (kind === 'tor') return 'tor';
  return kind && network ? NODES.find((n) => n.kind === kind && n.network === network)?.id : network && /start|run|stop|block|height|inicia|arranca|para\b|det[eé]n|bloque/i.test(text) ? `btc-${network}` : null;
}
const FREE = 'For free conversation, press the button at the top and load a free model in this browser, or set up your own dashboard.';
const KNOWN = ['"Check my setup"', '"What can this computer run?"', '"Mine 10 blocks"', '"Start the Bitcoin testnet4 node"', '"Which block is signet at?"', '"Explain the test networks"', '"Help me install it"'];
const call = (name, args = {}) => ({ name, args });

/** What to do with a request: a tool call, or an answer in words. */
export function choose(text) {
  const has = (re) => re.test(text), node = nodeIn(text);
  if (has(/\b(seed|private key|password|macaroon|semilla|clave)\b/i)) return 'I never ask for seed words, private keys or passwords, and I never look at them. Keep them offline.';
  if (has(/\b(send|pay|spend|transfer|withdraw|env[ií]a|paga|manda)\b/i)) return 'I never send or spend coins, not even practice ones. You do that with **Send** on the Lightning card. Here it is play money, so try it: pay `practice-coffee-shop`.';
  if (has(/install|set (it|this) up|my own|own node|download|instala|descarg/i)) { askGuide(text); return 'Let us do it together. Follow the step above: I will take you through Docker, the download and the first start, and I notice when your dashboard is running.'; }
  if (has(/explain|difference|what (is|are)|expl[ií]ca|qu[eé] (es|son)/i) && has(/regtest|signet|testnet|network|redes/i)) return '- **Regtest** is a private practice network on your own computer. You mine the blocks, so nothing downloads.\n- **Signet** is a public test network with steady blocks and free test coins. Good for building apps.\n- **Testnet4** is the public test network closest to the real one.\n- **Mainnet** is the real Bitcoin network, with real money.';
  const mine = /(?:mine|mina[r]?)\D{0,20}(\d{1,3})?/i.exec(text);
  if (mine) return call('mine_practice_blocks', { count: Math.min(Math.max(Number(mine[1]) || 1, 1), 200), ...(has(/lightning/i) ? { to_lightning: true } : {}) });
  if (has(/what .*(run|fit)|fits|recommend|qu[eé] .*(correr|puedo)|recomiend/i)) return call('recommend_nodes');
  if (has(/delete|borra|elimina/i) && node) return call('delete_node_data', { node });
  if (has(/\blogs?\b/i) && node) return call('read_logs', { node });
  if (has(/restart|reinicia/i) && node) return call('restart_node', { node });
  if (has(/\b(stop|det[eé]n|para|apaga)\b/i) && node) return call('stop_node', { node });
  if (has(/\b(start|run|launch|inicia|arranca|enciende)\b/i) && node) return call('start_node', { node });
  if (has(/block|height|bloque/i) && node?.startsWith('btc')) return call('call_method', { node, method: 'getblockcount' });
  if (has(/check|setup|status|how .*(going|look)|revisa|estado|c[oó]mo (va|est)/i)) return call('check_setup');
  if (has(/^\s*(hi|hello|hey|hola)\b/i)) return `Hello. This is the practice version, so press anything. I understand a few requests, like ${KNOWN.slice(0, 4).join(', ')}.`;
  return `I did not understand that. Without a model I only know a few requests:\n${KNOWN.map((k) => `- ${k}`).join('\n')}\n\n${FREE}`;
}

const NAMES = { ok: 'running', syncing: 'syncing', starting: 'starting', stopping: 'stopping', error: 'has a problem', attention: 'needs a look' };
/** Says a tool's result in a sentence or two. */
function tell(name, args, text) {
  if (/^(It did not work|REFUSED|The user|This needs)/.test(text)) return /said no/.test(text) ? 'All right, I left it as it is.' : text.replace(/^It did not work: /, '');
  if (name === 'check_setup') {
    const on = [...text.matchAll(/^- ([a-z0-9-]+): (\w+)([^\n]*)/gm)].filter((m) => NAMES[m[2]]);
    return `${on.length} of your ${NODES.length} nodes are on:\n${on.map((m) => `- **${NODES.find((n) => n.id === m[1]).label}** is ${NAMES[m[2]]}${/([\d.]+% synced)/.exec(m[3]) ? `, ${/([\d.]+% synced)/.exec(m[3])[1]}` : /block (\d+)/.exec(m[3]) ? `, at block ${Number(/block (\d+)/.exec(m[3])[1]).toLocaleString('en-US')}` : ''}.`).join('\n')}\n\nThese are practice nodes: nothing here is real.`;
  }
  if (name === 'recommend_nodes') return `This is the plan for a made-up computer with 200 GB free. Yours gets its own.\n\n${text.split('\n').filter((l) => /^\d+\.|^Does not fit/.test(l)).join('\n')}`;
  if (name === 'call_method') return `${args.node} is at block **${Number(text.split('\n').pop()).toLocaleString('en-US')}**.`;
  if (name === 'read_logs') return `Here is the end of its log. Nothing looks wrong.\n\n\`\`\`\n${text.split('\n').slice(1).join('\n')}\n\`\`\``;
  return text.split('\n')[0];
}

let id = 0;
export const phrases = {
  info: null,
  chat: {
    bindTools() { return this; },
    async invoke(messages) {
      await new Promise((r) => { setTimeout(r, 350); });
      const last = messages.at(-1);
      if (last.getType() === 'tool') {
        const asked = messages.findLast((m) => m.tool_calls?.length).tool_calls[0];
        return new AIMessage(tell(asked.name, asked.args, textOf(last)));
      }
      const next = choose(withoutSetup(textOf(last)));
      return typeof next === 'string' ? new AIMessage(next) : new AIMessage({ content: '', tool_calls: [{ ...next, id: `step-${++id}`, type: 'tool_call' }] });
    },
  },
};
