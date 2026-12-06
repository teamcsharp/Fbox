/** Optional VIBE-compatible FM-1 source-conversion host. Never treats converted code as a device binary.
 * ABI references: Vibe-FM-SDK/vibe-fm-sdk sdk/include/vibe.h and the Hub's tools/fm1 converter.
 * This is an independent host implementation; it does not embed the websites' application code. */
import { FM1_CONTROL_BINDINGS } from './controls';
import { type AudioBlock, type Fm1Snapshot } from './emulator';
import { controlEvent, EV_MIDI, EV_POT, EV_PRESS, EV_TURN, type ControlAction, type SessionStatus, type TwinSession } from './session';
import { TIER_INFO, TwinUnavailableError } from './tiers';

interface ConvertedExports {
  memory: WebAssembly.Memory;
  vibe_sdk_version(): number;
  vibe_wasm_init(rate: number): void;
  vibe_wasm_io(): number;
  vibe_wasm_audio(frames: number, inputs: number): void;
  vibe_wasm_draw(): number;
  vibe_wasm_event(type: number, id: number, down: number, value: number, midi: number): void;
  vibe_wasm_link_screen(): number;
  vibe_wasm_labels(): number;
}

const WHITES = [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 18, 19, 21, 23, 24, 26];
const BLACKS = [1, 3, 5, 8, 10, 13, 15, 17, 20, 22, 25];
const VIBE_BLACKS = [1, 3, 6, 8, 10, 13, 15, 18, 20, 22];
const REQUIRED = ['vibe_sdk_version', 'vibe_wasm_init', 'vibe_wasm_io', 'vibe_wasm_audio', 'vibe_wasm_draw', 'vibe_wasm_event', 'vibe_wasm_link_screen', 'vibe_wasm_labels'];
const NOTES = [
  'Source-converted WebAssembly, not the original FM-1 binary. Conversion fidelity depends on its maker.',
  'Session-only storage; no flash snapshots, hardware peripherals, external sample/media folders, audio input, MIDI output or native VIBE stage/editor.',
  'MASTER adjusts host output. Highest black panel key uses MIDI because the converted panel has only ten black keys.',
];

/** Identify an explicitly selected Wasm file by its versioned magic; this never auto-converts FWSC. */
export function isConvertedWasm(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && [0, 97, 115, 109, 1, 0, 0, 0].every((n, i) => bytes[i] === n);
}

/** Runs compatible converted FM-1 modules in the existing buffered worker and 240x240 PiP.
 * Only the documented logging/storage imports are exposed. Files stay in bounded session memory.
 * Native VIBE instruments without an FM-1 screen are rejected rather than cropped or mislabelled. */
export class ConvertedSession implements TwinSession {
  readonly tier = 'source-wasm' as const;
  readonly info = TIER_INFO['source-wasm'];
  readonly sampleRate = 44100;
  readonly controls = FM1_CONTROL_BINDINGS;
  readonly capabilities = { midiOut: false, snapshots: false, leds: false, lcd: true, panelControls: true };
  onMidiOut: TwinSession['onMidiOut'] = null;
  private x!: ConvertedExports;
  private readonly files = new Map<string, Uint8Array>();
  private readonly pixels = new Uint16Array(240 * 240);
  private readonly lights = new Float32Array(41);
  private readonly output: AudioBlock = { l: new Float32Array(1024), r: new Float32Array(1024), frames: 0, real: 0 };
  private readonly buttons = new Int16Array(14).fill(-1);
  private frames = 0;
  private revision = 0;
  private drawAt = 0;
  private master = 1;
  private disposed = false;
  private memoryBuffer: ArrayBufferLike | null = null;
  private io = new Float32Array(0);
  private memoryView!: DataView;
  private screenView = new Uint16Array(0);
  private screenPointer = 0;

  /** Compile and validate a user-selected module (maximum 32 MiB); reject unsupported imports/ABI.
   * Compilation/boot occurs once in the worker, before replacing the active session. */
  constructor(bytes: Uint8Array) {
    if (bytes.length > 32 * 1024 * 1024 || !isConvertedWasm(bytes)) throw new Error('Choose a compatible converted FM-1 .wasm file (maximum 32 MiB).');
    const module = new WebAssembly.Module(bytes as Uint8Array<ArrayBuffer>);
    for (const item of WebAssembly.Module.imports(module)) {
      if (item.module !== 'env' || item.kind !== 'function' || !['vibe_host_log', 'vibe_host_store', 'vibe_host_request'].includes(item.name)) throw new Error(`Unsupported converted firmware import: ${item.module}.${item.name}`);
    }
    const instance = new WebAssembly.Instance(module, { env: {
      vibe_host_log: () => undefined,
      vibe_host_request: () => -1,
      vibe_host_store: (op: number, np: number, nl: number, dp: number, len: number) => this.store(op, np, nl, dp, len),
    } });
    const exports = instance.exports;
    if (!(exports.memory instanceof WebAssembly.Memory) || REQUIRED.some(name => typeof exports[name] !== 'function')) throw new Error('Unsupported WebAssembly ABI: an FM-1 conversion with original-screen export is required.');
    this.x = exports as unknown as ConvertedExports;
    const version = this.x.vibe_sdk_version();
    if (version < 1 || version > 8) throw new Error(`Unsupported VIBE ABI version ${version}.`);
    this.x.vibe_wasm_init(this.sampleRate);
    this.refreshViews();
    this.draw();
    this.mapButtons();
  }

