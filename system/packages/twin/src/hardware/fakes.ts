/**
 * TESTS ONLY — structural fakes of getUserMedia, Web Audio and Web MIDI for WebHardwareIo, plus a fake
 * "device": a MIDI output whose note-ons become tones in the capture ring after a fixed latency, written
 * by a fake audio thread on the injected clock.
 */
import { attachCaptureRing, ringWrite, type CaptureRing } from './ring.ts';
import type { AudioContextLike, AudioNodeLike, AudioWorkletNodeLike, CaptureNodeOptions, GainNodeLike, MediaDeviceInfoLike, MediaDevicesLike, MediaStreamLike, MediaTrackLike, MediaTrackSettingsLike, MidiAccessLike, MidiInputLike, MidiMessageEventLike, MidiOutputLike, MidiPortMapLike } from './platform.ts';
import type { WebHardwareIoDeps } from './web-io.ts';
import type { FakeClock } from './test-clock.ts';

class Node implements AudioNodeLike {
  connected: AudioNodeLike[] = [];
  disconnected = 0;
  connect(d: AudioNodeLike) { this.connected.push(d); return d; }
  disconnect() { this.disconnected++; }
}
/** Fake MediaStreamTrack (settings, stop, end() simulates an unplug). */
export class FakeTrack implements MediaTrackLike {
  readonly label = 'fake track';
  readyState = 'live';
  onended: ((ev?: unknown) => void) | null = null;
  stopped = 0;
  constructor(private readonly settings: MediaTrackSettingsLike) {}
  getSettings() { return this.settings; }
  stop() { this.stopped++; this.readyState = 'ended'; }
  /** Simulate an unplug. */
  end() { this.readyState = 'ended'; this.onended?.(); }
}
/** Fake navigator.mediaDevices: device list, recorded constraints, injectable getUserMedia error, devicechange. */
export class FakeMediaDevices implements MediaDevicesLike {
  devices: MediaDeviceInfoLike[];
  constraints: unknown[] = [];
  failWith: string | null = null;
  settings: MediaTrackSettingsLike = { sampleRate: 44100, channelCount: 2 };
  track: FakeTrack | null = null;
  private listeners = new Set<() => void>();
  constructor(devices?: MediaDeviceInfoLike[]) {
    this.devices = devices ?? [
      { deviceId: 'default', kind: 'audioinput', label: 'Default - Line (3- Felucca)' },
      { deviceId: 'fm1', kind: 'audioinput', label: 'Line (3- Felucca) (1209:0001)' },
      { deviceId: 'mic', kind: 'audioinput', label: 'Microphone (Webcam)' },
      { deviceId: 'spk', kind: 'audiooutput', label: 'Speakers' },
    ];
  }
  async enumerateDevices() { return this.devices.map((d) => ({ ...d })); }
  async getUserMedia(c: unknown): Promise<MediaStreamLike> {
    this.constraints.push(c);
    if (this.failWith) throw Object.assign(new Error(`fake ${this.failWith}`), { name: this.failWith });
    const t = new FakeTrack(this.settings);
    this.track = t;
    return { getAudioTracks: () => [t], getTracks: () => [t] };
  }
  addEventListener(_t: 'devicechange', l: () => void) { this.listeners.add(l); }
  removeEventListener(_t: 'devicechange', l: () => void) { this.listeners.delete(l); }
  /** Remove a device and fire devicechange. */
  unplug(id: string) { this.devices = this.devices.filter((d) => d.deviceId !== id); for (const l of this.listeners) l(); }
}
/** Fake capture AudioWorkletNode exposing the ring it was given. */
export class FakeWorkletNode extends Node implements AudioWorkletNodeLike {
  onprocessorerror: ((ev?: unknown) => void) | null = null;
  readonly ring: CaptureRing;
  constructor(readonly name: string, readonly options: CaptureNodeOptions) { super(); this.ring = attachCaptureRing(options.processorOptions.ring); }
}
/** Fake AudioContext (modules, gains, close count). */
export class FakeAudioContext implements AudioContextLike {
  readonly sampleRate: number;
  state = 'running';
  readonly baseLatency = 0.01;
  readonly destination = new Node();
  modules: string[] = [];
  gains: (GainNodeLike & Node)[] = [];
  closed = 0;
  failModule = false;
  audioWorklet = { addModule: async (url: string) => { if (this.failModule) throw new Error('module failed'); this.modules.push(url); } };
  constructor(opts: { sampleRate: number }) { this.sampleRate = opts.sampleRate; }
  createMediaStreamSource(_s: MediaStreamLike) { return new Node(); }
  createGain() { const g = Object.assign(new Node(), { gain: { value: 1 } }); this.gains.push(g); return g; }
  async resume() { this.state = 'running'; }
  async close() { this.closed++; this.state = 'closed'; }
}
/** Fake Web MIDI port. */
export class FakeMidiPort {
  state = 'connected';
  closed = 0;
  constructor(readonly id: string, readonly name: string, readonly type: 'input' | 'output') {}
  async close() { this.closed++; }
  async open() { return this; }
}
/** Fake MIDIInput; emit() delivers a message. */
export class FakeMidiInput extends FakeMidiPort implements MidiInputLike {
  onmidimessage: ((e: MidiMessageEventLike) => void) | null = null;
  emit(bytes: number[], timeStamp: number) { this.onmidimessage?.({ data: Uint8Array.from(bytes), timeStamp }); }
}
/** Fake MIDIOutput recording every send (and a hook the fake device listens on). */
export class FakeMidiOutput extends FakeMidiPort implements MidiOutputLike {
  sent: { bytes: number[]; at: number }[] = [];
  onSend: ((bytes: number[]) => void) | null = null;
  constructor(id: string, name: string, private readonly clock: { now(): number }) { super(id, name, 'output'); }
  send(data: number[] | Uint8Array) { const b = Array.from(data); this.sent.push({ bytes: b, at: this.clock.now() }); this.onSend?.(b); }
}
function portMap<T extends { id: string }>(ports: T[]): MidiPortMapLike<T> {
  const m = new Map(ports.map((p) => [p.id, p] as const));
  return { get: (id) => m.get(id), forEach: (cb) => m.forEach((p, id) => cb(p, id)), get size() { return m.size; } };
}
/** Fake MIDIAccess over one input / output (+ extras). */
export class FakeMidiAccess implements MidiAccessLike {
  readonly inputs: MidiPortMapLike<FakeMidiInput>;
  readonly outputs: MidiPortMapLike<FakeMidiOutput>;
  onstatechange: ((e?: { port?: { id: string; state?: string } }) => void) | null = null;
  constructor(readonly input: FakeMidiInput, readonly output: FakeMidiOutput, readonly sysexEnabled = false, extra: FakeMidiOutput[] = []) {
    this.inputs = portMap([input]);
    this.outputs = portMap([output, ...extra]);
  }
}

