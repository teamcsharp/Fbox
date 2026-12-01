import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildFwsc } from './fwsc';
import {
  ArchiveError, commonTopDirectory, listZip, looksLikeFwsc, readZipEntry, sniffContent, unsafePathReason, validateArchive, type ArchiveErrorCode, type ZipEntry,
} from './safety';
import { randomBytes, readBytes, SAMPLES, skipReason } from './test-helpers';

/** Minimal zip writer for hostile archives (stored members; names and attributes are taken verbatim). */
export function rawZip(members: Array<{ name: string; data?: Uint8Array; unixMode?: number; flags?: number; method?: number; declaredSize?: number }>): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: number): number[] => [v & 255, (v >>> 8) & 255];
  const u32 = (v: number): number[] => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const m of members) {
    const name = enc.encode(m.name);
    const data = m.data ?? new Uint8Array(0);
    const size = m.declaredSize ?? data.length;
    const local = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(m.flags ?? 0x800), ...u16(m.method ?? 0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(size), ...u16(name.length), ...u16(0), ...name, ...data]);
    chunks.push(local);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(m.unixMode !== undefined ? (3 << 8) | 20 : 20), ...u16(20), ...u16(m.flags ?? 0x800), ...u16(m.method ?? 0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(m.unixMode !== undefined ? (m.unixMode << 16) >>> 0 : 0), ...u32(offset), ...name]));
    offset += local.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(members.length), ...u16(members.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  const out = new Uint8Array(offset + cdSize + eocd.length);
  let p = 0;
  for (const c of [...chunks, ...central, eocd]) { out.set(c, p); p += c.length; }
  return out;
}

function archiveCode(fn: () => unknown): ArchiveErrorCode | 'ok' | 'raw-error' {
  try { fn(); return 'ok'; } catch (err) { return err instanceof ArchiveError ? err.code : 'raw-error'; }
}

describe('content sniffing (by bytes, not by name)', () => {
  it('recognises packages, images, archives and text', () => {
    const fwsc = buildFwsc({ flash: randomBytes(16384, 1), ota: randomBytes(64, 2), identity: 'FM-1_T', flashIsRaw: true });
    expect(sniffContent(fwsc).type).toBe('fwsc');
    expect(looksLikeFwsc(fwsc)).toBe(true);
    expect(looksLikeFwsc(randomBytes(4096, 3))).toBe(false);
    expect(sniffContent(zipSync({ 'a.txt': strToU8('x') })).type).toBe('zip');
    const elf = new Uint8Array(64);
    elf.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]);
    elf[16] = 2; elf[18] = 241;
    expect(sniffContent(elf)).toMatchObject({ type: 'elf', elf: { bits: 32, endianness: 'little', machine: 241, kind: 2 } });
    expect(sniffContent(elf).detail).toMatch(/pi32v2/);
    expect(sniffContent(strToU8('%PDF-1.6\n')).type).toBe('pdf');
    expect(sniffContent(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])).type).toBe('png');
    expect(sniffContent(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])).type).toBe('jpeg');
    expect(sniffContent(new Uint8Array([0x1f, 0x8b, 8])).type).toBe('gzip');
    expect(sniffContent(strToU8('# Readme\n\nHello')).type).toBe('text');
    expect(sniffContent(strToU8('<!DOCTYPE html><html></html>')).type).toBe('html');
    expect(sniffContent(randomBytes(5000, 9)).type).toBe('bin');
    expect(sniffContent(new Uint8Array(0)).type).toBe('bin');
    expect(sniffContent(new Uint8Array(8192)).type).toBe('bin'); // all zero is not a flash image
  });

  const stock = SAMPLES[3];
  it.skipIf(!stock.path)(`a renamed package and a raw flash image are still recognised${skipReason(stock)}`, async () => {
    const { parseFwsc } = await import('./fwsc');
    const bytes = readBytes(stock.path!);
    expect(sniffContent(bytes).type).toBe('fwsc');
    const p = parseFwsc(bytes);
    expect(sniffContent(p.flashRaw)).toMatchObject({ type: 'flash-image' });
    const dump = new Uint8Array(0x100000).fill(0xff);
    dump.set(p.flashRaw);
    expect(sniffContent(dump).detail).toMatch(/1 MiB \(full chip dump\)/);
  });
});

