// Does "login on" really start the dashboard? It changes what this user starts at login, so it runs
// only on a throwaway computer (GitHub's, where CI is set). Build first: npm run package
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.CI) throw new Error('This changes what starts when you log in. It is only for the test machines.');
const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'npm', 'bin', 'start.cjs'), NAME = 'bitcoiner-starter-agent', LABEL = `org.agenticademy.${NAME}`;
const cli = (...args) => { const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' }); console.log(`$ ${args.join(' ')}\n${r.stdout}${r.stderr}`.trim()); return r; };
const hello = async () => { try { return await (await fetch('http://127.0.0.1:2009/api/hello', { signal: AbortSignal.timeout(2000) })).json(); } catch { return null; } };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

const LOG_IN = { // what the system does with it at login
  darwin: () => execFileSync('launchctl', ['bootstrap', `gui/${process.getuid()}`, path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`)], { stdio: 'inherit' }),
  linux: () => execFileSync('systemctl', ['--user', 'start', NAME], { stdio: 'inherit' }),
  win32: () => {
    const value = /REG_SZ\s+(.+)/.exec(execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', NAME], { encoding: 'utf8' }))[1].trim();
    console.log(value);
    execFileSync('powershell', ['-NoProfile', '-Command', `([wmiclass]'Win32_Process').Create($env:LINE) | Out-Null`], { env: { ...process.env, LINE: value }, stdio: 'inherit' }); // as Windows does: no shell around it
  },
}[process.platform];

assert.equal(cli('--no-open').status, 0);
assert.equal(cli('login', 'on').status, 0);
assert.match(cli('status').stdout, /Starts at login: yes/);
if (process.platform === 'darwin') execFileSync('plutil', ['-lint', path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`)], { stdio: 'inherit' });
assert.equal(cli('stop').status, 0);
LOG_IN();
let up = null;
for (let i = 0; i < 80 && !up; i++) { await wait(250); up = await hello(); }
assert.ok(up?.service, 'it starts at login'); console.log(up);
assert.equal(cli().status, 0);
assert.equal((await hello()).pid, up.pid, 'the command finds that one');
assert.match(cli('stop').stdout, /Stopped/); await wait(4000);
assert.equal(await hello(), null, 'and stop is stop');
assert.equal(cli('login', 'off').status, 0);
assert.match(cli('status').stdout, /Starts at login: no/);
cli('uninstall', '--yes');
rmSync(path.join(os.homedir(), `.${NAME}`), { recursive: true, force: true });
console.log('Everything passed.');
