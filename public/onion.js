// The private .onion address of this dashboard, for Tor Browser. See src/onion.js.
import { api, busy, closeDialog, command, el, openDialog, setDialog } from './ui.js';
import { refresh, status } from './app.js';

const NOT_THERE = 'There you can see your nodes and talk to the agent. What deletes data or touches a mainnet node stays on this computer.';
const OFF = () => {
  const spot = el('div');
  return [
    el('p', 'Tor Browser does not open addresses of this computer. It does open a private .onion address, so I can give this dashboard one: it shows the same dashboard, with the model you use here.'),
    el('ul', el('li', 'It opens only with a key that I show you here. Without it nobody can find it.'), el('li', 'The connection is encrypted from end to end, inside the Tor network.'), el('li', NOT_THERE)),
    spot, el('div.end', el('button', { onclick: closeDialog }, 'Not now'), el('button.primary', { onclick: (e) => busy(e.currentTarget, 'Making it', async () => { draw(await api('/api/onion', { on: true })); refresh(); }, spot) }, 'Make the address'))];
};
/** Who reads what they write there: the same as here. */
const model = () => {
  const m = status.model.active;
  if (!m) return 'You have no model yet. Choose "A free model" and it runs on this computer, also when you write from Tor Browser.';
  return m.source === 'local' ? `${m.model} answers there from this computer, and what you write stays between the two.` : `${m.model} answers there, so what you write still goes to ${m.label}. To keep it on this computer, choose "A free model".`;
};
const ON = (v) => {
  const spot = el('div'), set = (body, text) => (e) => busy(e.currentTarget, text, async () => { draw(await api('/api/onion', body)); refresh(); }, spot);
  return [
    el('ol.steps', el('li', 'In Tor Browser, on this computer or another one, open this address. The first time it can take a minute.', command(`http://${v.address}`)),
      el('li', 'It asks for a private key. Paste this one, and tick the box to remember it if you want.', command(v.key))),
    el('p', model()),
    el('p.muted.small', `${NOT_THERE} Keep this dashboard and its Tor card on. If the page stays empty, set the security level of Tor Browser to Standard. Give the key to nobody: who has both can use this dashboard.`),
    spot, el('div.end', el('button.quiet', { onclick: set({ renew: true }, 'Making it') }, 'New address and key'), el('button', { onclick: set({ on: false }, 'Turning it off') }, 'Turn it off'), el('button.primary', { onclick: closeDialog }, 'Done'))];
};
const draw = (v) => setDialog(...(v.on ? ON(v) : OFF()));

export async function onionDialog() {
  openDialog('Open it in Tor Browser', [el('p.muted', 'Loading')]);
  draw(await api('/api/onion'));
}
