// The agent, as a LangGraph.js graph:
//
//   think ──(no tool calls)──▶ end
//     ▲  └──(tool calls)──▶ approve ──▶ act ──┐
//     └────────────────────────────────────────┘
//                                        └──(a transaction was built)──▶ tell ──▶ end
//
// think    the model reads the conversation and either answers or picks tools
// approve  code checks each call; when one needs the user's yes, the graph pauses with interrupt()
// act      runs the approved calls and hands their results back to the model
//
// tell     writes the answer about a new transaction from the transaction itself, with no model
//
// One more check, in code: small models sometimes say "I started it" without calling anything. Such
// an answer goes back to think once, with a note that nothing has happened.
import { Annotation, Command, END, MemorySaver, START, StateGraph, interrupt, messagesStateReducer } from '@langchain/langgraph';
import { AsyncLocalStorageProviderSingleton as context } from '@langchain/core/singletons';
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import * as z from 'zod';
import { brief } from '../advisor.js';
import { snapshot } from '../nodes.js';
import { visible } from '../realmoney.js';
import { SYSTEM, aboutBlock, withSetup, withoutSetup } from './prompt.js';
import { EXTRA_NOTE, extraSpecs, prepareAny, runAny, stepOf } from './extra.js';
import { TOOLS, amountsIn, hintsFor, toolByName } from './tools.js';

// LangChain sends conversations to LangSmith when these are set in the terminal. Never from here.
for (const k of ['LANGSMITH_TRACING', 'LANGSMITH_TRACING_V2', 'LANGCHAIN_TRACING', 'LANGCHAIN_TRACING_V2']) delete process.env[k];

const MAX_ROUNDS = 8; // model calls in one turn
const KEEP_MESSAGES = 24;

export const toolSpecs = TOOLS.map((t) => {
  const { $schema, ...parameters } = z.toJSONSchema(t.input);
  return { type: 'function', function: { name: t.name, description: t.about, parameters } };
});

const State = Annotation.Root({
  messages: Annotation({ reducer: messagesStateReducer, default: () => [] }),
  rounds: Annotation({ reducer: (_, next) => next, default: () => 0 }),
  decisions: Annotation({ reducer: (_, next) => next, default: () => ({}) }),
  corrected: Annotation({ reducer: (_, next) => next, default: () => false }),
});

