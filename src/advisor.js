// The advice that must be right every time is computed here, not guessed by a model: which nodes
// fit this computer, what to run first, how much storage to add, and what the next step is.
import { NODES, NETWORKS, modeSizeGB, nodeById } from './catalog.js';
import { getNode } from './config.js';
import { hidden } from './realmoney.js';
import { gb } from './system.js';

// What a person may want, as the nodes that give it, best mode first. A later mode is the smaller
// way to get most of the same thing.
export const GOALS = {
  practice: { label: 'Practice safely', why: 'a private network with play money, ready in seconds', nodes: [['btc-regtest', 'full'], ['lnd-regtest', 'own-node']] },
  nostr: { label: 'Run a Nostr relay', why: 'your own copy of your notes', nodes: [['nostr-relay', 'local']] },
  build: { label: 'Build and test apps', why: 'a public test network with free coins', nodes: [['btc-signet', 'full', 'pruned'], ['lnd-signet', 'own-node', 'light']] },
  lightning: { label: 'Pay with Lightning', why: 'a real Lightning wallet of your own', nodes: [['lnd-mainnet', 'light']] },
  sovereign: { label: 'Verify Bitcoin yourself', why: 'your own node checks every rule, so you trust nobody', nodes: [['btc-mainnet', 'full', 'pruned']] },
  ordinals: { label: 'Explore inscriptions and runes', why: 'your own ord explorer on a test network', nodes: [['btc-testnet4', 'full'], ['ord-testnet4', 'runes']] },
  ecash: { label: 'Try ecash', why: 'a Cashu mint of your own, with test coins', nodes: [['lnd-signet', 'light', 'own-node'], ['cashu-signet', 'mint']] },
  privacy: { label: 'Use the leaderboard privately', why: 'the leaderboard and the look for new versions go through Tor', nodes: [['tor', 'private']] },
};
const DRIVES_GB = [500, 1000, 2000, 4000, 8000];
const round = (n) => (n < 10 ? Math.round(n * 10) / 10 : Math.round(n));

const onlyReal = (goal) => GOALS[goal].nodes.some(([id]) => hidden(id)); // out of sight in "No real money mode"
/** Which nodes to run on this computer for these goals, in order, within its space and memory. */
export function plan(snap, { goals = [], extraGB = 0 } = {}) {
  const picked = goals.filter((g) => GOALS[g]);
  const order = (picked.length ? picked : ['practice', 'nostr', 'build', 'sovereign', 'ordinals', 'lightning', 'privacy']).filter((g) => !onlyReal(g));
  const free = snap.space.free === null ? null : gb(snap.space.free) + extraGB;
  const total = snap.space.hostTotal ? gb(snap.space.hostTotal) + extraGB : free;
  const reserve = free === null ? 0 : Math.min(Math.max(15, total * 0.08), 100);
  const memGB = gb(snap.docker.memBytes || snap.system.memBytes / 2);
  let left = free === null ? Infinity : free - reserve, mem = memGB * 0.9;
  const run = [], skip = [], have = new Map();
  const live = (id) => { const n = snap.nodes.find((x) => x.id === id); return n.hasData || n.connected ? n : null; };

  // Nodes already here keep their place: their data is on disk, and what is still to download is not free.
  for (const n of snap.nodes) {
    if (['off', 'error'].includes(n.state)) continue;
    left -= Math.max(n.sizeGB - (n.diskBytes || 0) / 1e9, 0);
    if (!n.connected) mem -= nodeById(n.id).ramGB;
  }
  for (const goal of order) {
    const want = [], blocked = [];
    let l = left, m = mem;
    for (const [id, ...modes] of GOALS[goal].nodes) {
      if (have.has(id)) { want.push(have.get(id)); continue; }
      const node = nodeById(id), here = live(id);
      if (here) { want.push({ id, label: node.label, mode: here.mode, modeLabel: here.modeLabel, sizeGB: here.sizeGB, already: true }); continue; }
      const mode = modes.find((x) => modeSizeGB(node, x, getNode(id)) <= l
        && (!node.modes[x].needsNode || [...want, ...have.values()].some((w) => w.id === node.needs && (!node.needsMode || w.mode === node.needsMode))));
      if (mode && node.ramGB <= m) {
        const sizeGB = modeSizeGB(node, mode, getNode(id));
        l -= sizeGB; m -= node.ramGB;
        want.push({ id, label: node.label, mode, modeLabel: node.modes[mode].label, sizeGB, estimate: !!node.modes[mode].estimate, smaller: mode !== modes[0] });
      } else blocked.push({ id, sizeGB: modeSizeGB(node, modes.at(-1), getNode(id)), fullGB: modeSizeGB(node, modes[0], getNode(id)), because: mode ? 'memory' : node.needsMode && live(node.needs) && live(node.needs).mode !== node.needsMode ? 'mode' : 'space', needs: node.needs });
    }
    if (blocked.length) { skip.push({ goal, ids: blocked.map((b) => b.id), label: GOALS[goal].label, needGB: round(blocked.reduce((s, b) => s + b.sizeGB, 0)), fullGB: round(blocked.reduce((s, b) => s + b.fullGB, 0)), because: blocked[0].because, needs: blocked[0].needs }); continue; }
    left = l; mem = m;
    for (const w of want) if (!have.has(w.id)) { have.set(w.id, w); run.push({ ...w, goal }); }
  }

  // What everything they asked for would take in its best mode, to size a drive.
  const idealIds = new Map(order.flatMap((g) => GOALS[g].nodes.map(([id, best]) => [id, best])));
  const idealGB = [...idealIds].reduce((s, [id, best]) => s + modeSizeGB(nodeById(id), best), 0);
  const missing = skip.some((s) => s.because === 'space') || run.some((r) => r.smaller);
  const drive = missing ? DRIVES_GB.find((d) => d * 0.88 >= idealGB) : null;
  return {
    goals: order, hidden: picked.filter(onlyReal).map((g) => GOALS[g].label), freeGB: free === null ? null : round(free), keepFreeGB: Math.round(reserve), memoryGB: memGB, run, skip,
    totalGB: round(run.filter((r) => !r.already).reduce((s, r) => s + r.sizeGB, 0)),
    storage: missing ? { idealGB: Math.round(idealGB), driveGB: drive, advice: driveAdvice(snap, drive, idealGB) } : null,
  };
}

