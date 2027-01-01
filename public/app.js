// The page: node cards around the agent, refreshed every few seconds.
import { $, ago, alertBox, api, busy, bytes, closeDialog, command, copyButton, el, gb, lasts, num, openDialog, ownTabLink, riskBox, sats, setDialog, stepper } from './ui.js';
import { initAgent, setAgentStatus, showApprovals, showDraft, showExternal, talkingAbout } from './agent.js';
import { openModel, updateModel } from './model.js';
import { walletButtons } from './wallet.js';
import { initMemory } from './memory.js';
import { onionDialog } from './onion.js';
import { drawScore, newAchievement } from './score.js';
import { startCharacter } from './character.js';
import { refreshTools } from './tools.js';
import { offerTools } from './webmcp.js';
import { dress, press } from './focus.js';
import { framed, practice, server, setSites, started, tellReady } from './site.js';

export let status = null;
export let catalog = null;
const STATE = { ok: 'Synced', syncing: 'Syncing', starting: 'Starting', stopping: 'Stopping', attention: 'Needs a look', error: 'Problem', wallet: 'Needs you', off: 'Off' };
const FINE = { tor: 'Connected', nostr: 'Online', federation: 'Running', gateway: 'Running', cashu: 'Running', ark: 'Running' };
const stateText = (n) => (n.state !== 'ok' ? STATE[n.state] : FINE[n.kind] || (n.network === 'regtest' ? 'Running' : STATE.ok));
const canOwn = (n) => catalog.kinds[n.kind].own;
const SIDES = { left: ['bitcoin', 'nostr', 'tor', 'federation', 'gateway'], right: ['lightning', 'ord', 'cashu', 'ark'] };
const INFO = { bitcoin: 'Bitcoin', lightning: 'Lightning', ord: 'ord', nostr: 'Nostr', tor: 'Tor', federation: 'Fedimint community', gateway: 'Fedimint gateway', cashu: 'Cashu', ark: 'Ark' };
const about = (href, name) => el('a', { href, target: '_blank', rel: 'noopener' }, name);
const theirs = (...rest) => el('p.muted.small', ...rest, ' Independent software: its makers do not run or endorse this dashboard.');
const lower = (t) => t[0].toLowerCase() + t.slice(1); // keeps names like Bitcoin as they are

// ---------------------------------------------------------------- cards

const fact = (name, value) => el('div', el('dt', name), el('dd', { title: String(value) }, value));
function progress(n, left, right) {
  const p = Math.min(Math.max((n.progress ?? 0) * 100, n.state === 'syncing' ? 0.6 : 0), 100);
  return el('div', el('div.bar', el('i', { style: `width:${p}%` })), el('div.row', { style: 'margin-top:5px' }, el('span', left), el('span', right)));
}

const BODY = {
  bitcoin: (n) => n.blocks !== undefined && [
    el('p.height', num(n.blocks), el('small', n.behind > 0 ? `of ${num(n.headers)} blocks` : n.network === 'regtest' ? 'blocks, mined by you' : 'blocks')),
    n.network !== 'regtest' && progress(n, `${(n.progress * 100).toFixed(n.progress > 0.9999 ? 0 : 2)}% checked`, n.etaSeconds ? `about ${lasts(n.etaSeconds)} left` : n.behind ? `${num(n.behind)} to go` : 'up to date'),
    el('dl.facts', fact('Newest block', ago(n.tipAge)), n.network !== 'regtest' && fact('Peers', `${n.peers} (${n.peersIn} in, ${n.peersOut} out)`), fact('Waiting transactions', num(n.mempoolTx)), fact('On disk', `${bytes(n.diskBytes)}${n.pruned ? ', pruned' : ''}`), fact('Software', n.version)),
  ],
  lightning: (n) => n.height !== undefined && [
    el('p.height', num(n.localSat + n.onchainSat), el('small', `sats${n.network === 'mainnet' ? '' : ' of play money'}`)),
    el('dl.facts', fact('In channels', sats(n.localSat)), fact('On-chain', `${sats(n.onchainSat)}${n.onchainPendingSat ? ` (+${num(n.onchainPendingSat)} waiting)` : ''}`), fact('Can receive', sats(n.remoteSat)), fact('Channels', `${n.channels} open${n.channelsPending ? `, ${n.channelsPending} opening` : ''}`), fact('Block', `${num(n.height)}${n.nodeHeight ? ` of ${num(n.nodeHeight)}` : ''}`), fact('Peers', n.peers), fact('Software', n.version)),
    !n.connected && !n.channels && !n.channelsPending && el('p.note', 'No channels yet. Add coins with Receive, then open a channel.'),
    n.connected && el('p.note', 'You connected this node, so I only look at it. Pay from its own wallet.'),
  ],
  ord: (n) => n.height !== undefined && [
    el('p.height', num(n.height), el('small', n.nodeHeight ? `of ${num(n.nodeHeight)} blocks indexed` : 'blocks indexed')),
    n.behind > 2 && progress(n, `${((n.progress || 0) * 100).toFixed(1)}% indexed`, n.etaSeconds ? `about ${lasts(n.etaSeconds)} left` : `${num(n.behind)} to go`),
    el('dl.facts', fact('Inscriptions', num(n.inscriptions)), fact('Runes', num(n.runes)), fact('Indexes', Object.entries(n.indexes).filter(([, on]) => on).map(([k]) => k).join(', ')), fact('Software', n.version)),
  ],
  nostr: (n) => n.name && [el('dl.facts', fact('Name', n.name), !n.connected && fact('Address', `ws://localhost:${n.port}`), fact('Supports NIPs', n.nips?.join(', ')), fact('Software', n.version))],
  tor: (n) => n.connectedTor && [
    el('dl.facts', fact('Received', bytes(n.readBytes)), fact('Sent', bytes(n.writtenBytes)), fact('Address', `socks5://localhost:${n.port}`), fact('Software', n.version)),
    el('p.note', 'The leaderboard and the look for new versions go through it. Your other nodes and your browser do not.'),
    n.far ? el('p.note', 'You are here through its private address.') : el('div.actions', el('button', { onclick: onionDialog }, n.onion ? 'Its address for Tor Browser' : 'Open it in Tor Browser')),
  ],
  federation: (n) => n.name && [
    el('dl.facts', fact('Name', n.name), fact('Guardians', `${n.guardians}, on this computer`)),
    el('p.note', 'Only for practice: one guardian holds all its test coins, and nobody outside this computer can join.'), theirs(about('https://fedimint.org', 'About Fedimint'), '.'),
  ],
  gateway: (n) => n.communities && [
    el('p.height', num(n.channelSat + n.ecashSat), el('small', `sats it can reach${n.network === 'mainnet' ? '' : ', play money'}`)),
    el('dl.facts', fact('In channels', sats(n.channelSat)), fact('In ecash', sats(n.ecashSat)), n.settings?.cap_sat && fact('Stops above', sats(n.settings.cap_sat)), fact('Serves', n.communities.join(', ') || 'nobody yet')),
    theirs(about('https://fedimint.org', 'About Fedimint'), '.'),
  ],
  cashu: (n) => n.name && [
    el('dl.facts', fact('Name', n.name), fact('Address', `http://localhost:${n.port}`), fact('Software', n.version)),
    el('p.note', `Add that address as a mint in a Cashu wallet on this computer. It gives out ecash for test coins once ${catalog.nodes.find((x) => x.id === n.id).needs} has a channel that can receive.`), theirs(about('https://cashu.space', 'About Cashu'), '.'),
  ],
  ark: (n) => n.name && [
    el('p.height', num(n.balanceSat), el('small', 'sats of play money')),
    el('dl.facts', fact('Address', `http://localhost:${n.port}`)),
    el('p.note', 'For Ark wallets made by Second, on this computer.'), theirs(about('https://second.tech', 'About Second and Ark'), '.'),
  ],
};

