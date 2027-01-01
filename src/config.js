// The user's choices: each node's mode, port and settings, and which model the agent uses.
// data/config.json holds no secrets; API keys live in data/secrets.json, readable by the user only.
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';
import { NODES, nodeArgs } from './catalog.js';
import { SOURCES, freshVersion, versionOf } from './versions.js';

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

/** Dashboards from before a version was noted at the first start ran LND 0.22.0, the only one this repo had
 *  pinned. A node with data stays on it, see skip in versions.js. Returns the versions to keep. */
export function keepVersions({ nodes, versions }) {
  const [version, value] = Object.entries(SOURCES.lightning.skip)[0];
  const old = !versions?.lightning && NODES.some((n) => n.kind === 'lightning' && nodes[n.id]?.started);
  return old ? { ...versions, lightning: { version, value } } : versions;
}
const kept = keepVersions(config);
if (kept !== config.versions) { config.versions = kept; write(FILE, config); }

export const getNode = (id) => config.nodes[id] || {};
/** A newer release than the one this repo pins, chosen on this computer: { version, value }. */
export const getVersion = (kind) => versionOf(kind, config.versions);
export function setVersion(kind, { version, value }) { config.versions = { ...config.versions, [kind]: { version, value } }; write(FILE, config); writeEnv(); }
/** Notes the version a program starts its data with: the newest one known. Returns it. */
export function startVersion(kind, latest) { const v = freshVersion(kind, config.versions?.[kind], latest); setVersion(kind, v); return v; }
export const getModel = () => config.model;
export function setNode(id, patch) {
  config.nodes[id] = { ...getNode(id), ...patch };
  write(FILE, config);
  writeEnv();
}
export function setModel(model) { config.model = model; write(FILE, config); }

/** The remote MCP servers the user connected: [{ url, name, on }]. Their tokens are in data/secrets.json. */
export const getServers = () => config.servers || [];
export function setServers(servers) { config.servers = servers; write(FILE, config); }

export const getSite = () => config.site;
export function setSite(allowed) { config.site = { ...config.site, allowed, at: new Date().toISOString() }; write(FILE, config); }

/** The dashboard's own .onion address, see onion.js: { on, address }. Its keys are in data/secrets.json. */
export const getOnion = () => config.onion || {};
export function setOnion(onion) { config.onion = onion; write(FILE, config); }

/** "No real money mode", the switch at the top of the page, see realmoney.js. */
export const getNoRealMoney = () => config.noRealMoney === true;
export function setNoRealMoney(on) { config.noRealMoney = on === true; write(FILE, config); }

/** Other computers where the dashboard looks for new nodes by itself: { "ana@mini": { not: [ids the user took off] } }. */
export const getComputers = () => config.computers || {};
export function setComputer(host, value) { config.computers = { ...getComputers(), [host]: value }; write(FILE, config); }

/** Points and achievements: data/score.json, written by score.js. */
const SCORE = path.join(DATA, 'score.json');
export const getScore = () => read(SCORE, {});
export const setScore = (value) => write(SCORE, value);

/** What the agent remembers, if the user turned it on: data/memory.json, written by memory.js. */
const MEMORY = path.join(DATA, 'memory.json');
export const getMemory = () => read(MEMORY, {});
export const setMemory = (value) => write(MEMORY, value);

export const getSecret = (name) => read(SECRETS, {})[name];
export function setSecret(name, value) {
  const all = read(SECRETS, {});
  if (value) all[name] = value; else delete all[name];
  write(SECRETS, all);
}

/** The env file docker compose reads: one line of arguments and the ports, per node. */
export function envText(nodes = config.nodes, versions = config.versions) {
  const lines = ['# Written by the dashboard from your choices. Change them there, not here.'];
  for (const [kind, s] of Object.entries(SOURCES)) lines.push(`${s.env}=${versionOf(kind, versions).value}`);
  for (const n of NODES) {
    const saved = nodes[n.id] || {};
    const args = nodeArgs(n, saved);
    if (args.length) lines.push(`${n.env}_ARGS=${args.join(' ')}`);
    lines.push(`${n.env}_PORT=${saved.port || n.port}`);
    if (n.extraPorts?.REST) lines.push(`${n.env}_REST_PORT=${saved.restPort || n.extraPorts.REST}`);
  }
  return `${lines.join('\n')}\n`;
}
export function writeEnv() { write(ENV_FILE, envText()); }
writeEnv();
