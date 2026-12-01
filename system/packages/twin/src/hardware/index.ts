/**
 * Hardware capture, pure core (docs/device-io-design.md §6): ring, state machine, outgoing-MIDI allowlist,
 * health, drift, timeline, alignment, hardware-in-the-loop comparison, pairing, recording notes, manifest.
 * No DOM types, no node: imports. The renderer part (web-io.ts, services.ts, capture.worklet.ts, assets.ts)
 * is imported by `@fm1box/twin/ui`; the simulated cable (sim-io.ts) is for tests only and not re-exported.
 */
export * from './platform.ts';
export * from './ring.ts';
export * from './state.ts';
export * from './midifilter.ts';
export * from './health.ts';
export * from './drift.ts';
export * from './timeline.ts';
export * from './align.ts';
export * from './hil.ts';
export * from './pairing.ts';
export * from './recorder.ts';
export * from './manifest.ts';
export * from './activity.ts';
