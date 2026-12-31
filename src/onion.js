// A private .onion address for this dashboard, so that Tor Browser can open it. Tor Browser does not open
// localhost, not even at the end of an SSH tunnel, but it opens .onion addresses, and the connection is
// encrypted from end to end. Off until the user turns it on.
//
// - The address answers only who has its key (Tor's client authorization, x25519). Without the key nobody
//   can find out where the dashboard is, or whether it is there.
// - What arrives this way comes in by a door of its own, never by the port of this computer, so the server
//   knows it is far away whatever it claims to be. src/server.js then refuses what it refuses inside a
//   website: anything that deletes data or touches a mainnet node.
// - Tor holds the address only while it runs, so keepOnion() gives it back after a restart.
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { getOnion, getSecret, setOnion, setSecret } from './config.js';
import { containerName, docker } from './docker.js';
import { NodeError } from './nodes.js';

const TOR = containerName('tor');
const CONTROL = `c=$(od -An -tx1 -v /var/lib/tor/control_auth_cookie | tr -d ' \\n') && { printf 'AUTHENTICATE %s\\r\\n' "$c"; cat; printf 'QUIT\\r\\n'; } | nc -w 5 127.0.0.1 9051`;
/** Asks Tor something. It goes in by stdin, because other users of a computer can read a command line, and this one holds keys. */
async function control(line) {
  const r = await docker(['exec', '-i', TOR, 'sh', '-c', CONTROL], { input: `${line}\r\n`, timeout: 15000 });
  const answers = r.out.split(/\r?\n/).slice(1); // the first line answers AUTHENTICATE
  if (!r.out.startsWith('250 OK')) throw new NodeError('Tor does not answer. Is its card on?');
  const bad = answers.find((l) => /^[45]\d\d/.test(l));
  if (bad) throw new NodeError(`Tor did not take it: ${bad.slice(4, 160)}`);
  return answers;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567';
export function base32(bytes) {
  let bits = 0, held = 0, out = '';
  for (const b of bytes) { held = (held << 8) | b; bits += 8; while (bits >= 5) { bits -= 5; out += LETTERS[(held >> bits) & 31]; } held &= 255; }
  return bits ? out + LETTERS[(held << (5 - bits)) & 31] : out;
}
/** The pair of keys of the one who may open it: Tor gets the public one, Tor Browser asks for the private one. */
export function visitorKeys() {
  const { x, d } = generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' }), text = (v) => base32(Buffer.from(v, 'base64url'));
  return { lock: text(x), key: text(d) };
}

// ---------------------------------------------------------------- the door

let handler = null, door = null; // { server, listen, from, to }
export const onVisitor = (fn) => { handler = fn; };
/**
 * Where Tor's container can reach this program. Docker Desktop takes host.docker.internal to this
 * computer's own 127.0.0.1. Without Docker Desktop there is no such name, so the door is on the
 * address that this computer has in the nodes' network, and only Tor's container may use it.
 */
async function place() {
  const named = await docker(['exec', TOR, 'getent', 'ahostsv4', 'host.docker.internal'], { timeout: 15000 });
  const desktop = /^[\d.]+/.exec(named.out)?.[0];
  if (named.code === 0 && desktop) return { listen: '127.0.0.1', to: desktop, from: null };
  const r = await docker(['inspect', '-f', '{{range .NetworkSettings.Networks}}{{.Gateway}} {{.IPAddress}}\n{{end}}', TOR], { timeout: 15000 });
  const [gateway, own] = r.out.split('\n')[0].split(' ');
  if (!gateway || !own) throw new NodeError('Start Tor on its card first.');
  return { listen: gateway, to: gateway, from: own };
}
async function open() {
  const p = await place();
  if (door?.listen === p.listen) { Object.assign(door, p); return door; }
  shut();
  const server = createServer((req, res) => {
    if (door?.from && req.socket.remoteAddress !== door.from) { req.socket.destroy(); return; }
    handler(req, res);
  });
  server.listen(0, p.listen);
  try { await once(server, 'listening'); } catch { throw new NodeError('I could not open a way from Tor to this dashboard on this computer. It works with Docker Desktop, and with Docker on Linux when it does not run in rootless mode.'); }
  door = { ...p, server, port: server.address().port };
  return door;
}
function shut() { door?.server.close(); door?.server.closeAllConnections(); door = null; }

// ---------------------------------------------------------------- on and off

const keys = () => { try { return JSON.parse(getSecret('onion')); } catch { return null; } };
/** The name of the address, while it is on. */
export const onionHost = () => (getOnion().on ? getOnion().address : null);
export const onionView = () => ({ on: !!getOnion().on, address: onionHost(), key: getOnion().on ? keys()?.key : null });

async function publish() {
  const { port, to } = await open(), target = `${to}:${port}`;
  const reach = await docker(['exec', TOR, 'nc', '-z', '-w', '5', to, String(port)], { timeout: 15000 });
  if (reach.code !== 0) throw new NodeError('Tor cannot reach this dashboard. On Linux a firewall may stop it: allow what comes from Docker\'s networks to this computer.');
  let k = keys();
  const held = k && (await control('GETINFO onions/detached')).some((l) => l.includes(k.address));
  if (held && door.published === target) return;
  if (held) await control(`DEL_ONION ${k.address}`);
  k ||= visitorKeys();
  const answers = await control(`ADD_ONION ${k.secret || 'NEW:ED25519-V3'} Flags=Detach,V3Auth Port=80,${target} ClientAuthV3=${k.lock}`);
  const say = (name) => answers.map((l) => l.split(`250-${name}=`)[1]).find(Boolean);
  if (!k.secret) { k = { ...k, address: say('ServiceID'), secret: say('PrivateKey') }; setSecret('onion', JSON.stringify(k)); }
  door.published = target;
  setOnion({ on: true, address: `${k.address}.onion` });
}

let last = Promise.resolve();
const oneByOne = (fn) => { const r = last.then(fn); last = r.catch(() => {}); return r; };
export const turnOnion = (on) => oneByOne(async () => {
  if (on) { try { await publish(); } catch (e) { if (!getOnion().on) shut(); throw e; } return; }
  setOnion({ on: false }); shut();
  try { await control(`DEL_ONION ${keys()?.address}`); } catch { /* Tor is off, and it forgets by itself */ }
});
/** A new address and a new key. Whoever had the old ones is out. */
export async function newOnion() { await turnOnion(false); setSecret('onion', null); await turnOnion(true); }
/** Gives Tor the address again when it has forgotten it. */
export const keepOnion = () => (getOnion().on ? oneByOne(async () => { if (getOnion().on) try { await publish(); } catch { /* Tor is off or starting: the next time */ } }) : null);
