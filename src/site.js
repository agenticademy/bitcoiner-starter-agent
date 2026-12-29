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
export const OWN_TAB = 'For your safety this works only when the dashboard is open in its own tab. Open it there and do it again.';
export const OWN_TAB_AGENT = 'REFUSED: the user has the dashboard open inside a website, where nothing that deletes data or changes a mainnet node goes through. Tell them to press "Open in its own tab" at the top of the page and ask again there.';