  /** Recreate typed views only when the module grows memory, never for every audio quantum. */
  private refreshViews(): void {
    if (this.memoryBuffer === this.x.memory.buffer) return;
    this.memoryBuffer = this.x.memory.buffer;
    this.io = new Float32Array(this.memoryBuffer, this.x.vibe_wasm_io(), 1024);
    this.memoryView = new DataView(this.memoryBuffer);
    this.screenPointer = 0;
  }

  /** Provide bounded in-memory storage (4 MiB total, 256 files). Unsupported media operations return -1.
   * Invalid pointer ranges trap inside the isolated worker; no paths reach the host filesystem. */
  private store(op: number, np: number, nl: number, dp: number, len: number): number {
    if (!this.x || nl < 0 || nl > 1024 || len < 0 || len > 4 * 1024 * 1024) return -1;
    // Browser TextDecoder rejects shared-memory views, even though Node accepts them.
    const name = new TextDecoder().decode(new Uint8Array(this.x.memory.buffer, np, nl).slice());
    const file = this.files.get(name);
    if (op === 2) return file?.length ?? -1;
    if (op === 3) return this.files.delete(name) ? 0 : -1;
    if (op === 1) {
      let total = len; for (const [key, value] of this.files) if (key !== name) total += value.length;
      if (total > 4 * 1024 * 1024 || (!file && this.files.size >= 256)) return -1;
      this.files.set(name, new Uint8Array(this.x.memory.buffer, dp, len).slice()); return 0;
    }
    if (op === 0 || op === 5) {
      if (!file) return -1;
      const offset = op === 5 ? new DataView(this.x.memory.buffer).getUint32(dp, true) : 0;
      const n = Math.max(0, Math.min(len, file.length - offset));
      new Uint8Array(this.x.memory.buffer, dp, n).set(file.subarray(offset, offset + n)); return n;
    }
    if (op === 4) {
      const out = new Uint8Array(this.x.memory.buffer, dp, len); let n = 0;
      for (const key of [...this.files.keys()].sort()) { const b = new TextEncoder().encode(key + '\n'); if (n + b.length > len) break; out.set(b, n); n += b.length; }
      return n;
    }
    return -1;
  }

  /** Recover button routing from the converter's captions, preserving firmware-specific mappings. */
  private mapButtons(): void {
    const labels = new Uint8Array(this.x.memory.buffer, this.x.vibe_wasm_labels(), 25 * 8);
    for (let id = 0; id < 16; id++) {
      if (id > 5 && id < 10) continue;
      let text = ''; for (let i = 0; i < 8 && labels[id * 8 + i]; i++) text += String.fromCharCode(labels[id * 8 + i]!);
      for (const c of this.controls) if (c.kind === 'button' && (c.label === text || c.label === 'SCL' && text === 'SEL')) this.buttons[c.coreId] = id;
    }
    for (const [matrix, vibe] of [[0, 7], [1, 8], [3, 9], [8, 16], [12, 23], [13, 21]]) this.buttons[matrix!] = vibe!;
  }

  /** Draw at 60 Hz of audio time and copy only the converter's explicit 240x240 original screen. */
  private draw(): void {
    this.x.vibe_wasm_draw();
    this.refreshViews();
    const q = this.x.vibe_wasm_link_screen(), view = this.memoryView;
    const revision = view.getUint32(q, true), pointer = view.getUint32(q + 4, true);
    if (!pointer) throw new Error('This module does not expose a converted FM-1 screen. Use its native VIBE player.');
    if (pointer !== this.screenPointer) { this.screenView = new Uint16Array(this.x.memory.buffer, pointer, 240 * 240); this.screenPointer = pointer; }
    if (revision !== this.revision) { this.pixels.set(this.screenView); this.revision = revision; }
  }

