// Runs one program with fixed arguments (never through a shell) and returns its output.
import { spawn } from 'node:child_process';

export function run(cmd, args, { timeout = 15000, env, input, onLine, max = 2_000_000, signal } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false, timer;
    const finish = (code, extra) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out: out.trim(), err: (err + (extra || '')).trim() }); };
    let p;
    try { p = spawn(cmd, args, { env: env || process.env, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true, signal }); }
    catch (e) { return finish(127, e.message); }
    timer = setTimeout(() => { p.kill('SIGKILL'); finish(124, `no answer after ${Math.round(timeout / 1000)} s`); }, timeout);
    const lines = (chunk) => { if (onLine) for (const l of String(chunk).split(/[\r\n]+/)) if (l.trim()) onLine(l.trim()); };
    p.stdout.on('data', (d) => { if (out.length < max) out += d; lines(d); });
    p.stderr.on('data', (d) => { if (err.length < max) err += d; lines(d); });
    p.on('error', (e) => finish(e.code === 'ENOENT' ? 127 : 1, e.message));
    p.on('close', (code) => finish(code ?? 1));
    if (input) p.stdin.end(input);
  });
}
