/**
 * @fm1box/twin — the FM1box Twin: the integrated virtual M-VAVE FM-1 (pure entry: no DOM, no React, no node:).
 *
 *   controls   hardware-profile control ids <-> emulator core ids, faceplate geometry, computer-keyboard map
 *   emulator   Fm1Emulator: typed wrapper over the vendored fm1-emu core (assets/fm1_web.wasm)
 *   tiers      fidelity tiers (project-sim | binary-emu | hardware), unmodelled peripherals, snapshot limits
 *   session    TwinSession + BinaryEmuSession / ProjectSimSession
 *   device     hardware tier: injectable HardwareIo, HardwareSession, captureFromDevice
 *   scheduler  sample-accurate event queue, scripts, transport / clock / step sequencer / metronome / timeline
 *   audio      WAV codec, analysis (peak, RMS, clipping, spectrum peak), meters
 *   midi       message description, routing, Standard MIDI File read/write, recorder, clock follower
 *   png        PNG encoder, RGB565 conversion, snapshot container
 *   shared     the worklet <-> UI shared state block and its lock-free rings
 *   processor  the AudioWorklet processor logic (TwinProcessorCore)
 *   headless   HeadlessTwin: sessions, offline audio, compat probe, bench (runs in the Node worker)
 *
 * Main-process tools: `@fm1box/twin/node`. Panels: `@fm1box/twin/ui`.
 */
export const PACKAGE = '@fm1box/twin';

export * from './controls.ts';
export * from './emulator.ts';
export * from './tiers.ts';
export * from './session.ts';
export * from './device.ts';
export * from './scheduler.ts';
export * from './audio.ts';
export * from './midi.ts';
export * from './png.ts';
export * from './shared.ts';
export * from './processor.ts';
export * from './headless.ts';
export * from './hardware/index.ts';
