// On agenticademy.org the site may put its own character in place of the robot: a page of the site,
// in a frame where the robot is. It gets moods and directions to animate from, and no node data.
// The one message this page listens to is that character saying it is ready to be seen.
// Where a character is expected, the ring stays empty until then. The robot comes only if none does.
import { framed, parentSite, practice } from './site.js';

const PATH = '/embed/bitcoiner-agent';
const robot = document.querySelector('#robot');
let frame = null, site = null, ready = false, now = 'idle', looking = null;

const tell = (message) => { if (ready) frame.contentWindow.postMessage({ from: 'bitcoiner-starter-agent', v: 1, ...message }, site); };

let explaining = false;
/** While the character takes someone through the installation, its resting mood is 'guiding'. */
export function guiding(on) { explaining = on; if (['idle', 'guiding'].includes(now)) mood('idle'); }
/** idle, asleep, thinking, working, asking, guiding */
export function mood(name) { if (name === 'idle' && explaining) name = 'guiding'; if (now !== name) { now = name; tell({ type: 'mood', mood: name }); } }
/** Something that just happened, for a short reaction: done, error, no */
export const react = (name) => tell({ type: 'react', name });

/** Where a node is, seen from the middle of the character, in CSS pixels. x grows to the right and y down. */
export function look(node, why) {
  const card = node && document.getElementById(`card-${node}`);
  if (looking === (card ? node : null) && why !== 'agent') return;
  looking = card ? node : null;
  if (!card) return tell({ type: 'look', node: null });
  tell({ type: 'look', node, why, ...toward(card) });
}
function toward(to) {
  const a = robot.getBoundingClientRect(), b = to.getBoundingClientRect();
  return { x: Math.round(b.x + b.width / 2 - a.x - a.width / 2), y: Math.round(b.y + b.height / 2 - a.y - a.height / 2) };
}
/** Looks at the step it is explaining, for a moment. */
export const lookAtStep = (box) => { looking = null; tell({ type: 'look', node: 'step', why: 'agent', ...toward(box) }); };

const nodeUnder = (t) => t?.closest?.('.card')?.id.slice(5) || t?.closest?.('[data-node]')?.dataset.node || null;

const showRobot = () => { if (!ready) robot.classList.add('here'); };
if (!practice && !framed) showRobot();

export function startCharacter() {
  site = practice ? location.origin : framed ? parentSite() : null;
  if (!site) return showRobot();
  // The practice page has the frame in its HTML, so that the character loads before the scripts do.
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
    robot.classList.remove('here'); frame.classList.add('shown');
    tell({ type: 'mood', mood: now });
  };
  window.addEventListener('message', hear);
  globalThis.earlyMessages?.forEach(hear); // see practice/early.js
  // A page that loaded and says nothing has no character. A slow connection gets more time.
  frame.addEventListener('load', () => setTimeout(showRobot, 3000));
  setTimeout(showRobot, early ? 6000 : 10000);
  if (!early) robot.after(frame);
  for (const type of ['pointerover', 'focusin']) document.addEventListener(type, (e) => look(nodeUnder(e.target), 'pointer'));
  document.addEventListener('pointerleave', () => look(null));
}
