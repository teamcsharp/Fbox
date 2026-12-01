import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractInnoSetup, InnoError, readInnoSetup, type InnoDataEntry } from './innosetup';
import { crc32, lzmaDecodeRaw, sha1 } from './lzma';

// ---------------------------------------------------------------------------
// Test-only LZMA1 encoder: literals only (no matches), optional end marker.
// Fixed lc=3 lp=0 pb=2, i.e. properties byte 0x5D, the one Inno Setup uses.
// It exists so that a synthetic installer image can be built in memory.
// ---------------------------------------------------------------------------

const LZMA_PROPS = 0x5d;

function lzmaEncodeLiterals(data: Uint8Array, endMarker: boolean): Uint8Array {
  const out: number[] = [];
  let low = 0; // up to 33 bits, exact as a double
  let range = 0xffffffff;
  let cache = 0;
  let cacheSize = 1;

  const shiftLow = (): void => {
    if (low < 0xff000000 || low > 0xffffffff) {
      const carry = low > 0xffffffff ? 1 : 0;
      let pending = cache;
      do {
        out.push((pending + carry) & 0xff);
        pending = 0xff;
      } while (--cacheSize !== 0);
      cache = Math.floor(low / 0x1000000) & 0xff;
    }
    cacheSize++;
    low = (low % 0x1000000) * 256;
  };
  const normalize = (): void => {
    while (range < 0x1000000) {
      range = (range * 256) >>> 0;
      shiftLow();
    }
  };
  const encodeBit = (probs: Uint16Array, index: number, bit: number): void => {
    const p = probs[index];
    const bound = (range >>> 11) * p;
    if (bit === 0) {
      range = bound;
      probs[index] = p + ((2048 - p) >>> 5);
    } else {
      low += bound;
      range -= bound;
      probs[index] = p - (p >>> 5);
    }
    normalize();
  };
  const table = (size: number): Uint16Array => new Uint16Array(size).fill(1024);

  const isMatch = table(16); // state 0 only: index = posState
  const literal = table(0x300 << 3);
  let previous = 0;
  for (let pos = 0; pos < data.length; pos++) {
    encodeBit(isMatch, pos & 3, 0);
    const base = 0x300 * (previous >>> 5);
    const byte = data[pos];
    let symbol = 1;
    for (let i = 7; i >= 0; i--) {
      const bit = (byte >>> i) & 1;
      encodeBit(literal, base + symbol, bit);
      symbol = (symbol << 1) | bit;
    }
    previous = byte;
  }

  if (endMarker) {
    // A match of minimum length whose distance is 0xFFFFFFFF.
    const posState = data.length & 3;
    encodeBit(isMatch, posState, 1);
    encodeBit(table(1), 0, 0); // isRep[state 0]: a simple match
    encodeBit(table(1), 0, 0); // length choice: low tree
    const lengthLow = table(8); // low[posState], untouched so far
    for (let m = 1; m < 8; m <<= 1) encodeBit(lengthLow, m, 0); // length 2
    const posSlot = table(64); // posSlot[lenState 0]
    for (let m = 1, i = 0; i < 6; i++, m = (m << 1) | 1) encodeBit(posSlot, m, 1); // slot 63
    for (let i = 0; i < 26; i++) {
      range >>>= 1;
      low += range;
      normalize();
    }
    const align = table(16);
    for (let m = 1, i = 0; i < 4; i++, m = (m << 1) | 1) encodeBit(align, m, 1);
  }
  for (let i = 0; i < 5; i++) shiftLow();
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------------------
// Synthetic Inno Setup 5.5.7 (u) installer image
// ---------------------------------------------------------------------------

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const le32 = (...values: number[]): Uint8Array => {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setUint32(i * 4, v >>> 0, true));
  return out;
};
const le64 = (value: number): Uint8Array => le32(value % 0x100000000, Math.floor(value / 0x100000000));
const latin1 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'latin1'));
const utf16 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'utf16le'));
const prefixed = (bytes: Uint8Array): Uint8Array => concat(le32(bytes.length), bytes);
const wideString = (s: string): Uint8Array => prefixed(utf16(s));
const toHex = (b: Uint8Array): string => Buffer.from(b).toString('hex');

