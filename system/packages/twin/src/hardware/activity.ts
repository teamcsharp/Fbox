/**
 * What the device did for each note it was sent, read off the capture: MIDI-send-to-audio-onset latency,
 * the level while each note was held and the level in the gaps between notes. Pure.
 *
 * Latency here is the whole observed path: MIDI out of the host, USB, the firmware's reaction, its audio
 * pipeline, USB audio back in, OS and browser buffering — measured on the capture clock through the
 * timeline fit, so it is uncertain by about the fit's residual.
 */
import { detectOnset } from './pairing.ts';

/** One note sent to the device, as capture frames. */
export interface SentNote { note: number; channel: number; velocity: number; onFrame: number; offFrame: number | null }

/** Per-note findings. */
export interface NoteActivity extends SentNote {
  onsetFrame: number | null;
  latencyMs: number | null;
  /** RMS from onset (or on + median latency) to note-off + latency. */
  rmsOn: number | null;
  rmsOnDb: number | null;
}

/** Whole-capture summary. */
export interface ActivitySummary {
  notes: NoteActivity[];
  /** Gaps between notes (from note-off + latency + releaseGuardMs to the next note's on + latency). */
  gaps: Array<{ fromFrame: number; toFrame: number; rms: number; rmsDb: number | null }>;
  latencyMs: { min: number | null; median: number | null; max: number | null; detected: number; of: number };
  rmsOnMedianDb: number | null;
  rmsOffMedianDb: number | null;
  /** rmsOnMedianDb - rmsOffMedianDb. */
  onOffContrastDb: number | null;
  /** Leading silence before the first note (frames 0 .. first on), as the noise floor reference. */
  floorDb: number | null;
}

const db = (v: number): number | null => (v > 0 ? +(20 * Math.log10(v)).toFixed(2) : null);
function rmsOf(x: Float32Array, from: number, to: number): number {
  const a = Math.max(0, Math.floor(from)), b = Math.min(x.length, Math.floor(to));
  if (b <= a) return 0;
  let s = 0;
  for (let i = a; i < b; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / (b - a));
}
function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
}

/** Pair note-on / note-off messages (with capture frames) into notes. */
export function notesFromMessages(messages: ReadonlyArray<{ frame: number; bytes: ArrayLike<number> }>): SentNote[] {
  const open = new Map<string, SentNote>();
  const out: SentNote[] = [];
  for (const m of [...messages].sort((a, b) => a.frame - b.frame)) {
    const s = m.bytes[0] ?? 0, kind = s & 0xf0, ch = (s & 0x0f) + 1, note = m.bytes[1] ?? 0, vel = m.bytes[2] ?? 0;
    const key = `${ch}:${note}`;
    if (kind === 0x90 && vel > 0) {
      const n: SentNote = { note, channel: ch, velocity: vel, onFrame: m.frame, offFrame: null };
      open.set(key, n); out.push(n);
    } else if (kind === 0x80 || (kind === 0x90 && vel === 0)) {
      const n = open.get(key);
      if (n) { n.offFrame = m.frame; open.delete(key); }
    }
  }
  return out;
}

/** Measure each note and the gaps between them. */
export function analyzeActivity(mono: Float32Array, sampleRate: number, notes: readonly SentNote[], opts: { maxLatencyMs?: number; releaseGuardMs?: number; thresholdDb?: number } = {}): ActivitySummary {
  const maxLat = Math.round(((opts.maxLatencyMs ?? 400) * sampleRate) / 1000);
  const guard = Math.round(((opts.releaseGuardMs ?? 150) * sampleRate) / 1000);
  const sorted = [...notes].sort((a, b) => a.onFrame - b.onFrame);
  const acts: NoteActivity[] = sorted.map((n) => {
    // window starts 30 ms before the note: its first 25 ms are the floor the onset must rise 20 dB above
    const from = Math.max(0, Math.floor(n.onFrame - 0.03 * sampleRate));
    const o = detectOnset(mono, sampleRate, { fromFrame: from, toFrame: Math.min(mono.length, n.onFrame + maxLat), thresholdDb: opts.thresholdDb ?? -50, minMs: 3, leadMs: Math.min(25, Math.round(((n.onFrame - from) * 1000) / sampleRate) - 2) });
    const onset = o && o.atFrame >= n.onFrame - 0.002 * sampleRate ? o.atFrame : null;
    return { ...n, onsetFrame: onset, latencyMs: onset === null ? null : +(((onset - n.onFrame) * 1000) / sampleRate).toFixed(2), rmsOn: null, rmsOnDb: null };
  });
  const lats = acts.map((a) => a.latencyMs).filter((v): v is number => v !== null);
  const medLat = median(lats) ?? 0;
  const latFrames = Math.round((medLat * sampleRate) / 1000);
  for (const a of acts) {
    const start = a.onsetFrame ?? a.onFrame + latFrames;
    const end = (a.offFrame ?? a.onFrame + Math.round(0.25 * sampleRate)) + latFrames;
    if (end > start) { a.rmsOn = +rmsOf(mono, start, end).toFixed(6); a.rmsOnDb = db(a.rmsOn); }
  }
  const gaps: ActivitySummary['gaps'] = [];
  for (let i = 0; i + 1 < acts.length; i++) {
    const a = acts[i]!, b = acts[i + 1]!;
    if (a.offFrame === null) continue;
    const from = a.offFrame + latFrames + guard, to = b.onFrame + latFrames;
    if (to - from < Math.round(0.03 * sampleRate)) continue;
    const r = rmsOf(mono, from, to);
    gaps.push({ fromFrame: from, toFrame: to, rms: +r.toFixed(6), rmsDb: db(r) });
  }
  const first = acts[0]?.onFrame ?? mono.length;
  const floor = first > Math.round(0.05 * sampleRate) ? rmsOf(mono, 0, first) : null;
  const onMed = median(acts.map((a) => a.rmsOn).filter((v): v is number => v !== null));
  const offMed = median(gaps.map((g) => g.rms));
  const onDb = onMed !== null ? db(onMed) : null, offDb = offMed !== null ? db(offMed) : null;
  return {
    notes: acts, gaps,
    latencyMs: { min: lats.length ? Math.min(...lats) : null, median: median(lats), max: lats.length ? Math.max(...lats) : null, detected: lats.length, of: acts.length },
    rmsOnMedianDb: onDb, rmsOffMedianDb: offDb,
    onOffContrastDb: onDb !== null ? +((onDb) - (offDb ?? -120)).toFixed(2) : null,
    floorDb: floor !== null ? db(floor) : null,
  };
}
