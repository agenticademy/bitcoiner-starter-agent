// Finds a dashboard that already runs on this computer, and the settings of an older copy, so that
// moving to the npm package keeps them. Nothing here copies or stops anything without being told to.
import { chmodSync, constants, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { run } from './run.js';

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const hasSettings = (dir) => existsSync(path.join(dir, 'config.json'));
/** When its settings last changed. */
export const lastUsed = (dir) => { try { return statSync(path.join(dir, 'config.json')).mtimeMs; } catch { return 0; } };

export async function ask(port, route, body, timeout = 8000) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}${route}`, { signal: AbortSignal.timeout(timeout), ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': 'page' }, body: JSON.stringify(body) }) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** The settings folder of a running program, from its environment or, without that, its folder. */
export function dataFolder(environment, cwd) {
  const said = / BITCOINER_DATA=(.*?)(?= [A-Za-z_][A-Za-z0-9_]*=|$)/.exec(` ${environment}`)?.[1];
  return said || cwd ? path.resolve(cwd || '/', said || 'data') : null;
}
async function listener(port) {
  if (process.platform === 'win32') {
    const { out } = await run('netstat', ['-ano', '-p', 'TCP']);
    // The words in this table are translated, so go by its addresses.
    const m = out.split('\n').map((l) => l.trim().split(/\s+/)).find((c) => c[1]?.endsWith(`:${port}`) && /:0$/.test(c[2] || ''));
    return m ? { pid: Number(m.at(-1)) } : null;
  }
  if (process.platform === 'linux') {
    const m = /\(\("([^"]+)",pid=(\d+)/.exec((await run('ss', ['-Hltnp', `sport = :${port}`])).out);
    if (m) return { pid: Number(m[2]), name: m[1] }; // without ss, lsof may be there
  }
  const { out } = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc']), pid = Number(/^p(\d+)/m.exec(out)?.[1]);
  return pid ? { pid, name: /^c(.+)/m.exec(out)?.[1] } : null;
}
async function folderOf(pid) {
  if (process.platform === 'linux') { try { return dataFolder(readFileSync(`/proc/${pid}/environ`, 'utf8').replaceAll('\0', ' ').trim(), readlinkSync(`/proc/${pid}/cwd`)); } catch { return null; } }
  if (process.platform !== 'darwin') return null; // Windows does not tell: olderCopies() may still find it
  const environment = (await run('ps', ['eww', '-o', 'command=', '-p', String(pid)])).out;
  return dataFolder(environment, /^n(.+)/m.exec((await run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])).out)?.[1]);
}

/**
 * Who has the port: null, or { dashboard, pid, name, version, service, app, folder, site }.
 * service: it runs in the background from the package. app: the Mac app runs it.
 */
export async function holder(port) {
  const hello = await ask(port, '/api/hello');
  const sites = hello || await ask(port, '/api/catalog').then((c) => c?.goals && c.nodes) ? await ask(port, '/api/site') : null;
  const extra = { app: !!sites?.app, site: sites?.sites?.length > 1 ? sites.sites.at(-1) : null };
  if (hello?.name) return { ...hello, dashboard: true, folder: hello.data, ...extra };
  const on = await listener(port);
  if (!sites) return on || await answers(port) ? { dashboard: false, name: 'another program', ...on } : null;
  const folder = on && await folderOf(on.pid);
  return { dashboard: true, ...on, folder: folder && hasSettings(folder) ? folder : null, ...extra };
}

/** The Mac app's own settings. */
export const appFolder = (home = os.homedir()) => path.join(home, 'Library', 'Application Support', 'Agenticademy Link', 'data');
// Nobody keeps a program in these, and a Mac asks the user before a program looks into some of them.
const NOT_IN = /^(\.|Library$|Applications$|Pictures$|Photos|Movies$|Music$|Public$|node_modules$)/;
const MAC_ASKS = /^(Desktop|Documents|Downloads)$/;
/** Settings of copies that are not running: in the home folder or up to two folders into it. The one used last comes first. */
export function olderCopies(home = os.homedir(), platform = process.platform) {
  const found = platform === 'darwin' && hasSettings(appFolder(home)) ? [appFolder(home)] : [];
  const search = (dir, deeper) => {
    let list; try { list = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of list) {
      if (!d.isDirectory() || NOT_IN.test(d.name) || (platform === 'darwin' && MAC_ASKS.test(d.name))) continue;
      const here = path.join(dir, d.name);
      if (/^bitcoiner-starter-agent/.test(d.name)) {
        // Windows puts an unzipped folder inside another one of the same name.
        for (const data of [path.join(here, 'data'), path.join(here, d.name, 'data')]) if (hasSettings(data)) found.push(data);
      } else if (deeper) search(here, deeper - 1);
    }
  };
  search(home, 2);
  return found.sort((a, b) => lastUsed(b) - lastUsed(a));
}

const OWN = ['config.json', 'secrets.json', 'score.json', 'memory.json'];
/** Copies the choices, keys, points, memory, models and voice. The old folder stays as it is, and so do settings it replaces, under another name. */
export function copySettings(from, to) {
  JSON.parse(readFileSync(path.join(from, 'config.json'), 'utf8')); // a broken file is not worth copying
  mkdirSync(to, { recursive: true, mode: 0o700 });
  const copy = (a, b) => cpSync(a, b, { recursive: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE });
  for (const f of OWN) if (existsSync(path.join(to, f))) copy(path.join(to, f), path.join(to, `${f}.before`));
  for (const f of [...OWN, 'models', 'voice']) if (existsSync(path.join(from, f))) copy(path.join(from, f), path.join(to, f));
  for (const f of OWN) if (existsSync(path.join(to, f))) chmodSync(path.join(to, f), 0o600);
}

/** Ends a program. On Windows a program cannot be asked, so it ends with everything it started. */
export async function end(pid) {
  if (process.platform === 'win32') await run('taskkill', ['/PID', String(pid), '/T', '/F']);
  else try { process.kill(pid, 'SIGTERM'); } catch { /* it ended by itself */ }
}
const answers = (port) => new Promise((ok) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); ok(true); }).on('error', () => ok(false)); });
export async function untilFree(port, seconds = 15) {
  for (let i = 0; i < seconds * 4; i++) { if (!(await answers(port))) return true; await wait(250); }
  return false;
}
