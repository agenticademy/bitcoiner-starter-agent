// Builds the dashboard for a website into dist/practice: plain files, no nodes.
//   npm run practice            into dist/practice
//   npm run practice -- folder  into that folder (its old content goes)
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { HERE, ROOT, options } from './bundle.js';
import { pack } from '../src/voice.js';

const out = path.resolve(process.argv[2] || path.join(ROOT, 'dist', 'practice'));
if (out === ROOT || ROOT.startsWith(out + path.sep)) throw new Error(`${out} holds this repo.`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const { metafile } = await build({ ...options, metafile: true, entryPoints: { app: path.join(HERE, 'main.js') }, outdir: out, minify: true });
cpSync(path.join(HERE, 'early.js'), path.join(out, 'early.js'));
for (const f of ['voice.html', 'voice-return.js']) cpSync(path.join(HERE, f), path.join(out, f)); // back from the sign-in of ElevenLabs
for (const f of ['style.css', 'icon.svg']) cpSync(path.join(ROOT, 'public', f), path.join(out, f));
const page = readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8').replace('<title>Bitcoiner Starter Agent</title>', '<title>Bitcoiner Starter Agent</title>\n<meta name="robots" content="noindex">\n<script src="early.js"></script>')
  // The character starts loading with the page, not after its scripts.
  .replace('</button>\n    </div>', '</button>\n      <iframe class="character" src="/embed/bitcoiner-agent" title="" tabindex="-1" aria-hidden="true" sandbox="allow-scripts allow-same-origin"></iframe>\n    </div>');
if (!page.includes('class="character"') || !page.includes('early.js')) throw new Error('public/index.html changed: the character has no place in the practice page.');
writeFileSync(path.join(out, 'index.html'), page);
// The robot voice: a worker of its own, so it stays outside the bundle. NOTICE.txt there has the licenses.
const voice = path.join(out, 'robot-voice'), ort = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist'), espeak = path.join(ROOT, 'node_modules', '@echogarden', 'espeak-ng-emscripten');
cpSync(path.join(ROOT, 'public', 'robot-voice'), voice, { recursive: true });
for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) cpSync(path.join(ort, f), path.join(voice, f));
cpSync(path.join(espeak, 'espeak-ng.js'), path.join(voice, 'espeak-ng.js'));
writeFileSync(path.join(voice, 'espeak.pack'), pack(readFileSync(path.join(espeak, 'espeak-ng.js'), 'utf8'), readFileSync(path.join(espeak, 'espeak-ng.data'))));
const modules = path.join(ROOT, 'node_modules', '@wllama');
cpSync(path.join(modules, 'wllama', 'esm', 'wasm', 'wllama.wasm'), path.join(out, 'parts', 'wllama.wasm'));
cpSync(path.join(modules, 'wllama-compat', 'wasm', 'wllama.wasm'), path.join(out, 'parts', 'wllama-compat.wasm'));
// The license of every package that ended up in the bundle.
const packages = [...new Set(Object.keys(metafile.inputs).map((f) => f.match(/.*node_modules\/(@[^/]+\/[^/]+|[^/]+)/)?.[0]).filter(Boolean)), 'node_modules/@wllama/wllama-compat', 'node_modules/onnxruntime-web', 'node_modules/@echogarden/espeak-ng-emscripten'].sort();
const license = (dir) => { const f = readdirSync(path.join(ROOT, dir)).find((x) => /^licen[cs]e/i.test(x)); return f ? readFileSync(path.join(ROOT, dir, f), 'utf8') : `License: ${JSON.parse(readFileSync(path.join(ROOT, dir, 'package.json'), 'utf8')).license}`; };
writeFileSync(path.join(out, 'LICENSES.txt'), ['.', ...packages].map((dir) => `== ${dir === '.' ? 'Bitcoiner Starter Agent' : dir.replace('node_modules/', '')}\n\n${license(dir).trim()}\n`).join('\n'));

const size = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((s, f) => s + (f.isDirectory() ? size(path.join(dir, f.name)) : statSync(path.join(dir, f.name)).size), 0);
console.log(`Built ${out} (${(size(out) / 1e6).toFixed(1)} MB, most of it the programs for a model and for the robot voice, which load only if someone asks for them).`);
