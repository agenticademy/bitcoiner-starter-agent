// When agenticademy.org shows this dashboard in a frame: how the page knows, and all it tells the site.
// The site has no way to make this page do something. See also character.js.
// The practice version (practice/) runs inside the site and brings its own server: made-up nodes.
export const practice = globalThis.practice || null;
export const server = practice || { fetch: (...a) => fetch(...a), events: () => new EventSource('/api/events') };
export const framed = !practice && window.top !== window.self;
export const MODE = framed ? 'embed' : 'page';
export const ownTab = `${location.origin}/`;

let sites = [], last = '';
/** How this dashboard was started: the folder of its settings, and the command that starts it again (none for a terminal window). */
export let started = { folder: 'data', restart: null };
export const setSites = (list, how) => { sites = list; if (how?.folder) started = how; };
/** The site around this page, if it is one that may show it. Firefox does not say which one it is. */
export const parentSite = () => (location.ancestorOrigins ? sites.find((s) => s === location.ancestorOrigins[0]) : sites.at(-1));
/** Tells the site one thing: { state } plus yes-or-no progress. Never amounts, addresses, names or text. */
function tell(message) {
  if (!framed || last === JSON.stringify(message)) return;
  last = JSON.stringify(message);
  for (const to of location.ancestorOrigins ? [parentSite()].filter(Boolean) : sites) window.parent.postMessage({ from: 'bitcoiner-starter-agent', v: 1, ...message }, to);
}
export const tellWaiting = () => tell({ state: 'needs-approval' });
export function tellReady(s) {
  const up = (id) => s.nodes.find((n) => n.id === id)?.state === 'ok', blocks = s.nodes.find((n) => n.id === 'btc-regtest')?.blocks || 0;
  tell({ state: 'ready', done: { docker: s.docker.state === 'running', bitcoin: up('btc-regtest'), blocks: blocks > 100, lightning: up('lnd-regtest'), model: !!(s.model.active || s.model.harness.connected) } });
}
