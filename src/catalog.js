// The nodes this package can run: kinds, networks, modes, sizes and ports. The service names match
// docker/compose.yml. Sizes are planning figures in GB (10^9 bytes) with their sources in
// docs/storage.md; "estimate: true" marks the ones nobody publishes a current number for.

export const NETWORKS = {
  mainnet: { label: 'Mainnet', about: 'the real Bitcoin network, with real money', real: true },
  signet: { label: 'Signet', about: 'a public test network with steady blocks and free test coins' },
  testnet4: { label: 'Testnet4', about: 'the public test network closest to mainnet, with free test coins' },
  regtest: { label: 'Regtest', about: 'a private practice network on this computer: no download, you mine the blocks' },
};

export const KINDS = {
  // own: one that already runs elsewhere can be connected, to look at it.
  bitcoin: { label: 'Bitcoin', software: 'Bitcoin Core', about: 'checks and keeps the blockchain', own: true },
  lightning: { label: 'Lightning', software: 'LND', about: 'instant payments over channels', own: true },
  ord: { label: 'ord', software: 'ord', about: 'inscriptions and runes explorer', own: true },
  nostr: { label: 'Nostr relay', software: 'strfry', about: 'keeps your notes on your own relay', own: true },
  tor: { label: 'Tor', software: 'Tor', about: 'a private route for this dashboard' },
  federation: { label: 'Federation', software: 'Fedimint', about: 'a practice community' },
  gateway: { label: 'Gateway', software: 'Fedimint gateway', about: 'Lightning for communities' },
  cashu: { label: 'Cashu', software: 'CDK mint', about: 'ecash tokens over Lightning' },
  ark: { label: 'Ark', software: 'Second Ark server', about: 'off-chain payments' },
};

const LND_FEES = '--fee.url=https://nodes.lightning.computer/fees/v1/btc-fee-estimates.json';

const bitcoin = (network, rpc, dir, size) => ({
  id: `btc-${network}`, kind: 'bitcoin', network, port: rpc, portUse: 'RPC', innerPort: rpc,
  env: `BTC_${network.toUpperCase()}`, chainDir: dir,
  ramGB: network === 'mainnet' ? 2.5 : network === 'regtest' ? 0.3 : 1.5,
  defaultMode: network === 'mainnet' ? 'pruned' : 'full',
  modes: {
    full: { label: 'Full, with transaction index', about: 'keeps every block and can look up any transaction. ord needs this mode', args: ['-txindex=1'], ...size.full },
    ...(network === 'regtest' ? {} : {
      pruned: { label: 'Pruned', about: 'checks everything but keeps only the newest blocks, so it needs little space. ord cannot use it', args: [], ...size.pruned },
    }),
  },
});

const lightning = (network, grpc, rest) => ({
  id: `lnd-${network}`, kind: 'lightning', network, port: grpc, portUse: 'gRPC', innerPort: 10009,
  extraPorts: { REST: rest }, env: `LND_${network.toUpperCase()}`, needs: `btc-${network}`, ramGB: 0.7,
  defaultMode: network === 'regtest' ? 'own-node' : 'light',
  modes: {
    ...(network === 'regtest' ? {} : {
      light: {
        label: 'Light', about: 'reads the chain from other nodes (Neutrino), so it needs no Bitcoin node of yours',
        sizeGB: network === 'mainnet' ? 5 : 2, estimate: true,
        args: ['--bitcoin.node=neutrino', ...(network === 'mainnet' ? [LND_FEES] : [])],
      },
    }),
    'own-node': {
      label: 'With your Bitcoin node', about: `trusts only your own btc-${network}`, needsNode: true,
      sizeGB: network === 'mainnet' ? 5 : network === 'regtest' ? 0.1 : 2, estimate: true,
      args: network === 'regtest' ? [] : [
        '--bitcoin.node=bitcoind', `--bitcoind.rpchost=btc-${network}:${{ mainnet: 8332, signet: 38332, testnet4: 48332 }[network]}`,
        `--bitcoind.rpccookie=/bitcoin/${network === 'mainnet' ? '' : `${network}/`}.cookie`,
        `--bitcoind.zmqpubrawblock=tcp://btc-${network}:28332`, `--bitcoind.zmqpubrawtx=tcp://btc-${network}:28333`,
      ],
    },
  },
});

