// The memory of the agent: what the user wrote about themselves, and past conversations. Off until
// they turn it on. src/memory.js keeps it, on their own computer.
import { $, alertBox, api, busy, closeDialog, el, lasts, openDialog, setDialog } from './ui.js';
import { openThread, threadNow } from './agent.js';
import { practice } from './site.js';

const WHERE = practice ? 'in this browser' : 'on this computer';
let memory = null;
const label = () => { $('#memory-label').textContent = memory.on ? 'Memory on' : 'Add memory'; $('#memory-button').classList.toggle('on', memory.on); };

export async function initMemory() {
  $('#memory-button').addEventListener('click', openMemory);
  memory = await api('/api/memory'); label();
  // After a reload, the conversation of this tab is still there.
  if (memory.on && memory.chats.some((c) => c.id === threadNow())) await show(threadNow());
}
async function show(id) { const { messages } = await api(`/api/memory/chat?id=${encodeURIComponent(id)}`); openThread(id, messages); }

export async function openMemory() {
  openDialog('Memory', el('p.muted', 'Loading'));
  try { memory = await api('/api/memory'); label(); draw(); } catch (e) { setDialog(alertBox(e)); }
}
function draw() {
  const spot = el('div'), about = el('textarea', { rows: 5, maxLength: 3000, value: memory.about, placeholder: 'For example: I am new to Lightning. I want to run a mainnet node at home. Answer in Spanish.' });
  const change = (what, words) => (e) => busy(e.currentTarget, words, async () => { memory = await api('/api/memory', what()); label(); draw(); }, spot);
  // Coding tools connect over MCP, which has no memory in it: src/mcp.js.
  const goes = el('p.muted.small', `It stays ${WHERE}. With an API key, what you write here and the recent messages of the open conversation go to your provider each time you write to me, which adds a little to the cost. With a free model they never leave your computer. A coding tool does not get any of it.`);
  if (!memory.on) {
    setDialog(el('p', 'With memory on, I know what you tell me about yourself, and our conversations are still here when you come back.'), goes, spot,
      el('div.end', memory.chats.length > 0 && forgetAll(spot), el('button.primary', { onclick: change(() => ({ on: true }), 'Turning it on') }, 'Turn on memory')));
    return;
  }
  const saved = el('span.muted.small', { role: 'status' });
  setDialog(...[
    el('label.field', 'About you and what you want', about),
    el('div.end', saved, el('button.primary', { onclick: (e) => busy(e.currentTarget, 'Saving', async () => { memory = await api('/api/memory', { about: about.value }); saved.textContent = 'Saved'; }, spot) }, 'Save')),
    el('p.muted.small', 'You can also tell me in the chat: "Remember that I use Umbrel."'), spot,
    el('div.row', { style: 'align-items:center' }, el('h3', 'Conversations'), el('button', { onclick: () => { openThread(); closeDialog(); $('#text').focus(); } }, 'New conversation')),
    memory.chats.length ? el('ul.chats', memory.chats.map((c) => el('li',
      el('button.quiet', { 'aria-current': String(c.id === threadNow()), onclick: (e) => busy(e.currentTarget, 'Opening', async () => { await show(c.id); closeDialog(); }, spot) }, el('b', c.title), el('span', when(c.at))),
      el('button.quiet', { 'aria-label': `Delete: ${c.title}`, onclick: (e) => busy(e.currentTarget, '…', async () => { memory = await api('/api/memory/forget', { id: c.id }); if (c.id === threadNow()) openThread(); draw(); }, spot) }, '✕')))) : el('p.muted', 'None yet. The next one stays here.'),
    goes,
    el('div.end', forgetAll(spot), el('button', { onclick: change(() => ({ on: false }), 'Turning it off') }, 'Turn off'))]);
}
const when = (at) => { const s = (Date.now() - at) / 1000; return s < 60 ? 'now' : `${lasts(s).split(' ').slice(0, 2).join(' ')} ago`; };
/** Asks once more, in the same place. */
function forgetAll(spot) {
  return el('button.quiet', { onclick: () => spot.replaceChildren(el('div.warn', 'This deletes what I know about you and every conversation. It cannot be undone.'),
    el('div.end', { style: 'margin-top:8px' }, el('button', { onclick: () => spot.replaceChildren() }, 'Cancel'), el('button.danger', { onclick: (e) => busy(e.currentTarget, 'Deleting', async () => { memory = await api('/api/memory/forget', {}); openThread(); draw(); }, spot) }, 'Forget everything'))) }, 'Forget everything');
}
