/**
 * Recording lifecycle of a device capture: limits, and the notes that make losses visible (a recording is
 * never truncated or patched silently).
 */
import type { CaptureSnapshot } from './state.ts';

/** Longest recording (10 minutes); it stops with `limit_reached`. */
export const MAX_RECORD_MS = 600_000;
/** Longest capture returned inline (base64) through a renderer-service reply. */
export const INLINE_REPLY_MAX_MS = 60_000;

/** A finished recording with its loss notes. */
export interface RecordingResult {
  wav: Uint8Array; smf: Uint8Array; frames: number; sampleRate: number; midiEvents: number;
  /** e.g. "device lost at frame 123456", "stalled 620 ms at frame …". */
  notes: string[];
  lostAtFrame: number | null; overrunFrames: number; stalls: number; limitReached: boolean;
}

/** Attach the state machine's findings to the encoded recording. */
export function finaliseRecording(rec: { wav: Uint8Array; smf: Uint8Array; frames: number; midiEvents: number }, sampleRate: number, snapshot: CaptureSnapshot): RecordingResult {
  const notes: string[] = [];
  if (snapshot.lostAtFrame !== null) notes.push(`device lost at frame ${snapshot.lostAtFrame} (${(snapshot.lostAtFrame / sampleRate).toFixed(3)} s): the recording ends there`);
  for (const w of snapshot.warnings) if (w.code === 'stalled') notes.push(w.message);
  if (snapshot.overrunFrames > 0) notes.push(`${snapshot.overrunFrames} frame(s) dropped because the capture ring was full (a gap in the recording)`);
  const limitReached = snapshot.warnings.some((w) => w.code === 'limit_reached');
  if (limitReached) notes.push(`stopped at the ${MAX_RECORD_MS / 60000}-minute recording limit`);
  if (rec.frames === 0) notes.push('no device audio was captured');
  return { ...rec, sampleRate, notes, lostAtFrame: snapshot.lostAtFrame, overrunFrames: snapshot.overrunFrames, stalls: snapshot.stalls, limitReached };
}

/** Split bytes into chunks (default 4 MiB) for `twin.file.write` with `append`. */
export function chunkBytes(bytes: Uint8Array, chunkBytes = 4 << 20): Uint8Array[] {
  const size = Math.max(1, Math.floor(chunkBytes));
  const out: Uint8Array[] = [];
  for (let o = 0; o < bytes.length; o += size) out.push(bytes.subarray(o, Math.min(bytes.length, o + size)));
  if (!out.length) out.push(bytes.subarray(0, 0));
  return out;
}