  /** Render stereo in ABI-sized blocks; cadence advances by samples, independent of renderer focus. */
  render(frames: number): AudioBlock {
    if (this.disposed || !Number.isInteger(frames) || frames < 0 || frames > 1024) throw new Error('Invalid converted render request.');
    for (let at = 0; at < frames; at += 128) {
      const n = Math.min(128, frames - at); this.x.vibe_wasm_audio(n, 0);
      this.refreshViews(); const io = this.io;
      for (let i = 0; i < n; i++) { this.output.l[at + i] = io[256 + i]! * this.master; this.output.r[at + i] = io[512 + i]! * this.master; }
      this.frames += n;
      if (this.frames >= this.drawAt) { this.draw(); this.drawAt += 735; }
    }
    this.output.frames = frames; this.output.real = frames; return this.output;
  }
  /** Deliver scheduled panel/MIDI events through the converter ABI; keys retain colour-order mapping. */
  event(kind: number, a: number, b: number): void {
    if (kind === EV_MIDI) { this.x.vibe_wasm_event(5, 0, 0, 0, a); return; }
    const c = this.controls[a]; if (!c) return;
    if (kind === EV_TURN) this.x.vibe_wasm_event(4, [4, 5, 0, 1, 2, 3, 6][c.coreId]!, 0, b, 0);
    else if (kind === EV_POT) this.master = Math.max(0, Math.min(1, b / 1023));
    else if (kind === EV_PRESS && c.kind === 'key') {
      const key = c.coreId - 14, white = WHITES.indexOf(key), black = BLACKS.indexOf(key);
      if (white >= 0) this.x.vibe_wasm_event(1, white, b, b ? 1 : 0, 0);
      else if (black < VIBE_BLACKS.length) this.x.vibe_wasm_event(2, VIBE_BLACKS[black]!, b, b ? 1 : 0, 0);
      else this.x.vibe_wasm_event(5, 0, 0, 0, (b ? 0x90 : 0x80) | (53 + key) << 8 | (b ? 100 : 0) << 16);
    } else if (kind === EV_PRESS) {
      const id = this.buttons[c.coreId];
      if (id === undefined || id < 0) throw new Error(`Converted firmware has no mapped button: ${c.label}`);
      this.x.vibe_wasm_event(3, id, b, 0, 0);
    }
  }
  /** Translate named Twin controls into the same scheduled ABI event path. */
  input(id: string, action: ControlAction, value?: number): void { const e = controlEvent(this, id, action, value); this.event(e.kind, e.a, e.b); }
  /** Deliver one complete short MIDI message; SysEx is explicitly unsupported in this first host. */
  midi(bytes: ArrayLike<number>): void { if (bytes.length > 3 || bytes[0] === 0xf0) throw new Error('Converted playback currently accepts short MIDI messages only.'); this.event(EV_MIDI, (bytes[0] ?? 0) | (bytes[1] ?? 0) << 8 | (bytes[2] ?? 0) << 16, bytes.length); }
  /** Return the most recently copied original screen. */
  lcd(): Uint16Array { return this.pixels; }
  /** Revision is the converter's original-screen serial, not an invented frame count. */
  lcdRevision(): number { return this.revision; }
  /** LED remapping is not implemented; capability and notes explicitly report that limitation. */
  leds(): Float32Array { return this.lights; }
  /** Reset through a fresh instance in TwinEngine, avoiding assumptions about converter reinitialization. */
  reset(): void { throw new Error('Restart converted firmware through the source picker.'); }
  /** Converted storage is not device flash; never manufacture a binary snapshot. */
  snapshot(): Fm1Snapshot { throw new TwinUnavailableError(this.tier, 'Converted session storage is temporary; flash snapshots are unavailable.', 'snapshots_unavailable'); }
  /** Reject binary snapshots for converted code. */
  restore(): void { this.snapshot(); }
  /** Publish explicit conversion provenance and missing host features. */
  status(): SessionStatus { return { tier: this.tier, booted: !this.disposed, halted: this.disposed, cpu1Fault: false, timeMs: this.frames * 1000 / this.sampleRate, framesRendered: this.frames, emulatedMs: null, idleMs: null, starved: 0, underruns: 0, audioStarted: this.frames > 0, lcdRevision: this.revision, flashRevision: null, board: 0, mhz: null, jit: null, notes: [...NOTES, 'LED feedback is unavailable in converted playback.'] }; }
  /** Whether this host session has been disposed, independent of FM-1 CPU state. */
  isHalted(): boolean { return this.disposed; }
  /** No core short-render counter exists; actual host gaps are measured by the playback ring. */
  underruns(): number { return 0; }
  /** No physical I2S starvation counter exists for source-native code. */
  starved(): number { return 0; }
  /** Audio timeline in frames, used by the shared scheduler. */
  timeFrames(): number { return this.frames; }
  /** Release temporary storage and mark the instance unusable. */
  dispose(): void { this.files.clear(); this.disposed = true; }
}
