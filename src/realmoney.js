// Mainnet is real money. Two things live here, and both are checked in code, on the server:
//
// - A mainnet node starts, and money moves through one, only after the person has read the risks and
//   ticked that they accept them. What asks for it carries `risks`, and the answer `accepted: true`.
// - "No real money mode", the switch at the top of the page, hides every mainnet node. While it is on
//   nothing starts, reads or changes one, and the agent does not hear of them.
//
// A new node needs nothing here: its network in src/catalog.js decides, and its `risk` adds a line.
import { NETWORKS, nodeById } from './catalog.js';
import { getNoRealMoney } from './config.js';

export class RealMoneyError extends Error {}
export const isReal = (node) => !!NETWORKS[(typeof node === 'string' ? nodeById(node) : node)?.network]?.real;

const OWN = 'This is free software with no warranty. You alone answer for your money, and nobody can give it back: not Agenticademy, not this dashboard, not its agent.';
const START = {
  bitcoin: 'It joins the real Bitcoin network. Any coins you use with it are real.',
  lightning: 'Its wallet is a hot wallet: the keys are on this computer, so whoever gets into the computer can take the money. Without its 24 words and a channel backup, a broken disk loses it for good. While it is off for days, money in channels is at risk.',
  gateway: 'It spends from your real Lightning channels. Its ecash is kept by the data of this node: delete that data, or lose this disk, and the ecash is gone unless you wrote down the gateway\'s own seed words.',
  ord: 'It shows inscriptions and runes that strangers wrote on the real chain, and the coins behind them are worth real money.',
};
const PAY = {
  bitcoin: 'What this transaction pays is real bitcoin. Once you sign it and send it, it cannot be undone. Check every address and amount on the screen of your own wallet.',
  gateway: 'Once it joins, this community can ask your gateway to pay real Lightning invoices from your channels, at any time and without asking you.',
  lightning: 'This moves real bitcoin, and a payment cannot be undone. Money in this wallet or its channels can be lost if this computer is broken into, breaks, or stays off for days.',
};
const SCAM = 'Use only an amount you can afford to lose. If somebody told you to do this, by message, phone or online, stop: it is probably a scam.';

/** What to accept before these nodes start, or null when none of them is on mainnet. */
export const startRisks = (nodes) => { const real = nodes.filter(isReal); return real.length ? [...new Set(real.flatMap((n) => [START[n.kind], n.risk]).filter(Boolean)), SCAM, OWN] : null; };
/** What to accept before money moves through this node, or null. */
export const payRisks = (node) => (isReal(node) ? [PAY[node.kind] || PAY.lightning, node.risk, SCAM, OWN].filter(Boolean) : null);
/** For the page: both lists of a node. */
export const risksOf = (node) => (isReal(node) ? { start: startRisks([node]), pay: payRisks(node) } : null);

/** Stops a request that moves money on mainnet and does not say that the person accepted the risks. */
export function mustAccept(node, body) {
  if (isReal(node) && body?.accepted !== true) throw new RealMoneyError('This is real money. Read the risks and accept them first.');
}

export const hidden = (id) => getNoRealMoney() && isReal(id);
const OFF = 'No real money mode is on, so mainnet nodes are hidden and nothing here touches them.';
export const HIDDEN = `${OFF} Turn it off with the switch at the top of the page first.`;
export const HIDDEN_AGENT = `REFUSED: ${OFF} Only the user can turn it off, with the switch at the top of the page. Offer regtest, signet or testnet4 instead.`;
export function mustShow(id) { if (hidden(id)) throw new RealMoneyError(HIDDEN); }
/** A snapshot as the page and the agent may see it. hiddenRunning: how many of the hidden nodes run in this dashboard. */
export function visible(snap) {
  if (!getNoRealMoney()) return { ...snap, noRealMoney: false };
  return { ...snap, noRealMoney: true, nodes: snap.nodes.filter((n) => !isReal(n)), hiddenRunning: snap.nodes.filter((n) => isReal(n) && !n.connected && n.state !== 'off').length };
}
