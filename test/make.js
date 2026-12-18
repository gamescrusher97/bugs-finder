// Builds small AAB files for the tests, so no real app has to be stored in this repository.
import { deflateRawSync, crc32 } from 'node:zlib';

const buf = x => (typeof x === 'string' ? Buffer.from(x) : x);
const le = (n, size) => { const b = Buffer.alloc(size); b.writeUIntLE(n, 0, size); return b; };

export const reader = b => ({ size: b.length, read: async (o, n) => new Uint8Array(b.subarray(o, o + n)) });

function zip(files, stored) {
  const parts = [], dir = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = buf(content), data = stored ? raw : deflateRawSync(raw), n = Buffer.from(name);
    const common = Buffer.concat([le(stored ? 0 : 8, 2), le(0, 4), le(crc32(raw), 4), le(data.length, 4), le(raw.length, 4), le(n.length, 2), le(0, 2)]);
    const local = Buffer.concat([le(0x04034b50, 4), le(20, 2), le(0, 2), common, n, data]);
    dir.push(Buffer.concat([le(0x02014b50, 4), le(20, 2), le(20, 2), le(0, 2), common, le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(offset, 4), n]));
    parts.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(dir);
  return Buffer.concat([...parts, cd, le(0x06054b50, 4), le(0, 4), le(dir.length, 2), le(dir.length, 2), le(cd.length, 4), le(offset, 4), le(0, 2)]);
}

// Protobuf XML, the manifest format inside an AAB.
const varint = n => { const o = []; while (n > 127) { o.push((n & 127) | 128); n >>>= 7; } o.push(n); return Buffer.from(o); };
const field = (f, data) => { const d = buf(data); return Buffer.concat([varint(f * 8 + 2), varint(d.length), d]); };
const node = (name, attrs = {}, children = []) => field(1, Buffer.concat([field(3, name), ...Object.entries(attrs).map(([k, v]) => field(4, Buffer.concat([field(2, k), field(3, v)]))), ...children.map(c => field(5, c))]));

export function aab(a) {
  const { tag: _, ...none } = {};
  const component = ({ tag, filter, ...attrs }) => node(tag, { ...none, ...attrs }, filter ? [node('intent-filter', {}, Object.entries(filter).map(([t, name]) => node(t, { name })))] : []);
  const manifest = node('manifest', a.attrs, [
    node('uses-sdk', { minSdkVersion: String(a.minSdk), targetSdkVersion: String(a.targetSdk) }),
    ...a.permissions.map(name => node('uses-permission', { name })),
    node('application', a.app, [...a.components.map(component), ...Object.entries(a.meta).map(([name, value]) => node('meta-data', { name, value }))]),
  ]);
  const files = { 'base/manifest/AndroidManifest.xml': manifest };
  for (const [k, v] of Object.entries(a.files)) files[`base/${k}`] = v;
  if (a.signer) files['META-INF/KEY.RSA'] = pkcs7(a.signer);
  return zip(files, a.stored);
}

// Just enough of a PKCS#7 file to hold one "certificate" with a name in it.
const der = (tag, ...c) => { const d = Buffer.concat(c.map(buf)); return Buffer.concat([Buffer.from(d.length < 128 ? [tag, d.length] : [tag, 0x82, d.length >> 8, d.length & 255]), d]); };
const pkcs7 = name => der(0x30, der(6, 'oid'), der(0xa0, der(0x30, der(2, '\x01'), der(0x31), der(0x30), der(0xa0, der(0x30, der(0x0c, name))))));

// A dex file with only a string table, a type table and class definitions.
export function dex(classes, extra = []) {
  const strings = [...classes.map(c => `L${c.replaceAll('.', '/')};`), ...extra], n = strings.length, c = classes.length;
  const oStr = 0x70, oType = oStr + n * 4, oCls = oType + c * 4;
  let p = oCls + c * 32;
  const data = [], at = [];
  for (const s of strings) { const d = Buffer.concat([varint(s.length), Buffer.from(s), Buffer.from([0])]); at.push(p); p += d.length; data.push(d); }
  const h = Buffer.alloc(0x70);
  h.write('dex\n039\0', 0, 'latin1');
  for (const [o, v] of [[0x38, n], [0x3c, oStr], [0x40, c], [0x44, oType], [0x60, c], [0x64, oCls]]) h.writeUInt32LE(v, o);
  return Buffer.concat([h, ...at.map(x => le(x, 4)), ...classes.map((_, i) => le(i, 4)), ...classes.map((_, i) => Buffer.concat([le(i, 4), Buffer.alloc(28)])), ...data]);
}

// A 64-bit ELF header with one loadable segment.
export function elf(align) {
  const b = Buffer.alloc(120);
  b.write('\x7fELF\x02\x01', 0, 'latin1');
  b.writeBigUInt64LE(64n, 0x20); b.writeUInt16LE(56, 0x36); b.writeUInt16LE(1, 0x38);
  b.writeUInt32LE(1, 64); b.writeBigUInt64LE(BigInt(align), 64 + 0x30);
  return b;
}
