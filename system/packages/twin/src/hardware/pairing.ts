/**
 * Which audio input belongs to the FM-1 whose MIDI ports we see? Web MIDI ports and audio inputs share no
 * identifier, so pairing is heuristic and every result says so. Evidence, in rising strength:
 *
 *   expectation  the bridge identity family says whether the firmware has a USB audio input at all
 *                (advice, never a filter: every real input is always listed)
 *   named        the input label contains the product / firmware name, a name shared with a MIDI port, or a
 *                known USB id suffix "(vvvv:pppp)"
 *   co-arrived   the input and a MIDI port were plugged in within HOTPLUG_WINDOW_MS of each other
 *   probed       the operator triggered a probe (one note out, onset detected on this input)
 *
 * `isFm1` is true only for a known VID:PID in the label (4c4a:c755 M-VAVE, 1209:0001 felucca-bsp) or a
 * successful probe; otherwise null. 1209:0001 is a shared open-source test id (hugelton felucca-bsp
 * chip/usb.c:13-15), so a label match alone gives `named`, never `probed`.
 */

/** How strongly an input is tied to the device. */
export type PairingConfidence = 'unknown' | 'named' | 'co-arrived' | 'probed';
/** What the pairing looks at. */
export interface PairingInput {
  audioInputs: ReadonlyArray<{ deviceId: string; label: string; groupId?: string }>;
  midiPorts: ReadonlyArray<{ id: string; name: string; manufacturer?: string; type: 'input' | 'output' }>;
  identity?: { family: string; product: string | null; identityText: string | null } | null;
  hotplug?: ReadonlyArray<{ kind: 'audio' | 'midi'; id: string; atMs: number; event: 'added' | 'removed' }>;
  probe?: { audioDeviceId: string; onsetDetected: boolean; latencyMs: number | null } | null;
}
/** One ranked audio input. */
export interface PairingCandidate { audioDeviceId: string; label: string; score: number; confidence: PairingConfidence; isFm1: boolean | null; evidence: string[] }
/** Ranked inputs, the best one, and the expectation from the firmware family. */
export interface PairingResult { candidates: PairingCandidate[]; best: PairingCandidate | null; expectation: 'audio-input-expected' | 'no-audio-input-expected' | 'unknown'; note: string }

/** Audio input and MIDI port arrivals closer than this count as one device being plugged in. */
export const HOTPLUG_WINDOW_MS = 3000;

/** USB ids that identify an FM-1 in a device label (Chromium appends "(vvvv:pppp)" to USB device labels). */
export const FM1_USB_IDS: ReadonlyArray<{ id: string; meaning: string }> = [
  { id: '4c4a:c755', meaning: 'M-VAVE FM-1 (stock / FM1 Open)' },
  { id: '1209:0001', meaning: 'felucca-bsp firmwares (Felucca, SLOOP, …); a shared pid.codes test id' },
];
/** Names firmwares give their USB interfaces (stock "FM-1 Audio", felucca-bsp default "Felucca"). */
export const FM1_NAME_TOKENS: readonly string[] = ['fm-1', 'fm1', 'felucca', 'sloop', 'dinghy', 'orbit', 'skiff', 'melodee', 'm-vave', 'mvave'];

/** Browser alias entries ("default", "communications") that duplicate a real device. */
export function isAliasDevice(deviceId: string): boolean {
  return deviceId === 'default' || deviceId === 'communications' || deviceId === '';
}

const norm = (s: string): string => s.toLowerCase();
/** Distinctive words of a port/device name (drops OS decoration such as "Line", "Microphone", "MIDIIN2", indices). */
function tokens(name: string): string[] {
  return norm(name).replace(/\([0-9a-f]{4}:[0-9a-f]{4}\)/g, ' ').split(/[^a-z0-9-]+/).map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !['line', 'microphone', 'mic', 'input', 'output', 'audio', 'midi', 'midiin', 'midiout', 'usb', 'device', 'port', 'in', 'out', 'speakers', 'digital', 'analogue', 'analog'].includes(t) && !/^midi(in|out)\d*$/.test(t));
}

