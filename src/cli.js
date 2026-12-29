// The command of the npm package: npx bitcoiner-starter-agent@latest. It puts the program in a folder
// of its own, keeps the dashboard running in the background and opens it. The same command later
// opens it again, or updates it. The settings live next to the program and never inside it.
import { spawn } from 'node:child_process';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, utimesSync, watchFile, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { appFolder, ask, copySettings, end, hasSettings, holder, lastUsed, olderCopies, untilFree } from './older.js';
import { loginIsOn, loginOff, loginOn } from './login.js';
import { COMMAND, DEFAULT_HOME, NAME, later, short } from './package.js';
import { run } from './run.js';

const HELP = `Bitcoiner Starter Agent: your own Bitcoin, Lightning, ord and Nostr nodes, with an agent that sets them up with you.

  ${COMMAND}            install it, open it, or update it
  ${COMMAND} status     is it running, and where
  ${COMMAND} stop       stop the dashboard (your nodes keep running)
  ${COMMAND} logs       what it wrote (-f: keep showing it)
  ${COMMAND} login on   start it when you log in (login off: stop doing that)
  ${COMMAND} uninstall  remove the program (your settings and nodes stay)

  --site <address>  one more website that may show the dashboard, after you approve it
  --port <number>   another port than 2009. The page on the website only finds 2009
  --from <folder>   bring the settings of a copy in this folder
  --yes             answer yes to the questions
  --no-open         do not open the browser
`;

class Stop extends Error {} // said to the person as it is, with no trace
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const say = (text = '') => console.log(text);
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };

let options, words;
try {
  ({ values: options, positionals: words } = parseArgs({ allowPositionals: true, options: { site: { type: 'string' }, port: { type: 'string' }, from: { type: 'string' }, home: { type: 'string' }, yes: { type: 'boolean', short: 'y' }, 'no-open': { type: 'boolean' }, follow: { type: 'boolean', short: 'f' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } }));
} catch (e) { console.error(`${e.message}\n\n${HELP}`); process.exit(2); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // this copy: npx's, or the installed one
const HOME = path.resolve(options.home || process.env.BITCOINER_HOME || DEFAULT_HOME);
const PROGRAM = path.join(HOME, 'program'), DATA = path.join(HOME, 'data'), LOG = path.join(HOME, 'dashboard.log'), STATE = path.join(HOME, 'running.json');
const MINE = readJson(path.join(ROOT, 'package.json'));
const state = readJson(STATE) || {}; // { pid, port }, of the last time it ran
const PORT = Number(options.port || process.env.PORT || state.port || 2009);
const URL_ = `http://localhost:${PORT}`;

// ---------------------------------------------------------------- the program that stays

/**
 * Runs the server and starts it again if it crashes. A server that ends by itself, or because someone
 * asked it to (the stop command, or the Mac app when it takes over), stays ended.
 */
async function stay() {
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  if (await holder(PORT)) { say(`Something already uses port ${PORT}.`); return 0; } // at login, the Mac app may be first
  try { if (statSync(LOG).size > 2_000_000) renameSync(LOG, `${LOG}.old`); } catch { /* no log yet */ }
  const log = openSync(LOG, 'a', 0o600), note = (text) => writeFileSync(log, `${new Date().toISOString()} ${text}\n`);
  writeFileSync(STATE, JSON.stringify({ pid: process.pid, port: PORT }));
  const env = { ...process.env, PORT: String(PORT), BITCOINER_DATA: DATA, BITCOINER_SERVICE: '1' };
  delete env.BITCOINER_SITE; // it is in the settings, so it holds at login too
  let child = null, ending = false, crashes = [];
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { ending = true; child?.kill('SIGTERM'); });
  for (;;) {
    const { code, signal } = await new Promise((done) => {
      child = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], { env, cwd: HOME, stdio: ['ignore', log, log], windowsHide: true });
      child.on('error', (e) => { note(e.message); done({ code: 1 }); });
      child.on('exit', (c, s) => done({ code: c, signal: s }));
    });
    if (ending || code === 0 || ['SIGTERM', 'SIGINT', 'SIGHUP'].includes(signal)) { note('stopped'); return 0; }
    crashes = [...crashes.filter((t) => Date.now() - t < 600_000), Date.now()];
    note(`it ended with ${signal || `code ${code}`}`);
    if (crashes.length > 3) { note('that is too many times in ten minutes, so it stays stopped'); return 1; }
    await wait(1000 * crashes.length);
    if (ending) return 0;
  }
}