function driveAdvice(snap, driveGB, idealGB) {
  const out = [`Everything you asked for, in its fullest mode, takes about ${Math.round(idealGB)} GB. An SSD of ${driveGB >= 1000 ? `${driveGB / 1000} TB` : `${driveGB} GB`} fits it with room to grow${hidden('btc-mainnet') ? '' : ' (Bitcoin mainnet adds about 7 GB a month)'}. Avoid spinning disks: the first sync would take weeks.`];
  const other = snap.system.drives.filter((d) => d.external && d.free / 1e9 > idealGB * 1.1).sort((a, b) => b.free - a.free)[0];
  if (other) out.push(`The drive ${other.mount} already has ${Math.round(other.free / 1e9)} GB free.${/exfat|ntfs or exfat|msdos|vfat/.test(other.fs) ? ` It is formatted as ${other.fs}, which is not safe for node databases. Reformat it first (that erases it).` : ''}`);
  if (snap.space.desktop) {
    out.push('To use another drive, move Docker\'s disk there: Docker Desktop > Settings > VM resources (called Resources in older versions) > Disk image location. Never move the file by hand.');
    if (snap.space.dockerLimit && snap.space.dockerLimit / 1e9 < idealGB) out.push(`Docker's own disk may grow to ${Math.round(snap.space.dockerLimit / 1e9)} GB at most. Raise "Disk usage limit" in the same place. Never lower it: on a Mac that deletes every container and all their data.`);
  } else out.push('To use another drive on Linux, set "data-root" in /etc/docker/daemon.json to a folder on it (ext4 or xfs), then restart Docker.');
  return out;
}

// ---------------------------------------------------------------- installing Docker

