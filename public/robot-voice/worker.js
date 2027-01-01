// SPDX-License-Identifier: GPL-3.0-or-later (this file and phonemes.js, because they run eSpeak NG: see NOTICE.txt)
// Kokoro on the visitor's device: text in, sound out, away from the page's own thread. The page (public/kokoro.js)
// talks to it with messages only, and starts it once every big file is on the device, so nothing here spends data.
import * as ort from "./ort.wasm.min.mjs";
import createSpeak from "./espeak-ng.js";
import { LANGUAGES, phonemes } from "./phonemes.js";
import { robot } from "./robot.js";
import { VOCAB } from "./vocab.js";

const RATE = 24000, STYLE = 256;
let ready = null;

async function open({ cache: name, model, voices, program, espeak }) {
  // On a website the files are in the browser's cache. The dashboard of this computer serves its own.
  const cache = name && await caches.open(name);
  const read = async (url) => { const hit = cache ? await cache.match(url) : await fetch(url); if (!hit?.ok) throw new Error(`Not downloaded: ${url}`); return hit.arrayBuffer(); };
  const parts = await Promise.all(model.map(read));
  const whole = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) { whole.set(new Uint8Array(p), at); at += p.byteLength; }
  ort.env.wasm.wasmBinary = await read(program);
  ort.env.wasm.wasmPaths = new URL("./", import.meta.url).href;
  // Half of the cores at most: the agent may still be writing the next sentence.
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;
  const session = await ort.InferenceSession.create(whole, { executionProviders: ["wasm"] });

  // eSpeak NG's data for four languages, back at the places its program expects.
  const pack = await read(espeak), head = new DataView(pack).getUint32(0, true);
  const { size, files } = JSON.parse(new TextDecoder().decode(new Uint8Array(pack, 4, head)));
  const data = new Uint8Array(size);
  let from = 4 + head;
  for (const [start, length] of files) { data.set(new Uint8Array(pack, from, length), start); from += length; }
  const module = await createSpeak({ getPreloadedPackage: () => data.buffer });
  const speak = await new module.eSpeakNGWorker();

  const styles = {};
  for (const [id, url] of Object.entries(voices)) styles[id] = new Float32Array(await read(url));
  return { session, speak, styles };
}

async function say({ text, language, voice, shift, speed, pitch }) {
  const { session, speak, styles } = await ready;
  speak.set_voice(LANGUAGES[language]);
  const ids = [...phonemes(text, language, (part) => speak.synthesize_ipa(part).ipa)].map((c) => VOCAB[c]).filter((x) => x !== undefined).slice(0, 509);
  if (!ids.length) return new Float32Array(0);
  const out = await session.run({
    input_ids: new ort.Tensor("int64", BigInt64Array.from([0, ...ids, 0], BigInt), [1, ids.length + 2]),
    style: new ort.Tensor("float32", styles[voice].slice(ids.length * STYLE, (ids.length + 1) * STYLE), [1, STYLE]),
    speed: new ort.Tensor("float32", [speed / shift], [1]),
  });
  return robot(Object.values(out)[0].data, RATE, { shift, pitch });
}

let queue = Promise.resolve();
let current = 0; // the page's turn: what belongs to an earlier one is not said
self.onmessage = ({ data }) => {
  if (data.op === "cancel") { current = data.turn; return; }
  queue = queue.then(async () => {
    try {
      if (data.op === "open") { ready = open(data); await ready; self.postMessage({ id: data.id }); return; }
      const sound = data.turn < current ? new Float32Array(0) : await say(data);
      self.postMessage({ id: data.id, sound }, [sound.buffer]);
    } catch (err) { self.postMessage({ id: data.id, error: String(err?.message ?? err) }); }
  });
};
