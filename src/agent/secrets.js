// Keeps secret keys away from every model. A message with one is stopped before it is sent, and
// one inside a tool's answer is blanked out. The model never has to be trusted with this.
import { createHash } from 'node:crypto';
import { wordlist } from '@scure/bip39/wordlists/english.js';

const WORDS = new Set(wordlist); // Bitcoin wallets and LND use the same 2048 words
const SEED_WORDS = 12;
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const sha = (b) => createHash('sha256').update(b).digest();

/** Base58 with a valid checksum: tells a real private key from any other long text. */
function base58Payload(text) {
  let n = 0n;
  for (const c of text) n = n * 58n + BigInt(B58.indexOf(c));
  const bytes = Uint8Array.from(n.toString(16).padStart(76, '0').slice(-76).match(/../g), (h) => parseInt(h, 16)); // 33 or 34 bytes and 4 of checksum
  for (const size of [37, 38]) { const b = bytes.subarray(38 - size), body = b.subarray(0, -4), check = sha(sha(body)); if (b.subarray(-4).every((x, i) => x === check[i])) return body; }
  return null;
}
const PATTERNS = [
  ['an extended private key', /\b[a-zA-Z]prv[1-9A-HJ-NP-Za-km-z]{100,112}\b/g],
  ['a private key', /\b[5KLc9][1-9A-HJ-NP-Za-km-z]{50,51}\b/g, (m) => { const b = base58Payload(m); return !!b && (b[0] === 0x80 || b[0] === 0xef); }],
  ['a Nostr secret key', /\bnsec1[02-9ac-hj-np-z]{58}\b/gi],
  ['a Lightning node credential (macaroon)', /\b0201036c6e64[0-9a-f]{40,}\b/gi],
];

/** Runs of seed words, also when numbered or split over lines. */
function seeds(text) {
  const out = [], tokens = [...text.matchAll(/\p{L}+/gu)];
  let run = [];
  const end = () => { if (run.length >= SEED_WORDS) out.push([run[0].index, run.at(-1).index + run.at(-1)[0].length]); run = []; };
  for (const t of tokens) { if (WORDS.has(t[0].toLowerCase())) run.push(t); else end(); }
  end();
  return out;
}

/** What secret a text holds, in words, or null. */
export function findSecret(text) {
  const s = String(text ?? '');
  for (const [name, re, real] of PATTERNS) for (const m of s.matchAll(re)) if (!real || real(m[0])) return name;
  return seeds(s).length ? 'the secret words of a wallet' : null;
}
export function redact(text) {
  let s = String(text ?? '');
  for (const [name, re, real] of PATTERNS) s = s.replace(re, (m) => (!real || real(m) ? `[hidden: ${name}]` : m));
  for (const [a, b] of seeds(s).reverse()) s = `${s.slice(0, a)}[hidden: the secret words of a wallet]${s.slice(b)}`;
  return s;
}
export const secretWarning = (what) => `Stop: that looks like ${what}. I did not send it to the model or save it. Never share it with anyone, and never type it in a chat, not even this one. If it guards real money and it was ever online, move that money to a new wallet.`;
