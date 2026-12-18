// Finds how the file is signed and reads the signing certificate (DER bytes). It does not verify the signature.
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const SCHEMES = { 0x7109871a: 'v2', 0xf05368c0: 'v3', 0x1b93ad61: 'v3.1' };

export async function readSigning(zip, reader) {
  const schemes = [];
  let cert = null;

  // v2 and v3: the signing block sits right before the ZIP directory.
  if (zip.cdOffset > 32) {
    const foot = await reader.read(zip.cdOffset - 24, 24);
    if (new TextDecoder().decode(foot.subarray(8)) === 'APK Sig Block 42') {
      const size = u32(foot, 0), block = await reader.read(zip.cdOffset - size, size - 24);
      for (let p = 0; p + 12 <= block.length;) {
        const len = u32(block, p), scheme = SCHEMES[u32(block, p + 8)];
        if (scheme) {
          schemes.push(scheme);
          // signers > signer > signed data > digests, certificates > certificate (each with a 4-byte length)
          let q = p + 12 + 4 + 4 + 4;
          q += 4 + u32(block, q);                // skip digests
          const n = u32(block, q + 4);
          cert ||= block.slice(q + 8, q + 8 + n);
        }
        p += 8 + len;
      }
    }
  }

  // v1 (the only one an AAB uses): a PKCS#7 file in META-INF.
  const v1 = [...zip.entries.values()].find(e => /^META-INF\/[^/]+\.(RSA|EC|DSA)$/i.test(e.name));
  if (v1) { schemes.unshift('v1'); cert ||= pkcs7Cert(await zip.bytes(v1)); }

  return { schemes, cert, debug: !!cert && new TextDecoder('latin1').decode(cert).includes('Android Debug') };
}

function der(b, p) {
  let n = b[p + 1], start = p + 2;
  if (n & 0x80) { const k = n & 0x7f; n = 0; for (let i = 0; i < k; i++) n = n * 256 + b[start++]; }
  return { tag: b[p], start, end: start + n };
}

function pkcs7Cert(b) {
  const content = der(b, der(b, der(b, 0).start).end);         // ContentInfo > OID, then [0]
  let p = der(b, content.start).start;                         // SignedData
  for (let i = 0; i < 3; i++) p = der(b, p).end;               // version, digest algorithms, content
  const certs = der(b, p);
  return certs.tag === 0xa0 ? b.slice(certs.start, der(b, certs.start).end) : null;
}
