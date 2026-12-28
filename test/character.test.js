// The dashboard tells the site's character where to look. Here, a page of three things and a made-up character.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
const heard = [], events = {};
const thing = (x, y, w, h, extra = {}) => ({ getBoundingClientRect: () => ({ x, y, width: w, height: h }), closest: () => null, matches: () => true, after() {}, ...extra });
const agent = thing(500, 100, 200, 200), top = thing(20, 40, 200, 30), card = thing(20, 40, 200, 30, { id: 'card-btc-regtest', querySelector: () => top });
const arc = thing(560, 60, 40, 20, { closest: (s) => (s === '[data-node]' ? { dataset: { node: 'btc-regtest' } } : null) });
const character = { contentWindow: { postMessage: (m) => heard.push(m) }, classList: { add() {} } };
const frames = []; const frame = () => { for (const f of frames.splice(0)) f?.(); };
const on = (type, f) => { events[type] = f; };
Object.assign(globalThis, {
  practice: {}, location: { origin: 'https://site.test' }, earlyMessages: [{ source: character.contentWindow, origin: 'https://site.test', data: { from: 'agenticademy', type: 'ready' } }],
  window: { addEventListener() {} }, requestAnimationFrame: (f) => frames.push(f), cancelAnimationFrame: (n) => { if (n) frames[n - 1] = null; },
  document: { querySelector: (s) => (s === '#agent' ? agent : character), getElementById: () => card, addEventListener: on, documentElement: { addEventListener: on } },
});
const { look, startCharacter } = await import('../public/character.js');
startCharacter();
const move = (target, x, y, more) => { events.pointermove({ target, clientX: x, clientY: y, movementX: 1, movementY: 0, pointerType: 'mouse', ...more }); frame(); };
const last = () => { const { type, node, why, x, y } = heard.at(-1); return [type, node, why, x, y]; };

test('it looks at the pointer itself, on the ring and anywhere else', () => {
  move(arc, 600, 70); assert.deepEqual(last(), ['look', 'btc-regtest', 'pointer', 0, -130], 'the piece of the ring, not the card of its node');
  move(agent, 900, 500); assert.deepEqual(last(), ['look', 'pointer', 'pointer', 300, 300]);
});
test('it lets go when the pointer rests or leaves, once', () => {
  mock.timers.tick(3900); assert.equal(last()[1], 'pointer');
  mock.timers.tick(200); assert.equal(last()[1], null);
  const n = heard.length; events.pointerleave({ pointerType: 'mouse' }); assert.equal(heard.length, n);
  move(agent, 10, 10); events.pointerleave({ pointerType: 'mouse' }); assert.equal(last()[1], null);
});
test('the work of the agent goes first for two seconds', () => {
  look('btc-regtest'); assert.deepEqual(last(), ['look', 'btc-regtest', 'agent', -480, -145]);
  move(agent, 900, 500); assert.equal(last()[2], 'agent');
  mock.timers.tick(2100); move(agent, 900, 500); assert.equal(last()[2], 'pointer');
});
test('a finger is followed only where it taps, and a page moving under a still pointer is not a move', () => {
  const n = heard.length; move(agent, 1, 1, { pointerType: 'touch' }); move(agent, 1, 1, { movementX: 0 }); assert.equal(heard.length, n);
  events.pointerdown({ target: card, clientX: 100, clientY: 700, pointerType: 'touch' }); events.pointerleave({ pointerType: 'touch' }); frame(); assert.deepEqual(last().slice(3), [-500, 500]);
  mock.timers.tick(1600); assert.equal(last()[1], null);
});
