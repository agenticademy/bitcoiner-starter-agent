// "Add a model": a free model on this computer, the user's own coding tool, or their own API key.
import { $, alertBox, api, busy, bytes, closeDialog, command, copyButton, el, openDialog, setDialog } from './ui.js';
import { refresh } from './app.js';
import { practice, started } from './site.js';

let info = { active: null, local: { phase: 'idle' }, harness: {} }, tab = null, data = null, redrawLocal = null;
const working = () => ['downloading', 'checking', 'loading'].includes(info.local.phase);

export function updateModel(m) {
  const was = working();
  info = { ...info, ...m };
  const b = $('#model-button'), l = info.local, pct = l.total ? ` ${Math.floor((l.done / l.total) * 100)}%` : '';
  b.className = `model-button${info.active || info.harness.connected ? ' on' : ''}${working() ? ' busy' : ''}`;
  $('#model-label').textContent = working() ? { downloading: `Downloading${pct}`, checking: 'Checking the file', loading: 'Starting the model' }[l.phase]
    : info.active ? info.active.model : info.harness.connected ? `${info.harness.name} connected` : 'Add a model';
  redrawLocal?.();
  // A download that ended changes what each model's button offers.
  if (redrawLocal && was && !working()) api('/api/models').then((d) => { data = d; redrawLocal?.(true); }, () => {});
}

const TABS = {
  free: ['A free model', `${practice ? 'Downloads from Hugging Face and runs in this browser' : 'Downloads once from Hugging Face and runs on this computer'}. What you write stays here.`, 'Most private'],
  tool: ['Your coding tool', 'Claude Code, Cursor, Codex, OpenCode. It counts against the plan you already have.'],
  key: ['Your API key', `Anthropic, OpenAI, OpenRouter${practice ? ' or Gemini' : ', Gemini, or any compatible server'}. You pay your provider.`],
};
export async function openModel(which) {
  openDialog('Add a model', el('p.muted', 'Loading'), { wide: true, closed: () => { redrawLocal = null; } });
  try { data = await api('/api/models'); } catch (e) { setDialog(alertBox(e)); return; }
  updateModel(data);
  tab = which || tab || (working() || info.active?.source === 'local' ? 'free' : info.active ? 'key' : data.offers.supported ? 'free' : practice ? 'key' : 'tool');
  draw();
}
function draw() {
  redrawLocal = null;
  const pane = el('div', { style: 'display:grid;gap:14px', role: 'tabpanel' });
  setDialog(
    info.active && el('div.good', { style: 'display:flex;justify-content:space-between;align-items:center;gap:12px' }, el('span', `The agent uses ${info.active.model} (${info.active.label}${info.active.keyEnd ? `, key ending in ${info.active.keyEnd}` : ''}).`), el('button', { onclick: async () => { await api('/api/model/disconnect', { forgetKey: true }); info.active = null; await refresh(); openModel(tab); } }, 'Disconnect')),
    el('div.tabs', { role: 'tablist' }, Object.entries(TABS).map(([id, [t, d, best]]) => el(best ? 'button.private' : 'button', { role: 'tab', 'aria-selected': String(id === tab), onclick: () => { tab = id; draw(); } }, el('b', t, best && el('em', best)), el('span', d)))),
    pane);
  ({ tool: toolPane, key: keyPane, free: freePane })[tab](pane);
}

// ---------------------------------------------------------------- a coding tool, over MCP

