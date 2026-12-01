/**
 * Capture session state machine (pure reducer).
 *
 *   idle ─enumerate→ enumerating ─enumerated→ pairing ─open→ opening ─opened→ armed ─record→ recording
 *   recording ─stop→ stopping ─stopped→ done            recording ─lost→ stopping (finalised with a note)
 *   any ─fail→ failed          armed/opening ─lost→ lost          any ─reset→ idle
 *
 * Events that do not apply to the current state leave it unchanged (they are not errors: a late `frames`
 * after `stop` is normal). Warnings never block a transition: in particular `no_usb_audio_expected` is advice
 * shown beside the input list, never a filter.
 */

/** The states of one capture. */
export type CaptureState = 'idle' | 'enumerating' | 'pairing' | 'opening' | 'armed' | 'recording' | 'stopping' | 'done' | 'failed' | 'lost';
/** Why a capture could not run. */
export type CaptureFailureCode = 'no_input' | 'device_not_found' | 'permission_denied' | 'device_busy'
  | 'midi_unavailable' | 'context_failed' | 'worklet_failed' | 'device_lost';
/** Conditions reported beside a capture; none of them stops it. */
export type CaptureWarningCode = 'no_usb_audio_expected' | 'labels_hidden' | 'format_mismatch' | 'pairing_unconfirmed'
  | 'overrun' | 'stalled' | 'device_lost_during_recording' | 'midi_refused' | 'limit_reached' | 'sysex_access_granted';
/** One warning, with the capture frame it happened at (null when it is not tied to a frame). */
export interface CaptureWarning { code: CaptureWarningCode; message: string; atFrame: number | null }

/** Input of the reducer. */
export type CaptureEvent =
  | { type: 'enumerate' } | { type: 'enumerated'; audioInputs: number; midiPorts: number }
  | { type: 'pair' } | { type: 'open' } | { type: 'opened' } | { type: 'record'; nowMs?: number }
  | { type: 'frames'; frames: number; overrunFrames: number; nowMs: number }
  | { type: 'tick'; nowMs: number }
  | { type: 'warn'; warning: CaptureWarning }
  | { type: 'stop' } | { type: 'stopped' }
  | { type: 'lost'; reason: string } | { type: 'fail'; code: CaptureFailureCode; message: string; hint?: string }
  | { type: 'reset' };

/** Reducer state. */
export interface CaptureSnapshot {
  state: CaptureState;
  failure: { code: CaptureFailureCode; message: string; hint?: string } | null;
  warnings: CaptureWarning[];
  /** Frames captured while recording. */
  framesCaptured: number;
  /** Producer overrun total (frames dropped because the ring was full). */
  overrunFrames: number;
  lastAudioAtMs: number | null;
  lostAtFrame: number | null;
  /** When recording started (ms, the capture clock), and how many stalls were seen. */
  recordingSinceMs: number | null;
  stalls: number;
  /** True while no audio has arrived for more than STALL_MS. */
  stalled: boolean;
}

/** A gap in delivered audio longer than this while recording is reported as `stalled`. */
export const STALL_MS = 500;
/** At most this many warnings are kept (the first ones; later repeats are counted only). */
export const MAX_WARNINGS = 64;

/** The state before anything happened. */
export function initialCapture(): CaptureSnapshot {
  return { state: 'idle', failure: null, warnings: [], framesCaptured: 0, overrunFrames: 0, lastAudioAtMs: null, lostAtFrame: null, recordingSinceMs: null, stalls: 0, stalled: false };
}

function warn(s: CaptureSnapshot, w: CaptureWarning): CaptureWarning[] {
  if (s.warnings.length >= MAX_WARNINGS) return s.warnings;
  // one entry per (code, message): repeated identical conditions are not listed twice
  if (s.warnings.some((x) => x.code === w.code && x.message === w.message)) return s.warnings;
  return [...s.warnings, w];
}

