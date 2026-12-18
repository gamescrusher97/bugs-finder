// Reads AndroidManifest.xml from an APK (binary XML) or an AAB (protobuf XML).
// Both give the same tree: { name, attrs: { name: string }, children: [] }

const RES_NAMES = {
  0x01010003: 'name', 0x01010006: 'permission', 0x0101000f: 'debuggable', 0x01010010: 'exported', 0x01010018: 'authorities',
  0x01010024: 'value', 0x0101020c: 'minSdkVersion', 0x0101021b: 'versionCode', 0x0101021c: 'versionName', 0x01010270: 'targetSdkVersion',
  0x01010271: 'maxSdkVersion', 0x01010272: 'testOnly', 0x01010280: 'allowBackup', 0x0101028e: 'required', 0x010104ea: 'extractNativeLibs',
  0x010104ec: 'usesCleartextTraffic', 0x01010599: 'foregroundServiceType',
};

export function parseBinaryXml(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint16(0, true) !== 0x0003) throw new Error('AndroidManifest.xml is not binary XML.');
  let strings = [], resIds = [], root = null;
  const stack = [];
  for (let p = v.getUint16(2, true); p + 8 <= b.length;) {
    const type = v.getUint16(p, true), head = v.getUint16(p + 2, true), size = v.getUint32(p + 4, true);
    if (size < 8) break;
    if (type === 0x0001) strings = stringPool(b, v, p);
    else if (type === 0x0180) { resIds = []; for (let i = p + head; i < p + size; i += 4) resIds.push(v.getUint32(i, true)); }
    else if (type === 0x0102) {
      const x = p + head, node = { name: strings[v.getUint32(x + 4, true)], attrs: {}, children: [] };
      const aStart = v.getUint16(x + 8, true), aSize = v.getUint16(x + 10, true), aCount = v.getUint16(x + 12, true);
      for (let i = 0; i < aCount; i++) {
        const a = x + aStart + i * aSize, ni = v.getUint32(a + 4, true), raw = v.getUint32(a + 8, true);
        const key = strings[ni] || RES_NAMES[resIds[ni]] || `0x${(resIds[ni] || 0).toString(16)}`;
        node.attrs[key] = raw !== 0xffffffff ? strings[raw] : typed(v.getUint8(a + 15), v.getUint32(a + 16, true), strings);
      }
      if (stack.length) stack[stack.length - 1].children.push(node); else root = node;
      stack.push(node);
    } else if (type === 0x0103) stack.pop();
    p += size;
  }
  if (!root) throw new Error('AndroidManifest.xml is empty.');
  return root;
}

function typed(t, d, strings) {
  if (t === 0x03) return strings[d];
  if (t === 0x12) return d ? 'true' : 'false';
  if (t === 0x01) return `@0x${d.toString(16)}`;
  return String(d | 0);
}

function stringPool(b, v, p) {
  const count = v.getUint32(p + 8, true), utf8 = (v.getUint32(p + 16, true) & 0x100) !== 0;
  const start = p + v.getUint32(p + 20, true), index = p + v.getUint16(p + 2, true);
  const d8 = new TextDecoder(), d16 = new TextDecoder('utf-16le'), out = [];
  for (let i = 0; i < count; i++) {
    let o = start + v.getUint32(index + i * 4, true);
    if (utf8) {
      o += b[o] & 0x80 ? 2 : 1;                       // length in characters, not needed
      let n = b[o++]; if (n & 0x80) n = ((n & 0x7f) << 8) | b[o++];
      out.push(d8.decode(b.subarray(o, o + n)));
    } else {
      let n = v.getUint16(o, true); o += 2;
      if (n & 0x8000) { n = ((n & 0x7fff) << 16) | v.getUint16(o, true); o += 2; }
      out.push(d16.decode(b.subarray(o, o + n * 2)));
    }
  }
  return out;
}

// Protobuf fields of one message: { fieldNumber: [values] }. Only the wire types used by aapt2 are needed.
function fields(b) {
  const out = {};
  let p = 0;
  const varint = () => { let r = 0, m = 1, x; do { x = b[p++]; r += (x & 0x7f) * m; m *= 128; } while (x & 0x80); return r; };
  while (p < b.length) {
    const tag = varint(), f = Math.floor(tag / 8), w = tag % 8;
    let val;
    if (w === 0) val = varint();
    else if (w === 2) { const n = varint(); val = b.subarray(p, p + n); p += n; }
    else if (w === 5) { val = b.subarray(p, p + 4); p += 4; }
    else if (w === 1) { val = b.subarray(p, p + 8); p += 8; }
    else throw new Error('AndroidManifest.xml could not be read (bad protobuf).');
    (out[f] ||= []).push(val);
  }
  return out;
}

export function parseProtoXml(b) {
  const d = new TextDecoder(), str = x => (x ? d.decode(x[0]) : '');
  const element = bytes => {
    const e = fields(bytes), node = { name: str(e[3]), attrs: {}, children: [] };
    for (const a of e[4] || []) {
      const f = fields(a), id = f[5] ? f[5][0] : 0;
      node.attrs[str(f[2]) || RES_NAMES[id] || `0x${id.toString(16)}`] = str(f[3]);
    }
    for (const c of e[5] || []) { const n = fields(c); if (n[1]) node.children.push(element(n[1][0])); }
    return node;
  };
  const top = fields(b);
  if (!top[1]) throw new Error('AndroidManifest.xml is empty.');
  return element(top[1][0]);
}

export const childrenOf = (node, name) => (node ? node.children.filter(c => c.name === name) : []);
