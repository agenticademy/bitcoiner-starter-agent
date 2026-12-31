// What the user has to say yes to. Two callers wait here: the dashboard's own agent (through a
// LangGraph interrupt) and a connected coding tool (its call blocks until the user answers).
import { randomUUID } from 'node:crypto';

const waiting = new Map(); // id → { id, title, detail, danger, risks, ownTab, from, resolve }
const listeners = new Set();
export const onApprovals = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => { for (const fn of listeners) fn(); };

export const pendingApprovals = () => [...waiting.values()].map(({ resolve, ...a }) => a);

/** Asks the user on the page. Resolves 'yes', 'no', or 'timeout' when nobody answers in time. */
export function askUser({ title, detail, danger = false, risks = null, ownTab = false, from }, ms = 50000) {
  const id = randomUUID();
  return new Promise((resolve) => {
    const end = (answer) => { clearTimeout(timer); if (waiting.delete(id)) { changed(); resolve(answer); } };
    const timer = setTimeout(() => end('timeout'), ms);
    waiting.set(id, { id, title, detail, danger, risks, ownTab, from, resolve: end });
    changed();
  });
}
/** True when this one may not be approved inside a website. */
export const needsOwnTab = (id) => !!waiting.get(id)?.ownTab;
/** accepted: the person ticked that they accept the risks, which a yes about real money needs. */
export function answer(id, yes, accepted = false) {
  const a = waiting.get(id);
  if (!a || (yes && a.risks && accepted !== true)) return false;
  a.resolve(yes ? 'yes' : 'no');
  return true;
}
