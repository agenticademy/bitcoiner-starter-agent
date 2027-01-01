// The agent at the center: its moods, the conversation, and the approvals it waits for.
import { $, api, copyButton, el, markdown, num, ownTabLink, riskBox } from './ui.js';
import { MODE, framed, practice, server } from './site.js';
import { mood as show, react } from './character.js';
import { rest, workOn } from './focus.js';
import { answer, hush, initVoice } from './voice.js';

const agent = $('#agent'), log = $('#log'), mood = $('#mood'), text = $('#text'), center = $('#center');
let deps = {}, status = null, sending = null;
let aloud = false; // the question came by voice, so the answer goes out by voice
let held = 0, draft = null; // until when the words under the agent stay, and what was typed before the mic opened
let thread = crypto.randomUUID();
try { thread = (sessionStorage.thread ||= thread); } catch { /* a browser may refuse storage inside another site */ }

/** Shows a kept conversation and goes on with it, or starts an empty one. */
export function openThread(id = crypto.randomUUID(), messages = []) {
  sending?.abort(); hush();
  thread = id; try { sessionStorage.thread = id; } catch { /* then until the page reloads */ }
  $('#asks').querySelectorAll('.own').forEach((n) => n.remove());
  log.replaceChildren(); center.classList.toggle('talking', messages.length > 0);
  for (const m of messages) add(m.who === 'me' ? el('div.msg.me', m.text) : el('div.msg.it', ...markdown(m.text)));
  if (status) setAgentStatus(status);
}
export const threadNow = () => thread;

export function initAgent(d) {
  deps = d;
  if (practice) text.placeholder = 'Ask about running a node';
  agent.addEventListener('click', () => (talks() ? text.focus() : deps.openModel()));
  $('#chat').addEventListener('submit', (e) => { e.preventDefault(); if (sending) { hush(); sending.abort(); } else say(text.value); });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!sending) say(text.value); } });
  text.addEventListener('input', grow);
  initVoice({
    ready: () => talks() || (needsModel(), false),
    busy: () => !!sending,
    hear: (words) => { if (words) { draft ??= text.value; text.value = words; } else if (draft !== null) { text.value = draft; draft = null; } grow(); },
    ask: (words) => say(words, true),
    mood: (name, words) => { held = name ? Infinity : Date.now() + 8000; setMood(name, words); },
    calm: () => { held = 0; if (status) setAgentStatus(status); },
  });
}
const grow = () => { text.style.height = 'auto'; text.style.height = `${Math.min(text.scrollHeight, 130)}px`; };

/** The agent is there to talk to: with a model, or on the website, where it knows some questions without one. */
const talks = () => practice || status?.model.active;
const MOODS = { '': 'idle', acting: 'working', listening: 'idle' };
function setMood(name, words) { for (const c of ['thinking', 'acting', 'asking', 'asleep', 'listening']) agent.classList.toggle(c, c === name); mood.textContent = words; show(MOODS[name] || name); }
export function setAgentStatus(s) {
  status = s;
  if (sending || $('#asks').children.length || Date.now() < held) return;
  const m = s.model, tool = m.harness.connected ? m.harness.name : null;
  if (m.active) setMood('', `Ready. Using ${m.active.model}.`);
  else if (tool) setMood('', `${tool} is connected. Ask it about your nodes.`);
  else if (['downloading', 'checking', 'loading'].includes(m.local.phase)) setMood('thinking', 'Getting your model ready.');
  else if (practice) setMood('', practice.guide.words());
  else setMood('asleep', 'Add a model and I can talk. Until then I still tell you the next step.');
  chips();
}

