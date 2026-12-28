// Claude's newer models sign their thinking for one exact conversation: the system prompt, the tools and every
// message before it. This stand-in for the Anthropic API checks that as the real one does, so no key is needed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import './helpers.js';
const { ChatAnthropic } = await import('@langchain/anthropic');
const { AIMessage } = await import('@langchain/core/messages');
const { buildGraph, runTurn } = await import('../src/agent/graph.js');
const { explain, Chat } = await import('../src/models/providers.js');

const MISMATCH = (at) => `${at}: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation. Remove the block, or set \`thinking.block_binding.prefix_mismatch_behavior\` to "drop_block". That setting requires the \`thinking-binding-controls-2026-08-01\` value in the \`anthropic-beta\` header.`;
const blocks = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content);
const plain = (list) => list.map((m) => ({ role: m.role, content: blocks(m).filter((b) => b.type !== 'thinking') }));
const sign = (body, before, previous) => createHash('sha256').update(JSON.stringify([body.system, [...body.tools].sort((a, b) => a.name.localeCompare(b.name)), plain(before), previous])).digest('hex');
function problem(body) {
  let previous = null;
  for (const [i, m] of body.messages.entries()) for (const [j, b] of blocks(m).entries()) {
    if (b.type === 'text' && !b.text.trim()) return `messages.${i}.content.${j}: text content blocks must be non-empty`;
    if (b.type !== 'thinking') continue;
    if (typeof b.thinking !== 'string') return `messages.${i}.content.${j}.thinking: Field required`;
    if (b.signature !== sign(body, body.messages.slice(0, i), previous)) return MISMATCH(`messages.${i}.content.${j}`);
    previous = b.signature;
  }
  return null;
}

