import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseFwsc } from '@fm1box/hub';
import { Disassembler, InsnKind, SweepTable, formatListingLine } from './disasm.ts';
import { FM1_TARGET, analyzeCode, applyMapSymbols, applyShapeSignatures, buildRegions, carveAssets, diffBinaries, flashToCpu, functionAt, memoryMapEntry, parseLinkerMap, previewAsset, shapeOfLinear } from './binary.ts';
import type { BinaryDiffInput, LayoutLike } from './binary.ts';
import { encodePng } from './png.ts';
import { STOCK_V15, STOCK_V16, WASM_PATH, skipNote, vendorPath } from './test-helpers.ts';

const hasWasm = existsSync(WASM_PATH);
const wasmNote = hasWasm ? '' : ' [SKIPPED: fm1box_anatomy.wasm is not built — run node scripts/build-anatomy.mjs]';
const dis = hasWasm ? new Disassembler(new Uint8Array(readFileSync(WASM_PATH))) : null;

function open(rel: string) {
  const path = vendorPath(rel)!;
  const pkg = parseFwsc(new Uint8Array(readFileSync(path)), { strict: false });
  const L = pkg.flashLayout;
  const code = pkg.flash.subarray(L.appImage!.start, L.appImage!.end);
  const base = flashToCpu(L.appImage!.start)!;
  return { pkg, L, code, base };
}
function analyse(rel: string): BinaryDiffInput & { sweepMs: number } {
  const { pkg, L, code, base } = open(rel);
  dis!.load(code, base);
  const t0 = performance.now();
  const sweep = dis!.sweep();
  const sweepMs = performance.now() - t0;
  const a = analyzeCode(code, sweep, { entry: L.appArea!.entry, classes: dis!.isaClasses(), flash: pkg.flash, codeFlashOffset: L.appImage!.start });
  const skip: Array<[number, number]> = [];
  for (const f of a.functions) skip.push([f.addr - base + L.appImage!.start, f.end - base + L.appImage!.start]);
  for (const s of a.strings) skip.push([s.flashOffset, s.flashOffset + s.length + 1]);
  return { label: pkg.identity, code: a, assets: carveAssets(pkg.flash, { skip }), regions: buildRegions(L as unknown as LayoutLike), appBytes: code.length, identity: pkg.identity, sweepMs };
}

describe('pi32v2 disassembler module', () => {
  it.skipIf(!hasWasm)(`decodes known words and renders operands from solved slots${wasmNote}`, () => {
    // nop; [--sp] = {rets, r5, r4}; rts
    dis!.load(new Uint8Array([0x00, 0x00, 0x75, 0x04, 0x80, 0x00]), 0x02000120);
    const lines = dis!.listing(0, 3);
    expect(lines.map((l) => [l.address, l.length, l.text])).toEqual([[0x02000120, 2, 'nop'], [0x02000122, 2, '[--sp] = {rets, r5, r4}'], [0x02000124, 2, 'rts']]);
    expect(lines[1]!.kind).toBe(InsnKind.PushRets);
    expect(lines[2]!.kind).toBe(InsnKind.Return);
    expect(formatListingLine(lines[2]!, 'fn_02000124')).toContain('fn_02000124:\n02000124  8000');
    expect(dis!.isaClasses().length).toBeGreaterThan(2900);
    expect(dis!.isaClasses().find((c) => c.name === 'fpu_add')?.group).toBe('fpu');
  });

  it.skipIf(!hasWasm)(`never traps or desynchronises on 10,000 random words${wasmNote}`, () => {
    let seed = 0x1234abcd;
    const rnd = (): number => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed; };
    const bytes = new Uint8Array(10_000 * 2 + 4);
    for (let i = 0; i < bytes.length; i++) bytes[i] = rnd() & 0xff;
    dis!.load(bytes, 0x02000000);
    const sweep = dis!.sweep();
    expect(sweep.offsets).toBe(bytes.length / 2);
    let valid = 0;
    for (let o = 0; o < bytes.length; o += 2) {
      const l = sweep.len(o);
      expect([0, 2, 4, 6]).toContain(l);
      expect(o + l).toBeLessThanOrEqual(bytes.length);
      if (l) { valid++; expect(sweep.kind(o)).toBeGreaterThan(0); } else expect(sweep.kind(o)).toBe(0);
    }
    expect(valid).toBeGreaterThan(1000);
    expect(sweep.traps).toEqual([]);
    expect(dis!.traps).toBe(0);
    // text rendering of every decodable word also stays inside the module
    const text = dis!.listing(0, 400);
    expect(text.length).toBe(400);
    for (const l of text) expect(l.length === 0 || l.text.length > 0).toBe(true);
  });
});

