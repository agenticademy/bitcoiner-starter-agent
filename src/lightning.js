// The buttons on a Lightning card: receive, send, open a channel, and past activity.
// Only a person uses these, from the page. The agent and connected tools have no way to reach them.
// Every payment takes two steps: a preview that shows amount, fee and destination, then a confirm
// with a one-time token that expires.
import { createHash, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { nodeById } from './catalog.js';
import { lncli } from './rpc/index.js';

export class WalletError extends Error {}
const MAX_SEND_SAT = Number(process.env.BITCOINER_MAX_SEND_SAT) || 5_000_000; // guards against typos
const TOKEN_SECONDS = 120, MIN_CHANNEL_SAT = 20000, ANCHOR_RESERVE_SAT = 10000;

const HRP = { mainnet: 'lnbc', signet: 'lntbs', testnet4: 'lntb', regtest: 'lnbcrt' };
const B58 = '[1-9A-HJ-NP-Za-km-z]', B32 = '[02-9ac-hj-np-z]', TEST = `(tb1${B32}{11,71}|[mn2]${B58}{25,34})`;
const ADDRESS = {
  mainnet: new RegExp(`^(bc1${B32}{11,71}|[13]${B58}{25,34})$`), signet: new RegExp(`^${TEST}$`), testnet4: new RegExp(`^${TEST}$`),
  regtest: new RegExp(`^(bcrt1${B32}{11,71}|[mn2]${B58}{25,34})$`),
};
const MEMPOOL = { mainnet: 'https://mempool.space/api/v1/lightning', signet: 'https://mempool.space/signet/api/v1/lightning', testnet4: 'https://mempool.space/testnet4/api/v1/lightning' };
const FAILED = {
  FAILURE_REASON_NO_ROUTE: 'no route to the destination was found', FAILURE_REASON_INSUFFICIENT_BALANCE: 'there is not enough balance in your channels',
  FAILURE_REASON_TIMEOUT: 'it took too long to find a route', FAILURE_REASON_INCORRECT_PAYMENT_DETAILS: 'the destination refused it (wrong details, or an invoice already paid or expired)',
  FAILURE_REASON_ERROR: 'LND had an internal error',
};
const sats = (n) => `${Number(n).toLocaleString('en-US')} sats`;

// ---------------------------------------------------------------- helpers

const errorText = (r) => (r.err || r.out).replace(/^\[lncli\]\s*/gm, '').replace(/rpc error: code = \w+ desc = /g, '').trim().slice(0, 300) || 'LND did not answer';
async function ln(node, args, timeout = 30000) {
  const r = await lncli(node, args, { timeout });
  if (r.code !== 0) throw new WalletError(errorText(r));
  try { return JSON.parse(r.out); } catch { return lastJson(r.out); }
}
/** The last JSON object in lncli's output, which may follow other lines. */
function lastJson(text) {
  for (const m of [...text.matchAll(/^\{/gm)].reverse()) { try { return JSON.parse(text.slice(m.index)); } catch { /* keep looking */ } }
  return null;
}
function amountOf(v, { what = 'amount', min = 1, required = true } = {}) {
  if (v === null || v === undefined || String(v).trim() === '') { if (required) throw new WalletError(`Enter the ${what} in sats.`); return null; }
  if (!/^\d{1,12}$/.test(String(v).trim())) throw new WalletError(`The ${what} must be a whole number of sats.`);
  const n = Number(v);
  if (n < min) throw new WalletError(`The smallest ${what} is ${sats(min)}.`);
  if (n > MAX_SEND_SAT) throw new WalletError(`The ${what} is over this dashboard's limit of ${sats(MAX_SEND_SAT)} at a time. Set BITCOINER_MAX_SEND_SAT to change it.`);
  return n;
}
const targetOf = (v) => Math.min(Math.max(Math.round(Number(v)) || 6, 1), 1008);

const tokens = new Map();
let sending = Promise.resolve(); // one payment at a time
function issue(entry, seconds = TOKEN_SECONDS) {
  const token = randomBytes(24).toString('base64url'), now = Date.now();
  for (const [k, v] of tokens) if (v.expires < now) tokens.delete(k);
  tokens.set(token, { ...entry, expires: now + seconds * 1000 });
  return { token, tokenSeconds: Math.floor(seconds) };
}
function redeem(token, node, group) {
  const e = tokens.get(token);
  tokens.delete(token);
  if (!e || e.node !== node.id || e.group !== group) throw new WalletError('This confirmation was already used or does not exist. Review it again.');
  if (e.expires < Date.now()) throw new WalletError('This confirmation expired. Review it again.');
  return e;
}
const oneAtATime = (fn) => { const p = sending.then(fn, fn); sending = p.catch(() => {}); return p; };

// ---------------------------------------------------------------- Lightning addresses and LNURL-pay (LUD-01, 06, 16)

const CHARS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
export function decodeLnurl(text) {
  const s = text.toLowerCase(), pos = s.lastIndexOf('1'), hrp = s.slice(0, pos), data = [...s.slice(pos + 1)].map((c) => CHARS.indexOf(c));
  if (hrp !== 'lnurl' || data.includes(-1) || data.length < 7) throw new WalletError('That LNURL is not valid.');
  let chk = 1;
  for (const v of [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31), ...data]) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => { if ((top >> i) & 1) chk ^= g; });
  }
  if (chk !== 1) throw new WalletError('That LNURL has a typo in it.');
  let acc = 0, bits = 0; const out = [];
  for (const v of data.slice(0, -6)) { acc = ((acc << 5) | v) & 0xfff; bits += 5; if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); } }
  return Buffer.from(out).toString('utf8');
}
const privateIp = (ip) => {
  if (net.isIPv6(ip)) { const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); return v4 ? privateIp(v4[1]) : /^(::1?$|f[cd]|fe[89ab])/i.test(ip); }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
};
/** Fetches JSON from a public https service only, so a payment code cannot make this app call the home network. */
async function publicJson(url, hops = 3) {
  let u;
  try { u = new URL(url); } catch { throw new WalletError('That service address is not valid.'); }
  if (u.protocol !== 'https:') throw new WalletError('The payment service must use https.');
  let addresses;
  try { addresses = await lookup(u.hostname, { all: true }); } catch { throw new WalletError(`I could not find ${u.hostname}.`); }
  if (addresses.some((a) => privateIp(a.address))) throw new WalletError('That payment service points inside a private network, so I did not contact it.');
  let r;
  try { r = await fetch(u, { redirect: 'manual', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) }); } catch { throw new WalletError(`${u.hostname} did not answer.`); }
  if (r.status >= 300 && r.status < 400 && hops > 0) return publicJson(new URL(r.headers.get('location'), u).href, hops - 1);
  const text = (await r.text()).slice(0, 262144);
  try { return JSON.parse(text); } catch { throw new WalletError(`${u.hostname} did not send a valid answer.`); }
}
async function lnurlInvoice(url, amount) {
  const host = new URL(url).hostname, p = await publicJson(url);
  if (p?.status === 'ERROR') throw new WalletError(`${host} says: ${String(p.reason || '').slice(0, 200)}`);
  if (p?.tag !== 'payRequest') throw new WalletError('That LNURL is not for payments.');
  const min = Math.ceil(Number(p.minSendable) / 1000), max = Math.floor(Number(p.maxSendable) / 1000);
  if (!p.callback || !(min >= 0) || !(max > 0)) throw new WalletError(`${host} sent an incomplete answer.`);
  if (amount === null) throw new WalletError(`Enter an amount. ${host} takes from ${sats(min)} to ${sats(max)}.`);
  if (amount < min || amount > max) throw new WalletError(`${host} takes from ${sats(min)} to ${sats(max)}.`);
  const cb = new URL(p.callback); cb.searchParams.set('amount', String(amount * 1000));
  const r = await publicJson(cb.href);
  if (!r?.pr) throw new WalletError(`${host} did not give an invoice. ${String(r?.reason || '').slice(0, 200)}`);
  return { pr: String(r.pr).toLowerCase(), meta: String(p.metadata || ''), host };
}

