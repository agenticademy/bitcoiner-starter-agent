// Writes src/rpc/*.json: every method each kind of node offers, read from the software itself, with
// what the agent may do with it. Run it again after a version bump, with these nodes up:
//   docker compose -f docker/compose.yml up -d btc-regtest lnd-regtest nostr-relay
//   npm run rpc-catalog
import { writeFileSync } from 'node:fs';
import { exec } from '../src/docker.js';
import { riskOf } from '../src/rpc/risk.js';

const out = (name, version, methods) => {
  writeFileSync(new URL(`../src/rpc/${name}.json`, import.meta.url), `${JSON.stringify({ version, methods }, null, 1)}\n`);
  console.log(name, version, methods.length, 'methods');
};
const sentence = (text) => text.replace(/\s+/g, ' ').trim().split(/(?<=\.)\s/)[0].slice(0, 220);

// ---- Bitcoin Core: `help`, then `help <method>`
const cli = (...args) => exec('btc-regtest', ['bitcoin-cli', '-chain=regtest', ...args], { user: 'bitcoin' });
const bitcoin = [];
let group = '';
for (const line of (await cli('help')).out.split('\n')) {
  const head = /^== (.+) ==$/.exec(line);
  if (head) { group = head[1]; continue; }
  const name = line.trim().split(' ')[0];
  if (!name) continue;
  const help = (await cli('help', name)).out.split('\n');
  const usage = help[0].trim();
  const about = sentence(help.slice(1).join('\n').split(/\n\s*(Arguments|Result|Examples)/)[0]);
  bitcoin.push({ name, group, usage, about, risk: riskOf('bitcoin', name) });
}
out('bitcoin', JSON.parse((await cli('getnetworkinfo')).out).subversion.replace(/\//g, '').replace('Satoshi:', 'Bitcoin Core '), bitcoin);

// ---- LND: `lncli --help` lists commands by category
const ln = (...args) => exec('lnd-regtest', ['lncli', '--network=regtest', ...args]);
const lightning = [];
group = 'General';
let inCommands = false;
for (const line of (await ln('--help')).out.split('\n')) {
  if (/^COMMANDS:/.test(line)) { inCommands = true; continue; }
  if (/^GLOBAL OPTIONS:/.test(line)) break;
  if (!inCommands) continue;
  const head = /^ {3}([A-Z][\w &/-]+):$/.exec(line);
  if (head) { group = head[1]; continue; }
  const m = /^ {3,5}([a-z][\w-]*)(?:, \w+)? {2,}(.+)$/.exec(line);
  if (!m || m[1] === 'help') continue;
  const usage = /USAGE:\s*\n\s*(.+)/.exec((await ln(m[1], '--help')).out)?.[1]?.replace(/^lncli /, '').trim() || m[1];
  lightning.push({ name: m[1], group, usage, about: sentence(m[2]), risk: riskOf('lightning', m[1]) });
}
out('lightning', `LND ${(await ln('--version')).out.split(' ')[2]}`, lightning);