/** Apply one event. Never throws; an event that does not apply returns `s` unchanged. */
export function reduceCapture(s: CaptureSnapshot, e: CaptureEvent): CaptureSnapshot {
  switch (e.type) {
    case 'reset':
      return initialCapture();
    case 'fail':
      return { ...s, state: 'failed', failure: { code: e.code, message: e.message, ...(e.hint ? { hint: e.hint } : {}) } };
    case 'warn':
      return { ...s, warnings: warn(s, e.warning) };
    case 'enumerate':
      if (s.state === 'idle' || s.state === 'done' || s.state === 'failed' || s.state === 'lost' || s.state === 'pairing') return { ...initialCapture(), warnings: [], state: 'enumerating' };
      return s;
    case 'enumerated':
      if (s.state !== 'enumerating') return s;
      if (e.audioInputs <= 0) return { ...s, state: 'failed', failure: { code: 'no_input', message: 'No audio input device is visible to the app.', hint: 'Connect the FM-1 by USB (a firmware with a USB audio interface), or route its analogue output into an audio interface.' } };
      return { ...s, state: 'pairing' };
    case 'pair':
      return s.state === 'idle' || s.state === 'enumerating' ? { ...s, state: 'pairing' } : s;
    case 'open':
      if (s.state === 'idle' || s.state === 'pairing' || s.state === 'done' || s.state === 'lost' || s.state === 'failed') return { ...s, state: 'opening', failure: null, framesCaptured: 0, overrunFrames: 0, lastAudioAtMs: null, lostAtFrame: null, recordingSinceMs: null, stalls: 0, stalled: false };
      return s;
    case 'opened':
      return s.state === 'opening' ? { ...s, state: 'armed' } : s;
    case 'record':
      return s.state === 'armed' ? { ...s, state: 'recording', framesCaptured: 0, recordingSinceMs: e.nowMs ?? null, lastAudioAtMs: null, stalled: false } : s;
    case 'frames': {
      if (s.state !== 'armed' && s.state !== 'recording' && s.state !== 'stopping') return s;
      let next: CaptureSnapshot = s;
      if (e.overrunFrames > s.overrunFrames) {
        next = { ...next, overrunFrames: e.overrunFrames, warnings: warn(next, { code: 'overrun', message: 'The capture ring was full: device frames were dropped (the UI thread did not drain in time).', atFrame: s.framesCaptured }) };
      }
      if (e.frames > 0) {
        next = { ...next, lastAudioAtMs: e.nowMs, stalled: false, framesCaptured: s.state === 'recording' ? s.framesCaptured + e.frames : s.framesCaptured };
      }
      return next;
    }
    case 'tick': {
      if (s.state !== 'recording' || s.stalled) return s;
      const since = s.lastAudioAtMs ?? s.recordingSinceMs;
      if (since === null || e.nowMs - since <= STALL_MS) return s;
      const gap = Math.round(e.nowMs - since);
      return { ...s, stalled: true, stalls: s.stalls + 1, warnings: warn(s, { code: 'stalled', message: `No device audio for ${gap} ms at frame ${s.framesCaptured}.`, atFrame: s.framesCaptured }) };
    }
    case 'stop':
      if (s.state === 'recording') return { ...s, state: 'stopping' };
      if (s.state === 'armed' || s.state === 'opening') return { ...s, state: 'stopping' };
      return s;
    case 'stopped':
      return s.state === 'stopping' ? { ...s, state: 'done' } : s;
    case 'lost':
      if (s.state === 'recording') {
        return { ...s, state: 'stopping', lostAtFrame: s.framesCaptured, warnings: warn(s, { code: 'device_lost_during_recording', message: `The device went away while recording (${e.reason}); the recording ends at frame ${s.framesCaptured}.`, atFrame: s.framesCaptured }) };
      }
      if (s.state === 'armed' || s.state === 'opening') return { ...s, state: 'lost', failure: { code: 'device_lost', message: `The device went away: ${e.reason}` } };
      return s;
  }
}