describe('binary analysis of real images', () => {
  const v15 = vendorPath(STOCK_V15), v16 = vendorPath(STOCK_V16);
  const skip15 = !hasWasm || !v15, skip16 = skip15 || !v16;
  let A: ReturnType<typeof analyse> | null = null, B: ReturnType<typeof analyse> | null = null;
  const a15 = (): ReturnType<typeof analyse> => (A ??= analyse(STOCK_V15));
  const a16 = (): ReturnType<typeof analyse> => (B ??= analyse(STOCK_V16));

  it.skipIf(skip15)(`stock V15: region map from the image directory${skipNote(STOCK_V15, v15)}${wasmNote}`, () => {
    const { regions } = a15();
    const r = (name: string) => regions.find((x) => x.name === name)!;
    expect(r('app.bin')).toMatchObject({ flashStart: 0x4120, flashEnd: 0x920dc, cpuStart: FM1_TARGET.entry, role: 'app', outsideImage: false });
    expect(r('boot head')).toMatchObject({ flashStart: 0, flashEnd: 0x4000, cpuStart: null, role: 'boot-head' });
    expect(r('VM')).toMatchObject({ flashStart: 0x93000, flashEnd: 0xe9000, role: 'storage', outsideImage: true });
    expect(r('USR')).toMatchObject({ flashStart: 0xea000, role: 'storage' });
    expect(r('app directory')).toMatchObject({ flashStart: 0x4000, flashEnd: 0x4120, role: 'directory' });
    expect(memoryMapEntry(0x11d04)?.name).toBe('SPI1 (LCD)');
    expect(memoryMapEntry(0x01c00010)?.kind).toBe('ram');
  });

  it.skipIf(skip15)(`stock V15: function discovery finds the documented entry point and measured coverage${skipNote(STOCK_V15, v15)}${wasmNote}`, () => {
    const { code, sweepMs } = a15();
    expect(code.entry).toBe(0x02000120);
    const entry = code.functions.find((f) => f.origin === 'entry')!;
    expect(entry.addr).toBe(0x02000120);
    expect(entry.name).toBe('entry');
    expect(entry.calls.length).toBeGreaterThan(2);
    expect(functionAt(code.functions, 0x02000122)).toBe(code.functions.indexOf(entry));
    // start-up copies code and data to RAM; calls into it resolve, so nothing leaves the image
    expect(code.ramCopy).toEqual({ ram: 0x01c00000, flash: 0x02084060, size: 0xa05c });
    expect(code.functions.some((f) => f.runAddr !== null)).toBe(true);
    expect(code.externalTargets.filter((t) => t.addr >= 0x02000000 && t.addr < 0x03000000)).toEqual([]);
    // measured decode coverage (recorded in tests/results by the matrix run as well)
    expect(code.coverage.reachedPctOfContent).toBeGreaterThan(65);
    expect(code.coverage.linearPctOfContent).toBeGreaterThan(95);
    expect(code.functions.length).toBeGreaterThan(2000);
    expect(code.origins.call).toBeGreaterThan(1200);
    expect(code.decoderTraps).toEqual([]);
    expect(code.unsupportedOnPath.length).toBeLessThan(40);
    expect(code.strings.some((s) => s.text === 'uboot.boot')).toBe(true);
    expect(code.stringTables.some((t) => t.strings.map((i) => code.strings[i]!.text).join('|').includes('Reverb|Delay'))).toBe(true);
    expect(code.peripheralRefs.some((p) => p.name === 'SPI1 (LCD)')).toBe(true);
    expect(code.constants.some((c) => c.value === 44100)).toBe(true);
    expect(sweepMs).toBeLessThan(30_000);
    console.log(`[anatomy] stock V15: sweep ${Math.round(sweepMs)} ms, ${code.functions.length} functions, reached ${code.coverage.reachedPctOfContent} % of non-padding bytes (linear upper bound ${code.coverage.linearPctOfContent} %), ${code.unsupportedOnPath.length} undecodable words on reached paths`);
  });

  it.skipIf(skip15)(`stock V15: listing at the entry point shows the start-up code${skipNote(STOCK_V15, v15)}${wasmNote}`, () => {
    const { code, base } = open(STOCK_V15);
    dis!.load(code, base);
    const lines = dis!.listing(0, 6);
    expect(lines[0]).toMatchObject({ address: 0x02000120, kind: InsnKind.Jump });
    expect(lines[0]!.text).toBe('goto 0x02000124');
    expect(lines.some((l) => /^sp = 0x1c[0-9a-f]+$/.test(l.text))).toBe(true);
    expect(lines.find((l) => l.kind === InsnKind.Call)!.text).toMatch(/^call 0x020[0-9a-f]{5}$/);
  });

  it.skipIf(skip16)(`version diff stock V15 → V16${skipNote(STOCK_V16, v16)}${wasmNote}`, () => {
    const d = diffBinaries(a15(), a16());
    expect(d.a).toBe('FM-1_015');
    expect(d.b).toBe('FM-1_016');
    const f = d.functions;
    expect(f.identical + f.changed + f.removed).toBe(f.a);
    expect(f.identical + f.changed + f.added).toBe(f.b);
    expect(f.identical).toBeGreaterThan(500);
    expect(f.changed).toBeGreaterThan(50);
    expect(f.added).toBeGreaterThan(f.removed); // V16 is larger
    expect(d.strings.addedCount).toBeGreaterThan(100);
    expect(d.strings.added.length).toBeGreaterThan(0);
    expect(d.layout.find((l) => l.region === 'app.bin')!.changed).toBe(true);
    expect(d.method).toMatch(/not byte equality/);
    // a firmware compared with itself is all identical
    const self = diffBinaries(a15(), a15());
    expect(self.functions).toMatchObject({ changed: 0, removed: 0, added: 0, identical: a15().code.functions.length });
    expect(self.strings.addedCount + self.strings.removedCount).toBe(0);
    console.log(`[anatomy] V15 → V16: functions ${f.a} → ${f.b}; identical ${f.identical}, changed ${f.changed}, removed ${f.removed}, added ${f.added}; strings +${d.strings.addedCount} / -${d.strings.removedCount}; carved assets ${d.assets.a} → ${d.assets.b}`);
  });
});

