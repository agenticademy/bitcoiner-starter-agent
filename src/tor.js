// One web request through the Tor that runs on this computer, for the leaderboard and the look for new
// versions. Tor offers a SOCKS5 door: port 9050 for the Tor card or a service, 9150 for Tor Browser. The site's name goes to Tor as it is, so this
// computer does not look it up either. When Tor is not there it fails: it never goes out another way.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { nodeById } from './catalog.js';
import { getNode } from './config.js';

/** The card's own port first: it moves when another program has 9050. */
export const doors = () => (process.env.BITCOINER_TOR ? [process.env.BITCOINER_TOR] : [...new Set([getNode('tor').port || nodeById('tor').port, 9050, 9150])].map((p) => `127.0.0.1:${p}`));
const MOST = 2_000_000; // bytes of an answer
export class TorError extends Error {}
export const NO_TOR = 'Tor is not running on this computer, so I sent nothing. Start Tor on its card, or open Tor Browser, and try again.';
const NO_WAY = 'Tor is running but did not get through. Try again in a minute.';

/** Opens the door and says hello. Gives the socket and a way to read an exact number of bytes. */
function hello(door, signal) {
  return new Promise((ok, no) => {
    const at = door.lastIndexOf(':'), socket = net.connect({ host: door.slice(0, at), port: Number(door.slice(at + 1)), signal });
    let got = Buffer.alloc(0), want = null;
    const look = () => { if (want && got.length >= want.n) { const { n, ok: give } = want, part = got.subarray(0, n); got = got.subarray(n); want = null; give(part); } };
    const hear = (b) => { got = Buffer.concat([got, b]); look(); };
    const fail = (e) => { socket.destroy(); want?.no(e); no(e); };
    const lost = () => fail(new Error('closed'));
    const take = (n) => new Promise((ok2, no2) => { want = { n, ok: ok2, no: no2 }; look(); });
    socket.on('data', hear).on('error', fail).on('close', lost);
    const release = () => { socket.off('data', hear); socket.off('close', lost); return socket; }; // the other side is silent until it is asked
    socket.once('connect', async () => {
      socket.write(Buffer.from([5, 1, 0]));
      try { const r = await take(2); if (r[0] !== 5 || r[1] !== 0) throw new Error('not a SOCKS5 door'); ok({ socket, take, release }); } catch (e) { fail(e); }
    });
  });
}
async function door(signal) {
  for (const d of doors()) { try { return await hello(d, signal); } catch { /* the next one */ } }
  throw new TorError(NO_TOR);
}
/** Is there a Tor to use? */
export async function torReady() { (await door(AbortSignal.timeout(3000))).socket.destroy(); }

async function route(host, port, signal) {
  const { socket, take, release } = await door(signal), name = Buffer.from(host);
  try {
    socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, Buffer.from([port >> 8, port & 255])]));
    const [, code, , kind] = await take(4);
    await take((kind === 1 ? 4 : kind === 4 ? 16 : (await take(1))[0]) + 2);
    if (code) throw new Error(`Tor answered ${code}`);
    return release();
  } catch { socket.destroy(); throw new TorError(NO_WAY); }
}
/** Like fetch, for one small answer. A page that moved is followed, also through Tor, and never from https to http. */
export async function overTor(address, init = {}) {
  let r = await once(address, init);
  for (let i = 0; i < 3 && !init.body && r.moved; i++) {
    const to = new URL(r.moved, address);
    if (new URL(address).protocol === 'https:' && to.protocol !== 'https:') break;
    address = to.href; r = await once(address, init);
  }
  return r;
}
async function once(address, { method = 'GET', headers = {}, body, signal } = {}) {
  const url = new URL(address), safe = url.protocol === 'https:';
  const socket = await route(url.hostname, Number(url.port) || (safe ? 443 : 80), signal);
  try {
    return await new Promise((ok, no) => {
      // Host is set here, because without an agent Node adds port 80 to it, also for https.
      const createConnection = () => (safe ? tls.connect({ socket, servername: url.hostname }) : socket);
      const req = (safe ? https : http).request(url, { method, signal, createConnection, headers: { Host: url.host, ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, async (res) => {
        try {
          const parts = []; let size = 0;
          for await (const p of res) { size += p.length; if (size > MOST) throw new Error('too long'); parts.push(p); }
          ok({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, moved: res.statusCode >= 300 && res.statusCode < 400 ? res.headers.location : null, json: async () => JSON.parse(Buffer.concat(parts).toString()) });
        } catch (e) { no(e); }
      });
      req.on('error', no); req.end(body);
    });
  } catch { throw new TorError(NO_WAY); } finally { socket.destroy(); }
}