describe('archive safety', () => {
  it('path rejection matrix', () => {
    const bad: Array<[string, RegExp]> = [
      ['../evil.txt', /traversal/], ['a/../../evil.txt', /traversal/], ['a\\..\\..\\evil.txt', /traversal/], ['/etc/passwd', /absolute/], ['\\Windows\\system32\\x.dll', /absolute/],
      ['C:\\Windows\\x.dll', /drive letter/], ['c:evil.txt', /drive letter/], ['\\\\server\\share\\x', /absolute/], ['a/CON', /device name/], ['a/nul.txt', /device name/], ['COM1', /device name/],
      ['lpt9.log', /device name/], ['a/b:stream', /reserved character/], ['a/what?.txt', /reserved character/], ['a/trailing./x', /dot or space/], ['a/trailing /x', /dot or space/],
      ['a/\u0000b', /control character/], ['a//b/./c', /segment/], ['', /empty/], ['x'.repeat(500), /too long/], [Array(60).fill('d').join('/'), /too deep/],
    ];
    for (const [name, why] of bad) expect(unsafePathReason(name), JSON.stringify(name)).toMatch(why);
    for (const ok of ['README.md', 'src/main.c', 'docs/manual v2.pdf', 'a/b/c/', 'console.c', 'com.example/x', 'nul-terminated.txt', 'ünïcode/ファイル.md']) expect(unsafePathReason(ok), ok).toBeNull();
  });

  it('zip-slip matrix: one unsafe member rejects the whole archive and nothing is read', () => {
    const good = { name: 'ok/readme.md', data: strToU8('fine') };
    const cases: Array<[string, Parameters<typeof rawZip>[0][number], ArchiveErrorCode]> = [
      ['parent traversal', { name: '../../outside.txt', data: strToU8('x') }, 'unsafe_archive'],
      ['nested traversal', { name: 'ok/../../outside.txt', data: strToU8('x') }, 'unsafe_archive'],
      ['backslash traversal', { name: 'ok\\..\\..\\outside.txt', data: strToU8('x') }, 'unsafe_archive'],
      ['absolute path', { name: '/tmp/outside.txt', data: strToU8('x') }, 'unsafe_archive'],
      ['drive letter', { name: 'C:/Users/Public/outside.txt', data: strToU8('x') }, 'unsafe_archive'],
      ['device name', { name: 'ok/AUX.txt', data: strToU8('x') }, 'unsafe_archive'],
      ['symlink', { name: 'ok/link', data: strToU8('/etc/passwd'), unixMode: 0o120777 }, 'unsafe_archive'],
      ['alternate data stream', { name: 'ok/file.txt:hidden', data: strToU8('x') }, 'unsafe_archive'],
      ['duplicate differing only in case', { name: 'OK/README.md', data: strToU8('x') }, 'unsafe_archive'],
      ['encrypted member', { name: 'ok/secret.txt', data: strToU8('x'), flags: 0x801 }, 'encrypted_archive'],
      ['unknown compression', { name: 'ok/lzma.bin', data: strToU8('x'), method: 14 }, 'unsupported_compression'],
    ];
    for (const [label, member, code] of cases) {
      const zip = rawZip([good, member]);
      expect(archiveCode(() => validateArchive(listZip(zip))), label).toBe(code);
    }
    const ok = validateArchive(listZip(rawZip([good, { name: 'ok/', data: new Uint8Array(0) }, { name: 'ok/src/a.c', data: strToU8('int x;') }])));
    expect(ok.map((f) => f.path)).toEqual(['ok/readme.md', 'ok/src/a.c']);
    try {
      validateArchive(listZip(rawZip([good, { name: '../a', data: strToU8('x') }, { name: '/b', data: strToU8('x') }])));
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ArchiveError);
      expect((err as ArchiveError).entries).toEqual([{ name: '../a', reason: 'parent traversal (..)' }, { name: '/b', reason: 'absolute path' }]);
      expect((err as ArchiveError).message).toMatch(/Nothing was extracted/);
    }
  });

  it('caps: file count, total size, per-file size, declared-size lies, zip64, damage', () => {
    const many = rawZip(Array.from({ length: 12 }, (_, i) => ({ name: `f${i}.txt`, data: strToU8('x') })));
    expect(archiveCode(() => validateArchive(listZip(many), { maxFiles: 10, maxTotalBytes: 1e9, maxFileBytes: 1e9 }))).toBe('too_many_files');
    expect(archiveCode(() => validateArchive(listZip(many), { maxFiles: 100, maxTotalBytes: 5, maxFileBytes: 1e9 }))).toBe('archive_too_large');
    expect(archiveCode(() => validateArchive(listZip(rawZip([{ name: 'big.bin', data: new Uint8Array(100) }])), { maxFiles: 10, maxTotalBytes: 1e9, maxFileBytes: 50 }))).toBe('archive_too_large');

    // a deflate member that claims to be tiny but inflates to 1 MiB is refused when read
    const bomb = zipSync({ 'bomb.bin': new Uint8Array(1024 * 1024) }, { level: 9 });
    const entries = listZip(bomb);
    expect(entries[0].size).toBe(1024 * 1024);
    const lying: ZipEntry = { ...entries[0], size: 100 };
    expect(archiveCode(() => readZipEntry(bomb, lying))).toBe('corrupt_archive');
    expect(readZipEntry(bomb, entries[0]).length).toBe(1024 * 1024);
    // ... and one that claims to be huge is refused before any inflation
    expect(archiveCode(() => validateArchive([{ ...entries[0], size: 2 ** 31 }]))).toBe('archive_too_large');

    expect(archiveCode(() => listZip(strToU8('not a zip at all, just text that is long enough')))).toBe('not_a_zip');
    expect(archiveCode(() => listZip(new Uint8Array(4)))).toBe('not_a_zip');
    const z = rawZip([{ name: 'a.txt', data: strToU8('hello') }]);
    const zip64 = z.slice();
    zip64[zip64.length - 22 + 10] = 0xff; zip64[zip64.length - 22 + 11] = 0xff;
    expect(archiveCode(() => listZip(zip64))).toBe('zip64_unsupported');
    const cut = z.slice();
    cut[cut.length - 22 + 16] = 0xf0; // central directory offset past the end
    expect(archiveCode(() => listZip(cut))).toBe('corrupt_archive');
    const e = listZip(z)[0];
    expect(new TextDecoder().decode(readZipEntry(z, e))).toBe('hello');
    expect(archiveCode(() => readZipEntry(z, { ...e, localHeaderOffset: 3 }))).toBe('corrupt_archive');
    expect(archiveCode(() => readZipEntry(z, { ...e, compressedSize: 9999 }))).toBe('corrupt_archive');
    for (let i = 0; i < 200; i++) expect(archiveCode(() => validateArchive(listZip(randomBytes(64 + i, i + 1))))).not.toBe('raw-error');
  });

  it('round-trips a normal archive and strips the single top directory GitHub adds', () => {
    const zip = zipSync({ 'repo-abc123/README.md': strToU8('# Hi'), 'repo-abc123/src/main.c': strToU8('int main(void){return 0;}'), 'repo-abc123/docs/manual.md': strToU8('## Controls') });
    const files = validateArchive(listZip(zip));
    expect(commonTopDirectory(files.map((f) => f.path))).toBe('repo-abc123');
    expect(commonTopDirectory(['a/x', 'b/y'])).toBeNull();
    expect(commonTopDirectory(['x'])).toBeNull();
    expect(new TextDecoder().decode(readZipEntry(zip, files.find((f) => f.path.endsWith('main.c'))!))).toBe('int main(void){return 0;}');
  });
});
