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
  bitcoin: { label: 'Bitcoin', software: 'Bitcoin Core', about: 'checks and keeps the blockchain' },
  lightning: { label: 'Lightning', software: 'LND', about: 'instant payments over channels' },
  ord: { label: 'ord', software: 'ord', about: 'inscriptions and runes explorer' },
  nostr: { label: 'Nostr relay', software: 'strfry', about: 'keeps your notes on your own relay' },
  tor: { label: 'Tor', software: 'Tor', about: 'a private route for this dashboard' },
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

export const NODES = [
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
    // Never an exit: ExitRelay 0 means that no traffic of others leaves for the web from here.
    id: 'tor', kind: 'tor', network: null, port: 9050, portUse: 'SOCKS', innerPort: 9050, env: 'TOR', ramGB: 0.4,
    defaultMode: 'private',
    modes: {
      private: { label: 'Private connection', about: 'only for this computer: the leaderboard and the look for new versions go through Tor', sizeGB: 0.1, estimate: true, args: ['--ClientOnly', '1'] },
      relay: { label: 'Relay', about: 'the same, and it also passes on encrypted traffic of other people. Never as an exit. It needs a fast connection and a port opened on your router', sizeGB: 0.2, estimate: true, args: ['--ExitRelay', '0', '--MaxMemInQueues', '256MB'] },
    },
  },
].map((n) => ({ ...n, label: n.network ? `${KINDS[n.kind].label} ${NETWORKS[n.network].label.toLowerCase()}` : KINDS[n.kind].label }));

export const NODE_IDS = NODES.map((n) => n.id);
export const nodeById = (id) => NODES.find((n) => n.id === id);

/** Small settings a person (or the agent) may change without touching a config file. */
export const TUNING = {
  dbcache: { kinds: ['bitcoin'], unit: 'MB', min: 100, max: 16000, about: 'memory for the block database. More makes the first sync faster', args: (v) => [`-dbcache=${v}`] },
  maxconnections: { kinds: ['bitcoin'], min: 8, max: 125, about: 'most peers at once. Fewer uses less bandwidth', args: (v) => [`-maxconnections=${v}`] },
  prune_gb: { kinds: ['bitcoin'], unit: 'GB', min: 1, max: 500, mode: 'pruned', about: 'how many GB of recent blocks a pruned node keeps', args: () => [] },
  relay_mbit: { kinds: ['tor'], unit: 'Mbit/s', min: 10, max: 1000, mode: 'relay', standard: 16, about: 'the most a relay uses of your connection, each way. Tor asks for 10 or more', args: (v) => ['--RelayBandwidthRate', `${v}MBits`, '--RelayBandwidthBurst', `${v}MBits`] },
  relay_gb_month: { kinds: ['tor'], unit: 'GB', min: 100, max: 100000, mode: 'relay', standard: 500, about: 'the most a relay moves in a month, each way. Then it rests until the next month', args: (v) => ['--AccountingMax', `${v}GBytes`] },
  relay_port: { kinds: ['tor'], min: 1024, max: 65535, mode: 'relay', standard: 9001, about: 'the TCP port to open on your router, to this computer', args: (v) => ['--ORPort', `0.0.0.0:${v}`] },
  relay_contact: { kinds: ['tor'], text: true, max: 80, mode: 'relay', about: 'an email or web address where Tor can tell you of a problem. Everyone can read it', args: (v) => ['--ContactInfo', v] },
};
/** Goes into a command line, so only what an address needs. */
export const CONTACT = /^[A-Za-z0-9][\w.@+:/-]{4,79}$/;
export const isRelay = (node, saved = {}) => node.kind === 'tor' && saved.mode === 'relay';
export const PRUNE_DEFAULT_GB = { mainnet: 10, signet: 2, testnet4: 2 };

export const hasMode = (node, mode) => typeof mode === 'string' && Object.hasOwn(node.modes, mode);

/** The arguments docker/compose.yml receives for a node, from its saved mode and settings. */
export function nodeArgs(node, saved = {}) {
  const mode = hasMode(node, saved.mode) ? saved.mode : node.defaultMode;
  const args = [...node.modes[mode].args];
  if (mode === 'pruned') args.push(`-prune=${(saved.prune_gb ?? PRUNE_DEFAULT_GB[node.network]) * 1000}`);
  for (const [key, t] of Object.entries(TUNING)) {
    const value = saved[key] ?? t.standard;
    if (value !== undefined && t.kinds.includes(node.kind) && (node.kind !== 'tor' || t.mode === mode)) args.push(...t.args(value));
  }
  return args;
}

export function modeSizeGB(node, mode, saved = {}) {
  const m = node.modes[mode];
  if (mode !== 'pruned' || saved.prune_gb === undefined) return m.sizeGB;
  return m.sizeGB - PRUNE_DEFAULT_GB[node.network] + saved.prune_gb;
}