export function dockerGuide(sys) {
  const terms = 'Docker Desktop asks you to accept its terms. It is free for personal use, education and small companies.';
  if (sys.platform === 'darwin') {
    const url = `https://desktop.docker.com/mac/main/${sys.appleSilicon ? 'arm64' : 'amd64'}/Docker.dmg`;
    return {
      title: 'Install Docker Desktop', button: { label: `Download for ${sys.appleSilicon ? 'Apple silicon' : 'Intel Mac'}`, url },
      steps: ['Download Docker Desktop with the button.', 'Open the file Docker.dmg and drag Docker to Applications.', 'Open Docker from Applications.', terms, 'Come back here. This page notices when Docker is ready.'],
      docs: 'https://docs.docker.com/desktop/setup/install/mac-install/',
    };
  }
  if (sys.platform === 'win32') {
    return {
      title: 'Install Docker Desktop', button: { label: 'Download for Windows', url: `https://desktop.docker.com/win/main/${sys.arch === 'arm64' ? 'arm64' : 'amd64'}/Docker%20Desktop%20Installer.exe` },
      steps: ['Download the installer with the button and open it.', 'Keep the option that uses WSL 2. If Windows asks to install WSL, accept and restart.', 'Open Docker Desktop from the Start menu.', terms, 'Come back here. This page notices when Docker is ready.'],
      docs: 'https://docs.docker.com/desktop/setup/install/windows-install/',
    };
  }
  return {
    title: 'Install Docker Engine', button: { label: 'Open the guide for your Linux', url: 'https://docs.docker.com/engine/install/' },
    steps: ['Open the guide and pick your distribution.', 'Follow "Install using the repository". Include the compose plugin.', 'Let your user run Docker: sudo usermod -aG docker $USER, then log out and in again.', 'Come back here. This page notices when Docker is ready.'],
    docs: 'https://docs.docker.com/engine/install/',
  };
}

// ---------------------------------------------------------------- the next step

function dockerStep(docker, system) {
  if (docker.state === 'missing') return { id: 'install-docker', level: 'todo', connect: true, ...dockerGuide(system), text: 'Your nodes run inside Docker, a free program that keeps them apart from the rest of your computer.' };
  if (docker.state === 'denied') return { id: 'docker-denied', level: 'todo', title: 'Let your user run Docker', text: 'Docker is running, but your user may not use it. In a terminal, run: sudo usermod -aG docker $USER. Then log out, log in and start this again.' };
  return docker.desktop
    ? { id: 'open-docker', level: 'todo', title: 'Open Docker Desktop', text: 'Docker is installed but not running. The first time, it asks you to accept its terms.', action: { label: 'Open Docker', do: 'open_docker' } }
    : { id: 'open-docker', level: 'todo', title: 'Start Docker', text: 'Docker is installed but not running. In a terminal, run: sudo systemctl start docker' };
}

