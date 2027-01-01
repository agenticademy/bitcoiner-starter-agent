// Runs a free Hugging Face model on this computer: downloads llama.cpp's server and the model file
// (resumable, checked against a pinned SHA-256), starts it on a private port and stops it on exit.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { statfs } from 'node:fs/promises';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import os from 'node:os';
import path from 'node:path';
import { DATA } from '../paths.js';
import { run } from '../run.js';
import { nextFreePort } from '../system.js';
import { ENGINES, MODELS } from './catalog.js';

const DIR = process.env.BITCOINER_MODELS || path.join(DATA, 'models');
const HUB = (process.env.HF_ENDPOINT || 'https://huggingface.co').replace(/\/+$/, ''); // Hugging Face's own variable, for mirrors
const CONTEXT = 16384;
mkdirSync(DIR, { recursive: true });

const fileOf = (m) => path.join(DIR, m.file);
const size = (f) => { try { return statSync(f).size; } catch { return 0; } };
export const localModel = (id) => { const m = MODELS.find((x) => x.id === id); return m && { ...m, ready: size(fileOf(m)) === m.bytes }; };

let state = { id: null, phase: 'idle' }; // phase: idle | downloading | checking | loading | ready | error
let server = null, download = null;
const listeners = new Set();
export const onLocal = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const set = (s) => { state = s; for (const fn of listeners) fn(s); };
export const localState = () => state;

const totalGB = os.totalmem() / 2 ** 30;
/** The offered models, with what each means for this computer. The best one that fits is recommended. */
export function offers() {
  const list = MODELS.map((m) => ({
    id: m.id, label: m.label, maker: m.maker, bytes: m.bytes, license: m.license, licenseUrl: m.licenseUrl, page: `https://huggingface.co/${m.repo}`,
    ramGB: m.ramGB, score: m.score, of: m.of, about: m.about, notice: m.notice, ready: size(fileOf(m)) === m.bytes, partial: size(`${fileOf(m)}.part`),
    // Docker and the nodes share this memory, so a model may take a good third of it.
    fits: m.ramGB <= totalGB * 0.45, tight: m.ramGB > totalGB * 0.45 && m.ramGB <= totalGB * 0.7,
  }));
  const best = list.filter((m) => m.fits).sort((a, b) => b.score / b.of - a.score / a.of || a.bytes - b.bytes)[0];
  return { memoryGB: Math.round(totalGB), supported: !!process.env.LLAMA_SERVER_BIN || !!ENGINES[`${process.platform}-${process.arch}`], models: list.map((m) => ({ ...m, recommended: m === best })) };
}

async function sha256(file) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 22 })) h.update(chunk);
  return h.digest('hex');
}

export async function fetchFile({ url, bytes, sha256: want }, dest, signal, onBytes) {
  const part = `${dest}.part`;
  let have = size(part);
  if (have > bytes) { rmSync(part); have = 0; }
  if (have < bytes) {
    const r = await fetch(url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal });
    if (!r.ok) throw new Error(`The download answered ${r.status}. Try again in a while.`);
    if (have && r.status !== 206) have = 0; // the server ignored the range: start over
    const { bavail, bsize } = await statfs(DIR);
    if (bavail * bsize < bytes - have + 2e9) throw new Error(`There is not enough free space: this needs ${((bytes - have) / 1e9).toFixed(1)} GB, and some to spare.`);
    let last = 0;
    const count = new Transform({ transform(chunk, _, next) { have += chunk.length; if (Date.now() - last > 400) { last = Date.now(); onBytes(have, bytes); } next(null, chunk); } });
    await pipeline(Readable.fromWeb(r.body), count, createWriteStream(part, { flags: have ? 'a' : 'w' }), { signal });
  }
  onBytes(bytes, bytes, true);
  if ((await sha256(part)) !== want) { rmSync(part, { force: true }); throw new Error('The downloaded file is not the one this project tested (its SHA-256 differs), so I deleted it. Try again.'); }
  renameSync(part, dest);
}

const find = (dir, name) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { const hit = find(f, name); if (hit) return hit; } else if (e.name === name) return f;
  }
  return null;
};
const EXE = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';