function chips() {
  if (log.children.length && talks()) return $('#chips').replaceChildren();
  const list = practice
    ? [['Set up my first node', () => say('Set up my first node')], ['What do I need?', () => say('What do I need?')], ['Explain the test networks', () => say('Explain the test networks')]]
    : status.model.active
    ? [['Check my setup', () => say('Check my setup and tell me how it looks.')], ['What can this computer run?', () => say('What can this computer run, and what should I start first?')], ['Explain the test networks', () => say('Explain the difference between regtest, signet and testnet4.')]]
    : /run\?$/.test(status.next.ask || '') ? [] : [['See what fits this computer', deps.planDialog]];
  return $('#chips').replaceChildren(...list.map(([label, go]) => el('button', { type: 'button', onclick: go }, label)));
}

const atEnd = () => { log.scrollTop = log.scrollHeight; };
function add(node) { log.append(node); center.classList.add('talking'); atEnd(); return node; }

/** Used by buttons elsewhere on the page that hand a question to the agent. */
export function talkingAbout(question) {
  if (talks()) return say(question);
  add(el('div.msg.me', question));
  return needsModel();
}
function needsModel() {
  if (['downloading', 'checking', 'loading'].includes(status?.model.local.phase)) { add(el('div.msg.it', 'Your model is still getting ready. Ask me again when the button at the top shows its name.')); return; }
  const tool = status?.model.harness.connected && status.model.harness.name;
  add(el('div.msg.it', el('p', tool ? `Your model is in ${tool}, so ask it there. It sees the same nodes, and what it does shows up here.` : 'I need a model before I can answer that. You can use your coding tool, an API key, or a free model that runs on this computer.'),
    !tool && el('div', el('button.primary', { onclick: () => deps.openModel() }, 'Add a model'))));
}

/** Another AI agent in this browser asks, over WebMCP. It gets a conversation of its own, and the person sees it here. */
let waitingOutside = null; // ends its call when the person moves on without answering an approval
export async function askFromOutside(request) {
  if (sending || $('#asks').children.length) return { error: 'The agent is busy, or waits for the user. Try again in a moment.' };
  if (!talks()) return { error: 'This dashboard has no model yet, so its agent cannot answer. The user adds one with "Add a model".' };
  hush(); aloud = false; held = 0;
  $('#chips').replaceChildren();
  add(el('p.muted.small', 'Another AI agent in this browser asks:'));
  const said = await turn({ text: request, thread: crypto.randomUUID(), outside: true }, add(el('div.msg.me', request)));
  return said ? { answer: said } : { error: 'The agent did not finish.' };
}

async function say(words, byVoice = false) {
  words = words.trim();
  if (!words) return;
  waitingOutside?.('');
  aloud = byVoice; held = 0; hush();
  if (!byVoice) { text.value = ''; grow(); }
  $('#chips').replaceChildren(); $('#asks').querySelectorAll('.own').forEach((n) => n.remove());
  const mine = add(el('div.msg.me', words));
  await turn({ text: words }, mine);
}