/** The one number that says how a node is doing, for a closed card. */
const FIGURE = {
  bitcoin: (n) => n.blocks !== undefined && num(n.blocks),
  lightning: (n) => n.height !== undefined && [num(n.localSat + n.onchainSat), el('small', ' sats')],
  ord: (n) => n.height !== undefined && num(n.height),
  nostr: () => false,
  tor: () => false,
  federation: () => false,
  gateway: (n) => n.communities && [num(n.channelSat + n.ecashSat), el('small', ' sats')],
  cashu: () => false,
  ark: (n) => n.balanceSat !== undefined && [num(n.balanceSat), el('small', ' sats')],
};
const URGENT = ['attention', 'error', 'wallet'];
/** The line that always shows: name, and either its number or, when it is not fine, what is up with it. */
function head(n, badge) {
  const m = n.state === 'off' && catalog.nodes.find((x) => x.id === n.id).modes[n.mode];
  const cut = n.label.lastIndexOf(' ') + 1, part = n.state === 'syncing' && n.progress ? ` ${Math.floor(n.progress * 100)}%` : '';
  const figure = m ? (n.hasData ? 'data kept' : `${m.estimate ? 'about ' : ''}${gb(n.sizeGB)}`) : n.state === 'ok' && FIGURE[n.kind](n);
  return el('button.head', { type: 'button', 'aria-controls': `more-${n.id}`, onclick: () => press(n.id) },
    el('span.name', el('span.kind', n.label.slice(0, cut)), n.label.slice(cut)), badge,
    figure && el('span.figure', figure),
    el(`span.state${URGENT.includes(n.state) ? '.urgent' : n.state === 'ok' && figure ? '.fine' : ''}`, el('span', stateText(n) + part)));
}

function card(n) {
  const act = (tool, label, cls = '') => el(`button${cls}`, { onclick: (e) => action(tool, { node: n.id }, e.currentTarget) }, label);
  const menu = () => el('button.quiet.menu', { 'aria-label': `More for ${n.label}`, onclick: () => options(n) }, '⋯');
  const make = (badge, beside, body, buttons) => el(`article.card.s-${n.state}`, { id: `card-${n.id}` },
    el('div.top', head(n, badge), beside),
    el('div.more', { id: `more-${n.id}` }, el('div.inside', el('div.body', body), el('div.actions', buttons))));

  if (n.state === 'off') {
    const m = catalog.nodes.find((x) => x.id === n.id).modes[n.mode];
    return make(null, el('button.small-start', { 'aria-label': `Start ${n.label}`, onclick: (e) => startFlow(n, e.currentTarget) }, 'Start'), el('p.note', n.hasData ? 'Stopped. Its data is kept.' : `Needs ${m.estimate ? 'about ' : ''}${gb(n.sizeGB)}, ${lower(n.modeLabel)}.`), [menu()]);
  }
  if (n.connected) {
    return make(el('span.yours', 'yours'), null, [BODY[n.kind](n), n.note && el('p.note', n.note), el('p.note', `Connected at ${n.connected}`)],
      [el('button', { onclick: () => methods(n) }, 'Methods'), el('button.quiet', { onclick: async () => { await api('/api/disconnect', { node: n.id }); refresh(); } }, 'Disconnect')]);
  }
  const run = n.container === 'running' || n.container === 'restarting';
  return make(n.network === 'mainnet' && ['lightning', 'gateway'].includes(n.kind) && el('span.real', 'real money'), null,
    [BODY[n.kind](n),
      n.note && el('p.note', n.note),
      n.state === 'wallet' && command(`docker exec -it bitcoiner-${n.id}-1 lncli --network=${n.network} ${n.wallet === 'LOCKED' ? 'unlock' : 'create'}`),
      n.job && !n.job.done && n.job.line && el('p.note.mono', n.job.line)],
    [n.kind === 'lightning' && n.height !== undefined && walletButtons(n),
      n.state === 'stopping' || (n.job && !n.job.done) ? null : run ? act('stop_node', 'Stop') : act('start_node', 'Start'),
      n.id === 'btc-regtest' && n.state === 'ok' && el('button', { onclick: (e) => action('mine_practice_blocks', { count: n.blocks < 101 ? 101 : 1 }, e.currentTarget) }, n.blocks < 101 ? 'Mine 101 blocks' : 'Mine a block'),
      n.kind === 'ord' && n.height !== undefined && el('a.button', { href: `http://localhost:${n.port}`, target: '_blank', rel: 'noopener' }, 'Open explorer'),
      n.kind === 'gateway' && n.state === 'ok' && el('button', { onclick: () => joinDialog(n) }, 'Join a community'),
      n.state === 'error' && el('button', { onclick: () => talkingAbout(`What is wrong with ${n.id}, and how do I fix it?`) }, 'Ask the agent'),
      menu()]);
}

