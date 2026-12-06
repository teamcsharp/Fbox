/**
 * Live-value hub: the latest MIDI state (CC per channel, held notes / velocity, pitch bend, program, channel
 * aftertouch) and the exposed instrument parameter values of everything the Twin sees — routed Web MIDI
 * inputs, the virtual / computer keyboard, scripts, and the session's MIDI out (emulator device out,
 * sequencer). Other packages (the screen editor's "Live" mode) read it without polling: `subscribe()`
 * delivers batched updates at most `maxHz` (≤ 60) times per second, only when something changed.
 *
 * Pure (no DOM, no React, no Web MIDI) and dependency-free, so `@fm1box/twin/live` can be imported from any
 * renderer package without pulling in the Twin UI. Read-only for consumers: values are observations, never
 * written to the project.
 */

/** Latest state of one MIDI channel. */
export interface LiveChannelState {
  /** Latest value of each controller seen on this channel (controller number → 0..127). */
  cc: Record<number, number>;
  /** Held notes (note → note-on velocity), in the order they were pressed. */
  held: Map<number, number>;
  /** Last note-on note (kept after release), or null. */
  note: number | null;
  /** Velocity of the last note-on (kept after release), or null. */
  velocity: number | null;
  /** Signed pitch bend -8192..8191 (0 until one is received). */
  pitchbend: number;
  program: number | null;
  aftertouch: number | null;
}

/** Values in the shape a screen binding reads (`RenderEnv.values` of @fm1box/canvas, `screen.render` values). */
export interface LiveSourceValues {
  /** Omni MIDI: "cc:<n>", note, velocity, gate, pitchbend, program, aftertouch (latest from any channel). */
  midi: Record<string, number>;
  /** Instrument parameters by "<graphId>.<paramId>" as the running simulation exposes them. */
  param: Record<string, number>;
}

/** What a subscriber receives: a change counter and the binding-shaped values (a fresh object per update). */
export interface LiveUpdate { seq: number; values: LiveSourceValues }

/** Compact, JSON-friendly description of the hub (the twin.liveValues tool result). */
export interface LiveValuesSnapshot {
  /** Change counter (0 = nothing received since start / reset). */
  seq: number;
  /** Wall-clock ms of the last change, or null. */
  updatedAt: number | null;
  /** Binding-shaped values (pass as `values` to screen.render). */
  values: LiveSourceValues;
  /** Per channel ("1".."16"), only channels that received something. */
  channels: Record<string, { cc: Record<string, number>; held: number[]; note: number | null; velocity: number | null; pitchbend: number; program: number | null; aftertouch: number | null }>;
  /** Messages seen per source label (e.g. keyboard, script, a Web MIDI port name, device-out) and when last. */
  sources: Record<string, { messages: number; lastAt: number }>;
}