describe('symbol naming', () => {
  it('parses linker maps and names functions by exact address only', () => {
    const map = parseLinkerMap([
      '     VMA      LMA     Size Align Out     In      Symbol',
      ' 2000120  2000120       40     2 .text',
      ' 2000120  2000120       10     2         crt0.o:(.text)',
      ' 2000120  2000120        0     1                 _start',
      ' 2000130  2000130       20     2                 app_main',
      '                0x0000000002000150                fm1_audio_irq',
    ].join('\n'));
    expect([...map.entries()]).toEqual([[0x02000120, '_start'], [0x02000130, 'app_main'], [0x02000150, 'fm1_audio_irq']]);
    const mk = (addr: number) => ({ addr, runAddr: null, size: 16, end: addr + 16, insns: 8, origin: 'call' as const, calls: [], callers: 0, indirectCalls: 0, externalCalls: 0, fpu: 0, strings: [], shape: `s${addr}:8`, sketch: [], name: null, nameConfidence: null, nameSource: null, returns: true });
    const code = { functions: [mk(0x02000120), mk(0x02000130), mk(0x02000140)] } as unknown as Parameters<typeof applyMapSymbols>[0];
    expect(applyMapSymbols(code, map, 'app.map')).toBe(2);
    expect(code.functions.map((f) => [f.name, f.nameConfidence])).toEqual([['_start', 'verified-source'], ['app_main', 'verified-source'], [null, null]]);
    // shape matches are pattern matches: inferred, and only when unique on both sides
    const n = applyShapeSignatures(code, [{ name: 'lib_fn', shape: `s${0x02000140}:8`, size: 16, source: 'libx.a' }, { name: 'dup', shape: 'zz', size: 1, source: 'libx.a' }]);
    expect(n).toBe(1);
    expect(code.functions[2]).toMatchObject({ name: 'lib_fn', nameConfidence: 'inferred' });
  });
  it.skipIf(!hasWasm)('computes the same shape hash for the same class sequence at another address', () => {
    const bytes = new Uint8Array([0x75, 0x04, 0x00, 0x00, 0x80, 0x00]);
    dis!.load(bytes, 0x02000000);
    const s1 = shapeOfLinear(dis!.sweep(), 0, 6);
    dis!.load(bytes, 0x01c00400);
    const s2 = shapeOfLinear(dis!.sweep(), 0, 6);
    expect(s1.insns).toBe(3);
    expect(s1.shape).toBe(s2.shape);
    expect(new SweepTable(0, 2, new Uint8Array(8)).len(0)).toBe(0);
  });
});

