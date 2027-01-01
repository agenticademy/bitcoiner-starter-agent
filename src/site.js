// agenticademy.org can show this dashboard in a frame, after the user approves it once on this
// computer. The site only gets a window onto it: it cannot read the page, call the server or press
// anything. All it learns is the short progress report in public/site.js.
import { getSite } from './config.js';

/** The only site that may show it. BITCOINER_SITE, or --site in the npm package, adds one more, to develop that page. */
export function sites(extra = process.env.BITCOINER_SITE ?? getSite()?.extra) {
  const list = ['https://agenticademy.org'];
  if (extra) {
    const u = URL.canParse(extra) ? new URL(extra) : null;
    if (!u || u.origin !== extra || !(u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname))) throw new Error(`The extra site must be an origin like http://localhost:3000, not "${extra}".`);
    list.push(u.origin);
  }
  return list;
}
export const siteAllowed = () => !!getSite()?.allowed;

/**
 * A page that shows this one in a frame could cover it and trick a click. So inside the site, nothing
 * that deletes data or changes a mainnet node goes through, not even with a yes.
 */
const OWN_TAB = 'For your safety this works only when the dashboard is open in its own tab. Open it there and do it again.';
/** The same from Tor Browser, by the dashboard's .onion address (src/onion.js): who holds its key is not always who sits here. */
const FAR = 'For your safety this works only on the computer where the dashboard runs. Open it there and do it again.';
const FAR_AGENT = 'REFUSED: the user has the dashboard open through its .onion address, where nothing that deletes data or changes a mainnet node goes through. Tell them to do it on the computer where the dashboard runs.';
const OWN_TAB_AGENT = 'REFUSED: the user has the dashboard open inside a website, where nothing that deletes data or changes a mainnet node goes through. Tell them to press "Open in its own tab" at the top of the page and ask again there.';

/** Why it is refused. where: 'far' through the .onion address, anything else inside a website. */
export const refusal = (where, person) => (where === 'far' ? (person ? FAR : FAR_AGENT) : person ? OWN_TAB : OWN_TAB_AGENT);
