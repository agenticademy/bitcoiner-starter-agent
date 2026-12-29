// Starts the dashboard when the user logs in, only if they ask for it (the command "login on").
// A LaunchAgent on a Mac, a systemd user service on Linux, the Run key of the registry on Windows.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NAME } from './package.js';
import { run } from './run.js';

const LABEL = `org.agenticademy.${NAME}`, KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const unit = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd', 'user', `${NAME}.service`);
const xml = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Node.js by a path that lasts: Homebrew's real one has the version in it and goes away with an update. */
function node() {
  const real = realpathSync(process.execPath);
  return (process.platform !== 'win32' && ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node', '/home/linuxbrew/.linuxbrew/bin/node'].find((f) => { try { return realpathSync(f) === real; } catch { return false; } })) || process.execPath;
}

export const loginText = {
  darwin: (args) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array>${args.map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
</dict></plist>
`,
  linux: (args) => `[Unit]
Description=Bitcoiner Starter Agent, the dashboard

[Service]
ExecStart=${args.map((a) => `"${a.replace(/["\\]/g, '\\$&').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`).join(' ')}

[Install]
WantedBy=default.target
`,
  win32: (args) => args.map((a) => `"${a}"`).join(' '),
};

export async function loginIsOn() {
  if (process.platform === 'darwin') return existsSync(plist);
  if (process.platform === 'linux') return existsSync(unit);
  return (await run('reg', ['query', KEY, '/v', NAME])).code === 0;
}
/** cli: the program's own src/cli.js. home: its folder. */
export async function loginOn(cli, home, port) {
  const rest = ['--home', home, '--port', String(port)];
  // Windows would keep a window open for a program that stays, so there a short one starts it.
  const args = process.platform === 'win32' ? [node(), cli, 'start', '--no-open', '--yes', ...rest] : [node(), cli, 'run', ...rest];
  const text = loginText[process.platform]?.(args);
  if (!text) throw new Error('I do not know how to do this on this system.');
  if (process.platform === 'win32') {
    const r = await run('reg', ['add', KEY, '/v', NAME, '/t', 'REG_SZ', '/d', text, '/f']);
    if (r.code !== 0) throw new Error(`Windows refused it: ${r.err || r.out}`);
    return;
  }
  const file = process.platform === 'darwin' ? plist : unit;
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (process.platform === 'linux') {
    const r = await run('systemctl', ['--user', 'enable', `${NAME}.service`]);
    if (r.code !== 0) { rmSync(file, { force: true }); throw new Error(`This needs systemd, and it said: ${r.err.split('\n')[0] || 'nothing'}`); }
  }
}
export async function loginOff() {
  if (process.platform === 'win32') { await run('reg', ['delete', KEY, '/v', NAME, '/f']); return; }
  if (process.platform === 'linux' && existsSync(unit)) await run('systemctl', ['--user', 'disable', `${NAME}.service`]);
  rmSync(process.platform === 'darwin' ? plist : unit, { force: true });
}
