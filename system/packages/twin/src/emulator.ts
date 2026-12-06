/**
 * Fm1Emulator — typed wrapper over the vendored fm1-emu core (`assets/fm1_web.wasm`, MIT, built unmodified
 * from system/native/fm1-emu; C-ABI in crates/fm1-web/src/lib.rs).
 *
 * Pure: runs in Node, in a Worker and inside an AudioWorklet. After `bootPackage()` the hot path
 * (`render`, `lcd`, `leds`, inputs, `midiByte`) performs no JavaScript allocation; typed-array views are
 * re-created only if the WebAssembly memory grows.
 *
 * Determinism: the machine is driven only by the calls made here (no wall clock, no randomness), so the
 * same package + options + sequence of calls gives identical LCD, flash and audio. The block JIT changes
 * speed, not results (asserted by emulator.test.ts).
 *
 * The block-JIT host half (`env.fm1_jit_compile`) is ported from upstream web/jit.js
 * (https://github.com/joakimeriksson/fm1-emu, MIT, Copyright (c) 2026 Joakim Eriksson).
 */
import { CORE_LED_COUNT, CORE_POT_MAX, FM1_CONTROL_BINDINGS, indexBindings, type ControlBinding } from './controls.ts';
import { captureData, restoreData, type CheckpointData } from './checkpoint-data';

/** Same-core restart image, distinct from the public flash-only snapshot format. */
export interface EmulatorCheckpoint {
  package: Uint8Array;
  bootOptions: BootOptions;
  memory: Uint8Array;
  jit: { code: Uint8Array; slot: number; hRead: number; hWrite: number; hOp: number }[];
  fields: CheckpointData;
  stats: CheckpointData;
}

export const LCD_WIDTH = 240;
export const LCD_HEIGHT = 240;
export const FLASH_SIZE = 1 << 20;
export const SECTOR_SIZE = 4096;
export const EMU_SAMPLE_RATE = 44100;
/** `fm1_render` hands out at most this many frames per call. */
export const MAX_RENDER_FRAMES = 1024;
/** Emulated CPU clock used when none is given (upstream page default; the chip's nominal clock is 240 MHz). */
export const DEFAULT_MHZ = 100;
/** Run budget per render for offline use: the machine runs until the frames exist (never short once audio plays). */
export const OFFLINE_BUDGET = 50_000_000;

interface CoreExports {
  memory: WebAssembly.Memory;
  __indirect_function_table: WebAssembly.Table;
  fm1_alloc(n: number): number;
  fm1_boot_fwsc(p: number, n: number, syx: number, syxLen: number, mhz: number): number;
  fm1_render(frames: number, maxInsns: number): number;
  fm1_out_l(): number; fm1_out_r(): number;
  fm1_lcd(): number; fm1_lcd_revision(): number; fm1_lcd_timed(on: number): void;
  fm1_leds(): number; fm1_board(): number;
  fm1_key(id: number, down: number): void; fm1_enc(enc: number, clicks: number): void; fm1_pot(v: number): void;
  fm1_analog(idx: number, value: number): void; fm1_midi(b: number): void;
  fm1_flash(): number; fm1_flash_base(): number; fm1_flash_len(): number; fm1_flash_revision(): number; fm1_flash_busy(): number;
  fm1_flash_restore(p: number, n: number): number; fm1_flash_part(part: number): void; fm1_load_syx(p: number, n: number): number;
  fm1_jit(on: number, perRender: number): void; fm1_ahead(frames: number): void; fm1_jit_selftest(): number;
  fm1_profile(on: number): void; fm1_profile_report(): number;
  fm1_cpu1_survives(on: number): void;
  fm1_ms(): number; fm1_idle_ms(): number; fm1_starved(): number; fm1_minsns(): number; fm1_halted(): number; fm1_cpu1_fault(): number;
}

export interface JitStats { regions: number; failed: number; bytes: number; tableSlots: number; compileMs: number; compileMaxMs: number; error: string }

