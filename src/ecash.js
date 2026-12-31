// The Cashu mint, the Fedimint gateway and its practice federation, and the Ark server.
//
// The mint and the gateway pay over Lightning by themselves, so each gets a credential of LND of its own. LND makes it
// with only the permissions in GRANTS, none of which spends on-chain coins, opens a channel or makes another
// credential. A container that lives for seconds puts it straight into the volume of the node: it never passes through
// this program, a log or a model. Every credential has its own number, so deleting the node takes it back.
import { compose, containerName, docker, exec, up, volumeName, web, why } from './docker.js';
import { nodeById } from './catalog.js';

export const GRANTS = {
  cashu: 'info:read invoices:read invoices:write offchain:read offchain:write',
  gateway: 'info:read invoices:read invoices:write offchain:read offchain:write onchain:read',
};
export const borrows = (node) => Object.hasOwn(GRANTS, node.kind);
const NETWORK = 'bitcoiner_default';

const LEND = `umask 077; mkdir -p /to/lnd; admin=/from/data/chain/bitcoin/$NET/admin.macaroon; echo 'LND did not open its wallet.' > /tmp/why
for i in $(seq 60); do
  rm -f /to/lnd/new
  if [ -s $admin ] && lncli --network=$NET --rpcserver=$LND:10009 --tlscertpath=/from/tls.cert --macaroonpath=$admin bakemacaroon --root_key_id $KEY --save_to /to/lnd/new "$@" >/dev/null 2>/tmp/why; then
    cp /from/tls.cert /to/lnd/tls.cert && mv /to/lnd/new /to/lnd/lnd.macaroon && exit 0
  fi
  sleep 3
done
cat /tmp/why >&2; exit 1`;

/** Gives a node its credential of LND. LND has to run, with its wallet open. */
async function lend(node, onLine) {
  onLine?.(`Asking ${node.needs} for a credential`);
  let r = await compose(['create', node.id], { timeout: 60 * 60_000, onLine }); // makes its volume, and downloads its software
  if (r.code !== 0) return { error: why(r) };
  const image = await docker(['inspect', '-f', '{{.Config.Image}}', containerName(node.needs)]);
  if (image.code !== 0) return { error: `${node.needs} is not here.` };
  r = await docker(['run', '--rm', '--network', NETWORK, '-e', `NET=${node.network}`, '-e', `LND=${node.needs}`, '-e', `KEY=${node.key}`, '-v', `${volumeName(node.needs)}:/from:ro`, '-v', `${volumeName(node.id)}:/to`,
    '--entrypoint', 'sh', image.out, '-c', LEND, 'lend', ...GRANTS[node.kind].split(' ')], { timeout: 5 * 60_000 });
  return r.code === 0 ? {} : { error: `${node.needs} gave no credential: ${why(r)}` };
}
/** Makes LND forget the credential of a node. When LND is off it cannot, but the only copy goes away with the node's data. */
export const takeBack = async (node) => { if (borrows(node)) await exec(node.needs, ['lncli', `--network=${node.network}`, 'deletemacaroonid', String(node.key)], { timeout: 20000 }); };

/** Starts nodes in order. One that borrows from LND waits for it. */
export async function bringUp(ids, onLine) {
  const nodes = ids.map(nodeById), plain = nodes.filter((n) => !borrows(n));
  if (plain.length) { const r = await up(plain.map((n) => n.id), onLine); if (r.error) return r; }
  for (const node of nodes.filter(borrows)) {
    for (const step of [() => lend(node, onLine), () => up([node.id], onLine)]) { const r = await step(); if (r.error) return r; }
  }
  return {};
}

// ---------------------------------------------------------------- asking them

const json = (r) => { if (r.code !== 0) throw new Error(said(r)); try { return JSON.parse(r.out); } catch { return r.out; } };
function said(r) { try { return String(JSON.parse(r.out).error).slice(0, 300); } catch { return (r.err || r.out).split('\n').filter(Boolean).pop()?.slice(0, 300) || 'no answer'; } }
/** The command line tool inside the container, see docker/fedimint/cli.sh. */
const cli = async (id, args, timeout = 30000) => json(await exec(id, ['bash', '/cli.sh', ...args], { timeout }));

const practice = new Map(); // gateway id → 'joining', 'joined', or why it could not
/**
 * A practice gateway joins its federation, and the guardian puts it on its list. It can only once LND followed the
 * whole chain, which takes a while the first time, so this runs when its card is read and tries again until it works.
 */
async function joinPractice(node, list) {
  const [community] = node.with;
  const r = await exec(community, ['cat', '/data/invite-code']);
  if (r.code !== 0 || !r.out) throw new Error(`${community} is not ready`);
  const invite = r.out.trim();
  if (!list.some((f) => f.config?.invite_code === invite)) await cli(node.id, ['connect-fed', invite], 90000);
  // The wallet inside the federation joins too.
  json(await exec(community, ['bash', '-c', '[ -e /data/joined ] || { bash /cli.sh join "$1" >/dev/null && touch /data/joined; }; bash /cli.sh --our-id 0 --password "$(cat /data/password)" module lnv2 gateways add "$2"', 'join', invite, `http://${node.id}:8176`], { timeout: 60000 }));
}
/** Starts that in the background. True when it is done. */
function joinsPractice(node, list) {
  const now = practice.get(node.id);
  if (now !== 'joined' && now !== 'joining') {
    practice.set(node.id, 'joining');
    joinPractice(node, list).then(() => 'joined', (e) => e.message).then((v) => { if (practice.get(node.id) === 'joining') practice.set(node.id, v); });
  }
  return now === 'joined';
}

