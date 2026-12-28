// The Lightning buttons of the practice dashboard: play money that never leaves this page. It
// refuses anything that looks like a real invoice or address, so nobody takes it for a real wallet.
import { nodeById } from '../src/catalog.js';
import { coins, height } from './world.js';

export class WalletError extends Error {}
const sats = (n) => `${Number(n).toLocaleString('en-US')} sats`;
const invoices = new Map(), tokens = new Map();
let count = 0;

function amountOf(v, what = 'amount', min = 1) {
  if (!/^\d{1,9}$/.test(String(v ?? '').trim()) || Number(v) < min) throw new WalletError(`Enter the ${what} in sats${min > 1 ? `, from ${sats(min)}` : ''}.`);
  return Number(v);
}
const onlyPractice = (text) => {
  if (!/^practice-[a-z0-9-]{1,80}$/i.test(text)) throw new WalletError('This is the practice version, so it takes only made-up names that start with "practice-", like practice-coffee-shop. Never paste a real invoice or address here: your own dashboard is the place for those.');
  return text;
};
const issue = (e) => { const token = `practice-${++count}`; tokens.set(token, e); return { token, tokenSeconds: 120 }; };
const redeem = (t) => { const e = tokens.get(t); tokens.delete(t); if (!e) throw new WalletError('This confirmation was already used. Review it again.'); return e; };

const ACTIONS = {
  receive(w, n, { type, amount, memo }) {
    if (type === 'onchain') return { type, address: `practice-address-of-${n.id}` };
    const sat = amountOf(amount), hash = `practice-${++count}`;
    invoices.set(hash, { sat, memo: String(memo || '').slice(0, 60), at: Date.now() });
    return { type: 'invoice', invoice: `practice-invoice-${count}-for-${sat}-sats`, hash, amount: sat, warnings: w.remote < sat ? [`Your channels can receive ${sats(w.remote)} now, so this payment cannot arrive yet.`] : [] };
  },
  // Somebody pays it after a few seconds, so the visitor sees one arrive.
  invoice(w, n, { hash }) {
    const i = invoices.get(hash);
    if (!i) throw new WalletError('That is not an invoice of this page.');
    if (!i.paid && Date.now() - i.at > 4000 && w.remote >= i.sat) { i.paid = true; w.remote -= i.sat; w.local += i.sat; w.payments.unshift({ at: Date.now() / 1000, out: false, sat: i.sat, memo: i.memo, status: 'received' }); }
    return { settled: !!i.paid, paid: i.sat };
  },
  'send/preview'(w, n, { to, amount }) {
    const dest = onlyPractice(String(to || '').trim()), own = /-for-(\d+)-sats$/.exec(dest), sat = own ? Number(own[1]) : amountOf(amount), chain = dest.startsWith('practice-address');
    const fee = chain ? 150 : 1, have = chain ? w.onchain : w.local;
    if (have < sat + fee) throw new WalletError(`You have ${sats(have)} ${chain ? 'on-chain' : 'in channels'}, which is not enough.`);
    return { kind: chain ? 'onchain' : 'lightning', title: chain ? 'On-chain payment' : 'Lightning payment', to: dest, amount: sat, fee, ...(chain ? {} : { feeLimit: Math.max(10, Math.ceil(sat * 0.01)) }), total: sat + (chain ? fee : Math.max(10, Math.ceil(sat * 0.01))), warnings: ['Practice: no real money moves.'], ...issue({ sat, fee, chain }) };
  },
  'send/confirm'(w, n, { token }) {
    const { sat, fee, chain } = redeem(token);
    if (chain) { w.onchain -= sat + fee; w.txs.unshift({ at: Date.now() / 1000, sat: -(sat + fee), height: height(n.network).blocks + 1 }); return { ok: true, kind: 'onchain', txid: `practice-transaction-${++count}` }; }
    w.local -= sat + fee; w.remote += sat + fee; w.payments.unshift({ at: Date.now() / 1000, out: true, sat, fee, status: 'paid' });
    return { ok: true, kind: 'lightning', amount: sat, fee, hash: `practice-payment-${++count}` };
  },
  peers: () => ({ source: 'practice', peers: ['alice', 'bob', 'carol'].map((x, i) => ({ key: `practice-node-${x}`, name: `Practice node ${x}`, channels: 100 * (3 - i), capacity: 1e8 * (3 - i) })) }),
  'channel/preview'(w, n, { peer, amount }) {
    const to = onlyPractice(String(peer || '').trim()), sat = amountOf(amount, 'channel size', 20000);
    if (w.onchain < sat + 300) throw new WalletError(`You have ${sats(w.onchain)} on-chain, which is not enough. On the practice network, ask the agent to mine coins to Lightning.`);
    return { kind: 'channel', title: 'Open a private channel', to, amount: sat, fee: 300, total: sat + 300, warnings: ['Practice: no real money moves. The channel opens after three more blocks.'], ...issue({ sat }) };
  },
  'channel/confirm'(w, n, { token }) {
    const { sat } = redeem(token), h = height(n.network).blocks;
    w.onchain -= sat + 300; w.opening.push({ sat, height: h }); w.txs.unshift({ at: Date.now() / 1000, sat: -(sat + 300), height: h + 1 });
    return { ok: true, kind: 'channel', txid: `practice-transaction-${++count}` };
  },
  activity(w, n) {
    const h = height(n.network).blocks;
    return { sent: w.payments.filter((p) => p.out).length, received: w.payments.filter((p) => !p.out).length, lightning: w.payments.slice(0, 25), chain: w.txs.slice(0, 25).map((t) => ({ ...t, txid: 'practice', confirmations: Math.max(h - t.height + 1, 0) })), pendingChannels: w.opening.map((o) => o.sat) };
  },
};
export async function wallet(id, action, body) {
  const n = nodeById(id);
  if (n?.kind !== 'lightning' || !coins[id] || !Object.hasOwn(ACTIONS, action)) throw new WalletError('Unknown action.');
  return ACTIONS[action](coins[id], n, body);
}
