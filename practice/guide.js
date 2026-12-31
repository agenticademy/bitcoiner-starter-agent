// The installation, guided from inside the dashboard on the website by the character at the center. It
// notices when the visitor's own dashboard is running, and then shows that one instead.
import { $, closeDialog, command, el, openDialog, stepper } from '../public/ui.js';
import { guiding, lookAtStep, react } from '../public/character.js';
import { dockerGuide } from '../src/advisor.js';
import { onGuide } from './hooks.js';

const HOME = 'http://localhost:2009', REPO = 'https://github.com/agenticademy/bitcoiner-starter-agent';
const SYSTEMS = { mac: 'Mac', windows: 'Windows', linux: 'Linux' };
const store = (key, value) => { try { if (value !== undefined) localStorage.setItem(`bitcoiner-${key}`, value); return localStorage.getItem(`bitcoiner-${key}`); } catch { return null; } };

const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
let system = /Win/i.test(navigator.platform) ? 'windows' : /Mac/i.test(navigator.platform) ? 'mac' : 'linux';
let arm = system === 'mac'; // most Macs in use; Chrome tells for sure
navigator.userAgentData?.getHighEntropyValues?.(['architecture']).then((v) => { if (v.architecture) arm = v.architecture === 'arm'; }, () => {});

let step = 0, shown = '', note = null, wanted = ''; // 0: not started. wanted: the node they pressed Start on
const STEPS = ['Docker', 'Download', 'Start', 'Connect'];
const go = (n) => { if (n > step && step) react('done'); step = n; store('step', n); note = null; redraw(); };
function redraw() { shown = ''; draw($('#next')); $('#center').classList.remove('talking'); $('#next').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); lookAtStep($('#next')); }
const COMPUTER = 'Nodes run on a Mac, Windows or Linux computer. Open this page there and I set it up with you.';
export function start(node = '') {
  if (phone) { openDialog('This needs a computer', [el('p', COMPUTER), el('div.end', el('button.primary', { onclick: closeDialog }, 'Got it'))]); return; }
  wanted = node || wanted;
  go(step || 1);
}
onGuide((words) => { system = /windows/i.test(words) ? 'windows' : /linux|ubuntu/i.test(words) ? 'linux' : /\bmac/i.test(words) ? 'mac' : system; start(); });
export const words = () => (step ? 'I am setting it up with you. Take your time.' : 'Ask me about running your own node.');

const pills = () => el('div.pills', Object.entries(SYSTEMS).map(([id, name]) => el('button', { type: 'button', 'aria-pressed': String(id === system), onclick: () => { system = id; redraw(); } }, name)));
const link = (label, href, cls = '') => el(`a.button${cls}`, { href, target: '_blank', rel: 'noopener' }, label);
const next = (label, n = step + 1, cls = '.primary') => el(`button${cls}`, { onclick: () => go(n) }, label);

const BODY = {
  0: () => [el('h3', 'Hi. Let us start your first node.'),
    el('p', phone ? `Nothing runs yet. ${COMPUTER}` : 'Nothing runs yet. Your nodes run on this computer, and I take you through it: Docker, the download and the first start. If you already run a node, I connect to it.'),
    !phone && el('div.actions', next('Set it up on my computer', 1))],
  1() {
    const g = dockerGuide({ platform: { mac: 'darwin', windows: 'win32', linux: 'linux' }[system], appleSilicon: arm, arch: arm && system !== 'mac' ? 'arm64' : 'x64' });
    return [el('h3', 'First, Docker'), wanted && el('p', `${wanted} runs on your own computer, so first we set up your dashboard there. Then press Start on it.`), el('p', 'Your nodes run inside Docker, a free program that keeps them apart from the rest of your computer.'), pills(),
      el('ol', g.steps.slice(0, -1).map((s) => el('li', s))),
      el('div.actions', link(g.button.label, g.button.url, '.primary'), system === 'mac' && link(arm ? 'I have an Intel Mac' : 'I have Apple silicon', dockerGuide({ platform: 'darwin', appleSilicon: !arm }).button.url), next('Docker is running', 2, ''), next('I already run a node, skip Docker', 2, '.quiet'))];
  },
  2: () => [el('h3', 'Now me: download the agent'), el('p', 'It is open source, and it runs only on your computer.'), pills(),
    el('ol', el('li', 'Download the ZIP.'), el('li', system === 'windows' ? 'Right-click it and choose Extract All.' : 'Open it, so it becomes a folder.')),
    el('div.actions', link('Download', `${REPO}/archive/refs/heads/main.zip`, '.primary'), link('Read the code', REPO), next('I have the folder', 3, ''), back())],
  3() {
    const site = location.origin === 'https://agenticademy.org' ? '' : location.origin; // a preview of the site has to be named
    return [el('h3', 'Start it'), pills(), ...(system === 'windows'
      ? [el('ol', el('li', 'Open the folder and double-click start.cmd.'), el('li', 'If Windows asks, choose Run.'), el('li', 'Leave its window open.')), site && command(`set BITCOINER_SITE=${site}`), site && el('p', 'This is a preview page. Run that line in a terminal in the folder, then start.cmd in the same terminal.')]
      : [el('p', 'Open the Terminal app and paste this line. If you put the folder somewhere else, change the path.'), command(`cd ~/Downloads/bitcoiner-starter-agent-main && ${site ? `BITCOINER_SITE=${site} ` : ''}sh start.sh`), el('p', 'The first time it gets a few libraries. Leave that window open.')]),
      el('div.actions', el('button.primary', { onclick: () => { go(4); connect(); } }, 'It is running'), back())];
  },
  4: () => [el('h3', 'Let me find it'), note || el('p', 'Your browser may ask if this site can reach apps on this device. Allow it: that is your dashboard.'),
    el('div.actions', el('button.primary', { onclick: connect }, 'Look for it'), link('Open it in its own tab', HOME), back())],
};
const back = () => el('button.quiet', { onclick: () => go(step - 1) }, 'Back');

