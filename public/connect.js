// The one-time yes to showing this dashboard on agenticademy.org. In the site's frame it only points
// here; the yes is given in the dashboard's own tab, where no other page can cover it.
import { $, alertBox, api, el } from './ui.js';
import { framed, setSites, tellWaiting } from './site.js';

const box = $('#connect'), how = await api('/api/site'), { sites, allowed } = how, name = sites.map((s) => new URL(s).host).join(' and ');
setSites(sites, how);
const show = (...parts) => box.replaceChildren(!framed && el('span.coin', { 'aria-hidden': 'true' }, '₿') || '', ...parts.flat().filter(Boolean));
const set = (allow) => async (e) => { e.currentTarget.disabled = true; try { await api('/api/site', { allow }); allow ? done() : ask(); } catch (err) { box.append(alertBox(err)); } };

function ask() {
  show(el('h1', `Show your dashboard on ${name}?`),
    el('p', 'You will see it there and use it there. It keeps running on this computer.'),
    el('ul',
      el('li', 'The site cannot read your nodes, your chats or your keys. It learns only which setup steps are done and your total points.'),
      el('li', 'No other website can show it.'),
      el('li', 'Deleting data, and anything that changes a mainnet node, still needs this tab.')),
    el('div.actions', el('button.primary', { onclick: set(true) }, 'Yes, show it'), el('a.button', { href: '/' }, 'No')));
}
function done() {
  show(el('h1', 'Done'), el('p', `Go back to the tab with ${name}. Your dashboard is there now.`),
    el('div.actions', el('a.button', { href: '/' }, 'Open the dashboard here'), el('button.quiet', { onclick: set(false) }, 'Stop showing it on the site')));
}

if (framed) {
  show(el('h1', 'I found your dashboard'), el('p', 'It runs on this computer. Approve it once, and it shows up here.'),
    el('div.actions', el('a.button.primary', { href: '/connect', target: '_blank' }, 'Approve in a new tab')));
  tellWaiting();
  setInterval(async () => { if ((await api('/api/site').catch(() => ({}))).allowed) location.reload(); }, 1500);
} else if (allowed) done();
else ask();