// Cards are redrawn only when their data changed, so a click or a text selection survives a refresh.
const drawn = new Map();
/** The nodes of a kind as their cards stand: running ones first, in catalog order within each half. */
const listed = (kind) => status.nodes.filter((n) => n.kind === kind).sort((a, b) => (a.state === 'off') - (b.state === 'off'));
function drawSide(id) {
  const side = $(`#${id}`);
  for (const kind of SIDES[id]) {
    let group = $(`#group-${kind}`);
    if (group) for (const c of group.querySelectorAll('.card')) if (!status.nodes.some((n) => `card-${n.id}` === c.id)) { drawn.delete(c.id.slice(5)); c.remove(); } // hidden now
    if (!group) { group = el('div.group', { id: `group-${kind}` }, el('h2', INFO[kind], el('span', catalog.kinds[kind].about))); side.append(group); }
    group.hidden = !listed(kind).length;
    for (const [i, n] of listed(kind).entries()) {
      const key = JSON.stringify([n.state === 'off' ? { ...n, startedAt: 0 } : { ...n, uptime: 0, tipAge: Math.floor((n.tipAge || 0) / 60) }, i]);
      const old = $(`#card-${n.id}`), place = () => group.children[i + 1];
      if (drawn.get(n.id) === key && old) { if (place() !== old) group.insertBefore(old, place()); continue; }
      const fresh = card(n), held = old?.querySelector('.head') === document.activeElement, read = old?.querySelector('.body').scrollTop;
      dress(fresh);
      old?.remove();
      group.insertBefore(fresh, place() || null);
      if (held) fresh.querySelector('.head').focus({ preventScroll: true });
      if (read) fresh.querySelector('.body').scrollTop = read;
      drawn.set(n.id, key);
    }
  }
}

// ---------------------------------------------------------------- the ring: one arc per node, colored by its state

function drawRing() {
  const svg = $('#ring'), gap = 5, sides = ['left', 'right'].map((id) => SIDES[id].flatMap(listed)), list = sides.flat();
  const at = (deg, r = 112) => { const a = ((deg - 90) * Math.PI) / 180; return `${(120 + r * Math.cos(a)).toFixed(2)} ${(120 + r * Math.sin(a)).toFixed(2)}`; };
  const order = list.map((n) => n.id).join();
  if (svg.dataset.order !== order) {
    const held = document.activeElement?.parentNode === svg ? document.activeElement.dataset.node : null;
    svg.dataset.order = order;
    // Each half follows its column of cards: the first one at the top, the last one at the bottom.
    svg.replaceChildren(...sides.flatMap((side, right) => side.map((n, i) => {
      const step = 180 / side.length, from = right ? i * step : 360 - (i + 1) * step;
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', `M${at(from + gap / 2)}A112 112 0 0 1 ${at(from + step - gap / 2)}`);
      p.dataset.node = n.id; p.setAttribute('tabindex', '0'); p.setAttribute('role', 'button');
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title'); p.append(title);
      const go = () => press(n.id, true);
      p.addEventListener('click', go); p.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      return p;
    })));
    if (held) svg.querySelector(`[data-node="${held}"]`).focus({ preventScroll: true });
  }
  list.forEach((n, i) => { const p = svg.children[i], text = `${n.label}: ${stateText(n)}`; p.setAttribute('class', `s-${n.state}${p.classList.contains('lit') ? ' lit' : ''}`); p.setAttribute('aria-label', text); p.firstChild.textContent = text; });
}

// ---------------------------------------------------------------- top of the page

function drawTop() {
  const { system: s, docker: d, space } = status;
  if (practice) { $('#machine').textContent = 'Your nodes run on your own computer'; practice.guide.top($('#gauges')); return; }
  $('#machine').textContent = `${s.system}, ${s.chip}, ${Math.round(s.memBytes / 2 ** 30)} GB memory`;
  const gauge = (name, value, used, color) => el('div.gauge', { style: `--c:${color}` }, el('div', name, ' ', el('b', value)), el('div.bar', el('i', { style: `width:${Math.round(used * 100)}%` })));
  const total = space.dockerLimit && space.limitedBy === 'docker' ? space.dockerLimit : space.hostTotal;
  const dock = { running: ['running', 'var(--ok)', 1], stopped: ['not running', 'var(--busy)', 0.5], missing: ['not installed', 'var(--bad)', 0.04], denied: ['no permission', 'var(--bad)', 0.5] }[d.state];
  $('#gauges').replaceChildren(
    space.free !== null ? gauge('Storage', `${bytes(space.free)} free`, total ? 1 - space.free / total : 0, space.free < 20e9 ? 'var(--bad)' : 'var(--orange)') : '',
    gauge('Docker', dock[0], dock[2], dock[1]));
}