const asked = [], script = [];
let refuse = []; // which requests the stand-in turns away, whatever they hold
const server = createServer(async (req, res) => {
  let text = ''; for await (const c of req) text += c;
  const body = JSON.parse(text); asked.push(body);
  const refused = refuse.includes(asked.length);
  const wrong = refused ? MISMATCH('messages.1.content.0') : problem(body);
  if (wrong) { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: wrong } })); }
  const previous = body.messages.flatMap(blocks).filter((b) => b.type === 'thinking').at(-1)?.signature ?? null;
  const out = [].concat(script.shift() ?? 'done');
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send('message_start', { message: { id: `msg_${asked.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  send('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
  send('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: sign(body, body.messages, previous) } });
  send('content_block_stop', { index: 0 });
  out.forEach((o, i) => {
    const index = i + 1, isText = typeof o === 'string';
    send('content_block_start', { index, content_block: isText ? { type: 'text', text: '' } : { type: 'tool_use', id: `toolu_${asked.length}_${i}`, name: o.name, input: {} } });
    send('content_block_delta', { index, delta: isText ? { type: 'text_delta', text: o } : { type: 'input_json_delta', partial_json: JSON.stringify(o.args) } });
    send('content_block_stop', { index });
  });
  send('message_delta', { delta: { stop_reason: typeof out.at(-1) === 'string' ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } });
  send('message_stop', {}); res.end();
}).listen(0, '127.0.0.1');
await new Promise((ok) => server.once('listening', ok));
after(() => server.close());

const claude = () => ({ thinking: true, chat: new ChatAnthropic({ model: 'claude-sonnet-5-6', apiKey: 'not-a-key', maxTokens: 4096, maxRetries: 0, streaming: true, anthropicApiUrl: `http://127.0.0.1:${server.address().port}` }) });
const call = (name, args = {}) => ({ name, args });
function start(getModel = claude, { ask = () => null } = {}) {
  asked.length = script.length = 0; refuse = [];
  const events = [];
  const graph = buildGraph(getModel, { prepare: async (name, args) => ({ args, ask: ask(name) }), runTool: async (name, args) => ({ ok: true, text: `${name} ${args.search || ''} ok ${'long result '.repeat(80)}` }) });
  let n = 0;
  return { events, say: (text) => runTurn(graph, 't', { setup: `the state of the computer, number ${++n}`, text }, (e) => events.push(e)), decide: (decisions) => runTurn(graph, 't', { decisions }, (e) => events.push(e)) };
}
const thoughts = (body) => body.messages.flatMap(blocks).filter((b) => b.type === 'thinking').length;

test('Claude answers a second and a third message', async () => {
  const p = start(); script.push('One.', 'Two.', 'Three.');
  assert.equal((await p.say('hi')).answer, 'One.');
  assert.equal((await p.say('and then?')).answer, 'Two.');
  assert.equal((await p.say('and then?')).answer, 'Three.');
});
test('Claude keeps its thinking while it uses tools, and later turns go on without it', async () => {
  const p = start(); script.push(call('check_setup'), call('find_method', { search: 'fee' }), 'Here.', 'Yes.');
  assert.equal((await p.say('what fee?')).answer, 'Here.');
  assert.deepEqual(asked.map(thoughts), [0, 1, 2]);
  assert.equal((await p.say('sure?')).answer, 'Yes.');
  assert.equal(thoughts(asked.at(-1)), 0);
  assert.equal(asked.at(-1).messages.flatMap(blocks).filter((b) => b.type === 'tool_use').length, 2);
});
test('a chat with messages that failed goes on', async () => {
  const p = start(); script.push('One.');
  await p.say('hi'); refuse = [2, 3, 4, 5];
  await assert.rejects(p.say('a'), /signature/);
  await assert.rejects(p.say('b'), /signature/);
  script.push('Three.'); assert.equal((await p.say('c')).answer, 'Three.');
});
test('Claude gets its note when it says it did something and did not', async () => {
  const p = start(); script.push(call('check_setup'), 'Looks fine.', 'I started it.', call('start_node', { node: 'btc-signet' }), 'Started.');
  await p.say('look');
  assert.equal((await p.say('start signet')).answer, 'Started.');
  assert.equal(thoughts(asked.at(-1)), 2);
});
test('a turn with many tool calls does not change what came before it', async () => {
  const p = start();
  for (let i = 0; i < 9; i++) { script.push(`Answer ${i}.`); await p.say(`question ${i}`); }
  script.push(...Array.from({ length: 5 }, (_, i) => Array.from({ length: 4 }, (_, j) => call('find_method', { search: `${i}-${j}` }))), 'Found.');
  assert.equal((await p.say('look all of these up')).answer, 'Found.');
  assert.equal(thoughts(asked.at(-1)), 5);
});
test('Claude goes on after an approval, and after the last round', async () => {
  const p = start(claude, { ask: (n) => (n === 'delete_node_data' ? { title: 'Delete?' } : null) });
  script.push(call('check_setup'), call('delete_node_data', { node: 'btc-signet' }), 'Deleted.');
  assert.equal((await p.say('delete it')).paused, true);
  assert.equal((await p.decide({ [p.events.find((e) => e.type === 'approval').asks[0].id]: 'yes' })).answer, 'Deleted.');
  script.push(...Array.from({ length: 7 }, (_, i) => call('find_method', { search: `x${i}` })), 'Enough.', 'Hello.');
  assert.equal((await p.say('look')).answer, 'Enough.');
  assert.deepEqual(asked.at(-1).tool_choice, { type: 'none' });
  assert.equal((await p.say('hi')).answer, 'Hello.');
});
test('if thinking is refused anyway, the message is sent once more without it', async () => {
  const p = start(); script.push(call('check_setup'), 'Fine.');
  refuse = [2];
  assert.equal((await p.say('look')).answer, 'Fine.');
  assert.deepEqual(asked.map(thoughts), [0, 1, 0]);
});
test('a chat that began with Claude goes on with another model, and back', async () => {
  const seen = [], other = { chat: { bindTools: () => ({ invoke: async (m) => { seen.push(m); return new AIMessage('From the other one.'); } }) } };
  let model = claude(); const p = start(() => model);
  script.push(call('check_setup'), 'From Claude.', 'Claude again.');
  await p.say('hi'); model = other;
  assert.equal((await p.say('you?')).answer, 'From the other one.');
  for (const m of seen[0]) assert.equal(typeof m.content, 'string', 'only plain text goes to the other model');
  assert.equal(seen[0].filter((m) => m.tool_calls?.length).length, 1);
  model = claude(); assert.equal((await p.say('and you?')).answer, 'Claude again.');
});
test('errors of a provider read as words, and never stop in the middle of one', () => {
  const e = explain(Object.assign(new Error(`400 ${MISMATCH('messages.1.content.0')}`), { status: 400 }));
  assert.match(e, /^The model could not go on with this chat/); assert.doesNotMatch(e, /signature|block/);
  const long = explain(Object.assign(new Error(`400 ${'something odd '.repeat(60)}`), { status: 400 }));
  assert.match(long, /^The provider did not accept this request/); assert.match(long, /(something|odd)…$/); assert.ok(long.length < 320);
  assert.match(explain(Object.assign(new Error('529 overloaded_error'), { status: 529 })), /^The model's server had a problem/);
  assert.match(explain(Object.assign(new Error('400 prompt is too long: 1200000 tokens > 1000000 maximum'), { status: 400 })), /too long/);
});
