// Builds a Bitcoin transaction that is ready to sign, as a PSBT (BIP 174), the format that wallets and
// hardware signers read. It works from public data only: an address, a public descriptor or the coins
// themselves. It never signs, never broadcasts and never sees a key: the user checks it and signs it
// in their own wallet. Bitcoin Core makes the PSBT, and this file checks the result against the request.
import { randomUUID } from 'node:crypto';
import { NODES, nodeById } from './catalog.js';
import { NodeError, snapshot } from './nodes.js';
import { bitcoinCli, page } from './rpc/index.js';

const DUST = 546, MAX_RATE = 1000, sat = (btc) => Math.round(btc * 1e8), btc = (sats) => (sats / 1e8).toFixed(8);
const num = (n) => n.toLocaleString('en-US');
// Virtual bytes of one signed input, by the kind of address that holds the coin. Others are measured below.
const INPUT = { witness_v0_keyhash: 68, witness_v1_taproot: 57.5, pubkeyhash: 148, scripthash: 91, witness_v0_scripthash: 105 };

async function core(node, method, params = [], timeout = 30000) {
  const args = params.map((p) => (typeof p === 'string' ? p : JSON.stringify(p)));
  const r = await bitcoinCli(node, [...(timeout > 30000 ? [`-rpcclienttimeout=${timeout / 1000}`] : []), method, ...args], { timeout });
  if (r.code !== 0) throw new NodeError((r.err || r.out).replace(/^error code: -?\d+\s*error message:\s*/i, '').trim().split('\n')[0].slice(0, 300) || `${method} failed`);
  try { return JSON.parse(r.out); } catch { return r.out; }
}