const CLAIMS = /\b(I('ve| have)?( now| just| successfully)* (started|stopped|restarted|reinstalled|deleted|changed|mined|opened|launched)|(He|he) (iniciado|comenzado|empezado|arrancado|creado|detenido|parado|apagado|reiniciado|borrado|eliminado|cambiado|minado|abierto|lanzado|puesto en marcha))\b|(^|[.!\n¡] *)(Inicié|Comencé|Empecé|Arranqué|Detuve|Paré|Apagué|Reinicié|Borré|Eliminé|Cambié|Miné|Abrí|Done\b|Listo\b|Hecho\b|Started |Starting |Stopping |Iniciando |Arrancando )/;
/** An answer that says something was done, in a turn where no tool ran. */
export function claimsTooMuch(messages) {
  const last = messages.at(-1);
  if (last.getType() !== 'ai' || last.tool_calls?.length) return false;
  const turn = messages.slice(messages.findLastIndex(isUser));
  return !turn.some((m) => m.getType() === 'tool') && CLAIMS.test(textOf(last));
}
const NOTHING_DONE = '\n\n**Note from the dashboard:** the agent ran no action, so nothing has changed. Ask it again, or use the buttons on the cards.';
const CORRECTION = '(Note from the dashboard, not from the user.) You called no tool, so nothing has been done yet. If the user asked for an action, call the tool now. If not, answer again without saying that you did something. Answer in the language of the user.';

export const textOf = (m) => (typeof m.content === 'string' ? m.content : (m.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
const isUser = (m) => m.getType() === 'human' && m.name !== 'dashboard';
const NO = 'The user said no. Do not try again. Ask what they would like instead.';
const aim = (c) => `${c.name} ${c.args?.node || ''}`;
/** What the user already said no to in this turn. A small model may insist, and a no is asked for only once. */
const refusedIn = (messages) => {
  const turn = messages.slice(messages.findLastIndex(isUser)), calls = new Map(turn.flatMap((m) => m.tool_calls || []).map((c) => [c.id, c]));
  return new Set(turn.filter((m) => m.getType() === 'tool' && m.content === NO && calls.has(m.tool_call_id)).map((m) => aim(calls.get(m.tool_call_id))));
};
/** All that the user wrote, so that code can tell an address of theirs from one the model came up with. */
const saidBy = (messages) => messages.filter(isUser).map((m) => withoutSetup(textOf(m))).join('\n');
/** The same, for what may go in a transaction: when another agent asked (public/webmcp.js), the user wrote nothing. */
const userSaid = (state, config) => (config.configurable?.outside ? '' : saidBy(state.messages));
/** What tools wrote for the user themselves: { en, es }. */
const saidByTools = (messages) => messages.filter((m) => m.getType() === 'tool' && m.artifact?.say).map((m) => m.artifact.say);
const lastCalls = (messages) => messages.slice(messages.findLastIndex((m) => m.getType() === 'ai') + 1);
const inSpanish = (text) => (text.match(/\b(el|la|los|las|un|una|de|desde|para|con|que|quiero|mi|en)\b/gi) || []).length >= 2;
/**
 * Later talk about a transaction: an amount that is not in it, and that nobody else gave, is taken out, and the
 * real ones are added. Returns the corrected answer, or null when it is fine.
 */
export function wrongAmounts(messages) {
  const built = saidByTools(messages), answer = textOf(messages.at(-1));
  if (!built.length || messages.at(-1).getType() !== 'ai' || messages.at(-1).tool_calls?.length) return null;
  const from = messages.findLastIndex(isUser), now = messages.filter((m, i) => m.getType() === 'tool' && (i > from || m.artifact?.say)).map(textOf);
  // A bare 1 in what a tool wrote ("1 coin") is not 1 BTC.
  const known = new Set([...amountsIn(saidBy(messages)), ...amountsIn([...built.map((s) => s.en), ...now].join('\n')).filter((a) => !a.guess)].map((a) => a.sats));
  const wrong = amountsIn(answer).filter((a) => a.unit && !a.rate && !known.has(a.sats));
  if (!wrong.length) return null;
  const es = inSpanish(saidBy(messages.slice(messages.findLastIndex(isUser)))), see = es ? '[ver la tarjeta]' : '[see the card]';
  let fixed = answer;
  for (const w of wrong) fixed = fixed.replaceAll(w.text, see);
  return `${fixed}\n\n**${es ? 'Nota del panel: los montos exactos de tu última transacción' : 'Note from the dashboard: the exact amounts of your last transaction'}**\n\n${built.at(-1)[es ? 'es' : 'en'].split('\n').filter((l) => l.startsWith('- ')).join('\n')}`;
}
const keyOf = (c) => `${c.name} ${JSON.stringify(c.args || {})}`;

/** An answer as words and tool calls only, without the blocks that belong to one provider, such as Claude's thinking. */
const inWords = (m) => new AIMessage({ content: textOf(m) || (m.tool_calls?.length ? '' : '(no answer)'), tool_calls: m.tool_calls });

/**
 * What the model sees: recent messages only, one setup block (the newest), and old tool results cut short.
 *
 * Claude signs its thinking for the exact messages before it, and refuses a chat where one of them changed. Its
 * thinking has to stay while a turn uses tools, so within a turn this only adds messages at the end. Finished turns do
 * change (their setup and long results go), so their thinking goes too. thinking: false takes all of it out.
 */
export function forModel(messages, { padToolCalls = false, thinking = false, extra = false } = {}) {
  // Start at a message of the user, and never cut into the turn in progress. For Claude, the start also stays put while the turn runs.
  const now = messages.findLastIndex(isUser), end = thinking ? now + 1 : messages.length;
  const from = messages.findIndex((m, i) => isUser(m) && (i >= end - KEEP_MESSAGES || i === now));
  const list = messages.slice(Math.max(from, 0));
  const last = list.findLastIndex(isUser);
  return [new SystemMessage(extra ? SYSTEM + EXTRA_NOTE : SYSTEM), ...list.map((message, i) => {
    const type = message.getType();
    const m = type === 'ai' && Array.isArray(message.content) && !(thinking && i > last) ? inWords(message) : message;
    if (type === 'human' && i !== last) return new HumanMessage(withoutSetup(textOf(m))); // also drops the name, which some servers refuse
    if (type === 'tool' && i < last && textOf(m).length > 500) return new ToolMessage({ content: `${textOf(m).slice(0, 500)}\n... (cut)`, tool_call_id: m.tool_call_id, name: m.name });
    // LFM3 repeats a finished call when an earlier tool-call turn has empty text (llama.cpp issue 34360).
    if (padToolCalls && type === 'ai' && m.tool_calls?.length && !textOf(m)) return new AIMessage({ content: ' ', tool_calls: m.tool_calls });
    return m;
  })];
}

/** Claude refused thinking from earlier in this chat. */
const refusesThinking = (e) => e.status === 400 && /signature|thinking/i.test(e.message);

/** getModel() → { chat, padToolCalls, thinking }: a LangChain chat model, looked up on each turn so it can change. */
export function buildGraph(getModel, { checkpointer = new MemorySaver(), prepare: check = prepareAny, runTool: execute = runAny } = {}) {
  async function think(state, config) {
    const { chat, padToolCalls, thinking } = getModel();
    // On the last allowed round the model may not call tools, so the turn always ends in an answer.
    const lastRound = state.rounds >= MAX_ROUNDS - 1;
    const extra = extraSpecs(), model = chat.bindTools([...toolSpecs, ...extra], lastRound ? { tool_choice: 'none' } : undefined);
    const ask = (thinking) => model.invoke(forModel(state.messages, { padToolCalls, thinking, extra: extra.length > 0 }), config);
    let reply = await ask(thinking).catch((e) => { if (thinking && refusesThinking(e)) return ask(false); throw e; });
    if (lastRound && reply.tool_calls?.length) reply = new AIMessage(textOf(reply) || 'I tried several steps and stopped before finishing. Tell me which part to do first.');
    return { messages: [reply], rounds: state.rounds + 1 };
  }

  // Only reads, so it is safe that LangGraph runs it again from the top after the user answers.
  async function approve(state, config) {
    const calls = state.messages.at(-1).tool_calls;
    const asks = [], refused = refusedIn(state.messages);
    for (const c of calls) {
      const p = await check(c.name, c.args, { framed: config.configurable?.framed, said: userSaid(state, config) });
      if (p.ask && !refused.has(aim(c))) asks.push({ id: c.id, tool: c.name, node: toolByName(c.name) && c.args?.node, ...p.ask });
    }
    if (!asks.length) return { decisions: {} };
    // Named here because a browser, where the page on the website runs, forgets the config after an await.
    return { decisions: context.runWithConfig(config, () => interrupt({ asks })) }; // { [call id]: 'yes' | 'no' | 'accepted' }, the last one when the risks of real money were accepted too
  }

  async function act(state, config) {
    const last = state.messages.at(-1);
    const turnStart = state.messages.findLastIndex(isUser);
    // Calls that worked in this turn. One that changes something makes earlier answers old, so those may run again.
    const done = new Set(), refused = refusedIn(state.messages);
    const worked = (c) => { if (toolByName(c.name) && !toolByName(c.name).read && c.name !== 'call_method') done.clear(); done.add(keyOf(c)); };
    const made = new Map(state.messages.slice(turnStart, -1).flatMap((m) => m.tool_calls || []).map((c) => [c.id, c]));
    for (const m of state.messages.slice(turnStart, -1)) if (m.getType() === 'tool' && m.status !== 'error' && made.has(m.tool_call_id)) worked(made.get(m.tool_call_id));
    const out = [];
    for (const c of last.tool_calls) {
      const { label, args: shown } = stepOf(c.name, c.args);
      const say = (status, text) => config.writer?.({ type: 'tool', id: c.id, name: c.name, label, args: shown, status, text });
      let result;
      if (done.has(keyOf(c))) result = { ok: true, text: 'You already made this exact call in this turn, and its result is above. Do not call it again. Tell the user the result now.' };
      else if (state.decisions[c.id] === 'no' || refused.has(aim(c))) result = { ok: false, text: NO };
      else {
        say('running');
        const p = await check(c.name, c.args, { framed: config.configurable?.framed, said: userSaid(state, config) });
        // Things may have changed while the user was deciding, so an unapproved risk still stops here.
        if (p.error) result = { ok: false, text: p.error };
        else if (p.ask && state.decisions[c.id] !== (p.ask.risks ? 'accepted' : 'yes')) result = { ok: false, text: 'This needs the approval of the user, and they have not given it.' };
        else result = await execute(c.name, p.args);
      }
      if (result.ok && !done.has(keyOf(c))) worked(c);
      say(result.ok ? 'done' : 'failed', result.text);
      out.push(new ToolMessage({ content: result.text, tool_call_id: c.id, name: c.name, status: result.ok ? 'success' : 'error', ...(result.say ? { artifact: { say: result.say } } : {}) }));
    }
    return { messages: out };
  }

  return new StateGraph(State)
    .addNode('think', think).addNode('approve', approve).addNode('act', act)
    .addEdge(START, 'think')
    // First it gets a chance to do it. If it insists, the person is told that nothing happened.
    .addNode('admit', async (s) => { const last = s.messages.at(-1); return { messages: [new AIMessage({ id: last.id, content: textOf(last) + NOTHING_DONE })] }; })
    .addNode('correct', async () => ({ messages: [new HumanMessage({ content: CORRECTION, name: 'dashboard' })], corrected: true }))
    // An answer about a new transaction comes from the transaction, never from the model.
    .addNode('tell', async (s) => { const es = inSpanish(withoutSetup(textOf(s.messages[s.messages.findLastIndex(isUser)]))); return { messages: [new AIMessage(saidByTools(lastCalls(s.messages)).map((t) => t[es ? 'es' : 'en']).join('\n\n'))] }; })
    .addNode('amounts', async (s) => { const last = s.messages.at(-1); return { messages: [new AIMessage({ id: last.id, content: wrongAmounts(s.messages) })] }; })
    .addConditionalEdges('think', (s) => (s.messages.at(-1).tool_calls?.length ? 'approve' : wrongAmounts(s.messages) ? 'amounts' : !claimsTooMuch(s.messages) ? END : s.corrected ? 'admit' : 'correct'), ['approve', 'amounts', 'correct', 'admit', END])
    .addEdge('correct', 'think').addEdge('admit', END).addEdge('tell', END).addEdge('amounts', END)
    .addEdge('approve', 'act').addConditionalEdges('act', (s) => (saidByTools(lastCalls(s.messages)).length ? 'tell' : 'think'), ['tell', 'think'])
    .compile({ checkpointer });
}

/**
 * Runs one turn, or resumes a paused one, and reports it through emit():
 *   step { node }, token { text }, tool { id, label, status, text }, approval { asks }, answer { text }
 */
export async function runTurn(graph, threadId, { text, decisions, setup, about = '', past = [], framed = false, outside = false }, emit, signal) {
  const config = { configurable: { thread_id: threadId, framed, outside }, recursionLimit: 60, signal };
  let input;
  if (decisions) input = new Command({ resume: decisions });
  else {
    // A new message while an approval waits means the user moved on: answer the open calls with a no.
    const now = await graph.getState(config);
    // A conversation from before a restart goes on from its words.
    if (past.length && !now.values?.messages?.length) await graph.updateState(config, { messages: past.map((m) => (m.who === 'me' ? new HumanMessage(m.text) : new AIMessage(m.text))) }, 'tell');
    if (now.next.length) {
      const last = now.values.messages?.at(-1);
      if (last?.tool_calls?.length) {
        await graph.updateState(config, { messages: last.tool_calls.map((c) => new ToolMessage({ content: 'The user did not answer and wrote something else.', tool_call_id: c.id, name: c.name })), decisions: {} }, 'act');
      }
    }
    input = { messages: [new HumanMessage(withSetup((setup ?? brief(visible(await snapshot()))) + aboutBlock(about) + hintsFor(text), text))], rounds: 0, decisions: {}, corrected: false };
  }
  // Once there is a transaction, words are shown only after their amounts are checked.
  const checked = saidByTools((await graph.getState(config)).values?.messages || []).length > 0;
  let answer = '';
  for await (const [mode, part] of await graph.stream(input, { ...config, streamMode: ['updates', 'messages', 'custom'] })) {
    if (mode === 'custom') emit(part);
    else if (mode === 'messages') {
      const [chunk, meta] = part;
      const t = meta.langgraph_node === 'think' && chunk.getType() === 'ai' ? textOf(chunk) : '';
      if (t && !checked) emit({ type: 'token', text: t });
    } else {
      if (part.__interrupt__) { emit({ type: 'approval', asks: part.__interrupt__[0].value.asks }); return { paused: true }; }
      const name = Object.keys(part)[0];
      emit({ type: 'step', node: name });
      if (name === 'correct') { answer = ''; emit({ type: 'retract' }); }
      if (['admit', 'tell', 'amounts'].includes(name)) answer = textOf(part[name].messages[0]).trim();
      if (name === 'think') { const m = part.think.messages[0]; if (!m.tool_calls?.length) answer = textOf(m).trim(); else emit({ type: m.tool_calls.some((c) => c.name === 'build_transaction') ? 'retract' : 'calling' }); }
    }
  }
  emit({ type: 'answer', text: answer || 'I have nothing to add. Ask me again in other words if that did not help.' });
  return { paused: false, answer };
}