/** Deterministic filler bytes. */
function noise(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length);
  let s = seed | 0;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1103515245) + 12345) | 0;
    out[i] = s >>> 16;
  }
  return out;
}

/**
 * Forward direction of Inno Setup's call-instruction filter: what the compiler
 * does to a file before compressing it (the extractor has to undo it).
 */
function applyCallFilter(original: Uint8Array): Uint8Array {
  const a = original.slice();
  const n = a.length;
  let i = 0;
  while (i < n) {
    if (a[i] === 0xe8 || a[i] === 0xe9) {
      if (0x10000 - (i % 0x10000) < 5 || i + 5 > n) {
        i++;
        continue;
      }
      const high = a[i + 4];
      if (high === 0x00 || high === 0xff) {
        const relative = a[i + 1] | (a[i + 2] << 8) | (a[i + 3] << 16);
        if ((relative & 0x800000) !== 0) a[i + 4] = ~high & 0xff;
        const absolute = (relative + ((i + 5) & 0xffffff)) & 0xffffff;
        a[i + 1] = absolute & 0xff;
        a[i + 2] = (absolute >>> 8) & 0xff;
        a[i + 3] = (absolute >>> 16) & 0xff;
      }
      i += 5;
      continue;
    }
    i++;
  }
  return a;
}

/** Wrap already-prepared block content in the block framing (CRC'd header, CRC'd 4096-byte pieces). */
function frameBlock(content: Uint8Array, compressed: boolean): Uint8Array {
  const body = compressed
    ? concat(Uint8Array.of(LZMA_PROPS), le32(1 << 16), lzmaEncodeLiterals(content, true))
    : content;
  const pieces: Uint8Array[] = [];
  for (let at = 0; at < body.length; at += 4096) {
    const piece = body.subarray(at, Math.min(at + 4096, body.length));
    pieces.push(le32(crc32(piece)), piece);
  }
  const stored = concat(...pieces);
  const sizeAndFlag = concat(le32(stored.length), Uint8Array.of(compressed ? 1 : 0));
  return concat(le32(crc32(sizeAndFlag)), sizeAndFlag, stored);
}

interface SynthFile {
  destination: string;
  /** Payload; omit for an entry without one (location -1). */
  content?: Uint8Array;
  callOptimized?: boolean;
  /** Reuse the payload of an earlier file instead of adding one. */
  sameAs?: number;
}

interface SynthOptions {
  signature?: string;
  /** Store the header blocks uncompressed. */
  storedBlocks?: boolean;
  /** Store the payload chunk uncompressed. */
  storedChunk?: boolean;
  /** Write a wrong SHA-1 into the record of this payload index. */
  wrongSha1For?: number;
  /** Flag the chunk as encrypted. */
  encrypted?: boolean;
  /** Claim the payload lives in slice 1. */
  sliced?: boolean;
}

interface Synth {
  image: Uint8Array;
  tableAt: number;
  offset0: number;
  offset1: number;
  /** Offset of the first sub-chunk CRC of block 1. */
  block1DataAt: number;
  /** The payload as stored in the chunk (after the call filter, before compression). */
  storedPayload: Uint8Array;
  licenseBytes: number;
}

const HEADER_STRINGS = ['Synthetic Toolchain', 'Synthetic Toolchain 1.0', '{{00000000-0000-4000-8000-000000000000}'];

