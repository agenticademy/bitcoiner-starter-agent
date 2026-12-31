// The dashboard for a website: the page in public/ with a server of its own, all in the browser, and
// every node off until the visitor sets up a real one. npm run practice builds it into dist/practice, ready to put on a website.
import { events, fetchHere, startLocal } from './backend.js';

globalThis.practice = { fetch: fetchHere, events, modelFile: startLocal };
globalThis.practice.guide = await import('./guide.js');
await import('../public/app.js');
