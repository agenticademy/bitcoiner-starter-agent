// Turns the user's choice of model into a LangChain chat model. API keys stay on this computer, in
// data/secrets.json, and go only to their own provider.
import { Chat, ModelError, PROVIDERS, checkBase, explain, listModels, make, testTools } from './chat.js';
import { getModel, getSecret, setModel, setSecret } from '../config.js';
import { localModel, startLocal, stopLocal } from './local.js';

export { Chat, ModelError, PROVIDERS, explain, listModels, rawError, testTools } from './chat.js';

let current = null; // { info, chat, padToolCalls, thinking }

export async function connectKey({ provider, apiKey, model, baseURL, remember = true }) {
  const p = PROVIDERS[provider];
  if (!p) throw new ModelError('Unknown provider.');
  apiKey = String(apiKey || '').trim() || getSecret(provider) || '';
  if (!p.custom && !apiKey) throw new ModelError('Paste your API key.');
  if (p.custom) baseURL = checkBase(String(baseURL || '').trim());
  const choice = { provider, baseURL };
  if (!model) model = (await listModels(choice, apiKey)).best;
  const chat = make({ ...choice, model }, apiKey);
  await testTools(chat);
  if (remember) setSecret(provider, apiKey); else setSecret(provider, null);
  stopLocal();
  setModel(remember ? { source: 'key', provider, model, baseURL } : null);
  current = { info: { source: 'key', provider, label: p.label, model, keyEnd: apiKey.slice(-4) }, chat, thinking: provider === 'anthropic' };
  return current.info;
}

export async function connectLocal(id, onState) {
  const { url, entry, ready, fail } = await startLocal(id, onState);
  const chat = new Chat({ model: id, apiKey: 'local', maxRetries: 0, streaming: true, configuration: { baseURL: `${url}/v1` }, timeout: 15 * 60_000, modelKwargs: { max_tokens: 1200, ...entry.sampling, chat_template_kwargs: { enable_thinking: false }, cache_prompt: true } });
  try { await testTools(chat, 10 * 60_000); ready(); } catch (e) { fail(explain(e)); throw e; }
  setModel({ source: 'local', model: id });
  current = { info: { source: 'local', label: 'On this computer', model: entry.label, id }, chat, padToolCalls: !!entry.padToolCalls };
  return current.info;
}

export function disconnectModel({ forgetKey = false } = {}) {
  if (forgetKey && current?.info.provider) setSecret(current.info.provider, null);
  stopLocal();
  setModel(null);
  current = null;
}

export const activeModel = () => current;
export const useModel = (m) => { current = m; }; // tests and evals

/** Brings back the model from last time. */
export async function restoreModel() {
  const saved = getModel();
  if (saved?.source === 'key' && PROVIDERS[saved.provider]) {
    const key = getSecret(saved.provider) || '';
    if (!key && saved.provider !== 'custom') return;
    current = { info: { ...saved, label: PROVIDERS[saved.provider].label, keyEnd: key.slice(-4) }, chat: make(saved, key), thinking: saved.provider === 'anthropic' };
  } else if (saved?.source === 'local' && localModel(saved.model)?.ready) await connectLocal(saved.model).catch((e) => console.error('model:', e.message));
}