const ord = (network, http, [runes, addresses, sats]) => ({
  id: `ord-${network}`, kind: 'ord', network, port: http, portUse: 'web', innerPort: 80,
  env: `ORD_${network.toUpperCase()}`, needs: `btc-${network}`, needsMode: 'full', ramGB: network === 'mainnet' ? 4 : 1,
  defaultMode: 'runes',
  // Each mode has its own index file, so switching never corrupts the other one.
  modes: {
    runes: { label: 'Inscriptions and runes', about: 'the smallest useful index', needsNode: true, sizeGB: runes, estimate: true, args: ['--index', '/data/runes.redb', '--index-runes'] },
    addresses: { label: 'Plus addresses', about: 'also answers what an address holds', needsNode: true, sizeGB: addresses, estimate: true, args: ['--index', '/data/addresses.redb', '--index-runes', '--index-addresses'] },
    sats: { label: 'Plus every sat', about: 'also tracks each single sat. By far the largest and slowest', needsNode: true, sizeGB: sats, estimate: true, args: ['--index', '/data/sats.redb', '--index-runes', '--index-addresses', '--index-sats'] },
  },
});

// Ecash and Ark. Whoever runs one of these holds other people's coins, so all but the gateway are here on a test
// network only. `with`: what has to run besides `needs`. `key`: the number LND knows this node's credential by, so it
// can be taken back; what the credential allows is in src/ecash.js. `lab`: only for tools/smoke.js, never on the page.
const PORTS = { cashu: { signet: 3338, regtest: 3339 }, federation: { signet: 8175, regtest: 8174 }, gateway: { mainnet: 8176, signet: 8177, regtest: 8178 }, ark: { signet: 3535, regtest: 3536 } };
const extra = (kind, network, more, mode) => ({
  id: `${kind}-${network}`, kind, network, port: PORTS[kind][network], env: `${kind}_${network}`.toUpperCase(), lab: network === 'regtest',
  defaultMode: Object.keys(mode)[0], modes: Object.fromEntries(Object.entries(mode).map(([k, m]) => [k, { estimate: true, args: [], ...m }])), ...more,
});
const cashu = (network, key) => extra('cashu', network, { portUse: 'web', innerPort: 3338, needs: `lnd-${network}`, key, ramGB: 0.1 },
  { mint: { label: 'Practice mint', about: 'gives out ecash for test coins over Lightning, for wallets on this computer', needsNode: true, sizeGB: 0.2 } });
const federation = (network) => extra('federation', network, { portUse: 'guardian page', innerPort: 8175, ...(network === 'regtest' ? { needs: 'btc-regtest' } : {}), ramGB: 0.3 },
  { practice: { label: 'Practice community', about: `one guardian on this computer, to try the gateway with${network === 'regtest' ? '' : '. It asks blockstream.info about the chain'}`, needsNode: network === 'regtest', sizeGB: 1 } });
const gateway = (network, key) => extra('gateway', network, { portUse: 'API', innerPort: 8176, needs: `lnd-${network}`, ...(network === 'mainnet' ? {} : { with: [`federation-${network}`] }), key, ramGB: 0.3 }, {
  gateway: { label: network === 'mainnet' ? 'Gateway for real communities' : 'Gateway of the practice community', needsNode: true, sizeGB: 1,
    about: network === 'mainnet' ? 'moves payments between your Lightning channels and the communities you join, and stops above your cap' : 'moves payments between your Lightning node and the practice community' },
});
const ark = (network) => extra('ark', network, { portUse: 'gRPC', innerPort: 3535, needs: `btc-${network}`, needsMode: 'full', ramGB: 0.5 },
  { server: { label: 'Practice server', about: 'lets Ark wallets on this computer pay each other with test coins, off the chain. On a Mac with Apple silicon it runs emulated, so slower', needsNode: true, sizeGB: 1.5 } });