/** A complete fake window + device: note-ons sent to the output sound (0.3 * sine) `latencyMs` later. */
export function fakeWindow(clock: FakeClock, opts: { latencyMs?: number; sysexEnabled?: boolean; rate?: number } = {}) {
  const media = new FakeMediaDevices();
  const input = new FakeMidiInput('mi', '3 - Felucca [1]', 'input');
  const output = new FakeMidiOutput('mo', '3 - Felucca [1]', clock);
  const other = new FakeMidiOutput('loop', 'loopMIDI Port', clock);
  const access = new FakeMidiAccess(input, output, opts.sysexEnabled ?? false, [other]);
  const contexts: FakeAudioContext[] = [];
  const nodes: FakeWorkletNode[] = [];
  const midiRequests: unknown[] = [];
  const rate = opts.rate ?? 44100, lat = opts.latencyMs ?? 12;
  // the device: tones for note-ons, written by a fake audio thread every 10 ms of clock time
  const notes: { on: number; off: number | null; hz: number }[] = [];
  output.onSend = (b) => {
    if ((b[0]! & 0xf0) === 0x90 && b[2]) notes.push({ on: clock.now() + lat, off: null, hz: 440 * Math.pow(2, (b[1]! - 69) / 12) });
    else if ((b[0]! & 0xf0) === 0x80 || ((b[0]! & 0xf0) === 0x90 && !b[2])) { const n = [...notes].reverse().find((x) => x.off === null); if (n) n.off = clock.now() + lat; }
  };
  let t0 = -1, written = 0, paused = false;
  const l = new Float32Array(4096), r = new Float32Array(4096);
  clock.setInterval(() => {
    const node = nodes[nodes.length - 1];
    if (!node || paused) return;
    if (t0 < 0) { t0 = clock.now(); written = 0; }
    const due = Math.floor(((clock.now() - t0) * rate) / 1000) - written;
    for (let o = 0; o < due; o += 4096) {
      const n = Math.min(4096, due - o);
      for (let i = 0; i < n; i++) {
        const tMs = t0 + ((written + i) * 1000) / rate;
        let v = 0;
        for (const x of notes) if (tMs >= x.on && (x.off === null || tMs < x.off)) v += 0.3 * Math.sin((2 * Math.PI * x.hz * (tMs - x.on)) / 1000);
        l[i] = v; r[i] = v;
      }
      ringWrite(node.ring, [l, r], n);
      written += n;
    }
  }, 10);
  const deps: WebHardwareIoDeps = {
    mediaDevices: media,
    requestMidiAccess: async (o) => { midiRequests.push(o); return access; },
    createAudioContext: (o) => { const c = new FakeAudioContext(o); contexts.push(c); return c; },
    createWorkletNode: (_c, name, o) => { const n = new FakeWorkletNode(name, o); nodes.push(n); t0 = -1; return n; },
    workletUrl: '/assets/capture.worklet.js',
    now: clock.now,
    timers: { setInterval: (fn, ms) => clock.setInterval(fn, ms), clearInterval: (h) => clock.clearInterval(h) },
  };
  return { deps, media, input, output, other, access, contexts, nodes, midiRequests, notes, pause: (p: boolean) => { paused = p; } };
}
