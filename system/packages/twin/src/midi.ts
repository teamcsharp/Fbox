/**
 * MIDI helpers: message description (monitor), routing filters, Standard MIDI File read/write, a
 * recorder, and a MIDI-clock follower. Pure: no Web MIDI, no DOM (the Web MIDI glue lives in engine.ts).
 */

export const MIDI = {
  NOTE_OFF: 0x80, NOTE_ON: 0x90, POLY_AT: 0xa0, CC: 0xb0, PROGRAM: 0xc0, CHANNEL_AT: 0xd0, PITCH_BEND: 0xe0,
  SYSEX: 0xf0, MTC: 0xf1, SONG_POS: 0xf2, SONG_SEL: 0xf3, TUNE: 0xf6, SYSEX_END: 0xf7,
  CLOCK: 0xf8, START: 0xfa, CONTINUE: 0xfb, STOP: 0xfc, ACTIVE_SENSE: 0xfe, RESET: 0xff,
} as const;

export const CLOCK_PPQN = 24;

export type MidiKind = 'noteOff' | 'noteOn' | 'polyAftertouch' | 'cc' | 'program' | 'channelAftertouch' | 'pitchBend' | 'sysex'
  | 'clock' | 'start' | 'continue' | 'stop' | 'songPosition' | 'songSelect' | 'activeSense' | 'reset' | 'other';