/** Rank the audio inputs. */
export function scorePairing(input: PairingInput): PairingResult {
  const family = input.identity?.family ?? null;
  const expectation: PairingResult['expectation'] = family === 'stock' ? 'no-audio-input-expected' : family === 'felucca-family' || family === 'fm1-open' ? 'audio-input-expected' : 'unknown';
  const product = input.identity?.product ? norm(input.identity.product) : null;
  const midiTokens = new Set<string>();
  for (const p of input.midiPorts) for (const t of tokens(p.name)) midiTokens.add(t);
  const candidates: PairingCandidate[] = [];
  for (const a of input.audioInputs) {
    if (isAliasDevice(a.deviceId)) continue;
    const label = a.label ?? '';
    const l = norm(label);
    const evidence: string[] = [];
    let score = 0, confidence: PairingConfidence = 'unknown', isFm1: boolean | null = null;
    const usb = /\(([0-9a-f]{4}:[0-9a-f]{4})\)/.exec(l)?.[1] ?? null;
    const knownUsb = usb ? FM1_USB_IDS.find((u) => u.id === usb) : undefined;
    if (knownUsb) { score += 40; confidence = 'named'; isFm1 = true; evidence.push(`label carries USB id ${usb} (${knownUsb.meaning})`); }
    const nameHit = FM1_NAME_TOKENS.find((t) => l.includes(t)) ?? (product && l.includes(product) ? product : undefined);
    if (nameHit) { score += 30; confidence = 'named'; evidence.push(`label contains "${nameHit}"`); }
    const shared = tokens(label).filter((t) => midiTokens.has(t));
    if (shared.length) { score += 20; confidence = 'named'; evidence.push(`label shares "${shared.join(', ')}" with a MIDI port name`); }
    if (input.hotplug?.length) {
      const arrivals = input.hotplug.filter((h) => h.event === 'added');
      const mine = arrivals.find((h) => h.kind === 'audio' && h.id === a.deviceId);
      const midi = mine ? arrivals.find((h) => h.kind === 'midi' && Math.abs(h.atMs - mine.atMs) <= HOTPLUG_WINDOW_MS) : undefined;
      if (mine && midi) { score += 25; confidence = 'co-arrived'; evidence.push(`arrived ${Math.round(Math.abs(midi.atMs - mine.atMs))} ms from MIDI port ${midi.id}`); }
    }
    if (input.probe && input.probe.audioDeviceId === a.deviceId) {
      if (input.probe.onsetDetected) { score += 100; confidence = 'probed'; isFm1 = true; evidence.push(`probe: a note sent to the device was heard on this input${input.probe.latencyMs !== null ? ` after ${Math.round(input.probe.latencyMs)} ms` : ''}`); }
      else { score -= 50; evidence.push('probe: a note sent to the device was NOT heard on this input'); }
    }
    if (!label) evidence.push('label hidden (no media permission yet)');
    if (!evidence.length) evidence.push('no evidence links this input to the device');
    candidates.push({ audioDeviceId: a.deviceId, label, score, confidence, isFm1, evidence });
  }
  candidates.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  const best = candidates.length && candidates[0]!.score > 0 ? candidates[0]! : null;
  const note = [
    'Pairing is heuristic: Web MIDI ports and audio inputs share no identifier.',
    expectation === 'no-audio-input-expected' ? 'The identified firmware family (stock) is not known to expose a USB audio input; every input is still listed (V15/V16 were never examined).' : expectation === 'audio-input-expected' ? 'The identified firmware family exposes a USB audio input.' : 'Firmware family unknown: no expectation about a USB audio input.',
    best ? `Best match: "${best.label}" (${best.confidence}).` : 'No input carries evidence of being the device; probe one, or choose it by hand.',
  ].join(' ');
  return { candidates, best, expectation, note };
}

/**
 * First onset in a mono signal: the first point where the 1 ms RMS envelope rises above
 * max(thresholdDb, noise floor + 20 dB) and stays there for `minMs`. The noise floor is the median envelope of
 * the window's first blocks, so the window must start before the stimulus. Null when there is none.
 */
export function detectOnset(mono: Float32Array, sampleRate: number, opts: { thresholdDb?: number; minMs?: number; fromFrame?: number; toFrame?: number; leadMs?: number } = {}): { atFrame: number } | null {
  const hop = Math.max(1, Math.round(sampleRate / 1000));
  const from = Math.max(0, Math.floor(opts.fromFrame ?? 0)), to = Math.min(mono.length, Math.floor(opts.toFrame ?? mono.length));
  const blocks = Math.floor((to - from) / hop);
  if (blocks < 2) return null;
  const env = new Float64Array(blocks);
  for (let b = 0; b < blocks; b++) {
    let s = 0;
    const o = from + b * hop;
    for (let i = 0; i < hop; i++) { const v = mono[o + i]!; s += v * v; }
    env[b] = Math.sqrt(s / hop);
  }
  // noise floor: the median envelope of the window's lead-in (callers start the window before the stimulus)
  const lead = Math.max(3, Math.min(blocks - 1, opts.leadMs !== undefined ? Math.round(opts.leadMs) : Math.min(50, Math.floor(blocks / 10))));
  const sorted = Array.from(env.subarray(0, lead)).sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length / 2)]!;
  const floorDb = floor > 1e-9 ? 20 * Math.log10(floor) : -180;
  const thrDb = Math.max(opts.thresholdDb ?? -50, floorDb + 20);
  const thr = Math.pow(10, thrDb / 20);
  const need = Math.max(1, Math.round(opts.minMs ?? 5));
  for (let b = 0; b + need <= blocks; b++) {
    if (env[b]! < thr) continue;
    let ok = true;
    for (let k = 1; k < need; k++) if (env[b + k]! < thr) { ok = false; break; }
    if (!ok) continue;
    // refine inside the block: first sample above the threshold amplitude
    const o = from + b * hop;
    let at = o;
    for (let i = Math.max(from, o - hop); i < o + hop; i++) { const v = mono[i]!; if ((v < 0 ? -v : v) >= thr) { at = i; break; } }
    return { atFrame: at };
  }
  return null;
}
