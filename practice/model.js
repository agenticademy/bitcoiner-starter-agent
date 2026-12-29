// A free model that runs inside the visitor's browser, on their graphics card, with wllama
// (llama.cpp for the web). The file comes from Hugging Face and stays in this browser. No key, no
// server and no bill. The agent talks to it as to any OpenAI-style server: see answer() below.
import { MODELS } from '../src/models/catalog.js'; // the same file as in the real dashboard

const GB = 1e9;
let engine = null, loading = null, state = { phase: 'idle' }, listener = () => {}, checked = null;
const set = (s) => { state = s; listener(state); };
export const localState = () => state;
export const onLocal = (fn) => { listener = fn; };

/** Why this browser cannot run one, or null. */
async function problem() {
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) return 'A phone cannot run these models. Use an API key, or open this page on a computer.';
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null);
  if (!gpu) return 'This browser cannot use the graphics card, and without it a model takes minutes to answer. Chrome or Edge on a computer usually can.';
  if (gpu.info?.isFallbackAdapter) return 'This computer has no graphics card the browser can use, and without one a model takes minutes to answer.';
  return null;
}
export async function offers() {
  const why = globalThis.PRACTICE_ANY_GPU ? null : (checked ??= await problem() || ''), memory = navigator.deviceMemory || 0; // Chrome says at most 8, others nothing
  return {
    supported: !why, why, memoryGB: memory,
    models: await Promise.all(MODELS.map(async (m) => ({ ...m, page: `https://huggingface.co/${m.repo}`, fits: !memory || memory >= 8, tight: false, ready: await cached(m), partial: false }))),
  };
}
const urlOf = (m) => `https://huggingface.co/${m.repo}/resolve/${m.commit}/${m.file}`;
async function cached(m) { try { return !!engine?.modelManager && (await engine.modelManager.getModels()).some((x) => x.url === urlOf(m)); } catch { return false; } }

export function stopLocal() { loading?.abort(); }
export async function removeLocal(id) {
  const m = MODELS.find((x) => x.id === id);
  await (await engine?.modelManager.getModels())?.find((x) => x.url === urlOf(m))?.remove();
}

/** Downloads a model (once), starts it and returns { info, chat } for the agent. */
export async function connectLocal(id) {
  const m = MODELS.find((x) => x.id === id), ctl = loading = new AbortController();
  set({ phase: 'downloading', id, what: 'the model', done: 0, total: m.bytes });
  try {
    const { free } = await navigator.storage.estimate().then((e) => ({ free: e.quota - e.usage }), () => ({ free: Infinity }));
    if (free < m.bytes * 1.05 && !(await cached(m))) throw new Error(`This browser has ${(free / GB).toFixed(1)} GB left for pages, and the model takes ${(m.bytes / GB).toFixed(1)} GB.`);
    const { Wllama } = await import('@wllama/wllama');
    if (engine?.isModelLoaded()) await engine.exit();
    engine ||= new Wllama({ default: new URL('parts/wllama.wasm', document.baseURI).href }, { suppressNativeLog: true });
    engine.setCompat({ wasm: new URL('parts/wllama-compat.wasm', document.baseURI).href });
    await engine.loadModelFromUrl(urlOf(m), {
      n_ctx: 12288, n_parallel: 1, jinja: true, reasoning: false, signal: ctl.signal,
      progressCallback: ({ loaded, total }) => set(loaded < total ? { phase: 'downloading', id, what: 'the model', done: loaded, total } : { phase: 'loading', id }),
    });
    if (ctl.signal.aborted) throw new Error('stopped');
    set({ phase: 'ready', id });
    return { info: { id, source: 'local', model: m.label, label: 'in this browser' }, chat: await chatFor(m) };
  } catch (e) {
    set(ctl.signal.aborted ? { phase: 'idle' } : { phase: 'error', id, error: /space|quota/i.test(e.message) ? 'This browser has no room for it. A private window gives pages little space, so try a normal one.' : /fetch|network/i.test(e.message) ? 'The download stopped. Check your connection and press Download again: it goes on where it was.' : `It did not start here: ${e.message}` });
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
