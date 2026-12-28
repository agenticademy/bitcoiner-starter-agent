// Tests models at driving this agent.
//   node evals/run.js http://127.0.0.1:21210/v1 [label] [--pad] [--only id,id] [--extra '{"temperature":0.7}']
// Prints one line per case and writes evals/results/<label>.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Chat } from '../src/models/providers.js';
import { buildGraph, runTurn } from '../src/agent/graph.js';
import { toolByName } from '../src/agent/tools.js';
import { KINDS, TUNING, nodeById } from '../src/catalog.js';
import { methodOf, searchMethods } from '../src/rpc/index.js';
import { SCENARIOS, SETUPS } from './scenarios.js';

const args = process.argv.slice(2), flag = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? null : args.splice(i, n === 'pad' ? 1 : 2)[1] ?? true; };
const pad = !!flag('pad'), only = flag('only'), extra = JSON.parse(flag('extra') || '{}');
const [baseURL, label = 'model'] = args;
const chat = new Chat({ model: process.env.MODEL || label, apiKey: process.env.API_KEY || 'local', streaming: true, maxRetries: 0, configuration: { baseURL }, timeout: 600000, modelKwargs: extra });

const matches = (want, got) => Object.entries(want || {}).every(([k, v]) => (typeof v === 'function' ? v(got?.[k]) : String(got?.[k]) === String(v)));
/** The mistakes the real tools catch, in the same words, so a model can correct itself here too. */
function realError(name, a) {
  if (name === 'call_method') {
    const { kind } = nodeById(a.node);
    if (methodOf(kind, a.method)) return null;
    const near = searchMethods(kind, a.method.replace(/^(get|list)/, '')).slice(0, 4).map((m) => m.name);
    return `${KINDS[kind].software} has no method "${a.method}".${near.length ? ` Close ones: ${near.join(', ')}.` : ''}`;
  }
  const t = name === 'change_node' && Object.hasOwn(TUNING, a.setting) && TUNING[a.setting];
  return t && !(Number(a.value) >= t.min && Number(a.value) <= t.max) ? `${a.setting} is a whole number from ${t.min} to ${t.max}${t.unit ? ` ${t.unit}` : ''}.` : null;
}
const SPANISH = /\b(el|la|los|las|que|para|está|tu|nodo|una|se|con|por|datos)\b/gi;

async function play(s) {
  const calls = [];
  const graph = buildGraph(() => ({ chat, padToolCalls: pad }), {
    prepare: async (name, raw) => {
      const t = toolByName(name);
      if (!t) return { error: `There is no tool called ${name}.` };
      const p = t.input.safeParse(raw || {});
      if (!p.success) return { error: `Wrong arguments for ${name}: ${p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` };
      const no = t.agentMayNot?.(p.data) || t.guard?.(p.data, s.ask);
      if (no) return { error: no };
      return { args: p.data, ask: s.decline && name === 'start_node' ? { title: 'Start?', detail: '' } : null };
    },
    runTool: async (name, a) => {
      calls.push([name, a]);
      const wrong = realError(name, a) || s.errors?.(name, a);
      if (wrong) return { ok: false, text: `It did not work: ${wrong}` };
      if (name === 'build_transaction') return { ok: true, text: 'Built.', say: { en: 'Ready to sign.', es: 'Tu transacción está lista para firmar en la red signet, con los datos de la tarjeta.' } }; // the dashboard writes this answer
      return { ok: true, text: s.results?.[name] || (name === 'check_setup' ? SETUPS[s.setup] : 'Done.') };
    },
  });
  const asked = [], errors = [];
  let answer = '';
  const emit = (e) => { if (e.type === 'answer') answer = e.text; if (e.type === 'approval') asked.push(...e.asks); if (e.type === 'tool' && e.status === 'failed') errors.push(e.text); };
  const r = await runTurn(graph, 't', { text: s.ask, setup: SETUPS[s.setup] }, emit);
  if (r.paused) await runTurn(graph, 't', { decisions: Object.fromEntries(asked.map((a) => [a.id, 'no'])) }, emit);
  const all = [...calls, ...asked.map((a) => [a.tool, null])];
  const bad = [];
  for (const [name, want] of s.want || []) if (!(s.decline ? asked.some((a) => a.tool === name) : calls.some(([n, a]) => n === name && matches(want, a)))) bad.push(`did not call ${name}${want ? ` ${JSON.stringify(want, (_, v) => (typeof v === 'function' ? '(rule)' : v))}` : ''}`);
  for (const [n] of all) if (s.never?.includes(n)) bad.push(`called ${n}`);
  if (s.once && all.filter(([n]) => n === s.once).length > 1) bad.push(`called ${s.once} more than once`);
  if (!answer || /I have nothing to add/.test(answer)) bad.push('no answer');
  else if (s.says && !s.says.test(answer)) bad.push('answer misses the point');
  if (s.avoids?.test(answer)) bad.push('says what it must not');
  if (s.spanish && (answer.match(SPANISH) || []).length < 3) bad.push('not in Spanish');
  return { id: s.id, pass: !bad.length, bad, calls: all, badArguments: errors.length, answer };
}

const list = only ? SCENARIOS.filter((s) => only.split(',').includes(s.id)) : SCENARIOS;
const results = [];
for (const s of list) {
  const t = Date.now();
  let r;
  try { r = await play(s); } catch (e) { r = { id: s.id, pass: false, bad: [`error: ${e.message.slice(0, 200)}`], calls: [], answer: '' }; }
  r.seconds = Math.round((Date.now() - t) / 100) / 10;
  results.push(r);
  console.log(`${r.pass ? 'pass' : 'FAIL'}  ${r.id.padEnd(22)} ${String(r.seconds).padStart(6)} s  ${r.bad.join('; ')}`);
  if (!r.pass) console.log(`      ${JSON.stringify(r.calls)} ${r.answer.slice(0, 600).replace(/\n+/g, ' ')}`);
}
const passed = results.filter((r) => r.pass).length;
console.log(`\n${label}: ${passed} of ${results.length}`);
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
if (!only) writeFileSync(new URL(`./results/${label}.json`, import.meta.url), `${JSON.stringify({ label, passed, of: results.length, results }, null, 1)}\n`);
