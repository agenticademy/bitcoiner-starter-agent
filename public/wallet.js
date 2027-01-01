// The Lightning card's buttons. Only a person presses these: the agent cannot reach them.
import { $, alertBox, api, busy, closeDialog, copyButton, el, num, openDialog, riskBox, sats, setDialog } from './ui.js';
import { drawQr } from './qr.js';
import { catalog } from './app.js';

let poll = null;
const stop = () => { clearInterval(poll); poll = null; };
const call = (n, action, body) => api(`/api/wallet/${n.id}/${action}`, body);
const open = (n, title, ...content) => { stop(); openDialog(`${title}, ${n.label}`, [n.network === 'mainnet' ? el('p.warn', 'This is mainnet: real money.') : null, ...content.flat()], { closed: stop }); };

/** On mainnet, a button that waits for the risks to be accepted. The server checks it too. Returns what to show above it. */
function risky(n, button, ready = () => true) {
  const risks = catalog.nodes.find((x) => x.id === n.id).risks?.pay;
  if (!risks) return null;
  button.disabled = true;
  return riskBox(risks, (on) => { button.disabled = !on || !ready(); });
}
export const walletButtons = (n) => [el('button.primary', { onclick: () => receive(n) }, 'Receive'), el('button.primary', { onclick: () => send(n) }, 'Send'), el('button', { onclick: () => channel(n) }, 'Open channel'), el('button', { onclick: () => activity(n) }, 'Activity')];

function code(text) {
  const c = el('canvas');
  drawQr(c, text);
  return [el('div.qr', c), el('textarea', { readOnly: true, rows: 3, value: text, 'aria-label': 'Payment code' }), el('div.end', copyButton(text))];
}

function receive(n, kind = 'invoice') {
  const spot = el('div'), amount = el('input', { type: 'number', min: 1, step: 1 }), memo = el('input', { type: 'text', maxLength: 200 });
  const tabs = el('div.pills', [['invoice', 'Over Lightning'], ['onchain', 'On-chain']].map(([k, t]) => el('button', { 'aria-pressed': String(k === kind), onclick: () => receive(n, k) }, t)));
  const make = (e) => busy(e.currentTarget, 'Making it', async () => {
    const r = await call(n, 'receive', { type: kind, amount: amount.value, memo: memo.value, accepted: true });
    if (kind === 'onchain') { setDialog(tabs, code(r.address), el('p.muted', 'The coins show up on the card once the payment confirms.')); return; }
    const wait = el('p.muted', 'Waiting for the payment.');
    setDialog(tabs, el('p', sats(r.amount)), r.warnings.map((w) => el('p.warn', w)), code(r.invoice), wait);
    poll = setInterval(async () => { const s = await api(`/api/wallet/${n.id}/invoice?hash=${r.hash}`).catch(() => null); if (s?.settled) { stop(); wait.replaceWith(el('p.good', `Paid: ${sats(s.paid)}`)); } }, 3000);
  }, spot);
  const go = el('button.primary', { onclick: make }, kind === 'invoice' ? 'Make invoice' : 'Make address');
  open(n, 'Receive', tabs, kind === 'invoice'
    ? [el('label.field', 'Amount in sats', amount), el('label.field', 'What it is for (optional)', memo), el('p.muted.small', `Your channels can receive ${sats(n.remoteSat)} now.`)]
    : el('p.muted', 'Makes a new address of this node. Use it to add coins before you open a channel.'), risky(n, go), spot, el('div.end', go));
}

const speed = () => el('select', [[1, 'Fast, next block'], [6, 'Normal, about an hour'], [36, 'Slow, about 6 hours'], [144, 'Cheapest, about a day']].map(([v, t]) => el('option', { value: v, selected: v === 6 }, t)));

/** The second step of every payment: what will happen, and one button that does it. */
function review(n, p, path, verb, back) {
  const go = el('button.primary', verb), left = el('span.muted.small'), end = Date.now() + p.tokenSeconds * 1000;
  open(n, p.title,
    el('dl.sum', el('dt', 'To'), el('dd', p.to), p.toNode && p.toNode !== p.to && [el('dt', 'Node'), el('dd', p.toNode)], p.description && [el('dt', 'For'), el('dd', p.description)], el('dt', 'Amount'), el('dd.big', sats(p.amount)), el('dt', 'Fee'), el('dd', p.fee === null ? 'unknown' : `about ${sats(p.fee)}`, p.feeLimit !== undefined && `, at most ${num(p.feeLimit)}`), el('dt', p.feeLimit !== undefined ? 'At most, in total' : 'In total'), el('dd', sats(p.total))),
    p.warnings.map((w) => el('p.warn', w)), risky(n, go, () => Date.now() < end), el('div.end', left, el('button', { onclick: back }, 'Back'), go));
  const tick = () => { const s = Math.round((end - Date.now()) / 1000); left.textContent = s > 0 ? `Valid for ${s} s` : 'This expired. Go back and review it again.'; if (s <= 0) { go.disabled = true; stop(); } };
  tick(); poll = setInterval(tick, 1000);
  go.addEventListener('click', async () => {
    stop(); left.textContent = ''; go.disabled = true; go.textContent = 'Sending';
    try {
      const r = await call(n, path, { token: p.token, accepted: true });
      if (r.unknown) setDialog(el('p.warn', r.message), el('div.end', el('button', { onclick: () => activity(n) }, 'Activity')));
      else setDialog(el('p.good', r.kind === 'lightning' ? `Paid ${sats(r.amount)} plus ${sats(r.fee)} in fees.` : r.kind === 'channel' ? `Opening a channel of ${sats(p.amount)}. It is ready after about 3 blocks.` : `Sent ${sats(p.amount)}.`), el('p.small.mono', { style: 'overflow-wrap:anywhere' }, r.txid ? `Transaction ${r.txid}` : `Payment ${r.hash}`), el('div.end', el('button', { onclick: closeDialog }, 'Done')));
    } catch (e) { setDialog(alertBox(e), el('div.end', el('button', { onclick: back }, 'Back'))); }
  });
}

