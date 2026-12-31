// "Tools": what the agent can do, and the MCP servers the user connects to give it more.
import { $, alertBox, api, busy, closeDialog, el, openDialog, setDialog } from './ui.js';
import { framed, practice, started } from './site.js';
import { openModel } from './model.js';

const button = $('#tools-button');
const show = (d) => { button.textContent = d.on ? `${d.own + d.on} tools` : 'Tools'; button.hidden = false; return d; };
export const refreshTools = () => api('/api/tools').then(show, () => {});
button.addEventListener('click', openTools);

export async function openTools() {
  openDialog('Tools', el('p.muted', 'Loading'), { wide: true });
  try { draw(show(await api('/api/tools'))); } catch (e) { setDialog(alertBox(e)); }
}
const again = async () => draw(show(await api('/api/tools')));

function draw(d) {
  const spot = el('div'), address = el('input', { type: 'text', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', placeholder: 'https://huggingface.co/mcp' });
  const token = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Only if the server asks for one' });
  const add = el('button.primary', { onclick: (e) => busy(e.currentTarget, 'Connecting', async () => { await api('/api/tools/connect', { url: address.value, token: token.value }); await again(); }, spot) }, 'Connect');
  address.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add.click(); } });
  setDialog(
    el('p', `The agent always has the dashboard's own ${d.own} actions: check, start and stop nodes, read logs, ask a node, build a transaction for you to sign.`),
    d.servers.map(server),
    framed ? el('p.muted', 'To connect more tools, open the dashboard in its own tab.') : el('article.model',
      el('h3', 'Give it more tools'), el('p', 'Connect a remote MCP server by its address. The agent asks you before each use, and shows what it sends.'),
      el('div', { style: 'grid-column:1/-1;display:grid;gap:10px;margin-top:8px' }, el('label.field', 'Address of the MCP server', address), el('label.field', 'Access token', token), spot, el('div.end', add))),
    el('p.muted.small', `Connect only servers you trust: I cannot check what they do. ${practice ? 'A token stays in this tab until you close it.' : `A token is saved in ${started.folder}/secrets.json, which only your user can read, and goes only to its server.`}`),
    el('p.muted.small', practice ? 'It also works the other way: an AI agent in this browser that supports WebMCP can ask this agent and read which nodes this page shows.' : ['It also works the other way: ', el('button.quiet', { style: 'padding:0;font-size:inherit;text-decoration:underline', onclick: () => { closeDialog(); openModel('tool'); } }, 'connect your coding tool'), ' and it gets the same actions.']));
}
function server(s) {
  const spot = el('div'), token = el('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Access token', placeholder: 'Access token' });
  const on = () => s.tools.filter((t) => t.on).map((t) => t.name);
  return el('article.model', el('h3', s.name), el('p', new URL(s.url).host),
    !framed && el('div.do', el('button.quiet', { onclick: async () => { await api('/api/tools/remove', { url: s.url }); again(); } }, 'Remove')),
    el('div', { style: 'grid-column:1/-1;display:grid;gap:8px;margin-top:6px' },
      s.state === 'connecting' && el('p.muted', 'Connecting'),
      s.state === 'failed' && [el('div.warn', s.error), s.needsToken && el('label.field', token), !framed && el('div.end', el('button', { onclick: (e) => busy(e.currentTarget, 'Connecting', async () => { await api('/api/tools/connect', { url: s.url, token: token.value }); await again(); }, spot) }, 'Try again')), spot],
      s.state === 'on' && el('details', el('summary.muted', { style: 'cursor:pointer' }, `${on().length} of its ${s.tools.length} tools in use`),
        el('div', { style: 'display:grid;gap:8px;margin-top:8px;max-height:260px;overflow:auto' }, s.tools.map((t) => el('label.check', el('input', { type: 'checkbox', checked: t.on, onchange: async (e) => { await api('/api/tools/choose', { url: s.url, on: e.target.checked ? [...on(), t.name] : on().filter((n) => n !== t.name) }); again(); } }), el('span', el('b', t.name), ' ', el('span.muted.small', t.about))))),
        el('p.muted.small', 'Too many tools confuse a model, so there is a limit. One that does not fit stays off until you turn another off.'))));
}
