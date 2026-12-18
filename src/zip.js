// Minimal ZIP reader. Works in Node 18+ and in browsers, no dependencies.
// `reader` is { size, read(offset, length) -> Promise<Uint8Array> }, so large files are never loaded as a whole.

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export async function openZip(reader) {
  const tailLen = Math.min(reader.size, 65557);
  const tail = await reader.read(reader.size - tailLen, tailLen);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) { e = i; break; }
  }
  if (e < 0) throw new Error('This is not an APK or AAB file (no ZIP directory found).');
  const count = u16(tail, e + 10), cdSize = u32(tail, e + 12), cdOffset = u32(tail, e + 16);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('ZIP64 files are not supported.');

  const cd = await reader.read(cdOffset, cdSize), dec = new TextDecoder();
  const entries = new Map();
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > cd.length || u32(cd, p) !== 0x02014b50) throw new Error('The ZIP directory is damaged.');
    const n = u16(cd, p + 28), x = u16(cd, p + 30), c = u16(cd, p + 32);
    const name = dec.decode(cd.subarray(p + 46, p + 46 + n));
    entries.set(name, { name, method: u16(cd, p + 10), crc: u32(cd, p + 16), csize: u32(cd, p + 20), size: u32(cd, p + 24), offset: u32(cd, p + 42) });
    p += 46 + n + x + c;
  }

  async function dataOffset(entry) {
    const h = await reader.read(entry.offset, 30);
    return entry.offset + 30 + u16(h, 26) + u16(h, 28);
  }

  // Uncompressed bytes of an entry; with `limit`, only the first `limit` bytes.
  async function bytes(entry, limit = Infinity) {
    if (Math.min(entry.size, limit) > 512 * 1024 * 1024) throw new Error(`${entry.name} is too large to check.`);
    const start = await dataOffset(entry);
    if (entry.method === 0) return reader.read(start, Math.min(entry.csize, limit));
    if (entry.method !== 8) throw new Error(`Unknown compression in ${entry.name}`);
    return inflate(reader, start, entry.csize, Math.min(entry.size, limit));
  }

  return { entries, cdOffset, dataOffset, bytes };
}

async function inflate(reader, start, csize, want) {
  const STEP = 1 << 20;
  let pos = 0;
  const source = new ReadableStream({
    async pull(c) {
      if (pos >= csize) { c.close(); return; }
      const n = Math.min(STEP, csize - pos);
      c.enqueue(await reader.read(start + pos, n));
      pos += n;
    },
  });
  const r = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const out = new Uint8Array(want);
  let len = 0;
  while (len < want) {
    const { done, value } = await r.read();
    if (done) break;
    const part = value.subarray(0, want - len);
    out.set(part, len);
    len += part.length;
  }
  r.cancel().catch(() => {});
  return out.subarray(0, len);
}