function buildInstaller(files: SynthFile[], options: SynthOptions = {}): Synth {
  // Payload chunk and its records.
  const records: Uint8Array[] = [];
  const stored: Uint8Array[] = [];
  const locations: number[] = [];
  let offset = 0;
  interface Pending {
    offset: number;
    size: number;
    sha1: Uint8Array;
    flags: number;
  }
  const pending: Pending[] = [];
  for (const file of files) {
    if (file.sameAs !== undefined) {
      locations.push(locations[file.sameAs]);
      continue;
    }
    if (file.content === undefined) {
      locations.push(-1);
      continue;
    }
    const bytes = file.callOptimized ? applyCallFilter(file.content) : file.content;
    let digest = sha1(file.content);
    if (options.wrongSha1For === pending.length) digest = sha1(latin1('something else entirely'));
    let flags = file.callOptimized ? 0x10 : 0;
    if (!options.storedChunk) flags |= 0x80;
    if (options.encrypted) flags |= 0x40;
    locations.push(pending.length);
    pending.push({ offset, size: bytes.length, sha1: digest, flags });
    stored.push(bytes);
    offset += bytes.length;
  }
  const storedPayload = concat(...stored);
  const chunkBody = options.storedChunk
    ? storedPayload
    : concat(Uint8Array.of(LZMA_PROPS), le32(1 << 23), lzmaEncodeLiterals(storedPayload, true));
  const chunk = concat(latin1('zlb\x1a'), chunkBody);
  for (const p of pending) {
    const slice = options.sliced ? 1 : 0;
    records.push(
      concat(
        le32(slice, slice, 0), // firstSlice, lastSlice, chunkStartOffset
        le64(p.offset),
        le64(p.size),
        le64(chunkBody.length),
        p.sha1,
        le64(0x01d2_0000_0000), // timestamp
        le32(0, 0), // file version MS / LS
        Uint8Array.of(p.flags & 0xff, p.flags >>> 8),
      ),
    );
  }

  // Setup header: 28 UTF-16 strings, 4 byte strings, 16 counts, other records, file entries.
  const license = noise(6000, 99); // incompressible, so block 1 spans several 4096-byte pieces
  const counts = new Array<number>(16).fill(0);
  counts[6] = 1; // one directory entry (below)
  counts[7] = files.length;
  counts[8] = pending.length;
  const headerParts: Uint8Array[] = [];
  for (let i = 0; i < 28; i++) headerParts.push(wideString(HEADER_STRINGS[i] ?? ''));
  headerParts.push(prefixed(license), prefixed(new Uint8Array(0)), prefixed(latin1('after')), prefixed(new Uint8Array(0)));
  headerParts.push(le32(...counts));
  headerParts.push(new Uint8Array(40).fill(0x5a)); // stand-in for the fixed-size header tail
  // A directory entry: it starts like a file entry (empty string, then "{app}..."),
  // but nothing file-entry shaped follows, so the scan has to move past it.
  headerParts.push(wideString(''), wideString('{app}\\logs'), new Uint8Array(24).fill(0xee));
  files.forEach((file, i) => {
    headerParts.push(wideString(''), wideString(file.destination));
    for (let k = 0; k < 8; k++) headerParts.push(wideString(k === 2 && i === 0 ? 'main' : ''));
    const fixed = new Uint8Array(43);
    new DataView(fixed.buffer).setInt32(20, locations[i], true);
    fixed[42] = 0; // file type: user file
    headerParts.push(fixed);
  });
  headerParts.push(new Uint8Array(32).fill(0x77)); // records that follow the files

  const block1 = frameBlock(concat(...headerParts), !options.storedBlocks);
  const block2 = frameBlock(concat(...records), !options.storedBlocks);
  const signature = new Uint8Array(64);
  signature.set(latin1(options.signature ?? 'Inno Setup Setup Data (5.5.7) (u)'));

  // Image: loader stub, offset table, payload, setup headers, trailing overlay.
  const stub = new Uint8Array(0x200);
  stub.set(latin1('MZ'));
  stub.set(latin1('rDlPtS'), 0x80); // half a magic inside the loader: must not confuse the scan
  const tableAt = stub.length;
  const offset1 = tableAt + 44 + 20;
  const offset0 = offset1 + chunk.length + 7;
  const totalSize = offset0 + 64 + block1.length + block2.length;
  const tableBody = concat(
    Uint8Array.of(0x72, 0x44, 0x6c, 0x50, 0x74, 0x53, 0xcd, 0xe6, 0xd7, 0x7b, 0x0b, 0x2a),
    le32(1, totalSize, 0, 0, 0, offset0, offset1),
  );
  const image = new Uint8Array(totalSize + 16); // 16 bytes of overlay, like a code signature
  image.set(stub, 0);
  image.set(tableBody, tableAt);
  image.set(le32(crc32(tableBody)), tableAt + 40);
  image.set(chunk, offset1);
  image.set(signature, offset0);
  image.set(block1, offset0 + 64);
  image.set(block2, offset0 + 64 + block1.length);
  return { image, tableAt, offset0, offset1, block1DataAt: offset0 + 64 + 9, storedPayload, licenseBytes: license.length };
}