/** How far the setup is, until it is done. */
function tour() {
  const on = status.nodes.some((n) => ['ok', 'syncing'].includes(n.state)), m = status.model;
  const steps = [['Docker', status.docker.state === 'running' || status.nodes.some((n) => n.connected)], ['First node', on], ['Model', !!(m.active || m.harness.connected)]];
  return steps.every(([, done]) => done) ? null : stepper(steps);
}

/** Tor before anything else, for who wants it, and what it does not hide. */
const torFirst = (f) => el('div.first', el('p', f.text), el('div.actions', el('button', { onclick: (e) => action(f.do, f.args, e.currentTarget) }, f.label)),
  el('details', el('summary.muted', { style: 'cursor:pointer' }, 'Who still sees your internet address'), el('ul', f.still.map((s) => el('li', s)))));

function drawNext() {
  if (practice?.guide.draw($('#next'))) return;
  const n = status.next, box = $('#next'), key = JSON.stringify([n, tour()?.textContent]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.className = `next ${n.level}`;
  box.replaceChildren(...[
    tour(), el('h3', n.title), n.first && torFirst(n.first), n.text && el('p', n.text), n.steps && el('ol', n.steps.map((s) => el('li', s))), n.command && command(n.command),
    (n.button || n.action || n.ask || n.model || n.connect) && el('div.actions',
      n.button && el('a.button.primary', { href: n.button.url, target: '_blank', rel: 'noopener' }, n.button.label),
      n.docs && n.docs !== n.button?.url && el('a.button', { href: n.docs, target: '_blank', rel: 'noopener' }, n.docsLabel || 'Official guide'),
      n.action && el('button.primary', { onclick: (e) => action(n.action.do, n.action.args || {}, e.currentTarget) }, n.action.label),
      n.connect && el('button', { onclick: () => findDialog() }, 'I already run a node'),
      n.model && el('button.primary', { onclick: () => openModel() }, 'Add a model'),
      n.ask && el('button', { onclick: () => (/what (else )?can this computer run/i.test(n.ask) && !status.model.active ? planDialog() : talkingAbout(n.ask)) }, /run\?/.test(n.ask) ? 'See what fits' : 'Ask the agent')),
  ].filter(Boolean));
}

// ---------------------------------------------------------------- doing things

/** Runs one action, asking first when the server says it needs a yes. */
export async function action(tool, args, button) {
  try {
    if (button) button.disabled = true;
    let r = await api('/api/act', { tool, args });
    if (r.ask) { if (!(await confirm(r.ask))) return null; r = await api('/api/act', { tool, args, yes: true, accepted: !!r.ask.risks }); }
    refresh();
    return r.text;
  } catch (e) {
    if (e.install) { openDialog('On your own computer', [el('p', e.message), el('div.end', el('button', { onclick: closeDialog }, 'Not now'), el('button.primary', { onclick: () => { closeDialog(); practice.guide.start(); } }, 'Set it up on my computer'))]); return null; }
    openDialog(e.ownTab ? 'One more step' : 'That did not work', [alertBox(e), !e.ownTab && el('div.end', el('button', { onclick: () => { closeDialog(); talkingAbout(`I tried ${tool.replace(/_/g, ' ')}${args.node ? ` on ${args.node}` : ''} and got: ${e.message}`); } }, 'Ask the agent'))]);
    return null;
  }
  finally { if (button?.isConnected) button.disabled = false; }
}
function confirm(ask) {
  return new Promise((resolve) => {
    let said = false;
    const yes = el(ask.danger ? 'button.danger' : 'button.primary', { disabled: !!(ask.type || ask.risks), onclick: () => { said = true; closeDialog(); } }, ask.type ? 'Delete it' : ask.yes || 'Yes, do it');
    openDialog(ask.title, [ask.detail && el('p', ask.detail), ask.risks && riskBox(ask.risks, (on) => { yes.disabled = !on; }), ask.type && el('label.field', `Type ${ask.type} to confirm`, el('input', { type: 'text', autocomplete: 'off', oninput: (e) => { yes.disabled = e.target.value.trim() !== ask.type; } })),
      el('div.end', el('button', { onclick: closeDialog }, 'Cancel'), yes)], { closed: () => resolve(said) });
  });
}

/** The gateway starts to pay for a community, so a person pastes its invite code and, on mainnet, accepts the risks. */
function joinDialog(n) {
  const risks = catalog.nodes.find((x) => x.id === n.id).risks?.pay, spot = el('div'), invite = el('input', { type: 'text', spellcheck: false, autocomplete: 'off', placeholder: 'fed1...' });
  const go = el('button.primary', { disabled: !!risks, onclick: (e) => busy(e.currentTarget, 'Joining', async () => {
    const r = await api('/api/gateway/join', { node: n.id, invite: invite.value, accepted: !!risks });
    refresh();
    openDialog(`It joined ${r.name}`, [el('p', 'Its members can now receive over Lightning once the gateway has ecash there, and pay when the gateway has sats in its channels.'), el('p.muted', 'To give it ecash: ⋯, Methods, "ecash pegin".'), el('div.end', el('button.primary', { onclick: closeDialog }, 'Done'))]);
  }, spot) }, 'Join');
  openDialog('Join a community', [
    el('p', 'Paste the invite code of a Fedimint community. Your gateway then moves payments between its members and the Lightning network, and keeps the fees.'),
    el('label.field', 'Invite code', invite), risks && riskBox(risks, (on) => { go.disabled = !on; }), spot, el('div.end', el('button', { onclick: closeDialog }, 'Cancel'), go)]);
}

async function startFlow(n, button) {
  if (practice) {
    const risks = catalog.nodes.find((x) => x.id === n.id).risks?.start;
    if (!risks || await confirm({ title: `Before you set up ${n.label}`, risks, yes: 'Go on' })) practice.guide.start(n.label);
    return;
  }
  if (status.docker.state !== 'running') { openDialog('Docker comes first', [el('p', status.next.text || 'Every node runs in Docker, and Docker is not running yet.'), el('p.muted', `Follow the step "${status.next.title}" in the center of the page.`)]); return; }
  const def = catalog.nodes.find((x) => x.id === n.id), modes = Object.entries(def.modes);
  if (n.hasData || (modes.length === 1 && !def.needs)) { action('start_node', { node: n.id }, button); return; }
  let mode = n.mode;
  const spot = el('div');
  const go = el('button.primary', { onclick: async () => { closeDialog(); await action('start_node', { node: n.id, mode }); } }, 'Start');
  openDialog(`Start ${n.label}`, [
    el('p.muted', `${catalog.networks[n.network]?.label || 'This'} is ${catalog.networks[n.network]?.about || (n.kind === 'tor' ? 'a door to the Tor network for this computer' : 'a relay for this computer')}.`),
    ...modes.map(([id, m]) => el('label.check', modes.length > 1 && el('input', { type: 'radio', name: 'mode', checked: id === mode, onchange: () => { mode = id; } }), el('span', el('b', m.label), ` ${m.estimate ? 'about ' : ''}${gb(m.sizeGB)}`, el('br'), el('span.muted', `${m.about[0].toUpperCase()}${m.about.slice(1)}.${m.needsNode && def.needs ? alsoStarts(n, def) : ''}`)))),
    spot, el('div.end', el('button', { onclick: closeDialog }, 'Cancel'), go)]);
}

/** What else a start brings: the nodes it needs that are off, and the chain when that is big. */
function alsoStarts(n, def) {
  if (n.kind === 'gateway' && n.network === 'mainnet') return ` ${def.needs} has to run already, with its wallet open.`;
  const off = [def.needs, ...(def.with || [])].map((id) => status.nodes.find((x) => x.id === id)).filter((x) => x?.state === 'off'), chain = off.find((x) => x.kind === 'bitcoin' && !x.hasData);
  return off.length ? ` Starts ${off.map((x) => x.id).join(' and ')} too${chain && n.network !== 'regtest' ? `, whose blocks take about ${gb(catalog.nodes.find((x) => x.id === chain.id).modes.full.sizeGB)}` : ''}.` : '';
}

function options(n) {
  if (practice) { methods(n); return; } // its log and its settings are in their own dashboard
  const def = catalog.nodes.find((x) => x.id === n.id), spot = el('div'), rows = [];
  const change = (setting, value, b) => busy(b, 'Saving', async () => { closeDialog(); await action('change_node', { node: n.id, setting, value }); }, spot);
  const field = (name, input, setting) => el('div.end', { style: 'justify-content:stretch;align-items:end;flex-wrap:nowrap' }, el('label.field', { style: 'flex:1' }, name, input), el('button', { onclick: (e) => change(setting, input.value, e.currentTarget) }, 'Save'));
  if (Object.keys(def.modes).length > 1) rows.push(field('Mode', el('select', Object.entries(def.modes).map(([id, m]) => el('option', { value: id, selected: id === n.mode }, `${m.label}, ${m.estimate ? 'about ' : ''}${gb(m.sizeGB)}`))), 'mode'));
  rows.push(field(`Port on this computer (${n.portUse})`, el('input', { type: 'number', value: n.port, min: 1024, max: 65535 }), 'port'));
  for (const [k, t] of Object.entries(catalog.tuning)) if (k in (n.settings || {})) rows.push(field(`${{ dbcache: 'Cache', maxconnections: 'Most peers', prune_gb: 'Blocks to keep', cap_sat: 'Cap' }[k]}${t.unit ? `, in ${t.unit}` : ''}: ${t.about}`, el('input', { type: 'number', value: n.settings[k] ?? '', placeholder: 'automatic', min: t.min, max: t.max }), k));
  openDialog(n.label, [
    el('div.actions', el('button', { onclick: () => showLog(n) }, 'Read its log'), el('button', { onclick: () => methods(n) }, 'Methods'),
      n.container === 'running' && el('button', { onclick: () => { closeDialog(); action('restart_node', { node: n.id }); } }, 'Restart'),
      n.state === 'off' && canOwn(n) && el('button', { onclick: () => connectOwn(n) }, 'Connect one I already run'),
      n.hasData && el('button', { onclick: () => { closeDialog(); action('delete_node_data', { node: n.id }); } }, 'Delete its data')),
    ...rows, el('p.muted.small', `Service ${n.id} in docker/compose.yml. A running node restarts to use a new setting.`), spot]);
}

const LOOKS = 'I only look at them: I never start, stop, change or spend from them, and I never publish to a relay.';
const FOUND = { free: 'Ready to connect', connected: 'Already connected', other: 'Its card shows another connection now', busy: 'Left out: its card shows the one that runs in this dashboard', twice: 'Left out: a second one for the same card' };

/** One action for every node the user already runs, here or on one other computer. */
function findDialog() {
  const spot = el('div'), known = el('div'), host = el('input', { type: 'text', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', placeholder: 'you@mac-mini.local' });
  const look = (there) => (e) => busy(e.currentTarget, 'Looking', async () => {
    if (there && !host.value.trim()) throw new Error('Write the user name and the computer, as you do after ssh.');
    showFound(spot, await api('/api/find', { host: there ? host.value.trim() : '' }), there ? 'there' : 'on this computer');
  }, spot);
  const there = el('button', { onclick: look(true) }, 'Look there');
  host.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); there.click(); } });
  openDialog('Find my nodes', [
    el('p', `I look for Bitcoin Core, LND, ord and Nostr relays that already run, and connect them in one go. ${LOOKS}`),
    el('div.end', { style: 'justify-content:flex-start' }, el('button.primary', { onclick: look(false) }, 'Look on this computer')),
    el('div.row', el('label.field', 'On another computer that you reach with ssh', host), there),
    el('p.muted.small', 'I use the SSH key you already have, never a password, and I only read there: which nodes run, their settings, and the credentials made for reading. Keep that computer on, and its nodes stay on your cards, also after a restart.'), known,
    spot, el('div.end', el('button.quiet', { onclick: () => connectOwn() }, 'Fill one in by hand'))]);
  showComputers(host, known).catch(() => {});
}
/** The computers where it looks for new nodes by itself, and the way to stop that. */
async function showComputers(host, list) {
  const { computers } = await api('/api/computers'), on = Object.keys(computers).filter((h) => computers[h].look);
  if (!host.value && Object.keys(computers).length) host.value = Object.keys(computers).at(-1);
  list.replaceChildren(...on.map((h) => el('div.row', { style: 'align-items:center;justify-content:space-between' }, el('span.muted.small', `When a new node runs on ${h}, I connect it by myself.`),
    el('button.quiet', { onclick: (e) => busy(e.currentTarget, 'Stopping', async () => { await api('/api/find/again', { host: h, look: false }); await showComputers(host, list); }, list) }, 'Stop'))));
}
function showFound(spot, r, where) {
  const count = (state) => r.nodes.filter((n) => n.state === state).length, others = count('other'), look = el('input', { type: 'checkbox', checked: true }), swap = el('input', { type: 'checkbox', onchange: () => draw() });
  const go = el('button.primary', { onclick: (e) => busy(e.currentTarget, 'Connecting', async () => { await api('/api/find/connect', { id: r.id, replace: swap.checked, ...(r.host ? { host: r.host, look: look.checked } : {}) }); closeDialog(); refresh(); }, error) }), error = el('div');
  const draw = () => { const n = count('free') + (swap.checked ? others : 0); go.textContent = n === 1 ? 'Connect it' : `Connect all ${n}`; go.hidden = !n; };
  draw();
  spot.replaceChildren(el('div', { style: 'display:grid;gap:12px', role: 'status' },
    el('div.row', { style: 'justify-content:space-between;align-items:center' }, el('b', r.nodes.length ? `I found ${r.nodes.length === 1 ? 'one' : r.nodes.length} ${where}` : `I found no running node ${where}`), go), error,
    r.nodes.length ? el('ul.found', r.nodes.map((n) => el('li', el('span', el('b', n.label), el('span.muted', ` ${n.place}`)), el(`span.${n.state === 'free' ? 'ready' : 'off'}`, FOUND[n.state])))) : '',
    r.missed.length ? el('div', el('p.muted.small', 'I also saw these, but could not use them:'), el('ul.small', r.missed.map((m) => el('li', `${m.what}: ${m.why}`)))) : '',
    r.host && !go.hidden ? el('label.check', look, el('span', 'Connect new nodes there automatically next time')) : '',
    r.hidden ? el('p.muted.small', `${r.hidden === 1 ? 'One mainnet node is' : `${r.hidden} mainnet nodes are`} left out, because No real money mode is on.`) : '',
    others ? el('label.check', swap, el('span', others === 1 ? 'Use this one on that card instead' : `Use these on those ${others} cards instead`)) : ''));
}

