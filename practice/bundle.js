// How the real code becomes something a browser can run: what Node.js would give it is swapped for
// the stand-ins of this folder. Used by build.js and by test/practice.test.js.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinned } from '../src/versions.js';

export const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');

// What a browser does not have, and what stands in for it.
const STAND_INS = { 'node:fs': 'stand-ins', 'node:os': 'stand-ins', 'node:crypto': 'stand-ins', 'src/config.js': 'stand-ins', 'src/system.js': 'stand-ins', 'src/versions.js': 'stand-ins', 'src/connected.js': 'stand-ins', 'src/psbt.js': 'psbt', 'src/docker.js': 'docker' };
const swap = {
  name: 'stand-ins',
  setup(b) {
    b.onResolve({ filter: /^node:(fs|os|crypto)$/ }, ({ path: p }) => ({ path: path.join(HERE, `${STAND_INS[p]}.js`) }));
    b.onResolve({ filter: /^\.\.?\// }, ({ path: p, resolveDir }) => {
      const to = STAND_INS[path.relative(ROOT, path.resolve(resolveDir, p)).split(path.sep).join('/')];
      return to && { path: path.join(HERE, `${to}.js`) };
    });
    // The lists of methods and the versions compose.yml pins, as text inside the bundle.
    b.onResolve({ filter: /^practice:data$/ }, () => ({ path: 'data', namespace: 'practice' }));
    b.onLoad({ filter: /.*/, namespace: 'practice' }, () => {
      const rpc = path.join(ROOT, 'src', 'rpc'), files = Object.fromEntries(readdirSync(rpc).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.stringify(JSON.parse(readFileSync(path.join(rpc, f), 'utf8')))]));
      return { contents: `export const FILES = ${JSON.stringify(files)};\nexport const VERSIONS = ${JSON.stringify(pinned())};`, loader: 'js' };
    });
  },
};

export const options = {
  bundle: true, splitting: true, format: 'esm', platform: 'browser', target: 'es2024', legalComments: 'none', chunkNames: 'parts/[hash]',
  plugins: [swap], inject: [path.join(HERE, 'process.js')], logLevel: 'warning',
};