/** A fake code section: noise with CALL/JMP instructions in every position the filter cares about. */
function fakeCode(): Uint8Array {
  const code = noise(70_000, 4242);
  const put = (at: number, bytes: number[]): void => code.set(bytes, at);
  put(0, [0xe8, 0x10, 0x20, 0x30, 0x00]); // forward call
  put(100, [0xe8, 0xf0, 0xff, 0xff, 0xff]); // backward call (sign bit set)
  put(200, [0xe9, 0x00, 0x00, 0x80, 0x00]); // jump whose 24-bit operand has the top bit set
  put(300, [0xe9, 0xff, 0xff, 0x7f, 0xff]); // negative high byte, positive low part
  put(400, [0xe8, 0x01, 0x02, 0x03, 0x44]); // high byte neither 00 nor FF: left alone
  put(0xfffc, [0xe8, 0x11, 0x22, 0x33, 0x00, 0x90, 0x90, 0x90, 0x90]); // would straddle the 64 KiB boundary
  put(0x10010, [0xe8, 0x05, 0x00, 0x00, 0x00]); // address above 64 KiB
  put(code.length - 3, [0xe8, 0x00, 0x00]); // truncated instruction at the very end
  return code;
}

const TEXT_FILE = latin1('#include <stdint.h>\nint main(void) { return 0; }\n'.repeat(40));
const CODE_FILE = fakeCode();
const FILES: SynthFile[] = [
  { destination: '{tmp}\\helper.dll', content: latin1('helper payload') },
  { destination: 'C:\\JL\\pi32\\include\\main.c', content: TEXT_FILE },
  { destination: 'C:\\JL\\pi32\\bin\\tool.exe', content: CODE_FILE, callOptimized: true },
  { destination: 'C:\\JL\\pi32\\bin\\tool-copy.exe', sameAs: 2 },
  { destination: '{app}\\readme.txt' },
  { destination: 'C:\\JL\\empty.txt', content: new Uint8Array(0) },
];

/** `C:\JL\<rel>` -> `<rel>` with forward slashes; everything else is skipped. */
function selectJl(destination: string): string | null {
  const prefix = 'c:\\jl\\';
  if (!destination.toLowerCase().startsWith(prefix)) return null;
  return destination.slice(prefix.length).replace(/\\/g, '/');
}

function extractAll(image: Uint8Array): { files: Map<string, Uint8Array>; result: ReturnType<typeof extractInnoSetup> } {
  const files = new Map<string, Uint8Array>();
  const result = extractInnoSetup(image, {
    select: selectJl,
    onFile: (relPath, data) => files.set(relPath, data.slice()),
  });
  return { files, result };
}

function innoCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof InnoError) return error.code;
    throw error;
  }
  throw new Error('expected an InnoError, but nothing was thrown');
}

describe('the test-only LZMA encoder', () => {
  it('produces streams the decoder reads back, with and without an end marker', () => {
    for (const data of [new Uint8Array(0), latin1('a'), TEXT_FILE, noise(5000, 1)]) {
      const marked = lzmaEncodeLiterals(data, true);
      expect(toHex(lzmaDecodeRaw(marked, { props: LZMA_PROPS, dictSize: 4096 }))).toBe(toHex(data));
      const bare = lzmaEncodeLiterals(data, false);
      expect(toHex(lzmaDecodeRaw(bare, { props: LZMA_PROPS, dictSize: 4096, outSize: data.length }))).toBe(toHex(data));
    }
  });
});