let harness = 'claude-code';
function toolPane(pane) {
  if (practice) { // a tool on the visitor's computer cannot reach a web page
    pane.replaceChildren(el('p', 'Claude Code, Cursor, Codex and OpenCode connect to the dashboard on your computer. It gives you the command or link to paste. You talk to your tool in its own window, it runs your nodes, and the dashboard asks for your yes on risky steps.'),
      el('p.muted', 'Your tool connects to your own dashboard, not to this web page. To talk to the agent here, use an API key or a free model.'),
      el('div.end', el('button.primary', { onclick: () => { closeDialog(); practice.guide.start(); } }, 'Set it up on my computer')));
    return;
  }
  const h = data.harnesses.find((x) => x.id === harness);
  pane.replaceChildren(...[
    info.harness.connected && el('div.good', `${info.harness.name} is connected.`),
    el('p', 'Connect the tool you already use. It gets the same actions as the agent here, you talk to it in its own window, and this page shows what it does and asks for your yes on risky steps.'),
    el('div.warn', 'What your tool does here counts against your plan. It can use up your allowance or add extra charges, so check your plan and its limits first.'),
    el('div.pills', data.harnesses.map((x) => el('button', { 'aria-pressed': String(x.id === harness), onclick: () => { harness = x.id; toolPane(pane); } }, x.label))),
    h.link && el('div', el('a.button.primary', { href: h.link }, h.linkLabel)),
    h.command && [el('p.muted', h.link ? 'Or paste this in a terminal:' : 'Paste this in a terminal:'), command(h.command)],
    h.config && el('details', el('summary.muted', { style: 'cursor:pointer' }, h.file ? `Or add it to ${h.file} yourself` : 'Its address, for any other tool'), el('pre.out', { style: 'margin-top:8px' }, h.config), el('div.end', { style: 'margin-top:8px' }, copyButton(h.config))),
    el('p', h.then),
    el('p.muted.small', h.docs && el('a', { href: h.docs, target: '_blank', rel: 'noopener' }, `${h.label} guide`), h.remove && [' To remove it later: ', el('code', h.remove)]),
  ].flat().filter(Boolean));
}

// ---------------------------------------------------------------- an API key

let provider = 'anthropic';
function keyPane(pane) {
  const p = data.providers.find((x) => x.id === provider), spot = el('div'), listId = 'model-ids', who = p.custom ? 'your provider' : p.label;
  const key = el('input', { type: 'password', autocomplete: 'off', spellcheck: false, placeholder: p.saved ? 'Saved. Leave empty to use it again' : p.custom ? 'Only if the server asks for one' : 'Paste your key' });
  const base = el('input', { type: 'text', spellcheck: false, placeholder: 'http://127.0.0.1:11434/v1' });
  const model = el('input', { type: 'text', spellcheck: false, placeholder: 'Leave empty and I pick a good one' }); model.setAttribute('list', listId);
  const ids = el('datalist', { id: listId }), remember = el('input', { type: 'checkbox', checked: true }), agree = el('input', { type: 'checkbox' });
  pane.replaceChildren(...[
    el('div.pills', data.providers.map((x) => el('button', { 'aria-pressed': String(x.id === provider), onclick: () => { provider = x.id; keyPane(pane); } }, x.label))),
    p.note && el('p.muted', `${p.note}.`),
    p.custom && el('label.field', 'Address of the server', base),
    el('label.field', 'API key', key),
    p.keyUrl && el('p.small', el('a', { href: p.keyUrl, target: '_blank', rel: 'noopener' }, `Get a key from ${p.label}`)),
    el('div', { style: 'display:grid;grid-template-columns:1fr auto;gap:8px;align-items:end' }, el('label.field', 'Model', model, ids),
      el('button', { onclick: (e) => busy(e.currentTarget, 'Asking', async () => { const r = await api('/api/model/list', { provider, apiKey: key.value, baseURL: base.value.trim() }); ids.replaceChildren(...r.models.map((m) => el('option', { value: m }))); if (!model.value) model.value = r.best || ''; spot.replaceChildren(el('p.muted.small', `${r.models.length} models. Click the box to choose.`)); }, spot) }, 'Show models')),
    practice ? el('p.muted.small', 'Your key goes from this browser straight to the provider, and to nobody else. It is kept for this tab only: close the tab and it is gone.') : el('label.check', remember, el('span', 'Remember it on this computer', el('br'), el('span.muted.small', `It is saved in ${started.folder}/secrets.json, which only your user can read, and is sent only to the provider.`))),
    spot,
    el('div.warn', `Using this key can use up your allowance with ${who} or add charges to your bill there. An agent makes many calls for one request. Set a spending limit in your account first, and check its minimum age: some providers are for adults only.`),
    el('label.check', agree, el('span', `I know that ${who} may charge me`)),
    el('div.end', el('button.primary', { onclick: (e) => busy(e.currentTarget, 'Testing it', async () => { if (!agree.checked && (key.value || !p.custom)) throw new Error('Tick the box about charges to go on.'); await api('/api/model/key', { provider, apiKey: key.value, model: model.value.trim(), baseURL: base.value.trim(), remember: remember.checked }); await refresh(); closeDialog(); }, spot) }, 'Connect')),
    el('p.muted.small', 'I test that the model can use tools before I accept it. That test already uses a little of your allowance.'),
  ].filter(Boolean));
}

