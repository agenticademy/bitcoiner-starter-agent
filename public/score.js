// Points and achievements for keeping nodes up, the leaderboard, and sharing them. The counting is
// in src/score-rules.js, on the user's own computer. Nothing is sent before they join or share.
import { $, alertBox, api, busy, el, lasts, num, openDialog, setDialog } from './ui.js';
import { pointsInBar, practice, tellPoints } from './site.js';
import { react } from './character.js';

const PAGE = 'https://agenticademy.org/en/utilities/bitcoiner-agent';
const plural = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;
let score = null, tab = 'mine', at = 0;

/** The button at the top. The points change slowly, so it asks once a minute. */
export async function drawScore(now = false) {
  if (!now && Date.now() - at < 60_000) return;
  at = Date.now();
  try { score = await api('/api/score'); } catch { return; }
  $('#score-label').textContent = score.points ? plural(score.points, 'point') : 'Achievements';
  $('#score-button').classList.toggle('scored', score.points > 0);
  tellPoints(score.points);
}
export function newAchievement({ name }) {
  react('done'); drawScore(true);
  const spot = el('div.toast', { role: 'status' }, el('span', 'New achievement: ', el('b', name)), el('button', { onclick: () => { spot.remove(); openScore('mine'); } }, 'See it'));
  $('.toast')?.remove(); document.body.append(spot);
  setTimeout(() => spot.remove(), 12_000);
}
$('#score-button').addEventListener('click', () => openScore());
pointsInBar({ took: () => { $('#score-button').hidden = true; if (score) tellPoints(score.points); }, open: () => openScore() });

export async function openScore(which = tab) {
  tab = which;
  openDialog('Achievements and leaderboard', el('p.muted', 'Loading'), { wide: true });
  try { await drawScore(true); await draw(); } catch (e) { setDialog(alertBox(e)); }
}
async function draw() {
  const pane = el('div', { style: 'display:grid;gap:16px', role: 'tabpanel' });
  setDialog(top(), el('div.tabs.two', { role: 'tablist' }, [['mine', 'Achievements', 'For keeping your nodes up'], ['board', 'Leaderboard', 'Who keeps the networks running']].map(([id, t, d]) =>
    el('button', { role: 'tab', 'aria-selected': String(tab === id), onclick: () => { tab = id; draw(); } }, el('b', t), el('span', d)))), pane);
  if (tab === 'mine') mine(pane); else await leaderboard(pane);
}

/** The score, with Share at its side. */
function top() {
  if (practice) return el('div.warn', 'These practice nodes are made up, so they earn no points. Your own nodes do: set up your dashboard and start one.');
  return el('div.score', el('p.big', num(score.points), el('small', score.points === 1 ? 'point' : 'points')),
    el('p.muted', score.best ? `On this computer. Longest run: ${plural(score.best, 'day')} without a stop` : score.nodes.length ? 'Your first whole day is on its way' : 'Start a node on a test network or mainnet to earn your first points'),
    score.points > 0 && el('button.primary', { onclick: share }, 'Share'));
}

function mine(pane) {
  const n = score.nodes, got = score.achievements.filter((a) => a.has).length;
  pane.append(...[
    n.length > 0 && el('div.list', n.map((x) => el('div', el('span', x.label), el('span', `${plural(x.days, 'day')} · ${plural(x.pays, 'point')} in ${lasts(Math.max(60, (x.next - Date.now()) / 1000))}`)))),
    el('h3', practice ? 'What you can earn' : `${got} of ${score.achievements.length} earned`),
    el('ul.badges', score.achievements.map((a) => el(`li${a.has ? '.has' : ''}`, el('span.medal', { 'aria-hidden': 'true' }, a.has ? '✓' : a.goal || '·'), el('div', el('b', a.name), el('p', a.about),
      !a.has && a.days > 0 && el('p.way', `${a.days} of ${plural(a.goal, 'day')}`)), el('span.hide', a.has ? 'Earned' : 'Not yet')))),
    el('details', el('summary.muted', { style: 'cursor:pointer' }, 'How points work'), el('ul.rules',
      el('li', 'A node earns its points when it starts, and again after every whole day without a stop: 2 on mainnet, for the Nostr relay and for a Tor relay, 1 on a test network. Regtest and practice nodes earn none.'),
      el('li', 'A Bitcoin node that checks its whole chain, full or pruned, earns 10 more, once for each network.'),
      el('li', 'Tor earns only as a relay that the internet reaches. As a private connection it earns none.'),
      el('li', 'A stop starts the count of days again. A restart of up to an hour, for an update, does not.'),
      el('li', 'A start pays at most once a day for each node.'),
      el('li', 'It is counted on this computer. Only the totals and each node\'s current run are kept.'))),
  ].filter(Boolean));
}