// ---------------------------------------------------------------- receive

async function receive(node, body) {
  if (body.type === 'onchain') return { type: 'onchain', address: (await ln(node, ['newaddress', 'p2tr'])).address };
  const amount = amountOf(body.amount), memo = String(body.memo || '').replace(/[\x00-\x1f]/g, ' ').slice(0, 200);
  const r = await ln(node, ['addinvoice', `--amt=${amount}`, '--private', ...(memo ? [`--memo=${memo}`] : [])]);
  const inbound = Number((await ln(node, ['channelbalance'])).remote_balance?.sat || 0);
  return {
    type: 'invoice', invoice: r.payment_request, hash: r.r_hash, amount, memo,
    warnings: inbound < amount ? [`Your channels can receive ${sats(inbound)} now, so this payment cannot arrive yet. You get room to receive after you spend over Lightning, or when someone opens a channel to you.`] : [],
  };
}
async function invoice(node, query) {
  if (!/^[0-9a-f]{64}$/.test(query.hash || '')) throw new WalletError('That is not an invoice hash.');
  const r = await ln(node, ['lookupinvoice', `--rhash=${query.hash}`]);
  return { settled: r.state === 'SETTLED', state: r.state, paid: Number(r.amt_paid_sat || 0) };
}

// ---------------------------------------------------------------- send