/** On arrival, before anything else runs. It says what Tor does not hide, so nobody trusts it with more. */
const TOR_FIRST = {
  text: 'For more privacy, start Tor first. The leaderboard and the daily look for new versions then go only through it.', label: 'Start Tor first', do: 'start_node', args: { node: 'tor' },
  still: ['agenticademy.org and any page you open. Tor Browser hides it there.', 'Docker Hub, when Docker downloads a program, Tor included.', 'Other nodes that your Bitcoin and Lightning nodes connect to.', 'The company of your model, if you use an API key.'],
};
/** The one thing to do now: { id, title, text, action?, steps?, button?, model?, level }. needsModel: nothing can talk yet. */
export function nextStep(snap, { needsModel = false } = {}) {
  const { docker, nodes, system } = snap;
  // Someone who only connects nodes of their own does not need Docker.
  const first = docker.state !== 'running' && !nodes.some((n) => n.connected) ? dockerStep(docker, system) : null;
  if (first) return first;
  const broken = nodes.find((n) => n.state === 'error');
  if (broken) return { id: `fix-${broken.id}`, level: 'problem', title: `${broken.label} has a problem`, text: broken.note, ask: `What is wrong with ${broken.id}, and how do I fix it?` };
  const wallet = nodes.find((n) => n.state === 'wallet');
  if (wallet) {
    return {
      id: `wallet-${wallet.id}`, level: 'todo', title: wallet.wallet === 'LOCKED' ? `Unlock ${wallet.label}` : `Create the wallet of ${wallet.label}`, text: wallet.note,
      command: `docker exec -it bitcoiner-${wallet.id}-1 lncli --network=${wallet.network} ${wallet.wallet === 'LOCKED' ? 'unlock' : 'create'}`,
    };
  }
  const on = nodes.filter((n) => n.state !== 'off');
  const tor = nodes.find((n) => n.id === 'tor');
  if (!on.some((n) => n.kind !== 'tor')) return { id: 'first-node', level: 'todo', title: 'Start your first node', ...(tor.state === 'off' ? { first: TOR_FIRST } : {}), text: `${{ ok: 'Tor is connected. ', starting: 'Tor is connecting. ' }[tor.state] || ''}Docker is ready. The practice network starts in seconds and downloads no blockchain, so it is a good first node.`, action: { label: 'Start the practice network', do: 'start_node', args: { node: 'lnd-regtest' } }, ask: 'What can this computer run?', connect: true };
  const practice = nodes.find((n) => n.id === 'btc-regtest');
  if (practice.state === 'ok' && practice.blocks === 0) return { id: 'mine', level: 'todo', title: 'Mine your first blocks', text: 'Your practice network is empty. On it, you make the blocks.', action: { label: 'Mine 101 blocks', do: 'mine_practice_blocks', args: { count: 101 } } };
  const starting = on.filter((n) => n.state === 'starting' || n.state === 'stopping'), syncing = on.filter((n) => n.state === 'syncing');
  if (starting.length) return { id: 'wait', level: 'busy', title: `${starting[0].label} is ${starting[0].state === 'stopping' ? 'stopping' : 'starting'}`, text: starting[0].note };
  if (needsModel) return { id: 'add-model', level: 'todo', title: 'Now give me a model, and we can talk', text: 'Use a free model that runs on this computer, the most private choice, the coding tool you already have, or an API key.', model: true };
  const update = snap.updates?.find((u) => nodes.some((n) => n.kind === u.kind && (n.hasData || n.state !== 'off')));
  if (update) return { id: `update-${update.kind}-${update.to}`, level: 'todo', title: `${update.software} ${update.to} is out`, text: `You run ${update.from}. New releases often fix security problems, so update soon.`, action: { label: `Update ${update.software}`, do: 'update_software', args: { kind: update.kind } }, docs: update.notes, docsLabel: 'What is new' };
  if (syncing.length) {
    const s = syncing.sort((a, b) => (b.sizeGB || 0) - (a.sizeGB || 0))[0];
    return { id: 'syncing', level: 'busy', title: `${s.label} is syncing`, text: `${s.progress !== null ? `${(s.progress * 100).toFixed(1)}% done` : 'Following the chain'}${s.etaSeconds ? `, about ${duration(s.etaSeconds)} left at this speed` : ''}. You can keep using your computer, but keep it awake.` };
  }
  const odd = on.find((n) => n.state === 'attention');
  if (odd) return { id: `look-${odd.id}`, level: 'busy', title: `${odd.label} needs a look`, text: odd.note, ask: `Is something wrong with ${odd.id}?` };
  return { id: 'all-good', level: 'ok', title: 'Everything is running', text: `${on.length} ${on.length === 1 ? 'node is' : 'nodes are'} up.`, ask: 'What else can this computer run?' };
}

export function duration(s) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : m ? `${m} min` : `${Math.round(s)} s`;
}

// ---------------------------------------------------------------- the same facts, in words, for a model

const nodeLine = (n) => {
  const facts = [];
  if (n.state === 'off') return `${n.id}: off${n.hasData ? ' (its data is kept)' : ''}`;
  if (n.blocks !== undefined) facts.push(`block ${n.blocks}${n.behind > 0 ? ` of ${n.headers}` : ''}`);
  if (n.height !== undefined && n.kind !== 'bitcoin') facts.push(`block ${n.height}${n.nodeHeight ? ` of ${n.nodeHeight}` : ''}`);
  if (n.state === 'syncing' && n.progress !== null) facts.push(`${(n.progress * 100).toFixed(2)}% synced${n.etaSeconds ? `, about ${duration(n.etaSeconds)} left` : ''}`);
  if (n.peers !== undefined) facts.push(`${n.peers} peers`);
  // Without this, a model asked about the balance has answered 0.
  if (n.channels !== undefined) facts.push(`${n.channels} channels`, 'balance not listed here: read it with walletbalance and channelbalance');
  if (n.communities) facts.push(n.communities.length ? `serves ${n.communities.join(', ')}` : 'serves no community yet', `${n.channelSat} sats in channels, ${n.ecashSat} in ecash`);
  if (n.balanceSat !== undefined) facts.push(`${n.balanceSat} test sats`);
  if (n.diskBytes) facts.push(`${round(n.diskBytes / 1e9)} GB on disk`);
  return `${n.id}: ${n.state}, ${n.connected ? 'a node the user runs elsewhere and connected here, so you can only read it' : `${n.mode} mode, port ${n.port}`}${facts.length ? `, ${facts.join(', ')}` : ''}${n.note ? `. ${n.note}` : ''}`;
};

