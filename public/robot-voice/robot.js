// The robot voice: a person's voice as a ship's computer would play it. A narrow band like a radio's, a
// little overdrive, and under it the same words on one steady pitch. Plain arithmetic on the finished sound.
const SIZE = 1024;

/** In place: the Fourier transform of a frame whose length is a power of two. */
function fft(re, im, back) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = ((back ? 2 : -2) * Math.PI) / len, half = len / 2;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k);
      for (let i = k; i < n; i += len) {
        const j = i + half, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c;
        re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y;
      }
    }
  }
}

/** A second-order filter (the Audio EQ Cookbook's), in place. */
function filter(x, rate, kind, hertz, q, gain = 0) {
  const w = (2 * Math.PI * hertz) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q), A = 10 ** (gain / 40);
  const [b0, b1, b2, a0, a1, a2] = kind === "high" ? [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al]
    : kind === "low" ? [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al]
    : [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
}
const loud = (x) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length) || 1;

/**
 * `shift` moves the voice up or down: it has to come in slower by the same factor (the worker asks for that).
 * `pitch` is the steady one, in hertz, and `mix` how much of it is heard.
 */
export function robot(sound, rate, { shift = 1, pitch = 110, mix = 0.28 } = {}) {
  const n = Math.floor(sound.length / shift), voice = new Float32Array(n);
  for (let i = 0; i < n; i++) { const at = i * shift, k = Math.floor(at), f = at - k; voice[i] = sound[k] * (1 - f) + (sound[k + 1] ?? 0) * f; }
  // With every phase at zero, each frame is one click with the colour of the voice: a steady pitch of rate / hop.
  const hop = Math.round(rate / pitch), flat = new Float32Array(n), re = new Float64Array(SIZE), im = new Float64Array(SIZE);
  const win = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  for (let at = -SIZE / 2; at < n; at += hop) {
    for (let i = 0; i < SIZE; i++) { re[i] = (voice[at + i] ?? 0) * win[i]; im[i] = 0; }
    fft(re, im, false);
    // Turned half a frame, so that the click is in the middle of the window.
    for (let i = 0; i < SIZE; i++) { re[i] = Math.hypot(re[i], im[i]) * (i % 2 ? -1 : 1); im[i] = 0; }
    fft(re, im, true);
    for (let i = 0; i < SIZE; i++) if (at + i >= 0 && at + i < n) flat[at + i] += (re[i] / SIZE) * win[i];
  }
  const level = loud(voice) / loud(flat), out = voice.map((v, i) => v * (1 - mix) + flat[i] * level * mix);
  filter(out, rate, "high", 420, 0.54); filter(out, rate, "high", 420, 1.3);
  filter(out, rate, "peak", 1800, 0.8, 9);
  const drive = 0.35 / loud(out);
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * drive * 0.8);
  for (const q of [0.52, 0.71, 1.93]) filter(out, rate, "low", 3100, q);
  const top = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1, even = Math.min(0.95 / top, 0.16 / loud(out));
  return out.map((v) => v * even);
}