export interface MidiDescription {
  kind: MidiKind;
  /** 1..16 for channel messages, null for system messages. */
  channel: number | null;
  data1: number | null;
  data2: number | null;
  /** Signed bend (-8192..8191) for pitch bend. */
  bend?: number;
  text: string;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function midiNoteName(note: number): string {
  return `${NOTE_NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
}

/** Number of data bytes that follow a status byte (-1 = variable / sysex). */
export function midiDataLength(status: number): number {
  if (status < 0x80) return 0;
  if (status < 0xf0) { const hi = status & 0xf0; return hi === 0xc0 || hi === 0xd0 ? 1 : 2; }
  switch (status) {
    case 0xf0: return -1;
    case 0xf1: case 0xf3: return 1;
    case 0xf2: return 2;
    default: return 0;
  }
}

export function describeMidi(bytes: ArrayLike<number>): MidiDescription {
  const s = bytes[0] ?? 0, d1 = bytes[1] ?? 0, d2 = bytes[2] ?? 0;
  const hex = Array.from(bytes as ArrayLike<number>, (b) => b.toString(16).padStart(2, '0')).slice(0, 12).join(' ');
  if (s >= 0x80 && s < 0xf0) {
    const ch = (s & 0x0f) + 1;
    switch (s & 0xf0) {
      case 0x80: return { kind: 'noteOff', channel: ch, data1: d1, data2: d2, text: `Note Off ${midiNoteName(d1)} vel ${d2}` };
      case 0x90: return d2 === 0
        ? { kind: 'noteOff', channel: ch, data1: d1, data2: 0, text: `Note Off ${midiNoteName(d1)} (on, vel 0)` }
        : { kind: 'noteOn', channel: ch, data1: d1, data2: d2, text: `Note On ${midiNoteName(d1)} vel ${d2}` };
      case 0xa0: return { kind: 'polyAftertouch', channel: ch, data1: d1, data2: d2, text: `Poly AT ${midiNoteName(d1)} ${d2}` };
      case 0xb0: return { kind: 'cc', channel: ch, data1: d1, data2: d2, text: `CC ${d1} = ${d2}` };
      case 0xc0: return { kind: 'program', channel: ch, data1: d1, data2: null, text: `Program ${d1}` };
      case 0xd0: return { kind: 'channelAftertouch', channel: ch, data1: d1, data2: null, text: `Channel AT ${d1}` };
      default: {
        const bend = ((d2 << 7) | d1) - 8192;
        return { kind: 'pitchBend', channel: ch, data1: d1, data2: d2, bend, text: `Pitch Bend ${bend}` };
      }
    }
  }
  const sys = (kind: MidiKind, text: string): MidiDescription => ({ kind, channel: null, data1: null, data2: null, text });
  switch (s) {
    case 0xf0: return sys('sysex', `SysEx ${bytes.length} bytes: ${hex}${bytes.length > 12 ? ' …' : ''}`);
    case 0xf2: return { kind: 'songPosition', channel: null, data1: d1, data2: d2, text: `Song Position ${(d2 << 7) | d1}` };
    case 0xf3: return { kind: 'songSelect', channel: null, data1: d1, data2: null, text: `Song Select ${d1}` };
    case 0xf8: return sys('clock', 'Clock');
    case 0xfa: return sys('start', 'Start');
    case 0xfb: return sys('continue', 'Continue');
    case 0xfc: return sys('stop', 'Stop');
    case 0xfe: return sys('activeSense', 'Active Sensing');
    case 0xff: return sys('reset', 'System Reset');
    default: return sys('other', hex);
  }
}

export const midiMsg = {
  noteOn: (note: number, velocity = 100, channel = 1): number[] => [0x90 | ((channel - 1) & 15), note & 127, velocity & 127],
  noteOff: (note: number, velocity = 0, channel = 1): number[] => [0x80 | ((channel - 1) & 15), note & 127, velocity & 127],
  cc: (controller: number, value: number, channel = 1): number[] => [0xb0 | ((channel - 1) & 15), controller & 127, value & 127],
  program: (program: number, channel = 1): number[] => [0xc0 | ((channel - 1) & 15), program & 127],
  /** bend: -8192..8191 */
  pitchBend: (bend: number, channel = 1): number[] => { const v = Math.max(0, Math.min(16383, Math.round(bend) + 8192)); return [0xe0 | ((channel - 1) & 15), v & 127, v >> 7]; },
  channelPressure: (value: number, channel = 1): number[] => [0xd0 | ((channel - 1) & 15), value & 127],
  allNotesOff: (channel = 1): number[] => [0xb0 | ((channel - 1) & 15), 123, 0],
};

// ---------------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------------

export interface MidiRoute {
  enabled: boolean;
  /** 0 = omni, 1..16 = only this channel. */
  channel: number;
  /** Rewrite channel messages to this channel (1..16); 0 = keep. */
  remapTo: number;
  /** Forward clock / start / stop / continue. */
  realtime: boolean;
  sysex: boolean;
}
export const DEFAULT_ROUTE: MidiRoute = { enabled: true, channel: 0, remapTo: 0, realtime: true, sysex: false };

/**
 * Apply a route to one message. Returns null when filtered, otherwise the (possibly channel-rewritten)
 * bytes — the same array when nothing changed.
 */
export function applyRoute(bytes: ArrayLike<number>, route: MidiRoute): ArrayLike<number> | null {
  if (!route.enabled || bytes.length === 0) return null;
  const s = bytes[0]!;
  if (s >= 0xf8) return route.realtime ? bytes : null;
  if (s >= 0xf0) return s === 0xf0 ? (route.sysex ? bytes : null) : bytes;
  if (s < 0x80) return null;
  const ch = (s & 15) + 1;
  if (route.channel !== 0 && ch !== route.channel) return null;
  if (route.remapTo >= 1 && route.remapTo <= 16 && route.remapTo !== ch) {
    const out = Array.from(bytes as ArrayLike<number>);
    out[0] = (s & 0xf0) | (route.remapTo - 1);
    return out;
  }
  return bytes;
}

// ---------------------------------------------------------------------------------------------
// MIDI learn
// ---------------------------------------------------------------------------------------------

export interface LearnedSource { kind: 'cc' | 'note' | 'program' | 'pitchBend'; channel: number; number: number }

/** What an incoming message would be learned as (null for messages that cannot be a mapping source). */
export function learnFromMessage(bytes: ArrayLike<number>): LearnedSource | null {
  const d = describeMidi(bytes);
  if (d.channel == null) return null;
  if (d.kind === 'cc') return { kind: 'cc', channel: d.channel, number: d.data1! };
  if (d.kind === 'noteOn') return { kind: 'note', channel: d.channel, number: d.data1! };
  if (d.kind === 'program') return { kind: 'program', channel: d.channel, number: d.data1! };
  if (d.kind === 'pitchBend') return { kind: 'pitchBend', channel: d.channel, number: 0 };
  return null;
}

// ---------------------------------------------------------------------------------------------
// Standard MIDI File
// ---------------------------------------------------------------------------------------------

export interface SmfEvent {
  /** Absolute tick within the track. */
  tick: number;
  /** Channel / system message bytes (status first), or for meta events the payload. */
  bytes: Uint8Array;
  /** Meta event type (0x51 tempo, 0x2f end of track, 0x58 time signature, 0x03 name …) when this is a meta event. */
  meta?: number;
}
export interface SmfFile {
  format: 0 | 1 | 2;
  /** Ticks per quarter note. */
  ppq: number;
  tracks: SmfEvent[][];
}

function writeVarLen(out: number[], value: number): void {
  let v = Math.max(0, Math.floor(value));
  const stack = [v & 0x7f];
  while ((v >>= 7) > 0) stack.push((v & 0x7f) | 0x80);
  for (let i = stack.length - 1; i >= 0; i--) out.push(stack[i]!);
}

/** Serialize a Standard MIDI File. Events are stably sorted by tick; an End-of-Track meta is added when missing. */
export function writeSmf(file: SmfFile): Uint8Array {
  if (!(file.ppq >= 1 && file.ppq <= 0x7fff)) throw new Error(`writeSmf: ppq ${file.ppq} out of range`);
  const chunks: number[][] = [];
  for (const track of file.tracks) {
    const events = track.map((e, i) => ({ e, i })).sort((a, b) => a.e.tick - b.e.tick || a.i - b.i).map((x) => x.e);
    const body: number[] = [];
    let last = 0;
    let ended = false;
    for (const ev of events) {
      if (ended) break;
      writeVarLen(body, ev.tick - last);
      last = ev.tick;
      if (ev.meta !== undefined) {
        body.push(0xff, ev.meta & 0x7f);
        writeVarLen(body, ev.bytes.length);
        for (const b of ev.bytes) body.push(b);
        if (ev.meta === 0x2f) ended = true;
      } else if (ev.bytes[0] === 0xf0) {
        body.push(0xf0);
        writeVarLen(body, ev.bytes.length - 1);
        for (let i = 1; i < ev.bytes.length; i++) body.push(ev.bytes[i]!);
      } else {
        if (!(ev.bytes[0]! >= 0x80)) throw new Error('writeSmf: event without a status byte');
        for (const b of ev.bytes) body.push(b); // no running status: simplest, universally readable
      }
    }
    if (!ended) body.push(0x00, 0xff, 0x2f, 0x00);
    chunks.push(body);
  }
  const total = 14 + chunks.reduce((s, c) => s + 8 + c.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set([0x4d, 0x54, 0x68, 0x64], 0); // MThd
  dv.setUint32(4, 6); dv.setUint16(8, file.format); dv.setUint16(10, file.tracks.length); dv.setUint16(12, file.ppq);
  let o = 14;
  for (const c of chunks) {
    out.set([0x4d, 0x54, 0x72, 0x6b], o); // MTrk
    dv.setUint32(o + 4, c.length);
    out.set(c, o + 8);
    o += 8 + c.length;
  }
  return out;
}

/** Parse a Standard MIDI File (formats 0/1/2, running status, sysex, meta events). SMPTE time division is rejected. */
export function readSmf(bytes: Uint8Array): SmfFile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!);
  if (bytes.length < 14 || tag(0) !== 'MThd') throw new Error('readSmf: not a Standard MIDI File (no MThd)');
  const headerLen = dv.getUint32(4);
  const format = dv.getUint16(8), ntracks = dv.getUint16(10), division = dv.getUint16(12);
  if (format > 2) throw new Error(`readSmf: unsupported format ${format}`);
  if (division & 0x8000) throw new Error('readSmf: SMPTE time division is not supported');
  const tracks: SmfEvent[][] = [];
  let o = 8 + headerLen;
  while (o + 8 <= bytes.length && tracks.length < ntracks) {
    const id = tag(o), len = dv.getUint32(o + 4);
    const end = Math.min(bytes.length, o + 8 + len);
    if (id === 'MTrk') {
      const events: SmfEvent[] = [];
      let p = o + 8, tick = 0, running = 0;
      const varLen = (): number => {
        let v = 0;
        for (let i = 0; i < 4 && p < end; i++) { const b = bytes[p++]!; v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) break; }
        return v;
      };
      while (p < end) {
        tick += varLen();
        if (p >= end) break;
        let status = bytes[p]!;
        if (status < 0x80) { if (!running) throw new Error('readSmf: data byte without running status'); status = running; } else p++;
        if (status === 0xff) {
          const type = bytes[p++]!;
          const n = varLen();
          events.push({ tick, meta: type, bytes: bytes.slice(p, p + n) });
          p += n;
          if (type === 0x2f) break;
        } else if (status === 0xf0 || status === 0xf7) {
          const n = varLen();
          const data = new Uint8Array(n + (status === 0xf0 ? 1 : 0));
          if (status === 0xf0) { data[0] = 0xf0; data.set(bytes.subarray(p, p + n), 1); } else data.set(bytes.subarray(p, p + n));
          events.push({ tick, bytes: data });
          p += n;
          running = 0;
        } else {
          if (status < 0xf0) running = status;
          const n = Math.max(0, midiDataLength(status));
          const data = new Uint8Array(1 + n);
          data[0] = status;
          for (let i = 0; i < n; i++) data[1 + i] = bytes[p++]! & 0x7f;
          events.push({ tick, bytes: data });
        }
      }
      tracks.push(events);
    }
    o += 8 + len;
  }
  if (tracks.length === 0) throw new Error('readSmf: no track chunks');
  return { format: format as 0 | 1 | 2, ppq: division, tracks };
}

export interface TimedMidi { seconds: number; bytes: Uint8Array }

/** Merge all tracks and convert ticks to seconds through the file's tempo map (default 120 BPM). */
export function smfTimeline(file: SmfFile): { events: TimedMidi[]; durationSeconds: number; tempoChanges: { seconds: number; bpm: number }[] } {
  const merged: { tick: number; order: number; ev: SmfEvent }[] = [];
  let order = 0;
  for (const t of file.tracks) for (const ev of t) merged.push({ tick: ev.tick, order: order++, ev });
  merged.sort((a, b) => a.tick - b.tick || a.order - b.order);
  let usPerQuarter = 500000, lastTick = 0, seconds = 0;
  const events: TimedMidi[] = [];
  const tempoChanges: { seconds: number; bpm: number }[] = [];
  for (const m of merged) {
    seconds += ((m.tick - lastTick) * usPerQuarter) / (file.ppq * 1e6);
    lastTick = m.tick;
    if (m.ev.meta === 0x51 && m.ev.bytes.length === 3) {
      usPerQuarter = (m.ev.bytes[0]! << 16) | (m.ev.bytes[1]! << 8) | m.ev.bytes[2]!;
      tempoChanges.push({ seconds, bpm: 60e6 / usPerQuarter });
    } else if (m.ev.meta === undefined) events.push({ seconds, bytes: m.ev.bytes });
  }
  return { events, durationSeconds: seconds, tempoChanges };
}

/** Records timestamped messages and writes them as a format-0 SMF (fixed tempo; ticks derived from milliseconds). */
export class MidiRecorder {
  private events: { ms: number; bytes: Uint8Array }[] = [];
  private startMs: number | null = null;
  recording = false;
  readonly bpm: number;
  readonly ppq: number;
  constructor(bpm = 120, ppq = 480) { this.bpm = bpm; this.ppq = ppq; }
  start(nowMs: number): void { this.events = []; this.startMs = nowMs; this.recording = true; }
  stop(): void { this.recording = false; }
  /** Record one message; clock/active-sense bytes are dropped (they would bloat the file and carry no musical data). */
  push(bytes: ArrayLike<number>, nowMs: number): void {
    if (!this.recording || this.startMs === null || bytes.length === 0) return;
    const s = bytes[0]!;
    if (s === 0xf8 || s === 0xfe) return;
    this.events.push({ ms: Math.max(0, nowMs - this.startMs), bytes: Uint8Array.from(bytes as ArrayLike<number>) });
  }
  get count(): number { return this.events.length; }
  get durationMs(): number { return this.events.length ? this.events[this.events.length - 1]!.ms : 0; }
  toSmf(): SmfFile {
    const ticksPerMs = (this.ppq * this.bpm) / 60000;
    const us = Math.round(60e6 / this.bpm);
    const track: SmfEvent[] = [{ tick: 0, meta: 0x51, bytes: Uint8Array.of((us >> 16) & 255, (us >> 8) & 255, us & 255) }];
    for (const e of this.events) track.push({ tick: Math.round(e.ms * ticksPerMs), bytes: e.bytes });
    return { format: 0, ppq: this.ppq, tracks: [track] };
  }
  toBytes(): Uint8Array { return writeSmf(this.toSmf()); }
}

// ---------------------------------------------------------------------------------------------
// Clock follower
// ---------------------------------------------------------------------------------------------

/** Estimates tempo from incoming MIDI clock ticks (24 per quarter note) and tracks transport state. */
export class ClockFollower {
  private last: number | null = null;
  private readonly intervals: Float64Array;
  private n = 0;
  private i = 0;
  running = false;
  ticks = 0;
  /** Averaging window in ticks (24 = one beat). */
  constructor(window = 24) { this.intervals = new Float64Array(window); }
  /** Feed a realtime status byte with its arrival time; returns the current BPM estimate (null until 2 ticks arrived). */
  feed(status: number, timeMs: number): number | null {
    if (status === MIDI.START) { this.running = true; this.ticks = 0; this.last = null; this.n = 0; this.i = 0; }
    else if (status === MIDI.CONTINUE) this.running = true;
    else if (status === MIDI.STOP) this.running = false;
    else if (status === MIDI.CLOCK) {
      if (this.last !== null) {
        const dt = timeMs - this.last;
        // a gap of more than two seconds per tick is a stopped / restarted clock: start over
        if (dt > 0 && dt < 2000) { this.intervals[this.i] = dt; this.i = (this.i + 1) % this.intervals.length; if (this.n < this.intervals.length) this.n++; }
        else { this.n = 0; this.i = 0; }
      }
      this.last = timeMs;
      this.ticks++;
    }
    return this.bpm;
  }
  get bpm(): number | null {
    if (this.n < 1) return null;
    let sum = 0;
    for (let k = 0; k < this.n; k++) sum += this.intervals[k]!;
    return 60000 / ((sum / this.n) * CLOCK_PPQN);
  }
}
