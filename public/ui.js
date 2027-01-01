// Small helpers shared by every part of the page. Text always goes in as text, never as HTML.
import { MODE, framed, ownTab, server, started } from './site.js';

export const $ = (s, root = document) => root.querySelector(s);

/** el('button.primary', { onclick }, 'Save', child) */
export function el(spec, props, ...kids) {
  const [tag, ...classes] = spec.split('.');
  const node = document.createElement(tag || 'div');
  if (classes.length) node.className = classes.join(' ');
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'style' || k.includes('-') || k === 'for' || k === 'role') node.setAttribute(k, v);
    else node[k] = v;
  }
  node.append(...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false && x !== ''));
  return node;
}

export const num = (v) => (v === null || v === undefined ? 'unknown' : Number(v).toLocaleString('en-US'));
export const sats = (v) => `${num(v)} sats`;
export const gb = (g) => (g >= 1000 ? `${(g / 1000).toFixed(g % 1000 ? 1 : 0)} TB` : g >= 10 ? `${Math.round(g)} GB` : g >= 1 ? `${Math.round(g * 10) / 10} GB` : `${Math.round(g * 1000)} MB`);
export const bytes = (b) => (b > 0 && b < 1e6 ? 'under 1 MB' : gb((b || 0) / 1e9));
export function ago(s) {
  if (s === null || s === undefined) return 'unknown';
  if (s < 0) return 'just now';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return `${d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : m ? `${m} min` : `${Math.round(s)} s`} ago`;
}
export const lasts = (s) => ago(s).replace(' ago', '');

export async function api(path, body) {
  let r;
  try { r = await server.fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': MODE }, body: JSON.stringify(body) } : { cache: 'no-store' }); }
  catch { throw new Error(`The dashboard's server is not answering. ${started.restart ? `To start it again, run this in a terminal: ${started.restart}` : 'Is its terminal window still open?'}`); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `The server answered ${r.status}.`), { ownTab: j.ownTab, install: j.install, command: j.command });
  return j;
}

// ---------------------------------------------------------------- dialog

const dialog = $('#dialog'), body = $('#dialog-body');
let onClose = null;
export function openDialog(title, content, { wide = false, closed = null } = {}) {
  onClose?.(); onClose = closed;
  $('#dialog-title').textContent = title;
  body.replaceChildren(...[content].flat(2).filter(Boolean));
  dialog.classList.toggle('wide', wide);
  if (!dialog.open) dialog.showModal();
}
export const setDialog = (...content) => body.replaceChildren(...content.flat(3).filter(Boolean));
export const closeDialog = () => dialog.close();
dialog?.addEventListener('close', () => { const f = onClose; onClose = null; f?.(); });
$('#dialog-close')?.addEventListener('click', closeDialog);
dialog?.addEventListener('click', (e) => { if (e.target === dialog) closeDialog(); });

/** Real money: what can go wrong, and a tick that the person puts themselves. onTick(true or false). */
export function riskBox(risks, onTick) {
  return el('div.risks', { role: 'group', 'aria-label': 'Risks of real money' }, el('strong', 'Real money: read this first'), el('ul', risks.map((r) => el('li', r))),
    el('label.check', el('input', { type: 'checkbox', onchange: (e) => onTick(e.target.checked) }), el('span', 'I have read this and I accept the risks')));
}

export const ownTabLink = (cls = '') => el(`a.button${cls}`, { href: ownTab, target: '_blank' }, 'Open in its own tab');
export const alertBox = (e) => (e.ownTab && framed ? el('div.warn', { role: 'alert' }, el('p', e.message), el('div.end', ownTabLink('.primary'))) : el('div.alert', { role: 'alert' }, e.message || String(e), e.command && command(e.command)));

/** Runs an async action from a button: shows it is busy, and puts any error in a box. */
export async function busy(button, text, work, errorSpot) {
  const old = button.textContent;
  button.disabled = true; button.textContent = text; errorSpot?.replaceChildren();
  try { return await work(); }
  catch (e) { if (errorSpot) errorSpot.replaceChildren(alertBox(e)); else throw e; }
  finally { button.disabled = false; button.textContent = old; }
}

export function copyButton(text, label = 'Copy') {
  return el('button', { type: 'button', onclick: async (e) => {
    const b = e.currentTarget;
    try { await navigator.clipboard.writeText(text); } catch { const t = el('textarea', { value: text }); document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
    b.textContent = 'Copied'; setTimeout(() => { b.textContent = label; }, 1400);
  } }, label);
}
/** Small numbered steps: [['Docker', true], ['First node', false]], where true means done. */
export function stepper(steps) {
  const now = steps.findIndex(([, done]) => !done);
  return el('ol.stepper', steps.map(([name, done], i) => el(`li${done ? '.done' : i === now ? '.now' : ''}`, i === now ? { 'aria-current': 'step' } : null, name)));
}
export const command = (text) => el('div.command', el('code', text), copyButton(text));

// ---------------------------------------------------------------- the agent's answers: a small, safe part of Markdown

function inline(text) {
  const out = [];
  for (const part of text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https:\/\/[^\s)<>"]+)/g)) {
    const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
    if (link) out.push(el('a', { href: link[2], target: '_blank', rel: 'noopener noreferrer' }, link[1]));
    else if (/^https:\/\//.test(part)) { const url = part.replace(/[.,;:]+$/, ''); out.push(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url), part.slice(url.length)); }
    else if (/^`.+`$/.test(part)) out.push(el('code', part.slice(1, -1)));
    else if (/^\*\*.+\*\*$/.test(part)) out.push(el('strong', part.slice(2, -2)));
    else if (part) out.push(part);
  }
  return out;
}
export function markdown(text) {
  const out = [];
  let list = null;
  for (const block of text.split(/(```[\s\S]*?(?:```|$))/)) {
    if (block.startsWith('```')) { out.push(el('pre', el('code', block.replace(/^```\w*\n?/, '').replace(/```$/, '').trimEnd()))); list = null; continue; }
    for (const line of block.split('\n')) {
      const li = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)/.exec(line);
      if (li) {
        const kind = li[1] ? 'ul' : 'ol';
        if (list?.tagName !== kind.toUpperCase()) { list = el(kind, li[2] ? { start: Number(li[2]) } : null); out.push(list); }
        list.append(el('li', inline(li[3])));
      } else if (line.trim()) { list = null; out.push(el('p', inline(line.replace(/^#+\s*/, '')))); }
      // An empty line between numbered items keeps the same list going.
    }
  }
  return out;
}
