// The practice dashboard: the page in public/ with a server and nodes of its own, all in the
// browser. npm run practice builds it into dist/practice, ready to put on a website.
import { events, fetchHere } from './backend.js';

globalThis.practice = { fetch: fetchHere, events };
globalThis.practice.guide = await import('./guide.js');
await import('../public/app.js');
