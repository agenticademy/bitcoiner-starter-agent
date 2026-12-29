// Talking with the agent. The browser turns speech into text and reads the answers aloud. An
// ElevenLabs voice can read them instead, on the visitor's own account. The mic opens with the space
// bar or its button, and closes by itself when the visitor stops talking. A yes to a risky step is
// always a click, never a word.
import { $, alertBox, busy, closeDialog, el, openDialog, setDialog } from './ui.js';
import { practice } from './site.js';
import { languageOf, spoken } from './speech.js';

const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
const API = 'https://api.elevenlabs.io/v1', MODEL = 'eleven_flash_v2_5', KEY = 'elevenlabs';
const LANGUAGES = { en: 'English', es: 'Español', fr: 'Français', de: 'Deutsch', pt: 'Português', ja: '日本語' };
const keep = (store, key, value) => { try { if (value === null) store().removeItem(key); else if (value !== undefined) store().setItem(key, JSON.stringify(value)); return JSON.parse(store().getItem(key)); } catch { return null; } };
const local = () => localStorage, tab = () => sessionStorage;

const mine = (navigator.language || 'en').slice(0, 2);
let choice = { kind: 'browser', language: LANGUAGES[mine] ? mine : 'en', browserVoice: '', voice: null, always: false, used: false, ...keep(local, 'bitcoiner-voice') };
let account = keep(tab, KEY); // { key } or { token, refresh, client }: this tab only
if (!account) choice.kind = 'browser';
const save = (patch) => { choice = { ...choice, ...patch }; keep(local, 'bitcoiner-voice', choice); label(); };
const setAccount = (a) => { account = a; keep(tab, KEY, a); };

let agent = null, hearing = null, turnNow = 0, sound = null, player = null;
const button = $('#mic');
const speaking = () => sound || globalThis.speechSynthesis?.speaking;
/** The visitor's own dashboard is on top of this one, and has a mic of its own. */
const covered = () => $('#dialog').open || $('.live.all, .live.ask');
const label = () => { $('#voice-label').textContent = choice.kind === 'elevenlabs' ? 'ElevenLabs voice' : choice.used ? 'Browser voice' : 'Add voice'; $('#voice-button').classList.toggle('on', choice.used); };

/** agent: { ready(), busy(), hear(words, final), ask(words), mood(name, words), calm() } */
export function initVoice(a) {
  agent = a;
  button.hidden = false;
  button.addEventListener('click', toggle);
  $('#voice-button').addEventListener('click', openVoice);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (hearing || speaking())) { hearing?.abort(); hush(); return; }
    if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || covered() || !free(e.target)) return;
    e.preventDefault(); // or the page scrolls
    if (!e.repeat) toggle();
  });
  // The site around the practice version passes the space bar on while the focus is outside this frame.
  if (practice) addEventListener('message', (e) => { if (e.source === parent && e.origin === location.origin && e.data?.from === 'agenticademy' && e.data.type === 'mic' && !covered()) toggle(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { hearing?.abort(); hush(); } });
  if (Recognition && matchMedia('(hover: hover)').matches) $('#text').placeholder += ', or press space to talk';
  label();
}
/** Typing keeps its spaces, and someone who moves with the keyboard still presses buttons with it. */
const free = (t) => !t.closest?.('input, textarea, select, [contenteditable]') && !(t.closest?.('button, a, summary, [role=button]') && t.matches(':focus-visible'));

export function toggle() {
  if (hearing) return hearing.stop(); // what was said so far goes to the agent
  if (agent.busy()) return undefined;
  hush();
  if (!agent.ready()) return undefined;
  if (!Recognition) return openDialog('Voice', el('p', 'This browser cannot turn speech into text. Chrome, Edge and Safari can. You can still type, and turn on reading aloud under Voice.'));
  prime();
  return listen();
}
/** Phones allow sound only from inside a tap, so the first sound, a silent one, starts here. */
function prime() {
  if (choice.kind === 'elevenlabs') { player ||= new AudioContext(); player.resume(); } else globalThis.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
}