const INVITE = /^fed11[02-9ac-hj-np-z]{20,2000}$/;
/** A person makes the gateway serve a community. The agent has no way here. */
export async function joinCommunity(node, invite) {
  const code = String(invite || '').trim().toLowerCase();
  if (!INVITE.test(code)) throw new Error('An invite code of a Fedimint community starts with fed1.');
  let f;
  try { f = await cli(node.id, ['connect-fed', code], 90000); }
  catch { throw new Error('The gateway could not join. The code may be wrong, the community may be offline or on another network, or the gateway may serve it already.'); } // gatewayd says only "500"
  return { name: f.federation_name || 'the community' };
}

/** What a mint, a gateway, a federation or an Ark server says of itself, for its card. */
export const READ = {
  async cashu(node, port) {
    const r = await web(port, 'v1/info', { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`the mint answered ${r.status}`);
    const i = await r.json();
    return { state: 'ok', name: i.name, note: '', version: String(i.version || '').replace('cdk-mintd/', 'CDK mint ') };
  },
  async gateway(node) {
    const over = await exec(node.id, ['cat', '/data/over-cap']);
    if (over.code === 0 && over.out) return { state: 'attention', overCap: Number(over.out), note: `It stopped because it could reach ${Number(over.out).toLocaleString('en-US')} sats, more than your cap. Raise the cap in its options, or move money out of your channels, then restart it.` };
    let info, money;
    try { info = await cli(node.id, ['info']); } catch { return { state: 'starting', note: 'The gateway is starting.' }; }
    const list = info.federations || [], waiting = { state: 'starting', note: `Waiting for ${node.needs}. It tries again every minute.` };
    if (info.gateway_state !== 'Running') return waiting;
    try { money = await cli(node.id, ['get-balances']); } catch { return waiting; }
    if (node.with && !joinsPractice(node, list)) return { state: 'starting', note: 'Joining the practice community.' };
    return {
      state: 'ok', name: 'Fedimint gateway', communities: list.map((f) => f.federation_name || 'unnamed'), channelSat: Math.floor(money.lightning_balance_msats / 1000), ecashSat: Math.floor(list.reduce((s, f) => s + f.balance_msat, 0) / 1000),
      note: list.length ? '' : 'It serves nobody yet. Join a community with its invite code.',
    };
  },
  async federation(node) {
    const r = await exec(node.id, ['cat', '/data/invite-code']);
    return r.code === 0 && r.out ? { state: 'ok', name: 'Practice community', guardians: 1, note: '' } : { state: 'starting', note: 'Its guardian is setting it up.' };
  },
  async ark(node) {
    const r = await exec(node.id, ['captaind', 'rpc', 'wallet'], { timeout: 15000 });
    if (r.code !== 0) return { state: 'starting', note: 'The Ark server is starting.' };
    const { rounds } = JSON.parse(r.out), have = rounds.total_balance;
    return { state: 'ok', name: 'Ark server', balanceSat: have, note: have ? '' : `It needs test coins before wallets can use it. Send some to ${rounds.address}` };
  },
};
const recent = new Map(); // id → { t, value }. Asking a gateway costs it a password check, so not at every look
export async function readExtra(node, port, base) {
  if (node.kind === 'gateway' && base?.state === 'syncing') return { state: 'syncing', progress: base.progress ?? null, note: `Waiting for ${node.needs} to finish its sync.` };
  // An Ark server answers while its Bitcoin node still syncs, but nobody can use it yet.
  if (node.kind === 'ark' && base && base.state !== 'ok') return { state: base.state === 'syncing' ? 'syncing' : 'starting', progress: base.progress ?? null, note: `Waiting for ${node.needs}${base.state === 'syncing' ? ' to finish its sync' : ''}.` };
  const had = recent.get(node.id);
  if (had && Date.now() - had.t < 15000) return had.value;
  const value = await READ[node.kind](node, port);
  if (value.state === 'ok') recent.set(node.id, { t: Date.now(), value }); else recent.delete(node.id);
  return value;
}
export const forgetExtra = (id) => { recent.delete(id); practice.delete(id); };

/** Calls one of the methods in src/rpc/<kind>.json that only read. */
export async function askExtra(node, port, method) {
  if (node.kind === 'cashu') { const r = await web(port, `v1/${method}`, { signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error(`the mint answered ${r.status}`); return r.json(); }
  if (node.kind === 'ark') return json(await exec(node.id, ['captaind', 'rpc', 'wallet'], { timeout: 15000 }));
  if (method === 'invite-code') { const r = await exec(node.id, ['cat', '/data/invite-code']); return r.out.trim(); }
  return cli(node.id, method.split(' '));
}
/** The start of the command a person would paste in a terminal. */
export const terminalOf = (node) => ({
  gateway: `docker exec -it ${containerName(node.id)} bash /cli.sh`, federation: `docker exec -it ${containerName(node.id)} bash /cli.sh`, ark: `docker exec -it ${containerName(node.id)} captaind`,
}[node.kind]);
