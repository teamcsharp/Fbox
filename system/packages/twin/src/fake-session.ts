/**
 * A deterministic stand-in TwinSession for tests of the scheduler and the worklet processor: it records
 * every event with the exact frame at which it was applied and renders a recognisable signal
 * (a ramp of the frame index, plus 0.5 while a note is held). Allocation-free after construction.
 */
import { FM1_CONTROL_BINDINGS, CORE_LED_COUNT } from './controls.ts';
import { LCD_HEIGHT, LCD_WIDTH, MAX_RENDER_FRAMES, type AudioBlock, type Fm1Snapshot } from './emulator.ts';
import { EV_MIDI, controlEvent, type ControlAction, type SessionCapabilities, type SessionStatus, type TwinSession } from './session.ts';
import { TIER_INFO } from './tiers.ts';

export class FakeSession implements TwinSession {
  readonly tier = 'project-sim' as const;
  readonly info = TIER_INFO['project-sim'];
  readonly sampleRate: number;
  readonly controls = FM1_CONTROL_BINDINGS;
  readonly capabilities: SessionCapabilities = { midiOut: false, snapshots: false, leds: false, lcd: true, panelControls: true };
  onMidiOut: ((status: number, d1: number, d2: number, length: number) => void) | null = null;
  /** Applied events: frame, kind, a, b (4 numbers each), in a fixed buffer. */
  readonly log = new Float64Array(4 * 65536);
  logCount = 0;
  frames = 0;
  held = 0;
  renders = 0;
  lcdRev = 1;
  private readonly l = new Float32Array(MAX_RENDER_FRAMES);
  private readonly r = new Float32Array(MAX_RENDER_FRAMES);
  private readonly block: AudioBlock;
  private readonly frame = new Uint16Array(LCD_WIDTH * LCD_HEIGHT);
  private readonly ledLevels = new Float32Array(CORE_LED_COUNT);

  constructor(sampleRate = 44100) {
    this.sampleRate = sampleRate;
    this.block = { l: this.l, r: this.r, frames: 0, real: 0 };
  }
  render(frames: number): AudioBlock {
    const n = frames > MAX_RENDER_FRAMES ? MAX_RENDER_FRAMES : frames;
    for (let i = 0; i < n; i++) {
      const v = ((this.frames + i) % 1000) / 4000 + (this.held > 0 ? 0.5 : 0);
      this.l[i] = v; this.r[i] = -v;
    }
    this.frames += n;
    this.renders++;
    this.block.frames = n; this.block.real = n;
    return this.block;
  }
  lcd(): Uint16Array { return this.frame; }
  lcdRevision(): number { return this.lcdRev; }
  leds(): Float32Array { return this.ledLevels; }
  event(kind: number, a: number, b: number): void {
    const o = (this.logCount % 65536) * 4;
    this.log[o] = this.frames; this.log[o + 1] = kind; this.log[o + 2] = a; this.log[o + 3] = b;
    this.logCount++;
    if (kind === EV_MIDI) {
      const status = a & 0xf0, vel = (a >> 16) & 0x7f;
      if (status === 0x90 && vel > 0) this.held++;
      else if (status === 0x80 || status === 0x90) this.held = Math.max(0, this.held - 1);
      else if (status === 0xb0 && ((a >> 8) & 0x7f) === 123) this.held = 0;
    } else { this.frame[a] = b & 0xffff; this.lcdRev++; }
  }
  input(controlId: string, action: ControlAction, value?: number): void {
    const e = controlEvent(this, controlId, action, value);
    this.event(e.kind, e.a, e.b);
  }
  midi(bytes: ArrayLike<number>): void {
    for (let i = 0; i < bytes.length; i += 3) this.event(EV_MIDI, (bytes[i]! & 255) | ((bytes[i + 1] ?? 0) << 8) | ((bytes[i + 2] ?? 0) << 16), Math.min(3, bytes.length - i));
  }
  /** The recorded events as objects (test assertions only). */
  events(): { frame: number; kind: number; a: number; b: number }[] {
    const out = [];
    for (let i = 0; i < Math.min(this.logCount, 65536); i++) out.push({ frame: this.log[4 * i]!, kind: this.log[4 * i + 1]!, a: this.log[4 * i + 2]!, b: this.log[4 * i + 3]! });
    return out;
  }
  reset(): void { this.frames = 0; this.held = 0; this.logCount = 0; }
  snapshot(): Fm1Snapshot { throw new Error('no snapshots'); }
  restore(): void { throw new Error('no snapshots'); }
  status(): SessionStatus {
    return { tier: this.tier, booted: true, halted: false, cpu1Fault: false, timeMs: (this.frames * 1000) / this.sampleRate, framesRendered: this.frames, emulatedMs: null, idleMs: null, starved: 0, underruns: 0, audioStarted: true, lcdRevision: this.lcdRev, flashRevision: null, board: 0, mhz: null, jit: null, notes: [] };
  }
  isHalted(): boolean { return false; }
  underruns(): number { return 0; }
  starved(): number { return 0; }
  timeFrames(): number { return this.frames; }
  dispose(): void { /* nothing to release */ }
}
