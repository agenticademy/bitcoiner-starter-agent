// Builds the npm package into dist/npm: the server and the command, each in one readable file with the
// libraries inside. So the user downloads one package, with exactly the libraries that were tested
// here, and npm runs no install script. Publish that folder, never this repo's root.
//   npm run package
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { NAME } from '../src/package.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..'), OUT = path.join(ROOT, 'dist', 'npm');
const from = (...p) => path.join(ROOT, ...p), to = (...p) => path.join(OUT, ...p);
const { version, description, license, engines } = JSON.parse(readFileSync(from('package.json'), 'utf8'));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(to('src'), { recursive: true });
const { metafile } = await build({
  entryPoints: [from('src', 'server.js'), from('src', 'cli.js')], outdir: to('src'), absWorkingDir: ROOT, metafile: true,
  bundle: true, platform: 'node', format: 'esm', target: 'node22', legalComments: 'none', logLevel: 'warning',
  // Some libraries are written in the older module format and look for these.
  banner: { js: "import { createRequire as bundleRequire } from 'node:module'; const require = bundleRequire(import.meta.url);" },
});
for (const f of readdirSync(from('src', 'rpc')).filter((x) => x.endsWith('.json'))) cpSync(from('src', 'rpc', f), to('src', f)); // src/rpc/index.js looks next to the file it is in
for (const f of ['public', 'docker', 'LICENSE']) cpSync(from(f), to(f), { recursive: true });
cpSync(path.join(HERE, 'bin'), to('bin'), { recursive: true });
cpSync(path.join(HERE, 'README.md'), to('README.md'));

// The license of every library inside the two files.
const packages = [...new Set(Object.keys(metafile.inputs).map((f) => f.match(/.*node_modules\/(@[^/]+\/[^/]+|[^/]+)/)?.[0]).filter(Boolean))].sort();
const about = (dir) => JSON.parse(readFileSync(from(dir, 'package.json'), 'utf8'));
const text = (dir) => { const f = readdirSync(from(dir)).find((x) => /^licen[cs]e/i.test(x)); return f ? readFileSync(from(dir, f), 'utf8').trim() : `License: ${about(dir).license}`; };
writeFileSync(to('LICENSES.txt'), `The libraries inside src/server.js and src/cli.js, and their licenses.\n\n${packages.map((dir) => `== ${about(dir).name} ${about(dir).version}\n\n${text(dir)}\n`).join('\n')}`);

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)])).sort();
// Tells two builds of one version apart, so that a test build is replaced by the next one.
const hash = createHash('sha256');
for (const f of files(OUT)) hash.update(path.relative(OUT, f).split(path.sep).join('/')).update(readFileSync(f));
writeFileSync(to('package.json'), `${JSON.stringify({
  name: NAME, version, description, license: `${license} AND GPL-3.0-or-later`, type: 'module', engines, build: hash.digest('hex').slice(0, 12),
  bin: { [NAME]: 'bin/start.cjs' },
  repository: { type: 'git', url: 'git+https://github.com/agenticademy/bitcoiner-starter-agent.git' },
  homepage: 'https://github.com/agenticademy/bitcoiner-starter-agent#readme', bugs: 'https://github.com/agenticademy/bitcoiner-starter-agent/issues',
  keywords: ['bitcoin', 'lightning', 'ordinals', 'nostr', 'node', 'dashboard', 'agent', 'langgraph'],
}, null, 2)}\n`);
console.log(`Built ${OUT}: version ${version}, ${files(OUT).length} files, ${(files(OUT).reduce((s, f) => s + statSync(f).size, 0) / 1e6).toFixed(1)} MB, ${packages.length} libraries inside.`);
