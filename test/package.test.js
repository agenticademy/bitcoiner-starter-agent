// The parts of the npm package that need no installing. npm/test.js takes the whole package through its life.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import './helpers.js';
const { appFolder, copySettings, dataFolder, olderCopies } = await import('../src/older.js');
const { loginText } = await import('../src/login.js');
const { later, short } = await import('../src/package.js');
const temp = () => mkdtempSync(path.join(os.tmpdir(), 'package-'));
const put = (home, dir, seconds, text = '{}') => { const data = path.join(home, dir); mkdirSync(data, { recursive: true }); writeFileSync(path.join(data, 'config.json'), text); utimesSync(path.join(data, 'config.json'), seconds, seconds); return data; };

test('a later version is a higher number, not a longer word', () => {
  assert.ok(later('0.10.0', '0.9.9') && later('1.0.0', '0.99.9')); assert.ok(!later('0.2.0', '0.2.0') && !later('0.2.0', '0.2.1'));
});
test('a folder is written the short way only inside the home folder', () => {
  assert.equal(short(path.join(os.homedir(), 'a')), `~${path.sep}a`); assert.equal(short(`${os.homedir()}x`), `${os.homedir()}x`);
});
test('it reads the settings folder of a running dashboard, spaces included', () => {
  assert.equal(dataFolder('node src/server.js HOME=/Users/a BITCOINER_DATA=/Users/a/My nodes/data BITCOINER_SITE=https://x', '/b'), path.resolve('/Users/a/My nodes/data'));
  assert.equal(dataFolder('node src/server.js --open HOME=/Users/a', '/Users/a/agent'), path.resolve('/Users/a/agent/data'));
  assert.equal(dataFolder('', undefined), null, 'and does not guess');
});
test('it finds older copies, the one used last first', () => {
  const home = temp(), first = put(home, 'dev/bitcoiner-starter-agent/data', 1000), last = put(home, 'Downloads/bitcoiner-starter-agent-main/bitcoiner-starter-agent-main/data', 3000), app = put(home, path.relative(home, appFolder(home)), 2000);
  put(home, 'a/b/c/bitcoiner-starter-agent/data', 9000); put(home, '.bitcoiner-starter-agent/data', 9000); mkdirSync(path.join(home, 'bitcoiner-starter-agent'));
  assert.deepEqual(olderCopies(home, 'win32'), [last, first], 'twice the same folder is how Windows unzips');
  assert.deepEqual(olderCopies(home, 'darwin'), [app, first], 'the Mac app counts, and nothing makes the Mac ask about Downloads');
});
test('it copies choices, keys and models, keeps what they replace, and leaves the old folder alone', () => {
  const home = temp(), old = put(home, 'old/data', 1000, '{"nodes":{"btc-signet":{"mode":"pruned"}}}'), to = put(home, 'new/data', 500, '{"nodes":{}}');
  mkdirSync(path.join(old, 'models')); writeFileSync(path.join(old, 'secrets.json'), '{"a":"b"}'); writeFileSync(path.join(old, 'models', 'm'), 'x'); mkdirSync(path.join(old, 'voice')); writeFileSync(path.join(old, 'voice', 'v'), 'x');
  for (const f of ['score.json', 'memory.json']) writeFileSync(path.join(old, f), JSON.stringify({ from: f }));
  copySettings(old, to);
  assert.equal(JSON.parse(readFileSync(path.join(to, 'config.json'))).nodes['btc-signet'].mode, 'pruned');
  assert.equal(readFileSync(path.join(to, 'config.json.before'), 'utf8'), '{"nodes":{}}');
  for (const f of ['score.json', 'memory.json']) assert.equal(JSON.parse(readFileSync(path.join(to, f))).from, f, 'the points and the memory come along');
  assert.ok(existsSync(path.join(to, 'voice', 'v')));
  assert.ok(existsSync(path.join(to, 'models', 'm')) && existsSync(path.join(old, 'secrets.json')));
  if (process.platform !== 'win32') assert.equal(statSync(path.join(to, 'secrets.json')).mode & 0o77, 0, 'only this user reads the keys');
  writeFileSync(path.join(old, 'config.json'), '{"nodes":');
  assert.throws(() => copySettings(old, to)); assert.equal(JSON.parse(readFileSync(path.join(to, 'config.json'))).nodes['btc-signet'].mode, 'pruned', 'a broken file replaces nothing');
});
test('the files that start it at login survive odd folder names', () => {
  const args = ['/opt/node', '/Users/A & B/100% "mine"/$HOME/cli.js', 'run'];
  assert.match(loginText.darwin(args), /<string>\/Users\/A &#38; B\/100% &#34;mine&#34;\/\$HOME\/cli\.js<\/string>/);
  assert.match(loginText.linux(args), /^ExecStart="\/opt\/node" "\/Users\/A & B\/100%% \\"mine\\"\/\$\$HOME\/cli\.js" "run"$/m);
});
