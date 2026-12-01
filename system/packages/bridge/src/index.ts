/**
 * @fm1box/bridge — physical-device bridge and flashing-safety layer (pure entry: no node:, no DOM, no React).
 *
 *   protocol   SysEx framing (7-bit packing, checksum) and every documented update command, with citations
 *   identity   port name + identity reply -> DeviceIdentity (product, firmware family, loader state, confidence)
 *   package    what a `.fwsc` will write (loader kind, write span, regions) + gate-relevant hardware facts
 *   engine     the update engine: a single-use, clock-injected state machine; classifies every failure; never retries
 *   gates      preflightChecks(ctx) -> Check[]; flashing only when every blocking check passes
 *   planner    planFlash(device, package) -> the cross-firmware route: steps, risk, operator actions, recovery
 *   recovery   state-based recovery decision tree (docs/recovery.md as data)
 *   extract    device read-back paths, RomTransport interface, image analysis and release matching
 *   backup     backup record format and verification
 *   simdevice  simulated FM-1 (device side of the protocol, 1 MiB flash, fault injection) + simulate harness
 *   synthetic  synthetic `.fwsc` packages for the simulator (never flashable to hardware)
 *
 * Main-process tools are in ./node, the Device panel and Web MIDI services in ./ui.
 */
export const PACKAGE = '@fm1box/bridge';

export * from './protocol';
export * from './identity';
export * from './sha256';
export * from './package';
export * from './engine';
export * from './gates';
export * from './planner';
export * from './recovery';
export * from './extract';
export * from './backup';
export * from './synthetic';
export * from './simdevice';
export * from './simulate';
export * from './services';
export * from './oneclick';
