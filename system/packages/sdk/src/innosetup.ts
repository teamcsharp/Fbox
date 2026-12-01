/**
 * Reader and extractor for one Inno Setup installer generation: setup data
 * version 5.5.7, unicode. It unpacks the payload WITHOUT running the installer,
 * which is what toolchain provisioning needs when a vendor installer refuses to
 * run on a machine that lacks some unrelated prerequisite.
 *
 * Pure TypeScript: no `node:` imports, no DOM, no filesystem. The caller reads
 * the installer into memory, decides where each file goes (and guards those
 * paths), and writes the bytes it is handed.
 *
 * Layout (all integers little endian):
 *
 *   loader offset table   magic "rDlPtS\xCD\xE6\xD7\x7B\x0B\x2A", then
 *                         version, totalSize, offsetExe, uncompressedSizeExe,
 *                         crcExe, offset0, offset1, tableCrc (CRC-32 of the 40
 *                         bytes before it)
 *   offset0               64-byte signature, then two "blocks":
 *                           block 1 = setup header (strings, entry counts,
 *                                     entry records, among them the files)
 *                           block 2 = one 74-byte record per payload file
 *   offset1               payload chunks: "zlb\x1a" + LZMA1 stream; one chunk
 *                         usually holds many files back to back (solid)
 *
 * A block is: u32 crc (of the next 5 bytes), u32 storedSize, u8 compressed,
 * then storedSize bytes made of sub-chunks `[u32 crc][<= 4096 bytes]` whose
 * concatenated payload is a 5-byte LZMA1 preamble (props, u32 dictSize)
 * followed by the raw stream.
 */

import { crc32, lzmaDecodeRaw, LzmaError, sha1 } from './lzma';

/**
 * Reason an installer could not be read: `not_inno` (no loader offset table), `unsupported_version`
 * (not 5.5.7 unicode, slices or encryption) or `corrupt` (a CRC, SHA-1 or structure check failed).
 */
export type InnoErrorCode = 'not_inno' | 'unsupported_version' | 'corrupt';

/** Thrown by `readInnoSetup` and `extractInnoSetup`; `code` says why. */
export class InnoError extends Error {
  readonly code: InnoErrorCode;

  constructor(code: InnoErrorCode, message: string) {
    super(message);
    this.name = 'InnoError';
    this.code = code;
  }
}

/** One `[Files]` entry of the installer script. */
export interface InnoFile {
  /** Destination exactly as stored, e.g. `C:\JL\pi32\bin\clang.exe` or `{tmp}\psvince.dll`. */
  destination: string;
  /** Index into `InnoSetupInfo.data`, or -1 when the entry carries no payload (e.g. `{uninstallexe}`). */
  location: number;
}

/** Where one payload file lives. */
export interface InnoDataEntry {
  /** Offset of the chunk relative to `offset1`. */
  chunkStart: number;
  /** Offset of the file inside the decompressed chunk. */
  subOffset: number;
  /** Size of the file in bytes. */
  size: number;
  /** Stored size of the whole chunk, counted from the LZMA properties byte. */
  chunkCompressedSize: number;
  /** SHA-1 of the file contents, lower-case hex. */
  sha1: string;
  /** Raw flag word; see `INNO_FLAG_*`. */
  flags: number;
}

/** Parsed headers of an Inno Setup 5.5.7 (unicode) installer, as returned by `readInnoSetup`. */
export interface InnoSetupInfo {
  /** Always `5.5.7 (u)`; other versions are rejected. */
  dataVersion: string;
  /** Absolute offset of the setup headers. */
  offset0: number;
  /** Absolute offset of the payload chunks. */
  offset1: number;
  files: InnoFile[];
  data: InnoDataEntry[];
  /** The 28 UTF-16 header strings (AppName, AppVerName, AppId, ...). */
  headerStrings: string[];
  /** Length in bytes of the embedded license text (0 when there is none). */
  licenseTextBytes: number;
}

/** The file went through the x86 call-instruction filter before compression. */
export const INNO_FLAG_CALL_OPTIMIZED = 0x10;
/** The chunk is encrypted (not supported). */
export const INNO_FLAG_CHUNK_ENCRYPTED = 0x40;
/** The chunk is LZMA compressed (otherwise stored). */
export const INNO_FLAG_CHUNK_COMPRESSED = 0x80;