async function turn(body, mine) {
  const ctl = sending = new AbortController(), steps = new Map();
  let bubble = null, raw = '', paused = false, said = '', later = null;
  $('#send').textContent = 'Stop'; $('#send').classList.remove('primary');
  setMood('thinking', 'Thinking');
  const slow = setTimeout(() => { if (sending === ctl && !raw && !steps.size) mood.textContent = status.model.active?.source === 'local' ? 'Reading everything for the first time. The next answers are faster.' : 'Still thinking'; }, 12000);
  const on = {
    token: (e) => { raw += e.text; bubble ||= add(el('div.msg.it')); bubble.replaceChildren(...markdown(raw)); atEnd(); },
    calling: () => { if (!raw.trim()) bubble?.remove(); bubble = null; raw = ''; },
    retract: () => { bubble?.remove(); bubble = null; raw = ''; },
    tool: (e) => { setMood('acting', e.status === 'running' ? e.label : 'Thinking'); if (e.status !== 'running') setMood('thinking', 'Thinking'); showStep(steps, e); },
    approval: (e) => { paused = true; later = askHere(e.asks, body); answer(`I need your yes first: ${e.asks.map((a) => a.title).join('. ')}`, aloud); },
    answer: (e) => { said = e.text; react('done'); bubble ||= add(el('div.msg.it')); bubble.replaceChildren(...markdown(e.text)); atEnd(); answer(e.text, aloud); },
    error: (e) => { react('error'); add(el('div.msg.bad', e.text)); },
    remembered: () => { add(el('p.muted.small', 'Saved to memory.')); },
    secret: (e) => { react('no'); mine?.replaceChildren('[A secret, removed]'); add(el('div.msg.bad', e.text)); },
  };
  try {
    const r = await server.fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': MODE }, body: JSON.stringify({ thread, ...body }), signal: ctl.signal });
    const noModel = r.status === 409 && !status?.model.active;
    if (noModel) needsModel();
    else if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The dashboard did not answer.');
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    while (!noModel) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += value;
      const events = rest.split('\n\n'); rest = events.pop();
      for (const ev of events) if (ev.startsWith('data: ')) { const e = JSON.parse(ev.slice(6)); on[e.type]?.(e); }
    }
  } catch (e) { if (!ctl.signal.aborted) add(el('div.msg.bad', e.message)); else add(el('p.muted.small', 'Stopped.')); }
  clearTimeout(slow);
  if (sending === ctl) sending = null;
  $('#send').textContent = 'Send'; $('#send').classList.add('primary');
  if (paused) setMood('asking', 'I need your yes before I go on.'); // and the node it asks about stays lit
  else { setAgentStatus(status); rest(); }
  document.dispatchEvent(new Event('visibilitychange')); // refresh the cards now
  return later || said;
}

/** Mining is always on the practice node, so that tool does not name it. */
const nodeOf = (tool, args) => args?.node || (tool === 'mine_practice_blocks' ? 'btc-regtest' : null);
function showStep(steps, e) {
  const node = nodeOf(e.name, e.args);
  if (node) workOn(node);
  if (e.status === 'failed') react('error');
  let d = steps.get(e.id);
  if (!d) { d = add(el('details.did', el('summary', ''))); steps.set(e.id, d); }
  const what = [e.args?.node, e.args?.method, e.args?.setting && `${e.args.setting} ${e.args.value}`, e.args?.search].filter(Boolean).join(', ');
  d.className = `did ${e.status}`;
  d.firstChild.textContent = `${e.from ? `${e.from}: ` : ''}${e.label}${what ? ` (${what})` : ''}`;
  if (e.text) { d.querySelector('pre')?.remove(); d.append(el('pre', e.text)); }
  atEnd();
}