export interface EmulatorOptions {
  /** Compile hot blocks to WebAssembly (default true). Speed only; results are identical. */
  jit?: boolean;
  /** Blocks that may be compiled inside one render (bounds the time a quantum can spend compiling). Default 16. */
  jitPerRender?: number;
  /** `fm1_ahead`: frames the machine may run ahead for an even load (real-time use: 1024; offline: 0). Default 0. */
  ahead?: number;
  controls?: readonly ControlBinding[];
  /** Clock for JIT compile-time statistics only (never fed to the machine). */
  now?: () => number;
}

export interface BootOptions {
  /** Emulated CPU clock in MHz (timers convert cycles to real time, so firmware time stays right at any clock). */
  mhz?: number;
  /** Full 1 MiB flash image to lay over the package's fresh flash before the first instruction (snapshot restore). */
  flashImage?: Uint8Array;
  /** DX7 32-voice bank for the stock firmware's patch slots. */
  syx?: Uint8Array;
  flashPart?: 'p25q80' | 'uc25hq80';
  /** LCD transfers take their SPI time as on the device (default off: instant). */
  lcdTimed?: boolean;
  /** A core-1 fault stops that core only (default off: the machine halts). */
  cpu1Survives?: boolean;
  /** Enable the core's block profile (`profileReport()`); must be chosen at boot. */
  profile?: boolean;
}

export interface AudioBlock {
  /** Views into the core's output buffers: read only the first `frames` samples, before the next render. */
  l: Float32Array;
  r: Float32Array;
  frames: number;
  /** Frames that are audio produced by the firmware's I2S stream (the rest are zero: boot or underrun). */
  real: number;
}

export interface EmulatorStats {
  booted: boolean;
  /** 0 = FM-1, 1 = SMK-37 (the package says which). */
  board: number;
  mhz: number;
  /** Emulated milliseconds since boot. */
  ms: number;
  /** Of which idle skipping jumped over (costs nothing to emulate). */
  idleMs: number;
  /** I2S half buffers the firmware did not refill in time (its own sound breaks up at this clock). */
  starved: number;
  halted: boolean;
  cpu1Fault: boolean;
  /** Renders that returned fewer real frames than asked after audio had started (host-side underruns). */
  shortRenders: number;
  framesRendered: number;
  lcdRevision: number;
  flashRevision: number;
  flashBusy: boolean;
  /** cpu0 run budget handed out, in millions of instructions (not instructions executed). */
  budgetMinsns: number;
  jit: JitStats & { enabled: boolean };
}

export interface Fm1Snapshot {
  format: 'fm1box-twin-snapshot';
  version: 1;
  tier: 'binary-emu';
  /** Identifies the package the flash belongs to (FNV-1a 32 of the .fwsc bytes; callers may add a sha256). */
  packageFnv: string;
  packageBytes: number;
  mhz: number;
  flashRevision: number;
  emulatedMs: number;
  /** True if the flash chip was mid-write when captured (a sector may be half-written). */
  flashBusy: boolean;
  flash: Uint8Array;
}

export class EmulatorError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'EmulatorError';
    this.code = code;
  }
}

