/**
 * Web MIDI driver for the pure engines. Runs in the sandboxed renderer (the only place MIDI is reachable: no
 * native Node modules are allowed). Uses structural types so it can be tested with a fake MIDIAccess; the only
 * platform APIs it touches are timers.
 */
import { UpdateEngine, type EnginePort, type UpdateEngineOptions, type UpdateProgress, type UpdateResult } from './engine';
import { classifyIdentityText, pairPorts, portNameMatches, readDeviceIdentity, type DeviceIdentity, type MidiPortInfo, type PortPair } from './identity';
import { CMD, decodeCapability, decodeFrame, decodeIdentityReply, describeMessage, encodeCapabilityQuery, encodeIdentityQuery, type Capability, type IdentityReply } from './protocol';
import type { StabilityFacts } from './gates';

export interface WebMidiPortLike {
  id: string;
  name?: string | null;
  manufacturer?: string | null;
  state?: string;
  open?: () => Promise<unknown>;
  close?: () => Promise<unknown>;
}
export interface WebMidiInputLike extends WebMidiPortLike {
  onmidimessage: ((event: { data: Uint8Array | null }) => void) | null;
  addEventListener?: (type: 'midimessage', listener: (event: { data: Uint8Array | null }) => void) => void;
  removeEventListener?: (type: 'midimessage', listener: (event: { data: Uint8Array | null }) => void) => void;
}
export interface WebMidiOutputLike extends WebMidiPortLike {
  send(data: number[] | Uint8Array): void;
}
export interface WebMidiAccessLike {
  inputs: { values(): Iterable<WebMidiInputLike> };
  outputs: { values(): Iterable<WebMidiOutputLike> };
  sysexEnabled?: boolean;
}

export class MidiError extends Error {
  constructor(readonly code: 'midi_unavailable' | 'no_sysex' | 'port_not_found' | 'port_busy' | 'ambiguous_device' | 'no_device', message: string, readonly hint?: string) {
    super(message);
    this.name = 'MidiError';
  }
}

/** One message on the wire during an identity exchange (evidence: exactly what was sent and received). */
export interface WireEntry {
  /** Milliseconds since the exchange started. */
  t: number;
  dir: 'tx' | 'rx';
  hex: string;
  summary: string;
}
const toHex = (b: ArrayLike<number>): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');

const info = (p: WebMidiPortLike): MidiPortInfo => ({ id: p.id, name: p.name ?? '', manufacturer: p.manufacturer ?? undefined, state: p.state === 'disconnected' ? 'disconnected' : 'connected' });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function listMidi(access: WebMidiAccessLike): { inputs: MidiPortInfo[]; outputs: MidiPortInfo[] } {
  return { inputs: [...access.inputs.values()].map(info), outputs: [...access.outputs.values()].map(info) };
}