/** An unsigned transaction the agent built: what it does, in full, and the ways to take it to a wallet. */
export function showDraft(t) {
  if (log.querySelector(`[data-id="${t.id}"]`)) return;
  const amount = (s) => `${num(s)} sats (${(s / 1e8).toFixed(8)} BTC)`, row = (name, ...v) => el('div', el('dt', name), el('dd', ...v));
  const save = () => {
    const a = el('a', { href: URL.createObjectURL(new Blob([Uint8Array.from(atob(t.psbt), (c) => c.charCodeAt(0))])), download: `unsigned-${t.network}-${t.id.slice(0, 6)}.psbt` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  add(el('section.draft', { 'data-id': t.id, 'aria-label': 'Transaction ready to sign' },
    el('strong', 'Ready to sign, not sent', el(`span.${t.network === 'mainnet' ? 'real' : 'yours'}`, t.network === 'mainnet' ? 'real money' : t.network)),
    el('dl', t.pays.map((p) => row('Pays', amount(p.sats), el('code', p.address))), t.message && row('Writes in public', t.message),
      t.change && row('Change', amount(t.change.sats), el('code', t.change.address)), row('Fee', `${num(t.fee)} sats, ${t.rate} per vbyte`),
      row('Spends', `${t.spends.length} coin${t.spends.length > 1 ? 's' : ''}, ${amount(t.spends.reduce((s, c) => s + c.sats, 0))}`, el('details', el('summary.muted', 'Which ones'), t.spends.map((c) => el('div', el('code', c.coin), ` ${num(c.sats)} sats`))))),
    t.notes.map((n) => el('p.note', n)),
    el('div.end', copyButton(t.psbt, 'Copy PSBT'), el('button', { type: 'button', onclick: save }, 'Save as file')),
    el('details', el('summary.muted', 'How to sign it'), el('ol', el('li', 'Open the wallet that holds these coins, such as Sparrow, Electrum, or Bitcoin Core with its window, and load the file there. It passes it to a hardware signer too.'), el('li', 'Check every address and amount again in that wallet, or on the screen of the signer. That screen is the one to trust.'), el('li', 'Sign it and send it from there. I never see your keys, and I cannot sign or send.')))));
}

// ---------------------------------------------------------------- approvals

function askCard(a, onAnswer, cls = '') {
  const elsewhere = framed && a.ownTab; // the server would refuse a yes from here
  const yes = elsewhere ? ownTabLink('.primary') : el(a.danger ? 'button.danger' : 'button.primary', { disabled: !!(a.type || a.risks), onclick: () => done(a.risks ? 'accepted' : 'yes') }, 'Yes, do it');
  const card = el(`div.ask${a.danger ? '.risky' : ''}${cls}`, { role: 'alertdialog', 'aria-label': a.title },
    el('strong', a.from ? `${a.from} wants to: ${a.title}` : a.title), a.detail && el('p', a.detail),
    elsewhere && el('p', 'For your safety, say yes to this one in the dashboard\'s own tab.'),
    a.risks && !elsewhere && riskBox(a.risks, (on) => { yes.disabled = !on; }),
    a.type && !elsewhere && el('input', { type: 'text', placeholder: `Type ${a.type} to confirm`, autocomplete: 'off', oninput: (e) => { yes.disabled = e.target.value.trim() !== a.type; } }),
    el('div.end', el('button', { onclick: () => done('no') }, 'No'), yes));
  const done = (v) => { card.remove(); onAnswer(v); };
  return card;
}
/** The dashboard's own agent asks: one card per risky call, then the turn goes on with every answer. */
function askHere(asks, { thread: of, outside } = {}) {
  const about = asks.map((a) => nodeOf(a.tool, a)).find(Boolean);
  if (about) workOn(about);
  const decisions = {};
  let end;
  const over = new Promise((r) => { end = r; });
  if (outside) waitingOutside = end;
  $('#asks').append(...asks.map((a) => askCard(a, (v) => {
    decisions[a.id] = v;
    add(el('p.muted.small', `${v !== 'no' ? 'You said yes' : 'You said no'}: ${a.title}`));
    if (Object.keys(decisions).length === asks.length) end(turn({ decisions, ...(outside ? { thread: of, outside } : {}) }));
  }, '.own')));
  return over;
}
/** A connected coding tool asks: its call is waiting on the server for this answer. */
export function showApprovals(list) {
  const box = $('#asks');
  for (const c of box.querySelectorAll('.outside')) if (!list.some((a) => a.id === c.dataset.id)) c.remove();
  for (const a of list) {
    if (box.querySelector(`[data-id="${a.id}"]`)) continue;
    const c = askCard(a, (v) => api('/api/approve', { id: a.id, yes: v !== 'no', accepted: v === 'accepted' }), '.outside');
    c.dataset.id = a.id; box.append(c); setMood('asking', `${a.from} needs your yes.`);
  }
}

/** What a connected coding tool does, shown as it happens. */
const outside = new Map();
export function showExternal(e) {
  if (e.type === 'connected') { add(el('p.muted.small', `${e.from} connected.`)); return; }
  if (e.status === 'running') setMood('acting', `${e.from}: ${e.label.toLowerCase()}`);
  else if (!sending) setMood('', `${e.from} is connected. Ask it about your nodes.`);
  showStep(outside, e);
  if (e.status !== 'running' && !sending) rest(6000);
}