const test = 'Hello. This is how I sound.';
const PROBLEMS = {
  'not-allowed': 'This page may not use the microphone. Allow it in the address bar of your browser and try again.',
  'audio-capture': 'I found no microphone on this device.', 'no-speech': 'I heard nothing. Press the mic or the space bar to try again.',
  network: 'Your browser could not reach its speech service. Check your connection, or type.',
};
async function listen() {
  const r = hearing = new Recognition();
  let words = '', problem = null, cancelled = false, started = false;
  const abort = r.abort.bind(r), stop = r.stop.bind(r);
  r.abort = () => { cancelled = true; if (started) abort(); else r.onend(); };
  r.stop = () => (started ? stop() : r.abort());
  r.lang = choice.language === mine ? navigator.language : choice.language;
  r.interimResults = true;
  r.onresult = (e) => { words = [...e.results].map((x) => x[0].transcript).join(' ').trim(); agent.hear(words); };
  r.onerror = (e) => { problem = e.error === 'service-not-allowed' ? 'not-allowed' : e.error; };
  r.onend = () => {
    if (hearing !== r) return;
    hearing = null; button.classList.remove('on'); button.setAttribute('aria-pressed', 'false');
    agent.hear('');
    agent.calm();
    if (cancelled) return;
    if (words) { save({ used: true }); agent.ask(words); } else agent.mood('', PROBLEMS[problem] || PROBLEMS['no-speech']);
  };
  button.classList.add('on'); button.setAttribute('aria-pressed', 'true');
  agent.mood('listening', 'I am listening.');
  // Chrome can do this without its server once the language is on the computer.
  if (Recognition.available) try { if (await Recognition.available({ langs: [r.lang], processLocally: true }) === 'available') r.processLocally = true; } catch { /* the usual way then */ }
  if (hearing === r) try { r.start(); started = true; } catch { r.onend(); }
}

// ---------------------------------------------------------------- reading aloud

export function hush() { turnNow++; globalThis.speechSynthesis?.cancel(); sound?.stop(); sound = null; }
/** Reads an answer aloud if the question came by voice, or always if the visitor chose that. */
export async function answer(markdown, byVoice) {
  if (!byVoice && !choice.always) return undefined;
  const text = spoken(markdown);
  if (!text) return undefined;
  hush();
  const turn = turnNow;
  if (choice.kind === 'elevenlabs' && account) {
    try { return await play(text, turn); } catch (e) { if (turn !== turnNow) return undefined; agent.mood('', `${e.message} I used your browser's voice.`); }
  }
  return read(text);
}
function read(text) {
  const synth = globalThis.speechSynthesis;
  if (!synth) return;
  const language = languageOf(text, choice.language), voices = synth.getVoices(), fits = voices.filter((v) => v.lang.toLowerCase().startsWith(language));
  const voice = fits.find((v) => v.voiceURI === choice.browserVoice) || fits.find((v) => v.default) || fits.find((v) => v.localService) || fits[0];
  // One sentence at a time: Chrome stops a long one halfway.
  for (const s of text.split(/(?<=[.!?])\s+|(?<=。)/)) { const u = new SpeechSynthesisUtterance(s); u.lang = voice?.lang || language; if (voice) u.voice = voice; synth.speak(u); }
}

// ---------------------------------------------------------------- ElevenLabs, on the visitor's own account

