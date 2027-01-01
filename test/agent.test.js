import assert from 'node:assert/strict';
import { test } from 'node:test';
import './helpers.js';
const { AIMessage, HumanMessage, ToolMessage } = await import('@langchain/core/messages');
const { buildGraph, forModel, runTurn, toolSpecs } = await import('../src/agent/graph.js');
const { TOOLS, prepare } = await import('../src/agent/tools.js');
const { withSetup } = await import('../src/agent/prompt.js');

/** A scripted model: replies in order, and keeps what it was shown. */
function scripted(...replies) {
  const seen = [], tools = [];
  const answer = (bound) => ({ invoke: async (messages) => { seen.push(messages); tools.push(bound); const r = replies.shift() ?? 'done'; return typeof r === 'string' ? new AIMessage(r) : new AIMessage({ content: '', tool_calls: [].concat(r).map((c, i) => ({ id: `c${seen.length}-${i}`, type: 'tool_call', ...c })) }); } });
  return { seen, tools, chat: { bindTools: (_, o) => answer(o?.tool_choice !== 'none') } };
}
const call = (name, args = {}) => ({ name, args });
function play(model, { ask = () => null } = {}) {
  const ran = [], events = [];
  const graph = buildGraph(() => ({ chat: model.chat }), { prepare: async (name, args) => ({ args, ask: ask(name) }), runTool: async (name, args) => { ran.push([name, args]); return { ok: true, text: `${name} ok` }; } });
  return { ran, events, turn: (input) => runTurn(graph, 't', { setup: 'S', ...input }, (e) => events.push(e)) };
}

