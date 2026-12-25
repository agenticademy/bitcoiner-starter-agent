// The user's choices: each node's mode, port and settings, and which model the agent uses.
// data/config.json holds no secrets; API keys live in data/secrets.json, readable by the user only.
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';
import { NODES, nodeArgs } from './catalog.js';

const FILE = path.join(DATA, 'config.json');
const SECRETS = path.join(DATA, 'secrets.json');
export const ENV_FILE = path.join(DATA, 'nodes.env');

const read = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
function write(file, value) {
  const text = typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  try { chmodSync(file, 0o600); } catch { /* Windows */ }
}

const config = { nodes: {}, model: null, ...read(FILE, {}) };

export const getNode = (id) => config.nodes[id] || {};
export const getModel = () => config.model;
export function setNode(id, patch) {
  config.nodes[id] = { ...getNode(id), ...patch };
  write(FILE, config);
  writeEnv();
}
export function setModel(model) { config.model = model; write(FILE, config); }

export const getSecret = (name) => read(SECRETS, {})[name];
export function setSecret(name, value) {
  const all = read(SECRETS, {});
  if (value) all[name] = value; else delete all[name];
  write(SECRETS, all);
}

/** The env file docker compose reads: one line of arguments and the ports, per node. */
export function envText(nodes = config.nodes) {
  const lines = ['# Written by the dashboard from your choices. Change them there, not here.'];
  for (const n of NODES) {
    const saved = nodes[n.id] || {};
    if (n.kind !== 'nostr' && !(n.kind === 'lightning' && n.network === 'regtest')) lines.push(`${n.env}_ARGS=${nodeArgs(n, saved).join(' ')}`);
    lines.push(`${n.env}_PORT=${saved.port || n.port}`);
    if (n.extraPorts?.REST) lines.push(`${n.env}_REST_PORT=${saved.restPort || n.extraPorts.REST}`);
  }
  return `${lines.join('\n')}\n`;
}
export function writeEnv() { write(ENV_FILE, envText()); }
writeEnv();