const SUPPORTED_SIGNATURE = 'Inno Setup Setup Data (5.5.7) (u)';
const DATA_VERSION = '5.5.7 (u)';
const LOADER_MAGIC = [0x72, 0x44, 0x6c, 0x50, 0x74, 0x53, 0xcd, 0xe6, 0xd7, 0x7b, 0x0b, 0x2a]; // rDlPtS + 6 bytes
const CHUNK_MAGIC = [0x7a, 0x6c, 0x62, 0x1a]; // zlb\x1a
const SIGNATURE_BYTES = 64;
const HEADER_STRINGS = 28;
const HEADER_BYTE_STRINGS = 4;
const HEADER_COUNTS = 16;
const COUNT_FILE_ENTRIES = 7;
const COUNT_DATA_ENTRIES = 8;
const FILE_ENTRY_STRINGS = 10;
const FILE_ENTRY_FIXED_BYTES = 43;
const FILE_ENTRY_LOCATION_AT = 20;
const DATA_ENTRY_BYTES = 74;
const BLOCK_PIECE = 4096;
const MAX_HEADER_BYTES = 256 << 20;
/** Share of the progress range given to decompression; the rest is verification and delivery. */
const DECODE_SHARE = 0.8;

function corrupt(message: string): InnoError {
  return new InnoError('corrupt', message);
}

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

/** Unchecked u32 read; callers establish `o + 4 <= b.length` first. */
function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function i32(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
}

function u64(b: Uint8Array, o: number, what: string): number {
  const high = u32(b, o + 4);
  if (high > 0x1fffff) throw corrupt(`${what} is out of range`);
  return high * 0x100000000 + u32(b, o);
}