/** An opened input/output pair. */
export class MidiLink {
  readonly name: string;
  private listeners = new Set<(bytes: Uint8Array) => void>();
  private closed = false;
  private wire: WireEntry[] | null = null;
  private wireStart = 0;
  private readonly onEvent = (e: { data: Uint8Array | null }): void => {
    if (this.closed || !e.data) return;
    const bytes = Uint8Array.from(e.data);
    this.record('rx', bytes);
    for (const l of this.listeners) l(bytes);
  };
  private record(dir: 'tx' | 'rx', bytes: Uint8Array): void {
    // System realtime bytes (F8 clock …) are not logged: some firmware streams MIDI clock continuously.
    if (!this.wire || this.wire.length >= 64 || (bytes.length === 1 && bytes[0]! >= 0xf8)) return;
    this.wire.push({ t: Date.now() - this.wireStart, dir, hex: toHex(bytes.subarray(0, 96)) + (bytes.length > 96 ? ' …' : ''), summary: describeMessage(bytes).summary });
  }
  /** Start recording every message sent and received on this link (at most 64); returns the live log. */
  recordWire(): WireEntry[] {
    this.wire = [];
    this.wireStart = Date.now();
    return this.wire;
  }
  constructor(private readonly access: WebMidiAccessLike, readonly input: WebMidiInputLike, readonly output: WebMidiOutputLike) {
    this.name = input.name ?? output.name ?? '';
    // A listener, not the onmidimessage property: another part of the app may have its own handler on this port.
    if (input.addEventListener) input.addEventListener('midimessage', this.onEvent);
    else input.onmidimessage = this.onEvent;
  }
  static async open(access: WebMidiAccessLike, pair: { inputId: string; outputId: string }): Promise<MidiLink> {
    const input = [...access.inputs.values()].find((p) => p.id === pair.inputId);
    const output = [...access.outputs.values()].find((p) => p.id === pair.outputId);
    if (!input || !output) throw new MidiError('port_not_found', 'The MIDI port is no longer present.', 'Scan again.');
    try {
      // "A delayed open must not leave a MIDI handle behind": bounded like the official updater (WebUpdate.js:22-37).
      await Promise.race([Promise.all([input.open?.(), output.open?.()]), sleep(5000).then(() => { throw new MidiError('port_busy', 'Opening the MIDI port timed out.', 'Close other MIDI software and browser tabs that use MIDI, then try again.'); })]);
    } catch (err) {
      if (err instanceof MidiError) throw err;
      throw new MidiError('port_busy', `The MIDI port could not be opened: ${err instanceof Error ? err.message : String(err)}`, 'Close other MIDI software, then try again.');
    }
    return new MidiLink(access, input, output);
  }
  get connected(): boolean {
    if (this.closed) return false;
    const stillThere = (id: string, ports: Iterable<WebMidiPortLike>) => [...ports].some((p) => p.id === id && p.state !== 'disconnected');
    return stillThere(this.input.id, this.access.inputs.values()) && stillThere(this.output.id, this.access.outputs.values());
  }
  send(bytes: Uint8Array): void {
    if (!this.connected) return;
    this.record('tx', bytes);
    this.output.send(bytes);
  }
  onMessage(listener: (bytes: Uint8Array) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.input.removeEventListener) this.input.removeEventListener('midimessage', this.onEvent);
    else if (this.input.onmidimessage === this.onEvent) this.input.onmidimessage = null;
    this.listeners.clear();
    await Promise.allSettled([this.input.close?.(), this.output.close?.()]);
  }
  /** Send `message` and wait for the first reply `pick` accepts. null on timeout or disconnect. */
  async query<T>(message: Uint8Array, pick: (bytes: Uint8Array) => T | null, timeoutMs: number): Promise<T | null> {
    return new Promise<T | null>((resolve) => {
      let done = false;
      const finish = (v: T | null) => { if (done) return; done = true; off(); clearTimeout(timer); resolve(v); };
      const off = this.onMessage((bytes) => { const r = pick(bytes); if (r) finish(r); });
      const timer = setTimeout(() => finish(null), timeoutMs);
      try { this.send(message); } catch { finish(null); }
    });
  }
}

const pickFrame = <T>(cmd: number, decode: (payload: Uint8Array) => T | null) => (bytes: Uint8Array): T | null => {
  const f = decodeFrame(bytes);
  return f && f.command === cmd ? decode(f.payload) : null;
};

export interface IdentifiedDevice {
  identity: DeviceIdentity;
  port: { inputId: string; outputId: string; name: string };
  reply: IdentityReply;
  /** Every message sent to and received from the device during identification. */
  wire: WireEntry[];
}

/** Query timeouts. The defaults are the official updater's (WebUpdate.js:208,252); tests shorten them. */
export interface MidiTimeouts {
  identityMs?: number;
  capabilityMs?: number;
  gapMs?: number;
}

/**
 * The identity exchange. Sends only command 0x11 (the plain query, then — for a three-digit answer — the
 * documented one-byte-body form felucca-bsp firmware answers in full [OTA:5-14,160-181]). The FM1 Open capability
 * query 0x31 [WU:303] is sent ONLY when the identity is an FM1 Open identity: on other firmware 0x31 has no
 * documented meaning in the app (and is the fast-install hello in a Felucca-family loader [LDR:565]).
 */
async function identifyLink(link: MidiLink, to: MidiTimeouts = {}): Promise<{ reply: IdentityReply | null; capability: Capability | null }> {
  let reply: IdentityReply | null = null;
  for (let attempt = 0; attempt < 2 && !reply && link.connected; attempt++) reply = await link.query(encodeIdentityQuery(), pickFrame(CMD.IDENTITY, decodeIdentityReply), to.identityMs ?? 750);
  let capability: Capability | null = null;
  if (reply && !/^ota-/i.test(reply.text)) {
    if (/_\d{3}$/.test(reply.text)) {
      const full = await link.query(encodeIdentityQuery(true), pickFrame(CMD.IDENTITY, decodeIdentityReply), to.capabilityMs ?? 400);
      if (full && full.text.startsWith(reply.text)) reply = full;
    }
    if (classifyIdentityText(reply.text).family === 'fm1-open') {
      capability = await link.query(encodeCapabilityQuery(), pickFrame(CMD.CAPABILITY, decodeCapability), to.capabilityMs ?? 400);
    }
  }
  return { reply, capability };
}

