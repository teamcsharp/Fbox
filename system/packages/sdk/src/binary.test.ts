/**
 * Binary tooling tests: ELF reader, link-map parser and size attribution, diagnostics, packers, flash map, diff.
 * Fixtures in __fixtures__ were generated for these tests (see its README); the vendor packages are used
 * only when present and each such case skips with a reason otherwise.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFwsc, parseFwsc } from '@fm1box/hub';
import { getHardwareProfile } from '@fm1box/project-model';
import {
  COMMUNITY_FM1, EM_PI32V2, ElfError, FM1, OFFICIAL_MAX_APP, PackError, assembleXipImage, buildCommunityFlash, buildFlashMap, buildOfficialFlash,
  chipKeyBlob, concatSections, diffImages, elfLargestSymbols, elfSection, elfSizes, elfSymbol, flashSourceFromBytes, flashSourceFromPackage,
  formatDiagnostic, lz4BlockCompress, lz4BlockDecompress, parseCompilerOutput, parseDepFile, parseElf32, parseLinkMap, parseLinkerOutput, sizeBreakdown,
  summarizeDiagnostics, wrapLoader,
} from './index';

const fx = (name: string): string => resolve(__dirname, '__fixtures__', name);
const bytes = (name: string): Uint8Array => new Uint8Array(readFileSync(fx(name)));
const text = (name: string): string => readFileSync(fx(name), 'utf8');
const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const vendor = resolve(__dirname, '../../../../vendor');
const STOCK = resolve(vendor, 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc');
const DINGHY = resolve(vendor, 'hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc');

describe('ELF32 reader (pi32v2, e_machine 241)', () => {
  const elf = parseElf32(bytes('tiny.elf'), { requireMachine: EM_PI32V2 });

  it('reads the header, sections and symbols of a linked executable', () => {
    expect(elf.machine).toBe(241);
    expect(elf.type).toBe(2);
    expect(elf.entry).toBe(0x02000120);
    const t = elfSection(elf, '.text')!;
    expect(t.addr).toBe(0x02000120);
    expect(t.alloc && t.exec && !t.nobits).toBe(true);
    expect(elfSection(elf, '.bss')!.nobits).toBe(true);
    expect(elfSymbol(elf, '_start')).toMatchObject({ value: 0x02000120, type: 'func', bind: 'global', section: '.text' });
    expect(elfSymbol(elf, 'font_table')).toMatchObject({ size: 128, type: 'object' });
    expect(elfSymbol(elf, 'unused_function')).toBeUndefined(); // --gc-sections removed it
    expect(elfSymbol(elf, '_data_load')!.section).toBe('*ABS*');
  });

  it('sizes match the section headers and split load / zero-initialised bytes', () => {
    const s = elfSizes(elf);
    const by = Object.fromEntries(s.sections.map((x) => [x.name, x]));
    expect(by['.bss'].size).toBe(1024);
    expect(by['.pool'].size).toBe(512);
    expect(by['.data'].size).toBe(4);
    expect(s.bssBytes).toBe(1024 + 512);
    expect(s.dataBytes).toBe(4);
    expect(s.loadBytes).toBe(by['.text'].size + 4);
    expect(elfLargestSymbols(elf, 3)[0].name).toBe('big_buffer');
  });

  it('reads a relocatable object and rejects what is not an ELF32 LE file', () => {
    const o = parseElf32(bytes('tiny.o'));
    expect(o.type).toBe(1);
    expect(o.sections.some((s) => s.name === '.text.helper')).toBe(true);
    expect(o.symbols.some((s) => s.name === 'unused_function')).toBe(true);
    expect(() => parseElf32(new Uint8Array(64))).toThrow(ElfError);
    expect(() => parseElf32(bytes('tiny.elf').subarray(0, 300))).toThrow(/outside|truncated/i);
    expect(() => parseElf32(bytes('tiny.elf'), { requireMachine: 40 })).toThrow(/machine is 241/);
  });

  it('cuts the app image: .text first, .data at its load address, padded to a word', () => {
    const img = assembleXipImage(elf);
    const dataLoad = elfSymbol(elf, '_data_load')!.value;
    expect(img.parts.map((p) => p.section)).toEqual(['.text', '.data']);
    expect(img.parts[1].offset).toBe(dataLoad - FM1.APP_XIP);
    expect(img.image.length % 4).toBe(0);
    expect([...img.image.subarray(img.parts[1].offset, img.parts[1].offset + 4)]).toEqual([7, 0, 0, 0]); // counter = TINY_START
    expect(concatSections(elf, ['.text', '.nope', '.data']).image.length).toBe(img.parts[0].size + 4);
    expect(() => assembleXipImage(elf, 0x02000000)).toThrow(PackError);
  });
});

describe('GNU ld link map', () => {
  const map = parseLinkMap(text('tiny.map'));
  const elf = parseElf32(bytes('tiny.elf'));

  it('parses memory regions, output sections, inputs, symbols, discarded sections and assignments', () => {
    expect(map.format).toBe('gnu-ld');
    expect(map.memory.map((m) => m.name)).toEqual(['XIP', 'RAM', 'POOL']);
    expect(map.memory[0]).toMatchObject({ origin: 0x02000120, length: 0x1000 });
    const t = map.sections.find((s) => s.name === '.text')!;
    expect(t.address).toBe(0x02000120);
    expect(t.inputs[0]).toMatchObject({ name: '.text.crt0', object: 'tiny.o', archive: null });
    expect(t.inputs[0].symbols[0]).toEqual({ name: '_start', address: 0x02000120 });
    expect(map.sections.find((s) => s.name === '.data')!.loadAddress).toBe(elfSymbol(elf, '_data_load')!.value);
    expect(map.discarded.some((d) => d.name === '.text.unused_function')).toBe(true);
    expect(map.assignments.find((a) => a.name === '_ustack_top')!.value).toBe(0x01c7a000);
    expect(() => parseLinkMap('hello')).toThrow(/Not a GNU ld/);
  });

  it('attributes every byte: totals agree with the ELF, categories separate fonts, DSP tables, data and bss', () => {
    const b = sizeBreakdown(map, { elf });
    const sizes = elfSizes(elf);
    expect(b.totals.flash).toBe(sizes.loadBytes);
    expect(b.totals.ram).toBe(sizes.dataBytes + sizes.bssBytes);
    const cat = Object.fromEntries(b.byCategory.map((c) => [c.category, c]));
    expect(cat.fonts.flash).toBe(128);
    expect(cat['dsp-tables'].flash).toBe(64);
    expect(cat.bss.ram).toBe(1536);
    expect(cat.bss.flash).toBe(0);
    expect(cat.data).toMatchObject({ flash: 4, ram: 4 });
    expect(cat['app-code'].flash).toBeGreaterThan(0);
    expect(b.byCategory.reduce((n, c) => n + c.flash, 0)).toBe(b.totals.flash);
    expect(b.byObject.find((o) => o.key === 'tiny.o')!.flash).toBe(b.totals.flash - (cat.fill?.flash ?? 0));
    const sym = Object.fromEntries(b.bySymbol.map((s) => [s.name, s]));
    expect(sym.big_buffer).toMatchObject({ size: 1024, region: 'ram', category: 'bss' });
    expect(sym.font_table).toMatchObject({ size: 128, region: 'flash', category: 'fonts' });
    expect(sym.helper.region).toBe('flash');
    expect(b.memory.find((m) => m.name === 'RAM')).toMatchObject({ used: 1028, free: 2048 - 1028 });
    expect(b.stackHeap.find((s) => s.name === '_ustack_top')!.bytes).toBe(0x01c7a000 - 0x01c74100);
  });

  it('works without an ELF (sizes from the map alone) and reads the ld.lld column format', () => {
    const b = sizeBreakdown(map);
    expect(b.totals.ram).toBe(1024 + 512 + 4);
    const lld = parseLinkMap(['     VMA      LMA     Size Align Out     In      Symbol', ' 2000120  2000120       40     4 .text', ' 2000120  2000120       30     2         a.o:(.text.main)', ' 2000120  2000120        0     1                 main', ' 1c08000  2000160        8     4 .data', ' 1c08000  2000160        8     4         lib/libx.a(b.o):(.data.v)'].join('\n'));
    expect(lld.format).toBe('lld');
    expect(lld.sections[0].inputs[0]).toMatchObject({ name: '.text.main', object: 'a.o', size: 0x30 });
    expect(lld.sections[0].inputs[0].symbols[0].name).toBe('main');
    expect(lld.sections[1]).toMatchObject({ loadAddress: 0x2000160 });
    expect(lld.sections[1].inputs[0]).toMatchObject({ archive: 'lib/libx.a', object: 'b.o' });
  });
});

describe('diagnostics from captured clang 4.0.1 / GNU ld output', () => {
  it('parses errors with file, line, column, snippet and a hint', () => {
    const d = parseCompilerOutput(text('clang-errors-2.txt'));
    expect(d).toHaveLength(2);
    expect(d[1]).toMatchObject({ severity: 'error', file: 'bad.c', line: 8, col: 13, code: 'undeclared-identifier', symbol: 'undeclared_thing', tool: 'cc' });
    expect(d[1].hint).toContain('undeclared_thing');
    expect(d[1].snippet).toBe('int x = undeclared_thing + 1');
    const fatal = parseCompilerOutput(text('clang-errors.txt'));
    expect(fatal[0]).toMatchObject({ severity: 'error', line: 3, col: 10, code: 'include-not-found', symbol: 'missing_header.h' });
  });

  it('parses warnings with their -W flag and keeps Windows drive-letter paths intact', () => {
    const w = parseCompilerOutput(text('clang-warnings.txt'));
    expect(w.map((x) => x.severity)).toEqual(['warning', 'warning']);
    expect(w[0]).toMatchObject({ file: 'warn.c', line: 5, col: 12, code: 'implicit-function', symbol: 'not_declared' });
    expect(w[0].message).not.toContain('[-W');
    expect(w[1].code).toBe('unused-variable');
    const win = parseCompilerOutput('C:\\Users\\A B\\proj\\src\\app.c:12:5: error: unknown type name \'uint8_t\'\n    uint8_t x;\n    ^\n');
    expect(win[0]).toMatchObject({ file: 'C:/Users/A B/proj/src/app.c', line: 12, col: 5, code: 'unknown-type' });
    expect(win[0].hint).toContain('stdint.h');
    expect(summarizeDiagnostics(w)).toMatchObject({ errors: 0, warnings: 2 });
    expect(formatDiagnostic(w[1])).toMatch(/^warn\.c:4:14: warning: unused variable/);
  });

  it('parses linker errors: undefined reference with its function, region overflow', () => {
    const d = parseLinkerOutput(text('ld-errors.txt'));
    const undef = d.find((x) => x.code === 'undefined-symbol')!;
    expect(undef).toMatchObject({ severity: 'error', file: 'undef.c', symbol: 'missing_symbol', tool: 'ld' });
    expect(undef.message).toContain('in function _start');
    const over = d.find((x) => x.code === 'region-overflow' && /overflowed/.test(x.message))!;
    expect(over.hint).toMatch(/RAM .* 2048 bytes/);
    expect(d.find((x) => x.code === 'undefined-symbol-reloc')!.hint).toContain('missing_symbol');
    expect(d.every((x) => x.severity === 'error')).toBe(true);
    expect(parseLinkerOutput('a.o: In function `f\':\na.c:(.text.f+0x4): undefined reference to `__udivdi3\'\n')[0]).toMatchObject({ code: 'div64' });
    expect(parseLinkerOutput('a.o:(.text.f+0x4): undefined reference to `printf\'\n')[0].code).toBe('no-libc');
  });

  it('parses -MD dependency files (continuations, Windows paths, escaped spaces)', () => {
    const deps = parseDepFile(text('tiny.o.d'));
    expect(deps[0]).toBe('tiny.c');
    expect(deps[2]).toBe('tiny.h');
    expect(deps[1]).toMatch(/^C:\\.*stdint\.h$/);
    expect(parseDepFile('obj/a.o: src/a.c \\\n  C:\\Program\\ Files\\x\\y.h src/b\\ c.h\n')).toEqual(['src/a.c', 'C:\\Program Files\\x\\y.h', 'src/b c.h']);
    expect(parseDepFile('no colon here')).toEqual([]);
  });
});

describe('packers', () => {
  it('LZ4 block compressor round-trips and the loader wrapper has valid heads', () => {
    const src = new Uint8Array(9000);
    for (let i = 0; i < src.length; i++) src[i] = (i * 7 + (i >> 5)) & 0x3f;
    const c = lz4BlockCompress(src.subarray(0, 4096));
    expect(c.length).toBeLessThan(4096);
    expect([...lz4BlockDecompress(c)]).toEqual([...src.subarray(0, 4096)]);
    expect([...lz4BlockDecompress(lz4BlockCompress(new Uint8Array(0)))]).toEqual([]);
    expect([...lz4BlockDecompress(lz4BlockCompress(Uint8Array.from([1, 2, 3])))]).toEqual([1, 2, 3]);
    const ota = wrapLoader(src);
    expect(String.fromCharCode(...ota.subarray(16, 31))).toBe('usb_hid_ota.bin');
    // outer head is 32 bytes; the inner head carries the image length at +4 and the load address at +8
    expect(ota[36] | (ota[37] << 8) | (ota[38] << 16) | (ota[39] << 24)).toBe(src.length);
    expect((ota[40] | (ota[41] << 8) | (ota[42] << 16) | (ota[43] << 24)) >>> 0).toBe(FM1.LOADER_LOAD); // inner head: load address
    expect(() => wrapLoader(new Uint8Array(0))).toThrow(PackError);
  });

  it('builds a community flash image that the shared codec reads back with every CRC valid', () => {
    const app = new Uint8Array(5000).map((_, i) => (i * 13) & 0xff);
    const res = { uboot: new Uint8Array(64).fill(0x11), cfgTool: new Uint8Array(383).fill(0x22), eqCfg: new Uint8Array(100).fill(0x33) };
    const f = buildCommunityFlash(app, res);
    expect(f.flashRaw.length).toBe(COMMUNITY_FM1.flashSize);
    const pkg = parseFwsc(buildFwsc({ flash: f.flashRaw, flashIsRaw: true, ota: wrapLoader(app.subarray(0, 600)), identity: 'FM-1_7300', padTail: false }), { strict: false });
    const L = pkg.flashLayout;
    expect(pkg.identity).toBe('FM-1_7300');
    expect(L.chipKey).toBe(0x980f);
    expect(L.appArea).toMatchObject({ entry: 0x02000120, crcOk: true });
    expect(L.appImage).toMatchObject({ start: 0x4120, end: 0x4120 + COMMUNITY_FM1.appSlot, crcOk: true });
    expect([...pkg.flash.subarray(0x4120, 0x4120 + 16)]).toEqual([...app.subarray(0, 16)]);
    expect(L.extraAreas[0].records[0]).toMatchObject({ name: 'eq_cfg_hw.bin', dataCrcOk: true });
    expect(() => buildCommunityFlash(new Uint8Array(COMMUNITY_FM1.appSlot + 1), res)).toThrow(/slot/);
    expect(chipKeyBlob(0x980f)).toHaveLength(34);
  });

  it.skipIf(!existsSync(DINGHY))('reproduces the flash image of an upstream Felucca-family release from its own parts [skips without vendor/hub-samples/dinghy-0.6.1]', () => {
    const pkg = parseFwsc(new Uint8Array(readFileSync(DINGHY)));
    const L = pkg.flashLayout;
    const file = (name: string): Uint8Array => {
      const r = [...L.appArea!.records, ...L.extraAreas.flatMap((a) => a.records)].find((x) => x.name === name)!;
      return pkg.flash.slice(r.range!.start, r.range!.end);
    };
    let app = file('app.bin');
    let n = app.length;
    while (n > 0 && app[n - 1] === 0xff) n--;
    app = app.slice(0, Math.ceil(n / 4) * 4);
    const rebuilt = buildCommunityFlash(app, { uboot: pkg.flashRaw.slice(L.uboot!.start, L.uboot!.end), cfgTool: file('cfg_tool.bin'), eqCfg: file('eq_cfg_hw.bin') });
    expect(sha256(rebuilt.flashRaw)).toBe(sha256(pkg.flashRaw));
    const whole = buildFwsc({ flash: rebuilt.flashRaw, flashIsRaw: true, ota: pkg.ota, identity: pkg.identity, padTail: false });
    expect(sha256(whole)).toBe('3850a141d3d7d21c360dc763c0da1dff1fd4f46d3b03d737e86386799872d81c');
  });

  it('builds the official FM1 Open layout (Package.cs) and enforces its limits', () => {
    // a minimal valid uboot.boot: one bank
    const uboot = new Uint8Array(14488);
    const crc = (b: Uint8Array, s: number, n: number): number => { let v = 0; for (let i = s; i < s + n; i++) { v ^= b[i] << 8; for (let k = 0; k < 8; k++) v = v & 0x8000 ? ((v << 1) ^ 0x1021) & 0xffff : (v << 1) & 0xffff; } return v; };
    uboot[0] = 1; uboot[2] = 0x00; uboot[3] = 0x01; uboot[8] = 16; // 1 bank, length 256 at offset 16
    for (let i = 16; i < 272; i++) uboot[i] = i & 0xff;
    const body = crc(uboot, 16, 256); uboot[12] = body & 0xff; uboot[13] = body >> 8;
    const head = crc(uboot, 0, 14); uboot[14] = head & 0xff; uboot[15] = head >> 8;
    const res = { uboot, bootConfig: new Uint8Array(721).fill(0x20), cfgTool: new Uint8Array(383).fill(0x44) };
    const app = new Uint8Array(40000).map((_, i) => (i * 31) & 0xff);
    const f = buildOfficialFlash(app, res);
    expect(f.flashRaw.length % 4096).toBe(0);
    expect(f.report).toMatchObject({ USER_RESERVED_START: 0xff000 - 536576, BTIF_RESERVED_START: 0xff000 - 536576 - 4096, user_bytes: 536576 });
    const pkg = parseFwsc(buildFwsc({ flash: f.flashRaw, flashIsRaw: true, ota: new Uint8Array(100).fill(1), identity: 'FM-1_8000014' }));
    expect(pkg.warnings).toEqual([]);
    expect(pkg.flashLayout.appImage).toMatchObject({ start: 0x4120, end: 0x4120 + 40000, crcOk: true });
    expect(pkg.flashLayout.extraAreas[0].name).toBe('EXT_RESERVED');
    expect(() => buildOfficialFlash(new Uint8Array(OFFICIAL_MAX_APP + 1), res)).toThrow(/at most 453921/);
    expect(() => buildOfficialFlash(app, { ...res, cfgTool: new Uint8Array(10) })).toThrow(PackError);
  });
});

describe('flash map and image diff', () => {
  const profile = getHardwareProfile('fm1');
  const res = { uboot: new Uint8Array(64).fill(0x11), cfgTool: new Uint8Array(383).fill(0x22), eqCfg: new Uint8Array(100).fill(0x33) };
  const mk = (seed: number, id: string): Uint8Array => buildFwsc({ flash: buildCommunityFlash(new Uint8Array(3000).map((_, i) => (i * seed) & 0xff), res).flashRaw, flashIsRaw: true, ota: new Uint8Array(64).fill(seed), identity: id, padTail: false });

  it('maps a build output: verified regions, protected ranges from the profile, nothing invented', () => {
    const m = buildFlashMap(flashSourceFromBytes(mk(3, 'FM-1_7300'), 'build'), profile);
    expect(m.flashBytes).toBe(1048576);
    expect(m.recognized).toBe(true);
    expect(m.app).toMatchObject({ start: 0x4120, slotBytes: 0x8dfbc, usedBytes: 3000 });
    const names = m.regions.map((r) => r.name);
    expect(names.slice(0, 2)).toEqual(['boot head', 'app area']);
    expect(m.regions.find((r) => r.name === 'boot head')).toMatchObject({ protected: true, source: 'image-directory', inImage: true });
    expect(m.regions.find((r) => r.name === 'key_mac')).toMatchObject({ start: 0xff000, protected: true, inImage: false });
    expect(m.regions.find((r) => r.name === 'VM')).toMatchObject({ kind: 'storage', start: 0x93000, inImage: false, usedBytes: null });
    const unknown = m.regions.filter((r) => r.kind === 'unknown');
    expect(unknown).toHaveLength(1);
    expect(unknown[0]).toMatchObject({ start: 0xfc000, end: 0xff000, source: 'not-declared' });
    expect(m.protectRecord).toEqual({ start: 0, end: 0x93000 });
    // contiguous cover of the whole flash, no overlap
    let at = 0;
    for (const r of m.regions) { expect(r.start).toBe(at); at = r.end; }
    expect(at).toBe(1048576);
    const raw = buildFlashMap(flashSourceFromBytes(new Uint8Array(4096).fill(0xa5), 'junk'), profile);
    expect(raw.recognized).toBe(false);
    expect(raw.regions[0].kind).toBe('unknown');
  });

  it('diffs two images by region and flags changes in protected ranges', () => {
    const a = flashSourceFromBytes(mk(3, 'FM-1_7300'), 'installed');
    const b = flashSourceFromBytes(mk(5, 'FM-1_7300'), 'build');
    expect(diffImages(a, a, profile)).toMatchObject({ identical: true, totalChangedBytes: 0, summary: 'The images are identical.' });
    const d = diffImages(a, b, profile);
    expect(d.identical).toBe(false);
    const row = Object.fromEntries(d.regions.map((r) => [r.name, r]));
    expect(row['boot head']).toMatchObject({ status: 'identical', protected: true });
    expect(row['app area'].status).toBe('changed');
    expect(row['app area / app.bin'].changedBytes).toBeGreaterThan(2000);
    expect(row['app area / cfg_tool.bin'].status).toBe('identical');
    expect(row.VM.status).toBe('not-in-images');
    expect(d.protectedChanges).toEqual([]);
    expect(d.totalChangedSectors).toBeGreaterThanOrEqual(1);
    // a different boot loader is a protected change
    const c = flashSourceFromBytes(buildFwsc({ flash: buildCommunityFlash(new Uint8Array(3000), { ...res, uboot: new Uint8Array(64).fill(0x99) }).flashRaw, flashIsRaw: true, ota: new Uint8Array(64), identity: 'FM-1_7300', padTail: false }), 'other boot');
    const p = diffImages(a, c, profile);
    expect(p.protectedChanges[0]).toMatch(/^boot head/);
    expect(p.summary).toContain('PROTECTED');
  });

  it.skipIf(!existsSync(STOCK))('reads the stock FM-1_015 package: layout of docs/discovery §1.5, and a diff against a build [skips without vendor/upstream/m-vave__fm1_open]', () => {
    const stock = parseFwsc(new Uint8Array(readFileSync(STOCK)));
    const m = buildFlashMap(flashSourceFromPackage(stock, 'stock V15'), profile);
    const r = Object.fromEntries(m.regions.map((x) => [x.name, x]));
    expect(m.identity).toBe('FM-1_015');
    expect(m.entryPoint).toBe(0x02000120);
    expect(r['boot head']).toMatchObject({ start: 0, end: 0x4000, protected: true });
    expect(r['boot head'].files.map((f) => f.name)).toEqual(['uboot.boot', 'isd_config.ini']);
    expect(r['app area']).toMatchObject({ start: 0x4000, end: 0x93000 });
    expect(r.VM).toMatchObject({ start: 0x93000, end: 0xe9000 });
    expect(r.BTIF).toMatchObject({ start: 0xe9000, end: 0xea000, protected: true });
    expect(r.USR).toMatchObject({ start: 0xea000, end: 0xfc000 });
    expect(m.app).toMatchObject({ start: 0x4120, slotBytes: 581564, crcOk: true });
    const d = diffImages(flashSourceFromPackage(stock, 'stock V15'), flashSourceFromBytes(mk(3, 'FM-1_7300'), 'build'), profile);
    expect(d.regions.find((x) => x.name === 'app area / app.bin')!.status).toBe('changed');
    expect(d.protectedChanges.some((x) => x.startsWith('boot head'))).toBe(true); // stock ships another uboot.boot
  });
});
