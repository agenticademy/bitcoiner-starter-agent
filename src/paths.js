// Where things live. Everything this app writes goes under data/, which git ignores.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.BITCOINER_DATA || path.join(ROOT, 'data');
export const COMPOSE_FILE = path.join(ROOT, 'docker', 'compose.yml');
mkdirSync(DATA, { recursive: true, mode: 0o700 });
