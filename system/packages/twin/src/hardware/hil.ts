/**
 * Hardware-in-the-loop comparison: a finished device capture against a reference render of the same events
 * (normally a binary-emu render of the same firmware). Producing the reference is the caller's job, so this
 * file has no dependency on the emulator.
 *
 * Every result is labelled: `hil: 'simulated'` for a simulated cable, `'device-unvalidated'` for a real
 * device. `validatedOnHardware` is always false: the tolerances are provisional and uncalibrated, and a pass
 * says only that THIS capture matched THIS reference within them. On a real device a pass also needs a
 * pairing confidence of 'probed' (the audio input was proven to be the device).
 */
import { ONSET_STEP_MS, alignCapture, type AlignResult } from './align.ts';
import { analyzeHealth, type CaptureHealth } from './health.ts';
import type { PairingConfidence } from './pairing.ts';

/** Pass/fail limits of a comparison. */
export interface HilTolerances {
  minCorrelation: number;
  /** Largest allowed residual (aligned, gain-matched) relative to the device signal, in dB. */
  maxResidualDb: number;
  /** Largest allowed mean absolute third-octave difference, in dB. */
  maxSpectralDeltaDb: number;
  maxDiscontinuities: number;
  /** Largest allowed mean absolute onset timing error, in ms. */
  maxOnsetErrorMs: number;
  /** Largest allowed level difference (gain needed to match), in dB. */
  maxLevelDb: number;
  provisional: true;
}

/** Provisional, uncalibrated tolerances (no hardware trace has calibrated them yet). */
export const PROVISIONAL_HIL_TOLERANCES: HilTolerances = {
  minCorrelation: 0.6, maxResidualDb: -6, maxSpectralDeltaDb: 6, maxDiscontinuities: 0, maxOnsetErrorMs: 10, maxLevelDb: 12, provisional: true,
};

/** Result of runHil. */
export interface HilResult {
  hil: 'simulated' | 'device-unvalidated';
  pass: boolean;
  reasons: string[];
  align: Omit<AlignResult, 'alignedReference'>;
  health: CaptureHealth;
  tolerances: HilTolerances;
  pairingConfidence: PairingConfidence;
  validatedOnHardware: false;
  /** Scope of the statement this result makes. */
  scope: string;
}

function mixMono(l: Float32Array, r: Float32Array | null): Float32Array {
  if (!r) return l;
  const n = Math.min(l.length, r.length), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = 0.5 * (l[i]! + r[i]!);
  return out;
}

/** Compare a capture with a reference. Both must have the same sample rate (resample the reference first otherwise). */
export function runHil(input: {
  capture: { l: Float32Array; r: Float32Array | null; sampleRate: number };
  reference: { l: Float32Array; r: Float32Array | null; sampleRate: number };
  simulated: boolean; pairingConfidence: PairingConfidence; tolerances?: HilTolerances;
  maxLagMs?: number;
}): HilResult {
  const tol = input.tolerances ?? PROVISIONAL_HIL_TOLERANCES;
  if (input.capture.sampleRate !== input.reference.sampleRate) throw Object.assign(new Error(`Sample rates differ (capture ${input.capture.sampleRate} Hz, reference ${input.reference.sampleRate} Hz)`), { code: 'rate_mismatch' });
  const health = analyzeHealth(input.capture.l, input.capture.r, input.capture.sampleRate);
  const dev = mixMono(input.capture.l, input.capture.r), ref = mixMono(input.reference.l, input.reference.r);
  const { alignedReference: _aligned, ...align } = alignCapture(dev, ref, input.capture.sampleRate, { maxLagMs: input.maxLagMs ?? 500 });
  const reasons: string[] = [];
  const c = align.comparison.correlation;
  if (health.digitalSilence) reasons.push('the capture is digital silence');
  if (c === null) reasons.push('correlation undefined (one signal is silent)');
  else if (c < tol.minCorrelation) reasons.push(`correlation ${c.toFixed(3)} < ${tol.minCorrelation}`);
  const res = align.comparison.residualDb;
  if (res === null) reasons.push('residual undefined (capture is silent)');
  else if (res > tol.maxResidualDb) reasons.push(`residual ${res.toFixed(1)} dB > ${tol.maxResidualDb} dB`);
  if (align.spectrum.comparedBands === 0) reasons.push('no spectral band above the floor');
  else if (align.spectrum.meanAbsDiffDb > tol.maxSpectralDeltaDb) reasons.push(`spectral difference ${align.spectrum.meanAbsDiffDb} dB > ${tol.maxSpectralDeltaDb} dB`);
  if (align.discontinuities.length > tol.maxDiscontinuities) reasons.push(`${align.discontinuities.length} onset timing step(s) larger than ${ONSET_STEP_MS} ms (dropped/inserted samples or late MIDI) > ${tol.maxDiscontinuities}`);
  if (align.onsets.meanAbsErrorMs !== null && align.onsets.meanAbsErrorMs > tol.maxOnsetErrorMs) reasons.push(`mean onset error ${align.onsets.meanAbsErrorMs} ms > ${tol.maxOnsetErrorMs} ms`);
  if (align.onsets.reference > 0 && align.onsets.matched === 0) reasons.push('no onset of the reference was found in the capture');
  if (Math.abs(align.gainDb) > tol.maxLevelDb) reasons.push(`level differs by ${align.gainDb} dB (> ±${tol.maxLevelDb} dB)`);
  if (health.clipRuns > 0) reasons.push(`${health.clipRuns} clipped run(s) in the capture`);
  if (health.dropouts.length > 0) reasons.push(`${health.dropouts.length} dropout(s) in the capture`);
  if (!input.simulated && input.pairingConfidence !== 'probed') reasons.push(`pairing confidence "${input.pairingConfidence}" is below "probed": the input is not proven to be the device`);
  return {
    hil: input.simulated ? 'simulated' : 'device-unvalidated', pass: reasons.length === 0, reasons, align, health, tolerances: tol, pairingConfidence: input.pairingConfidence, validatedOnHardware: false,
    scope: 'This capture against this reference render only, with provisional uncalibrated tolerances. Not a statement about the firmware in general or other units.',
  };
}
