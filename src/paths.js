// Where things live. Everything this app writes goes under data/: in this folder, where git ignores
// it, or in the user's home when it runs from the npm package (see package.js).
import { cpSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVICE } from './package.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.BITCOINER_DATA || path.join(ROOT, 'data');
mkdirSync(DATA, { recursive: true, mode: 0o700 });
// The Nostr relay's container keeps reading one of these files from where it was, so the package puts
// them next to the settings: the program's own folder is replaced by an update.
if (SERVICE) cpSync(path.join(ROOT, 'docker'), path.join(DATA, 'docker'), { recursive: true });
export const COMPOSE_FILE = path.join(SERVICE ? DATA : ROOT, 'docker', 'compose.yml');