export interface IdentifyOutcome {
  /** Devices that answered the identity query. */
  devices: IdentifiedDevice[];
  /** Candidate ports that did not answer. */
  silent: Array<{ inputId: string; outputId: string; name: string; error?: string; wire?: WireEntry[] }>;
  inputs: MidiPortInfo[];
  outputs: MidiPortInfo[];
}

/**
 * Ask every candidate port for its identity (only ports whose name the official updater would match, unless one
 * is named explicitly — SysEx is never sent to unrelated gear).
 */
export async function identifyOverMidi(access: WebMidiAccessLike, opts: { inputId?: string; outputId?: string; timeouts?: MidiTimeouts } = {}): Promise<IdentifyOutcome> {
  const { inputs, outputs } = listMidi(access);
  let pairs: PortPair[];
  if (opts.inputId && opts.outputId) {
    const input = inputs.find((p) => p.id === opts.inputId);
    const output = outputs.find((p) => p.id === opts.outputId);
    if (!input || !output) throw new MidiError('port_not_found', 'The requested MIDI port is not present.', 'Scan again.');
    pairs = [{ input, output }];
  } else pairs = pairPorts(inputs, outputs, { mode: 'any' });
  if (pairs.length > 16) throw new MidiError('ambiguous_device', 'Too many MIDI ports match; disconnect unrelated devices.');
  const devices: IdentifiedDevice[] = [];
  const silent: IdentifyOutcome['silent'] = [];
  for (const pair of pairs) {
    const port = { inputId: pair.input.id, outputId: pair.output.id, name: pair.input.name };
    let link: MidiLink | null = null;
    let wire: WireEntry[] = [];
    try {
      link = await MidiLink.open(access, port);
      wire = link.recordWire();
      const { reply, capability } = await identifyLink(link, opts.timeouts);
      if (reply) devices.push({ identity: readDeviceIdentity({ portName: port.name, reply, capability }), port, reply, wire: [...wire] });
      else silent.push({ ...port, wire: [...wire] });
    } catch (err) {
      silent.push({ ...port, error: err instanceof Error ? err.message : String(err), wire: [...wire] });
    } finally {
      await link?.close();
    }
  }
  return { devices, silent, inputs, outputs };
}

export async function stabilityOverMidi(access: WebMidiAccessLike, port: { inputId: string; outputId: string }, attempts = 5, to: MidiTimeouts = {}): Promise<StabilityFacts & { identities: string[] }> {
  const link = await MidiLink.open(access, port);
  const identities: string[] = [];
  try {
    for (let i = 0; i < attempts; i++) {
      const r = await link.query(encodeIdentityQuery(), pickFrame(CMD.IDENTITY, decodeIdentityReply), to.identityMs ?? 750);
      if (r) identities.push(r.text);
      await sleep(to.gapMs ?? 60);
    }
  } finally {
    await link.close();
  }
  return { attempts, replies: identities.length, identical: identities.length > 0 && identities.every((t) => t === identities[0]), identities: [...new Set(identities)] };
}

export interface RunUpdateOptions {
  port: { inputId: string; outputId: string };
  onProgress?: (p: UpdateProgress) => void;
  /** Operator abort. */
  signal?: { aborted: boolean; addEventListener?: (type: 'abort', listener: () => void) => void };
  tickMs?: number;
  scanMs?: number;
  now?: () => number;
}

/**
 * Run ONE update attempt over Web MIDI. Resolves with the engine's result; never rejects after the engine has
 * started and never starts a second attempt.
 */
