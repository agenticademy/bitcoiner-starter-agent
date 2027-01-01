// Small stand-ins, in the browser, for what src/ reads from the computer. build.js points each
// import here: src/config.js, src/system.js, src/versions.js, node:fs, node:os and node:crypto.
import { sha256 } from '@noble/hashes/sha2.js';
import { FILES, VERSIONS } from 'practice:data';

// src/config.js: choices live as long as the page does
const nodes = {};
export const getNode = (id) => nodes[id] || {};
export const setNode = (id, patch) => { nodes[id] = { ...getNode(id), ...patch }; };
export const getVersion = (kind) => VERSIONS[kind];
export const setVersion = () => {};
export const startVersion = getVersion;
const keep = (store, name, value) => { try { if (value) globalThis[store].setItem(name, value); else globalThis[store].removeItem(name); } catch { /* this browser keeps nothing */ } };
const kept = (store, name) => { try { return globalThis[store].getItem(name); } catch { return null; } };
let servers = null; // the MCP servers of the visitor stay in this browser, and a token in this tab
export const getServers = () => { try { return (servers ??= JSON.parse(kept('localStorage', 'bitcoiner-servers')) || []); } catch { return (servers = []); } };
export const setServers = (list) => { servers = list; keep('localStorage', 'bitcoiner-servers', list.length && JSON.stringify(list)); };
const secrets = {};
export const getSecret = (name) => (secrets[name] ??= kept('sessionStorage', `bitcoiner-${name}`));
export const setSecret = (name, value) => { secrets[name] = value; keep('sessionStorage', `bitcoiner-${name}`, value); };
export const getSite = () => ({ allowed: false });
let noReal = kept('localStorage', 'bitcoiner-no-real-money') === '1';
export const getNoRealMoney = () => noReal;
export const setNoRealMoney = (on) => { noReal = on === true; keep('localStorage', 'bitcoiner-no-real-money', noReal ? '1' : null); };
let memory = {}; // for a browser that keeps nothing
export const getMemory = () => { try { return JSON.parse(localStorage.getItem('bitcoiner-memory')) || {}; } catch { return memory; } };
export const setMemory = (value) => { memory = value; try { localStorage.setItem('bitcoiner-memory', JSON.stringify(value)); } catch { /* full, or refused */ } };

// src/connected.js: nothing to connect to from a web page
export const connectionOf = () => null;
export const askBitcoin = null, askLnd = null, askRelay = null, askWeb = null, placeOf = null;

// src/versions.js: the website never looks for updates
export const SOURCES = {};
export const findLatest = async () => null;
export const newer = () => false;
export const isSkipped = () => false;

// src/system.js
export const GB = 1e9;
export const gb = (bytes) => Math.round((bytes / GB) * 10) / 10;
export const systemInfo = async () => ({ platform: 'practice', arch: 'practice', system: 'A web page', chip: 'no nodes here', cpus: 0, memBytes: 0, drives: [] });
export const nodeSpace = async () => ({ desktop: true, folder: null, drive: null, fs: null, hostFree: null, hostTotal: null, dockerFree: null, dockerLimit: null, free: null, limitedBy: null });
export const portFree = async () => true;
export const nextFreePort = async (from) => from;

// node:fs, node:os and node:crypto
export const readFileSync = (url) => FILES[String(url).split('/').pop()];
export const totalmem = () => 16 * 2 ** 30;
export const createHash = () => { let data; const h = { update: (b) => { data = b; return h; }, digest: () => sha256(data) }; return h; };
export const randomUUID = () => crypto.randomUUID();
