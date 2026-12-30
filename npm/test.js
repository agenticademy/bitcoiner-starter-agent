// Installs the package as a person would, with the real npx and the real command, from a small
// registry on this computer, and takes it through its life: moving from an older copy, a crash, an
// update, a broken update, stopping, removing. No Docker needed. Build first: npm run package
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), WINDOWS = process.platform === 'win32';
const NAME = 'bitcoiner-starter-agent', BEFORE = 'e51d3aff2d55fc1acd9dd846602aca6b42608dd7'; // the last commit without the package: what people run today
const TMP = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'npm-test-'))), HOME = path.join(TMP, 'A Person'), PORT = 20996, SITE = 'https://preview.example';
const PROGRAM = path.join(HOME, `.${NAME}`, 'program'), DATA = path.join(HOME, `.${NAME}`, 'data');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
mkdirSync(HOME);

// ------------------------------------------------------------------ a registry with one package

const versions = {}, tarballs = {};
function publish(version, change = () => {}) {
  const dir = path.join(TMP, `package-${version}`), file = path.join(dir, 'package.json');
  cpSync(path.join(ROOT, 'dist', 'npm'), dir, { recursive: true });
  const about = { ...JSON.parse(readFileSync(file, 'utf8')), version };
  writeFileSync(file, JSON.stringify(about));
  change(dir);
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', TMP], { cwd: dir, shell: WINDOWS, encoding: 'utf8' }).replace(/^\{"[^"]+":(\{.*\})\}\s*$/s, '[$1]'));
  tarballs[`/${filename}`] = readFileSync(path.join(TMP, filename));
  versions[version] = { ...about, dist: { tarball: `http://127.0.0.1:${PORT + 1}/${filename}`, integrity: `sha512-${createHash('sha512').update(tarballs[`/${filename}`]).digest('base64')}` } };
}
const registry = http.createServer((req, res) => {
  const latest = Object.keys(versions).at(-1);
  if (tarballs[req.url]) return res.end(tarballs[req.url]);
  if (req.url === `/${NAME}/latest`) return res.end(JSON.stringify(versions[latest]));
  if (req.url === `/${NAME}`) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ name: NAME, 'dist-tags': { latest }, versions })); }
  res.statusCode = 404; return res.end('{}');
}).listen(PORT + 1, '127.0.0.1');

// ------------------------------------------------------------------ a person at a terminal

const env = { ...process.env, HOME, USERPROFILE: HOME, PORT: String(PORT), DISPLAY: '', WAYLAND_DISPLAY: '', BITCOINER_DOCKER: '/no/such/docker', BITCOINER_REGISTRY: `http://127.0.0.1:${PORT + 1}`,
  npm_config_registry: `http://127.0.0.1:${PORT + 1}/`, npm_config_cache: path.join(TMP, 'npm cache'), npm_config_update_notifier: 'false', npm_config_prefer_online: 'true' };
for (const k of Object.keys(env)) if (/^npm_(lifecycle|package|command|execpath|node)/.test(k) || k === 'BITCOINER_SITE') delete env[k];
/** Runs a command to its end and returns { code, text }. */
const command = (cmd, args, more) => new Promise((done) => {
  const p = spawn(cmd, args, { cwd: HOME, env: { ...env, ...more }, shell: WINDOWS && cmd === 'npx', stdio: ['ignore', 'pipe', 'pipe'] });
  let text = '';
  p.stdout.on('data', (d) => { text += d; }); p.stderr.on('data', (d) => { text += d; });
  p.on('exit', (code) => setTimeout(() => { console.log(text.trim().replace(/^/gm, '    | ')); done({ code, text }); }, 200));
});
const npx = (...args) => { console.log(`  $ npx ${NAME}@latest ${args.join(' ')}`); return command('npx', ['--yes', `${NAME}@latest`, ...args]); };
const get = async (route) => { try { const r = await fetch(`http://127.0.0.1:${PORT}${route}`, { signal: AbortSignal.timeout(5000) }); return r.ok ? await r.json() : null; } catch { return null; } };
const until = async (what, ok, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { const v = await ok(); if (v) return v; await wait(250); } throw new Error(`waited in vain: ${what}`); };
const hello = () => get('/api/hello');
const step = (text) => console.log(`\n${text}`);
const started = [];