describe('readInnoSetup (synthetic installer)', () => {
  it('reads the offset table, header strings, file entries and data entries', () => {
    const synth = buildInstaller(FILES);
    const info = readInnoSetup(synth.image);
    expect(info.dataVersion).toBe('5.5.7 (u)');
    expect(info.offset0).toBe(synth.offset0);
    expect(info.offset1).toBe(synth.offset1);
    expect(info.headerStrings).toHaveLength(28);
    expect(info.headerStrings.slice(0, 4)).toEqual([...HEADER_STRINGS, '']);
    expect(info.licenseTextBytes).toBe(synth.licenseBytes);
    expect(info.files).toEqual([
      { destination: '{tmp}\\helper.dll', location: 0 },
      { destination: 'C:\\JL\\pi32\\include\\main.c', location: 1 },
      { destination: 'C:\\JL\\pi32\\bin\\tool.exe', location: 2 },
      { destination: 'C:\\JL\\pi32\\bin\\tool-copy.exe', location: 2 },
      { destination: '{app}\\readme.txt', location: -1 },
      { destination: 'C:\\JL\\empty.txt', location: 3 },
    ]);
    expect(info.data).toHaveLength(4);
    expect(info.data[1]).toEqual({
      chunkStart: 0,
      subOffset: 14,
      size: TEXT_FILE.length,
      chunkCompressedSize: info.data[0].chunkCompressedSize,
      sha1: createHash('sha1').update(TEXT_FILE).digest('hex'),
      flags: 0x80,
    });
    expect(info.data[2].flags).toBe(0x90);
    expect(info.data[2].subOffset).toBe(14 + TEXT_FILE.length);
    expect(info.data[3].size).toBe(0);
  });

  it('rejects data that is not an Inno Setup installer', () => {
    expect(innoCode(() => readInnoSetup(new Uint8Array(0)))).toBe('not_inno');
    expect(innoCode(() => readInnoSetup(noise(50_000, 5)))).toBe('not_inno');
  });

  it('rejects every signature other than 5.5.7 unicode as unsupported_version', () => {
    for (const signature of [
      'Inno Setup Setup Data (5.5.9) (u)',
      'Inno Setup Setup Data (5.5.7)',
      'Inno Setup Setup Data (6.0.0) (u)',
      'Inno Setup Setup Data (5.5.7) (u) extra',
      'My Inno Setup Extensions Setup Data (3.0.6.1)',
      '',
    ]) {
      const { image } = buildInstaller(FILES, { signature });
      expect(innoCode(() => readInnoSetup(image))).toBe('unsupported_version');
      expect(innoCode(() => extractInnoSetup(image, { select: selectJl, onFile: () => {} }))).toBe(
        'unsupported_version',
      );
    }
  });

  it('checks the CRC of the offset table', () => {
    const { image, tableAt } = buildInstaller(FILES);
    image[tableAt + 33] ^= 0x01; // offset0
    expect(innoCode(() => readInnoSetup(image))).toBe('corrupt');
  });

  it('checks the CRC of a block header', () => {
    const { image, offset0 } = buildInstaller(FILES);
    image[offset0 + 64 + 4] ^= 0x04; // storedSize of block 1
    expect(innoCode(() => readInnoSetup(image))).toBe('corrupt');
  });

  it('checks the CRC of every block sub-chunk', () => {
    // Block 1 spans more than one 4096-byte piece; damage the first, the second, and a stored CRC.
    const first = buildInstaller(FILES);
    first.image[first.block1DataAt + 4 + 100] ^= 0x80;
    expect(innoCode(() => readInnoSetup(first.image))).toBe('corrupt');

    const second = buildInstaller(FILES);
    second.image[second.block1DataAt + 4 + 4096 + 4 + 100] ^= 0x01;
    expect(innoCode(() => readInnoSetup(second.image))).toBe('corrupt');

    const stored = buildInstaller(FILES);
    stored.image[stored.block1DataAt] ^= 0xff;
    expect(innoCode(() => readInnoSetup(stored.image))).toBe('corrupt');
    expect(innoCode(() => extractInnoSetup(stored.image, { select: selectJl, onFile: () => {} }))).toBe('corrupt');
  });

  it('reports a truncated installer as corrupt', () => {
    const { image } = buildInstaller(FILES);
    expect(innoCode(() => readInnoSetup(image.subarray(0, image.length - 200)))).toBe('corrupt');
  });

  it('refuses multi-slice installers', () => {
    const { image } = buildInstaller(FILES, { sliced: true });
    expect(innoCode(() => readInnoSetup(image))).toBe('unsupported_version');
  });
});

