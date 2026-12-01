/**
 * The capture manifest written next to every device recording: where the audio came from, how the stream
 * was opened, how sure the pairing is, what was lost, drift and timeline fits, MIDI counters and file hashes.
 * `validatedOnHardware` is always false: a manifest describes one recording, it validates nothing.
 */
import type { DriftEstimate } from './drift.ts';
import type { CaptureHealth } from './health.ts';
import type { PairingConfidence } from './pairing.ts';
import type { CaptureWarning } from './state.ts';
import type { TimelineFit } from './timeline.ts';

/** Machine-readable description of one capture. */
export interface CaptureManifest {
  schema: 1; createdAt: string;
  source: 'usb-audio' | 'external-analogue' | 'simulated';
  simulated: boolean; validatedOnHardware: false;
  device: { audioLabel: string | null; midiInName: string | null; midiOutName: string | null; firmwareIdentity: string | null; family: string | null };
  stream: { contextSampleRate: number; trackSampleRate: number | null; trackChannelCount: number | null; channels: number; processingDisabled: boolean };
  pairing: { confidence: PairingConfidence; evidence: string[] };
  frames: number; seconds: number; overrunFrames: number; lostAtFrame: number | null;
  health: Omit<CaptureHealth, 'analysis'>; drift: DriftEstimate[]; timeline: TimelineFit | null;
  midi: { sent: number; refused: number; received: number; sysexRecorded: false };
  files: { wav: { sha256: string; bytes: number }; smf: { sha256: string; bytes: number } };
  warnings: CaptureWarning[]; notes: string[];
}

/** Stamp the constant fields. `simulated` and `source: 'simulated'` must agree. */
export function buildManifest(input: Omit<CaptureManifest, 'schema' | 'validatedOnHardware'>): CaptureManifest {
  if ((input.source === 'simulated') !== input.simulated) throw Object.assign(new Error('Manifest: source "simulated" and simulated: true must go together'), { code: 'bad_manifest' });
  return { schema: 1, ...input, validatedOnHardware: false };
}