/** FNV-1a 32-bit, as 8 hex digits. Cheap, allocation-free content fingerprint (not cryptographic). */
export function fnv1a32(bytes: ArrayLike<number>, length: number = bytes.length): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < length; i++) {
    h ^= bytes[i]! & 0xff;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
/** FNV-1a over 16-bit words (LCD frames). */
export function fnv1a32Words(words: Uint16Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) {
    const v = words[i]!;
    h = Math.imul(h ^ (v & 0xff), 0x01000193);
    h = Math.imul(h ^ (v >> 8), 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Sectors of `flash` that differ from `base`, packed as the core's restore records (u32 LE offset + 4 KiB). */
export function packChangedSectors(base: Uint8Array, flash: Uint8Array): { records: Uint8Array; sectors: number } {
  if (base.length !== FLASH_SIZE || flash.length !== FLASH_SIZE) throw new EmulatorError('invalid_flash', `Flash images must be ${FLASH_SIZE} bytes (got ${base.length} and ${flash.length})`);
  const changed: number[] = [];
  for (let at = 0; at < FLASH_SIZE; at += SECTOR_SIZE) {
    for (let i = at; i < at + SECTOR_SIZE; i++) if (base[i] !== flash[i]) { changed.push(at); break; }
  }
  const records = new Uint8Array(changed.length * (4 + SECTOR_SIZE));
  const dv = new DataView(records.buffer);
  changed.forEach((at, k) => {
    const o = k * (4 + SECTOR_SIZE);
    dv.setUint32(o, at, true);
    records.set(flash.subarray(at, at + SECTOR_SIZE), o + 4);
  });
  return { records, sectors: changed.length };
}

function toBytes(src: Uint8Array | ArrayBuffer): Uint8Array {
  return src instanceof Uint8Array ? src : new Uint8Array(src);
}

/** Original firmware CPU/peripheral host.
 * `checkpoint(): EmulatorCheckpoint` captures a booted machine's full linear memory, package,
 * boot options, JIT module bytes/table slots and scalar host fields between Wasm calls. It allocates
 * and throws when no package is booted; it performs no disk/device I/O.
 * `restoreCheckpoint(saved: EmulatorCheckpoint): void` replaces the instance with the saved heap
 * and reconstructs compiled functions, rejecting mismatched package identity, invalid bounds or
 * incompatible field types. The host MUST verify identical executable-core SHA-256 before calling.
 * These internal same-core restart methods preserve CPU/RAM/LCD/audio state and are distinct from
 * the portable flash-only snapshot/restore methods. Never accept arbitrary memory images from a
 * firmware download or treat this checkpoint as a firmware package. */
export class Fm1Emulator {
  private x!: CoreExports;
  private readonly module: WebAssembly.Module;
  private readonly bindings: Map<string, ControlBinding>;
  private readonly now: () => number;
  private jitOn: boolean;
  private jitPerRender: number;
  private aheadFrames: number;
  private readonly jitStats: JitStats & { enabled: boolean } = { enabled: false, regions: 0, failed: 0, bytes: 0, tableSlots: 0, compileMs: 0, compileMaxMs: 0, error: '' };
  private nextSlot = -1;
  private jitImages: EmulatorCheckpoint['jit'] = [];

  private pkg: Uint8Array | null = null;
  private pkgFnv = '';
  private bootOpts: BootOptions = {};
  private booted = false;
  private mhzNow = DEFAULT_MHZ;
  private playing = false;
  private shortRenders = 0;
  private framesRendered = 0;
  private potValue = 900;
  private budgetScale = 1;

  // cached views (rebuilt when the wasm memory grows)
  private memBuffer: ArrayBufferLike | null = null;
  private viewL!: Float32Array;
  private viewR!: Float32Array;
  private viewLcd: Uint16Array | null = null;
  private viewLeds!: Float32Array;
  private lcdPtr = 0;
  private readonly block: AudioBlock = { l: new Float32Array(0), r: new Float32Array(0), frames: 0, real: 0 };
  private readonly blankLcd = new Uint16Array(LCD_WIDTH * LCD_HEIGHT);

  private constructor(module: WebAssembly.Module, opts: EmulatorOptions) {
    this.module = module;
    this.bindings = indexBindings(opts.controls ?? FM1_CONTROL_BINDINGS);
    this.jitOn = opts.jit !== false;
    this.jitPerRender = opts.jitPerRender ?? 16;
    this.aheadFrames = opts.ahead ?? 0;
    this.now = opts.now ?? (() => 0);
    this.instantiate();
  }

  /** Compile the core once (async, off the hot path) and create an emulator. */
  static async create(wasm: Uint8Array | ArrayBuffer | WebAssembly.Module, opts: EmulatorOptions = {}): Promise<Fm1Emulator> {
    const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(toBytes(wasm) as unknown as BufferSource);
    return new Fm1Emulator(module, opts);
  }
  /** Synchronous variant for Workers / AudioWorklets / Node (browsers forbid large sync compiles on the main thread). */
  static createSync(wasm: Uint8Array | ArrayBuffer | WebAssembly.Module, opts: EmulatorOptions = {}): Fm1Emulator {
    const module = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(toBytes(wasm) as unknown as BufferSource);
    return new Fm1Emulator(module, opts);
  }

  /** A fresh instance of the core: every boot gets one, so stale JIT code never outlives its machine (as upstream does). */
  private instantiate(): void {
    const stats = this.jitStats;
    const env = {
      fm1_jit_compile: (ptr: number, len: number, hRead: number, hWrite: number, hOp: number): number => {
        const x = this.x;
        if (!this.jitOn || !x) return 0;
        const t0 = this.now();
        try {
          const code = new Uint8Array(x.memory.buffer, ptr, len).slice();
          const table = x.__indirect_function_table;
          // helpers as function imports taken from the table (a module importing the table itself is far slower)
          const imports = { env: { memory: x.memory, h_read: table.get(hRead), h_write: table.get(hWrite), h_op: table.get(hOp) } };
          const run = new WebAssembly.Instance(new WebAssembly.Module(code), imports).exports.run;
          if (this.nextSlot < 0 || this.nextSlot >= table.length) { this.nextSlot = table.length; table.grow(256); }
          const slot = this.nextSlot++;
          table.set(slot, run as unknown as Function);
          this.jitImages.push({ code, slot, hRead, hWrite, hOp });
          stats.regions++; stats.bytes += len; stats.tableSlots = table.length;
          return slot;
        } catch (err) {
          stats.failed++;
          stats.error = String(err);
          return 0; // the block stays interpreted
        } finally {
          const dt = this.now() - t0;
          stats.compileMs += dt;
          if (dt > stats.compileMaxMs) stats.compileMaxMs = dt;
        }
      },
    };
    this.nextSlot = -1;
    this.jitImages = [];
    this.x = new WebAssembly.Instance(this.module, { env }).exports as unknown as CoreExports;
    this.x.fm1_jit(this.jitOn ? 1 : 0, this.jitPerRender);
    this.x.fm1_ahead(this.aheadFrames);
    stats.enabled = this.jitOn; stats.regions = 0; stats.failed = 0; stats.bytes = 0; stats.tableSlots = 0; stats.compileMs = 0; stats.compileMaxMs = 0; stats.error = '';
    this.memBuffer = null;
    this.viewLcd = null;
    this.booted = false;
  }

  private copyIn(bytes: Uint8Array): number {
    const p = this.x.fm1_alloc(bytes.length);
    new Uint8Array(this.x.memory.buffer, p, bytes.length).set(bytes);
    return p;
  }

  /**
   * Boot a `.fwsc` update package. Replaces any running machine. With `flashImage`, the image's sectors that
   * differ from the package's fresh flash are restored before the first instruction runs.
   * Returns the number of restored flash sectors.
   */
  bootPackage(fwsc: Uint8Array | ArrayBuffer, opts: BootOptions = {}): { restoredSectors: number; board: number } {
    const bytes = toBytes(fwsc);
    const mhz = Math.round(opts.mhz ?? DEFAULT_MHZ);
    if (!(mhz >= 1 && mhz <= 480)) throw new EmulatorError('invalid_clock', `mhz must be 1..480 (got ${opts.mhz})`);
    if (opts.flashImage && opts.flashImage.length !== FLASH_SIZE) throw new EmulatorError('invalid_flash', `flashImage must be ${FLASH_SIZE} bytes (got ${opts.flashImage.length})`);
    this.instantiate();
    const x = this.x;
    x.fm1_flash_part(opts.flashPart === 'uc25hq80' ? 1 : 0);
    x.fm1_lcd_timed(opts.lcdTimed ? 1 : 0);
    x.fm1_cpu1_survives(opts.cpu1Survives ? 1 : 0);
    // the core consumes (frees) the allocation, so the package is copied in for every boot
    if (x.fm1_boot_fwsc(this.copyIn(bytes), bytes.length, 0, 0, mhz) !== 0) {
      throw new EmulatorError('not_a_package', 'fm1_boot_fwsc rejected the file: not an FM-1 / SMK-37 update package (.fwsc)');
    }
    let restoredSectors = 0;
    if (opts.flashImage) {
      const fresh = new Uint8Array(x.memory.buffer, x.fm1_flash(), FLASH_SIZE);
      const { records, sectors } = packChangedSectors(fresh, opts.flashImage);
      if (sectors > 0 && x.fm1_flash_restore(this.copyIn(records), records.length) !== 0) {
        throw new EmulatorError('restore_failed', 'The core refused the saved flash sectors (fm1_flash_restore)');
      }
      restoredSectors = sectors;
    }
    if (opts.syx) {
      const rc = x.fm1_load_syx(this.copyIn(opts.syx), opts.syx.length);
      if (rc === 1) throw new EmulatorError('invalid_bank', 'Not a DX7 32-voice bank (.syx)');
      if (rc === 2) throw new EmulatorError('no_patch_area', 'This firmware has no DX7 patch area to load a bank into');
    }
    if (opts.profile) x.fm1_profile(1);
    if (this.pkg !== bytes) { this.pkg = bytes.slice(); this.pkgFnv = fnv1a32(this.pkg); }
    this.bootOpts = { ...opts, flashImage: undefined };
    this.mhzNow = mhz;
    this.booted = true;
    this.playing = false;
    this.shortRenders = 0;
    this.framesRendered = 0;
    x.fm1_pot(this.potValue);
    this.refreshViews();
    return { restoredSectors, board: x.fm1_board() };
  }

  /** Power cycle: reboot the same package. The flash chip keeps its contents unless `factory` is set. */
  reset(opts: { factory?: boolean } = {}): { restoredSectors: number } {
    const pkg = this.requirePackage();
    const flashImage = opts.factory ? undefined : this.flashImage();
    return this.bootPackage(pkg, { ...this.bootOpts, mhz: this.mhzNow, flashImage });
  }

  private requirePackage(): Uint8Array {
    if (!this.pkg || !this.booted) throw new EmulatorError('not_booted', 'No firmware is booted');
    return this.pkg;
  }

  private refreshViews(): void {
    const x = this.x;
    const buffer = x.memory.buffer;
    this.memBuffer = buffer;
    this.viewL = new Float32Array(buffer, x.fm1_out_l(), MAX_RENDER_FRAMES);
    this.viewR = new Float32Array(buffer, x.fm1_out_r(), MAX_RENDER_FRAMES);
    this.block.l = this.viewL;
    this.block.r = this.viewR;
    this.lcdPtr = this.booted ? x.fm1_lcd() : 0;
    this.viewLcd = this.lcdPtr ? new Uint16Array(buffer, this.lcdPtr, LCD_WIDTH * LCD_HEIGHT) : null;
    this.viewLeds = new Float32Array(buffer, x.fm1_leds(), CORE_LED_COUNT);
  }

  /**
   * Run the machine until `frames` (<= 1024) stereo frames exist or `maxInsns` of cpu0 run budget is spent.
   * Returns the same AudioBlock object every call (no allocation).
   */
  render(frames: number, maxInsns: number = OFFLINE_BUDGET): AudioBlock {
    const n = frames > MAX_RENDER_FRAMES ? MAX_RENDER_FRAMES : frames | 0;
    const real = this.booted ? this.x.fm1_render(n, maxInsns) : 0;
    if (this.x.memory.buffer !== this.memBuffer) this.refreshViews();
    if (real > 0) this.playing = true;
    else if (!this.booted) { this.viewL.fill(0, 0, n); this.viewR.fill(0, 0, n); }
    if (this.playing && real < n) this.shortRenders++;
    this.framesRendered += n;
    this.block.frames = n;
    this.block.real = real;
    return this.block;
  }

  /** True once the firmware's I2S stream has produced audio. */
  get audioStarted(): boolean { return this.playing; }

  /** Run budget (cpu0 instructions) for one real-time quantum: generous while booting, 1.5 quanta once audio plays (upstream worklet.js). */
  realtimeBudget(frames: number): number {
    const full = this.playing && this.aheadFrames > 0 ? Math.ceil(this.mhzNow * 1e6 * 1.5 * frames / EMU_SAMPLE_RATE) : this.mhzNow * 1e6 * 0.02;
    return this.budgetScale >= 1 ? full : Math.max(20000, Math.floor(full * this.budgetScale));
  }
  /**
   * Scale the real-time run budget (0..1]. A host that cannot emulate in real time lowers it so a quantum
   * returns in time with a short render (an audible gap that is counted) instead of stalling the audio thread.
   */
  setBudgetScale(scale: number): void { this.budgetScale = scale > 1 ? 1 : scale < 0.05 ? 0.05 : scale; }
  /** Bytes of WebAssembly linear memory currently committed by the core. */
  memoryBytes(): number { return this.x.memory.buffer.byteLength; }

  /** The 240x240 RGB565 framebuffer (a live view: copy it if it must outlive the next render). */
  lcd(): Uint16Array {
    if (!this.booted) return this.blankLcd;
    if (this.x.memory.buffer !== this.memBuffer || !this.viewLcd) this.refreshViews();
    return this.viewLcd ?? this.blankLcd;
  }
  lcdRevision(): number { return this.booted ? this.x.fm1_lcd_revision() : 0; }

  /**
   * LED levels as an eye sees them: 41 fractions indexed by matrix key id (see ControlBinding.led).
   * Reading advances the core's LED averaging window (display state only — it does not affect emulation).
   */
  leds(): Float32Array {
    const p = this.x.fm1_leds();
    if (this.x.memory.buffer !== this.memBuffer || this.viewLeds.byteOffset !== p) this.refreshViews();
    return this.viewLeds;
  }

  // ---- inputs ---------------------------------------------------------------------------------

  binding(controlId: string): ControlBinding {
    const b = this.bindings.get(controlId);
    if (!b) throw new EmulatorError('unknown_control', `Unknown control "${controlId}"`);
    return b;
  }
  hasControl(controlId: string): boolean { return this.bindings.has(controlId); }

  /** Press (down) or release a button or key by hardware-profile control id. */
  setPressed(controlId: string, down: boolean): void {
    const b = this.binding(controlId);
    if (b.kind !== 'button' && b.kind !== 'key') throw new EmulatorError('wrong_control_kind', `"${controlId}" is a ${b.kind}: it cannot be pressed`);
    this.x.fm1_key(b.coreId, down ? 1 : 0);
  }
  /** Turn an encoder by detent clicks (+ = clockwise). */
  turn(controlId: string, clicks: number): void {
    const b = this.binding(controlId);
    if (b.kind !== 'encoder') throw new EmulatorError('wrong_control_kind', `"${controlId}" is a ${b.kind}: it cannot be turned by clicks`);
    this.x.fm1_enc(b.coreId, clicks | 0);
  }
  /** Set a pot position 0..1. */
  setPot(controlId: string, value01: number): void {
    const b = this.binding(controlId);
    if (b.kind !== 'pot') throw new EmulatorError('wrong_control_kind', `"${controlId}" is a ${b.kind}, not a pot`);
    const v = Math.round((value01 < 0 ? 0 : value01 > 1 ? 1 : value01) * CORE_POT_MAX);
    this.potValue = v;
    this.x.fm1_pot(v);
  }
  potPosition(): number { return this.potValue / CORE_POT_MAX; }

  /** Raw core ids (used by the allocation-free scheduler, which resolves control ids ahead of time). */
  rawKey(coreId: number, down: boolean): void { this.x.fm1_key(coreId, down ? 1 : 0); }
  rawEncoder(coreId: number, clicks: number): void { this.x.fm1_enc(coreId, clicks | 0); }
  rawPot(value1023: number): void { this.potValue = value1023 < 0 ? 0 : value1023 > CORE_POT_MAX ? CORE_POT_MAX : value1023 | 0; this.x.fm1_pot(this.potValue); }

  /** One byte into the MIDI IN jack (UART1, 31250 baud: the core spaces queued bytes a byte time apart). */
  midiByte(b: number): void { this.x.fm1_midi(b & 0xff); }
  midi(bytes: ArrayLike<number>): void {
    for (let i = 0; i < bytes.length; i++) this.x.fm1_midi(bytes[i]! & 0xff);
  }

  // ---- flash / snapshots ------------------------------------------------------------------------

  /** Capture CPU/RAM/peripherals, LCD, flash, audio queue and compiled JIT slots at an export boundary.
   * Only restore against the exact same core bytes (verified by the host), never as a portable firmware format. */
  checkpoint(): EmulatorCheckpoint {
    if (!this.booted) throw new EmulatorError('no_session', 'No firmware is running.');
    return { package: this.pkg!.slice(), bootOptions: structuredClone(this.bootOpts), memory: new Uint8Array(this.x.memory.buffer).slice(), jit: structuredClone(this.jitImages),
      fields: captureData(this, ['pkg', 'memBuffer', 'viewL', 'viewR', 'viewLcd', 'viewLeds', 'blankLcd']), stats: captureData(this.jitStats) };
  }

  /** Restore a trusted same-core image into a fresh instance; rebuild function-table slots before executing it.
   * The package must already be booted and match the checkpoint. Rejects invalid bounds or package identity. */
  restoreCheckpoint(saved: EmulatorCheckpoint): void {
    if (saved.fields.pkgFnv !== this.pkgFnv || !saved.memory.byteLength || saved.memory.byteLength % 65536 || saved.memory.byteLength > 256 * 1024 * 1024) throw Error('Incompatible emulator checkpoint.');
    this.instantiate();
    const x = this.x, pages = (saved.memory.byteLength - x.memory.buffer.byteLength) / 65536;
    if (pages < 0) throw Error('Checkpoint memory is smaller than this core.');
    if (pages) x.memory.grow(pages);
    new Uint8Array(x.memory.buffer).set(saved.memory);
    const table = x.__indirect_function_table;
    for (const entry of saved.jit) {
      if (!Number.isInteger(entry.slot) || entry.slot < 0 || entry.slot > 1_000_000) throw Error('Invalid saved JIT slot.');
      if (entry.slot >= table.length) table.grow(entry.slot + 1 - table.length);
      const imports = { env: { memory: x.memory, h_read: table.get(entry.hRead), h_write: table.get(entry.hWrite), h_op: table.get(entry.hOp) } };
      table.set(entry.slot, new WebAssembly.Instance(new WebAssembly.Module(entry.code as unknown as BufferSource), imports).exports.run as Function);
    }
    // Reserve unused slots too: nextSlot may point into the prior growth block.
    const slots = Number(saved.stats.tableSlots);
    if (slots > table.length) table.grow(slots - table.length);
    restoreData(this, saved.fields); restoreData(this.jitStats, saved.stats);
    this.jitImages = structuredClone(saved.jit);
    this.bootOpts = structuredClone(saved.bootOptions);
    this.memBuffer = null; this.viewLcd = null; this.refreshViews();
  }

  /** Copy of the full 1 MiB flash image. */
  flashImage(): Uint8Array {
    this.requirePackage();
    return new Uint8Array(this.x.memory.buffer, this.x.fm1_flash(), FLASH_SIZE).slice();
  }
  /** Copy of the flash as it was right after boot (before the firmware wrote anything). */
  flashBase(): Uint8Array {
    this.requirePackage();
    return new Uint8Array(this.x.memory.buffer, this.x.fm1_flash_base(), FLASH_SIZE).slice();
  }
  flashRevision(): number { return this.booted ? this.x.fm1_flash_revision() : 0; }
  flashBusy(): boolean { return this.booted && this.x.fm1_flash_busy() !== 0; }

  /** Capture a snapshot: the flash image only — see SNAPSHOT_LIMITS for what it does not contain. */
  snapshot(): Fm1Snapshot {
    const pkg = this.requirePackage();
    return {
      format: 'fm1box-twin-snapshot', version: 1, tier: 'binary-emu', packageFnv: this.pkgFnv, packageBytes: pkg.length, mhz: this.mhzNow,
      flashRevision: this.flashRevision(), emulatedMs: this.x.fm1_ms(), flashBusy: this.flashBusy(), flash: this.flashImage(),
    };
  }
  /** Reboot the running package with a snapshot's flash. Refuses a snapshot taken from a different package. */
  restore(snap: Fm1Snapshot, opts: { allowOtherPackage?: boolean } = {}): { restoredSectors: number } {
    const pkg = this.requirePackage();
    if (snap.format !== 'fm1box-twin-snapshot' || snap.version !== 1) throw new EmulatorError('invalid_snapshot', 'Not an fBox Twin snapshot (format/version)');
    if (!opts.allowOtherPackage && snap.packageFnv !== this.pkgFnv) {
      throw new EmulatorError('snapshot_mismatch', `Snapshot belongs to another firmware package (${snap.packageFnv}, running ${this.pkgFnv})`);
    }
    return this.bootPackage(pkg, { ...this.bootOpts, mhz: this.mhzNow, flashImage: snap.flash });
  }
  packageFingerprint(): string { return this.pkgFnv; }

  // ---- status -----------------------------------------------------------------------------------

  ms(): number { return this.booted ? this.x.fm1_ms() : 0; }
  idleMs(): number { return this.booted ? this.x.fm1_idle_ms() : 0; }
  starved(): number { return this.booted ? this.x.fm1_starved() : 0; }
  halted(): boolean { return this.booted && this.x.fm1_halted() !== 0; }
  cpu1Fault(): boolean { return this.booted && this.x.fm1_cpu1_fault() !== 0; }
  board(): number { return this.booted ? this.x.fm1_board() : 0; }
  mhz(): number { return this.mhzNow; }
  shortRenderCount(): number { return this.shortRenders; }
  isBooted(): boolean { return this.booted; }

  stats(): EmulatorStats {
    return {
      booted: this.booted, board: this.board(), mhz: this.mhzNow, ms: this.ms(), idleMs: this.idleMs(), starved: this.starved(),
      halted: this.halted(), cpu1Fault: this.cpu1Fault(), shortRenders: this.shortRenders, framesRendered: this.framesRendered,
      lcdRevision: this.lcdRevision(), flashRevision: this.flashRevision(), flashBusy: this.flashBusy(),
      budgetMinsns: this.booted ? this.x.fm1_minsns() : 0, jit: { ...this.jitStats },
    };
  }

  setJit(on: boolean, perRender: number = this.jitPerRender): void {
    this.jitOn = on;
    this.jitPerRender = perRender;
    this.jitStats.enabled = on;
    this.x.fm1_jit(on ? 1 : 0, perRender);
  }
  setAhead(frames: number): void { this.aheadFrames = frames; this.x.fm1_ahead(frames); }

  /** The interpreter-vs-JIT self test of the core's inline ops: number of mismatches (0 = agree). Exhaustive: takes about a minute. */
  jitSelfTest(): number { return this.x.fm1_jit_selftest(); }

  /** The core's block profile (boot with `profile: true`): [cpu0, cpu1|null] as reported by fm1_profile_report. */
  profileReport(): unknown {
    const p = this.x.fm1_profile_report();
    const mem = new Uint8Array(this.x.memory.buffer);
    let s = '';
    for (let i = p; i < mem.length && mem[i] !== 0; i++) s += String.fromCharCode(mem[i]!);
    try { return JSON.parse(s); } catch { return { raw: s }; }
  }
}
