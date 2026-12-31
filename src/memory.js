// What the agent may remember, if the user turns it on: what they wrote about themselves, and their
// past conversations. It all stays in data/memory.json (in the practice version, in the browser's
// own storage) and is off until they ask for it. Only the words of the user and the agent's answers are
// kept, never what the nodes answered in between. A message with a secret is stopped before it gets here.
import { getMemory, setMemory } from './config.js';

const CHATS = 50, MESSAGES = 200, ABOUT = 3000, LONG = 12_000;
const load = () => ({ on: false, about: '', chats: [], ...getMemory() });
const titleOf = (text) => { const t = text.replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 57)}...` : t; };

export function memoryView() {
  const { on, about, chats } = load();
  return { on, about, chats: chats.map(({ id, title, at, messages }) => ({ id, title, at, count: messages.length })) };
}
export const chatOf = (id) => load().chats.find((c) => c.id === id) || null;
/** What the user wrote about themselves, for the model. Empty while memory is off. */
export const aboutUser = () => { const m = load(); return m.on ? m.about : ''; };

export function changeMemory({ on, about }) {
  const m = load();
  if (on !== undefined) m.on = !!on;
  if (about !== undefined) m.about = String(about).trim().slice(0, ABOUT);
  setMemory(m);
  return memoryView();
}
/** One conversation, or everything, what they wrote about themselves too. */
export function forget(id) {
  const m = load();
  setMemory(id ? { ...m, chats: m.chats.filter((c) => c.id !== id) } : { on: m.on, about: '', chats: [] });
  return memoryView();
}
/** Adds to a conversation, the newest first. who: 'me' or 'it'. */
export function keep(id, who, text) {
  const m = load();
  if (!m.on || !id || !text) return;
  const was = m.chats.find((c) => c.id === id) || { id, title: '', messages: [] };
  const chat = { ...was, title: was.title || titleOf(text), at: Date.now(), messages: [...was.messages, { who, text: text.slice(0, LONG) }].slice(-MESSAGES) };
  setMemory({ ...m, chats: [chat, ...m.chats.filter((c) => c.id !== id)].slice(0, CHATS) });
}

/** "Remember that ..." writes a line to what the agent knows. Done here, so no model decides what stays. */
const REMEMBER = /^\s*(?:please,? |por favor,? )?(?:remember(?: that)?|recuerda(?: que)?|recordá(?: que)?|acordate(?: de)?(?: que)?)[ :,]+(\S[\s\S]{2,400})$/i;
export function rememberFrom(text) {
  const m = load(), what = !/\?\s*$/.test(text) && REMEMBER.exec(text)?.[1].trim();
  if (!m.on || !what || m.about.includes(what)) return false;
  if (m.about.length + what.length + 3 > ABOUT) return false;
  setMemory({ ...m, about: `${m.about ? `${m.about}\n` : ''}- ${what}` });
  return true;
}
