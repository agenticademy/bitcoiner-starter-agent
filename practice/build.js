// Builds the practice dashboard into dist/practice: plain files for any website.
//   npm run practice            into dist/practice
//   npm run practice -- folder  into that folder (its old content goes)
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { HERE, ROOT, options } from './bundle.js';

const out = path.resolve(process.argv[2] || path.join(ROOT, 'dist', 'practice'));
if (out === ROOT || ROOT.startsWith(out + path.sep)) throw new Error(`${out} holds this repo.`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({ ...options, entryPoints: { app: path.join(HERE, 'main.js') }, outdir: out, minify: true });
for (const f of ['style.css', 'robot.svg']) cpSync(path.join(ROOT, 'public', f), path.join(out, f));
const page = readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8').replace('<title>Bitcoiner Starter Agent</title>', '<title>Bitcoiner Starter Agent, practice version</title>\n<meta name="robots" content="noindex">');
writeFileSync(path.join(out, 'index.html'), page);
const modules = path.join(ROOT, 'node_modules', '@wllama');
cpSync(path.join(modules, 'wllama', 'esm', 'wasm', 'wllama.wasm'), path.join(out, 'parts', 'wllama.wasm'));
cpSync(path.join(modules, 'wllama-compat', 'wasm', 'wllama.wasm'), path.join(out, 'parts', 'wllama-compat.wasm'));
writeFileSync(path.join(out, 'LICENSES.txt'), ['LICENSE', 'node_modules/@wllama/wllama/LICENCE', 'node_modules/@langchain/langgraph/LICENSE', 'node_modules/zod/LICENSE'].map((f) => { try { return `== ${f}\n\n${readFileSync(path.join(ROOT, f), 'utf8')}`; } catch { return ''; } }).filter(Boolean).join('\n\n'));

const size = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((s, f) => s + (f.isDirectory() ? size(path.join(dir, f.name)) : statSync(path.join(dir, f.name)).size), 0);
console.log(`Built ${out} (${(size(out) / 1e6).toFixed(1)} MB, most of it the model runner, which loads only if someone asks for a model).`);
