// Points docker/compose.yml at the newest official release of every node program.
//   npm run update-nodes            change it
//   npm run update-nodes -- --check only say what is new
// .github/workflows/node-versions.yml runs it every day.
import { readFileSync, writeFileSync } from 'node:fs';
import { COMPOSE_FILE } from '../src/paths.js';
import { SOURCES, findLatest, isSkipped, newer, pinned } from '../src/versions.js';

let text = readFileSync(COMPOSE_FILE, 'utf8'), failed = false;
const changes = [];
for (const [kind, now] of Object.entries(pinned(text))) {
  try {
    const next = await findLatest(kind);
    // The same version with another digest is a rebuilt image, usually with fixes in its base system.
    // The only way back is from a release that SOURCES says to skip.
    if (!isSkipped(kind, now.version) && !newer(next.version, now.version) && (next.version !== now.version || next.value === now.value)) { console.log(`${kind}: ${now.version} is the newest`); continue; }
    const from = `${SOURCES[kind].env}:-${now.value}`;
    text = text.replaceAll(from, `${SOURCES[kind].env}:-${next.value}`);
    changes.push(next.version !== now.version ? `${kind} ${now.version} to ${next.version}` : `${kind} ${now.version}, rebuilt image`);
    console.log(`${kind}: ${changes.at(-1)}. ${next.notes}`);
  } catch (e) { failed = true; console.error(`${kind}: could not check (${e.message}). It stays on ${now.version}`); }
}
if (changes.length && !process.argv.includes('--check')) {
  writeFileSync(COMPOSE_FILE, text);
  if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `changes=${changes.join(', ')}\n`, { flag: 'a' });
}
// A source that stops answering must not go unnoticed: the daily run shows as failed.
if (failed) process.exitCode = 2;
