// What this computer is: system, memory and drives. Read-only.
import { existsSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { run } from './run.js';
import { desktopDisk } from './docker.js';

export const GB = 1e9;
export const gb = (bytes) => Math.round((bytes / GB) * 10) / 10;

let named = null;
async function names() {
  if (named) return named;
  let system = `${os.type()} ${os.release()}`, appleSilicon = false;
  if (process.platform === 'darwin') {
    system = `macOS ${(await run('sw_vers', ['-productVersion'])).out}`;
    // Node may run under Rosetta, so ask the hardware and not process.arch.
    appleSilicon = (await run('sysctl', ['-n', 'hw.optional.arm64'])).out === '1';
  } else if (process.platform === 'linux') {
    system = /PRETTY_NAME="?([^"\n]+)/.exec((await run('cat', ['/etc/os-release'])).out)?.[1] || system;
  } else if (process.platform === 'win32') system = os.version();
  named = { system, appleSilicon, chip: os.cpus()[0]?.model?.trim() || process.arch };
  return named;
}

async function space(dir) {
  // The folder may not exist yet (Docker not installed), so climb to the first one that does.
  let d = dir;
  while (d && !existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  try { const s = await statfs(d); return { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch { return null; }
}

/** Drives a person could use: [{ mount, fs, total, free, external }] */
async function drives() {
  const out = [];
  if (process.platform === 'win32') {
    const r = await run('powershell', ['-NoProfile', '-Command', 'Get-Volume | Where-Object DriveLetter | Select-Object DriveLetter,FileSystem,DriveType,Size,SizeRemaining | ConvertTo-Json'], { timeout: 20000 });
    try { for (const v of [JSON.parse(r.out)].flat()) if (v.Size) out.push({ mount: `${v.DriveLetter}:\\`, fs: (v.FileSystem || '').toLowerCase(), total: v.Size, free: v.SizeRemaining, external: v.DriveLetter !== 'C' }); } catch { /* none */ }
    return out;
  }
  const r = await run('mount', []);
  for (const line of r.out.split('\n')) {
    const m = process.platform === 'darwin' ? /^\/dev\/\S+ on (.+) \(([^,)]+)/.exec(line) : /^\/dev\/\S+ on (.+) type (\S+)/.exec(line);
    if (!m) continue;
    const [, mount, fs] = m;
    const main = mount === '/', external = mount.startsWith('/Volumes/') || mount.startsWith('/media/') || mount.startsWith('/mnt/') || mount.startsWith('/run/media/');
    if (!main && !external && mount !== '/home') continue;
    const s = await space(mount);
    if (s?.total > 8e9 && !/squashfs|iso9660|overlay/.test(fs)) out.push({ mount, fs: fs === 'fuseblk' ? 'ntfs or exfat' : fs, ...s, external });
  }
  return out;
}

export async function systemInfo() {
  const n = await names();
  return {
    platform: process.platform, arch: n.appleSilicon ? 'arm64' : process.arch, ...n,
    cpus: os.cpus().length, memBytes: os.totalmem(), drives: await drives(),
  };
}

/**
 * The space the nodes can really use. On Linux that is the drive Docker writes to. Docker Desktop
 * keeps everything in one virtual disk, so two limits apply: the drive that holds it, and the
 * disk's own maximum size. The smaller one counts.
 */
export async function nodeSpace(dockerInfo, inner, sys) {
  const desktop = dockerInfo.desktop || process.platform !== 'linux';
  const d = desktop ? desktopDisk() : { folder: dockerInfo.root || '/var/lib/docker', limitBytes: null };
  const host = await space(d.folder);
  const free = [host?.free, desktop ? inner?.free : null].filter((v) => v !== null && v !== undefined);
  const drive = sys.drives.filter((v) => d.folder?.startsWith(v.mount)).sort((a, b) => b.mount.length - a.mount.length)[0];
  return {
    desktop, folder: d.folder, drive: drive?.mount || null, fs: drive?.fs || null,
    hostFree: host?.free ?? null, hostTotal: host?.total ?? null,
    dockerFree: desktop ? inner?.free ?? null : null, dockerLimit: desktop ? inner?.total ?? d.limitBytes : null,
    free: free.length ? Math.min(...free) : null, limitedBy: free.length === 2 && inner.free < host.free ? 'docker' : 'drive',
  };
}

export function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}
export async function nextFreePort(from) {
  for (let p = from; p < from + 200; p++) if (await portFree(p)) return p;
  throw new Error(`no free port near ${from}`);
}
