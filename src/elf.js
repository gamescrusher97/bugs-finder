// Smallest alignment of the loadable segments of a 64-bit ELF library (0 when it is not one).
// `b` only needs the start of the file: the program headers come right after the ELF header.
export function loadAlignment(b) {
  if (b.length < 64 || b[0] !== 0x7f || b[1] !== 0x45 || b[2] !== 0x4c || b[3] !== 0x46 || b[4] !== 2) return 0;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const off = Number(v.getBigUint64(0x20, true)), size = v.getUint16(0x36, true), n = v.getUint16(0x38, true);
  let min = Infinity;
  for (let i = 0; i < n; i++) {
    const p = off + i * size;
    if (p + 56 > b.length) break;
    if (v.getUint32(p, true) === 1) min = Math.min(min, Number(v.getBigUint64(p + 0x30, true)));
  }
  return min === Infinity ? 0 : min;
}