function send(n, old = {}) {
  const spot = el('div'), to = el('textarea', { rows: 3, spellcheck: false, value: old.to || '' }), amount = el('input', { type: 'number', min: 1, value: old.amount || '' }), feeLimit = el('input', { type: 'number', min: 0, value: old.feeLimit || '' }), target = speed();
  open(n, 'Send', el('label.field', 'To: a Lightning invoice, a Lightning address (name@domain), or an on-chain address', to), el('label.field', 'Amount in sats. Leave it empty if the invoice has one', amount),
    el('details', el('summary.muted.small', { style: 'cursor:pointer' }, 'Fees'), el('div', { style: 'display:grid;gap:10px;margin-top:10px' }, el('label.field', 'Most to pay in Lightning fees, in sats. Empty means 1%', feeLimit), el('label.field', 'On-chain speed', target))),
    el('p.muted.small', `You have ${sats(n.localSat)} in channels and ${sats(n.onchainSat)} on-chain. Nothing is sent until you confirm the next step.`), spot,
    el('div.end', el('button.primary', { onclick: (e) => { const q = { to: to.value, amount: amount.value, feeLimit: feeLimit.value, target: target.value }; busy(e.currentTarget, 'Checking', async () => review(n, await call(n, 'send/preview', q), 'send/confirm', 'Send it', () => send(n, q)), spot); } }, 'Review')));
}

function channel(n, old = {}) {
  const spot = el('div'), picks = el('div.list'), peer = el('textarea', { rows: 2, spellcheck: false, value: old.peer || '' }), amount = el('input', { type: 'number', min: 20000, value: old.amount || '' }), priv = el('input', { type: 'checkbox', checked: old.private !== false }), target = speed();
  open(n, 'Open a channel', el('p.muted', 'A channel locks some of your coins with another node, so you can pay instantly through it. Add coins first with Receive, On-chain, and wait for one confirmation.'),
    el('label.field', 'Node to connect to: its public key, or key@host:port', peer),
    n.network !== 'regtest' && el('div', el('button', { onclick: (e) => busy(e.currentTarget, 'Looking', async () => { const r = await call(n, 'peers'); picks.replaceChildren(...r.peers.map((p) => el('button', { onclick: () => { peer.value = p.key; } }, el('span', p.name || p.key.slice(0, 16)), el('span.muted', `${num(p.channels)} channels, ${(p.capacity / 1e8).toFixed(1)} BTC`)))); }, spot) }, 'Suggest nodes')), picks,
    el('label.field', 'Size in sats, from 20,000. Big nodes often ask for more', amount), el('label.check', priv, el('span', 'Private: not announced to the network. Enough to pay and get paid')), el('label.field', 'On-chain speed', target), spot,
    el('div.end', el('button.primary', { onclick: (e) => { const q = { peer: peer.value, amount: amount.value, private: priv.checked, target: target.value }; busy(e.currentTarget, 'Checking', async () => review(n, await call(n, 'channel/preview', q), 'channel/confirm', 'Open it', () => channel(n, q)), spot); } }, 'Review')));
}

async function activity(n) {
  open(n, 'Activity', el('p.muted', 'Loading'));
  try {
    const a = await call(n, 'activity'), when = (t) => (t ? new Date(t * 1000).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '');
    setDialog(el('p', `${a.sent} Lightning ${a.sent === 1 ? 'payment' : 'payments'} sent, ${a.received} received.`), a.pendingChannels.length > 0 && el('p.warn', `${a.pendingChannels.length} ${a.pendingChannels.length === 1 ? 'channel is' : 'channels are'} waiting for confirmations.`),
      el('h3', 'Lightning'), el('div.list', a.lightning.length ? a.lightning.map((x) => el('div', el(`span${x.out ? '' : '.in'}`, `${x.out ? '−' : '+'}${num(x.sat)} sats${x.fee ? `, fee ${num(x.fee)}` : ''}`), el('span.muted', `${x.status}, ${when(x.at)}`))) : el('div.muted', 'Nothing yet')),
      el('h3', 'On-chain'), el('div.list', a.chain.length ? a.chain.map((x) => el('div', { title: x.txid }, el(`span${x.sat > 0 ? '.in' : ''}`, `${x.sat > 0 ? '+' : '−'}${num(Math.abs(x.sat))} sats`), el('span.muted', `${x.confirmations ? `${num(x.confirmations)} confirmations` : 'waiting'}, ${when(x.at)}`))) : el('div.muted', 'Nothing yet')));
  } catch (e) { setDialog(alertBox(e)); }
}
