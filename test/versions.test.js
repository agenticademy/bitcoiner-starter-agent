import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './helpers.js';
const { SOURCES, findLatest, newer, pinned, versionIn, versionOf } = await import('../src/versions.js');
const { envText } = await import('../src/config.js');

const both = [{ architecture: 'amd64' }, { architecture: 'arm64' }], digest = `sha256:${'a'.repeat(64)}`;
const tag = (name, images = both) => ({ name, images, digest });
/** A made-up internet: { part of an address: answer }. Anything else is a 404. */
const web = (pages) => async (url) => { const k = Object.keys(pages).find((p) => url.includes(p)); return { ok: !!k, status: k ? 200 : 404, json: async () => pages[k] }; };

test('versions are compared as numbers', () => {
  assert.ok(newer('32.10', '32.9') && newer('0.22.0', '0.21.8') && newer('32.1.1', '32.1'));
  assert.ok(!newer('32.1', '32.1') && !newer('9.0', '32.0'));
});
test('compose pins every program, images by digest', () => {
  for (const [kind, p] of Object.entries(pinned())) { assert.match(p.version, /^\d+\.\d+/); if (SOURCES[kind].image) assert.match(p.value, /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/); assert.equal(versionIn(p.value), p.version); }
});
test('test builds, release candidates and half-built releases do not count', async () => {
  const hub = { results: [tag('master'), tag('33.0rc1'), tag('32.3', [{ architecture: 'amd64' }]), tag('32.2'), tag('32.1'), tag('32'), tag('32.2-alpine')], next: null };
  const r = await findLatest('bitcoin', web({ 'hub.docker.com': hub, 'bitcoin-core-32.2/SHA256SUMS': {} }));
  assert.equal(r.version, '32.2'); assert.equal(r.value, `bitcoin/bitcoin:32.2@${digest}`);
  const lnd = await findLatest('lightning', web({ 'hub.docker.com': { results: [tag('daily-testing-20270101'), tag('v0.23.0-beta.rc1'), tag('v0.22.1-beta'), tag('v0.22.0-beta')], next: null } }));
  assert.equal(lnd.value, `lightninglabs/lnd:v0.22.1-beta@${digest}`);
});
test('an image of a version the project never released is refused', async () => {
  await assert.rejects(findLatest('bitcoin', web({ 'hub.docker.com': { results: [tag('99.0'), tag('32.1')], next: null }, 'bitcoin-core-32.1/SHA256SUMS': {} })), /404/);
});
test('ord comes from its published package', async () => assert.equal((await findLatest('ord', web({ 'crates.io': { crate: { max_stable_version: '0.30.0' } } }))).value, '0.30.0'));
test('the newer of the repo and this computer wins', () => {
  const p = pinned();
  assert.equal(versionOf('ord', { ord: { version: '0.1.0', value: '0.1.0' } }).version, p.ord.version);
  assert.match(envText({}, { ord: { version: '99.0.0', value: '99.0.0' } }), /^ORD_VERSION=99\.0\.0$/m);
  assert.match(envText({}), new RegExp(`^BITCOIN_IMAGE=${p.bitcoin.value}$`, 'm'));
});
test('README and pages name no version that would go stale', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const p of Object.values(pinned())) assert.ok(!readme.includes(p.version), p.version);
});
