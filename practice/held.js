// A model file kept in this page's memory, for a browser with no room to store it: a private window
// or a full disk. A Blob would not do, since a private window keeps those within a limit too.
const PART = 64 * 1024 * 1024;

/** Reads like a Blob, as far as the model runner needs: size, slice and arrayBuffer. */
export class HeldFile {
  #parts = [];
  size = 0;
  constructor(url, bytes) { this.url = url; this.bytes = bytes; }

  /** Downloads what is missing. After a stop or a lost connection it goes on where it was. */
  async download(signal, progress = () => {}) {
    if (this.size === this.bytes) return;
    const r = await fetch(this.url, { signal, headers: this.size ? { Range: `bytes=${this.size}-` } : {} });
    if (!r.ok) throw new Error(`fetch: the server answered ${r.status}`);
    if (this.size && r.status !== 206) { this.#parts = []; this.size = 0; } // it sent the whole file again
    let told = 0;
    for (const reader = r.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      this.#add(value);
      if (Date.now() - told > 250) { told = Date.now(); progress(this.size); }
    }
    if (this.size !== this.bytes) throw new Error('fetch: the file came incomplete');
    progress(this.size);
  }
  #add(chunk) {
    if (this.size + chunk.length > this.bytes) throw new Error('the file is longer than it should be');
    for (let at = 0; at < chunk.length;) {
      const inPart = this.size % PART;
      if (!inPart) this.#parts[this.size / PART] ??= new Uint8Array(Math.min(PART, this.bytes - this.size));
      const some = chunk.subarray(at, at + PART - inPart);
      this.#parts[Math.floor(this.size / PART)].set(some, inPart);
      at += some.length; this.size += some.length;
    }
  }
  slice(start = 0, end = this.size) {
    const from = Math.min(start, this.size), to = Math.max(from, Math.min(end, this.size));
    return { size: to - from, arrayBuffer: async () => this.#copy(from, to) };
  }
  #copy(from, to) {
    const out = new Uint8Array(to - from);
    for (let at = from; at < to;) {
      const inPart = at % PART, some = this.#parts[Math.floor(at / PART)].subarray(inPart, inPart + to - at);
      out.set(some, at - from); at += some.length;
    }
    return out.buffer;
  }
}