/** Which coins hold inscriptions or runes, from the ord server of the same network, or null if it cannot say. */
async function treasures(network, coins, nodes) {
  const ord = NODES.find((n) => n.kind === 'ord' && n.network === network);
  if (!ord || nodes.find((n) => n.id === ord.id)?.state !== 'ok') return null;
  const found = new Map();
  for (const c of coins.slice(0, 200)) {
    try {
      const j = await (await page(ord, `output/${c.id}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) })).json();
      const runes = Object.keys(j.runes || {});
      if (j.inscriptions?.length || runes.length) found.set(c.id, [j.inscriptions?.length && `${j.inscriptions.length} inscription${j.inscriptions.length > 1 ? 's' : ''}`, runes.length && `runes (${runes.join(', ')})`].filter(Boolean).join(' and '));
      else if (j.indexed === false) return null;
    } catch { return null; }
  }
  return found;
}

/** The coins of an address or a public descriptor. Asks the node's list of unspent coins, so it needs no wallet. */
async function coinsOf(node, from, height) {
  let list;
  if (/[()]/.test(from)) {
    const info = await core(node, 'getdescriptorinfo', [from]); // it also notices a mistyped one, by its checksum
    if (info.hasprivatekeys) throw new NodeError('That descriptor has a private key inside. Give me the public one, which starts with xpub or tpub.');
    // <0;1> means the addresses to receive and those for change: both are searched.
    const bare = from.replace(/#\w+$/, ''), m = /<([\dh';]+)>/.exec(bare), each = m ? m[1].split(';').map((n) => bare.replaceAll(m[0], n)) : [bare];
    list = await Promise.all(each.map(async (d) => (await core(node, 'getdescriptorinfo', [d])).descriptor));
  } else list = [`addr(${from})`];
  const ranged = (d) => (d.includes('*') ? { desc: d, range: 1000 } : d);
  let r;
  try { r = await core(node, 'scantxoutset', ['start', list.map(ranged)], 900_000); }
  catch (e) { throw new NodeError(/already in progress/i.test(e.message) ? 'The node is still going through the coins for an earlier request. Try again in a few minutes.' : /Nothing answers|no answer after/.test(e.message) ? 'Going through all the coins of the network took too long. Tell me the exact coins to spend, as txid:vout, and I can skip that.' : e.message); }
  const coins = r.unspents.filter((u) => !u.coinbase || height - u.height >= 99).map((u) => ({ id: `${u.txid}:${u.vout}`, sats: sat(u.amount) }));
  return { coins, young: r.unspents.length - coins.length, descriptors: list.filter((d) => !d.startsWith('addr(')).map(ranged) };
}

/**
 * request: { node, from?, coins?, pay: [{ address, sats? }], change_address?, fee_rate?, message?, not_before_block?, wait_blocks? }
 * Returns a draft: what it spends, pays and costs, what to look out for, and the PSBT in base64.
 */
export async function buildTransaction({ node: id, from, coins: named, pay, change_address, fee_rate, message, not_before_block, wait_blocks }) {
  const node = nodeById(id), { nodes } = await snapshot(0), state = nodes.find((n) => n.id === id);
  if (node.kind !== 'bitcoin') throw new NodeError('Transactions are built with a Bitcoin node, such as btc-signet.');
  if (state.state === 'off') throw new NodeError(`${id} is off. Start it first.`);
  const chain = await core(node, 'getblockchaininfo');
  if (chain.initialblockdownload && node.network !== 'regtest') throw new NodeError(`${id} is still syncing, so it does not know every coin yet. Try again when it is up to date.`);
  if (!from === !named?.length) throw new NodeError('Say where the money comes from: one address or public descriptor, or the coins themselves, but not both.');
  const all = pay.length === 1 && pay[0].sats === undefined;
  if (!all && pay.some((p) => !(p.sats >= DUST))) throw new NodeError(`Every payment needs an amount of at least ${DUST} sats. Leave the amount out only to send everything to one address.`);
  const notes = [], check = async (address) => { const v = await core(node, 'validateaddress', [address]); if (!v.isvalid) throw new NodeError(`${address} is not a valid address on ${node.network}.`); return { ...v, size: 9 + v.scriptPubKey.length / 2 }; };
  const outs = await Promise.all(pay.map(async (p) => ({ ...p, ...(await check(p.address)) })));

  // The coins, each asked for again: one that was just spent, or is about to be, is not there.
  let found = { coins: (named || []).map((c) => ({ id: c.toLowerCase() })), descriptors: [] };
  if (from) {
    found = await coinsOf(node, from.replace(/\s+/g, ''), chain.blocks);
    if (!found.coins.length) throw new NodeError(`I found no coins to spend there on ${node.network}.${found.young ? ` ${found.young} came from mining and need 100 confirmations first.` : ''}${found.descriptors.length ? ' I looked at its first 1,000 addresses.' : ''}`);
  }
  found.coins.sort((a, b) => b.sats - a.sats);
  const holds = await treasures(node.network, found.coins, nodes);
  if (from && holds?.size) { found.coins = found.coins.filter((c) => !holds.has(c.id)); notes.push(`I left out ${holds.size} coin${holds.size > 1 ? 's' : ''} that hold${holds.size > 1 ? '' : 's'} inscriptions or runes.`); }
  const use = [], rate = await feeRate(node, fee_rate, notes), size = () => 11 + use.reduce((s, c) => s + c.size, 0) + outs.reduce((s, o) => s + o.size, 0) + (message ? 11 + Buffer.byteLength(message) : 0);
  const change = change_address ? { address: change_address, ...(await check(change_address)) } : null;
  const goal = all ? Infinity : pay.reduce((s, p) => s + p.sats, 0);
  let sum = 0;
  for (const c of found.coins) {
    const [txid, vout] = c.id.split(':'), out = await core(node, 'gettxout', [txid, vout]);
    if (!out) { if (named) throw new NodeError(`${c.id} is not there: it was spent, or never existed on ${node.network}.`); continue; }
    if (named && out.coinbase && out.confirmations < 100) throw new NodeError(`${c.id} came from mining and needs 100 confirmations first.`);
    use.push({ ...c, txid, vout: Number(vout), sats: sat(out.value), address: out.scriptPubKey.address, script: out.scriptPubKey.type, size: INPUT[out.scriptPubKey.type] || 105, confirmations: out.confirmations });
    sum += use.at(-1).sats;
    if (from && sum >= goal + Math.ceil(rate * (size() + 43))) break;
    if (use.length >= 200) { notes.push('It uses 200 coins, the most I put in one transaction.'); break; }
  }
  if (!use.length) throw new NodeError('No coin is left to spend there.');
  if (use.some((c) => c.confirmations === 0)) notes.push('It spends a coin that has no confirmation yet.');
  for (const c of use) if (holds?.has(c.id)) notes.unshift(`Careful: ${c.id} holds ${holds.get(c.id)}, and this would spend it.`);
  if (!holds && use.some((c) => c.sats <= 10_000)) notes.push('It spends small coins. Inscriptions and runes live in coins like these, and I have no ord node here to check. If you own any, look first.');

  const back = change || { address: use[0].address, ...(await check(use[0].address)) };
  const make = async (bytes) => {
    let fee = Math.ceil(rate * (bytes + back.size)), rest = all ? 0 : sum - goal - fee;
    if (all || rest < DUST) { const least = Math.ceil(rate * bytes); fee = all ? least : sum - goal; rest = 0; if (fee < least || (all && sum - fee < DUST)) throw new NodeError(`There is not enough: the coins hold ${num(sum)} sats, and it takes ${all ? '' : `${num(goal)} sats and `}about ${num(least)} sats of fee.`); }
    const pays = outs.map((o) => ({ address: o.address, sats: all ? sum - fee : o.sats }));
    const outputs = [...pays, ...(rest ? [{ address: back.address, sats: rest }] : [])];
    const params = [use.map((c) => ({ txid: c.txid, vout: c.vout, ...(wait_blocks ? { sequence: wait_blocks } : {}) })), [...outputs.map((o) => ({ [o.address]: btc(o.sats) })), ...(message ? [{ data: Buffer.from(message).toString('hex') }] : [])], not_before_block || 0, true, 2];
    // Version 0 is the one every signer reads. Older releases of Bitcoin Core make only that one.
    const empty = await core(node, 'createpsbt', [...params, 0]).catch(() => core(node, 'createpsbt', params.slice(0, 4)));
    const psbt = await core(node, 'utxoupdatepsbt', [empty, ...(found.descriptors.length ? [found.descriptors] : [])]);
    return { fee, rest, pays, outputs, psbt };
  };
  let bytes = size(), t = await make(bytes);
  const real = (await core(node, 'analyzepsbt', [t.psbt]).catch(() => ({}))).estimated_vsize; // Core knows the scripts of a descriptor
  if (real && Math.abs(real - bytes - (t.rest ? back.size : 0)) > 2) { bytes = real - (t.rest ? back.size : 0); t = await make(bytes); }

  // What Core wrote must be what was asked, to the last sat.
  const d = await core(node, 'decodepsbt', [t.psbt]), seen = d.tx.vout.filter((o) => o.scriptPubKey.type !== 'nulldata').map((o) => `${o.scriptPubKey.address} ${sat(o.value)}`);
  const same = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
  if (!same(seen, t.outputs.map((o) => `${o.address} ${o.sats}`)) || !same(d.tx.vin.map((i) => `${i.txid}:${i.vout}`), use.map((c) => c.id)) || d.inputs.some((i) => i.partial_signatures || i.final_scriptwitness || i.final_scriptSig)) throw new NodeError('What the node built is not what you asked for, so I threw it away.');
  const vsize = Math.round(bytes + (t.rest ? back.size : 0)), paid = t.pays.reduce((s, p) => s + p.sats, 0);
  if (t.fee > paid * 0.1) notes.unshift(`The fee is ${Math.round((t.fee / paid) * 100)}% of what you send.`);
  if (t.rest && !change) notes.push('The change goes back to the address of the first coin. Give me another address of yours if you prefer.');
  if (!t.rest && !all && t.fee > Math.ceil(rate * vsize)) notes.push('What was left is too small to send back, so it goes to the fee.');
  if (d.inputs.some((i) => !i.witness_utxo && !i.non_witness_utxo)) notes.push('Your wallet has to know these coins to sign, because the node could not add their details.');
  if (wait_blocks) notes.push(`It is valid only ${wait_blocks} blocks after its coins confirmed.`);
  if (not_before_block > chain.blocks) notes.push(`No miner can take it before block ${num(not_before_block)}. The chain is at ${num(chain.blocks)}.`);
  return keep({ id: randomUUID(), node: id, network: node.network, at: Date.now(), spends: use.map(({ id: coin, sats, address }) => ({ coin, sats, address })), pays: t.pays, change: t.rest ? { address: back.address, sats: t.rest } : null, message: message || null, fee: t.fee, rate: Math.round((t.fee / vsize) * 10) / 10, vsize, notes, psbt: t.psbt });
}
async function feeRate(node, asked, notes) {
  if (asked) { if (asked > MAX_RATE) throw new NodeError(`${asked} sats per vbyte is far more than any transaction needs. I build up to ${MAX_RATE}.`); return asked; }
  const guess = sat((await core(node, 'estimatesmartfee', ['6'])).feerate || 0) / 1000;
  if (guess) return Math.max(guess, 0.1);
  if (node.network === 'mainnet') throw new NodeError('The node cannot estimate the fee yet. Say which fee rate to use, in sats per vbyte.');
  notes.push('The node has no fee estimate here, so I used 1 sat per vbyte.');
  return 1;
}

// ---------------------------------------------------------------- the ones to show

const drafts = [], watchers = new Set();
export const onDraft = (f) => watchers.add(f);
export const listDrafts = () => drafts;
function keep(draft) { drafts.push(draft); if (drafts.length > 10) drafts.shift(); for (const f of watchers) f(draft); return draft; }

/** What the user reads in the chat, written here from the checked transaction, because a small model can get a zero wrong. */
export function draftSay(t) {
  const amount = (s) => `${btc(s).replace(/\.?0+$/, '')} BTC (${num(s)} sats)`;
  const lines = (w) => [w.head, '', ...t.pays.map((p) => `- **${w.pays}:** ${amount(p.sats)} ${w.to} \`${p.address}\``), t.change ? `- **${w.change}:** ${amount(t.change.sats)} ${w.to} \`${t.change.address}\`` : `- ${w.none}`, `- **${w.fee}:** ${num(t.fee)} sats`, '', w.end].join('\n');
  return {
    en: lines({ head: `Your ${t.network} transaction is ready to sign. I did not sign it or send it.`, pays: 'Pays', change: 'Change', to: 'to', none: 'No change comes back.', fee: 'Fee', end: 'The card has the notes and the button to copy it. Check the addresses and amounts there, and again in your own wallet when you sign.' }),
    es: lines({ head: `Tu transacción en ${t.network} está lista para firmar. No la firmé ni la envié.`, pays: 'Paga', change: 'Cambio', to: 'a', none: 'No vuelve cambio.', fee: 'Comisión', end: 'La tarjeta tiene las notas y el botón para copiarla. Revisá ahí las direcciones y los montos, y otra vez en tu propia billetera cuando firmes.' }),
  };
}

/** What the model gets: enough to explain it. The PSBT itself goes to the page, so no model can change it on the way. */
export function draftText(t) {
  const amount = (s) => `${num(s)} sats (${btc(s)} BTC)`;
  return [`Built on ${t.node}, not signed and not sent. The dashboard shows it to the user as a card, with buttons to copy it or save it as a file.`,
    `Spends ${t.spends.length} coin${t.spends.length > 1 ? 's' : ''}, ${amount(t.spends.reduce((s, c) => s + c.sats, 0))} in all.`, ...t.pays.map((p) => `Pays ${amount(p.sats)} to ${p.address}.`),
    t.message ? `Writes a public message on the chain, forever: "${t.message}".` : '', t.change ? `Change: ${amount(t.change.sats)} to ${t.change.address}.` : 'No change.', `Fee: ${num(t.fee)} sats, ${t.rate} per vbyte.`, ...t.notes,
    'Tell the user to check the addresses and amounts on the card, and again in their own wallet when they sign. You cannot sign it or send it. Do not write the PSBT yourself.'].filter(Boolean).join('\n');
}