/** Draws the bubble, or returns false to leave it to the page. */
export function draw(box) {
  const key = `${step} ${system} ${arm} ${note?.textContent}`;
  if (key === shown && box.children.length) return true;
  shown = key;
  $('#center').classList.toggle('guiding', step > 0);
  box.className = 'next';
  box.replaceChildren(...[step > 0 && stepper(STEPS.map((s, i) => [s, i + 1 < step])), BODY[step]()].flat().filter(Boolean));
  guiding(step > 0);
  return true;
}
/** What the real page shows at the top right: storage and Docker. Here, the way to nodes of their own. */
export function top(box) {
  if (box.children.length) return;
  box.append(phone ? el('span.practice-tag', 'Needs a computer') : el('button.primary', { onclick: () => start() }, 'Set it up on my computer'));
}

// ---------------------------------------------------------------- finding the visitor's own dashboard

let frame = null, live = false, timer = null, tries = 0;
let bar = false, points = null; // the site's bar has the points button, and what their own dashboard says for it
// The frame never moves in the page, because a frame that moves loads again. Only its size changes.
const own = el('div.live', el('button.quiet', { onclick: () => { drop(); say('Press Look for it when you want to go on.'); } }, 'Not now'));
document.body.append(own);
const drop = () => { clearTimeout(timer); frame?.remove(); frame = null; own.className = 'live'; };
/** True once the visitor's own dashboard covers this one. */
export const over = () => live;
/** 'granted', 'prompt', 'denied', or 'unknown' where the browser does not say. */
const permission = () => navigator.permissions.query({ name: 'loopback-network' }).then((p) => p.state, () => 'unknown');
/** True when something answers there. The answer itself stays closed to this page. */
const answers = () => fetch(`${HOME}/icon.svg`, { mode: 'no-cors', cache: 'no-store', targetAddressSpace: 'loopback', signal: AbortSignal.timeout(20000) }).then(() => true, () => false);

function say(...content) { note = el('p', ...content); if (step === 4) redraw(); }
async function look() {
  clearTimeout(timer);
  if (live || frame) return;
  if (await answers()) return show();
  const p = await permission();
  if (p === 'denied') return say('This browser blocks the connection. Allow "Apps on device" for this site in its settings and press Look for it, or open your dashboard in its own tab.');
  if (p === 'unknown') return say('Safari does not let a page show it. Open your dashboard in its own tab: it is the same one, and I am in it too.');
  tries++;
  if (tries > 1 && step === 4) say('I do not see it yet. Is its window still open, and does it say "ready"? I keep looking.');
  timer = setTimeout(look, Math.min(2000 + tries * 500, 10000));
}
function connect() { tries = 0; drop(); say('Looking.'); look(); }

/** Shows the real dashboard. It asks for the visitor's approval first, once, in its own tab. */
function show() {
  frame = el('iframe', { title: 'Your own dashboard', src: `${HOME}/embed`, allow: 'loopback-network; clipboard-write; microphone; autoplay' });
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox');
  if (step !== 4) { step = 4; store('step', 4); }
  own.prepend(frame);
  say('Found it.');
  timer = setTimeout(() => { if (!live) { drop(); say('Something answers there, but it does not show itself here. Open it in its own tab.'); } }, 15000);
}
const tellSite = () => { if (parent !== window) parent.postMessage({ from: 'bitcoiner-starter-agent', v: 1, type: 'points', points }, location.origin); };
const pass = (type) => frame?.contentWindow.postMessage({ from: 'agenticademy', type }, HOME);
// What the site's bar says, for their own dashboard. For this one: pointsInBar() in public/site.js.
function fromBar(e) {
  if (e.source !== parent || parent === window || e.origin !== location.origin || e.data?.from !== 'agenticademy') return;
  if (e.data.type === 'bar') bar = true;
  if (e.data.type === 'points' && live) pass('points');
}
addEventListener('message', fromBar);
globalThis.earlyMessages?.forEach(fromBar);
addEventListener('message', (e) => {
  if (e.origin !== HOME || e.source !== frame?.contentWindow || e.data?.from !== 'bitcoiner-starter-agent') return;
  if (e.data.type === 'points') {
    points = Number.isSafeInteger(e.data.points) ? e.data.points : null;
    if (bar) pass('bar');
    if (live) tellSite();
    return;
  }
  clearTimeout(timer);
  store('connected', '1');
  if (e.data.state === 'needs-approval') { own.className = 'live ask'; return; }
  if (e.data.state !== 'ready' || live) return;
  live = true;
  tellSite();
  own.className = 'live all';
  react('done');
});

// Someone who connected before, or already allowed it, gets their own dashboard without a click.
step = Math.min(Number(store('step')) || 0, 4);
if (!phone && (store('connected') || (await permission()) === 'granted')) { tries = 0; answers().then((yes) => { if (yes) show(); else if (step === 4) look(); }); }
