// Everything that talks to Docker: finding it, starting Docker Desktop, compose, exec, and the
// long-running jobs (downloads, builds, starts and stops) the page shows as they go.
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from './run.js';
import { COMPOSE_FILE } from './paths.js';
import { ENV_FILE, writeEnv } from './config.js';

export const PROJECT = 'bitcoiner';
const HOME = os.homedir();
const EXE = process.platform === 'win32' ? 'docker.exe' : 'docker';
const local = process.env.LOCALAPPDATA || '', files = process.env.ProgramFiles || 'C:\\Program Files';

// Docker Desktop does not always put docker on the PATH, so look where it installs itself.
const PLACES = {
  darwin: [`${HOME}/.docker/bin`, '/usr/local/bin', '/opt/homebrew/bin', '/Applications/Docker.app/Contents/Resources/bin', `${HOME}/Applications/Docker.app/Contents/Resources/bin`],
  win32: [`${files}\\Docker\\Docker\\resources\\bin`, `${local}\\Programs\\DockerDesktop\\resources\\bin`],
  linux: ['/usr/bin', '/usr/local/bin', '/snap/bin'],
}[process.platform] || [];
const ENV = { ...process.env, PATH: [process.env.PATH, ...PLACES].filter(Boolean).join(path.delimiter) };

export function dockerBinary() {
  if (process.env.BITCOINER_DOCKER !== undefined) return existsSync(process.env.BITCOINER_DOCKER) ? process.env.BITCOINER_DOCKER : null; // for tests
  for (const dir of ENV.PATH.split(path.delimiter)) { const f = path.join(dir, EXE); if (dir && existsSync(f)) return f; }
  return null;
}
export function desktopApp() {
  if (process.env.BITCOINER_DOCKER !== undefined) return null;
  return {
    darwin: ['/Applications/Docker.app', `${HOME}/Applications/Docker.app`],
    win32: [`${files}\\Docker\\Docker\\Docker Desktop.exe`, `${local}\\Programs\\DockerDesktop\\Docker Desktop.exe`],
    linux: ['/opt/docker-desktop/bin/docker-desktop'],
  }[process.platform]?.find((f) => existsSync(f)) || null;
}

export const docker = (args, opts = {}) => {
  const bin = dockerBinary();
  return bin ? run(bin, args, { env: ENV, ...opts }) : Promise.resolve({ code: 127, out: '', err: 'Docker is not installed' });
};
export const compose = (args, opts) => docker(['compose', '-f', COMPOSE_FILE, '--env-file', ENV_FILE, '--progress', 'plain', ...args], opts);
export const exec = (service, args, { user, ...opts } = {}) => docker(['exec', ...(user ? ['-u', user] : []), containerName(service), ...args], opts);
export const containerName = (service) => `${PROJECT}-${service}-1`;
export const volumeName = (service) => `${PROJECT}_${service}`;

/** missing: not installed. stopped: installed but its engine is off. denied: this user may not use it. */
export async function dockerState() {
  const bin = dockerBinary(), app = desktopApp();
  if (!bin && !app) return { state: 'missing' };
  if (!bin) return { state: 'stopped', desktop: true };
  const r = await docker(['info', '--format', '{{json .}}'], { timeout: 12000 });
  let i = null;
  try { i = JSON.parse(r.out); } catch { /* not running */ }
  if (!i?.ServerVersion) {
    const denied = /permission denied/i.test(r.err + (i?.ServerErrors || []).join(' '));
    return { state: denied ? 'denied' : 'stopped', desktop: !!app, error: (i?.ServerErrors?.[0] || r.err).split('\n')[0].slice(0, 200) };
  }
  return {
    state: 'running', version: i.ServerVersion, desktop: /desktop/i.test(i.OperatingSystem || ''), os: i.OperatingSystem,
    cpus: i.NCPU, memBytes: i.MemTotal, root: i.DockerRootDir, arch: i.Architecture,
  };
}

/** Where Docker Desktop keeps its virtual disk, and how large it may grow. */
export function desktopDisk() {
  const settings = {
    darwin: [`${HOME}/Library/Group Containers/group.com.docker/settings-store.json`, `${HOME}/Library/Group Containers/group.com.docker/settings.json`],
    win32: [`${process.env.APPDATA || ''}\\Docker\\settings-store.json`],
    linux: [`${HOME}/.docker/desktop/settings-store.json`],
  }[process.platform] || [];
  const folder = {
    darwin: `${HOME}/Library/Containers/com.docker.docker/Data/vms/0/data`,
    win32: `${local}\\Docker\\wsl`,
    linux: `${HOME}/.docker/desktop`,
  }[process.platform];
  for (const f of settings) {
    try {
      const s = JSON.parse(readFileSync(f, 'utf8'));
      const pick = (k) => s[k] ?? s[k[0].toUpperCase() + k.slice(1)];
      const mib = pick('diskSizeMiB');
      return { folder: pick('dataFolder') || pick('customWslDistroDir') || folder, limitBytes: mib ? mib * 1024 ** 2 : null };
    } catch { /* try the next one */ }
  }
  return { folder, limitBytes: null };
}

