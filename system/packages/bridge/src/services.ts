/**
 * Contract between the main-process tools (node.ts) and the renderer services that run the pure engines over
 * Web MIDI (ui.tsx). Pure types + names only.
 */
import type { UpdateEngineOptions, UpdateProgress, UpdateResult } from './engine';
import type { StabilityFacts } from './gates';
import type { DeviceIdentity, MidiPortInfo } from './identity';

export const BRIDGE_SERVICES = {
  scan: 'bridge.scan',
  identify: 'bridge.identify',
  stability: 'bridge.stability',
  flash: 'bridge.flash',
  cancel: 'bridge.cancel',
  probe: 'bridge.probe',
} as const;

export interface MidiPortRef {
  inputId: string;
  outputId: string;
  name: string;
}

export interface ScanServiceResult {
  sysex: boolean;
  inputs: MidiPortInfo[];
  outputs: MidiPortInfo[];
  /** Input/output pairs whose name an FM-1 or its update loader could have. */
  candidates: MidiPortRef[];
  /** Audio capture devices the renderer can see (labels are empty until microphone permission was granted). */
  audioInputs: Array<{ deviceId: string; label: string }>;
}

export interface IdentifyServiceRequest {
  inputId?: string;
  outputId?: string;
}
/** One message of an identity exchange, as recorded on the wire (see webmidi.ts `WireEntry`). */
export interface WireRecord {
  t: number;
  dir: 'tx' | 'rx';
  hex: string;
  summary: string;
}
export interface IdentifyServiceResult {
  devices: Array<{ identity: DeviceIdentity; port: MidiPortRef; audioInput: { deviceId: string; label: string } | null; wire?: WireRecord[] }>;
  silent: Array<MidiPortRef & { error?: string; wire?: WireRecord[] }>;
  candidates: number;
}

export interface StabilityServiceRequest {
  port: MidiPortRef;
  attempts: number;
}
export type StabilityServiceResult = StabilityFacts & { identities: string[] };

export interface FlashServiceRequest {
  /** The whole `.fwsc`, base64. The renderer re-parses it and re-checks the hash before anything is sent. */
  packageBase64: string;
  sha256: string;
  port: MidiPortRef;
  engine: Omit<UpdateEngineOptions, 'image' | 'simulated'>;
}
export type FlashServiceResult = UpdateResult;

export interface ProbeServiceRequest {
  port: MidiPortRef;
}

/** Payload of the `device:event` bridge channel. */
export type DeviceEvent =
  /** Sent immediately before the flashing service opens the MIDI port (CR-B7: capture releases its ports). */
  | { type: 'flash-starting'; simulated: boolean }
  | { type: 'flash-progress'; simulated: boolean; progress: UpdateProgress }
  | { type: 'flash-finished'; simulated: boolean; ok: boolean; failure: string | null; evidencePath: string | null }
  | { type: 'backups-changed'; simulated: boolean }
  | { type: 'sim-changed'; simId: string };
