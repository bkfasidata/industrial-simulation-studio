// Low-level, dependency-free helpers: strict JSON, SHA-256, GLB header check, error type.

export class PackageError extends Error {
  constructor(readonly code: string, message: string, readonly path?: string) { super(message); this.name = 'PackageError'; }
}
export const fail = (code: string, message: string, path?: string): never => { throw new PackageError(code, message, path); };
export const require = (test: unknown, code: string, message: string, path?: string): void => { if (!test) fail(code, message, path); };

// ---------- strict JSON: rejects duplicate keys, NaN/Infinity and numbers that overflow ----------
export function parseStrictJson(text: string, what = 'JSON'): unknown {
  let i = 0;
  const err = (m: string): never => fail('JSON_INVALID', `${what}: ${m} (vị trí ${i})`);
  const ws = () => { while (i < text.length && ' \t\n\r'.includes(text[i]!)) i++; };
  const value = (): unknown => {
    ws(); const c = text[i];
    if (c === '{') {
      i++; const o: Record<string, unknown> = {}; ws();
      if (text[i] === '}') { i++; return o; }
      for (;;) {
        ws(); if (text[i] !== '"') err('khoá phải là chuỗi'); const k = str(); ws();
        if (text[i] !== ':') err('thiếu dấu ":"'); i++;
        if (Object.prototype.hasOwnProperty.call(o, k)) fail('JSON_DUPLICATE_KEY', `${what}: khoá JSON bị trùng: "${k}"`);
        Object.defineProperty(o, k, { value: value(), enumerable: true, writable: true, configurable: true }); ws();
        if (text[i] === ',') { i++; continue; } if (text[i] === '}') { i++; return o; } err('mong đợi "," hoặc "}"');
      }
    }
    if (c === '[') {
      i++; const a: unknown[] = []; ws(); if (text[i] === ']') { i++; return a; }
      for (;;) { a.push(value()); ws(); if (text[i] === ',') { i++; continue; } if (text[i] === ']') { i++; return a; } err('mong đợi "," hoặc "]"'); }
    }
    if (c === '"') return str();
    if (text.startsWith('true', i)) { i += 4; return true; } if (text.startsWith('false', i)) { i += 5; return false; } if (text.startsWith('null', i)) { i += 4; return null; }
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 64));
    if (!m) return err('giá trị không hợp lệ (NaN/Infinity không được phép)');
    i += m[0].length; const n = Number(m[0]); if (!Number.isFinite(n)) fail('JSON_NONFINITE', `${what}: số không hữu hạn: ${m[0]}`); return n;
  };
  const str = (): string => {
    const start = i; i++;
    while (i < text.length && text[i] !== '"') { if (text[i] === '\\') i++; i++; }
    if (i >= text.length) err('chuỗi chưa đóng'); i++;
    try { return JSON.parse(text.slice(start, i)) as string; } catch { return err('chuỗi không hợp lệ'); }
  };
  const v = value(); ws(); if (i !== text.length) err('còn dữ liệu sau giá trị JSON'); return v;
}

// ---------- SHA-256 (synchronous: works in browsers over plain http and in Node alike) ----------
const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256Hex(data: Uint8Array): string {
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = data.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6); padded.set(data); padded[len] = 0x80;
  const dv = new DataView(padded.buffer); dv.setUint32(padded.length - 8, Math.floor((len * 8) / 0x100000000)); dv.setUint32(padded.length - 4, (len * 8) >>> 0);
  const w = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(off + t * 4);
    for (let t = 16; t < 64; t++) { const a = w[t - 15]!, b = w[t - 2]!; w[t] = (((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10)) + w[t - 7]! + (((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)) + w[t - 16]! | 0; }
    let [a, b, c, d, e, f, g, h] = [H[0]!, H[1]!, H[2]!, H[3]!, H[4]!, H[5]!, H[6]!, H[7]!];
    for (let t = 0; t < 64; t++) {
      const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[t]! + w[t]!) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0]! + a) | 0; H[1] = (H[1]! + b) | 0; H[2] = (H[2]! + c) | 0; H[3] = (H[3]! + d) | 0; H[4] = (H[4]! + e) | 0; H[5] = (H[5]! + f) | 0; H[6] = (H[6]! + g) | 0; H[7] = (H[7]! + h) | 0;
  }
  return [...H].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

// ---------- GLB 2.0, self-contained ----------
export function validateGlb(b: Uint8Array, name: string): void {
  const need = (t: unknown, m: string) => { if (!t) fail('GLB_INVALID', `${name}: ${m}`); };
  need(b.length >= 20, 'GLB quá ngắn');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  need(dv.getUint32(0, true) === 0x46546c67 && dv.getUint32(4, true) === 2 && dv.getUint32(8, true) === b.length, 'header GLB không hợp lệ');
  const n = dv.getUint32(12, true); need(dv.getUint32(16, true) === 0x4e4f534a && n % 4 === 0 && 20 + n <= b.length, 'chunk JSON của GLB không hợp lệ');
  let g: { asset?: { version?: string }; meshes?: unknown[]; buffers?: { uri?: string }[]; images?: { uri?: string }[] };
  try { g = parseStrictJson(new TextDecoder().decode(b.subarray(20, 20 + n)), `${name} (JSON của GLB)`) as typeof g; } catch (e) { return fail('GLB_INVALID', `${name}: ${(e as Error).message}`); }
  need(g.asset?.version === '2.0' && (g.meshes?.length ?? 0) > 0, 'cần glTF 2.0 có mesh');
  need([...(g.buffers ?? []), ...(g.images ?? [])].every((v) => v.uri === undefined), 'GLB không được tham chiếu tài nguyên ngoài');
  let off = 20 + n;
  while (off < b.length) { need(off + 8 <= b.length, 'chunk GLB bị cắt'); const size = dv.getUint32(off, true); need(size % 4 === 0 && off + 8 + size <= b.length, 'độ dài chunk GLB không hợp lệ'); off += 8 + size; }
  need(off === b.length, 'độ dài GLB không hợp lệ');
}