export async function openDocker() {
  const app = desktopApp();
  if (process.platform === 'darwin') return run('open', ['-a', app || 'Docker'], { timeout: 10000 });
  if (process.platform === 'win32' && app) return run('cmd', ['/c', 'start', '', app], { timeout: 10000 });
  if (process.platform === 'linux' && app) return run('systemctl', ['--user', 'start', 'docker-desktop'], { timeout: 20000 });
  return { code: 1, out: '', err: 'On Linux, start Docker yourself in a terminal: sudo systemctl start docker' };
}

/** Containers of this package, by service: { state, health, startedAt, exitCode, oom } */
export async function containers() {
  const ids = await docker(['ps', '-aq', '--filter', `label=com.docker.compose.project=${PROJECT}`]);
  if (ids.code !== 0 || !ids.out) return {};
  const r = await docker(['inspect', ...ids.out.split(/\s+/)]);
  const out = {};
  try {
    for (const c of JSON.parse(r.out)) {
      const service = c.Config.Labels['com.docker.compose.service'];
      if (c.Name !== `/${containerName(service)}`) continue;
      out[service] = {
        state: c.State.Status, startedAt: Date.parse(c.State.StartedAt) || null, exitCode: c.State.ExitCode, oom: c.State.OOMKilled,
        error: c.State.Error || '', restarts: c.RestartCount, image: c.Config.Image.split('@')[0],
        ports: Object.values(c.HostConfig.PortBindings || {}).flat().map((p) => Number(p.HostPort)),
      };
    }
  } catch { /* a container vanished between the two calls */ }
  return out;
}

export async function volumes() {
  const r = await docker(['volume', 'ls', '--format', '{{.Name}}', '--filter', `name=${PROJECT}_`]);
  return new Set(r.out.split('\n').filter(Boolean).map((v) => v.slice(PROJECT.length + 1)));
}

/** Free and total space inside Docker's own disk, measured from a running container. */
export async function innerDisk(service) {
  const r = await docker(['exec', containerName(service), 'df', '-Pk', '/'], { timeout: 8000 });
  const f = r.out.split('\n').pop()?.split(/\s+/);
  return r.code === 0 && f?.length >= 6 ? { total: f[1] * 1024, free: f[3] * 1024 } : null;
}

// ---------------------------------------------------------------- jobs

/** service → { action, startedAt, line, done, error }. One job per node at a time: see idle() in nodes.js. */
export const jobs = new Map();

export function startJob(services, action, work) {
  const job = { action, startedAt: Date.now(), line: '', done: false, error: null };
  for (const s of [services].flat()) jobs.set(s, job);
  job.promise = work((line) => { job.line = line.slice(0, 200); }).then(
    (r) => { job.done = true; job.endedAt = Date.now(); if (r?.error) job.error = r.error; return job; },
    (e) => { job.done = true; job.endedAt = Date.now(); job.error = e.message; return job; },
  );
  return job;
}

/** The few lines of a failed docker command that say why. */
export function why(r) {
  const lines = `${r.err}\n${r.out}`.split('\n').map((l) => l.trim()).filter(Boolean);
  const bad = lines.filter((l) => /error|failed|denied|no space|in use|not found|cannot/i.test(l));
  return (bad.length ? bad : lines).slice(-2).join(' ').slice(0, 400) || `exit code ${r.code}`;
}

export async function up(services, onLine) {
  writeEnv();
  const r = await compose(['up', '-d', ...services], { timeout: 90 * 60_000, onLine });
  return r.code === 0 ? {} : { error: why(r) };
}
export async function stop(service, onLine) {
  const r = await compose(['stop', service], { timeout: 11 * 60_000, onLine });
  return r.code === 0 ? {} : { error: why(r) };
}
/**
 * Deletes a node's container and its data volume. Only ever called after the user confirms it.
 * Docker keeps a volume while any container mounts it, even a stopped one, so the stopped
 * containers of the nodes that read this one's data (users) go first. Their own data stays.
 */
export async function removeData(service, users, onLine) {
  let r = await compose(['rm', '-s', '-f', service], { timeout: 11 * 60_000, onLine });
  if (r.code === 0 && users.length) r = await compose(['rm', '-f', ...users], { timeout: 60000, onLine });
  if (r.code === 0) r = await docker(['volume', 'rm', volumeName(service)], { timeout: 60000 });
  return r.code === 0 ? {} : { error: why(r) };
}
export async function logs(service, lines = 40) {
  const r = await docker(['logs', '--tail', String(lines), containerName(service)], { timeout: 15000 });
  return `${r.out}\n${r.err}`.trim();
}
