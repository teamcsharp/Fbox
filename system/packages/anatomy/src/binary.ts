/**
 * Binary analysis of an FM-1 firmware image (pure TypeScript over a disassembler sweep table):
 * region map, strings, function discovery, cross-references, asset carving heuristics, symbol naming and
 * function-level version diff.
 *
 * Confidence used here: `measured` for values read straight from the package directory or counted from the
 * image, `decompiled` for facts read from disassembly along control flow, `inferred` for every heuristic
 * (prologue-discovered functions, pointer tables, carved assets, shape-matched names). Nothing in this file
 * recovers source code, and a decoded instruction is not a statement that the emulator executes it correctly.
 */
import type { Confidence } from '@fm1box/project-model';
import { InsnKind } from './disasm.ts';
import type { SweepTable } from './disasm.ts';
import { hashText } from './source.ts';

// ---------------------------------------------------------------------------------------------
// Target memory map (evidence: docs/discovery/hardware-and-toolchain.md §1.3)
// ---------------------------------------------------------------------------------------------

/** One block of the pi32v2 / JL710N address space, with how its extent is established. */
export interface MemoryMapEntry { name: string; start: number; end: number; kind: 'peripheral' | 'ram' | 'flash-xip' | 'rom' | 'cache' | 'irq'; confidence: Confidence; evidence: string }

/** Target constants of the FM-1 application image (entry address, XIP mapping), with their evidence. */
export const FM1_TARGET = {
  flashXipBase: 0x02000000,
  /** Flash offset `off` reads at flashXipBase + off - appAreaFlashOffset. */
  appAreaFlashOffset: 0x4000,
  entry: 0x02000120,
  ramStart: 0x01c00000,
  ramEnd: 0x01c80000,
  evidence: 'm-vave__fm1_open/sdk/Package.cs:12 (Area = 0x4000, AppData = 0x120, EntryPoint = 0x02000120); sdk/config/linker.ld.in:24-26',
} as const;