try {
  publish('0.2.0');
  step('Before it is installed');
  let r = await npx('status');
  assert.equal(r.code, 1); assert.match(r.text, /not installed/); assert.ok(!existsSync(path.join(HOME, `.${NAME}`)), 'a look leaves nothing behind');

  step('An older copy runs in a terminal, with settings, a key and a page that may show it');
  const old = path.join(HOME, 'dev', `${NAME}-main`), oldData = path.join(old, 'data');
  mkdirSync(old, { recursive: true });
  if (spawnSync('git', ['cat-file', '-e', BEFORE], { cwd: ROOT }).status !== 0) execFileSync('git', ['fetch', '--quiet', '--depth', '1', 'origin', BEFORE], { cwd: ROOT });
  execFileSync('git', ['archive', '-o', path.join(TMP, 'old.tar'), BEFORE], { cwd: ROOT });
  execFileSync('tar', ['-xf', 'old.tar', '-C', path.relative(TMP, old)], { cwd: TMP });
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(old, 'node_modules'), 'junction');
  mkdirSync(oldData);
  const settings = { nodes: { 'btc-signet': { port: 38999, started: true } }, model: null, site: { allowed: true, at: '2026-12-28' }, connected: { 'btc-mainnet': { kind: 'bitcoin' } } };
  writeFileSync(path.join(oldData, 'config.json'), JSON.stringify(settings)); writeFileSync(path.join(oldData, 'secrets.json'), '{"anthropic":"not-a-real-key"}');
  writeFileSync(path.join(oldData, 'memory.json'), '{"on":true,"about":"I like tests","chats":[]}');
  const terminal = spawn(process.execPath, ['src/server.js'], { cwd: old, env: { ...env, BITCOINER_SITE: SITE }, stdio: 'ignore' }); started.push(terminal);
  await until('the older copy', () => get('/api/catalog'));
  assert.equal(await hello(), null, 'it is really one from before the package');

  r = await npx();
  assert.equal(r.code, 1); assert.match(r.text, /older copy/); assert.match(r.text, /--yes/); assert.equal(terminal.exitCode, null, 'nothing stops without an answer');
  r = await npx('--yes');
  assert.equal(r.code, 0); assert.match(r.text, /0\.2\.0 is installed, with the settings you had/); assert.match(r.text, /Docker is not installed yet/);
  let h = await hello();
  assert.ok(h.service); assert.equal(h.data, DATA); assert.ok(terminal.exitCode !== null || terminal.signalCode, 'the older one ended');
  assert.equal((await get('/api/status')).nodes.find((n) => n.id === 'btc-signet').port, 38999);
  assert.match(readFileSync(path.join(DATA, 'secrets.json'), 'utf8'), /not-a-real-key/); assert.equal((await get('/api/memory')).about, 'I like tests', 'the memory comes along'); assert.deepEqual(JSON.parse(readFileSync(path.join(oldData, 'config.json'))), settings, 'the old folder stays');
  const site = await get('/api/site');
  assert.ok(site.allowed && site.sites.includes(SITE), 'the page it was approved for still works');
  assert.match(site.folder, /\.bitcoiner-starter-agent.data$/);
  if (!WINDOWS) for (const f of [path.dirname(DATA), DATA, path.join(DATA, 'secrets.json')]) assert.equal(statSync(f).mode & 0o77, 0, `only this user reads ${f}`);
  assert.ok(existsSync(path.join(DATA, 'docker', 'strfry', 'strfry.conf')));

  step('The same command again only opens it');
  r = await npx();
  assert.equal(r.code, 0); assert.match(r.text, /is running/); assert.equal((await hello()).pid, h.pid);
  assert.equal((await npx('status')).code, 0);

  step('It comes back after a crash');
  process.kill(h.pid, 'SIGKILL');
  h = await until('the restart', async () => { const n = await hello(); return n && n.pid !== h.pid && n; });

  step('Another page has to be approved again');
  r = await npx('--site', 'https://other.example');
  assert.equal(r.code, 0);
  let s = await get('/api/site');
  assert.equal(s.allowed, false); assert.deepEqual(s.sites, ['https://agenticademy.org', 'https://other.example']);
  assert.equal((await npx('--site', 'javascript:alert(1)')).code, 1);

  step('A new version is out: the page says so, and the command updates it');
  publish('0.3.0');
  await command(process.execPath, [path.join(PROGRAM, 'src', 'cli.js'), 'stop']);
  await command(process.execPath, [path.join(PROGRAM, 'src', 'cli.js')]);
  assert.equal((await until('the news', async () => (await get('/api/status'))?.newer)).version, '0.3.0');
  writeFileSync(path.join(DATA, 'mine.txt'), 'x');
  r = await npx();
  assert.equal(r.code, 0); assert.match(r.text, /Updated from 0\.2\.0 to 0\.3\.0/); assert.equal((await hello()).version, '0.3.0');
  assert.ok(existsSync(path.join(DATA, 'mine.txt')) && !existsSync(`${PROGRAM}.old`));
  assert.equal((await get('/api/status')).nodes.find((n) => n.id === 'btc-signet').port, 38999, 'the settings are still there');
  r = await command('npx', ['--yes', `${NAME}@0.2.0`]);
  assert.equal(r.code, 0); assert.equal((await hello()).version, '0.3.0', 'an older copy does not take it back');

  step('A version that does not start is taken back');
  publish('0.4.0', (dir) => writeFileSync(path.join(dir, 'src', 'server.js'), 'throw new Error("broken on purpose");'));
  r = await npx();
  assert.equal(r.code, 1); assert.match(r.text, /broken on purpose/); assert.match(r.text, /put version 0\.3\.0 back and it is running/); assert.equal((await hello()).version, '0.3.0');
  delete versions['0.4.0'];

  step('Someone else ends it, as the Mac app does: it stays ended');
  if (!WINDOWS) { process.kill((await hello()).pid, 'SIGTERM'); await wait(5000); assert.equal(await hello(), null); await npx(); }

  step('Stop, a port that is taken, and remove');
  r = await npx('stop');
  assert.equal(r.code, 0); assert.match(r.text, /Stopped/); await wait(3000); assert.equal(await hello(), null);
  assert.match((await npx('stop')).text, /was not running/); assert.equal((await npx('status')).code, 1);
  const other = http.createServer((_, res) => res.end('hello')).listen(PORT, '127.0.0.1');
  r = await npx();
  assert.equal(r.code, 1); assert.match(r.text, /is taken/);
  other.closeAllConnections(); await new Promise((ok) => { other.close(ok); });
  await npx();
  r = await npx('uninstall', '--yes');
  assert.equal(r.code, 0); assert.ok(!existsSync(PROGRAM) && existsSync(path.join(DATA, 'secrets.json'))); assert.equal(await hello(), null);
  console.log('\nEverything passed.');
} catch (e) {
  console.error(e);
  try { console.error(`\nThe log:\n${readFileSync(path.join(HOME, `.${NAME}`, 'dashboard.log'), 'utf8').slice(-3000)}`); } catch { /* none */ }
  process.exitCode = 1;
} finally {
  for (const p of started) p.kill('SIGKILL');
  if (existsSync(PROGRAM)) await command(process.execPath, [path.join(PROGRAM, 'src', 'cli.js'), 'stop']);
  registry.closeAllConnections(); registry.close();
  try { rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }); } catch { /* Windows, sometimes */ }
}