async function engine(signal, onBytes) {
  if (process.env.LLAMA_SERVER_BIN) return process.env.LLAMA_SERVER_BIN;
  const e = ENGINES[`${process.platform}-${process.arch}`];
  if (!e) throw new Error('There is no ready-made model runner for this computer. Use an API key, or run a model with Ollama or LM Studio and pick "Other" under API key.');
  const dir = path.join(DIR, `llama.cpp-${e.release}`);
  if (existsSync(dir)) { const bin = find(dir, EXE); if (bin) return bin; rmSync(dir, { recursive: true }); }
  const archive = path.join(DIR, e.name);
  if (size(archive) !== e.bytes) await fetchFile(e, archive, signal, onBytes);
  const tmp = `${dir}.tmp`;
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp);
  const r = await run('tar', ['-xf', archive, '-C', tmp], { timeout: 120000 }); // bsdtar on macOS and Windows opens zip files too
  if (r.code !== 0) throw new Error(`Could not unpack the model runner: ${r.err}`);
  renameSync(tmp, dir); rmSync(archive, { force: true });
  return find(dir, EXE);
}

export function stopLocal() {
  download?.abort(); download = null;
  if (server) { server.kill(); server = null; }
  if (state.phase !== 'idle') set({ id: null, phase: 'idle' });
}

/** Downloads what is missing and starts the model. The caller tests it, then calls ready() or fail(). */
export async function startLocal(id, onState = () => {}) {
  const m = localModel(id);
  if (!m) throw new Error('Unknown model.');
  stopLocal();
  const ctl = download = new AbortController();
  let mine = null;
  const alive = () => { if (ctl.signal.aborted) throw new Error('Stopped.'); };
  const tell = (s) => { if (ctl.signal.aborted) return; set({ id, label: m.label, ...s }); onState(state); };
  try {
    tell({ phase: 'downloading', what: 'the model runner', done: 0, total: 0 });
    const bin = await engine(ctl.signal, (done, total) => tell({ phase: 'downloading', what: 'the model runner', done, total }));
    alive();
    if (!m.ready) {
      const url = `${HUB}/${m.repo}/resolve/${m.commit}/${m.file}`;
      await fetchFile({ url, bytes: m.bytes, sha256: m.sha256 }, fileOf(m), ctl.signal, (done, total, all) => tell(all ? { phase: 'checking' } : { phase: 'downloading', what: m.label, done, total }));
      alive();
    }
    tell({ phase: 'loading' });
    const port = await nextFreePort(21210);
    const args = ['--model', fileOf(m), '--host', '127.0.0.1', '--port', String(port), '--ctx-size', String(CONTEXT), '--parallel', '1',
      '--cache-ram', '512', '--reasoning', 'off', '--no-webui', '--sleep-idle-seconds', '1800', ...(m.serverArgs || [])];
    const p = server = mine = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let tail = '', gone = false;
    const keep = (d) => { tail = (tail + d).slice(-3000); };
    p.stdout.on('data', keep); p.stderr.on('data', keep);
    p.on('error', (e) => { gone = true; keep(e.message); });
    p.on('exit', () => { gone = true; if (server === p) { server = null; if (state.phase === 'ready') set({ id, phase: 'error', error: 'The model stopped. Connect it again.' }); } });
    const url = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 1200; i++) {
      alive();
      if (gone) throw new Error(/memory|alloc/i.test(tail) ? 'There is not enough free memory for this model. Stop some nodes or pick a smaller one.' : `The model did not start: ${tail.trim().split('\n').pop()?.slice(0, 200)}`);
      try { const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2000) }); if (r.ok) break; } catch { /* not yet */ }
      await new Promise((ok) => setTimeout(ok, 500));
    }
    return {
      url, entry: m, ready: () => { alive(); tell({ phase: 'ready' }); },
      fail: (error) => { mine.kill(); if (server === mine) server = null; if (download === ctl) set(ctl.signal.aborted ? { id: null, phase: 'idle' } : { id, phase: 'error', error }); },
    };
  } catch (e) {
    const stopped = ctl.signal.aborted;
    mine?.kill(); if (server === mine) server = null;
    if (download === ctl) set(stopped ? { id: null, phase: 'idle' } : { id, phase: 'error', error: e.message });
    throw new Error(stopped ? 'Stopped.' : e.message);
  }
}
export function deleteLocal(id) {
  const m = MODELS.find((x) => x.id === id);
  if (!m) return;
  if (state.id === id) stopLocal();
  rmSync(fileOf(m), { force: true }); rmSync(`${fileOf(m)}.part`, { force: true });
}
for (const s of ['exit', 'SIGINT', 'SIGTERM']) process.on(s, () => { server?.kill(); if (s !== 'exit') process.exit(0); });
