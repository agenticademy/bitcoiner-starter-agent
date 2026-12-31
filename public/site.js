// When agenticademy.org shows this dashboard in a frame: how the page knows, and all it tells the site.
// The site can ask this page to open its points, and nothing else. See also character.js.
// The website's version (practice/) runs inside the site and brings its own server, with every node off.
export const practice = globalThis.practice || null;
export const server = practice || { fetch: (...a) => fetch(...a), events: () => new EventSource('/api/events') };
export const framed = !practice && window.top !== window.self;
export const MODE = framed ? 'embed' : 'page';
export const ownTab = `${location.origin}/`;

let sites = [], last = '', bar = false;
/** How this dashboard was started: the folder of its settings, and the command that starts it again (none for a terminal window). */
export let started = { folder: 'data', restart: null };
export const setSites = (list, how) => { sites = list; if (how?.folder) started = how; };
/** The site around this page, if it is one that may show it. Firefox does not say which one it is. */
export const parentSite = () => (location.ancestorOrigins ? sites.find((s) => s === location.ancestorOrigins[0]) : sites.at(-1));
/** Tells the site one thing: { state } plus yes-or-no progress. Never amounts, addresses, names or text. */
function tell(message) {
  if (!framed || last === JSON.stringify(message)) return;
  last = JSON.stringify(message);
  send(message);
}
function send(message) {
  const to = practice ? [location.origin] : location.ancestorOrigins ? [parentSite()].filter(Boolean) : sites;
  for (const origin of to) window.parent.postMessage({ from: 'bitcoiner-starter-agent', v: 1, ...message }, origin);
}
/** The total for the button in the site's bar. The website's version stays quiet while it shows the visitor's own dashboard. */
export const tellPoints = (points) => { if (framed || (practice && window.parent !== window && !practice.guide.over())) send({ type: 'points', points }); };
/** Calls took() once when the site's bar has a button for the points, and open() when someone presses it. */
export function pointsInBar({ took, open }) {
  const hear = (e) => {
    if (e.source !== window.parent || e.source === window || e.data?.from !== 'agenticademy' || !(practice ? e.origin === location.origin : framed && sites.includes(e.origin))) return;
    if (e.data.type === 'bar' && !bar) { bar = true; took(); }
    if (e.data.type === 'points' && !practice?.guide.over()) open();
  };
  addEventListener('message', hear);
  globalThis.earlyMessages?.forEach(hear); // see practice/early.js
}
export const tellWaiting = () => tell({ state: 'needs-approval' });
export function tellReady(s) {
  const up = (id) => s.nodes.find((n) => n.id === id)?.state === 'ok', blocks = s.nodes.find((n) => n.id === 'btc-regtest')?.blocks || 0;
  tell({ state: 'ready', done: { docker: s.docker.state === 'running', bitcoin: up('btc-regtest'), blocks: blocks > 100, lightning: up('lnd-regtest'), model: !!(s.model.active || s.model.harness.connected) } });
}
