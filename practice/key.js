// The visitor's own API key, used from this page: it goes from their browser to the provider they
// chose and nowhere else. It is kept for this tab only, and closing the tab forgets it. Loaded only
// when someone opens "Add a model".
import { ModelError, PROVIDERS, listModels, make, testTools } from '../src/models/chat.js';

export { explain, ModelError } from '../src/models/chat.js';
const SLOT = 'bitcoiner-key';
const saved = () => { try { return JSON.parse(sessionStorage.getItem(SLOT)); } catch { return null; } };
const keyOf = (provider, apiKey) => {
  const key = String(apiKey || '').trim() || (saved()?.provider === provider && saved().apiKey);
  if (!key) throw new ModelError('Paste your API key.');
  return key;
};
const ready = ({ provider, model, apiKey }) => ({ info: { source: 'key', provider, label: PROVIDERS[provider].label, model, keyEnd: apiKey.slice(-4) }, chat: make({ provider, model }, apiKey), thinking: provider === 'anthropic' });

/** A page may only call the addresses its site allows, so a server of the visitor's own is left out. */
export const providers = () => Object.entries(PROVIDERS).filter(([, p]) => !p.custom).map(([id, { label, note, keyUrl }]) => ({ id, label, note, keyUrl, saved: saved()?.provider === id }));
export const list = ({ provider, apiKey }) => listModels({ provider }, keyOf(provider, apiKey));
export async function connectKey({ provider, apiKey, model }) {
  apiKey = keyOf(provider, apiKey);
  const choice = { provider, apiKey, model: model || (await listModels({ provider }, apiKey)).best }, m = ready(choice);
  await testTools(m.chat);
  try { sessionStorage.setItem(SLOT, JSON.stringify(choice)); } catch { /* then it lasts until the page reloads */ }
  return m;
}
/** The one of this tab, after a reload. */
export const restore = () => { const s = saved(); return s && PROVIDERS[s.provider] ? ready(s) : null; };
export const forget = () => { try { sessionStorage.removeItem(SLOT); } catch { /* nothing was kept */ } };