// ---------------------------------------------------------------- questions and small steps

async function yes(question, fallback = true) {
  if (options.yes) return true;
  if (!process.stdin.isTTY) throw new Stop(`${question}\nNobody can answer here. Add --yes to agree.`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => process.exit(130));
  const answer = (await rl.question(`${question} ${fallback ? '(Y/n)' : '(y/N)'} `)).trim().toLowerCase();
  rl.close();
  return answer ? /^(y|s)/.test(answer) : fallback; // yes, sí
}
function open(url) {
  if (options['no-open']) return;
  const [cmd, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url];
  if (cmd === 'xdg-open' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return;
  spawn(cmd, args, { detached: process.platform !== 'win32', stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref(); // the browser may stay longer than this command
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Is this process ours, and not another one that got its number later? */
async function ours(pid) {
  if (!pid || !alive(pid)) return false;
  const r = process.platform === 'win32' ? await run('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`]) : await run('ps', ['-o', 'command=', '-p', String(pid)]);
  return r.out.includes('cli.js') && r.out.includes('run');
}
const mineRuns = (h) => !!h?.service && path.resolve(h.data) === DATA;

/** Stops the background program. True if there was one. */
async function stop() {
  const h = await holder(PORT);
  if (mineRuns(h)) {
    await ask(PORT, '/api/quit', {});
    if (!(await untilFree(PORT))) { await end(state.pid); if (!(await untilFree(PORT))) throw new Stop('The dashboard does not stop. Restart the computer, then try again.'); }
    for (let i = 0; i < 20 && alive(state.pid); i++) await wait(100); // the program around it ends right after
    return true;
  }
  if (await ours(state.pid)) { await end(state.pid); return true; } // it was between two starts, or stuck
  return false;
}

/** Windows holds on to a folder for a moment after the program in it ended. */
async function rename(from, to) {
  for (let i = 0; ; i++) try { renameSync(from, to); return; } catch (e) { if (i > 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; await wait(250); }
}
const installed = () => readJson(path.join(PROGRAM, 'package.json'));
/** Should this copy take the place of the installed one? A newer one never goes back to an older one. */
const isNews = (there) => !there || later(MINE.version, there.version) || (MINE.version === there.version && MINE.build !== there.build);

async function launch() {
  let ended = false;
  const p = spawn(process.execPath, [path.join(PROGRAM, 'src', 'cli.js'), 'run', '--home', HOME, '--port', String(PORT)], { detached: true, stdio: 'ignore', windowsHide: true, cwd: HOME });
  p.on('exit', () => { ended = true; }).unref();
  for (let i = 0; i < 120 && !ended; i++) { if (mineRuns(await ask(PORT, '/api/hello', null, 2000))) return true; await wait(250); }
  return false;
}
const lastLines = (n) => { try { return readFileSync(LOG, 'utf8').trimEnd().split('\n').slice(-n).join('\n'); } catch { return ''; } };
/** The line of the log that says why it did not start, and where the rest is. */
const reason = () => `${lastLines(60).split('\n').findLast((l) => /^\w*Error\b|in use/.test(l)) || lastLines(3)}\n\nThe whole log: ${short(LOG)}`;

/** Only an address like https://example.org: the same check as in src/site.js, before it is saved. */
function origin(text) {
  const u = URL.canParse(text) ? new URL(text) : null;
  if (!u || !(u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))) throw new Stop(`--site needs an address like https://example.org, not "${text}".`);
  return u.origin === 'https://agenticademy.org' ? null : u.origin; // that one is always on the list
}
/** Saves the one other website. Another address than before has to be approved again. */
function saveSite(site, keep = false) {
  const file = path.join(DATA, 'config.json'), config = readJson(file) || {};
  if ((config.site?.extra || null) === site) return;
  config.site = { ...(keep ? config.site : { allowed: false }), extra: site || undefined };
  mkdirSync(DATA, { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

// ---------------------------------------------------------------- the commands

async function start() {
  const site = options.site === undefined ? undefined : origin(options.site);
  if (options.from !== undefined && ![options.from, path.join(options.from, 'data')].some(hasSettings)) throw new Stop(`There are no settings in ${options.from}.`);
  const h = await holder(PORT);
  if (h && !h.dashboard) throw new Stop(`Port ${PORT} is taken by ${h.name}. Close it and run this again, or use another port:\n\n  ${COMMAND} --port 2010`);
  if (h?.app) { say(`The Mac app, Agenticademy Link, already runs the dashboard: ${URL_}\nTo use this one instead, quit the app from its menu at the top of the screen and run this again.`); return open(URL_); }

  const before = installed(), news = isNews(before), here = mineRuns(h);
  const siteChanges = site !== undefined && (readJson(path.join(DATA, 'config.json'))?.site?.extra || null) !== site;
  if (here && !news && !siteChanges && !options.from) {
    say(`The dashboard is running: ${URL_}`);
    return open(URL_);
  }

  // Another copy has the port. Its settings can come along.
  if (h && !here && !(await yes(`An older copy of the dashboard is running${h.folder ? `, with its settings in ${short(h.folder)}` : ''}. Close it and use this one? Your nodes keep running.`))) throw new Stop('Nothing changed.');
  const mine = hasSettings(DATA);
  let from = options.from !== undefined ? path.resolve([options.from, path.join(options.from, 'data')].find(hasSettings)) : null;
  if (!from && !here) {
    // Without settings here, any older copy will do. With them, only newer ones are worth a question.
    const other = h?.folder || (mine ? [appFolder()].filter(hasSettings) : olderCopies())[0];
    if (other && path.resolve(other) !== DATA && lastUsed(other) > lastUsed(DATA)) {
      if (h?.folder && !mine) from = other; // they just said yes to it
      else if (await yes(`I found ${mine ? 'newer settings' : 'the settings of an older copy'} in ${short(other)}. Use them here? They are copied, and that folder stays as it is.`)) from = other;
      else { // do not ask again
        mkdirSync(DATA, { recursive: true, mode: 0o700 });
        if (mine) utimesSync(path.join(DATA, 'config.json'), new Date(), new Date()); else writeFileSync(path.join(DATA, 'config.json'), '{}\n', { mode: 0o600 });
      }
    }
  }

  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const fresh = `${PROGRAM}.new`, old = `${PROGRAM}.old`, swap = news && path.resolve(ROOT) !== PROGRAM;
  if (swap) { rmSync(fresh, { recursive: true, force: true }); cpSync(ROOT, fresh, { recursive: true }); }
  if (here) await stop();
  else if (h) {
    if (h.data) await ask(PORT, '/api/quit', {}); else if (h.pid) await end(h.pid);
    if (!(await untilFree(PORT, h.data || h.pid ? 15 : 0.25))) throw new Stop('The older dashboard did not stop. Close its terminal window and run this again.');
  } else await stop(); // one that does not answer
  if (from) copySettings(from, DATA);
  if (h?.site && !here && from) saveSite(h.site, true);
  if (site !== undefined) saveSite(site);
  if (swap) {
    rmSync(old, { recursive: true, force: true });
    if (before) await rename(PROGRAM, old); else rmSync(PROGRAM, { recursive: true, force: true });
    await rename(fresh, PROGRAM);
  }

  if (!(await launch())) {
    const why = reason();
    await stop();
    if (swap && before) {
      rmSync(PROGRAM, { recursive: true, force: true }); await rename(old, PROGRAM);
      throw new Stop(`Version ${MINE.version} did not start, so I put version ${before.version} back${await launch() ? ' and it is running' : ''}. It said:\n\n  ${why}`);
    }
    throw new Stop(`The dashboard did not start. It said:\n\n  ${why}`);
  }
  if (swap) rmSync(old, { recursive: true, force: true, maxRetries: 5 });
  const login = await loginIsOn();
  if (login) await loginOn(path.join(PROGRAM, 'src', 'cli.js'), HOME, PORT); // Node.js may have moved

  const { version } = installed(), config = readJson(path.join(DATA, 'config.json'));
  say(`${!before ? `Bitcoiner Starter Agent ${version} is installed` : swap && before.version !== version ? `Updated from ${before.version} to ${version}` : 'Bitcoiner Starter Agent is running'}${from ? ', with the settings you had' : ''}.`);
  say(`\n  ${URL_}\n`);
  say(`It runs in the background, so you can close this window.\nStop it with:  ${COMMAND} stop`);
  if (!login) say(`Start it when you log in:  ${COMMAND} login on`);
  const docker = (await ask(PORT, '/api/status', null, 6000))?.docker?.state;
  if (docker === 'missing') say('\nDocker is not installed yet. The nodes need it, and the page shows you how to get it.');
  else if (docker === 'stopped') say('\nDocker is not running. The nodes need it, and the page helps you start it.');
  // Someone who came from a website still has to approve it, so that question opens first.
  return open(config?.site?.extra && !config.site.allowed ? `${URL_}/connect` : URL_);
}

async function status() {
  const h = await holder(PORT), there = installed();
  if (mineRuns(h)) say(`The dashboard is running: ${URL_}\n\nVersion:         ${h.version}`);
  else if (h?.dashboard) say(`A dashboard is running on ${URL_}, started by ${h.app ? 'the Mac app' : 'another copy'}.`);
  else say(there ? `The dashboard is not running. Start it with:  ${COMMAND}\n\nVersion:         ${there.version}` : `It is not installed. Install it with:  ${COMMAND}`);
  if (there) say(`Settings:        ${short(DATA)}\nLog:             ${short(LOG)}\nStarts at login: ${await loginIsOn() ? 'yes' : 'no'}`);
  return mineRuns(h) ? 0 : 1;
}

async function logs() {
  if (!existsSync(LOG)) throw new Stop('There is no log yet.');
  say(lastLines(100));
  if (!options.follow) return;
  let at = statSync(LOG).size;
  watchFile(LOG, { interval: 500 }, ({ size }) => {
    if (size < at) at = 0; // a new file
    if (size > at) { process.stdout.write(readFileSync(LOG).subarray(at)); at = size; }
  });
}

async function login() {
  if (!['on', 'off'].includes(words[1])) throw new Stop(`Write "login on" or "login off". Now it is ${await loginIsOn() ? 'on' : 'off'}.`);
  if (words[1] === 'off') { await loginOff(); return say('It no longer starts when you log in.'); }
  if (!installed()) throw new Stop(`Install it first:  ${COMMAND}`);
  await loginOn(path.join(PROGRAM, 'src', 'cli.js'), HOME, PORT);
  return say('From now on it starts when you log in.');
}

async function uninstall() {
  if (!(await yes('Remove the dashboard program? Your settings and nodes stay.'))) throw new Stop('Nothing changed.');
  await stop(); await loginOff();
  for (const f of [PROGRAM, `${PROGRAM}.new`, `${PROGRAM}.old`, STATE, LOG, `${LOG}.old`]) rmSync(f, { recursive: true, force: true, maxRetries: 5 });
  say(`Removed. Your settings and keys are still in ${short(DATA)}: delete that folder too if you do not want them.\nNodes that were running still run in Docker.`);
}

const COMMANDS = {
  start, update: start, status, logs, login, uninstall, run: stay, help: async () => say(HELP), version: async () => say(MINE.version),
  stop: async () => {
    const h = await holder(PORT);
    if (h?.dashboard && !mineRuns(h)) throw new Stop(`The dashboard on ${URL_} was started by ${h.app ? 'the Mac app. Quit it from its menu.' : 'another copy. Stop it where you started it.'}`);
    say(await stop() ? `Stopped. Your nodes keep running. Start it again with:  ${COMMAND}` : 'It was not running.');
  },
};
const command = options.help ? 'help' : options.version ? 'version' : words[0] || 'start';
try {
  if (!Object.hasOwn(COMMANDS, command)) throw new Stop(`I do not know "${command}".\n\n${HELP}`);
  if (!(PORT > 0 && PORT < 65536)) throw new Stop(`"${options.port || process.env.PORT}" is not a port.`);
  process.exitCode = await COMMANDS[command]() || 0;
  if (command === 'run') process.exit();
} catch (e) {
  console.error(e instanceof Stop ? e.message : e);
  process.exitCode = 1;
}
