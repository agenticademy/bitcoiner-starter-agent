// Which version of each program runs. docker/compose.yml pins the newest official release, and
// tools/update-nodes.js keeps it there. A dashboard that is already installed asks the same sources
// once a day, so it can move to a new release without waiting for a new copy of this repo.
import { readFileSync } from 'node:fs';
import { COMPOSE_FILE } from './paths.js';

const HUB = 'https://hub.docker.com/v2/repositories';
// proof: a page the project itself publishes only for a version it released. Bitcoin Core, strfry
// and Tor have no official image with version tags, so an image alone does not show that a release is real.
export const SOURCES = {
  bitcoin: { env: 'BITCOIN_IMAGE', image: 'bitcoin/bitcoin', tag: /^(\d+\.\d+(?:\.\d+)?)$/, proof: (v) => `https://bitcoincore.org/bin/bitcoin-core-${v}/SHA256SUMS`, notes: (v) => `https://bitcoincore.org/en/releases/${v}/` },
  lightning: { env: 'LND_IMAGE', image: 'lightninglabs/lnd', filter: 'v', tag: /^v(\d+\.\d+\.\d+)(?:-beta)?$/, notes: (v, tag) => `https://github.com/lightningnetwork/lnd/releases/tag/${tag}` },
  ord: { env: 'ORD_VERSION', crate: 'ord', tag: /^(\d+\.\d+\.\d+)$/, notes: (v) => `https://github.com/ordinals/ord/releases/tag/${v}` },
  nostr: { env: 'STRFRY_IMAGE', image: 'dockurr/strfry', tag: /^(\d+\.\d+\.\d+)$/, proof: (v) => `https://raw.githubusercontent.com/hoytech/strfry/${v}/CHANGES`, notes: (v) => `https://github.com/hoytech/strfry/blob/${v}/CHANGES` },
  tor: { env: 'TOR_IMAGE', image: 'dockurr/tor', tag: /^(\d+\.\d+\.\d+\.\d+)$/, proof: (v) => `https://dist.torproject.org/tor-${v}.tar.gz.sha256sum`, notes: (v) => `https://gitlab.torproject.org/tpo/core/tor/-/tags/tor-${v}` },
  federation: { env: 'FEDERATION_IMAGE', image: 'fedimint/fedimintd', filter: 'v', tag: /^v(\d+\.\d+\.\d+)$/, notes: (v) => `https://github.com/fedimint/fedimint/releases/tag/v${v}` },
  gateway: { env: 'GATEWAY_IMAGE', image: 'fedimint/gatewayd', filter: 'v', tag: /^v(\d+\.\d+\.\d+)$/, notes: (v) => `https://github.com/fedimint/fedimint/releases/tag/v${v}` },
  cashu: { env: 'CASHU_IMAGE', image: 'cashubtc/mintd', tag: /^(\d+\.\d+\.\d+)$/, notes: (v) => `https://github.com/cashubtc/cdk/releases/tag/v${v}` },
  // Second makes this image for Intel and AMD processors only.
  ark: { env: 'ARK_IMAGE', image: 'secondark/captaind', tag: /^(\d+\.\d+\.\d+)$/, on: ['amd64'], notes: () => 'https://gitlab.com/ark-bitcoin/bark/-/releases' },
};

export function newer(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split('.').map(Number));
  for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
/** The version inside "lightninglabs/lnd:v0.22.0-beta@sha256:…", or in a bare "0.29.2". */
export const versionIn = (value) => /(\d+\.\d+(?:\.\d+)*)/.exec(value.split('@')[0].split(':').pop())[1];

/** What compose.yml pins: { bitcoin: { version, value }, … }, where value is what its variable holds. */
export function pinned(text = readFileSync(COMPOSE_FILE, 'utf8')) {
  return Object.fromEntries(Object.entries(SOURCES).map(([kind, s]) => {
    const value = new RegExp(`\\$\\{${s.env}:-([^}]+)\\}`).exec(text)[1];
    return [kind, { version: versionIn(value), value }];
  }));
}
const PINNED = pinned();
/** The version to run: the one chosen on this computer, unless the repo has caught up with it. */
export const versionOf = (kind, saved = {}) => (saved[kind] && newer(saved[kind].version, PINNED[kind].version) ? saved[kind] : PINNED[kind]);

const get = async (fetcher, url) => {
  const r = await fetcher(url, { headers: { 'User-Agent': 'bitcoiner-starter-agent' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r;
};

/** The newest stable release: { version, value, notes }. Test builds and release candidates never count. */
export async function findLatest(kind, fetcher = fetch) {
  const s = SOURCES[kind];
  if (s.crate) {
    const version = (await (await get(fetcher, `https://crates.io/api/v1/crates/${s.crate}`)).json()).crate.max_stable_version;
    if (!s.tag.test(version)) throw new Error(`unexpected version ${version}`);
    return { version, value: version, notes: s.notes(version) };
  }
  const found = [];
  let url = `${HUB}/${s.image}/tags?page_size=100&ordering=last_updated${s.filter ? `&name=${s.filter}` : ''}`;
  for (let page = 0; url && page < 3; page++) {
    const r = await (await get(fetcher, url)).json();
    for (const t of r.results) {
      const m = s.tag.exec(t.name), on = new Set((t.images || []).map((i) => i.architecture));
      if (m && (s.on || ['amd64', 'arm64']).every((a) => on.has(a)) && /^sha256:[0-9a-f]{64}$/.test(t.digest)) found.push({ version: m[1], tag: t.name, value: `${s.image}:${t.name}@${t.digest}` });
    }
    url = r.next;
  }
  found.sort((a, b) => (newer(a.version, b.version) ? -1 : 1));
  if (!found.length) throw new Error(`no release of ${s.image} found`);
  const { version, tag, value } = found[0];
  if (s.proof) await get(fetcher, s.proof(version));
  return { version, value, notes: s.notes(version, tag) };
}
