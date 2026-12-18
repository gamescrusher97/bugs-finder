// Reads the string table and the list of classes defined in a classes.dex file.
export function readDex(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 0x70 || v.getUint32(0, true) !== 0x0a786564) return { strings: [], classes: [] }; // "dex\n"
  const d = new TextDecoder(), strings = [], classes = [];
  const nStr = v.getUint32(0x38, true), oStr = v.getUint32(0x3c, true);
  for (let i = 0; i < nStr; i++) {
    let p = v.getUint32(oStr + i * 4, true);
    while (b[p++] & 0x80);                       // length in characters, not needed
    strings.push(d.decode(b.subarray(p, b.indexOf(0, p))));
  }
  const oType = v.getUint32(0x44, true), nCls = v.getUint32(0x60, true), oCls = v.getUint32(0x64, true);
  for (let i = 0; i < nCls; i++) {
    const s = strings[v.getUint32(oType + v.getUint32(oCls + i * 32, true) * 4, true)];
    classes.push(s.slice(1, -1).replaceAll('/', '.'));   // Lcom/a/B; -> com.a.B
  }
  return { strings, classes };
}