export interface LiveHubOptions {
  /** Clock in ms (default performance.now / Date.now). */
  now?: () => number;
  /** Timer used to batch subscriber deliveries (default setTimeout / clearTimeout). */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface Sub { fn: (u: LiveUpdate) => void; interval: number; lastAt: number; delivered: number; timer: unknown }

const MAX_HZ = 60;

const newChannel = (): LiveChannelState => ({ cc: {}, held: new Map(), note: null, velocity: null, pitchbend: 0, program: null, aftertouch: null });

/** Tracks the latest live values and notifies subscribers in batches. See the module comment. */
export class LiveValueHub {
  private channels = new Map<number, LiveChannelState>();
  /** Held notes of all channels (channel * 128 + note → velocity), in press order. */
  private heldAll = new Map<number, number>();
  private omni: Record<string, number> = {};
  private params: Record<string, number> = {};
  private sources: Record<string, { messages: number; lastAt: number }> = {};
  private seq_ = 0;
  private updatedAt: number | null = null;
  private cached: LiveUpdate | null = null;
  private subs = new Set<Sub>();
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(opts: LiveHubOptions = {}) {
    const perf = (globalThis as { performance?: { now(): number } }).performance;
    this.now = opts.now ?? (() => (perf ? perf.now() : Date.now()));
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  /** Change counter: increases with every change that reached the hub. */
  get seq(): number { return this.seq_; }

  /**
   * Feed one or more MIDI messages (running status is not used by the Twin; each status byte starts a message).
   * `source` labels where it came from (keyboard, script, a port name, device-out, sequencer).
   */
  feed(bytes: ArrayLike<number>, source = 'unknown'): void {
    let changed = false, i = 0;
    while (i < bytes.length) {
      const s = bytes[i]!;
      if (s < 0x80) { i++; continue; }
      if (s >= 0xf0) { if (s === 0xf0) { while (i < bytes.length && bytes[i] !== 0xf7) i++; } i++; continue; }
      const hi = s & 0xf0, n = hi === 0xc0 || hi === 0xd0 ? 1 : 2;
      if (i + n >= bytes.length) break; // truncated message
      changed = this.channelMessage(s, bytes[i + 1]! & 127, n === 2 ? bytes[i + 2]! & 127 : 0) || changed;
      i += 1 + n;
    }
    if (!changed) return;
    const src = this.sources[source] ??= { messages: 0, lastAt: 0 };
    src.messages++; src.lastAt = Date.now();
    this.touch();
  }

  /** Set exposed instrument parameter values ("<graphId>.<paramId>" → value). Unchanged values are ignored. */
  setParams(values: Readonly<Record<string, number>>): void {
    let changed = false;
    for (const [k, v] of Object.entries(values)) {
      if (typeof v !== 'number' || !Number.isFinite(v) || this.params[k] === v) continue;
      this.params[k] = v; changed = true;
    }
    if (changed) this.touch();
  }
  /** Forget all parameter values (the simulation that exposed them stopped). */
  clearParams(): void {
    if (Object.keys(this.params).length === 0) return;
    this.params = {};
    this.touch();
  }
  /** Forget everything (MIDI and parameters). */
  reset(): void {
    this.channels.clear(); this.heldAll.clear(); this.omni = {}; this.params = {}; this.sources = {};
    this.touch();
  }

  /** Current binding-shaped values (a cached object; replaced on every change, never mutated after). */
  current(): LiveUpdate {
    if (!this.cached) {
      const midi: Record<string, number> = { ...this.omni };
      // gate: any note held on any channel; velocity: of the most recently pressed held note, 0 once all are released
      let last: number | undefined;
      for (const v of this.heldAll.values()) last = v;
      midi.gate = last === undefined ? 0 : 1;
      if (midi.velocity !== undefined) midi.velocity = last ?? 0;
      this.cached = { seq: this.seq_, values: { midi, param: { ...this.params } } };
    }
    return this.cached;
  }

  /** Compact description for tools (optionally one channel only). */
  snapshot(channel?: number): LiveValuesSnapshot {
    const channels: LiveValuesSnapshot['channels'] = {};
    for (const [n, c] of [...this.channels.entries()].sort((a, b) => a[0] - b[0])) {
      if (channel !== undefined && n !== channel) continue;
      const cc: Record<string, number> = {};
      for (const [k, v] of Object.entries(c.cc)) cc[k] = v;
      channels[String(n)] = { cc, held: [...c.held.keys()], note: c.note, velocity: c.velocity, pitchbend: c.pitchbend, program: c.program, aftertouch: c.aftertouch };
    }
    const sources: LiveValuesSnapshot['sources'] = {};
    for (const [k, v] of Object.entries(this.sources)) sources[k] = { ...v };
    return { seq: this.seq_, updatedAt: this.updatedAt, values: structuredValues(this.current().values), channels, sources };
  }

  /**
   * Subscribe to changes. The listener gets the current values once soon after subscribing, then at most
   * `maxHz` (1..60, default 60) times per second while values change — never per message, never when idle.
   * Returns the unsubscribe function.
   */
  subscribe(listener: (u: LiveUpdate) => void, opts: { maxHz?: number } = {}): () => void {
    const hz = Math.max(1, Math.min(MAX_HZ, opts.maxHz ?? MAX_HZ));
    const sub: Sub = { fn: listener, interval: 1000 / hz, lastAt: -Infinity, delivered: -1, timer: null };
    this.subs.add(sub);
    this.schedule(sub);
    return () => {
      if (sub.timer !== null) this.clearTimer(sub.timer);
      sub.timer = null;
      this.subs.delete(sub);
    };
  }
  /** Number of active subscribers. */
  get subscribers(): number { return this.subs.size; }

  // ---- internals --------------------------------------------------------------------------------------

  private channelMessage(status: number, d1: number, d2: number): boolean {
    const hi = status & 0xf0, n = (status & 15) + 1;
    let ch = this.channels.get(n);
    if (!ch) { ch = newChannel(); this.channels.set(n, ch); }
    switch (hi) {
      case 0x90:
        if (d2 > 0) {
          ch.held.delete(d1); ch.held.set(d1, d2); ch.note = d1; ch.velocity = d2;
          this.heldAll.delete(n * 128 + d1); this.heldAll.set(n * 128 + d1, d2);
          this.omni.note = d1; this.omni.velocity = d2;
          return true;
        }
      // falls through: note-on with velocity 0 is a note-off
      case 0x80: ch.held.delete(d1); this.heldAll.delete(n * 128 + d1); return true;
      case 0xb0:
        ch.cc[d1] = d2; this.omni[`cc:${d1}`] = d2;
        if (d1 === 123 || d1 === 120) { for (const k of ch.held.keys()) this.heldAll.delete(n * 128 + k); ch.held.clear(); }
        return true;
      case 0xc0: ch.program = d1; this.omni.program = d1; return true;
      case 0xd0: ch.aftertouch = d1; this.omni.aftertouch = d1; return true;
      case 0xe0: { const b = ((d2 << 7) | d1) - 8192; ch.pitchbend = b; this.omni.pitchbend = b; return true; }
      default: return false; // polyphonic aftertouch: not a binding source
    }
  }

  private touch(): void {
    this.seq_++;
    this.updatedAt = Date.now();
    this.cached = null;
    for (const s of this.subs) this.schedule(s);
  }

  private schedule(sub: Sub): void {
    if (sub.timer !== null) return;
    const wait = Math.max(0, sub.lastAt + sub.interval - this.now());
    sub.timer = this.setTimer(() => this.deliver(sub), wait);
  }

  private deliver(sub: Sub): void {
    sub.timer = null;
    if (!this.subs.has(sub) || sub.delivered === this.seq_) return;
    sub.lastAt = this.now();
    sub.delivered = this.seq_;
    try { sub.fn(this.current()); } catch (err) { console.error('twin live values: a subscriber failed', err); }
  }
}

function structuredValues(v: LiveSourceValues): LiveSourceValues { return { midi: { ...v.midi }, param: { ...v.param } }; }

let hub: LiveValueHub | null = null;
/** The live-value hub of this window (one per renderer; the Twin engine feeds it). */
export function liveValues(): LiveValueHub {
  hub ??= new LiveValueHub();
  return hub;
}
/** Shorthand for `liveValues().subscribe(listener, opts)`. */
export function subscribeLiveValues(listener: (u: LiveUpdate) => void, opts?: { maxHz?: number }): () => void {
  return liveValues().subscribe(listener, opts);
}

/** Observed input submitted to the running Twin; this is not proof of which firmware function executed. */
export interface TwinControlObservation {sequence:number;controlId:string;label:string;action:string;value?:number;at:number}
let controlObservation:TwinControlObservation|null=null;
let controlSequence=0;
const controlListeners=new Set<()=>void>();
/** Publish accepted Twin input for reactive inspection; listeners cannot interrupt device execution. Null resets on power/source changes. */
export function observeTwinControl(input:Omit<TwinControlObservation,'sequence'|'at'>|null):void {
  controlObservation=input?{...input,sequence:++controlSequence,at:Date.now()}:null;
  for(const listener of controlListeners)try{listener();}catch{/* observer errors must not interrupt playback */}
}
/** Return the stable latest input snapshot for useSyncExternalStore without polling. */
export function getTwinControlObservation():TwinControlObservation|null{return controlObservation;}
/** Subscribe to accepted control input; returned cleanup removes this listener. */
export function subscribeTwinControls(listener:()=>void):()=>void{controlListeners.add(listener);return()=>{controlListeners.delete(listener);};}