const authorization = () => (account.key ? { 'xi-api-key': account.key } : { Authorization: `Bearer ${account.token}` });
async function eleven(path, body, again = true) {
  let r;
  try { r = await fetch(`${API}${path}`, { method: body ? 'POST' : 'GET', headers: { ...authorization(), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); } catch { throw new Error('I could not reach ElevenLabs.'); }
  if (r.ok) return r;
  if (r.status === 401 && again && account.refresh && await renew()) return eleven(path, body, false);
  const said = await r.json().then((j) => j.detail?.message || (typeof j.detail === 'string' ? j.detail : ''), () => '');
  if (r.status === 401 && !/permission|quota/i.test(said)) throw new Error(account.key ? 'ElevenLabs refused this key.' : 'ElevenLabs asks you to sign in again.');
  throw new Error(`ElevenLabs said: ${String(said || `error ${r.status}`).slice(0, 200).replace(/([^.])$/, '$1.')}`);
}
const voices = async () => (await (await eleven('/voices')).json()).voices.map((v) => ({ id: v.voice_id, name: v.name }));
async function play(text, turn) {
  if (!choice.voice) throw new Error('This ElevenLabs account has no voice for me.');
  const r = await eleven(`/text-to-speech/${encodeURIComponent(choice.voice.id)}?output_format=mp3_44100_64`, { text, model_id: MODEL, language_code: languageOf(text, choice.language) });
  player ||= new AudioContext();
  const data = await player.decodeAudioData(await r.arrayBuffer());
  if (turn !== turnNow) return;
  const now = sound = player.createBufferSource(); sound.buffer = data; sound.onended = () => { if (sound === now) sound = null; }; sound.connect(player.destination); sound.start();
}
/** Takes an account only once one of its voices has spoken. A free account may list voices that it cannot use here. */
async function connect(a) {
  const before = account, voiceBefore = choice.voice;
  account = a;
  player ||= new AudioContext();
  try {
    const list = await voices();
    if (!list.length) throw new Error('This account has no voices yet. Add one to My Voices at ElevenLabs, then connect again.');
    let problem = null;
    hush();
    for (const voice of [...list.filter((v) => v.id === voiceBefore?.id), ...list.filter((v) => v.id !== voiceBefore?.id)].slice(0, 3)) {
      choice.voice = voice;
      try { await play(test, turnNow); problem = null; break; } catch (e) { problem = e; }
    }
    if (problem) throw problem;
    setAccount(a); save({ kind: 'elevenlabs', used: true });
    return list;
  } catch (e) { account = before; choice.voice = voiceBefore; throw e; }
}

// Signing in, for a site that describes itself to ElevenLabs: docs/embed.md, "A voice". ElevenLabs documents
// this sign-in for other uses, so the button shows only at the address with #elevenlabs until a real one has worked.
const SIGN_IN_TRIED = false;
const RETURN = () => new URL('voice.html', document.baseURI).href;
const base64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const token = async (fields) => { const r = await fetch(`${API}/oauth/token`, { method: 'POST', body: new URLSearchParams(fields) }); if (!r.ok) throw new Error('ElevenLabs did not finish the sign-in. Try again, or use a key.'); return r.json(); };
async function renew() {
  try { const t = await token({ grant_type: 'refresh_token', refresh_token: account.refresh, client_id: account.client }); setAccount({ ...account, token: t.access_token, refresh: t.refresh_token || account.refresh }); return true; } catch { return false; }
}
let site = null;
async function signInOffered() {
  if (!practice) return false;
  try { site ||= await (await fetch('/elevenlabs-client.json')).json(); return site.redirect_uris.includes(RETURN()) && (SIGN_IN_TRIED || parent.location.hash === '#elevenlabs'); } catch { return false; }
}
async function signIn(popup) {
  const verifier = base64(crypto.getRandomValues(new Uint8Array(48))), state = base64(crypto.getRandomValues(new Uint8Array(16)));
  const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const back = new BroadcastChannel('elevenlabs-sign-in');
  try {
    const code = await new Promise((yes, no) => {
      back.onmessage = ({ data }) => { if (data?.state !== state) return; if (data.code && (!data.iss || /^https:\/\/api(\.us)?\.elevenlabs\.io\/?$/.test(data.iss))) yes(data.code); else no(new Error('You did not finish the sign-in at ElevenLabs.')); };
      setTimeout(() => no(new Error('The sign-in took too long. Try again.')), 5 * 60_000);
      popup.location.href = `https://elevenlabs.io/app/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: site.client_id, redirect_uri: RETURN(), scope: 'text_to_speech', state, code_challenge: challenge, code_challenge_method: 'S256' })}`;
    });
    const t = await token({ grant_type: 'authorization_code', code, client_id: site.client_id, redirect_uri: RETURN(), code_verifier: verifier });
    return await connect({ token: t.access_token, refresh: t.refresh_token, client: site.client_id });
  } finally { back.close(); popup.close(); }
}

// ---------------------------------------------------------------- the window

const KINDS = { browser: ['Your browser\'s voice', 'Free, and ready now.'], elevenlabs: ['ElevenLabs', 'Sounds more natural. Uses your own account.'] };
let shown = 'browser';
export async function openVoice() { shown = choice.kind; openDialog('Voice', el('p.muted', 'Loading'), { wide: true }); await draw(); }
async function draw(list) {
  const pane = el('div', { style: 'display:grid;gap:14px', role: 'tabpanel' });
  const options = (sel, items, value, change) => { const s = el('select', { 'aria-label': sel, onchange: () => change(s.value) }, items.map(([v, t]) => el('option', { value: v, selected: v === value }, t))); return s; };
  setDialog(
    el('p', Recognition ? 'Press the space bar, or the mic, and talk. I answer aloud when you ask aloud. For a risky step I still need a click.' : 'This browser cannot turn speech into text, so type and I read the answers. Chrome, Edge and Safari can listen too.'),
    el('div.tabs.two', { role: 'tablist' }, Object.entries(KINDS).map(([id, [t, d]]) => el('button', { role: 'tab', 'aria-selected': String(id === shown), onclick: () => { shown = id; draw(); } }, el('b', t), el('span', d)))),
    pane,
    el('label.field', 'I speak', options('I speak', Object.entries(LANGUAGES), choice.language, (language) => save({ language }))),
    el('label.check', el('input', { type: 'checkbox', checked: choice.always, onchange: (e) => save({ always: e.target.checked }) }), el('span', 'Read every answer aloud', el('br'), el('span.muted.small', 'Also when I type.'))),
    el('p.muted.small', 'Your browser turns your speech into text. Some browsers, such as Chrome, send the sound to their own service for that.'));
  if (shown === 'browser') browserPane(pane, options); else await elevenPane(pane, options, list);
}
function browserPane(pane, options) {
  const all = (globalThis.speechSynthesis?.getVoices() || []).filter((v) => LANGUAGES[v.lang.slice(0, 2).toLowerCase()]).sort((a, b) => a.lang.localeCompare(b.lang));
  pane.replaceChildren(...[
    all.length > 1 && el('label.field', 'Voice', options('Voice', [['', 'Automatic'], ...all.map((v) => [v.voiceURI, `${v.name} (${v.lang})`])], choice.browserVoice, (browserVoice) => save({ browserVoice }))),
    el('div.end', el('button', { onclick: () => { hush(); read(test); } }, 'Hear it'), el('button.primary', { onclick: () => { save({ kind: 'browser', used: true }); closeDialog(); } }, 'Use this voice')),
  ].filter(Boolean));
}
async function elevenPane(pane, options, list) {
  const spot = el('div');
  if (account) {
    pane.replaceChildren(el('p.muted', 'Loading your voices'));
    try { list ||= await voices(); } catch { list ||= choice.voice ? [choice.voice] : []; }
    pane.replaceChildren(...[
      el('div.good', account.key ? `Connected with your key ending in ${account.key.slice(-4)}.` : 'You are signed in to ElevenLabs.'),
      list.length > 0 && el('label.field', 'Voice', options('Voice', list.map((v) => [v.id, v.name]), choice.voice?.id, (id) => save({ voice: list.find((v) => v.id === id) }))),
      spot,
      el('div.end', el('button', { onclick: () => { setAccount(null); save({ kind: 'browser' }); draw(); } }, 'Disconnect'), el('button', { onclick: (e) => { player ||= new AudioContext(); player.resume(); return busy(e.currentTarget, 'Asking', () => { hush(); return play(test, turnNow); }, spot); } }, 'Hear it'), el('button.primary', { onclick: () => { save({ kind: 'elevenlabs', used: true }); closeDialog(); } }, 'Use this voice')),
    ].filter(Boolean));
    return;
  }
  const key = el('input', { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'Paste your key' });
  const offered = await signInOffered();
  pane.replaceChildren(...[
    offered && el('div', el('button.primary', { onclick: (e) => {
      player ||= new AudioContext(); player.resume();
      const popup = window.open('', 'elevenlabs', 'width=520,height=760'); // inside the click, or the browser blocks it
      if (!popup) return spot.replaceChildren(alertBox(new Error('Your browser blocked the window of ElevenLabs. Allow it and try again.')));
      return busy(e.currentTarget, 'Waiting for ElevenLabs', async () => draw(await signIn(popup)), spot);
    } }, 'Sign in with ElevenLabs')),
    offered && el('p.muted.small', 'Or use a key:'),
    el('label.field', 'ElevenLabs API key', key),
    el('p.small', el('a', { href: 'https://elevenlabs.io/app/settings/api-keys', target: '_blank', rel: 'noopener' }, 'Get a key from ElevenLabs'), '. Give it access to Text to Speech and to read Voices.'),
    el('p.muted.small', 'What I read aloud goes from this browser straight to ElevenLabs and uses your credits. The key is kept for this tab only: close the tab and it is gone.'),
    spot,
    el('div.end', el(offered ? 'button' : 'button.primary', { onclick: (e) => busy(e.currentTarget, 'Testing it', async () => { player ||= new AudioContext(); player.resume(); const k = key.value.trim(); if (!k) throw new Error('Paste your ElevenLabs key.'); await draw(await connect({ key: k })); }, spot) }, 'Connect')),
  ].filter(Boolean));
}
