/**
 * Shared fixtures for bridge tests and the in-app rehearsal: synthetic firmware sets and engine options
 * derived from a package the same way the tool layer derives them. Pure.
 */
import type { UpdateEngineOptions } from './engine';
import { engineEntry } from './gates';
import { expectedLoaderIdentity, type DeviceIdentity } from './identity';
import { analyzePackage, type PackageFacts } from './package';
import { buildSyntheticFirmware, type SyntheticFirmware } from './synthetic';
import type { FwscPackage } from '@fm1box/hub';

export interface RehearsalSet {
  /** Installed on the simulated device at the start. */
  installed: SyntheticFirmware;
  /** A newer build of the same line, Felucca-style loader (never writes the boot head). */
  update: SyntheticFirmware;
  /** A package whose loader rewrites the boot head (like M-VAVE's vendor loader). */
  headRewriting: SyntheticFirmware;
}

/** Deterministic synthetic firmware for rehearsal and tests. */
export function rehearsalSet(flashBytes = 0x10000): RehearsalSet {
  return {
    installed: buildSyntheticFirmware({ identity: 'FM-1_SIM015', seed: 15, flashBytes, layout: 'stock', loader: 'felucca-family' }),
    update: buildSyntheticFirmware({ identity: 'FM-1_SIM016', seed: 16, flashBytes, layout: 'stock', loader: 'felucca-family' }),
    headRewriting: buildSyntheticFirmware({ identity: 'FM-1_SIM017', seed: 17, bootSeed: 99, flashBytes, layout: 'stock', loader: 'vendor-like' }),
  };
}

/** Engine options for flashing `fwsc` onto a device that identified as `device`. Throws when the package is invalid. */
export function engineOptionsFor(fwsc: Uint8Array, device: DeviceIdentity, extra: { buildId?: string | null; timing?: UpdateEngineOptions['timing'] } = {}): { options: UpdateEngineOptions; facts: PackageFacts } {
  const a = analyzePackage(fwsc) as (PackageFacts & { parsed?: FwscPackage }) | { ok: false; message: string };
  if (!a.ok) throw new Error(`invalid package: ${a.message}`);
  const entry = engineEntry(device, a);
  const options: UpdateEngineOptions = {
    image: a.parsed!.inner,
    packageIdentity: a.identity,
    expectedDeviceIdentity: device.identityText ?? '',
    entry,
    expectedLoaderIdentity: expectedLoaderIdentity({ loaderKind: a.loaderKind, identity: a.identity, buildId: extra.buildId, loaderIdentityHint: a.loaderIdentityHint }),
    family: 7,
    buildId: extra.buildId ?? null,
    confirmBuild: a.family === 'fm1-open' && !!extra.buildId,
    timing: extra.timing,
  };
  const { parsed: _p, ...facts } = a;
  return { options, facts: facts as PackageFacts };
}

// ---------------------------------------------------------------------------------------------
// A fake MIDIAccess backed by a simulated device, running in real time (for testing the Web MIDI driver)
// ---------------------------------------------------------------------------------------------
import type { SimulatedFm1 } from './simdevice';
import type { WebMidiAccessLike, WebMidiInputLike, WebMidiOutputLike } from './webmidi';

export interface SimMidiAccess extends WebMidiAccessLike {
  /** Every message the host sent, in order. */
  sent: Uint8Array[];
  stop(): void;
}

export function simMidiAccess(sim: SimulatedFm1, tickMs = 5): SimMidiAccess {
  const inputs = new Map<string, WebMidiInputLike>();
  const outputs = new Map<string, WebMidiOutputLike>();
  const sent: Uint8Array[] = [];
  const start = Date.now();
  const now = (): number => Date.now() - start;
  const deliver = (): void => {
    const port = sim.ports()[0];
    const messages = sim.drain();
    if (!port) return;
    const input = inputs.get(port.id);
    for (const m of messages) input?.onmidimessage?.({ data: m });
  };
  const sync = (): void => {
    const live = new Set(sim.ports().map((p) => p.id));
    for (const p of sim.ports()) {
      if (!inputs.has(p.id)) inputs.set(p.id, { id: p.id, name: p.name, manufacturer: p.manufacturer, state: 'connected', onmidimessage: null, open: async () => undefined, close: async () => undefined });
      if (!outputs.has(p.id)) outputs.set(p.id, { id: p.id, name: p.name, manufacturer: p.manufacturer, state: 'connected', open: async () => undefined, close: async () => undefined, send: (data) => { const bytes = Uint8Array.from(data); sent.push(bytes); sim.receive(bytes, now()); setTimeout(deliver, 0); } });
    }
    for (const id of [...inputs.keys()]) if (!live.has(id)) { inputs.delete(id); outputs.delete(id); }
  };
  const timer = setInterval(() => { sim.tick(now()); sync(); deliver(); }, tickMs);
  sync();
  return {
    sysexEnabled: true,
    sent,
    inputs: { values: () => { sync(); return [...inputs.values()]; } },
    outputs: { values: () => { sync(); return [...outputs.values()]; } },
    stop: () => clearInterval(timer),
  };
}
