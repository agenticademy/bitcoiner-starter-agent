// Another computer of the user's, over the SSH key they already use. It runs a few fixed commands
// that only read, and carries a node's port to 127.0.0.1 here. The host comes only from what the user
// typed, goes to ssh as one argument, and paths travel on stdin, so nothing is ever part of a command.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { run } from './run.js';

/** When the way out is a command for the user's own terminal, `command` is that command, for the page to offer. */
export class OtherError extends Error { constructor(message) { super(message); this.command = /"(ssh(?:-copy-id)? [^"]+)"/.exec(message)?.[1]; } }
const SSH = process.env.BITCOINER_SSH || 'ssh'; // for tests
const NAME = /^(?:[a-z0-9_][a-z0-9._-]{0,63}@)?[a-z0-9](?:[a-z0-9._-]{0,251}[a-z0-9])?$/i;
export function hostName(text) {
  const t = String(text || '').trim().replace(/^ssh\s+/, '');
  if (!NAME.test(t)) throw new OtherError('Write it as you would after ssh, like ana@mac-mini.local.');
  return t;
}
// BatchMode: ssh never asks for a password or accepts an unknown computer here. It fails, and we say why.
const OPTIONS = ['-T', '-a', '-x', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ControlPath=none', '-o', 'PermitLocalCommand=no'];

function why(host, err, code) {
  const name = host.split('@').pop();
  if (code === 127) return 'This computer has no ssh program.';
  if (/HOST IDENTIFICATION HAS CHANGED/i.test(err)) return `${name} does not show the key it had before. If you did not reinstall it, do not connect. If you did, run "ssh ${host}" in a terminal and follow what it says.`;
  if (/Host key verification failed|authenticity of host/i.test(err)) return `This computer has never connected to ${name}. Run "ssh ${host}" once in a terminal, answer its question, and try again.`;
  if (/Permission denied|Too many authentication/i.test(err)) return `${name} did not accept your SSH key. It has to let you in without a password: run "ssh-copy-id ${host}" once in a terminal, or load your key with ssh-add.`;
  if (/resolve hostname|not known/i.test(err)) return `I cannot find ${name}. Check the name, or use its address.`;
  if (/timed out|refused|No route|unreachable|no answer after/i.test(err)) return `${name} does not answer over SSH. Is it on? On a Mac, turn on System Settings, General, Sharing, Remote Login.`;
  if (!err.trim() || /closed by remote host|Broken pipe|connection reset/i.test(err)) return `The connection to ${name} dropped. I keep trying.`;
  return `SSH to ${name} failed: ${err.split('\n').filter(Boolean).pop()?.slice(0, 160)}`;
}
/** Runs a fixed command there, or here when host is null, and returns what it printed. */
export async function runOn(host, command, input = '\n', timeout = 25000) {
  const r = host ? await run(SSH, [...OPTIONS, '--', host, command], { input, timeout, max: 8_000_000 }) : await run('sh', ['-c', command], { input, timeout, max: 8_000_000 });
  // ssh itself fails with 255. Anything else is the command's own ending, and what it printed counts.
  if (host && [255, 127, 124].includes(r.code) && !r.out) throw new OtherError(why(host, r.err, r.code));
  return r.out;
}

// ---------------------------------------------------------------- tunnels

const tunnels = new Map(); // "host to" → { port, child, pending, error, failedAt }
const freePort = () => new Promise((resolve, reject) => { const s = createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

// Three at a time for each computer: an SSH server turns some away when many knock at once.
const doors = new Map();
async function through(host, work) {
  const d = doors.get(host) || { open: 0, line: [] }; doors.set(host, d);
  while (d.open >= 3) await new Promise((r) => { d.line.push(r); });
  d.open += 1;
  try { return await work(); } finally { d.open -= 1; d.line.shift()?.(); }
}
async function open(host, to) {
  const port = await freePort(), key = `${host} ${to}`, t = { port };
  // The far end says "ready" only after ssh holds the port here, so no other program can stand in.
  // It lives as long as our end of its input: if the dashboard dies, so does the tunnel.
  const child = spawn(SSH, [...OPTIONS, '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${port}:${to}`, '--', host, 'echo ready; exec cat'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let err = '';
  child.stdin.on('error', () => {});
  child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new OtherError(why(host, 'timed out'))); }, 12000);
    child.stdout.on('data', (d) => { if (/ready/.test(d)) { clearTimeout(timer); resolve(); } });
    child.on('error', (e) => { clearTimeout(timer); reject(new OtherError(why(host, e.message, e.code === 'ENOENT' ? 127 : 1))); });
    child.on('exit', (code) => { clearTimeout(timer); if (tunnels.get(key)?.child === child) tunnels.set(key, { error: new OtherError(why(host, err, code)), failedAt: 0 }); reject(new OtherError(why(host, err, code))); });
  });
  return { ...t, child };
}
/** The port on 127.0.0.1 that leads to `to` (host:port, as seen from there). */
export async function tunnel(host, to) {
  const key = `${host} ${to}`, t = tunnels.get(key);
  if (t?.child) return t.port;
  if (t?.pending && !t.error) return (await t.pending).port;
  const fail = (error) => { tunnels.set(key, { error, failedAt: Date.now() }); throw error; };
  const start = () => { const pending = through(host, () => open(host, to)).then((n) => { tunnels.set(key, n); return n; }, fail); return pending; };
  if (!t) { const pending = start(); tunnels.set(key, { pending }); return (await pending).port; }
  // It was up or tried before: try again behind the scenes, so that a computer that is off does not hold up the page.
  if (!t.pending && Date.now() - t.failedAt > 15000) { const pending = start(); pending.catch(() => {}); tunnels.set(key, { ...t, pending }); }
  throw t.error;
}
export function closeTunnels(host = null, to = null) {
  for (const [key, t] of tunnels) if (!host || key === `${host} ${to}`) { tunnels.delete(key); t.child?.kill(); t.pending?.then((n) => n.child.kill(), () => {}); }
}
for (const s of ['exit', 'SIGINT', 'SIGTERM']) process.on(s, () => { closeTunnels(); if (s !== 'exit') process.exit(0); });

// ---------------------------------------------------------------- reading files, there or in a container there

// Docker Desktop and Homebrew are not on the PATH of a command run over SSH.
export const PATHS = 'PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:$HOME/.docker/bin:$HOME/.orbstack/bin:/Applications/Docker.app/Contents/Resources/bin:/snap/bin"';
const READ = `sh -c '${PATHS}; while IFS= read -r c && IFS= read -r p; do printf f; if [ -n "$c" ]; then docker exec "$c" cat "$p" 2>/dev/null </dev/null; elif [ -f "$p" ]; then head -c 200000 "$p" 2>/dev/null; fi | od -An -v -tx1 | tr -d " \\n"; echo; done'`;
/** Reads files: [{ path, container? }] → [Buffer or null]. */
export async function readFiles(host, files) {
  if (!files.length) return [];
  if (files.some((f) => /[\r\n\0]/.test(f.path) || (f.container && !/^[a-z0-9][\w.-]{0,200}$/i.test(f.container)))) throw new OtherError('That path is not valid.');
  const out = await runOn(host, READ, files.map((f) => `${f.container || ''}\n${f.path}\n`).join(''));
  const lines = out.split('\n');
  return files.map((_, i) => { const t = /^f([0-9a-f]+)$/.exec((lines[i] || '').trim()); return t && Buffer.from(t[1], 'hex'); });
}
