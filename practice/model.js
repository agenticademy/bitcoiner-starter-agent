// A free model that runs inside the visitor's browser, on their graphics card, with wllama
// (llama.cpp for the web). The file comes from Hugging Face and stays in this browser. No key, no
// server and no bill. The agent talks to it as to any OpenAI-style server: see answer() below.
import { MODELS } from '../src/models/catalog.js'; // the same file as in the real dashboard

let full = false; // this browser ran out of room, whatever it says it has
let engine = null, loading = null, state = { phase: 'idle' }, listener = () => {}, checked = null;
const set = (s) => { state = s; listener(state); };
export const localState = () => state;
export const onLocal = (fn) => { listener = fn; };

/** Why this browser cannot run one, or null. */
async function problem() {
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) return 'A phone cannot run these models. Use an API key, or open this page on a computer.';
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null);
  if (!gpu) return 'This browser cannot use the graphics card, and without it a model takes minutes to answer. Chrome or Edge on a computer usually can. Tor Browser cannot: there, set up your own dashboard with another browser, start its Tor card and press "Open it in Tor Browser": the model then runs on your computer and answers in Tor Browser.';
  if (gpu.info?.isFallbackAdapter) return 'This computer has no graphics card the browser can use, and without one a model takes minutes to answer.';
  return null;
}
const NO_ROOM = 'This window has no room for the model. Download it with another browser, using the link below, and then press "Use a file I have" here.';
/** How much this browser still lets the page keep, and how much it keeps already. Private windows get little, whatever the disk has. */
async function space() {
  try { const e = await navigator.storage.estimate(); return { free: e.quota - e.usage, used: e.usage }; } catch { return { free: Infinity, used: Infinity }; }
}
const room = async (m) => { const { free } = await space(); return { free, ok: !full && free >= m.bytes * 1.05 }; };
async function runner() {
  if (engine) return engine;
  const { Wllama } = await import('@wllama/wllama');
  engine ||= new Wllama({ default: new URL('parts/wllama.wasm', document.baseURI).href }, { suppressNativeLog: true });
  engine.setCompat({ wasm: new URL('parts/wllama-compat.wasm', document.baseURI).href });
  return engine;
}
async function offer(m, memory) {
  const ready = await cached(m), { free, ok } = await room(m);
  return { ...m, page: `https://huggingface.co/${m.repo}`, url: urlOf(m), fits: !memory || memory >= 8, tight: false, ready, short: ready || ok ? null : { free: Math.max(0, free) } };
}
export async function offers() {
  const why = globalThis.PRACTICE_ANY_GPU ? null : (checked ??= await problem() || ''), memory = navigator.deviceMemory || 0; // Chrome says at most 8, others nothing
  return {
    supported: !why, why, memoryGB: memory,
    models: await Promise.all(MODELS.map((m) => offer(m, memory))),
  };
}
const urlOf = (m) => `https://huggingface.co/${m.repo}/resolve/${m.commit}/${m.file}`;
/** Is the whole file in this browser? The runner is loaded to look only if something that big is there. */
async function cached(m) { try { return (await space()).used >= m.bytes && (await (await runner()).modelManager.getModels()).some((x) => x.url === urlOf(m)); } catch { return false; } }

export function stopLocal() { loading?.abort(); }
export async function removeLocal(id) {
  const m = MODELS.find((x) => x.id === id);
  await (await engine?.modelManager.getModels())?.find((x) => x.url === urlOf(m))?.remove();
}

/** Downloads a model (once), or takes the file the visitor already has, starts it and returns { info, chat } for the agent. */
export async function connectLocal(id, file = null) {
  const m = MODELS.find((x) => x.id === id);
  if (file && file.size !== m.bytes) { set({ phase: 'error', id, error: `That is not the file I need, or its download did not finish. It is called ${m.file} and has ${m.bytes.toLocaleString('en-US')} bytes.` }); return null; }
  const ctl = loading = new AbortController();
  set(file ? { phase: 'loading', id } : { phase: 'downloading', id, what: 'the model', done: 0, total: m.bytes });
  try {
    await runner();
    if (engine.isModelLoaded()) await engine.exit();
    const how = { n_ctx: 12288, n_parallel: 1, jinja: true, reasoning: false }, stored = !file && await cached(m);
    if (file) await engine.loadModel([file], how); // read from the disk as it goes: no download and no copy
    else {
      if (!stored && !(await room(m)).ok) throw new DOMException('no room', 'QuotaExceededError');
      await engine.loadModelFromUrl(urlOf(m), { ...how, signal: ctl.signal, progressCallback: ({ loaded, total }) => set(loaded < total ? { phase: 'downloading', id, what: 'the model', done: loaded, total } : { phase: 'loading', id }) });
    }
    if (ctl.signal.aborted) throw new Error('stopped');
    set({ phase: 'ready', id });
    return { info: { id, source: 'local', model: m.label, label: 'in this browser' }, chat: await chatFor(m) };
  } catch (e) {
    const noRoom = e.name === 'QuotaExceededError' || /quota|no space/i.test(e.message);
    if (noRoom) { full = true; await engine?.cacheManager.delete(urlOf(m)).catch(() => {}); } // the part it stored is of no use
    set(ctl.signal.aborted ? { phase: 'idle' } : { phase: 'error', id, error: noRoom ? NO_ROOM : /memory|allocation/i.test(`${e.name} ${e.message}`) ? 'There is not enough free memory for it. Close other tabs or programs and try again, or use an API key.' : /fetch|network/i.test(e.message) ? 'The download stopped. Check your connection and press Download again: it goes on where it was.' : `It did not start here: ${e.message}` });
    return null;
  } finally { if (loading === ctl) loading = null; }
}
export async function disconnectLocal() { await engine?.exit().catch(() => {}); set({ phase: 'idle' }); }

async function chatFor(m) {
  const { ChatOpenAICompletions } = await import('@langchain/openai');
  class Chat extends ChatOpenAICompletions { async getNumTokens(text) { return Math.ceil(String(text).length / 4); } }
  return new Chat({
    model: m.id, apiKey: 'none', maxRetries: 0, streaming: true, timeout: 15 * 60_000,
    configuration: { baseURL: 'https://in-this-page.invalid/v1', dangerouslyAllowBrowser: true, fetch: answer },
    modelKwargs: { max_tokens: 900, ...m.sampling, chat_template_kwargs: { enable_thinking: false }, cache_prompt: true },
  });
}
/** Answers LangChain's request to an "OpenAI server" with the engine in this page. Nothing goes out. */
async function answer(url, init) {
  const { stream, stream_options, ...body } = JSON.parse(init.body), encode = new TextEncoder();
  return new Response(new ReadableStream({
    async start(out) {
      const send = (x) => out.enqueue(encode.encode(`data: ${typeof x === 'string' ? x : JSON.stringify(x)}\n\n`));
      try { await engine.createChatCompletion({ ...body, stream: true, abortSignal: init.signal, onData: send }); send('[DONE]'); out.close(); }
      catch (e) { out.error(e); }
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}