test('a tool call runs and its result goes back to the model', async () => {
  const m = scripted(call('stop_node', { node: 'btc-signet' }), 'Stopped.');
  const p = play(m);
  assert.equal((await p.turn({ text: 'stop signet' })).answer, 'Stopped.');
  assert.deepEqual(p.ran, [['stop_node', { node: 'btc-signet' }]]);
  assert.equal(m.seen[1].at(-1).content, 'stop_node ok');
});
test('a risky call waits for the user, and a no is respected', async () => {
  const m = scripted(call('delete_node_data', { node: 'btc-signet' }), 'Fine, I left it.');
  const p = play(m, { ask: () => ({ title: 'Delete?' }) });
  assert.equal((await p.turn({ text: 'delete it' })).paused, true);
  const id = p.events.find((e) => e.type === 'approval').asks[0].id;
  assert.equal((await p.turn({ decisions: { [id]: 'no' } })).answer, 'Fine, I left it.');
  assert.deepEqual(p.ran, []);
  assert.match(m.seen[1].at(-1).content, /said no/);
});
test('a model that insists after a no does not make the user answer twice', async () => {
  const p = play(scripted(call('start_node', { node: 'btc-mainnet' }), call('start_node', { node: 'btc-mainnet', mode: 'full' }), 'Fine.'), { ask: () => ({ title: 'Start?' }) });
  await p.turn({ text: 'start it' });
  assert.equal((await p.turn({ decisions: { [p.events.find((e) => e.type === 'approval').asks[0].id]: 'no' } })).answer, 'Fine.');
  assert.equal(p.events.filter((e) => e.type === 'approval').length, 1); assert.deepEqual(p.ran, []);
});
test('a yes runs it once', async () => {
  const p = play(scripted(call('delete_node_data', { node: 'btc-signet' }), 'Deleted.'), { ask: () => ({ title: 'Delete?' }) });
  await p.turn({ text: 'delete it' });
  await p.turn({ decisions: { [p.events.find((e) => e.type === 'approval').asks[0].id]: 'yes' } });
  assert.equal(p.ran.length, 1);
});
test('real money needs the risks accepted, and a plain yes does not run it', async () => {
  for (const [said, runs] of [['yes', 0], ['accepted', 1]]) {
    const p = play(scripted(call('start_node', { node: 'btc-mainnet' }), 'Fine.'), { ask: () => ({ title: 'Start?', risks: ['It is real money.'] }) });
    await p.turn({ text: 'start it' });
    const [a] = p.events.find((e) => e.type === 'approval').asks; assert.deepEqual(a.risks, ['It is real money.']);
    await p.turn({ decisions: { [a.id]: said } });
    assert.equal(p.ran.length, runs, said);
  }
});
test('writing something else while an approval waits cancels it', async () => {
  const p = play(scripted(call('delete_node_data', { node: 'btc-signet' }), 'Hello.'), { ask: (n) => (n === 'delete_node_data' ? { title: 'Delete?' } : null) });
  await p.turn({ text: 'delete it' });
  assert.equal((await p.turn({ text: 'never mind, hi' })).answer, 'Hello.');
  assert.deepEqual(p.ran, []);
});
test('an answer that claims work nobody did goes back once', async () => {
  const m = scripted('He comenzado el primer nodo.', call('start_node', { node: 'lnd-regtest' }), 'Listo, está arrancando.');
  const p = play(m);
  assert.equal((await p.turn({ text: 'arrancá lightning' })).answer, 'Listo, está arrancando.');
  assert.equal(p.ran.length, 1);
  assert.match(m.seen[1].at(-1).content, /nothing has been done/);
  assert.ok(p.events.some((e) => e.type === 'retract'));
  const stubborn = play(scripted('I started it.', 'I started it.'));
  assert.match((await stubborn.turn({ text: 'start' })).answer, /^I started it\.\n\n.*nothing has changed/);
});
test('the same call twice in a turn runs once', async () => {
  const p = play(scripted(call('start_node', { node: 'btc-signet' }), call('start_node', { node: 'btc-signet' }), 'Started.'));
  await p.turn({ text: 'start signet' });
  assert.equal(p.ran.length, 1);
});
test('a failed call may be tried again, and a read may repeat after a change', async () => {
  const ran = []; let docker = false;
  const m = scripted(call('start_node', { node: 'btc-signet' }), call('open_docker'), call('start_node', { node: 'btc-signet' }), 'Up.');
  const graph = buildGraph(() => ({ chat: m.chat }), { prepare: async (_, args) => ({ args }), runTool: async (name) => { ran.push(name); if (name === 'open_docker') docker = true; return name === 'start_node' && !docker ? { ok: false, text: 'Docker is off' } : { ok: true, text: 'ok' }; } });
  await runTurn(graph, 't', { setup: 'S', text: 'start signet' }, () => {});
  assert.deepEqual(ran, ['start_node', 'open_docker', 'start_node']);
  const p = play(scripted(call('check_setup'), call('mine_practice_blocks', { count: 1 }), call('check_setup'), 'Done.'));
  await p.turn({ text: 'mine' });
  assert.equal(p.ran.length, 3);
});
test('the message of the user is never cut from a long turn', () => {
  const many = Array.from({ length: 30 }, (_, i) => new ToolMessage({ content: 'r', tool_call_id: String(i) }));
  assert.equal(forModel([new HumanMessage('the ask'), new AIMessage({ content: '', tool_calls: many.map((m) => ({ id: m.tool_call_id, name: 'x', args: {} })) }), ...many])[1].content, 'the ask');
});
test('a model that never stops calling tools is cut off', async () => {
  let n = 0;
  const m = scripted(...Array.from({ length: 30 }, () => call('find_method', { search: String(n++) })));
  const p = play(m);
  await p.turn({ text: 'loop' });
  assert.equal(m.seen.length, 8);
  assert.equal(m.tools.at(-1), false, 'the last round may not call tools');
});
test('old setup blocks and long old results are trimmed', () => {
  const list = forModel([new HumanMessage(withSetup('OLD', 'one')), new AIMessage({ content: '', tool_calls: [{ id: 'a', name: 'x', args: {} }] }), new ToolMessage({ content: 'y'.repeat(2000), tool_call_id: 'a' }), new AIMessage('ok'), new HumanMessage(withSetup('NEW', 'two'))], { padToolCalls: true });
  assert.equal(list[1].content, 'one'); assert.equal(list[2].content, ' '); assert.ok(list[3].content.length < 600); assert.match(list[5].content, /NEW/);
});
test('a method the user names comes with what the catalog says of it', async () => {
  const m = scripted('It counts the unspent coins.');
  await play(m).turn({ text: 'What does gettxoutsetinfo do? And sendtoaddress?' });
  const last = m.seen[0].at(-1).content;
  assert.match(last, /gettxoutsetinfo[\s\S]*unspent transaction output set[\s\S]*you may call it/); assert.match(last, /sendtoaddress[\s\S]*only the user may run it/);
  const n = scripted('Hi.'); await play(n).turn({ text: 'connect and disconnect my node' }); assert.doesNotMatch(n.seen[0].at(-1).content, /catalog/);
});
test('bad arguments come back as an explanation, not a crash', async () => {
  assert.match((await prepare('start_node', { node: 'btc-foo' })).error, /Wrong arguments/);
  await assert.rejects(async () => { const r = await prepare('start_node', { node: 'btc-regtest', mode: 'constructor' }); throw new Error(r.error); }, /no mode|Docker/);
  assert.match((await prepare('rm_rf', {})).error, /no tool called/);
});
test('no tool can spend, and deleting always asks', () => {
  assert.ok(!TOOLS.some((t) => /send|pay|wallet|shell|exec/.test(t.name)));
  assert.ok(TOOLS.find((t) => t.name === 'delete_node_data').needsYes);
  assert.equal(toolSpecs.length, TOOLS.length);
});