// ---------------------------------------------------------------- the leaderboard

let clock = null;
async function leaderboard(pane, refresh = false) {
  pane.replaceChildren(el('p.muted', 'Loading'));
  let b;
  try { b = refresh ? await api('/api/board/refresh', {}) : await api('/api/board'); await drawScore(true); }
  catch (e) { pane.replaceChildren(...[alertBox(e), torSwitch()].filter(Boolean)); return; }
  const again = el('button', { onclick: () => leaderboard(pane, true) }), until = Date.now() + b.wait;
  const tick = () => { const s = Math.ceil((until - Date.now()) / 1000); again.disabled = s > 0; again.textContent = s > 0 ? `Refresh in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'Refresh'; if (s <= 0 || !again.isConnected) clearInterval(clock); };
  const you = b.you, listed = you && b.players.some((p) => p.name === you.name);
  const row = (p, me) => el(`tr${me ? '.me' : ''}`, el('td', p.rank ? num(p.rank) : ''), el('th', { scope: 'row' }, p.name, me && el('span.muted', ' (you)')), el('td', num(p.points)), el('td.wide-only', plural(p.best, 'day')), el('td.wide-only', num(p.badges)));
  pane.replaceChildren(...[
    !practice && (score.member ? member(pane, you) : joinForm(pane)),
    torSwitch(),
    el('div.row', { style: 'justify-content:space-between;align-items:center' }, el('span', b.total === 1 ? '1 person' : `${num(b.total)} people`), again),
    b.players.length ? el('table.board', el('thead', el('tr', ['', 'Name', 'Points'].map((t) => el('th', { scope: 'col' }, t)), ['Longest run', 'Achievements'].map((t) => el('th.wide-only', { scope: 'col' }, t)))),
      el('tbody', b.players.map((p) => row(p, you?.name === p.name)), you && !listed && row(you, true))) : el('p.muted', 'Nobody is here yet. The first place is free.'),
    el('p.muted.small', 'The run a node is in when it joins counts too, up to a year. Nobody can check that part, and the dashboard is open source, so treat this as a friendly table and not as proof.'),
  ].filter(Boolean));
  clearInterval(clock); clock = setInterval(tick, 1000); tick();
}
/** The practice version lives in the browser, where a page cannot choose its way out. */
function torSwitch() {
  if (practice) return null;
  const spot = el('div'), box = el('input', { type: 'checkbox', checked: score.tor, onchange: async () => {
    box.disabled = true; spot.replaceChildren(el('p.muted.small', box.checked ? 'Looking for Tor' : 'Saving'));
    try { await api('/api/board/tor', { on: box.checked }); score.tor = box.checked; spot.replaceChildren(el('p.muted.small', { role: 'status' }, score.tor ? 'On. From now on both are asked only through Tor.' : 'Off. Both are asked straight from this computer.')); }
    catch (e) { box.checked = score.tor; spot.replaceChildren(alertBox(e)); }
    box.disabled = false;
  } });
  return el('div', el('label.check', box, el('span', 'Go only through Tor for the leaderboard and new versions', el('br'), el('span.muted.small', 'Then neither sees your internet address, and without Tor nothing is asked. It needs the Tor card or Tor Browser running. It does not cover a page you open at agenticademy.org, which goes through your browser.'))), spot);
}
function joinForm(pane) {
  const name = el('input', { type: 'text', maxLength: 20, autocomplete: 'off', spellcheck: false, placeholder: 'A nickname' }), spot = el('div');
  const go = el('button.primary', { onclick: (e) => busy(e.currentTarget, 'Joining', async () => { await api('/api/board/join', { name: name.value }); await draw(); }, spot) }, 'Join');
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
  return el('div.joining', el('b', 'Take a place on the leaderboard'), el('div.row', el('label.field', 'Name that everyone will see', name), go), spot,
    el('p.muted.small', 'Everyone sees the name, the points, the longest run and how many achievements. To count them, this dashboard tells agenticademy.org twice a day, and when you refresh, which of your nodes are up and for how long. Never addresses, amounts or messages. It does not keep your internet address. You can leave at any time.'));
}
function member(pane, you) {
  const spot = el('div');
  return el('div.joining', el('div.row', { style: 'justify-content:space-between;align-items:center' },
    el('span', 'You are ', el('b', score.member.name), you?.rank ? `, number ${num(you.rank)} with ${plural(you.points, 'point')}.` : '.'),
    el('button.quiet', { onclick: (e) => busy(e.currentTarget, 'Leaving', async () => { await api('/api/board/leave', {}); await draw(); }, spot) }, 'Leave')),
    you && score.points > you.points && el('p.muted.small', `This computer shows ${num(score.points)}. The leaderboard catches up twice a day and when you refresh, and it leaves out runs that ended before you joined.`), spot);
}

// ---------------------------------------------------------------- sharing: ordinary links to each service's own page, nothing is sent before the user posts

/** Handles only where they exist: both schools are on X under these names. */
export function shareText(s, onX = false) {
  const schools = onX ? '@agenticademy and @CodeOrangeDevs' : 'Agenticademy and Code Orange';
  const run = s.best ? ` My longest run is ${plural(s.best, 'day')} without a stop.` : '';
  return `I run my own nodes and help keep #Bitcoin and its networks up: ${plural(s.points, 'point')} so far.${run} Run yours with ${schools}.`;
}
const q = (o) => new URLSearchParams(o).toString().replace(/\+/g, '%20');
/** [name, address for a text, needs the text pasted?] */
export const SERVICES = [
  ['X', (t) => `https://x.com/intent/tweet?${q({ text: t, url: PAGE })}`],
  ['Bluesky', (t) => `https://bsky.app/intent/compose?${q({ text: `${t} ${PAGE}` })}`],
  ['Threads', (t) => `https://www.threads.net/intent/post?${q({ text: `${t} ${PAGE}` })}`],
  ['LinkedIn', () => `https://www.linkedin.com/sharing/share-offsite/?${q({ url: PAGE })}`, true],
  ['Facebook', () => `https://www.facebook.com/sharer/sharer.php?${q({ u: PAGE })}`, true],
  ['Reddit', (t) => `https://www.reddit.com/submit?${q({ url: PAGE, title: t })}`],
  ['WhatsApp', (t) => `https://wa.me/?${q({ text: `${t} ${PAGE}` })}`],
  ['Telegram', (t) => `https://t.me/share/url?${q({ url: PAGE, text: t })}`],
];
function share() {
  const start = shareText(score), text = el('textarea', { rows: 4, value: start, 'aria-label': 'Your post' }), note = el('p.small', { role: 'status' });
  // Untouched, the text for X gets the two accounts by their names there.
  const words = (name) => (name === 'X' && text.value === start ? shareText(score, true) : text.value.trim());
  const open = ([name, link, paste]) => async () => {
    window.open(link(words(name)), '_blank', 'noopener');
    if (!paste) return;
    try { await navigator.clipboard.writeText(`${words(name)} ${PAGE}`); note.textContent = `${name} takes only the link, so I copied your text. Paste it there.`; }
    catch { note.textContent = `${name} takes only the link. Copy your text from here and paste it there.`; }
  };
  openDialog('Share your score', [
    el('label.field', 'Change it as you like', text),
    el('div.pills', SERVICES.map((s) => el('button', { onclick: open(s) }, s[0])),
      navigator.share && el('button', { onclick: () => navigator.share({ text: words(''), url: PAGE }).catch(() => {}) }, 'Another app')),
    note,
    el('div.end', { style: 'justify-content:space-between' }, el('span.muted.small', 'For Nostr or anywhere else, copy it.'), el('div.end', el('button', { onclick: async () => { try { await navigator.clipboard.writeText(`${words('')} ${PAGE}`); note.textContent = 'Copied.'; } catch { text.select(); note.textContent = 'Select the text and copy it.'; } } }, 'Copy text'), el('button', { onclick: () => openScore() }, 'Back')))]);
}
