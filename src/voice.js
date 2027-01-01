// The robot voice: Kokoro, an open model that speaks on this computer. Its files come only when the
// person asks for it, from npm and Hugging Face, and each is checked against a pinned SHA-256. They stay
// in data/voice, and the page runs them: public/kokoro.js and public/robot-voice/.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';
import { run } from './run.js';
import { fetchFile } from './models/local.js';

const DIR = path.join(DATA, 'voice'), READY = path.join(DIR, 'ready');
const NPM = (process.env.npm_config_registry || 'https://registry.npmjs.org').replace(/\/+$/, '');
const HUB = `${(process.env.HF_ENDPOINT || 'https://huggingface.co').replace(/\/+$/, '')}/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231`;
const ORT = ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
// Two npm packages, of which only a few files stay.
const PACKAGES = [
  { file: 'onnxruntime-web.tgz', url: `${NPM}/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz`, bytes: 34586352, sha256: 'bdccdb9fbb9ab537247c0c734e9b1d2b1b338b4f2a09faa58f0dc1cfa27c312c', take: ORT.map((f) => `package/dist/${f}`) },
  { file: 'espeak-ng.tgz', url: `${NPM}/@echogarden/espeak-ng-emscripten/-/espeak-ng-emscripten-0.3.5.tgz`, bytes: 12528264, sha256: '6b0bac048e123de9a690e3fe79346ed377c18797e9b09c3e0d8761a3ac00abe6', take: ['package/espeak-ng.js', 'package/espeak-ng.data'] },
];
const MODEL = [
  { file: 'model.onnx', url: `${HUB}/onnx/model_quantized.onnx`, bytes: 92361116, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478' },
  ...Object.entries({
    am_fenrir: 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43', em_alex: '27809e9eafdcbcfff90a3016c697568676531de2a2c39cee29c96c7bd6b83e95',
    ff_siwis: 'a35f5675ad08948e326ae75fd0ea16ba5d0042e4f76b5f3d1df77d0a48c54861', pm_alex: '0175c753f59c54e7fd5a995bedef0c5ff2fb67e0043dd3dcb2ae74ec2acbeb2a',
  }).map(([id, sha256]) => ({ file: `${id}.bin`, url: `${HUB}/voices/${id}.bin`, bytes: 522240, sha256 })),
];
const TOTAL = [...PACKAGES, ...MODEL].reduce((n, f) => n + f.bytes, 0);
const SERVED = new Set([...ORT, 'espeak-ng.js', 'espeak.pack', ...MODEL.map((f) => f.file)]);

/** eSpeak NG's data for the languages Kokoro shares with this page: 1 MB in place of 24. */
export function pack(program, data) {
  const needed = /\/(?:phondata|phonindex|phontab|intonations|(?:en|es|fr|pt)_dict|lang\/gmw\/en-US|lang\/roa\/(?:es-419|es|fr|pt|pt-BR))$/;
  const files = [...program.matchAll(/filename:"([^"]+)",start:(\d+),end:(\d+)/g)].filter(([, name]) => needed.test(name)).map(([, , start, end]) => [Number(start), end - start]);
  if (files.length < 13) throw new Error(`Only ${files.length} of eSpeak's files were found.`);
  const head = Buffer.from(JSON.stringify({ size: data.length, files })), size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  return Buffer.concat([size, head, ...files.map(([start, length]) => data.subarray(start, start + length))]);
}

let job = null, state = { phase: 'idle' }; // idle | downloading | checking | error
export const voiceState = () => ({ ready: existsSync(READY), bytes: TOTAL, ...state });
/** The file behind /robot-voice/<name>, or null. */
export const voiceFile = (name) => (SERVED.has(name) && existsSync(READY) ? path.join(DIR, name) : null);

const has = (f) => { try { return statSync(path.join(DIR, f.file)).size === f.bytes; } catch { return false; } };
async function fetchAll(signal) {
  mkdirSync(DIR, { recursive: true });
  let before = 0;
  for (const f of [...MODEL, ...PACKAGES]) {
    const to = path.join(DIR, f.file);
    if (!has(f)) await fetchFile(f, to, signal, (have, _, checking) => { if (job?.signal === signal) state = { phase: checking ? 'checking' : 'downloading', done: before + have, total: TOTAL }; });
    before += f.bytes;
  }
  const tmp = path.join(DIR, 'unpacked');
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp);
  for (const p of PACKAGES) {
    const r = await run('tar', ['-xzf', path.join(DIR, p.file), '-C', tmp, ...p.take], { timeout: 120000 });
    if (r.code !== 0) throw new Error(`Could not unpack the voice: ${r.err}`);
  }
  signal.throwIfAborted();
  for (const f of ORT) renameSync(path.join(tmp, 'package', 'dist', f), path.join(DIR, f));
  const program = path.join(tmp, 'package', 'espeak-ng.js');
  writeFileSync(path.join(DIR, 'espeak.pack'), pack(readFileSync(program, 'utf8'), readFileSync(path.join(tmp, 'package', 'espeak-ng.data'))));
  renameSync(program, path.join(DIR, 'espeak-ng.js'));
  rmSync(tmp, { recursive: true }); for (const p of PACKAGES) rmSync(path.join(DIR, p.file));
  writeFileSync(READY, '');
}

/** Starts the download, which goes on by itself. A lost connection goes on from where it was. */
export function getVoice() {
  if (job || existsSync(READY)) return;
  const ctl = job = new AbortController();
  state = { phase: 'downloading', done: 0, total: TOTAL };
  fetchAll(ctl.signal).then(() => { if (job === ctl) state = { phase: 'idle' }; }, (e) => { if (job === ctl) state = { phase: 'error', error: e.cause?.code ? 'The download stopped. Check your connection and press Download again: it goes on from there.' : e.message }; })
    .finally(() => { if (job === ctl) job = null; });
}
export function stopVoice() { job?.abort(); job = null; state = { phase: 'idle' }; }
export function removeVoice() { stopVoice(); rmSync(DIR, { recursive: true, force: true }); }