function hex(b: Uint8Array, start: number, end: number): string {
  let s = '';
  for (let i = start; i < end; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
  return s;
}

function utf16le(b: Uint8Array, start: number, end: number): string {
  let s = '';
  for (let i = start; i + 1 < end; i += 2) s += String.fromCharCode(b[i] | (b[i + 1] << 8));
  return s;
}

function matchesAt(b: Uint8Array, at: number, pattern: readonly number[]): boolean {
  if (at < 0 || at + pattern.length > b.length) return false;
  for (let i = 0; i < pattern.length; i++) if (b[at + i] !== pattern[i]) return false;
  return true;
}

interface OffsetTable {
  totalSize: number;
  offset0: number;
  offset1: number;
}

function findOffsetTable(installer: Uint8Array): OffsetTable {
  // The magic also has to carry a matching CRC: the bare 12 bytes may occur
  // elsewhere in the loader (it has to recognise its own table, after all).
  let sawMagic = false;
  const last = installer.length - 44;
  for (let t = 0; t <= last; t++) {
    if (installer[t] !== LOADER_MAGIC[0] || !matchesAt(installer, t, LOADER_MAGIC)) continue;
    sawMagic = true;
    if (crc32(installer, t, t + 40) !== u32(installer, t + 40)) continue;
    const version = u32(installer, t + 12);
    if (version !== 1) {
      throw new InnoError('unsupported_version', `unsupported Inno Setup loader offset table version ${version}`);
    }
    return { totalSize: u32(installer, t + 16), offset0: u32(installer, t + 32), offset1: u32(installer, t + 36) };
  }
  if (sawMagic) throw corrupt('Inno Setup loader offset table fails its CRC check');
  throw new InnoError('not_inno', 'no Inno Setup loader offset table found');
}

/** Read one header block starting at `at`; returns its decompressed bytes and the offset just past it. */
function readBlock(b: Uint8Array, at: number, name: string): { data: Uint8Array; next: number } {
  if (at + 9 > b.length) throw corrupt(`${name}: block header lies outside the installer`);
  if (crc32(b, at + 4, at + 9) !== u32(b, at)) throw corrupt(`${name}: block header fails its CRC check`);
  const storedSize = u32(b, at + 4);
  const compressed = b[at + 8];
  if (compressed > 1) throw corrupt(`${name}: unknown block compression flag ${compressed}`);
  let pos = at + 9;
  const end = pos + storedSize;
  if (end > b.length) throw corrupt(`${name}: block of ${storedSize} bytes lies outside the installer`);

  const stored = new Uint8Array(storedSize);
  let length = 0;
  while (pos < end) {
    if (pos + 4 > end) throw corrupt(`${name}: dangling bytes at the end of the block`);
    const expected = u32(b, pos);
    pos += 4;
    const n = Math.min(BLOCK_PIECE, end - pos);
    if (crc32(b, pos, pos + n) !== expected) throw corrupt(`${name}: block data fails its CRC check`);
    stored.set(b.subarray(pos, pos + n), length);
    length += n;
    pos += n;
  }
  if (compressed === 0) return { data: stored.slice(0, length), next: end };
  if (length < 5) throw corrupt(`${name}: compressed block is too short`);
  try {
    // The size is not stored: the stream runs to its end marker. Real headers
    // are a few hundred KiB; the cap only keeps a hostile file from ballooning.
    const data = lzmaDecodeRaw(stored.subarray(5, length), {
      props: stored[0],
      dictSize: u32(stored, 1),
      maxOutSize: MAX_HEADER_BYTES,
    });
    return { data, next: end };
  } catch (error) {
    if (error instanceof LzmaError) throw corrupt(`${name}: ${error.message}`);
    throw error;
  }
}

/**
 * Parse `count` consecutive file entries starting at `at`, or return null when
 * the bytes there do not have that shape. An entry is 10 length-prefixed
 * UTF-16 strings (source, destination, ...) and 43 fixed bytes.
 */
function parseFileEntries(h: Uint8Array, at: number, count: number, dataEntries: number): InnoFile[] | null {
  const files: InnoFile[] = [];
  let x = at;
  for (let k = 0; k < count; k++) {
    let destinationAt = 0;
    let destinationEnd = 0;
    for (let j = 0; j < FILE_ENTRY_STRINGS; j++) {
      if (x + 4 > h.length) return null;
      const n = u32(h, x);
      if (n > 2048 || n % 2 !== 0 || x + 4 + n > h.length) return null;
      if (j === 1) {
        destinationAt = x + 4;
        destinationEnd = x + 4 + n;
      }
      x += 4 + n;
    }
    if (x + FILE_ENTRY_FIXED_BYTES > h.length) return null;
    const location = i32(h, x + FILE_ENTRY_LOCATION_AT);
    const fileType = h[x + FILE_ENTRY_FIXED_BYTES - 1];
    if (location < -1 || location >= dataEntries || fileType > 2) return null;
    files.push({ destination: utf16le(h, destinationAt, destinationEnd), location });
    x += FILE_ENTRY_FIXED_BYTES;
  }
  return files;
}

/**
 * Locate the file entries inside the setup header. The records that precede
 * them (languages, messages, types, components, tasks, directories) are not
 * parsed; instead the first position is taken where an empty source string is
 * followed by a destination that looks like one (`{constant}...` or `X:\...`)
 * AND from which exactly `count` well-formed entries can be read.
 */
function findFileEntries(h: Uint8Array, from: number, count: number, dataEntries: number): InnoFile[] {
  if (count === 0) return [];
  const last = h.length - 14;
  for (let x = from; x <= last; x++) {
    if (h[x] !== 0 || h[x + 1] !== 0 || h[x + 2] !== 0 || h[x + 3] !== 0) continue;
    const n = u32(h, x + 4);
    if (n < 6 || n > 1024 || n % 2 !== 0) continue;
    const c0 = u16(h, x + 8);
    const c1 = u16(h, x + 10);
    const c2 = u16(h, x + 12);
    const isConstant = c0 === 0x7b; // {
    const isDrive = ((c0 >= 0x41 && c0 <= 0x5a) || (c0 >= 0x61 && c0 <= 0x7a)) && c1 === 0x3a && c2 === 0x5c; // X:\
    if (!isConstant && !isDrive) continue;
    const files = parseFileEntries(h, x, count, dataEntries);
    if (files !== null) return files;
  }
  throw corrupt(`setup header: could not locate the ${count} file entries`);
}

/**
 * Parse the headers of an Inno Setup 5.5.7 (unicode) installer held in memory.
 * Verifies every CRC-32 on the way (offset table, block headers, block data).
 *
 * @throws InnoError `not_inno` when there is no loader offset table,
 *   `unsupported_version` when the setup data is not exactly 5.5.7 unicode (or
 *   uses a feature this reader does not implement: multi-file "slices",
 *   encryption), `corrupt` for everything else that does not add up.
 */
export function readInnoSetup(installer: Uint8Array): InnoSetupInfo {
  const table = findOffsetTable(installer);
  const { offset0, offset1 } = table;
  if (table.totalSize > installer.length) {
    throw corrupt(`installer is truncated: ${installer.length} of ${table.totalSize} bytes present`);
  }
  if (offset0 + SIGNATURE_BYTES > installer.length || offset1 > installer.length) {
    throw corrupt('loader offset table points outside the installer');
  }

  let signature = '';
  for (let i = 0; i < SIGNATURE_BYTES && installer[offset0 + i] !== 0; i++) {
    const c = installer[offset0 + i];
    signature += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '?';
  }
  if (signature !== SUPPORTED_SIGNATURE) {
    throw new InnoError(
      'unsupported_version',
      `unsupported Inno Setup data signature "${signature}" (only "${SUPPORTED_SIGNATURE}" can be read)`,
    );
  }

  const block1 = readBlock(installer, offset0 + SIGNATURE_BYTES, 'setup header');
  const block2 = readBlock(installer, block1.next, 'file location table');
  const h1 = block1.data;
  const h2 = block2.data;

  // 28 UTF-16 strings, 4 byte strings (license, info before, info after, compiled code), 16 entry counts.
  const headerStrings: string[] = [];
  let licenseTextBytes = 0;
  let o = 0;
  for (let k = 0; k < HEADER_STRINGS + HEADER_BYTE_STRINGS; k++) {
    if (o + 4 > h1.length) throw corrupt('setup header: string table is truncated');
    const n = u32(h1, o);
    if (o + 4 + n > h1.length) throw corrupt('setup header: string table is truncated');
    if (k < HEADER_STRINGS) {
      if (n % 2 !== 0) throw corrupt('setup header: odd UTF-16 string length');
      headerStrings.push(utf16le(h1, o + 4, o + 4 + n));
    } else if (k === HEADER_STRINGS) {
      licenseTextBytes = n;
    }
    o += 4 + n;
  }
  if (o + HEADER_COUNTS * 4 > h1.length) throw corrupt('setup header: entry counts are truncated');
  const fileEntryCount = u32(h1, o + COUNT_FILE_ENTRIES * 4);
  const dataEntryCount = u32(h1, o + COUNT_DATA_ENTRIES * 4);
  o += HEADER_COUNTS * 4;

  if (h2.length !== dataEntryCount * DATA_ENTRY_BYTES) {
    throw corrupt(
      `file location table holds ${h2.length} bytes, expected ${dataEntryCount} records of ${DATA_ENTRY_BYTES}`,
    );
  }
  // Every file entry occupies at least its ten length fields plus the fixed part.
  if (fileEntryCount > h1.length / (FILE_ENTRY_STRINGS * 4 + FILE_ENTRY_FIXED_BYTES)) {
    throw corrupt(`setup header: implausible file entry count ${fileEntryCount}`);
  }

  const data: InnoDataEntry[] = [];
  for (let k = 0; k < dataEntryCount; k++) {
    const q = k * DATA_ENTRY_BYTES;
    // u32 firstSlice, u32 lastSlice, u32 chunkStart, u64 subOffset, u64 size, u64 chunkCompressedSize,
    // 20-byte SHA-1, i64 timestamp, u32 versionMS, u32 versionLS, u16 flags
    if (u32(h2, q) !== 0 || u32(h2, q + 4) !== 0) {
      throw new InnoError('unsupported_version', 'installers split into several slice files are not supported');
    }
    data.push({
      chunkStart: u32(h2, q + 8),
      subOffset: u64(h2, q + 12, `file location ${k}: offset`),
      size: u64(h2, q + 20, `file location ${k}: size`),
      chunkCompressedSize: u64(h2, q + 28, `file location ${k}: chunk size`),
      sha1: hex(h2, q + 36, q + 56),
      flags: u16(h2, q + 72),
    });
  }

  const files = findFileEntries(h1, o, fileEntryCount, dataEntryCount);
  return { dataVersion: DATA_VERSION, offset0, offset1, files, data, headerStrings, licenseTextBytes };
}

/**
 * Undo Inno Setup's "call instruction optimisation" (5.3.9 and later) in place.
 * Before compression the relative operand of each x86 CALL/JMP (E8/E9) whose
 * top byte is 00 or FF was made absolute, 24 bits wide, so that repeated calls
 * to one target compress as repeats. Instructions that would straddle a
 * 64 KiB boundary are left alone.
 */
function undoCallInstructionFilter(a: Uint8Array): void {
  const n = a.length;
  let i = 0;
  while (i < n) {
    const opcode = a[i];
    if (opcode === 0xe8 || opcode === 0xe9) {
      if (0x10000 - (i & 0xffff) < 5 || i + 5 > n) {
        i++;
        continue;
      }
      const high = a[i + 4];
      if (high === 0x00 || high === 0xff) {
        const address = (i + 5) & 0xffffff;
        const relative = ((a[i + 1] | (a[i + 2] << 8) | (a[i + 3] << 16)) - address) & 0xffffff;
        a[i + 1] = relative;
        a[i + 2] = relative >>> 8;
        a[i + 3] = relative >>> 16;
        if ((relative & 0x800000) !== 0) a[i + 4] = ~high;
      }
      i += 5;
      continue;
    }
    i++;
  }
}

/** Callbacks for `extractInnoSetup`: which files to deliver, where, and progress reporting. */
export interface InnoExtractOptions {
  /**
   * Map a destination as stored in the installer (e.g. `C:\JL\pi32\bin\clang.exe`,
   * `{tmp}\psvince.dll`) to the relative path to deliver it under, or return
   * null to skip it. Called once per file entry that has a payload. The result
   * is passed through untouched: validating it against path traversal is the
   * caller's job.
   */
  select: (destination: string) => string | null;
  /**
   * Receives each selected file after its SHA-1 has been verified.
   * `data` may be a view into a large shared buffer and is only valid for the
   * duration of the call: copy it (or write it out) before returning, and do
   * not modify it.
   */
  onFile: (relPath: string, data: Uint8Array, entry: InnoDataEntry) => void;
  /** Called with a monotonically increasing fraction in [0, 1]; the last call is exactly 1. */
  onProgress?: (fraction: number) => void;
}

/** Totals of an `extractInnoSetup` run. */
export interface InnoExtractResult {
  /** Number of `onFile` calls. */
  files: number;
  /** Total bytes handed to `onFile`. */
  bytes: number;
  /** Destinations for which `select` returned null. Entries without payload are not listed. */
  skipped: string[];
}

interface Chunk {
  start: number;
  compressedSize: number;
  flags: number;
  /** Decompressed size: the furthest end of any file in the chunk. */
  size: number;
  entries: number[];
}

/**
 * Extract the payload of an Inno Setup 5.5.7 (unicode) installer held in
 * memory. Nothing is executed and nothing is written: files are handed to
 * `onFile`.
 *
 * Each distinct chunk is decompressed once (a solid installer is one chunk of
 * several hundred MiB, held in memory while its files are delivered). EVERY
 * payload file has its SHA-1 verified, selected or not, so a result is only
 * returned for an installer that is intact as a whole.
 *
 * @throws InnoError as `readInnoSetup`, plus `corrupt` naming the destination
 *   when a file fails its SHA-1 check or its chunk cannot be decoded.
 */
export function extractInnoSetup(installer: Uint8Array, opts: InnoExtractOptions): InnoExtractResult {
  const info = readInnoSetup(installer);
  const { select, onFile, onProgress } = opts;

  const destinations: string[][] = info.data.map(() => []);
  for (const file of info.files) {
    if (file.location >= 0) destinations[file.location].push(file.destination);
  }
  const describe = (index: number): string =>
    destinations[index].length > 0 ? destinations[index].join(', ') : `unreferenced payload file #${index}`;

  // Group the payload files by chunk, in order of first appearance.
  const chunkFlags = INNO_FLAG_CHUNK_COMPRESSED | INNO_FLAG_CHUNK_ENCRYPTED;
  const chunks = new Map<number, Chunk>();
  let totalBytes = 0;
  info.data.forEach((entry, index) => {
    let chunk = chunks.get(entry.chunkStart);
    if (chunk === undefined) {
      chunk = {
        start: entry.chunkStart,
        compressedSize: entry.chunkCompressedSize,
        flags: entry.flags & chunkFlags,
        size: 0,
        entries: [],
      };
      chunks.set(entry.chunkStart, chunk);
    } else if (chunk.compressedSize !== entry.chunkCompressedSize || chunk.flags !== (entry.flags & chunkFlags)) {
      throw corrupt(`${describe(index)}: conflicting descriptions of the chunk at ${entry.chunkStart}`);
    }
    chunk.size = Math.max(chunk.size, entry.subOffset + entry.size);
    chunk.entries.push(index);
  });
  for (const chunk of chunks.values()) totalBytes += chunk.size;

  let lastFraction = -1;
  const progress = (decoded: number, delivered: number): void => {
    if (onProgress === undefined) return;
    const fraction =
      totalBytes === 0 ? 0 : (decoded * DECODE_SHARE + delivered * (1 - DECODE_SHARE)) / totalBytes;
    // The trailing call with exactly 1 is made once, after the last file.
    const clamped = Math.min(fraction, 0.999999);
    if (clamped > lastFraction) {
      lastFraction = clamped;
      onProgress(clamped);
    }
  };

  const result: InnoExtractResult = { files: 0, bytes: 0, skipped: [] };
  let doneBytes = 0; // decompressed bytes of the chunks finished so far
  progress(0, 0);

  for (const chunk of chunks.values()) {
    const first = describe(chunk.entries[0]);
    const at = info.offset1 + chunk.start;
    if (!matchesAt(installer, at, CHUNK_MAGIC)) throw corrupt(`${first}: no chunk found at offset ${at}`);
    if ((chunk.flags & INNO_FLAG_CHUNK_ENCRYPTED) !== 0) {
      throw new InnoError('unsupported_version', `${first}: encrypted installers are not supported`);
    }
    const bodyAt = at + CHUNK_MAGIC.length;
    const bodyEnd = bodyAt + chunk.compressedSize;
    if (bodyEnd > installer.length) throw corrupt(`${first}: chunk lies outside the installer`);

    let plain: Uint8Array;
    if ((chunk.flags & INNO_FLAG_CHUNK_COMPRESSED) !== 0) {
      if (chunk.compressedSize < 5) throw corrupt(`${first}: compressed chunk is too short`);
      const base = doneBytes;
      try {
        plain = lzmaDecodeRaw(installer.subarray(bodyAt + 5, bodyEnd), {
          props: installer[bodyAt],
          dictSize: u32(installer, bodyAt + 1),
          outSize: chunk.size,
          onProgress: onProgress === undefined ? undefined : (outBytes) => progress(base + outBytes, base),
        });
      } catch (error) {
        if (error instanceof LzmaError) throw corrupt(`${first}: chunk cannot be decompressed: ${error.message}`);
        throw error;
      }
    } else {
      if (chunk.size > chunk.compressedSize) throw corrupt(`${first}: file extends past its stored chunk`);
      plain = installer.subarray(bodyAt, bodyEnd);
    }

    let delivered = doneBytes;
    for (const index of chunk.entries) {
      const entry = info.data[index];
      let bytes = plain.subarray(entry.subOffset, entry.subOffset + entry.size);
      if ((entry.flags & INNO_FLAG_CALL_OPTIMIZED) !== 0) {
        // Filter a copy: the chunk (possibly the caller's installer) stays untouched.
        bytes = bytes.slice();
        undoCallInstructionFilter(bytes);
      }
      const digest = sha1(bytes);
      if (hex(digest, 0, digest.length) !== entry.sha1) {
        throw corrupt(`${describe(index)}: SHA-1 mismatch, the installer is damaged`);
      }
      for (const destination of destinations[index]) {
        const relPath = select(destination);
        if (relPath === null) {
          result.skipped.push(destination);
          continue;
        }
        onFile(relPath, bytes, entry);
        result.files++;
        result.bytes += bytes.length;
      }
      delivered += entry.size;
      progress(doneBytes + chunk.size, Math.min(delivered, doneBytes + chunk.size));
    }
    doneBytes += chunk.size;
  }

  if (onProgress !== undefined) onProgress(1);
  return result;
}