describe('extractInnoSetup (synthetic installer)', () => {
  it('extracts the selected files, undoing the call-instruction filter where flagged', () => {
    const synth = buildInstaller(FILES);
    // The filter really changed the stored bytes, so getting the original back proves it was undone.
    const storedCode = synth.storedPayload.subarray(14 + TEXT_FILE.length, 14 + TEXT_FILE.length + CODE_FILE.length);
    expect(toHex(storedCode)).not.toBe(toHex(CODE_FILE));
    expect(toHex(storedCode.subarray(0xfffc, 0x10005))).toBe(toHex(CODE_FILE.subarray(0xfffc, 0x10005)));

    const calls: Array<{ relPath: string; entry: InnoDataEntry }> = [];
    const files = new Map<string, Uint8Array>();
    const fractions: number[] = [];
    const result = extractInnoSetup(synth.image, {
      select: selectJl,
      onFile: (relPath, data, entry) => {
        calls.push({ relPath, entry });
        files.set(relPath, data.slice());
      },
      onProgress: (fraction) => fractions.push(fraction),
    });

    expect(result.files).toBe(4);
    expect(result.bytes).toBe(TEXT_FILE.length + 2 * CODE_FILE.length);
    expect(result.skipped).toEqual(['{tmp}\\helper.dll']);
    expect([...files.keys()].sort()).toEqual([
      'empty.txt',
      'pi32/bin/tool-copy.exe',
      'pi32/bin/tool.exe',
      'pi32/include/main.c',
    ]);
    expect(toHex(files.get('pi32/include/main.c')!)).toBe(toHex(TEXT_FILE));
    expect(toHex(files.get('pi32/bin/tool.exe')!)).toBe(toHex(CODE_FILE));
    expect(toHex(files.get('pi32/bin/tool-copy.exe')!)).toBe(toHex(CODE_FILE));
    expect(files.get('empty.txt')!.length).toBe(0);

    const tool = calls.find((c) => c.relPath === 'pi32/bin/tool.exe')!;
    expect(tool.entry.flags & 0x10).toBe(0x10);
    expect(tool.entry.sha1).toBe(createHash('sha1').update(CODE_FILE).digest('hex'));
    expect(tool.entry.size).toBe(CODE_FILE.length);

    expect(fractions.length).toBeGreaterThan(1);
    expect(fractions[0]).toBe(0);
    expect(fractions[fractions.length - 1]).toBe(1);
    for (let i = 1; i < fractions.length; i++) expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1]);
  });

  it('does not modify the installer image', () => {
    const { image } = buildInstaller(FILES, { storedChunk: true });
    const before = createHash('sha256').update(image).digest('hex');
    extractAll(image);
    expect(createHash('sha256').update(image).digest('hex')).toBe(before);
  });

  it('reads stored (uncompressed) header blocks and payload chunks too', () => {
    const { files, result } = extractAll(buildInstaller(FILES, { storedBlocks: true, storedChunk: true }).image);
    expect(result.files).toBe(4);
    expect(toHex(files.get('pi32/bin/tool.exe')!)).toBe(toHex(CODE_FILE));
    expect(toHex(files.get('pi32/include/main.c')!)).toBe(toHex(TEXT_FILE));
  });

  it('fails with `corrupt`, naming the destination, when a file does not match its SHA-1', () => {
    const { image } = buildInstaller(FILES, { wrongSha1For: 1 });
    expect(readInnoSetup(image).files).toHaveLength(FILES.length); // the headers themselves are fine
    const delivered: string[] = [];
    let caught: unknown;
    try {
      extractInnoSetup(image, { select: selectJl, onFile: (relPath) => delivered.push(relPath) });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(InnoError);
    expect((caught as InnoError).code).toBe('corrupt');
    expect((caught as InnoError).message).toContain('C:\\JL\\pi32\\include\\main.c');
    expect((caught as InnoError).message).toContain('SHA-1');
    expect(delivered).not.toContain('pi32/include/main.c');
  });

  it('verifies files the caller did not select as well', () => {
    const { image } = buildInstaller(FILES, { wrongSha1For: 0 }); // {tmp}\helper.dll, skipped by select
    expect(innoCode(() => extractAll(image))).toBe('corrupt');
  });

  it('fails with `corrupt` when the payload chunk is damaged or missing', () => {
    const damaged = buildInstaller(FILES);
    damaged.image[damaged.offset1 + 4 + 5 + 3000] ^= 0x10; // inside the LZMA stream
    expect(innoCode(() => extractAll(damaged.image))).toBe('corrupt');

    const noMagic = buildInstaller(FILES);
    noMagic.image[noMagic.offset1] = 0x00;
    expect(innoCode(() => extractAll(noMagic.image))).toBe('corrupt');
  });

  it('refuses encrypted payloads', () => {
    const { image } = buildInstaller(FILES, { encrypted: true });
    expect(innoCode(() => extractAll(image))).toBe('unsupported_version');
  });
});

