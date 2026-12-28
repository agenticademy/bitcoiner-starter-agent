// Which node card is open. Only one at a time, on the whole page: the node the agent works on, or the one
// the person pressed. Every other card is one line, so all the nodes fit in one window.
import { look } from './character.js';

const LINGER = 2500; // a step can take less than a blink, so the light stays on a little longer
let open = null, at = null, timer = null;

const cardOf = (id) => document.getElementById(`card-${id}`);
/** Puts the classes a card needs now on it. A card that was just drawn needs them too. */
export function dress(card) {
  const id = card.id.slice(5), more = card.querySelector('.more');
  card.classList.toggle('open', id === open);
  card.classList.toggle('lit', id === at);
  card.querySelector('.head').setAttribute('aria-expanded', String(id === open));
  more.inert = id !== open; // what is folded away cannot be reached with Tab either
}
const dressAll = () => { document.querySelectorAll('.card').forEach(dress); document.querySelectorAll('#ring [data-node]').forEach((p) => p.classList.toggle('lit', p.dataset.node === at)); };

/** The person presses a card, or its arc of the ring. */
export function press(id, keep = false) {
  open = open === id && !keep ? null : id;
  dressAll();
  if (open && keep) cardOf(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** The agent started on this node: open it, light it up and look at it. Whatever was open closes. */
export function workOn(id) {
  if (!cardOf(id)) return;
  clearTimeout(timer);
  if (at !== id) { at = open = id; dressAll(); setTimeout(() => { if (at === id) look(id, 'agent'); }, 300); } // once the cards have settled
  look(id, 'agent');
}
/** The agent is done. The light goes out, and the card stays open to read until something else opens. */
export function rest(after = LINGER) {
  clearTimeout(timer);
  timer = setTimeout(() => { at = null; dressAll(); }, after);
}
