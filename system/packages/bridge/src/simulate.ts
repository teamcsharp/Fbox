/**
 * Simulation harness: drives the update engine against a SimulatedFm1 on a virtual clock (pure, deterministic).
 * The same engine code runs over Web MIDI on hardware (webmidi.ts); only the driver differs.
 */
import { UpdateEngine, type EngineEffect, type EnginePort, type UpdateEngineOptions, type UpdateProgress, type UpdateResult } from './engine';
import { portNameMatches, readDeviceIdentity, type DeviceIdentity } from './identity';
import { CMD, decodeCapability, decodeFrame, decodeIdentityReply, encodeCapabilityQuery, encodeIdentityQuery, type Capability, type IdentityReply } from './protocol';
import type { SimulatedFm1 } from './simdevice';

export interface SimClock {
  now: number;
}

export interface SimScan {
  simulated: true;
  ports: Array<{ id: string; name: string }>;
  usb: { vid: number; pid: number } | null;
}

export function simScan(sim: SimulatedFm1): SimScan {
  return { simulated: true, ports: sim.ports().map((p) => ({ id: p.id, name: p.name })), usb: sim.usb() };
}

function exchange<T>(sim: SimulatedFm1, clock: SimClock, message: Uint8Array, pick: (bytes: Uint8Array) => T | null, timeoutMs: number): T | null {
  sim.drain();
  sim.receive(message, clock.now);
  const end = clock.now + timeoutMs;
  for (;;) {
    for (const m of sim.drain()) {
      const r = pick(m);
      if (r) return r;
    }
    if (clock.now >= end) return null;
    clock.now += 10;
    sim.tick(clock.now);
  }
}

/** Identity (and FM1 Open capability) of the simulated device, read the way the hardware path reads it. */
export function simIdentify(sim: SimulatedFm1, clock: SimClock): { identity: DeviceIdentity; port: EnginePort | null; reply: IdentityReply | null } {
  const port = sim.ports()[0] ?? null;
  if (!port) return { identity: readDeviceIdentity({ portName: null, reply: null, usb: sim.usb() }), port: null, reply: null };
  const frameOf = (bytes: Uint8Array, cmd: number) => { const f = decodeFrame(bytes); return f && f.command === cmd ? f.payload : null; };
  let reply: IdentityReply | null = null;
  for (let attempt = 0; attempt < 2 && !reply; attempt++) {
    reply = exchange(sim, clock, encodeIdentityQuery(), (m) => { const p = frameOf(m, CMD.IDENTITY); return p ? decodeIdentityReply(p) : null; }, 750);
  }
  let capability: Capability | null = null;
  if (reply && !/^ota-/i.test(reply.text)) {
    // felucca-bsp firmware shortens its identity for the plain query; ask for the whole one (ota.c:5-14).
    if (/_\d{3}$/.test(reply.text)) {
      const full = exchange(sim, clock, encodeIdentityQuery(true), (m) => { const p = frameOf(m, CMD.IDENTITY); return p ? decodeIdentityReply(p) : null; }, 400);
      if (full && full.text.startsWith(reply.text)) reply = full;
    }
    capability = exchange(sim, clock, encodeCapabilityQuery(), (m) => { const p = frameOf(m, CMD.CAPABILITY); return p ? decodeCapability(p) : null; }, 400);
  }
  return { identity: readDeviceIdentity({ portName: port.name, reply, capability, usb: sim.usb() }), port: { id: port.id, name: port.name }, reply };
}

export interface StabilityResult {
  attempts: number;
  replies: number;
  identical: boolean;
  identities: string[];
}

/** N identity round trips; every one must be answered with the same text. */
export function simStability(sim: SimulatedFm1, clock: SimClock, attempts = 5): StabilityResult {
  const identities: string[] = [];
  for (let i = 0; i < attempts; i++) {
    const r = exchange(sim, clock, encodeIdentityQuery(), (m) => { const f = decodeFrame(m); return f && f.command === CMD.IDENTITY ? decodeIdentityReply(f.payload) : null; }, 750);
    if (r) identities.push(r.text);
    clock.now += 50;
    sim.tick(clock.now);
  }
  return { attempts, replies: identities.length, identical: identities.length > 0 && identities.every((t) => t === identities[0]), identities: [...new Set(identities)] };
}

export interface SimRunOptions {
  /** Virtual time step when nothing happens. */
  stepMs?: number;
  /** Hard stop for the harness itself (virtual ms). */
  maxMs?: number;
  onProgress?: (p: UpdateProgress) => void;
  /** Called every step: lets a test plug the cable back in, power-cycle, cancel … */
  script?: (ctx: { now: number; sim: SimulatedFm1; engine: UpdateEngine }) => void;
  /** Counts every message the host sent (tests assert "nothing was sent"). */
  onHostSend?: (bytes: Uint8Array) => void;
}

/**
 * Run one update attempt to its end. Returns the engine's result; the engine is single-use, so a second
 * attempt needs a second call (and, through the tool layer, a second approval).
 */
export function runSimulatedUpdate(options: UpdateEngineOptions, sim: SimulatedFm1, clock: SimClock, run: SimRunOptions = {}): UpdateResult {
  const engine = new UpdateEngine({ ...options, simulated: true });
  const step = run.stepMs ?? 25;
  const hardStop = clock.now + (run.maxMs ?? 30 * 60_000);
  let current: EnginePort | null = sim.ports()[0] ? { id: sim.ports()[0]!.id, name: sim.ports()[0]!.name } : null;
  let scanning: 'loader' | 'app' | null = null;
  let nextScanAt = 0;
  let result: UpdateResult | null = null;

  const apply = (effects: EngineEffect[]): boolean => {
    let any = false;
    for (const e of effects) {
      any = true;
      if (e.type === 'send') {
        run.onHostSend?.(e.bytes);
        if (current && sim.ports().some((p) => p.id === current!.id)) sim.receive(e.bytes, clock.now);
      } else if (e.type === 'release-port') current = null;
      else if (e.type === 'scan') { scanning = e.mode; nextScanAt = clock.now + 100; }
      else if (e.type === 'progress') run.onProgress?.(e.progress);
      else if (e.type === 'finished') result = e.result;
    }
    return any;
  };

  if (!current) {
    // No port at all: the engine cannot even start. Report it as a disconnect before anything was sent.
    engine.start(clock.now, { id: 'none', name: '(no port)' });
    engine.portLost(clock.now);
    apply(engine.drain());
    return result ?? engine.result!;
  }
  engine.start(clock.now, current);

  while (!result) {
    let busy = apply(engine.drain());
    if (result) break;
    if (current) {
      if (!sim.ports().some((p) => p.id === current!.id)) {
        current = null;
        engine.portLost(clock.now);
        busy = true;
      } else {
        for (const m of sim.drain()) { engine.receive(m, clock.now); busy = true; }
      }
    }
    if (!current && scanning && clock.now >= nextScanAt) {
      const candidate = sim.ports().find((p) => portNameMatches(p.name, scanning === 'loader' ? 'loader' : 'any'));
      if (candidate) {
        current = { id: candidate.id, name: candidate.name };
        scanning = null;
        engine.portAttached(current, clock.now);
        busy = true;
      } else nextScanAt = clock.now + 600;
    }
    run.script?.({ now: clock.now, sim, engine });
    if (!busy) {
      clock.now += step;
      sim.tick(clock.now);
      engine.tick(clock.now);
    } else {
      clock.now += 1;
    }
    if (clock.now > hardStop) { engine.cancel(clock.now); apply(engine.drain()); break; }
  }
  return result ?? engine.result!;
}