async function previewInvoice(node, pr, amount, feeLimit, via) {
  const hrp = HRP[node.network];
  if (!pr.startsWith(hrp) || !/^[0-9]/.test(pr.slice(hrp.length))) throw new WalletError(`That invoice is not for ${node.network}.`);
  const d = await ln(node, ['decodepayreq', `--pay_req=${pr}`]);
  const left = Number(d.timestamp) + Number(d.expiry || 3600) - Math.floor(Date.now() / 1000);
  if (left <= 0) throw new WalletError('That invoice has expired.');
  const invoiceMsat = Number(d.num_msat || 0) || Number(d.num_satoshis || 0) * 1000;
  if (via && invoiceMsat !== amount * 1000) throw new WalletError(`${via.host} sent an invoice for another amount, so I will not pay it.`);
  if (via && d.description_hash !== createHash('sha256').update(via.meta).digest('hex')) throw new WalletError(`The invoice from ${via.host} does not match its own description, so I will not pay it.`);
  if (!invoiceMsat && amount === null) throw new WalletError('This invoice has no amount. Enter how many sats to send.');
  const msat = invoiceMsat || amount * 1000, sat = Math.ceil(msat / 1000);
  if (sat > MAX_SEND_SAT) throw new WalletError(`That is over this dashboard's limit of ${sats(MAX_SEND_SAT)} at a time.`);
  const limit = feeLimit ?? Math.max(10, Math.ceil(sat * 0.01));
  if (feeLimit !== null && feeLimit > sat / 10 + 100) throw new WalletError('That fee limit is too high for this amount.');
  const warnings = [];
  let fee = null;
  try {
    fee = Number((await ln(node, ['queryroutes', `--dest=${d.destination}`, `--amt=${sat}`], 20000)).routes[0].total_fees_msat || 0) / 1000;
    if (fee > limit) warnings.push(`The cheapest known route costs ${sats(fee)}, more than your limit of ${sats(limit)}. It will probably fail.`);
  } catch { warnings.push('I could not estimate the fee. LND will look for a route, and never pays more than the fee limit.'); }
  const local = Number((await ln(node, ['channelbalance'])).local_balance?.sat || 0);
  if (local < sat) warnings.push(`Your channels hold ${sats(local)}, which is not enough.`);
  return {
    kind: 'lightning', title: 'Lightning payment', to: via?.name || d.destination, toNode: d.destination, amount: msat / 1000, fee, feeLimit: limit, total: msat / 1000 + limit,
    description: String(via ? '' : d.description || '').slice(0, 300), warnings,
    ...issue({ node: node.id, group: 'send', kind: 'lightning', args: ['payinvoice', '--force', '--json', '--timeout=60s', ...(invoiceMsat ? [] : [`--amt=${amount}`]), `--fee_limit=${limit}`, `--pay_req=${pr}`] }, Math.min(TOKEN_SECONDS, left)),
  };
}
async function previewOnchain(node, address, amount, target) {
  const to = /^(bc1|tb1|bcrt1)/i.test(address) ? address.toLowerCase() : address;
  if (!ADDRESS[node.network].test(to)) throw new WalletError(`I do not recognize that. It is not an invoice, a Lightning address or a ${node.network} address.`);
  if (amount === null) throw new WalletError('Enter the amount in sats.');
  const est = await ln(node, ['estimatefee', `--conf_target=${target}`, JSON.stringify({ [to]: amount })]);
  const fee = Number(est.fee_sat || 0), rate = Number(est.sat_per_vbyte || 0);
  return {
    kind: 'onchain', title: 'On-chain payment', to, amount, fee, feeRate: rate, total: amount + fee, warnings: ['An on-chain payment cannot be undone. Check the whole address.'],
    ...issue({ node: node.id, group: 'send', kind: 'onchain', args: ['sendcoins', '--force', `--addr=${to}`, `--amt=${amount}`, rate ? `--sat_per_vbyte=${rate}` : `--conf_target=${target}`] }),
  };
}
async function previewSend(node, body) {
  let to = String(body.to || '').replace(/\s+/g, '');
  if (!to || to.length > 4000) throw new WalletError('Paste an invoice, a Lightning address or an on-chain address.');
  let amount = amountOf(body.amount, { required: false });
  const feeLimit = amountOf(body.feeLimit, { what: 'fee limit', min: 0, required: false });
  to = to.replace(/^(lightning|bitcoin):/i, '');
  if (to.includes('?') && !to.includes('@') && !/^lnurl/i.test(to)) { // BIP21
    const [base, query] = to.split('?'), q = new URLSearchParams(query);
    if (q.get('lightning')) to = q.get('lightning');
    else { to = base; const a = q.get('amount'); if (amount === null && /^\d{1,8}(\.\d{1,8})?$/.test(a || '')) { const [w, f = ''] = a.split('.'); amount = amountOf(Number(w) * 1e8 + Number(f.padEnd(8, '0') || 0)); } }
  }
  const low = to.toLowerCase();
  if (/^ln(bcrt|bc|tbs|tb)[0-9a-z]+$/.test(low)) return previewInvoice(node, low, amount, feeLimit);
  if (low.startsWith('lnurl1') || low.includes('@')) {
    if (node.network === 'regtest') throw new WalletError('Lightning addresses do not work on the private practice network.');
    let url;
    if (low.includes('@')) {
      const m = /^([a-z0-9._+-]{1,64})@([a-z0-9-]+(\.[a-z0-9-]+)+)$/.exec(low);
      if (!m) throw new WalletError('A Lightning address looks like name@domain.');
      url = `https://${m[2]}/.well-known/lnurlp/${m[1]}`;
    } else url = decodeLnurl(low);
    const r = await lnurlInvoice(url, amount);
    return previewInvoice(node, r.pr, amount, feeLimit, { ...r, name: low.includes('@') ? low : r.host });
  }
  return previewOnchain(node, to, amount, targetOf(body.target));
}
// Only LND's own "FAILED" means that nothing was spent. Without an answer, the coins may have left.
const UNKNOWN = { ok: false, unknown: true, message: 'LND did not give a final answer, so this may still go through. Look at Activity before you try again.' };
const LOST = /deadline|timed? ?out|unavailable|transport|connection|EOF|is not running|no such container/i;
async function onchain(node, args, kind, field, timeout) {
  const r = await lncli(node, args, { timeout });
  if (r.code !== 0) { if (r.code === 124 || LOST.test(r.err + r.out)) return UNKNOWN; throw new WalletError(`${errorText(r)}. Nothing was spent.`); }
  return { ok: true, kind, txid: (lastJson(r.out) || {})[field] };
}
const confirmSend = (node, body) => oneAtATime(async () => {
  const e = redeem(body.token, node, 'send');
  if (e.kind === 'onchain') return onchain(node, e.args, 'onchain', 'txid', 60000);
  const r = await lncli(node, e.args, { timeout: 85000 });
  if (r.code === 124) return UNKNOWN;
  const p = lastJson(r.out) || {};
  if (p.status === 'SUCCEEDED') return { ok: true, kind: 'lightning', amount: Number(p.value_msat || 0) / 1000, fee: Number(p.fee_msat || 0) / 1000, hash: p.payment_hash };
  if (p.status === 'FAILED') throw new WalletError(`The payment did not go through: ${FAILED[p.failure_reason] || p.failure_reason}. Nothing was spent.`);
  if (p.status || LOST.test(r.err + r.out)) return UNKNOWN; // started, and no final answer
  throw new WalletError(`LND refused the payment: ${errorText(r)}`);
});

