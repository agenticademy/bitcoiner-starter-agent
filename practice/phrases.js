// The agent's "model" until the visitor loads a real one: it knows a few questions about running a
// node, opens the installation when someone wants to start one, and says so when it does not understand.
import { AIMessage } from '@langchain/core/messages';
import { textOf } from '../src/agent/graph.js';
import { withoutSetup } from '../src/agent/prompt.js';
import { nodeById } from '../src/catalog.js';
import { askGuide } from './hooks.js';

const KNOWN = ['"Set up my first node"', '"What do I need?"', '"Explain the test networks"', '"Do you ever touch my keys?"'];
const FREE = 'For free conversation, press **Add a model** at the top.';
const size = (id, mode) => { const n = nodeById(id); return `about ${Math.ceil(n.modes[mode || n.defaultMode].sizeGB)} GB`; };

/** What to say to a request. */
export function choose(text) {
  const has = (re) => re.test(text);
  if (has(/\b(seed|private key|keys?|password|macaroon|semilla|claves?)\b/i)) return 'I never ask for seed words, private keys or passwords, and I never look at them. Keep them offline.';
  if (has(/\b(send|pay|spend|transfer|withdraw|env[ií]a|paga|manda)\b/i)) return 'I never send or spend coins. In your own dashboard you do that yourself, with **Send** on the Lightning card.';
  if (has(/explain|difference|what (is|are)|expl[ií]ca|qu[eé] (es|son)/i) && has(/regtest|signet|testnet|network|redes/i)) return '- **Regtest** is a private practice network on your own computer. You mine the blocks, so nothing downloads.\n- **Signet** is a public test network with steady blocks and free test coins. Good for building apps.\n- **Testnet4** is the public test network closest to the real one.\n- **Mainnet** is the real Bitcoin network, with real money.';
  if (has(/what .*(run|fit|need|require)|fits|recommend|how much|qu[eé] .*(correr|puedo|necesito)|cu[aá]nto|recomiend/i)) return `A Mac, Windows or Linux computer with Docker, which is free. The space depends on the node:\n- **Regtest** and the **Nostr relay**: 1 GB or less. A good first node.\n- **Bitcoin signet**: ${size('btc-signet')}.\n- **Bitcoin mainnet**: ${size('btc-mainnet')} if it keeps only the newest blocks.\n\nA web page cannot see your disk. Once your dashboard runs, ask me again there and I work out what fits.`;
  if (has(/install|set (it|this|up)|my own|node|download|start|run|launch|mine|instala|descarg|nodo|inicia|arranca|enciende|mina/i)) { askGuide(text); return 'Your nodes run on your own computer, so let us set that up together. Follow the step above: Docker, the download and the first start. I notice when your dashboard is running.'; }
  if (has(/^\s*(hi|hello|hey|hola)\b/i)) return `Hello. I help you run your own Bitcoin nodes. I understand a few requests, like ${KNOWN.slice(0, 3).join(', ')}.`;
  return `I did not understand that. Without a model I only know a few requests:\n${KNOWN.map((k) => `- ${k}`).join('\n')}\n\n${FREE}`;
}

export const phrases = {
  info: null,
  chat: {
    bindTools() { return this; },
    async invoke(messages) {
      await new Promise((r) => { setTimeout(r, 350); });
      return new AIMessage(choose(withoutSetup(textOf(messages.at(-1)))));
    },
  },
};