/** Connects one node by its address, on this computer or their home network. */
function connectOwn(n = status.nodes.find((x) => x.kind === 'bitcoin' && x.state === 'off') || status.nodes.find(canOwn)) {
  const spot = el('div'), { kind } = n, free = status.nodes.filter((x) => x.state === 'off' && canOwn(x));
  const url = el('input', { type: 'text', spellcheck: false, value: `127.0.0.1:${kind === 'lightning' ? 8080 : catalog.nodes.find((x) => x.id === n.id).port}` });
  const user = el('input', { type: 'text', autocomplete: 'off', spellcheck: false }), password = el('input', { type: 'password', autocomplete: 'off' }), macaroon = el('input', { type: 'password', autocomplete: 'off', placeholder: '0201036c6e64...' });
  const go = (found) => (e) => busy(e.currentTarget, 'Trying it', async () => { await api('/api/connect', { node: n.id, url: url.value.trim(), found, user: user.value, password: password.value, macaroon: macaroon.value }); closeDialog(); refresh(); }, spot);
  const way = {
    bitcoin: ['Address of its RPC', 'I read its .cookie file.', () => [el('label.field', 'RPC user name', user), el('label.field', 'RPC password', password)]],
    lightning: ['Address of its REST port', 'I read its readonly.macaroon.', () => [el('label.field', 'readonly.macaroon, as hex', macaroon), command('od -An -tx1 -v readonly.macaroon | tr -d " \\n"'), el('p.muted.small', 'Run that on its computer, in the folder of readonly.macaroon. Not the admin one: I refuse any macaroon that can spend.')]],
    ord: ['Address of its web page'], nostr: ['Address of the relay'],
  }[kind];
  openDialog('Connect a node you already run', [
    el('p', LOOKS), el('div.end', { style: 'justify-content:flex-start' }, el('button', { onclick: findDialog }, 'Find them all for me')),
    el('label.field', 'Which one', el('select', { onchange: (e) => connectOwn(status.nodes.find((x) => x.id === e.target.value)) }, free.map((x) => el('option', { value: x.id, selected: x.id === n.id }, x.label)))),
    el('label.field', way[0], url),
    ...(way[1] ? [
      el('div.end', { style: 'justify-content:flex-start' }, el('button.primary', { onclick: go(true) }, 'It runs on this computer'), el('span.muted.small', way[1])),
      el('details', el('summary.muted', { style: 'cursor:pointer' }, 'It runs on another computer, or in Umbrel or Start9'), el('div', { style: 'display:grid;gap:10px;margin-top:10px' },
        way[2](), el('p.muted.small', `It is saved in ${started.folder}/secrets.json, which only your user can read, and it is never shown to a model.`),
        el('div.end', el('button.primary', { onclick: go(false) }, 'Connect'))))] : [el('div.end', el('button.primary', { onclick: go(false) }, 'Connect'))]),
    spot]);
}

