// On agenticademy.org the site may put its own character inside the ring: a page of the site, in a
// frame over the agent's button. It gets moods and directions to animate from, and no node data.
// The one message this page listens to is that character saying it is ready to be seen.
// This repo has no character of its own. Without the site's, the ring stays empty.
import { framed, parentSite, practice } from './site.js';

const PATH = '/embed/bitcoiner-agent';
const middle = document.querySelector('#agent');
let frame = null, site = null, ready = false, now = 'idle';

const tell = (message) => { if (ready) frame.contentWindow.postMessage({ from: 'bitcoiner-starter-agent', v: 1, ...message }, site); };

let explaining = false;
/** While the character takes someone through the installation, its resting mood is 'guiding'. */
export function guiding(on) { explaining = on; if (['idle', 'guiding'].includes(now)) mood('idle'); }
/** idle, asleep, thinking, working, asking, guiding */
export function mood(name) { if (name === 'idle' && explaining) name = 'guiding'; if (now !== name) { now = name; tell({ type: 'mood', mood: name }); } }
/** Something that just happened, for a short reaction: done, error, no */
export const react = (name) => tell({ type: 'react', name });

// Where to look: at the work for a moment, otherwise wherever the pointer goes, until it rests.
const WORK = 2000, REST = 4000, TAP = 1500; // milliseconds
let busyUntil = 0, following = false, resting = 0, drawing = 0;

/** From the middle of the character to a point on the page, in CSS pixels. x grows to the right and y down. */
function from(x, y) {
  const a = middle.getBoundingClientRect();
  return { x: Math.round(x - a.x - a.width / 2), y: Math.round(y - a.y - a.height / 2) };
}
const centerOf = (box) => { const b = box.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; };
function lookAt(node, box) {
  letGo(); busyUntil = Date.now() + WORK;
  tell({ type: 'look', node, why: 'agent', ...from(...centerOf(box)) });
}
/** The agent works on this node. */
export function look(node) { const card = document.getElementById(`card-${node}`); if (card) lookAt(node, card.querySelector('.top')); }
/** Looks at the step it is explaining, for a moment. */
export const lookAtStep = (box) => lookAt('step', box);

const nodeUnder = (t) => t?.closest?.('.card')?.id.slice(5) || t?.closest?.('[data-node]')?.dataset.node || 'pointer';
/** Follows a point, at most once a frame, and lets go of it when nothing new comes. */
function follow(target, x, y, rest = REST) {
  if (Date.now() < busyUntil) return;
  cancelAnimationFrame(drawing);
  drawing = requestAnimationFrame(() => { following = true; tell({ type: 'look', node: nodeUnder(target), why: 'pointer', ...from(x, y) }); });
  clearTimeout(resting); resting = setTimeout(letGo, rest);
}
function letGo() {
  cancelAnimationFrame(drawing); clearTimeout(resting);
  if (following) { following = false; tell({ type: 'look', node: null }); }
}

export function startCharacter() {
  site = practice ? location.origin : framed ? parentSite() : null;
  if (!site) return;
  // The website's page has the frame in its HTML, so that the character loads before the scripts do.
  const early = document.querySelector('iframe.character');
  frame = early || document.createElement('iframe');
  if (!early) {
    Object.assign(frame, { title: '', className: 'character', tabIndex: -1 });
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    frame.src = site + PATH;
  }
  const hear = (e) => {
    if (e.source !== frame.contentWindow || e.origin !== site || e.data?.from !== 'agenticademy' || e.data.type !== 'ready' || ready) return;
    ready = true;
    frame.classList.add('shown');
    tell({ type: 'mood', mood: now });
  };
  window.addEventListener('message', hear);
  globalThis.earlyMessages?.forEach(hear); // see practice/early.js
  if (!early) middle.after(frame);
  document.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch' && (e.movementX || e.movementY)) follow(e.target, e.clientX, e.clientY); });
  // A finger points only where it taps, and then it is gone.
  document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') follow(e.target, e.clientX, e.clientY, TAP); });
  document.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) follow(e.target, ...centerOf(e.target)); });
  document.documentElement.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') letGo(); });
}