// ---------------------------------------------------------------------------
// The real thing: JieLi toolchain 2.5.3 installer (52,860,672 bytes, git-ignored download).
// ---------------------------------------------------------------------------

const REAL_INSTALLER = fileURLToPath(
  new URL('../../../.cache/toolchains/downloads/jieli-pi32v2-2.5.3-2.5.3.exe', import.meta.url),
);
const REAL_INSTALLER_SHA256 = '399bd518a28e47a7a0394506cebd5bf658748a58cd6b7c02512e24b4b88c5a5e';
const REAL_INSTALLER_PRESENT = existsSync(REAL_INSTALLER);
const SKIP_REASON = REAL_INSTALLER_PRESENT
  ? ''
  : ` [SKIPPED: the vendor installer is not present at ${REAL_INSTALLER}; it is a git-ignored download]`;

/** Vendor contract: sha256 of six files of the installed toolchain. */
const VENDOR_SHA256: Record<string, string> = {
  'pi32/bin/clang.exe': 'd4bc97cf421c1ccc373dd8924ce88720ff7457b3f1478d15df4aeda6ae923bce',
  'pi32/bin/pi32v2-ld.exe': '88de894299358409e3d7e551fbc136492a197991be692f91217e5784226b1ed5',
  'pi32/bin/LLVMgold.dll': '205f648a4f52ba0fe95809df46e6e9b1d69bb0e4da6a6d78a1c967913ea892e9',
  'pi32/bin/llvm-objcopy.exe': '9e5fca782ee15f8ffe56478c865fbc336e1cb91303c8eb2dd5d683b408f8551d',
  'pi32/bin/llvm-nm.exe': '12eb85d0d2f890e7ee425ed50646910fd344ae311d4f7b9e9848594f74fcf519',
  'pi32/lib/clang/4.0.1/include/stdint.h': 'da3b1c3c671d453db5dca24217e4c0da9b91c797dbab9b3477593db2d0e80588',
};

describe('extractInnoSetup (JieLi toolchain 2.5.3 installer)', () => {
  it.skipIf(!REAL_INSTALLER_PRESENT)(
    `unpacks all 1927 toolchain files with the vendor's hashes, without running the installer${SKIP_REASON}`,
    () => {
      const installer = readFileSync(REAL_INSTALLER);
      expect(installer.length).toBe(52_860_672);
      expect(createHash('sha256').update(installer).digest('hex')).toBe(REAL_INSTALLER_SHA256);

      const info = readInnoSetup(installer);
      expect(info.dataVersion).toBe('5.5.7 (u)');
      expect(info.offset0).toBe(52_402_670);
      expect(info.offset1).toBe(121_344);
      expect(info.files).toHaveLength(1929);
      expect(info.data).toHaveLength(1928);
      expect(info.headerStrings[0]).toBe('JL toolchain');

      const hashes = new Map<string, string>();
      const paths = new Set<string>();
      let bytes = 0;
      let lastFraction = -1;
      let monotonic = true;
      const result = extractInnoSetup(installer, {
        select: selectJl,
        onFile: (relPath, data) => {
          paths.add(relPath);
          bytes += data.length;
          if (relPath in VENDOR_SHA256) hashes.set(relPath, createHash('sha256').update(data).digest('hex'));
        },
        onProgress: (fraction) => {
          if (fraction < lastFraction) monotonic = false;
          lastFraction = fraction;
        },
      });

      expect(result.files).toBe(1927);
      expect(result.bytes).toBe(bytes);
      expect(result.skipped).toEqual(['{tmp}\\psvince.dll', '{uninstallexe}']);
      expect(paths.size).toBe(1926); // one file is installed under two entries
      expect(monotonic).toBe(true);
      expect(lastFraction).toBe(1);
      for (const [relPath, sha256] of Object.entries(VENDOR_SHA256)) {
        expect(hashes.get(relPath), relPath).toBe(sha256);
      }
    },
    300_000,
  );
});
