import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.BITCOINER_DATA ||= mkdtempSync(path.join(os.tmpdir(), 'bitcoiner-'));
const { NODES } = await import('../src/catalog.js');

/** A made-up computer, in the shape src/nodes.js returns. */
export function computer({ platform = 'darwin', freeGB = 200, totalGB = 500, memGB = 16, docker = 'running', desktop = true, drives = [], dockerLimitGB = null, nodes = {} } = {}) {
  return {
    at: 0, system: { platform, arch: 'arm64', appleSilicon: platform === 'darwin', system: 'macOS 27.1', chip: 'Apple M4', cpus: 10, memBytes: memGB * 2 ** 30, drives },
    docker: { state: docker, desktop, version: '29', memBytes: (memGB / 2) * 1e9 },
    space: { desktop, free: freeGB * 1e9, hostFree: freeGB * 1e9, hostTotal: totalGB * 1e9, dockerLimit: dockerLimitGB && dockerLimitGB * 1e9, limitedBy: 'drive', drive: '/', fs: 'apfs' },
    nodes: NODES.map((n) => ({ id: n.id, label: n.label, kind: n.kind, network: n.network, mode: n.defaultMode, modeLabel: n.modes[n.defaultMode].label, port: n.port, sizeGB: n.modes[n.defaultMode].sizeGB, needs: null, hasData: false, state: 'off', note: '', container: null, ...nodes[n.id] })),
  };
}
