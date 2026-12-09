import { inflateSync } from 'fflate';
import { fail, require } from './base';

export const LIMITS = { maxFileBytes: 128 * 1024 ** 2, maxTotalBytes: 512 * 1024 ** 2, maxEntries: 2048 } as const;
const ALLOWED_FIXED = new Set(['manifest.json', 'device.json', 'validation.json', 'sources.json', 'thumbnail.png']);

/**
 * Reads an ISS package ZIP. The archive is untrusted: nothing is written anywhere, every limit is checked against BOTH the
 * declared and the actual size (zip bombs), and anything that is not on the allow-list is refused.
 */
export function readPackageZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // end of central directory
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  require(eocd >= 0, 'ZIP_INVALID', 'Không phải file ZIP hợp lệ (không thấy bảng thư mục trung tâm)');
  const diskNo = dv.getUint16(eocd + 4, true), total = dv.getUint16(eocd + 10, true), cdSize = dv.getUint32(eocd + 12, true), cdOff = dv.getUint32(eocd + 16, true);
  require(diskNo === 0 && total !== 0xffff && cdSize !== 0xffffffff && cdOff !== 0xffffffff, 'ZIP_UNSUPPORTED', 'ZIP nhiều đĩa hoặc ZIP64 không được hỗ trợ');
  require(total > 0 && total <= LIMITS.maxEntries, 'ZIP_ENTRIES', `Số mục trong ZIP không hợp lệ (${total}; tối đa ${LIMITS.maxEntries})`);
  require(cdOff + cdSize <= eocd, 'ZIP_INVALID', 'Bảng thư mục trung tâm của ZIP bị hỏng');
  const entries: { name: string; method: number; compSize: number; size: number; local: number }[] = [];
  let p = cdOff, declaredTotal = 0;
  for (let n = 0; n < total; n++) {
    require(p + 46 <= bytes.length && dv.getUint32(p, true) === 0x02014b50, 'ZIP_INVALID', 'Mục thư mục trung tâm của ZIP bị hỏng');
    const madeBy = dv.getUint16(p + 4, true), flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true), nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const extAttr = dv.getUint32(p + 38, true), local = dv.getUint32(p + 42, true);
    const name = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const parts = name.split('/');
    require(!name.endsWith('/') && !name.startsWith('/') && !name.includes('\\') && !name.includes(':') && !name.includes('\0') && parts.every((x) => x !== '' && x !== '.' && x !== '..'), 'ZIP_UNSAFE_PATH', `Đường dẫn không an toàn trong ZIP: ${name}`, name);
    require(!entries.some((e) => e.name === name), 'ZIP_DUPLICATE', `Mục trùng tên trong ZIP: ${name}`, name);
    require((flags & 0x1) === 0, 'ZIP_ENCRYPTED', `ZIP có mục được mã hoá: ${name}`, name);
    require((madeBy >> 8) !== 3 || ((extAttr >>> 16) & 0o170000) !== 0o120000, 'ZIP_SYMLINK', `ZIP chứa liên kết tượng trưng (symlink): ${name}`, name);
    require(method === 0 || method === 8, 'ZIP_METHOD', `Phương thức nén không được hỗ trợ (${method}): ${name}`, name);
    require(size <= LIMITS.maxFileBytes, 'ZIP_TOO_LARGE', `File quá lớn (> 128 MiB): ${name}`, name);
    require(ALLOWED_FIXED.has(name) || /^models\/[A-Za-z0-9_.-]+\.glb$/.test(name), 'ZIP_UNSUPPORTED_FILE', `File không được hỗ trợ trong gói: ${name}`, name);
    declaredTotal += size; require(declaredTotal <= LIMITS.maxTotalBytes, 'ZIP_TOO_LARGE', 'Tổng dung lượng giải nén vượt 512 MiB');
    entries.push({ name, method, compSize, size, local });
  }
  const out = new Map<string, Uint8Array>();
  for (const e of entries) {
    require(e.local + 30 <= bytes.length && dv.getUint32(e.local, true) === 0x04034b50, 'ZIP_INVALID', `Header cục bộ bị hỏng: ${e.name}`, e.name);
    const start = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
    require(start + e.compSize <= bytes.length, 'ZIP_INVALID', `Dữ liệu bị cắt: ${e.name}`, e.name);
    const raw = bytes.subarray(start, start + e.compSize);
    let data: Uint8Array;
    if (e.method === 0) data = raw;
    else {
      // output buffer is bounded by the declared size (+1 byte to notice an entry that lies about its size)
      try { data = inflateSync(raw, { out: new Uint8Array(e.size + 1) }); } catch { return fail('ZIP_INVALID', `Không giải nén được: ${e.name}`, e.name); }
      if (data.length === e.size + 1) fail('ZIP_BOMB', `Kích thước giải nén vượt khai báo: ${e.name}`, e.name);
    }
    require(data.length === e.size, 'ZIP_INVALID', `Kích thước giải nén không khớp khai báo: ${e.name}`, e.name);
    out.set(e.name, new Uint8Array(data));
  }
  return out;
}
