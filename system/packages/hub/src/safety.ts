/**
 * Untrusted-input helpers (pure): content sniffing by bytes (never by extension), archive path safety,
 * and a bounded zip reader that refuses traversal, absolute paths, drive letters, device names, symlinks,
 * encrypted or zip64 archives, and anything beyond the size / file-count caps.
 */
import { inflateSync } from 'fflate';
import { crc16Xmodem, FWSC, lfsrCipher } from './fwsc';

// ---------------------------------------------------------------------------------------------
// Content sniffing
// ---------------------------------------------------------------------------------------------

export type ContentType =
  | 'fwsc' | 'flash-image' | 'elf' | 'zip' | 'gzip' | 'pdf' | 'png' | 'jpeg' | 'gif' | 'webp' | 'html' | 'text' | 'bin';

export interface Sniffed {
  type: ContentType;
  /** Short human description of what was recognised. */
  detail: string;
  /** ELF facts when type is `elf`. */
  elf?: { bits: 32 | 64; endianness: 'little' | 'big'; machine: number; kind: number };
}

const startsWith = (b: Uint8Array, sig: number[], at = 0): boolean => sig.every((v, i) => b[at + i] === v);

/** True when the bytes carry a valid `.fwsc` header (markers removed, header deciphered, CRC + chip name checked). */
export function looksLikeFwsc(bytes: Uint8Array): boolean {
  if (bytes.length < FWSC.MIN_PACKAGE) return false;
  const head = new Uint8Array(FWSC.HEADER_SIZE);
  head.set(bytes.subarray(0, FWSC.BLOCK), 0);
  head.set(bytes.subarray(FWSC.BLOCK + 1, FWSC.BLOCK + 1 + (FWSC.HEADER_SIZE - FWSC.BLOCK)), FWSC.BLOCK);
  lfsrCipher(head, 0, FWSC.HEADER_SIZE, FWSC.KEY_HEADER);
  if (crc16Xmodem(head, 2, FWSC.HEADER_SIZE - 2) !== (head[0] | (head[1] << 8))) return false;
  return String.fromCharCode(...head.subarray(16, 16 + FWSC.CHIP.length)) === FWSC.CHIP && head[16 + FWSC.CHIP.length] === 0;
}

/** True when the bytes start with a valid (ciphered) JieLi flash header — a raw flash.bin or a chip dump. */
export function looksLikeFlashImage(bytes: Uint8Array): boolean {
  if (bytes.length < 4096) return false;
  const head = bytes.slice(0, 32);
  lfsrCipher(head, 0, 32, FWSC.KEY_HEADER);
  return crc16Xmodem(head, 2, 30) === (head[0] | (head[1] << 8)) && !(head[0] === 0 && head[1] === 0 && head.every((v) => v === 0));
}

export function sniffContent(bytes: Uint8Array): Sniffed {
  if (looksLikeFwsc(bytes)) return { type: 'fwsc', detail: 'FM-1 update package (.fwsc: JieLi UFW container, chip AC791N)' };
  if (startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46]) && bytes.length >= 20) {
    const bits = bytes[4] === 2 ? 64 : 32;
    const little = bytes[5] !== 2;
    const rd = (o: number): number => (little ? bytes[o] | (bytes[o + 1] << 8) : (bytes[o] << 8) | bytes[o + 1]);
    const machine = rd(18);
    return { type: 'elf', detail: `ELF${bits} ${little ? 'little' : 'big'}-endian, e_machine ${machine}${machine === 241 ? ' (JieLi pi32v2)' : ''}`, elf: { bits, endianness: little ? 'little' : 'big', machine, kind: rd(16) } };
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return { type: 'zip', detail: 'ZIP archive' };
  if (startsWith(bytes, [0x1f, 0x8b])) return { type: 'gzip', detail: 'gzip stream' };
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { type: 'pdf', detail: 'PDF document' };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { type: 'png', detail: 'PNG image' };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { type: 'jpeg', detail: 'JPEG image' };
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return { type: 'gif', detail: 'GIF image' };
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { type: 'webp', detail: 'WebP image' };
  if (looksLikeFlashImage(bytes)) {
    return { type: 'flash-image', detail: bytes.length === 0x100000 ? 'JieLi flash image, 1 MiB (full chip dump)' : `JieLi flash image, ${bytes.length} bytes` };
  }
  // Text: no NULs and almost only printable / whitespace bytes in the first 4 KiB.
  const n = Math.min(bytes.length, 4096);
  if (n > 0) {
    let odd = 0;
    for (let i = 0; i < n; i++) {
      const c = bytes[i];
      if (c === 0) { odd = n; break; }
      if (c < 9 || (c > 13 && c < 32)) odd++;
    }
    if (odd / n < 0.02) {
      const head = String.fromCharCode(...bytes.subarray(0, Math.min(n, 256))).trimStart().toLowerCase();
      if (head.startsWith('<!doctype html') || head.startsWith('<html')) return { type: 'html', detail: 'HTML document' };
      return { type: 'text', detail: 'Text' };
    }
  }
  return { type: 'bin', detail: 'Unrecognised binary data' };
}