/** Known memory map of the FM-1 SoC (peripherals, RAM, flash XIP, ROM), each block with confidence and evidence. */
export const FM1_MEMORY_MAP: readonly MemoryMapEntry[] = [
  { name: 'clock select', start: 0x10000, end: 0x10100, kind: 'peripheral', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/device.c:13-24' },
  { name: 'TIMER4 (24 MHz timebase)', start: 0x10800, end: 0x10900, kind: 'peripheral', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/device.c:12-24' },
  { name: 'TIMER5 (10 kHz input scan)', start: 0x10900, end: 0x10a00, kind: 'peripheral', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/device.c:12-24' },
  { name: 'SPI1 (LCD)', start: 0x11d00, end: 0x11e00, kind: 'peripheral', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/fm1_lcd_hw.h:6' },
  { name: 'SPI2 (key scan)', start: 0x11e00, end: 0x11f00, kind: 'peripheral', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/fm1_input.h:35' },
  { name: 'ALNK0 (I2S audio)', start: 0x12e00, end: 0x12f00, kind: 'peripheral', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/fm1_audio.h:10-16,26' },
  { name: 'low-speed peripherals (other)', start: 0x10000, end: 0x20000, kind: 'peripheral', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/*.h (block base 0x10000)' },
  { name: 'flash controller (SFC)', start: 0x40200, end: 0x40300, kind: 'peripheral', confidence: 'inferred', evidence: 'sbegueria__fm1-dev-wiki/docs/Memory-Map.md:22' },
  { name: 'XIP decryption', start: 0x40300, end: 0x40400, kind: 'peripheral', confidence: 'inferred', evidence: 'sbegueria__fm1-dev-wiki/docs/Memory-Map.md:22' },
  { name: 'high-speed peripherals (other)', start: 0x40000, end: 0x50000, kind: 'peripheral', confidence: 'inferred', evidence: 'sbegueria__fm1-dev-wiki/docs/Memory-Map.md:22' },
  { name: 'GPIO / pin mux', start: 0x50000, end: 0x52000, kind: 'peripheral', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/fm1_gpio.h:8-20' },
  { name: 'internal SRAM', start: 0x01c00000, end: 0x01c80000, kind: 'ram', confidence: 'verified-source', evidence: 'm-vave__fm1_open/sdk/config/linker.ld.in:26; sdk/Build.ps1:162,165' },
  { name: 'interrupt controller / audio timer block', start: 0x01eef000, end: 0x01ef0000, kind: 'irq', confidence: 'verified-source', evidence: 'm-vave__fm1_open/app/board/fm1_audio.h:17-18' },
  { name: 'cache arrays / cache RAM', start: 0x01f20000, end: 0x01f30000, kind: 'cache', confidence: 'verified-source', evidence: 'm-vave__fm1_open/sdk/config/linker.ld.in:28' },
  { name: 'flash XIP window', start: 0x02000000, end: 0x02100000, kind: 'flash-xip', confidence: 'verified-source', evidence: FM1_TARGET.evidence },
  { name: 'mask ROM', start: 0xffc00000, end: 0xffd00000, kind: 'rom', confidence: 'inferred', evidence: 'sbegueria__fm1-dev-wiki/docs/Memory-Map.md:36' },
];

/** The memory-map block containing `addr`, or null. */
export function memoryMapEntry(addr: number): MemoryMapEntry | null {
  const a = addr >>> 0;
  for (const e of FM1_MEMORY_MAP) if (a >= e.start && a < e.end) return e;
  return null;
}

/** CPU (XIP) address at which a flash offset of the application area is read, or null below the app area. */
export const flashToCpu = (flashOffset: number): number | null => (flashOffset >= FM1_TARGET.appAreaFlashOffset ? (FM1_TARGET.flashXipBase + flashOffset - FM1_TARGET.appAreaFlashOffset) >>> 0 : null);

// ---------------------------------------------------------------------------------------------
// Package / region model (structural subset of @fm1box/hub's FwscPackage; passed in by the caller)
// ---------------------------------------------------------------------------------------------

/** The parts of a decoded flash layout (from @fm1box/hub) the binary analysis reads. */
export interface LayoutLike {
  imageSize: number;
  recognized: boolean;
  chipKey: number | null;
  appArea: { start: number; end: number; entry: number; crcOk: boolean; name: string } | null;
  appImage: { start: number; end: number; crcOk: boolean | null } | null;
  regions: Array<{ name: string; start: number; end: number; kind: string; source: string; outsideImage: boolean }>;
}
/** The parts of a parsed .fwsc package (from @fm1box/hub) the binary analysis reads. */
export interface PackageLike {
  size: number;
  identity: string;
  header: { crcOk: boolean; listCrcOk: boolean; chip: string };
  entries: Array<{ name: string; type: number; length: number; crcOk: boolean; encrypted: boolean }>;
  flash: Uint8Array;
  ota: Uint8Array;
  flashLayout: LayoutLike;
  warnings: string[];
}

/** One region of the packaged flash image (boot head, directory, app area, storage) with flash and CPU ranges. */
export interface RegionInfo {
  name: string;
  kind: string;
  flashStart: number;
  flashEnd: number;
  /** CPU address through the XIP window; null for the boot head (not mapped there). */
  cpuStart: number | null;
  cpuEnd: number | null;
  source: string;
  /** Declared by the directory but not carried in the package (storage regions). */
  outsideImage: boolean;
  role: 'boot-head' | 'directory' | 'app' | 'storage' | 'config' | 'reserved' | 'file';
}

/** Region map of a flash image, read from the image's own directory records. */
export function buildRegions(layout: LayoutLike): RegionInfo[] {
  const out: RegionInfo[] = [];
  const roleOf = (r: LayoutLike['regions'][number]): RegionInfo['role'] => {
    const n = r.name.toLowerCase();
    if (r.kind === 'boot-head' || n === 'uboot.boot') return 'boot-head';
    if (n === 'app.bin' || r.kind === 'app-area') return 'app';
    if (n === 'vm' || n === 'usr' || n === 'user' || n === 'btif') return 'storage';
    if (n === 'key_mac' || n === 'prct' || n.startsWith('ext_reserved')) return 'reserved';
    if (n.includes('cfg') || n.includes('config')) return 'config';
    return r.kind === 'region' ? 'storage' : 'file';
  };
  for (const r of layout.regions) {
    out.push({ name: r.name, kind: r.kind, flashStart: r.start, flashEnd: r.end, cpuStart: flashToCpu(r.start), cpuEnd: r.start >= FM1_TARGET.appAreaFlashOffset ? flashToCpu(r.end) : null, source: r.source, outsideImage: r.outsideImage, role: roleOf(r) });
  }
  if (layout.appArea && layout.appImage && layout.appImage.start > layout.appArea.start) {
    out.push({ name: 'app directory', kind: 'directory', flashStart: layout.appArea.start, flashEnd: layout.appImage.start, cpuStart: flashToCpu(layout.appArea.start), cpuEnd: flashToCpu(layout.appImage.start), source: 'app-directory', outsideImage: false, role: 'directory' });
  }
  return out.sort((a, b) => a.flashStart - b.flashStart || b.flashEnd - a.flashEnd);
}

// ---------------------------------------------------------------------------------------------
// Code analysis
// ---------------------------------------------------------------------------------------------

/** How a function start was found: the entry point, a direct call, a pointer to a prologue, or a prologue pattern. */
export type FunctionOrigin = 'entry' | 'call' | 'prologue' | 'pointer';

/** A function discovered in the image: address range, origin, calls, callers, strings and an optional name. */
export interface BinFunction {
  /** CPU address of the first instruction (XIP address, even when the code runs from RAM). */
  addr: number;
  /** Address the code runs at when it is part of the block copied to RAM at start-up. */
  runAddr: number | null;
  /** Bytes of instructions owned by this function. */
  size: number;
  /** One past the highest owned byte. */
  end: number;
  insns: number;
  origin: FunctionOrigin;
  /** Indices of directly called functions (deduplicated). */
  calls: number[];
  callers: number;
  indirectCalls: number;
  /** Direct call targets outside the image (ROM, unmapped RAM). */
  externalCalls: number;
  fpu: number;
  /** Indices into the string table referenced by constant loads in this function. */
  strings: number[];
  /** Position-independent hash of the instruction-class sequence. */
  shape: string;
  /** Bottom-k sketch of class 3-grams (for fuzzy matching between versions). */
  sketch: number[];
  name: string | null;
  nameConfidence: Confidence | null;
  nameSource: string | null;
  returns: boolean;
}

/** An ASCII string of the image with the number of constant loads and pointer-table entries that reference it. */
export interface BinString {
  /** CPU address when the string lies in the XIP-mapped part, else the flash offset with `mapped` false. */
  addr: number;
  mapped: boolean;
  flashOffset: number;
  text: string;
  length: number;
  /** Constant loads in code that reference it. */
  refs: number;
  /** Pointer-table slots that reference it. */
  tableRefs: number;
}

/** A run of consecutive pointers to strings (usually a menu, page or value name table). */
export interface StringTable { addr: number; count: number; strings: number[] }

/** An asset candidate carved from the image by a named heuristic (always inferred). */
export interface CarvedAsset {
  id: string;
  kind: 'image-rgb565' | 'font-1bpp' | 'wavetable' | 'pcm-sample' | 'lookup-table' | 'container';
  /** Name of the heuristic that produced the hit. Every carved asset is `inferred`. */
  heuristic: string;
  flashOffset: number;
  addr: number | null;
  bytes: number;
  width?: number;
  height?: number;
  /** Heuristic score 0..1. */
  score: number;
  detail: string;
  /** sha-ish content hash for diffing. */
  hash: string;
  /** Constant loads in code that point at it. */
  refs: number;
}

/** Result of the binary code analysis: functions, strings, tables, coverage, findings. */
export interface CodeAnalysis {
  base: number;
  length: number;
  entry: number | null;
  ramCopy: { ram: number; flash: number; size: number } | null;
  functions: BinFunction[];
  strings: BinString[];
  stringTables: StringTable[];
  coverage: {
    reachedBytes: number;
    /** Reached bytes plus bytes of the gaps that decode in a linear walk (an upper bound: data can decode by accident). */
    linearBytes: number;
    /** Bytes in runs of at least 32 x 0xFF or 0x00 outside reached code (erased flash / padding). */
    paddingBytes: number;
    /** reachedBytes as a share of the image without padding. */
    reachedPctOfContent: number;
    linearPctOfContent: number;
    undecodableBytes: number;
    instructions: number;
    reachedPct: number;
    linearPct: number;
  };
  /** Words reached along control flow that did not decode: evidence of an unsupported instruction (or of a wrong path). */
  unsupportedOnPath: Array<{ addr: number; fn: number; word: string }>;
  /** Largest undecodable runs in unreached regions (most are data). */
  undecodableRanges: Array<{ addr: number; bytes: number }>;
  undecodableRangeCount: number;
  decoderTraps: number[];
  tableBranches: number;
  indirectCalls: number;
  indirectJumps: number;
  fpuInstructions: number;
  externalTargets: Array<{ addr: number; count: number; region: string | null }>;
  peripheralRefs: Array<{ name: string; start: number; count: number; sites: number[]; confidence: Confidence }>;
  constants: Array<{ value: number; label: string; count: number; sites: number[] }>;
  topClasses: Array<{ name: string; syntax: string; count: number }>;
  origins: Record<FunctionOrigin, number>;
}

/** Options of {@link analyzeCode}. */
export interface AnalyzeCodeOptions {
  entry?: number | null;
  /** Class names by index, for the histogram (from Disassembler.isaClasses()). */
  classes?: ReadonlyArray<{ name: string; syntax: string }>;
  /** Decoded flash image and the flash offset of `code` inside it: strings and tables are also searched outside the code image. */
  flash?: Uint8Array;
  codeFlashOffset?: number;
  onProgress?: (fraction: number, phase: string) => void;
}

const NOTABLE_CONSTANTS: Array<[number, string]> = [[44100, 'sample rate 44100 Hz'], [48000, 'sample rate 48000 Hz'], [44118, 'hardware I2S rate 44118 Hz'], [31250, 'MIDI baud rate 31250'], [0x4c4a, 'USB vendor id 0x4C4A'], [0x1209, 'USB vendor id 0x1209 (pid.codes)']];

/** Recursive-descent function discovery from the entry point (0x02000120 on every known package), cross-references, strings and coverage. */
export function analyzeCode(code: Uint8Array, sweep: SweepTable, opts: AnalyzeCodeOptions = {}): CodeAnalysis {
  const base = sweep.base >>> 0, len = code.length;
  const nOff = len >> 1;
  const owner = new Int32Array(nOff).fill(-1);
  const covered = new Uint8Array(len);
  const fnAt = new Map<number, number>(); // start offset -> function index
  const starts: number[] = [];
  const origin: FunctionOrigin[] = [];
  const callsOf: number[][] = [];
  const meta: Array<{ size: number; end: number; insns: number; indirect: number; ext: number; fpu: number; returns: boolean }> = [];
  const constSites: number[] = []; // pairs (offset, value)
  const unsupported: CodeAnalysis['unsupportedOnPath'] = [];
  const extTargets = new Map<number, number>();
  let tableBranches = 0, indirectJumps = 0;

  const entryOff = opts.entry != null && opts.entry >= base && opts.entry < base + len ? opts.entry - base : opts.entry === undefined ? 0 : -1;

  // ---- RAM copy block: crt0 loads (RAM destination, flash source, size) before its copy loop ----
  let ramCopy: CodeAnalysis['ramCopy'] = null;
  if (entryOff >= 0) {
    const consts: number[] = [];
    let off = entryOff;
    for (let n = 0; n < 120 && off < len; n++) {
      const l = sweep.len(off);
      if (!l) break;
      const k = sweep.kind(off);
      if (k === InsnKind.Const) consts.push(sweep.operand(off));
      else if (k === InsnKind.Jump) { const t = sweep.operand(off) - base; if (t > off && t < off + 64) { off = t; continue; } }
      off += l;
    }
    for (let i = 0; i + 2 < consts.length && !ramCopy; i++) {
      const tri = [consts[i]!, consts[i + 1]!, consts[i + 2]!];
      const ram = tri.find((v) => v >= FM1_TARGET.ramStart && v < FM1_TARGET.ramEnd);
      const fl = tri.find((v) => v > base && v < base + len);
      const sz = tri.find((v) => v !== ram && v !== fl && v >= 16 && v < 0x80000);
      if (ram !== undefined && fl !== undefined && sz !== undefined && fl + sz <= base + len + 4) ramCopy = { ram, flash: fl, size: sz };
    }
  }
  const toOff = (addr: number): number => {
    const a = addr >>> 0;
    if (a >= base && a < base + len) return a - base;
    if (ramCopy && a >= ramCopy.ram && a < ramCopy.ram + ramCopy.size) return ramCopy.flash - base + (a - ramCopy.ram);
    return -1;
  };

  // Code inside the RAM copy block was linked for its RAM address: a PC-relative target decoded at the flash
  // position is off by (flash - ram).
  const ramLo = ramCopy ? ramCopy.flash - base : -1, ramHi = ramCopy ? ramLo + ramCopy.size : -1, ramDelta = ramCopy ? ramCopy.flash - ramCopy.ram : 0;
  const targetOf = (off: number): number => (off >= ramLo && off < ramHi ? (sweep.operand(off) - ramDelta) >>> 0 : sweep.operand(off));

  const addFunction = (off: number, how: FunctionOrigin): number => {
    let f = fnAt.get(off);
    if (f !== undefined) return f;
    f = starts.length;
    fnAt.set(off, f);
    starts.push(off); origin.push(how); callsOf.push([]);
    meta.push({ size: 0, end: off, insns: 0, indirect: 0, ext: 0, fpu: 0, returns: false });
    queue.push(f);
    return f;
  };
  const queue: number[] = [];

  const traverse = (f: number): void => {
    const m = meta[f]!, calls = callsOf[f]!, start = starts[f]!;
    const stack = [start];
    while (stack.length) {
      let off = stack.pop()!;
      let cond = 0; // instructions still inside a predicated block: terminators there are conditional
      for (;;) {
        if (off < 0 || off >= len || off & 1) break;
        if (owner[off >> 1] !== -1) break;
        if (off !== start && fnAt.has(off)) { if (!calls.includes(fnAt.get(off)!)) calls.push(fnAt.get(off)!); break; } // fell into the next function
        const l = sweep.len(off);
        if (!l) { if (unsupported.length < 400) unsupported.push({ addr: (base + off) >>> 0, fn: f, word: (code[off]! | (code[off + 1]! << 8)).toString(16).padStart(4, '0') }); break; }
        owner[off >> 1] = f;
        for (let b = 0; b < l; b++) covered[off + b] = 1;
        m.size += l; m.insns++;
        if (off + l > m.end) m.end = off + l;
        const k = sweep.kind(off);
        let stop = false;
        switch (k) {
          case InsnKind.Call: {
            const t = toOff(targetOf(off));
            if (t >= 0 && !(t & 1)) { const g = addFunction(t, 'call'); if (!calls.includes(g)) calls.push(g); }
            else { m.ext++; const a = targetOf(off); extTargets.set(a, (extTargets.get(a) ?? 0) + 1); }
            break;
          }
          case InsnKind.CallIndirect: m.indirect++; break;
          case InsnKind.Jump: {
            const t = toOff(targetOf(off));
            if (t >= 0 && !(t & 1)) {
              // a jump to another function's start, or to a rets-push (a prologue), is a tail call
              const g = fnAt.get(t) ?? (t !== start && owner[t >> 1] === -1 && sweep.kind(t) === InsnKind.PushRets ? addFunction(t, 'call') : undefined);
              if (g !== undefined && g !== f) { if (!calls.includes(g)) calls.push(g); } else stack.push(t);
            } else { const a = targetOf(off); extTargets.set(a, (extTargets.get(a) ?? 0) + 1); }
            stop = cond === 0;
            break;
          }
          case InsnKind.Cond: { const t = toOff(targetOf(off)); if (t >= 0 && !(t & 1)) stack.push(t); break; }
          case InsnKind.Return: case InsnKind.PopPc: case InsnKind.IrqReturn: m.returns = true; stop = cond === 0; break;
          case InsnKind.JumpIndirect: indirectJumps++; stop = cond === 0; break;
          case InsnKind.Table: tableBranches++; stop = true; break;
          case InsnKind.Const: constSites.push(off, sweep.operand(off)); break;
          case InsnKind.Fpu: m.fpu++; break;
          case InsnKind.IfBlock: { const op = sweep.operand(off); cond = Math.max(cond, (op & 0xff) + ((op >> 8) & 0xff) + 1); break; }
          default: break;
        }
        if (cond > 0) cond--;
        if (stop) break;
        off += l;
      }
    }
  };
  const drain = (): void => { while (queue.length) traverse(queue.shift()!); };

  // ---- phase 1: entry + direct calls --------------------------------------------------------
  if (entryOff >= 0) addFunction(entryOff, 'entry');
  drain();
  opts.onProgress?.(0.4, 'functions from calls');

  /** A candidate start is accepted when a linear walk decodes cleanly to a return. */
  const walksToReturn = (off: number, minInsns: number): boolean => {
    let n = 0, cond = 0;
    for (let o = off; o < len && n < 400;) {
      if (owner[o >> 1] !== -1) return n >= minInsns;
      const l = sweep.len(o);
      if (!l) return false;
      const k = sweep.kind(o);
      n++;
      if (k === InsnKind.IfBlock) { const op = sweep.operand(o); cond = Math.max(cond, (op & 0xff) + ((op >> 8) & 0xff) + 1); }
      if ((k === InsnKind.Return || k === InsnKind.PopPc || k === InsnKind.IrqReturn) && cond <= 1) return n >= minInsns;
      if ((k === InsnKind.Jump || k === InsnKind.JumpIndirect) && cond <= 1) return n >= minInsns + 1;
      if (cond > 0) cond--;
      o += l;
    }
    return false;
  };

  /** The first `n` instructions from `off` decode. */
  const decodesFor = (off: number, n: number): boolean => {
    for (let o = off, k = 0; k < n; k++) { const l = o < len ? sweep.len(o) : 0; if (!l) return false; o += l; }
    return true;
  };

  // ---- phases 2 and 3, repeated until nothing new turns up -------------------------------------
  //   2: constants in reached code, and data words, that point at code
  //   3: a rets-push right after reached code that does not fall into it (a function boundary), or one in an
  //      unreached gap that walks cleanly to a return
  let constDone = 0;
  for (let round = 0; round < 12; round++) {
    const before = starts.length;
    for (; constDone < constSites.length; constDone += 2) {
      const t = toOff(constSites[constDone + 1]!);
      if (t <= 0 || t & 1 || owner[t >> 1] !== -1 || covered[t]) continue;
      const pushes = sweep.kind(t) === InsnKind.PushRets;
      if (walksToReturn(t, pushes ? 2 : 3)) { addFunction(t, 'pointer'); drain(); }
    }
    for (let o = 0; o + 4 <= len; o += 4) {
      if (covered[o]) continue;
      const v = (code[o]! | (code[o + 1]! << 8) | (code[o + 2]! << 16) | (code[o + 3]! << 24)) >>> 0;
      const t = toOff(v);
      if (t > 0 && !(t & 1) && owner[t >> 1] === -1 && !covered[t] && sweep.kind(t) === InsnKind.PushRets && decodesFor(t, 4)) { addFunction(t, 'pointer'); drain(); }
    }
    if (round === 0) opts.onProgress?.(0.6, 'functions from pointers');
    for (let o = 0; o + 2 <= len; o += 2) {
      if (covered[o] || sweep.kind(o) !== InsnKind.PushRets || !sweep.len(o)) continue;
      const boundary = o > 0 && covered[o - 1] === 1;
      if (boundary ? decodesFor(o, 4) : walksToReturn(o, 3)) { addFunction(o, 'prologue'); drain(); }
    }
    if (starts.length === before && constDone >= constSites.length) break;
  }
  opts.onProgress?.(0.75, 'functions from prologues');

  // ---- coverage -----------------------------------------------------------------------------
  let reached = 0, linear = 0, undec = 0, instructions = 0, fpuTotal = 0, indirectCalls = 0;
  for (let i = 0; i < len; i++) reached += covered[i]!;
  const undecRanges: Array<{ addr: number; bytes: number }> = [];
  let undecRangeCount = 0;
  const classCount = new Map<number, number>();
  for (let o = 0; o + 2 <= len;) {
    if (covered[o]) {
      if (owner[o >> 1] !== -1) { instructions++; const c = sweep.cls(o); classCount.set(c, (classCount.get(c) ?? 0) + 1); }
      o += sweep.len(o) || 2;
      continue;
    }
    const l = sweep.len(o);
    if (l && o + l <= len && !covered[o + l - 1]) { linear += l; o += l; continue; }
    let e = o;
    while (e + 2 <= len && !covered[e] && !sweep.len(e)) e += 2;
    if (e === o) e = o + 2;
    undec += e - o;
    undecRangeCount++;
    undecRanges.push({ addr: (base + o) >>> 0, bytes: e - o });
    o = e;
  }
  let padding = 0;
  for (let i = 0; i < len;) {
    const v = code[i]!;
    if ((v !== 0xff && v !== 0) || covered[i]) { i++; continue; }
    let j = i + 1;
    while (j < len && code[j] === v && !covered[j]) j++;
    if (j - i >= 32) padding += j - i;
    i = j;
  }
  // padding that decodes (0x0000 is a nop) must not count as decoded content
  const content = Math.max(1, len - padding);
  const linearContent = Math.min(content, reached + Math.max(0, linear - padding));
  undecRanges.sort((a, b) => b.bytes - a.bytes);
  undecRanges.length = Math.min(undecRanges.length, 60);

  // ---- strings ------------------------------------------------------------------------------
  const flash = opts.flash ?? code;
  const codeFlashOff = opts.flash ? (opts.codeFlashOffset ?? 0) : 0;
  const strings: BinString[] = [];
  const stringAt = new Map<number, number>(); // CPU address (or flash offset when unmapped) -> index
  {
    const isText = (c: number): boolean => (c >= 0x20 && c < 0x7f) || c === 10 || c === 9 || c === 13;
    const n = flash.length;
    let i = 0;
    while (i < n && strings.length < 30000) {
      if (!isText(flash[i]!)) { i++; continue; }
      let j = i, letters = 0, alnum = 0;
      while (j < n && isText(flash[j]!) && j - i < 400) { const c = flash[j]!; if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) { letters++; alnum++; } else if ((c >= 48 && c <= 57) || c === 32) alnum++; j++; }
      const length = j - i;
      const terminated = j < n && flash[j] === 0;
      const codeRel = i - codeFlashOff;
      const inCode = codeRel >= 0 && codeRel < len && (covered[codeRel] || covered[Math.min(len - 1, codeRel + length - 1)]);
      if (terminated && !inCode && length >= 4 && letters >= 2 && alnum / length >= 0.6 && (length >= 5 || /^[A-Z0-9 ]+$/.test(String.fromCharCode(...flash.subarray(i, j))))) {
        let s = '';
        for (let k = i; k < j && k - i < 200; k++) s += String.fromCharCode(flash[k]!);
        const mappedAddr = opts.flash ? flashToCpu(i) : (base + i) >>> 0;
        const addr = mappedAddr ?? i;
        stringAt.set(addr, strings.length);
        strings.push({ addr, mapped: mappedAddr !== null, flashOffset: opts.flash ? i : i + 0, text: s, length, refs: 0, tableRefs: 0 });
      }
      i = j + 1;
    }
  }
  opts.onProgress?.(0.85, 'strings');

  // ---- cross-references: constants -> strings / peripherals / notable values ----------------
  const fnStrings: Array<Set<number>> = starts.map(() => new Set<number>());
  const periph = new Map<string, { entry: MemoryMapEntry; count: number; sites: number[] }>();
  const notable = new Map<number, { label: string; count: number; sites: number[] }>();
  const notableLabel = new Map(NOTABLE_CONSTANTS);
  const constTargets = new Map<number, number>();
  for (let i = 0; i < constSites.length; i += 2) {
    const off = constSites[i]!, v = constSites[i + 1]!;
    const f = owner[off >> 1]!;
    const si = stringAt.get(v);
    if (si !== undefined) { strings[si]!.refs++; if (f >= 0) fnStrings[f]!.add(si); continue; }
    constTargets.set(v, (constTargets.get(v) ?? 0) + 1);
    const me = v >= 0x10000 && v < 0x60000 ? memoryMapEntry(v) : v >= 0x01ee0000 && v < 0x01f30000 ? memoryMapEntry(v) : null;
    if (me && (me.kind === 'peripheral' || me.kind === 'irq' || me.kind === 'cache')) {
      const p = periph.get(me.name) ?? { entry: me, count: 0, sites: [] };
      p.count++;
      if (p.sites.length < 8) p.sites.push((base + off) >>> 0);
      periph.set(me.name, p);
    }
    const nl = notableLabel.get(v);
    if (nl) { const c = notable.get(v) ?? { label: nl, count: 0, sites: [] }; c.count++; if (c.sites.length < 8) c.sites.push((base + off) >>> 0); notable.set(v, c); }
  }
  // pointer tables of strings in data
  const stringTables: StringTable[] = [];
  {
    let run: number[] = [], runStart = 0;
    const flush = (): void => { if (run.length >= 3 && stringTables.length < 400) stringTables.push({ addr: (base + runStart) >>> 0, count: run.length, strings: run.slice(0, 64) }); run = []; };
    for (let o = 0; o + 4 <= len; o += 4) {
      if (covered[o]) { flush(); continue; }
      const v = (code[o]! | (code[o + 1]! << 8) | (code[o + 2]! << 16) | (code[o + 3]! << 24)) >>> 0;
      const si = v >= base ? stringAt.get(v) : undefined;
      if (si !== undefined) { if (!run.length) runStart = o; run.push(si); strings[si]!.tableRefs++; }
      else if (v !== 0 || run.length === 0) flush();
    }
    flush();
  }

  // ---- function records ---------------------------------------------------------------------
  const order = starts.map((_, i) => i).sort((a, b) => starts[a]! - starts[b]!);
  const remap = new Int32Array(starts.length);
  order.forEach((old, idx) => { remap[old] = idx; });
  const callers = new Int32Array(starts.length);
  for (const cs of callsOf) for (const c of cs) callers[c]!++;
  const functions: BinFunction[] = order.map((old) => {
    const m = meta[old]!, start = starts[old]!;
    // class sequence in address order
    const seq: number[] = [];
    for (let o = start; o < m.end && o + 2 <= len;) { if (owner[o >> 1] === old) { seq.push(sweep.cls(o)); o += sweep.len(o) || 2; } else o += 2; }
    let h1 = 0x811c9dc5, h2 = 0x9747b28c;
    for (const c of seq) { h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 ^ (c + 0x9e37), 0x5bd1e995); h2 ^= h2 >>> 15; }
    const grams = new Set<number>();
    for (let i = 0; i + 2 < seq.length; i++) grams.add((Math.imul(seq[i]! * 31 + seq[i + 1]!, 0x9e3779b1) ^ Math.imul(seq[i + 2]! + 7, 0x85ebca6b)) >>> 0);
    const sketch = [...grams].sort((a, b) => a - b).slice(0, 16);
    fpuTotal += m.fpu; indirectCalls += m.indirect;
    const addr = (base + start) >>> 0;
    const inRam = ramCopy && addr >= ramCopy.flash && addr < ramCopy.flash + ramCopy.size;
    return {
      addr, runAddr: inRam ? (ramCopy!.ram + (addr - ramCopy!.flash)) >>> 0 : null, size: m.size, end: (base + m.end) >>> 0, insns: m.insns, origin: origin[old]!,
      calls: callsOf[old]!.map((c) => remap[c]!).sort((a, b) => a - b), callers: callers[old]!, indirectCalls: m.indirect, externalCalls: m.ext, fpu: m.fpu,
      strings: [...fnStrings[old]!].slice(0, 24), shape: (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + ':' + seq.length,
      sketch, name: null, nameConfidence: null, nameSource: null, returns: m.returns,
    };
  });
  if (functions.length && origin[order[0]!] === 'entry' || entryOff >= 0) {
    const e = functions.find((f) => f.origin === 'entry');
    if (e) { e.name = 'entry'; e.nameConfidence = 'verified-source'; e.nameSource = `application entry point 0x${(base + entryOff).toString(16)} (${FM1_TARGET.evidence})`; }
  }

  const classes = opts.classes;
  const topClasses = [...classCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([c, count]) => ({ name: classes?.[c]?.name ?? (c === 0xffff ? '<emulator-internal>' : `class#${c}`), syntax: classes?.[c]?.syntax ?? '', count }));
  const origins: Record<FunctionOrigin, number> = { entry: 0, call: 0, prologue: 0, pointer: 0 };
  for (const f of functions) origins[f.origin]++;
  opts.onProgress?.(1, 'done');

  return {
    base, length: len, entry: entryOff >= 0 ? (base + entryOff) >>> 0 : null, ramCopy, functions, strings, stringTables,
    coverage: { reachedBytes: reached, linearBytes: reached + linear, undecodableBytes: undec, instructions, reachedPct: pct(reached, len), linearPct: pct(reached + linear, len), paddingBytes: padding, reachedPctOfContent: pct(reached, content), linearPctOfContent: pct(linearContent, content) },
    unsupportedOnPath: unsupported, undecodableRanges: undecRanges, undecodableRangeCount: undecRangeCount, decoderTraps: sweep.traps.map((t) => (base + t) >>> 0),
    tableBranches, indirectCalls, indirectJumps, fpuInstructions: fpuTotal,
    externalTargets: [...extTargets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([addr, count]) => ({ addr: addr >>> 0, count, region: memoryMapEntry(addr)?.name ?? null })),
    peripheralRefs: [...periph.values()].sort((a, b) => b.count - a.count).map((p) => ({ name: p.entry.name, start: p.entry.start, count: p.count, sites: p.sites, confidence: p.entry.confidence })),
    constants: [...notable.entries()].map(([value, c]) => ({ value, ...c })),
    topClasses, origins,
  };
}

const pct = (a: number, b: number): number => (b ? Math.round((a / b) * 10000) / 100 : 0);

/** Index of the function that contains `addr` (by owned range), or -1. Functions must be sorted by address. */
export function functionAt(functions: readonly BinFunction[], addr: number): number {
  let lo = 0, hi = functions.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (functions[mid]!.addr <= addr) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  if (best >= 0 && addr < functions[best]!.end) return best;
  return -1;
}

/** Display label of a binary function: its name, or fn_<address>. */
export const fnLabel = (f: BinFunction): string => f.name ?? `fn_${f.addr.toString(16).padStart(8, '0')}`;

// ---------------------------------------------------------------------------------------------
// Symbol naming
// ---------------------------------------------------------------------------------------------

/** Parse a linker map (GNU ld / lld text forms): `address size … symbol` lines. Returns address → name. */
export function parseLinkerMap(text: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const line of text.split(/\r?\n/)) {
    let m = /^\s*([0-9a-fA-F]{6,16})\s+[0-9a-fA-F]{6,16}\s+[0-9a-fA-F]+\s+\d+\s+([A-Za-z_$][\w.$]*)\s*$/.exec(line); // lld: VMA LMA Size Align Symbol
    if (!m) m = /^\s*0x([0-9a-fA-F]{8,16})\s+([A-Za-z_$][\w.$]*)\s*$/.exec(line); // GNU ld: 0xaddr symbol
    if (!m) m = /^\s*([0-9a-fA-F]{6,16})\s+[0-9a-fA-F]+\s+\d+\s+([A-Za-z_$][\w.$]*)\s*$/.exec(line); // lld without LMA column
    if (!m) continue;
    const name = m[2]!;
    if (name.startsWith('.') || /\.(o|a|c)$/.test(name)) continue;
    const addr = Number.parseInt(m[1]!.slice(-8), 16) >>> 0;
    if (!out.has(addr)) out.set(addr, name);
  }
  return out;
}

/**
 * Name functions from a map of exactly this build (address match → `verified-source`).
 * Returns how many were named; functions not present in the map are left alone.
 */
export function applyMapSymbols(a: CodeAnalysis, map: ReadonlyMap<number, string>, mapName: string): number {
  let n = 0;
  for (const f of a.functions) {
    const name = map.get(f.addr) ?? (f.runAddr !== null ? map.get(f.runAddr) : undefined);
    if (!name) continue;
    f.name = name; f.nameConfidence = 'verified-source'; f.nameSource = `address match in ${mapName}`;
    n++;
  }
  return n;
}

/** Shape signatures of named reference functions (e.g. from a closed library's object files). */
export interface ShapeSignature { name: string; shape: string; size: number; source: string }

/**
 * Name functions whose instruction-class sequence equals exactly one reference signature, and is unique in the
 * image too. A pattern match, so the name is `inferred` — two different functions can share a shape.
 */
export function applyShapeSignatures(a: CodeAnalysis, sigs: readonly ShapeSignature[], minInsns = 8): number {
  const byShape = new Map<string, ShapeSignature | null>();
  for (const s of sigs) byShape.set(s.shape, byShape.has(s.shape) ? null : s);
  const counts = new Map<string, number>();
  for (const f of a.functions) counts.set(f.shape, (counts.get(f.shape) ?? 0) + 1);
  let n = 0;
  for (const f of a.functions) {
    if (f.name || f.insns < minInsns || counts.get(f.shape) !== 1) continue;
    const s = byShape.get(f.shape);
    if (!s) continue;
    f.name = s.name; f.nameConfidence = 'inferred'; f.nameSource = `instruction-shape match with ${s.source}`;
    n++;
  }
  return n;
}

/** Shape hash of a standalone code fragment (same hash as BinFunction.shape for a function decoded linearly). */
export function shapeOfLinear(sweep: SweepTable, from: number, to: number): { shape: string; insns: number } {
  let h1 = 0x811c9dc5, h2 = 0x9747b28c, n = 0;
  for (let o = from; o < to;) {
    const l = sweep.len(o);
    if (!l) return { shape: '', insns: 0 };
    const c = sweep.cls(o);
    h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 ^ (c + 0x9e37), 0x5bd1e995); h2 ^= h2 >>> 15;
    n++; o += l;
  }
  return { shape: (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + ':' + n, insns: n };
}

// ---------------------------------------------------------------------------------------------
// Asset carving (heuristics; every hit is `inferred`)
// ---------------------------------------------------------------------------------------------

/** Options of {@link carveAssets}. */
export interface CarveOptions {
  /** Byte ranges to skip (reached code, strings), as [start, end) flash offsets, sorted. */
  skip?: Array<[number, number]>;
  maxAssets?: number;
}

const le16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);
const s16 = (b: Uint8Array, o: number): number => { const v = le16(b, o); return v & 0x8000 ? v - 0x10000 : v; };
const le32 = (b: Uint8Array, o: number): number => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

/** Carve asset candidates (RGB565 images, fonts, wavetables, samples, lookup tables) from a flash image by heuristics. */
export function carveAssets(flash: Uint8Array, opts: CarveOptions = {}): CarvedAsset[] {
  const n = flash.length;
  const skipMask = new Uint8Array(n);
  for (const [s, e] of opts.skip ?? []) skipMask.fill(1, Math.max(0, s), Math.min(n, e));
  const max = opts.maxAssets ?? 300;
  const out: CarvedAsset[] = [];
  const taken = new Uint8Array(n);
  const add = (a: Omit<CarvedAsset, 'id' | 'hash' | 'addr' | 'refs'>): void => {
    if (out.length >= max) return;
    for (let i = a.flashOffset; i < a.flashOffset + a.bytes && i < n; i++) taken[i] = 1;
    let h = 0x811c9dc5;
    for (let i = a.flashOffset; i < a.flashOffset + a.bytes && i < n; i++) h = Math.imul(h ^ flash[i]!, 0x01000193);
    out.push({ ...a, id: `asset-${a.flashOffset.toString(16)}`, addr: flashToCpu(a.flashOffset), hash: (h >>> 0).toString(16).padStart(8, '0') + ':' + a.bytes, refs: 0 });
  };

  // -- containers by magic -----------------------------------------------------------------
  for (let i = 0; i + 16 < n; i++) {
    const c = flash[i]!;
    if (c === 0x52 && flash[i + 1] === 0x49 && flash[i + 2] === 0x46 && flash[i + 3] === 0x46 && flash[i + 8] === 0x57 && flash[i + 9] === 0x41 && flash[i + 10] === 0x56 && flash[i + 11] === 0x45) {
      const size = le32(flash, i + 4) + 8;
      if (size > 44 && i + size <= n) add({ kind: 'container', heuristic: 'magic:riff-wave', flashOffset: i, bytes: size, score: 0.95, detail: 'RIFF/WAVE header with a length that fits the image' });
    } else if (c === 0x89 && flash[i + 1] === 0x50 && flash[i + 2] === 0x4e && flash[i + 3] === 0x47 && flash[i + 4] === 0x0d && flash[i + 5] === 0x0a) {
      let e = i + 8;
      while (e + 12 <= n) { const l = ((flash[e]! << 24) | (flash[e + 1]! << 16) | (flash[e + 2]! << 8) | flash[e + 3]!) >>> 0; const iend = flash[e + 4] === 0x49 && flash[e + 5] === 0x45 && flash[e + 6] === 0x4e && flash[e + 7] === 0x44; e += 12 + l; if (iend || l > n) break; }
      if (e <= n) add({ kind: 'container', heuristic: 'magic:png', flashOffset: i, bytes: e - i, score: 0.95, detail: 'PNG signature and chunk chain' });
    } else if (c === 0x5d && flash[i + 1] === 0 && flash[i + 2] === 0 && (flash[i + 3] === 0x01 || flash[i + 3] === 0x10 || flash[i + 3] === 0x80) && flash[i + 4] === 0 && !skipMask[i]) {
      const unpacked = le32(flash, i + 5);
      if (unpacked > 256 && unpacked < 4 * 1024 * 1024 && le32(flash, i + 9) === 0) add({ kind: 'container', heuristic: 'magic:lzma-alone', flashOffset: i, bytes: 13, score: 0.5, detail: `LZMA "alone" header (properties 0x5D, dictionary ${le32(flash, i + 1)} bytes, unpacked size ${unpacked}); compressed length not determined` });
    }
  }

  // -- 5x7 column font: '!' = 00 00 5F 00 00 followed by '"' = 00 07 00 07 00 ----------------
  for (let i = 0; i + 480 < n; i++) {
    if (flash[i + 2] !== 0x5f || flash[i] !== 0 || flash[i + 1] !== 0 || flash[i + 3] !== 0 || flash[i + 4] !== 0) continue;
    for (const stride of [5, 6, 7, 8]) {
      const q = i + stride;
      if (flash[q] === 0 && flash[q + 1] === 0x07 && flash[q + 2] === 0 && flash[q + 3] === 0x07 && flash[q + 4] === 0) {
        const start = i - stride; // the space glyph precedes '!'
        if (start < 0) continue;
        let glyphs = 2;
        for (let g = start + 2 * stride; g + stride <= n && glyphs < 224; g += stride) { let any = 0; for (let k = 0; k < stride; k++) any |= flash[g + k]!; if (!any && glyphs > 94) break; glyphs++; }
        glyphs = Math.min(glyphs, 96);
        add({ kind: 'font-1bpp', heuristic: 'font5x7-signature', flashOffset: start, bytes: glyphs * stride, width: 5, height: 7, score: 0.9, detail: `column-major 5x7 glyphs, ${stride} bytes per glyph, ${glyphs} glyphs from space (the "!" and '"' glyphs match the common 5x7 table)` });
        i = start + glyphs * stride;
        break;
      }
    }
  }

  // -- smooth signed 16-bit runs: wavetables and PCM -------------------------------------------
  for (let i = 0; i + 256 <= n; i += 2) {
    if (skipMask[i] || taken[i]) continue;
    let j = i, minV = 0x7fff, maxV = -0x8000, prev = s16(flash, i), sumAbs = 0, crossings = 0, flat = 0;
    for (; j + 2 <= n && !skipMask[j] && !taken[j] && j - i < 400000; j += 2) {
      const v = s16(flash, j);
      const d = Math.abs(v - prev);
      const range = Math.max(256, maxV - minV);
      if (j - i >= 64 && d > range / 3) break;
      if (j - i < 64 && d > 12000) break;
      if (d === 0) { flat++; if (flat > 48) break; } else flat = 0;
      if ((v < 0) !== (prev < 0)) crossings++;
      sumAbs += d; prev = v;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const samples = (j - i) >> 1;
    const range = maxV - minV;
    if (samples >= 128 && range >= 2000) {
      const meanStep = sumAbs / samples;
      if (meanStep < range / 6 && meanStep > 0.5) {
        const isPcm = samples >= 2048 && crossings >= 16;
        add({ kind: isPcm ? 'pcm-sample' : 'wavetable', heuristic: 'smooth-int16', flashOffset: i, bytes: samples * 2, score: Math.min(0.9, 0.4 + Math.min(samples, 4096) / 8192 + (meanStep < range / 20 ? 0.1 : 0)), detail: `${samples} signed 16-bit values, range ${minV}..${maxV}, mean step ${meanStep.toFixed(1)}, ${crossings} zero crossings` });
        i = j - 2;
        continue;
      }
    }
    if (samples > 64) i += 30; // do not rescan a rejected run word by word
  }

  // -- monotonic 32-bit tables ---------------------------------------------------------------
  for (let i = 0; i + 96 <= n; i += 4) {
    if (skipMask[i] || taken[i]) continue;
    let j = i + 4, dir = 0;
    for (; j + 4 <= n && !skipMask[j] && !taken[j]; j += 4) {
      const a = le32(flash, j - 4), b = le32(flash, j);
      const d = b > a ? 1 : b < a ? -1 : 0;
      if (d === 0 || (dir && d !== dir)) break;
      // steps must stay comparable (rules out pointer tables with one huge jump)
      if (Math.abs(b - a) > Math.max(a, b) / 2 + 65536) break;
      dir = d;
    }
    const count = (j - i) >> 2;
    if (count >= 24 && le32(flash, i) !== le32(flash, j - 4)) {
      const first = le32(flash, i), last = le32(flash, j - 4);
      const looksPointers = first >= 0x01c00000 && first < 0x02100000 && last >= 0x01c00000 && last < 0x02100000;
      if (!looksPointers) add({ kind: 'lookup-table', heuristic: 'monotonic-u32', flashOffset: i, bytes: count * 4, score: Math.min(0.85, 0.4 + count / 256), detail: `${count} strictly ${dir > 0 ? 'increasing' : 'decreasing'} 32-bit values, ${first}..${last}` });
      i = j - 4;
    }
  }

  // -- RGB565 images: low-entropy 16-bit regions with strong row-to-row repetition --------------
  const WIN = 512; // words
  for (let i = 0; i + WIN * 2 <= n; i += WIN) {
    if (i & 1) i++;
    if (skipMask[i] || taken[i]) continue;
    // extend a region while windows keep the run-length property
    let e = i;
    const okWindow = (s: number): boolean => {
      if (s + WIN * 2 > n) return false;
      let same = 0, pad = 0;
      const distinct = new Set<number>();
      for (let k = 0; k < WIN; k++) {
        const o = s + k * 2;
        if (skipMask[o] || taken[o]) return false;
        const v = le16(flash, o);
        if (k && v === le16(flash, o - 2)) same++;
        if (v === 0xffff) pad++;
        if (distinct.size <= 300) distinct.add(v);
      }
      return same / WIN >= 0.3 && distinct.size >= 3 && distinct.size <= 300 && pad / WIN < 0.9;
    };
    while (okWindow(e)) e += WIN * 2;
    const words = (e - i) >> 1;
    if (words < 1024) continue;
    let bestW = 0, bestScore = 0, sum = 0, tested = 0;
    const sample = Math.min(words, 8192);
    for (let w = 8; w <= 240; w++) {
      let match = 0, total = 0;
      for (let k = 0; k + w < sample; k += 3) { total++; if (le16(flash, i + k * 2) === le16(flash, i + (k + w) * 2)) match++; }
      const sc = total ? match / total : 0;
      sum += sc; tested++;
      if (sc > bestScore + 0.01) { bestScore = sc; bestW = w; }
    }
    const mean = sum / tested;
    if (bestW && bestScore >= 0.55 && bestScore - mean >= 0.1) {
      const height = Math.floor(words / bestW);
      if (height >= 8) add({ kind: 'image-rgb565', heuristic: 'rgb565-row-autocorrelation', flashOffset: i, bytes: bestW * height * 2, width: bestW, height, score: Math.min(0.85, bestScore), detail: `16-bit words with ${Math.round(bestScore * 100)} % repetition at a ${bestW}-pixel stride (mean over other widths ${Math.round(mean * 100)} %); width and pixel format are guesses` });
    }
    i = e - WIN;
  }

  return out.sort((a, b) => a.flashOffset - b.flashOffset);
}

/** Count constant loads that point at each carved asset (first bytes), and note them. */
export function linkAssetRefs(assets: CarvedAsset[], constValues: ReadonlyMap<number, number>): void {
  for (const a of assets) {
    if (a.addr === null) continue;
    a.refs = constValues.get(a.addr) ?? 0;
  }
}

// ---------------------------------------------------------------------------------------------
// Previews (raw RGBA; PNG encoding lives in png.ts)
// ---------------------------------------------------------------------------------------------

/** An RGBA raster (preview of a carved asset). */
export interface RgbaImage { width: number; height: number; rgba: Uint8Array }

/** Render an image-like carved asset as RGBA for a PNG preview, or null when it is not image-like. */
export function previewAsset(flash: Uint8Array, a: CarvedAsset): RgbaImage | null {
  const px = (img: RgbaImage, x: number, y: number, r: number, g: number, b: number): void => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
    const o = (y * img.width + x) * 4;
    img.rgba[o] = r; img.rgba[o + 1] = g; img.rgba[o + 2] = b; img.rgba[o + 3] = 255;
  };
  const blank = (w: number, h: number, v = 16): RgbaImage => { const img = { width: w, height: h, rgba: new Uint8Array(w * h * 4) }; for (let i = 0; i < w * h; i++) { img.rgba[i * 4] = v; img.rgba[i * 4 + 1] = v; img.rgba[i * 4 + 2] = v + 6; img.rgba[i * 4 + 3] = 255; } return img; };
  if (a.kind === 'image-rgb565' && a.width && a.height) {
    const h = Math.min(a.height, 480);
    const img = blank(a.width, h, 0);
    for (let y = 0; y < h; y++) for (let x = 0; x < a.width; x++) {
      const v = le16(flash, a.flashOffset + (y * a.width + x) * 2);
      px(img, x, y, ((v >> 11) * 527 + 23) >> 6, (((v >> 5) & 0x3f) * 259 + 33) >> 6, ((v & 0x1f) * 527 + 23) >> 6);
    }
    return img;
  }
  if (a.kind === 'font-1bpp') {
    const stride = Math.max(5, Math.round(a.bytes / 96)) || 5;
    const glyphs = Math.floor(a.bytes / stride);
    const cols = 16, rows = Math.ceil(glyphs / cols);
    const img = blank(cols * 7 + 1, rows * 9 + 1);
    for (let g = 0; g < glyphs; g++) for (let c = 0; c < 5; c++) {
      const bits = flash[a.flashOffset + g * stride + c]!;
      for (let r = 0; r < 8; r++) if (bits & (1 << r)) px(img, 1 + (g % cols) * 7 + c, 1 + Math.floor(g / cols) * 9 + r, 230, 230, 230);
    }
    return img;
  }
  if (a.kind === 'wavetable' || a.kind === 'pcm-sample' || a.kind === 'lookup-table') {
    const W = 320, H = 96, img = blank(W, H);
    const wide = a.kind === 'lookup-table';
    const count = wide ? a.bytes >> 2 : a.bytes >> 1;
    const val = (k: number): number => (wide ? le32(flash, a.flashOffset + k * 4) : s16(flash, a.flashOffset + k * 2));
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < count; k++) { const v = val(k); if (v < lo) lo = v; if (v > hi) hi = v; }
    const span = hi - lo || 1;
    for (let x = 0; x < W; x++) {
      const k0 = Math.floor((x / W) * count), k1 = Math.max(k0 + 1, Math.floor(((x + 1) / W) * count));
      let mn = Infinity, mx = -Infinity;
      for (let k = k0; k < k1 && k < count; k++) { const v = val(k); if (v < mn) mn = v; if (v > mx) mx = v; }
      const y0 = Math.round((1 - (mx - lo) / span) * (H - 3)) + 1, y1 = Math.round((1 - (mn - lo) / span) * (H - 3)) + 1;
      for (let y = y0; y <= y1; y++) px(img, x, y, 110, 200, 255);
    }
    return img;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Version diff
// ---------------------------------------------------------------------------------------------

/** One side of a binary comparison. */
export interface BinaryDiffInput { label: string; code: CodeAnalysis; assets: CarvedAsset[]; regions: RegionInfo[]; appBytes: number; identity: string | null }

/** A function matched between two images, with similarity and how it was matched. */
export interface FunctionMatch { a: number; b: number; addrA: number; addrB: number; sizeA: number; sizeB: number; similarity: number; how: 'identical-shape' | 'strings' | 'call-position' | 'sketch'; name: string | null }

/** Function-, string-, asset- and layout-level differences between two analysed images. */
export interface BinaryDiff {
  a: string;
  b: string;
  functions: { a: number; b: number; identical: number; changed: number; removed: number; added: number; matchedBy: Record<string, number> };
  /** Capped lists for display. */
  changed: FunctionMatch[];
  removed: Array<{ addr: number; size: number; name: string | null; strings: string[] }>;
  added: Array<{ addr: number; size: number; name: string | null; strings: string[] }>;
  strings: { a: number; b: number; common: number; removed: string[]; added: string[]; removedCount: number; addedCount: number };
  assets: { a: number; b: number; common: number; removed: number; added: number };
  layout: Array<{ region: string; a: string | null; b: string | null; changed: boolean }>;
  code: { bytesA: number; bytesB: number; reachedPctA: number; reachedPctB: number };
  /** What the numbers mean and do not mean. */
  method: string;
}

const jaccard = (a: readonly number[], b: readonly number[]): number => {
  if (!a.length || !b.length) return 0;
  const s = new Set(a);
  let inter = 0;
  for (const x of b) if (s.has(x)) inter++;
  return inter / (a.length + b.length - inter);
};

/** Compare two analysed images at function level (identical / changed / added / removed), plus strings, assets and layout. */
export function diffBinaries(A: BinaryDiffInput, B: BinaryDiffInput, cap = 60): BinaryDiff {
  const fa = A.code.functions, fb = B.code.functions;
  const ma = new Int32Array(fa.length).fill(-1), mb = new Int32Array(fb.length).fill(-1);
  const how: Array<FunctionMatch['how'] | undefined> = [];
  const sim = new Float32Array(fa.length);
  const link = (i: number, j: number, h: FunctionMatch['how'], s: number): void => { ma[i] = j; mb[j] = i; how[i] = h; sim[i] = s; };

  // 1. identical instruction-class sequence, taken in address order within each shape group
  const groupB = new Map<string, number[]>();
  fb.forEach((f, j) => { (groupB.get(f.shape) ?? groupB.set(f.shape, []).get(f.shape)!).push(j); });
  const groupA = new Map<string, number[]>();
  fa.forEach((f, i) => { (groupA.get(f.shape) ?? groupA.set(f.shape, []).get(f.shape)!).push(i); });
  for (const [shape, ia] of groupA) {
    const jb = groupB.get(shape);
    if (!jb) continue;
    // ambiguous groups (many tiny identical functions) only pair when both sides have the same count
    if (ia.length !== jb.length && fa[ia[0]!]!.insns < 6) continue;
    for (let k = 0; k < Math.min(ia.length, jb.length); k++) link(ia[k]!, jb[k]!, 'identical-shape', 1);
  }

  // 2. the same unique set of referenced strings
  const strKey = (code: CodeAnalysis, f: BinFunction): string => (f.strings.length ? f.strings.map((s) => code.strings[s]!.text).sort().join('\u0001') : '');
  const keyB = new Map<string, number[]>();
  fb.forEach((f, j) => { if (mb[j] !== -1) return; const k = strKey(B.code, f); if (k) (keyB.get(k) ?? keyB.set(k, []).get(k)!).push(j); });
  const keyA = new Map<string, number[]>();
  fa.forEach((f, i) => { if (ma[i] !== -1) return; const k = strKey(A.code, f); if (k) (keyA.get(k) ?? keyA.set(k, []).get(k)!).push(i); });
  for (const [k, ia] of keyA) { const jb = keyB.get(k); if (jb && ia.length === 1 && jb.length === 1) link(ia[0]!, jb[0]!, 'strings', Math.max(0.3, jaccard(fa[ia[0]!]!.sketch, fb[jb[0]!]!.sketch))); }

  // 3. same position in the callee lists of matched parents (two rounds)
  for (let round = 0; round < 3; round++) {
    let linked = 0;
    for (let i = 0; i < fa.length; i++) {
      const j = ma[i]!;
      if (j < 0) continue;
      const ca = fa[i]!.calls, cb = fb[j]!.calls;
      if (ca.length !== cb.length) continue;
      for (let k = 0; k < ca.length; k++) {
        const x = ca[k]!, y = cb[k]!;
        if (ma[x] !== -1 || mb[y] !== -1) continue;
        const sa = fa[x]!.size, sb = fb[y]!.size;
        if (Math.min(sa, sb) / Math.max(sa, sb) < 0.5) continue;
        link(x, y, 'call-position', Math.max(0.3, jaccard(fa[x]!.sketch, fb[y]!.sketch)));
        linked++;
      }
    }
    if (!linked) break;
  }

  // 4. sketch similarity through an inverted index
  const inv = new Map<number, number[]>();
  fb.forEach((f, j) => { if (mb[j] !== -1 || f.insns < 6) return; for (const g of f.sketch) (inv.get(g) ?? inv.set(g, []).get(g)!).push(j); });
  const cands: Array<[number, number, number]> = [];
  fa.forEach((f, i) => {
    if (ma[i] !== -1 || f.insns < 6) return;
    const votes = new Map<number, number>();
    for (const g of f.sketch) for (const j of inv.get(g) ?? []) votes.set(j, (votes.get(j) ?? 0) + 1);
    for (const [j, v] of votes) {
      if (v < 3) continue;
      const s = jaccard(f.sketch, fb[j]!.sketch);
      const sizeRatio = Math.min(f.size, fb[j]!.size) / Math.max(f.size, fb[j]!.size);
      if (s >= 0.5 && sizeRatio >= 0.5) cands.push([s * 0.8 + sizeRatio * 0.2, i, j]);
    }
  });
  cands.sort((x, y) => y[0] - x[0]);
  for (const [s, i, j] of cands) if (ma[i] === -1 && mb[j] === -1) link(i, j, 'sketch', Math.round(s * 100) / 100);

  const matchedBy: Record<string, number> = {};
  let identical = 0, changedN = 0;
  const changed: FunctionMatch[] = [];
  for (let i = 0; i < fa.length; i++) {
    const j = ma[i]!;
    if (j < 0) continue;
    matchedBy[how[i]!] = (matchedBy[how[i]!] ?? 0) + 1;
    if (how[i] === 'identical-shape') { identical++; continue; }
    changedN++;
    changed.push({ a: i, b: j, addrA: fa[i]!.addr, addrB: fb[j]!.addr, sizeA: fa[i]!.size, sizeB: fb[j]!.size, similarity: Math.round(sim[i]! * 100) / 100, how: how[i]!, name: fa[i]!.name ?? fb[j]!.name });
  }
  changed.sort((x, y) => Math.abs(y.sizeB - y.sizeA) - Math.abs(x.sizeB - x.sizeA));
  const describe = (code: CodeAnalysis, f: BinFunction) => ({ addr: f.addr, size: f.size, name: f.name, strings: f.strings.slice(0, 3).map((s) => code.strings[s]!.text.slice(0, 40)) });
  const removedAll = fa.filter((_, i) => ma[i] === -1), addedAll = fb.filter((_, j) => mb[j] === -1);
  const bySize = (x: BinFunction, y: BinFunction): number => y.size - x.size;

  const sa = new Map<string, number>(), sb = new Map<string, number>();
  for (const s of A.code.strings) sa.set(s.text, (sa.get(s.text) ?? 0) + 1);
  for (const s of B.code.strings) sb.set(s.text, (sb.get(s.text) ?? 0) + 1);
  const sRemoved = [...sa.keys()].filter((t) => !sb.has(t)), sAdded = [...sb.keys()].filter((t) => !sa.has(t));
  const interesting = (t: string): number => (/[A-Za-z]{3}/.test(t) ? 1 : 0) * Math.min(t.length, 40);

  const ha = new Set(A.assets.map((x) => x.hash)), hb = new Set(B.assets.map((x) => x.hash));
  const commonAssets = [...ha].filter((h) => hb.has(h)).length;

  const names = [...new Set([...A.regions, ...B.regions].map((r) => r.name))];
  const fmt = (r: RegionInfo | undefined): string | null => (r ? `0x${r.flashStart.toString(16)}-0x${r.flashEnd.toString(16)} (${r.flashEnd - r.flashStart} bytes)` : null);
  const layout = names.map((name) => { const a = fmt(A.regions.find((r) => r.name === name)), b = fmt(B.regions.find((r) => r.name === name)); return { region: name, a, b, changed: a !== b }; });

  return {
    a: A.label, b: B.label,
    functions: { a: fa.length, b: fb.length, identical, changed: changedN, removed: removedAll.length, added: addedAll.length, matchedBy },
    changed: changed.slice(0, cap),
    removed: removedAll.sort(bySize).slice(0, cap).map((f) => describe(A.code, f)),
    added: addedAll.sort(bySize).slice(0, cap).map((f) => describe(B.code, f)),
    strings: { a: sa.size, b: sb.size, common: sa.size - sRemoved.length, removed: sRemoved.sort((x, y) => interesting(y) - interesting(x)).slice(0, cap), added: sAdded.sort((x, y) => interesting(y) - interesting(x)).slice(0, cap), removedCount: sRemoved.length, addedCount: sAdded.length },
    assets: { a: A.assets.length, b: B.assets.length, common: commonAssets, removed: ha.size - commonAssets, added: hb.size - commonAssets },
    layout,
    code: { bytesA: A.appBytes, bytesB: B.appBytes, reachedPctA: A.code.coverage.reachedPct, reachedPctB: B.code.coverage.reachedPct },
    method: 'Functions are paired by identical instruction-class sequence (operands ignored, so relocated but otherwise equal code counts as identical), then by the set of strings they reference, by position in the call lists of paired callers, and by similarity of instruction 3-gram sketches. "identical" therefore means the same instruction classes in the same order, not byte equality; "added"/"removed" means no counterpart was found by these four rules.',
  };
}