describe('asset carving heuristics', () => {
  const blob = new Uint8Array(0x20000).fill(0xa5);
  // 1) a sine table: 256 signed 16-bit values
  for (let i = 0; i < 256; i++) { const v = Math.round(Math.sin((i / 256) * 2 * Math.PI) * 30000) & 0xffff; blob[0x1000 + i * 2] = v & 0xff; blob[0x1001 + i * 2] = v >> 8; }
  // 2) the common 5x7 font: space, '!', '"' then filler glyphs
  const font = [0, 0, 0, 0, 0, 0, 0, 0x5f, 0, 0, 0, 0x07, 0, 0x07, 0];
  for (let g = 0; g < 96; g++) for (let c = 0; c < 5; c++) blob[0x3000 + g * 5 + c] = g < 3 ? font[g * 5 + c]! : (0x3e + g + c) & 0x7f;
  // 3) an RGB565 image, 48 x 40, vertical colour bars (rows repeat exactly)
  for (let y = 0; y < 40; y++) for (let x = 0; x < 48; x++) { const v = [0xf800, 0x07e0, 0x001f, 0xffe0, 0x0000, 0x8410][Math.floor(x / 8)]!; blob[0x8000 + (y * 48 + x) * 2] = v & 0xff; blob[0x8001 + (y * 48 + x) * 2] = v >> 8; }
  // 4) a monotonic 32-bit table
  for (let i = 0; i < 64; i++) { const v = 1000 + i * i * 37; new DataView(blob.buffer).setUint32(0x6000 + i * 4, v, true); }
  // 5) RIFF/WAVE header
  blob.set([0x52, 0x49, 0x46, 0x46, 0x24, 0x01, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45], 0x10000);
  const assets = carveAssets(blob);
  const at = (off: number) => assets.find((a) => a.flashOffset === off);

  it('finds each planted asset, names its heuristic and labels nothing as certain', () => {
    expect(at(0x1000)).toMatchObject({ kind: 'wavetable', heuristic: 'smooth-int16', bytes: 512 });
    expect(at(0x3000)).toMatchObject({ kind: 'font-1bpp', heuristic: 'font5x7-signature', width: 5, height: 7 });
    expect(at(0x6000)).toMatchObject({ kind: 'lookup-table', heuristic: 'monotonic-u32', bytes: 256 });
    expect(at(0x10000)).toMatchObject({ kind: 'container', heuristic: 'magic:riff-wave', bytes: 0x12c });
    const img = assets.find((a) => a.kind === 'image-rgb565')!;
    expect(img.heuristic).toBe('rgb565-row-autocorrelation');
    expect(img.width! % 8).toBe(0); // the bars repeat every 8 pixels; the true width is a multiple the heuristic may not single out
    expect(img.detail).toMatch(/guesses/);
    for (const a of assets) { expect(a.score).toBeLessThan(1); expect(a.heuristic.length).toBeGreaterThan(3); expect(a.addr).toBe(flashToCpu(a.flashOffset)); }
  });
  it('skips ranges it is told are code or strings', () => {
    const skipped = carveAssets(blob, { skip: [[0x1000, 0x1200]] });
    expect(skipped.find((a) => a.flashOffset === 0x1000)).toBeUndefined();
    expect(skipped.find((a) => a.flashOffset === 0x6000)).toBeDefined();
  });
  it('renders previews and encodes them as PNG', () => {
    for (const a of [at(0x1000)!, at(0x3000)!, at(0x6000)!, assets.find((x) => x.kind === 'image-rgb565')!]) {
      const img = previewAsset(blob, a)!;
      expect(img.rgba.length).toBe(img.width * img.height * 4);
      const png = encodePng(img.width, img.height, img.rgba);
      expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(new DataView(png.buffer).getUint32(16)).toBe(img.width);
      expect(String.fromCharCode(...png.subarray(png.length - 8, png.length - 4))).toBe('IEND');
    }
    expect(previewAsset(blob, at(0x10000)!)).toBeNull();
  });
});