// ---------------------------------------------------------------------------------------------
// Archive path safety
// ---------------------------------------------------------------------------------------------

const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;

/** Why an archive member path must not be extracted, or null when it is safe. Paths use `/` or `\`. */
export function unsafePathReason(name: string): string | null {
  if (typeof name !== 'string' || name.length === 0) return 'empty path';
  if (name.length > 400) return 'path too long';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'control character in path';
  if (/^[\\/]/.test(name)) return 'absolute path';
  if (/^[A-Za-z]:/.test(name)) return 'drive letter';
  const parts = name.split(/[\\/]+/);
  if (parts[parts.length - 1] === '') parts.pop(); // directory entry
  if (parts.length === 0) return 'empty path';
  if (parts.length > 40) return 'path too deep';
  for (const p of parts) {
    if (p === '..') return 'parent traversal (..)';
    if (p === '.' || p === '') return 'empty or "." segment';
    if (/[<>:"|?*]/.test(p)) return 'reserved character in name';
    if (/[. ]$/.test(p)) return 'name ends with a dot or space';
    if (DEVICE_NAME.test(p)) return 'Windows device name';
    if (p.length > 200) return 'name too long';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Zip reader
// ---------------------------------------------------------------------------------------------

export type ArchiveErrorCode = 'not_a_zip' | 'zip64_unsupported' | 'encrypted_archive' | 'unsafe_archive' | 'archive_too_large' | 'too_many_files' | 'corrupt_archive' | 'unsupported_compression';

export class ArchiveError extends Error {
  readonly code: ArchiveErrorCode;
  readonly entries?: Array<{ name: string; reason: string }>;
  constructor(code: ArchiveErrorCode, message: string, entries?: Array<{ name: string; reason: string }>) {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
    this.entries = entries;
  }
}

export interface ZipEntry {
  name: string;
  directory: boolean;
  symlink: boolean;
  encrypted: boolean;
  method: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

export interface ArchiveLimits {
  maxFiles: number;
  maxTotalBytes: number;
  maxFileBytes: number;
}
export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = { maxFiles: 20000, maxTotalBytes: 512 * 1024 * 1024, maxFileBytes: 128 * 1024 * 1024 };

const r16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const r32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

function decodeName(b: Uint8Array, utf8: boolean): string {
  if (utf8) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* fall through to byte-wise */ }
  }
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  // Many tools write UTF-8 names without setting the flag.
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return s; }
}

/** Read the central directory. Throws ArchiveError; never touches member data. */
export function listZip(bytes: Uint8Array): ZipEntry[] {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22) throw new ArchiveError('not_a_zip', 'Not a ZIP archive (too short).');
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (r32(bytes, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ArchiveError('not_a_zip', 'Not a ZIP archive (no end-of-central-directory record).');
  const count = r16(bytes, eocd + 10);
  const cdSize = r32(bytes, eocd + 12);
  const cdOffset = r32(bytes, eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ArchiveError('zip64_unsupported', 'ZIP64 archives are not supported.');
  if (cdOffset + cdSize > eocd) throw new ArchiveError('corrupt_archive', 'ZIP central directory lies outside the file.');
  const out: ZipEntry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || r32(bytes, p) !== 0x02014b50) throw new ArchiveError('corrupt_archive', `ZIP central directory entry ${i} is damaged.`);
    const madeBy = r16(bytes, p + 4);
    const flags = r16(bytes, p + 8);
    const nameLen = r16(bytes, p + 28);
    const extraLen = r16(bytes, p + 30);
    const commentLen = r16(bytes, p + 32);
    const external = r32(bytes, p + 38);
    if (p + 46 + nameLen > bytes.length) throw new ArchiveError('corrupt_archive', `ZIP central directory entry ${i} is truncated.`);
    const name = decodeName(bytes.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0);
    const unixMode = madeBy >> 8 === 3 ? external >>> 16 : 0;
    const compressedSize = r32(bytes, p + 20);
    const size = r32(bytes, p + 24);
    if (compressedSize === 0xffffffff || size === 0xffffffff) throw new ArchiveError('zip64_unsupported', 'ZIP64 archives are not supported.');
    out.push({
      name,
      directory: /[\\/]$/.test(name) || (external & 0x10) !== 0 || (unixMode & 0o170000) === 0o040000,
      symlink: (unixMode & 0o170000) === 0o120000,
      encrypted: (flags & 1) !== 0,
      method: r16(bytes, p + 10),
      compressedSize,
      size,
      localHeaderOffset: r32(bytes, p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/**
 * Validate every member before anything is extracted. One unsafe member rejects the whole archive.
 * Returns the files to extract with normalised forward-slash paths.
 */
export function validateArchive(entries: readonly ZipEntry[], limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Array<ZipEntry & { path: string }> {
  const bad: Array<{ name: string; reason: string }> = [];
  const files: Array<ZipEntry & { path: string }> = [];
  const seen = new Set<string>();
  let total = 0;
  for (const e of entries) {
    const reason = unsafePathReason(e.name) ?? (e.symlink ? 'symbolic link' : null);
    if (reason) { bad.push({ name: e.name.slice(0, 200), reason }); continue; }
    if (e.encrypted) throw new ArchiveError('encrypted_archive', `Archive member "${e.name}" is encrypted.`);
    if (e.directory) continue;
    if (e.method !== 0 && e.method !== 8) throw new ArchiveError('unsupported_compression', `Archive member "${e.name}" uses unsupported compression method ${e.method}.`);
    const path = e.name.split(/[\\/]+/).join('/');
    const key = path.toLowerCase();
    if (seen.has(key)) { bad.push({ name: e.name.slice(0, 200), reason: 'duplicate path (case-insensitive)' }); continue; }
    seen.add(key);
    if (e.size > limits.maxFileBytes) throw new ArchiveError('archive_too_large', `Archive member "${e.name}" is ${e.size} bytes; the limit per file is ${limits.maxFileBytes}.`);
    total += e.size;
    if (total > limits.maxTotalBytes) throw new ArchiveError('archive_too_large', `Archive expands to more than ${limits.maxTotalBytes} bytes.`);
    files.push({ ...e, path });
    if (files.length > limits.maxFiles) throw new ArchiveError('too_many_files', `Archive has more than ${limits.maxFiles} files.`);
  }
  if (bad.length) {
    throw new ArchiveError('unsafe_archive', `Archive rejected: ${bad.length} unsafe member(s), e.g. "${bad[0].name}" (${bad[0].reason}). Nothing was extracted.`, bad.slice(0, 20));
  }
  return files;
}

/** Inflate one validated member. Output is bounded by the declared size; a member that inflates past it is an error. */
export function readZipEntry(bytes: Uint8Array, e: ZipEntry): Uint8Array {
  const p = e.localHeaderOffset;
  if (p + 30 > bytes.length || r32(bytes, p) !== 0x04034b50) throw new ArchiveError('corrupt_archive', `Local header of "${e.name}" is damaged.`);
  const start = p + 30 + r16(bytes, p + 26) + r16(bytes, p + 28);
  const end = start + e.compressedSize;
  if (end > bytes.length) throw new ArchiveError('corrupt_archive', `Data of "${e.name}" runs past the end of the archive.`);
  const data = bytes.subarray(start, end);
  if (e.method === 0) {
    if (data.length !== e.size) throw new ArchiveError('corrupt_archive', `Stored member "${e.name}" has the wrong length.`);
    return data.slice();
  }
  if (e.method !== 8) throw new ArchiveError('unsupported_compression', `Unsupported compression method ${e.method}.`);
  let out: Uint8Array;
  try {
    // One spare byte: a member that inflates past its declared size fills it and is caught below, while memory
    // stays bounded by the (already validated) declared size.
    out = inflateSync(data, { out: new Uint8Array(e.size + 1) });
  } catch {
    throw new ArchiveError('corrupt_archive', `Member "${e.name}" does not inflate to its declared size (${e.size} bytes).`);
  }
  if (out.length !== e.size) throw new ArchiveError('corrupt_archive', `Member "${e.name}" inflated to ${out.length} bytes, declared ${e.size}.`);
  return out;
}

/** GitHub archives wrap everything in one `<repo>-<rev>/` directory: return it when every file shares it. */
export function commonTopDirectory(paths: readonly string[]): string | null {
  if (!paths.length) return null;
  const first = paths[0].split('/')[0];
  if (!first || paths[0].indexOf('/') < 0) return null;
  for (const p of paths) if (!p.startsWith(first + '/')) return null;
  return first;
}
