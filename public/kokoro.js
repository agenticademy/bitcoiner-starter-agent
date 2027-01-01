// The robot voice, seen from the page: its download, and the worker that makes the sound (robot-voice/).
// The dashboard of this computer keeps the files itself (src/voice.js). On a website they come in pieces
// into the browser's cache, so a lost connection does not start over.
import { practice } from './site.js';
import { api } from './ui.js';

export const RATE = 24000, PAGE = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX';
// Each language's voice, how far it is moved down (1 is not at all), its speed, and the steady pitch under
// it in hertz. French has only a woman's voice: it is moved down a little, and slowed or it loses words.
const VOICES = {
  en: { voice: 'am_fenrir', shift: 0.9, speed: 0.95, pitch: 110 }, es: { voice: 'em_alex', shift: 1, speed: 0.95, pitch: 110 },
  fr: { voice: 'ff_siwis', shift: 0.86, speed: 0.85, pitch: 160 }, pt: { voice: 'pm_alex', shift: 1, speed: 0.95, pitch: 110 },
};
export const speaks = (language) => Object.hasOwn(VOICES, language);

const HERE = new URL('robot-voice/', document.baseURI).href, ids = Object.values(VOICES).map((v) => v.voice);

// ---------------------------------------------------------------- the files, on a website

const FROM = `${PAGE}/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/`, CACHE = 'agus-voice-1', PART = 8 * 1024 * 1024;
const MODEL = { url: `${FROM}onnx/model_quantized.onnx`, bytes: 92361116 };
const PARTS = Array.from({ length: Math.ceil(MODEL.bytes / PART) }, (_, i) => { const from = i * PART, to = Math.min(from + PART, MODEL.bytes); return { key: `${MODEL.url}?part=${i}`, url: MODEL.url, bytes: to - from, range: `bytes=${from}-${to - 1}` }; });
const PROGRAM = { url: `${HERE}ort-wasm-simd-threaded.wasm`, key: `${HERE}ort-wasm-simd-threaded.wasm?v=1.31.1`, bytes: 14848852 };
const ESPEAK = { url: `${HERE}espeak.pack`, key: `${HERE}espeak.pack?v=0.3.5`, bytes: 1007945 };
const STYLES = ids.map((id) => ({ url: `${FROM}voices/${id}.bin`, key: `${FROM}voices/${id}.bin`, bytes: 522240 }));
const PIECES = [PROGRAM, ESPEAK, ...STYLES, ...PARTS], sum = (list) => list.reduce((n, p) => n + p.bytes, 0);

const works = () => !!(globalThis.Worker && globalThis.caches && globalThis.AudioContext);
let job = null, state = { phase: 'idle' };
async function missing(cache) { const have = new Set((await cache.keys()).map((r) => r.url)); return PIECES.filter((p) => !have.has(p.key)); }
async function fetchAll(signal) {
  const cache = await caches.open(CACHE), todo = await missing(cache);
  const { quota = Infinity, usage = 0 } = await navigator.storage?.estimate?.().catch(() => ({})) ?? {};
  if (quota - usage < sum(todo)) throw new Error('This browser has no room for this voice. Your browser\'s own voice needs none.');
  let done = sum(PIECES) - sum(todo);
  for (const p of todo) {
    const r = await fetch(p.url, { signal, headers: p.range ? { Range: p.range } : {} });
    if (!r.ok || (p.range && r.status !== 206)) throw new Error(`The download answered ${r.status}. Try again in a while.`);
    const chunks = [], reader = r.body.getReader();
    let size = 0;
    for (;;) {
      const { done: over, value } = await reader.read();
      if (over) break;
      chunks.push(value); size += value.byteLength;
      if (job?.signal === signal) state = { phase: 'downloading', done: done + size, total: sum(PIECES) };
    }
    if (size !== p.bytes) throw new Error('A file arrived with another size. Try again.');
    await cache.put(p.key, new Response(new Blob(chunks)));
    done += p.bytes;
  }
  navigator.storage?.persist?.().catch(() => {});
}
const site = {
  async look() { const ready = works() && await caches.has(CACHE) && !(await missing(await caches.open(CACHE))).length; return { offered: works(), ready, bytes: sum(PIECES), ...state }; },
  async get() {
    if (job) return;
    const ctl = job = new AbortController();
    state = { phase: 'downloading', done: 0, total: sum(PIECES) };
    fetchAll(ctl.signal).then(() => ({ phase: 'idle' }), (e) => ({ phase: 'error', error: e instanceof TypeError ? 'The download stopped. Check your connection and press Download again: it goes on from there.' : e.name === 'QuotaExceededError' ? 'This browser has no room for this voice. Your browser\'s own voice needs none.' : e.message }))
      .then((s) => { if (job === ctl) { job = null; state = s; } });
  },
  async stop() { job?.abort(); job = null; state = { phase: 'idle' }; },
  async remove() { await this.stop(); await caches.delete(CACHE); },
};
const own = {
  async look() { const s = await api('/api/voice'); return { ...s, offered: s.offered && !!(globalThis.Worker && globalThis.AudioContext) }; },
  get: () => api('/api/voice/get', {}), stop: () => api('/api/voice/stop', {}), remove: () => api('/api/voice/remove', {}),
};

/** { offered, ready, bytes, phase, done, total, error }. phase: idle, downloading, checking or error. */
export const look = () => (practice ? site : own).look();
export const get = () => (practice ? site : own).get();
export const stop = () => (practice ? site : own).stop();
export async function remove() { close(); await (practice ? site : own).remove(); }

// ---------------------------------------------------------------- speaking

let worker = null, opened = null, next = 0;
const waiting = new Map();
function close() {
  worker?.terminate(); worker = opened = null;
  for (const w of waiting.values()) w.no(new Error('The voice was closed.'));
  waiting.clear();
}
const call = (message) => new Promise((yes, no) => { waiting.set(++next, { yes, no }); worker.postMessage({ ...message, id: next }); });
/** Loads the voice into memory, a few seconds the first time. Safe to call again. */
export function open() {
  if (opened) return opened;
  const w = worker = new Worker(`${HERE}worker.js`, { type: 'module' });
  w.onmessage = ({ data }) => { const x = waiting.get(data.id); waiting.delete(data.id); if (data.error) x?.no(new Error(data.error)); else x?.yes(data.sound); };
  w.onerror = () => { if (worker === w) close(); };
  const file = (p) => (practice ? p.key : HERE + p.url.split('/').pop());
  const started = opened = call({ op: 'open', cache: practice ? CACHE : null, model: practice ? PARTS.map((p) => p.key) : [`${HERE}model.onnx`], voices: Object.fromEntries(ids.map((id, i) => [id, file(STYLES[i])])), program: file(PROGRAM), espeak: file(ESPEAK) });
  started.catch(() => { if (worker === w) close(); });
  return started;
}
/** The sound of one sentence, as numbers at RATE per second. Empty if that turn was cancelled. */
export async function say(text, language, turn) { await open(); return call({ op: 'say', text, language, turn, ...VOICES[language] }); }
/** Every turn before this one is over. */
export const cancel = (turn) => worker?.postMessage({ op: 'cancel', turn });