const ALL = [
  bitcoin('regtest', 18443, 'regtest', { full: { sizeGB: 0.1 } }),
  bitcoin('signet', 38332, 'signet', { full: { sizeGB: 30 }, pruned: { sizeGB: 8 } }),
  bitcoin('testnet4', 48332, 'testnet4', { full: { sizeGB: 36 }, pruned: { sizeGB: 5 } }),
  bitcoin('mainnet', 8332, '', { full: { sizeGB: 995, growthGBMonth: 7 }, pruned: { sizeGB: 27 } }),
  lightning('regtest', 10012, 8084),
  lightning('signet', 10009, 8081),
  lightning('testnet4', 10011, 8083),
  lightning('mainnet', 10010, 8082),
  ord('regtest', 8087, [0.1, 0.1, 0.1]),
  ord('signet', 8086, [5, 8, 30]),
  ord('testnet4', 8080, [5, 8, 30]),
  ord('mainnet', 8085, [150, 180, 400]),
  {
    id: 'nostr-relay', kind: 'nostr', network: null, port: 7777, portUse: 'WebSocket', innerPort: 7777, env: 'NOSTR_RELAY', ramGB: 0.2,
    defaultMode: 'local',
    modes: { local: { label: 'Private relay', about: 'reachable only from this computer', sizeGB: 1, estimate: true, args: [] } },
  },
  {
    // Only a client: it carries nobody else's traffic, as a relay or as an exit.
    id: 'tor', kind: 'tor', network: null, port: 9050, portUse: 'SOCKS', innerPort: 9050, env: 'TOR', ramGB: 0.4,
    defaultMode: 'private',
    modes: {
      private: { label: 'Private connection', about: 'only for this computer: the leaderboard and the look for new versions go through Tor', sizeGB: 0.1, estimate: true, args: ['--ClientOnly', '1'] },
    },
  },
  federation('regtest'),
  federation('signet'),
  gateway('regtest', 7103),
  gateway('signet', 7104),
  {
    ...gateway('mainnet', 7105),
    risk: 'It pays other people\'s Lightning invoices from your channels, without asking you each time. In return it gets ecash of the communities you join, and that ecash is worth only what their guardians honor. A dishonest community can cost you everything the gateway reaches, so join only one whose guardians you know. Your cap limits how much that is.',
  },
  cashu('regtest', 7101),
  cashu('signet', 7102),
  ark('regtest'),
  ark('signet'),
].map((n) => ({ ...n, label: n.network ? `${KINDS[n.kind].label} ${NETWORKS[n.network].label.toLowerCase()}` : KINDS[n.kind].label }));

/** Every service of docker/compose.yml. The page and the agent know only NODES. */
export const ALL_NODES = ALL;
export const NODES = ALL.filter((n) => !n.lab || process.env.BITCOINER_LAB);
export const NODE_IDS = NODES.map((n) => n.id);
export const nodeById = (id) => NODES.find((n) => n.id === id);
/** The nodes that must run for this one to run in this mode, by id. */
export const needsOf = (node, mode = node.defaultMode) => (node.modes[mode].needsNode ? [node.needs, ...(node.with || [])] : []);

/** Small settings a person (or the agent) may change without touching a config file. */
export const TUNING = {
  dbcache: { kinds: ['bitcoin'], unit: 'MB', min: 100, max: 16000, about: 'memory for the block database. More makes the first sync faster', args: (v) => [`-dbcache=${v}`] },
  maxconnections: { kinds: ['bitcoin'], min: 8, max: 125, about: 'most peers at once. Fewer uses less bandwidth', args: (v) => [`-maxconnections=${v}`] },
  cap_sat: { kinds: ['gateway'], networks: ['mainnet'], unit: 'sats', min: 10_000, max: 10_000_000, start: 100_000, about: 'the gateway stops when your channels and its ecash are together worth more than this', args: (v) => ['--cap', String(v)] },
  prune_gb: { kinds: ['bitcoin'], unit: 'GB', min: 1, max: 500, mode: 'pruned', about: 'how many GB of recent blocks a pruned node keeps', args: () => [] },
};
export const tunes = (t, node) => t.kinds.includes(node.kind) && (!t.networks || t.networks.includes(node.network));
export const PRUNE_DEFAULT_GB = { mainnet: 10, signet: 2, testnet4: 2 };

export const hasMode = (node, mode) => typeof mode === 'string' && Object.hasOwn(node.modes, mode);

/** The arguments docker/compose.yml receives for a node, from its saved mode and settings. */
export function nodeArgs(node, saved = {}) {
  const mode = hasMode(node, saved.mode) ? saved.mode : node.defaultMode;
  const args = [...node.modes[mode].args];
  if (mode === 'pruned') args.push(`-prune=${(saved.prune_gb ?? PRUNE_DEFAULT_GB[node.network]) * 1000}`);
  for (const [key, t] of Object.entries(TUNING)) if (tunes(t, node) && (saved[key] ?? t.start) !== undefined) args.push(...t.args(saved[key] ?? t.start));
  return args;
}

export function modeSizeGB(node, mode, saved = {}) {
  const m = node.modes[mode];
  if (mode !== 'pruned' || saved.prune_gb === undefined) return m.sizeGB;
  return m.sizeGB - PRUNE_DEFAULT_GB[node.network] + saved.prune_gb;
}