// ---------------------------------------------------------------- channels

async function suggestPeers(node) {
  if (!MEMPOOL[node.network]) return { peers: [] };
  const rows = await publicJson(`${MEMPOOL[node.network]}/nodes/rankings/connectivity`);
  return { source: 'mempool.space, nodes with the most channels', peers: (Array.isArray(rows) ? rows : []).filter((r) => /^[0-9a-f]{66}$/.test(r.publicKey || '')).slice(0, 12).map((r) => ({ key: r.publicKey, name: String(r.alias || '').slice(0, 40), channels: r.channels, capacity: r.capacity })) };
}
async function previewChannel(node, body) {
  const m = /^([0-9a-f]{66})(?:@([a-z0-9.\-[\]:]{3,80}))?$/.exec(String(body.peer || '').replace(/\s+/g, '').toLowerCase());
  if (!m) throw new WalletError('A node is its public key (66 characters), or key@host:port.');
  const amount = amountOf(body.amount, { what: 'channel size', min: MIN_CHANNEL_SAT }), target = targetOf(body.target);
  let [, key, host] = m, name = null;
  try { const n = (await ln(node, ['getnodeinfo', `--pub_key=${key}`])).node; name = n?.alias; host ||= n?.addresses?.map((a) => a.addr).find((a) => !a.includes('.onion')); } catch { /* not in the graph yet */ }
  if (!host && MEMPOOL[node.network]) { try { const n = await publicJson(`${MEMPOOL[node.network]}/nodes/${key}`); name ||= n.alias; host = String(n.sockets || '').split(',').find((a) => a && !a.includes('.onion')); } catch { /* unknown there too */ } }
  if (!host) throw new WalletError('I could not find where that node is. Write it as key@host:port.');
  const own = (await ln(node, ['newaddress', '--unused', 'p2tr'])).address;
  const est = await ln(node, ['estimatefee', `--conf_target=${target}`, JSON.stringify({ [own]: amount })]);
  const fee = Number(est.fee_sat || 0), rate = Number(est.sat_per_vbyte || 0), have = Number((await ln(node, ['walletbalance'])).confirmed_balance || 0);
  const warnings = ['Opening a channel is an on-chain payment. The coins stay in the channel until it closes, which is another on-chain payment.'];
  if (have < amount + fee + ANCHOR_RESERVE_SAT) warnings.push(`You have ${sats(have)} confirmed on-chain. It needs the amount, the fee and about ${sats(ANCHOR_RESERVE_SAT)} kept aside, so it may fail.`);
  return {
    kind: 'channel', title: `Open a ${body.private === false ? 'public' : 'private'} channel`, to: name || `${key.slice(0, 20)}...`, toNode: `${key}@${host}`, amount, fee, feeRate: rate, total: amount + fee, warnings,
    ...issue({ node: node.id, group: 'channel', peer: `${key}@${host}`, args: ['openchannel', `--node_key=${key}`, `--local_amt=${amount}`, rate ? `--sat_per_vbyte=${rate}` : `--conf_target=${target}`, ...(body.private === false ? [] : ['--private'])] }),
  };
}
const confirmChannel = (node, body) => oneAtATime(async () => {
  const e = redeem(body.token, node, 'channel');
  const c = await lncli(node, ['connect', '--timeout=20s', e.peer], { timeout: 40000 });
  if (c.code !== 0 && !/already connected/.test(c.err + c.out)) throw new WalletError(`I could not connect to that node: ${errorText(c)}. Nothing was spent.`);
  return onchain(node, e.args, 'channel', 'funding_txid', 90000);
});

