// What the npm package adds: a name, a command, and one folder in the user's home for the program and
// the settings. The server and src/cli.js share these. A copy started with start.sh uses none of it.
import os from 'node:os';
import path from 'node:path';

export const NAME = 'bitcoiner-starter-agent';
/** Installs it, opens it and updates it. @latest, or npx would keep running the copy it got first. */
export const COMMAND = `npx ${NAME}@latest`;
/** True in the server that src/cli.js keeps running in the background. */
export const SERVICE = process.env.BITCOINER_SERVICE === '1';
/** program/ is replaced by an update. data/ holds the settings, and no update touches it. */
export const DEFAULT_HOME = path.join(os.homedir(), `.${NAME}`);

/** A folder as a person writes it. */
export const short = (dir) => { const home = os.homedir(); return dir === home || dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir; };
/** Is version a later than b? */
export function later(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split('-')[0].split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
