// The providers of models and how to talk to them, for the dashboard's server (providers.js) and for
// the page on the website, which runs in a web page (practice/key.js).
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatOpenAICompletions } from '@langchain/openai';

// In a web page the visitor's own key goes from their browser straight to the provider. The libraries
// want to hear that this is on purpose, and Gemini refuses the headers they add about themselves.
const IN_PAGE = typeof document === 'undefined' ? undefined : {
  dangerouslyAllowBrowser: true,
  fetch: (url, init) => {
    const headers = new Headers(init?.headers);
    for (const name of [...headers.keys()]) if (name.startsWith('x-stainless-')) headers.delete(name);
    return fetch(url, { ...init, headers });
  },
};

export const PROVIDERS = {
  anthropic: { label: 'Anthropic', keyUrl: 'https://console.anthropic.com/settings/keys', prefer: [/^claude-sonnet-5/, /^claude-haiku-5/, /^claude-/], fallback: 'claude-sonnet-5-6' },
  openai: { label: 'OpenAI', baseURL: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', prefer: [/^gpt-5-mini$/, /^gpt-[5-9][\w.]*-mini$/, /^gpt-[5-9]/], only: /^(gpt-[5-9]|o\d)(?!.*(audio|image|realtime|transcribe|tts|search|codex))/, fallback: 'gpt-5-mini' },
  openrouter: { label: 'OpenRouter', note: 'Has free models', baseURL: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', prefer: [/^openrouter\/free$/], fallback: 'openrouter/free' },
  google: { label: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey', prefer: [/gemini-[\d.]+-flash$/, /gemini-.*flash/], only: /gemini/, fallback: 'gemini-flash-latest' },
  custom: { label: 'Other (OpenAI-compatible)', note: 'Ollama, LM Studio, vLLM or any server with an OpenAI-style API', custom: true, prefer: [/./], fallback: '' },
};

export class ModelError extends Error { fromModel = true; }

// LangChain would download a tokenizer from the internet to count tokens. Nothing here needs the
// exact number, and with a local model nothing should leave this computer, so estimate it.
export class Chat extends ChatOpenAICompletions { async getNumTokens(text) { return Math.ceil(String(text).length / 4); } }
export function make({ provider, model, baseURL }, apiKey) {
  // Thinking counts as output, so a low limit could end a turn before its answer.
  if (provider === 'anthropic') return new ChatAnthropic({ model, apiKey, maxTokens: 16000, maxRetries: 1, streaming: true, clientOptions: IN_PAGE });
  return new Chat({
    model, apiKey: apiKey || 'none', maxRetries: 1, streaming: true,
    configuration: { baseURL: provider === 'custom' ? baseURL : PROVIDERS[provider].baseURL, ...IN_PAGE },
  });
}

/** The provider's own words, for the terminal window, without a key it may have echoed. */
export const rawError = (e) => String(e.message || e).replace(/(sk|key|AIza|hf_)[\w-]{8,}/gi, '[key]').split('\n')[0].slice(0, 1000);
/** Says what went wrong in words. */
export function explain(e) {
  const status = e.status || e.response?.status, text = rawError(e);
  if (status === 401 || status === 403) return 'The provider refused this key. Check that you copied all of it and that it is active.';
  if (status === 402 || /quota|billing|credit/i.test(text)) return 'The provider says this account has no credit left for that model.';
  if (status === 404) return 'The provider does not have that model, or this key may not use it.';
  if (status === 429) return 'The provider is limiting requests. Wait a minute and try again.';
  if (/ECONNREFUSED|fetch failed|Connection error|ENOTFOUND|timed? ?out/i.test(text)) return 'I could not reach the model. Check that its server is running and the address is right.';
  if (/\bthinking\b.*\bblock|`signature`/i.test(text)) return 'The model could not go on with this chat. Open the dashboard in a new tab to start a new one.';
  if (/prompt is too long|context.{0,20}(length|window|size)|maximum context/i.test(text)) return 'This chat got too long for the model. Open the dashboard in a new tab to start a new one.';
  const said = short(text.replace(/^\d{3} /, '').replace(/ \(path: [^)]*\)$/, ''));
  if (status >= 500) return `The model's server had a problem. Try again in a minute. It said: ${said}`;
  return status >= 400 ? `The provider did not accept this request. It said: ${said}` : said;
}
/** Cut between words, and visibly. */
const short = (t, max = 220) => (t.length <= max ? t : `${t.slice(0, max).replace(/\s+\S*$/, '')}…`);

export async function listModels({ provider, baseURL }, apiKey) {
  const p = PROVIDERS[provider];
  const url = provider === 'anthropic' ? 'https://api.anthropic.com/v1/models?limit=100' : `${p.custom ? baseURL : p.baseURL}/models`;
  const headers = provider === 'anthropic' ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', ...(IN_PAGE && { 'anthropic-dangerous-direct-browser-access': 'true' }) } : apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  let r;
  try { r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) }); } catch { throw new ModelError(explain(new Error('fetch failed'))); }
  if (!r.ok) throw new ModelError(explain({ status: r.status, message: `HTTP ${r.status}` }));
  const body = await r.json();
  let list = body.data || body.models || [];
  if (provider === 'openrouter') list = list.filter((m) => m.supported_parameters?.includes('tools') || m.id === 'openrouter/free');
  const ids = [...new Set(list.map((m) => String(m.id || m.name || '').replace(/^models\//, '')).filter((id) => id && (!p.only || p.only.test(id))))];
  const best = p.prefer.map((re) => ids.find((id) => re.test(id))).find(Boolean) || p.fallback || ids[0];
  return { models: ids.slice(0, 400), best };
}

const PROBE = { type: 'function', function: { name: 'report_ready', description: 'Report that you are ready.', parameters: { type: 'object', properties: { ready: { type: 'boolean' } }, required: ['ready'] } } };
/** A model that cannot call tools cannot run a node, so ask it to call one before accepting it. */
export async function testTools(chat, timeout = 60000) {
  let reply;
  try { reply = await chat.bindTools([PROBE]).invoke('Call the tool report_ready with ready set to true.', { signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw new ModelError(explain(e)); }
  if (!reply.tool_calls?.some((c) => c.name === 'report_ready')) throw new ModelError('This model answered, but it did not use a tool when asked to. It cannot run your nodes. Pick a model that supports tool calling.');
}

export const checkBase = (url) => {
  let u;
  try { u = new URL(url); } catch { throw new ModelError('That address is not valid. It looks like http://127.0.0.1:11434/v1'); }
  if (!/^https?:$/.test(u.protocol)) throw new ModelError('The address must start with http:// or https://');
  if (u.protocol === 'http:' && !/^(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.host)) throw new ModelError('Use https:// for a server outside your home network, so your key is not sent in the clear.');
  return url.replace(/\/+$/, '');
};