// ---------------------------------------------------------------- a free model from Hugging Face

/** A model file that is already on this computer, from another browser. */
function pick(m) {
  const input = el('input', { type: 'file', accept: '.gguf', onchange: () => { if (input.files[0]) practice.modelFile(m.id, input.files[0]); } });
  input.click();
}
function freePane(pane) {
  let shown = '';
  redrawLocal = (again) => {
    const o = data.offers, l = info.local, pct = l.total ? (l.done / l.total) * 100 : 0, key = JSON.stringify([l, info.active?.id]);
    if (key === shown && !again) return;
    shown = key;
    const button = (m) => {
      if (l.id === m.id && working()) return [el('button', { onclick: () => api('/api/model/stop', {}) }, l.phase === 'downloading' ? 'Pause' : 'Stop')];
      if (info.active?.id === m.id) return [el('span.muted.small', 'In use')];
      const use = async (e) => { e.currentTarget.disabled = true; await api('/api/model/local', { id: m.id }); };
      return [!m.short && el(m.recommended ? 'button.primary' : 'button', { disabled: working() || !o.supported, onclick: use }, m.ready ? 'Use it' : 'Download'),
        practice && !m.ready && el(m.short ? 'button.primary' : 'button.quiet', { disabled: working() || !o.supported, onclick: () => pick(m) }, 'Use a file I have'),
        m.ready && el('button.quiet', { onclick: async () => { await api('/api/model/delete', { id: m.id }); openModel('free'); } }, 'Delete file')];
    };
    pane.replaceChildren(...[
      el('div.warn', 'A small free model can be wrong, make things up or misread what you ask. Check what it says before you act on it, above all with real coins. It is not financial advice.'),
      ...(practice ? [el('p', 'Without a model I understand a few set requests. With one, you can talk to me freely. It runs inside this browser, on your graphics card: it is free, needs no key, and what you write stays here.'), !o.supported && el('div.warn', o.why)] : [el('p', `Free, and tested by us at running this dashboard. This computer has ${o.memoryGB} GB of memory, shared with your nodes.`)]),
      !practice && !o.supported && el('div.warn', 'There is no ready-made model runner for this computer. Run a model with Ollama or LM Studio instead, and connect it under "Your API key", Other.'),
      l.phase === 'error' && el('div.alert', l.error),
      ...o.models.map((m) => el(`article.model${m.recommended ? '.best' : ''}${m.fits || m.tight ? '' : '.no'}`,
        el('h3', m.label, m.recommended && el('span.best-tag', 'Best for this computer')),
        el('p', `${m.about} By ${m.maker}. Passed ${m.score} of ${m.of} tests.`),
        el('p', `${bytes(m.bytes)} download, needs about ${m.ramGB} GB of ${practice ? 'graphics ' : ''}memory${m.fits ? '' : m.tight ? ', which is tight here' : ', more than this computer can spare'}. `, el('a', { href: m.licenseUrl, target: '_blank', rel: 'noopener' }, m.license), ', ', el('a', { href: m.page, target: '_blank', rel: 'noopener' }, 'model page'), m.notice && `. ${m.notice}`),
        m.short && o.supported && el('p.short', `This window has room for ${bytes(m.short.free)}, less than the model. Private and Tor windows give little, and so does a full disk. Download the model with another browser, using this link, and then press "Use a file I have" here.`),
        m.short && o.supported && el('div.link', command(m.url)),
        el('div.do', button(m)),
        l.id === m.id && working() && el('div', { style: 'grid-column:1/-1;margin-top:6px' }, el('div.bar', el('i', { style: `width:${l.phase === 'downloading' ? pct : 100}%` })), el('p', { style: 'margin-top:5px' }, l.phase === 'downloading' ? `Downloading ${l.what}: ${bytes(l.done)} of ${bytes(l.total)}. You can close this window.` : l.phase === 'checking' ? 'Checking the file against its known fingerprint.' : 'Starting it and testing that it can use tools. The first time can take a minute or two.')))),
      el('p.muted.small', practice ? `The file comes from Hugging Face${o.models.some((m) => m.short) ? '' : ' and is kept by this browser'}.` : `The model runs with llama.cpp and never leaves this computer. Files are kept in ${started.folder}/models.`),
    ].filter(Boolean));
  };
  redrawLocal();
}