export function brief(snap, { all = false } = {}) {
  const { system: s, docker: d, space, nodes } = snap;
  const on = nodes.filter((n) => all || n.state !== 'off' || n.hasData), off = nodes.filter((n) => !on.includes(n)).map((n) => n.id);
  return [
    `Computer: ${s.system}, ${s.chip}${s.appleSilicon ? ' (Apple silicon)' : ''}, ${Math.round(s.memBytes / 2 ** 30)} GB memory.`,
    `Docker: ${{ missing: 'NOT INSTALLED', stopped: 'installed but NOT RUNNING', denied: 'running, but this user may not use it', running: `running, version ${d.version}${d.desktop ? ' (Docker Desktop)' : ''}, ${gb(d.memBytes || 0)} GB of memory for nodes` }[d.state]}.`,
    space.free !== null ? `Storage for nodes: ${Math.round(space.free / 1e9)} GB free${space.limitedBy === 'docker' ? " (the limit is Docker's own disk, not the drive)" : ''}, on ${space.drive || space.folder}${space.fs ? ` (${space.fs})` : ''}.` : 'Storage for nodes: unknown.',
    ...s.drives.filter((v) => v.external).map((v) => `Other drive: ${v.mount}, ${Math.round(v.free / 1e9)} GB free of ${Math.round(v.total / 1e9)} GB, ${v.fs}.`),
    snap.noRealMoney ? 'No real money mode is ON: mainnet nodes are hidden and your tools refuse them. Do not offer them. Only the user turns it off, with the switch at the top of the page.' : '',
    'Nodes:', ...on.map((n) => `- ${nodeLine(n)}`),
    off.length ? `- never started: ${off.join(', ')}` : '',
    snap.updates?.length ? `New official releases: ${snap.updates.map((u) => `${u.software} ${u.to} (this computer runs ${u.from}; update_software kind ${u.kind})`).join('; ')}.` : '',
    `Next step the dashboard suggests: ${nextStep(snap).title}.`,
  ].filter(Boolean).join('\n');
}

export function planText(p) {
  const size = (g) => (g >= 1000 ? `${(g / 1000).toFixed(1)} TB` : `${g} GB`);
  const here = p.run.filter((r) => r.already), next = p.run.filter((r) => !r.already);
  return [
    `Free space: ${p.freeGB === null ? 'unknown' : size(p.freeGB)}. Keep about ${p.keepFreeGB} GB of it free for the computer.`,
    p.hidden?.length ? `Left out, because No real money mode is on and only the user can turn it off: ${p.hidden.join(', ')}.` : '',
    here.length ? `Already on this computer: ${here.map((r) => `${r.id} (${GOALS[r.goal].why})`).join(', ')}.` : '',
    next.length ? 'These fit now. Start them in this order:' : 'Nothing more of what they asked for fits now.',
    ...next.map((r, i) => `${i + 1}. ${r.id} in ${r.mode} mode (about ${size(r.sizeGB)}${r.estimate ? ', an estimate' : ''}${r.smaller ? ', the smaller mode, because the full one does not fit' : ''}): ${GOALS[r.goal].why}.`),
    ...p.skip.map((s) => (s.because === 'mode' ? `Not possible now: ${s.label}. It needs ${s.needs} in full mode, and that node has pruned data. Its data would have to be deleted and downloaded again in full mode.`
      : s.because === 'memory' ? `Does not fit now: ${s.label} (${s.ids.join(' and ')}). It needs more memory than Docker has left. Stop another node, or give Docker more memory.`
        : `Does not fit now: ${s.label} (${s.ids.join(' and ')}). It takes at least ${size(s.needGB)}${s.fullGB > s.needGB ? ` (${size(s.fullGB)} in full mode)` : ''}, more than is left.`)),
    ...(p.storage ? p.storage.advice : []),
  ].filter(Boolean).join('\n');
}
export { NODES, NETWORKS };