export async function runUpdateOverMidi(access: WebMidiAccessLike, options: UpdateEngineOptions, run: RunUpdateOptions): Promise<UpdateResult> {
  const now = run.now ?? (() => Date.now());
  const engine = new UpdateEngine({ ...options, simulated: false });
  let link: MidiLink | null = await MidiLink.open(access, run.port);
  let unsubscribe: (() => void) | null = null;
  let scanning: 'loader' | 'app' | null = null;
  let busy = false;
  let result: UpdateResult | null = null;
  const tried = new Map<string, number>();

  const attach = (l: MidiLink): void => { unsubscribe = l.onMessage((bytes) => { engine.receive(bytes, now()); void pump(); }); };
  const release = async (): Promise<void> => {
    unsubscribe?.();
    unsubscribe = null;
    const l = link;
    link = null;
    await l?.close();
  };
  const pump = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      for (;;) {
        const effects = engine.drain();
        if (!effects.length) break;
        for (const e of effects) {
          if (e.type === 'send') { try { link?.send(e.bytes); } catch { /* reported as a disconnect by the watchdog below */ } }
          else if (e.type === 'release-port') await release();
          else if (e.type === 'scan') scanning = e.mode;
          else if (e.type === 'progress') run.onProgress?.(e.progress);
          else if (e.type === 'finished') result = e.result;
        }
      }
    } finally {
      busy = false;
    }
  };

  attach(link);
  const first: EnginePort = { id: `${run.port.inputId}|${run.port.outputId}`, name: link.name };
  engine.start(now(), first);
  await pump();
  run.signal?.addEventListener?.('abort', () => { engine.cancel(now()); void pump(); });

  let lastScan = 0;
  while (!result) {
    await sleep(run.tickMs ?? 25);
    const t = now();
    if (run.signal?.aborted) engine.cancel(t);
    if (link && !link.connected) {
      await release();
      engine.portLost(t);
    }
    if (!link && scanning && t - lastScan >= (run.scanMs ?? 600)) {
      lastScan = t;
      const { inputs, outputs } = listMidi(access);
      const pairs = pairPorts(inputs, outputs, { mode: scanning === 'loader' ? 'loader' : 'any' }).filter((p) => portNameMatches(p.input.name));
      // Prefer a port not tried recently, so a foreign port cannot starve the right one.
      pairs.sort((a, b) => (tried.get(a.input.id) ?? 0) - (tried.get(b.input.id) ?? 0));
      const pair = pairs[0];
      if (pair) {
        tried.set(pair.input.id, t);
        try {
          link = await MidiLink.open(access, { inputId: pair.input.id, outputId: pair.output.id });
          attach(link);
          scanning = null;
          engine.portAttached({ id: `${pair.input.id}|${pair.output.id}`, name: pair.input.name }, now());
        } catch { link = null; }
      }
    }
    engine.tick(now());
    await pump();
  }
  await release();
  return result;
}

export interface ProbeResult {
  /** Note-on/off sent on channel 1. */
  sent: number;
  /** Messages the device sent back within the window (any kind). */
  received: number;
  echoed: boolean;
  /** 'inconclusive' when nothing came back: stock and most firmware do not echo notes to USB. */
  verdict: 'echo-seen' | 'inconclusive';
}

/** Optional functional probe: play one quiet note and listen. Silence is NOT a failure. */
export async function probeNoteEcho(access: WebMidiAccessLike, port: { inputId: string; outputId: string }, windowMs = 400): Promise<ProbeResult> {
  const link = await MidiLink.open(access, port);
  let received = 0;
  let echoed = false;
  const off = link.onMessage((b) => { received++; if ((b[0]! & 0xf0) === 0x90 || (b[0]! & 0xf0) === 0x80) echoed = true; });
  try {
    link.send(Uint8Array.from([0x90, 60, 40]));
    await sleep(120);
    link.send(Uint8Array.from([0x80, 60, 0]));
    await sleep(windowMs);
  } finally {
    off();
    await link.close();
  }
  return { sent: 2, received, echoed, verdict: echoed ? 'echo-seen' : 'inconclusive' };
}

/** Pick the audio input that belongs to a MIDI port, by label. null when labels are hidden or nothing matches. */
export function matchAudioInput(portName: string | null, devices: ReadonlyArray<{ kind: string; label: string; deviceId: string }>): { deviceId: string; label: string } | null {
  const inputs = devices.filter((d) => d.kind === 'audioinput' && d.label);
  if (!portName || !inputs.length) return null;
  const stem = portName.replace(/\b(midi|in|out|port)\b|\d+/gi, ' ').replace(/[^a-z0-9]+/gi, ' ').trim().toLowerCase();
  const norm = (s: string) => s.replace(/[^a-z0-9]+/gi, ' ').trim().toLowerCase();
  const hits = inputs.filter((d) => (stem.length >= 3 && norm(d.label).includes(stem)) || /\bfm.?1\b/i.test(d.label));
  return hits.length === 1 ? { deviceId: hits[0]!.deviceId, label: hits[0]!.label } : null;
}