async function activity(node) {
  const [pays, invoices, txs, pending] = await Promise.all([['listpayments', '--include_incomplete', '--omit_hops', '--max_payments=200'], ['listinvoices', '--max_invoices=200'], ['listchaintxns', '--max_transactions=200'], ['pendingchannels']].map((a) => ln(node, a)));
  const lightning = [
    ...(pays.payments || []).map((p) => ({ at: Math.floor(Number(p.creation_time_ns) / 1e9), out: true, sat: Number(p.value_msat) / 1000, fee: Number(p.fee_msat) / 1000, status: { SUCCEEDED: 'paid', FAILED: 'failed' }[p.status] || 'on its way' })),
    ...(invoices.invoices || []).map((i) => ({ at: Number(i.settle_date) || Number(i.creation_date), out: false, sat: Number(i.amt_paid_msat) / 1000 || Number(i.value), memo: String(i.memo || '').slice(0, 60), status: { SETTLED: 'received', CANCELED: 'expired' }[i.state] || 'waiting' })),
  ].sort((a, b) => b.at - a.at);
  const chain = (txs.transactions || []).map((t) => ({ at: Number(t.time_stamp), sat: Number(t.amount), fee: Number(t.total_fees), confirmations: Number(t.num_confirmations), txid: t.tx_hash })).sort((a, b) => b.at - a.at);
  return {
    sent: lightning.filter((x) => x.out && x.status === 'paid').length, received: lightning.filter((x) => !x.out && x.status === 'received').length,
    lightning: lightning.slice(0, 25), chain: chain.slice(0, 25), pendingChannels: (pending.pending_open_channels || []).map((c) => Number(c.channel?.capacity || 0)),
  };
}

const ACTIONS = { receive, invoice, activity, peers: suggestPeers, 'send/preview': previewSend, 'send/confirm': confirmSend, 'channel/preview': previewChannel, 'channel/confirm': confirmChannel };
export async function wallet(id, action, body) {
  const node = nodeById(id);
  if (node?.kind !== 'lightning' || !Object.hasOwn(ACTIONS, action)) throw new WalletError('Unknown action.');
  return ACTIONS[action](node, body);
}