async function showLog(n) {
  openDialog(`Log of ${n.label}`, el('p.muted', 'Reading'), { wide: true });
  try { const out = el('pre.out', (await api(`/api/logs?node=${n.id}`)).text || 'Nothing yet.'); setDialog(out, el('div.end', el('button', { onclick: () => { closeDialog(); talkingAbout(`Read the log of ${n.id} and tell me if anything is wrong.`); } }, 'Ask the agent about it'))); out.scrollTop = out.scrollHeight; }
  catch (e) { setDialog(alertBox(e)); }
}

/** Every method of a node: search it, run the ones that only read, copy the rest for a terminal. */
async function methods(n) {
  openDialog(`Methods of ${n.label}`, el('p.muted', 'Loading'), { wide: true });
  const { methods: all, version } = await api(`/api/methods?kind=${n.kind}`);
  const list = el('div.methods'), out = el('div'), search = el('input', { type: 'search', placeholder: `Search ${all.length} methods`, oninput: () => fill() });
  const params = el('input', { type: 'text', placeholder: 'Parameters, separated by spaces' });
  let chosen = null;
  const call = async (yes, accepted) => {
    const words = (params.value.match(/'[^']*'|"[^"]*"|\{.*\}|\[.*\]|\S+/g) || []).map((w) => w.replace(/^(['"])(.*)\1$/, '$2'));
    try {
      const r = await api('/api/call', { node: n.id, method: chosen.name, params: words, yes, accepted });
      if (r.risks) { const show = el('button.primary', { disabled: true, onclick: () => call(false, true) }, 'Show command'); out.replaceChildren(riskBox(r.risks, (on) => { show.disabled = !on; }), el('div.end', show)); return; }
      if (r.terminal) out.replaceChildren(el('p.warn', 'This one can touch keys, coins or files, so run it yourself in a terminal:'), command(r.terminal));
      else if (r.ask) out.replaceChildren(el('div.warn', r.ask.detail), el('div.end', el('button.primary', { onclick: () => call(true) }, r.ask.title.replace('?', ''))));
      else { const text = typeof r.result === 'string' ? r.result : JSON.stringify(r.result, null, 2); out.replaceChildren(el('pre.out', text), el('div.end', copyButton(text))); }
    } catch (e) { out.replaceChildren(alertBox(e)); }
  };
  const pick = (m) => { chosen = m; list.hidden = true; search.value = ''; detail.replaceChildren(el('div', el('code', m.usage), el('p.muted', m.about)), el('div.end', { style: 'flex-wrap:nowrap' }, params, el('button', { onclick: () => { detail.replaceChildren(); out.replaceChildren(); list.hidden = false; } }, 'Back'), el('button.primary', { onclick: () => call() }, m.risk === 'user' ? 'Show command' : 'Run'))); out.replaceChildren(); params.value = ''; params.focus(); };
  const detail = el('div', { style: 'display:grid;gap:10px' });
  const fill = () => { const w = search.value.toLowerCase(); list.hidden = false; detail.replaceChildren(); out.replaceChildren(); list.replaceChildren(...all.filter((m) => `${m.name} ${m.group} ${m.about}`.toLowerCase().includes(w)).map((m) => el('button', { onclick: () => pick(m) }, el('code', m.name, m.risk === 'user' && el('span.lock', '  in your terminal')), el('span', m.about)))); };
  setDialog(el('p.muted.small', `${version}. The agent can call the ones that only read. The ones marked "in your terminal" can touch keys or coins, so only you run them.`), search, list, detail, out);
  fill();
}

async function planDialog() {
  const chosen = new Set(); let extra = 0;
  const out = el('div', { style: 'display:grid;gap:12px' });
  const draw = async () => {
    const p = await api(`/api/plan?goals=${[...chosen].join(',')}&extra=${extra}`).catch((e) => { out.replaceChildren(alertBox(e)); });
    if (!p) return;
    out.replaceChildren(...[
      el('p.muted', `${gb(p.freeGB ?? 0)} free. About ${p.keepFreeGB} GB of it stays free for your computer.`),
      p.run.length ? el('div.list', p.run.map((r) => el('div', el('span', `${r.label}, ${lower(r.modeLabel)}`), el('span', r.already ? 'already here' : `${r.estimate ? 'about ' : ''}${gb(r.sizeGB)}`)))) : el('p', 'None of that fits right now.'),
      ...p.skip.map((s) => el('p.warn', `${s.label} ${s.because === 'mode' ? `needs ${s.needs} in full mode, and it has pruned data. Delete that data to download it again in full mode.` : s.because === 'memory' ? 'needs more memory than Docker has left.' : `does not fit: it takes at least ${gb(s.needGB)}${s.fullGB > s.needGB ? `, or ${gb(s.fullGB)} in full mode` : ''}.`}`)),
      ...(p.storage ? p.storage.advice.map((a) => el('p.muted.small', a)) : []),
      p.run.some((r) => !r.already) && el('p.muted.small', 'Start them from top to bottom with the Start button on each card.'),
    ].filter(Boolean));
  };
  openDialog('What this computer can run', [
    el('p', 'What do you want to do? Pick any, most important first.'),
    el('div.pills', Object.entries(catalog.goals).filter(([, g]) => g.nodes.every(([id]) => status.nodes.some((n) => n.id === id))).map(([id, g]) => el('button', { 'aria-pressed': 'false', title: g.why, onclick: (e) => { const on = !chosen.has(id); on ? chosen.add(id) : chosen.delete(id); e.currentTarget.setAttribute('aria-pressed', String(on)); draw(); } }, g.label))),
    el('label.field', 'If I add a drive', el('select', { onchange: (e) => { extra = Number(e.target.value); draw(); } }, [[0, 'Nothing extra'], [500, '500 GB'], [1000, '1 TB'], [2000, '2 TB'], [4000, '4 TB']].map(([v, t]) => el('option', { value: v }, t)))),
    out]);
  draw();
}

// ---------------------------------------------------------------- refresh

/** The lines at the bottom: a new version of the npm package, and that a site shows this page, with how to stop it. */
let allowed = false, foot = '';
function showFoot() {
  if (practice) return;
  const name = new URL(site.sites[0]).host, { newer } = status || {}, now = `${allowed} ${newer?.version}`;
  if (now === foot) return; // or a click on Copy could miss it
  foot = now;
  $('#foot').hidden = !allowed && !framed && !newer;
  $('#foot').replaceChildren(...[
    newer && el('span', `Version ${newer.version} is out. To get it, run`), newer && command(newer.command),
    (allowed || framed) && el('span', framed ? `This runs on your computer. ${name} cannot read it.` : `${name} can show this dashboard.`),
    framed ? ownTabLink() : allowed && el('button.quiet', { onclick: () => api('/api/site', { allow: false }) }, 'Stop')].filter(Boolean));
}

/** The switch at the top: whether mainnet nodes show at all. */
function drawReal() {
  const b = $('#real-button'), on = status.noRealMoney;
  b.setAttribute('aria-checked', String(on));
  $('#real-label').textContent = !on ? 'Off: mainnet shows' : status.hiddenRunning ? `On: ${status.hiddenRunning} hidden, still running` : 'On: mainnet hidden';
}
async function hideReal(hide) {
  try { await api('/api/real-money', { hide }); await refresh(); } catch (e) { openDialog('That did not work', alertBox(e)); return; }
  const n = hide && status.hiddenRunning;
  if (n) openDialog('No real money mode is on', [el('p', `${n === 1 ? 'One mainnet node keeps' : `${n} mainnet nodes keep`} running, out of sight. This mode hides ${n === 1 ? 'it' : 'them'} and keeps this page and the agent away from ${n === 1 ? 'it' : 'them'}. It does not stop ${n === 1 ? 'it' : 'them'} or move any money.`),
    el('div.end', el('button', { onclick: () => { closeDialog(); hideReal(false); } }, 'Show mainnet again'), el('button.primary', { onclick: closeDialog }, 'Got it'))]);
}
$('#real-button').addEventListener('click', () => hideReal(!status.noRealMoney));

let timer = null;
export async function refresh() {
  clearTimeout(timer);
  if (practice?.guide.over()) return; // their own dashboard is showing
  try {
    status = await api('/api/status');
    $('#offline').hidden = true;
    drawReal(); drawTop(); drawRing(); drawNext(); drawSide('left'); drawSide('right');
    updateModel(status.model); setAgentStatus(status); showApprovals(status.approvals); tellReady(status); drawScore(); showFoot();
  } catch (e) { console.error(e); $('#offline').hidden = !/not answering/.test(e.message); }
  const moving = status?.nodes.some((n) => ['starting', 'stopping'].includes(n.state)) || status?.docker.state !== 'running';
  if (!document.hidden) timer = setTimeout(refresh, moving ? 3000 : 8000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

$('#find-button').hidden = !!practice;
$('#find-button').addEventListener('click', findDialog);
$('#model-button').addEventListener('click', () => openModel());
catalog = await api('/api/catalog');
const site = await api('/api/site');
setSites(site.sites, site);
if (started.restart) $('#offline').replaceChildren('The dashboard stopped. To start it again, run this in a terminal: ', el('code', started.restart));
startCharacter();
allowed = site.allowed;
initAgent({ action, planDialog, openModel });
await initMemory();
await refresh();
refreshTools();
offerTools();
if (!practice) for (const d of (await api('/api/drafts')).drafts) if (Date.now() - d.at < 3600_000) showDraft(d); // after a reload

const events = server.events();
events.onmessage = (m) => {
  const e = JSON.parse(m.data);
  if (e.type === 'approvals') showApprovals(e.list);
  else if (e.type === 'local') updateModel({ local: e.state });
  else if (e.type === 'model' || e.type === 'real-money') refresh();
  else if (e.type === 'achievement') newAchievement(e);
  else if (e.type === 'draft') showDraft(e.draft);
  else if (e.type === 'site') { if (framed) location.reload(); allowed = e.allowed; showFoot(); }
  else if (e.type === 'tool' || e.type === 'connected') { showExternal(e); if (e.status !== 'running') refresh(); }
};
