/**
 * Pure core of the capture path (device-io-design §9: T-C1 ring, T-C2 state, T-C3 midifilter, T-C4 health,
 * T-C5 drift + timeline, T-C7 pairing) plus the per-note activity analysis.
 */
import { describe, expect, it } from 'vitest';
import { analyzeActivity, notesFromMessages } from './activity.ts';
import { ClockDriftEstimator, driftFromLags } from './drift.ts';
import { analyzeHealth } from './health.ts';
import { buildManifest } from './manifest.ts';
import { OutgoingMidiGuard, checkOutgoingMidi } from './midifilter.ts';
import { detectOnset, isAliasDevice, scorePairing } from './pairing.ts';
import { chunkBytes, finaliseRecording } from './recorder.ts';
import { RING, attachCaptureRing, createCaptureRing, ringAvailable, ringBytes, ringDrain, ringWrite } from './ring.ts';
import { STALL_MS, initialCapture, reduceCapture, type CaptureEvent, type CaptureSnapshot } from './state.ts';
import { fitTimeline, frameAt } from './timeline.ts';

const planar = (frames: number, start: number, ch = 2): Float32Array[] => Array.from({ length: ch }, (_, c) => Float32Array.from({ length: frames }, (_, i) => (start + i) * (c ? -1 : 1)));

describe('T-C1 ring', () => {
  it('rounds the capacity up to a power of two and maps an existing buffer', () => {
    const ring = createCaptureRing(1000, 2, false);
    expect(ring.capacityFrames).toBe(1024);
    expect(ring.shared).toBe(false);
    expect(ringBytes(1000, 2)).toBe(RING.WORDS * 4 + 1024 * 2 * 4);
    const again = attachCaptureRing(ring.header.buffer);
    expect(again.capacityFrames).toBe(1024);
    expect(again.channels).toBe(2);
    expect(() => attachCaptureRing(new ArrayBuffer(64))).toThrow(/bad header/);
  });

  it('is shared when SharedArrayBuffer exists', () => {
    expect(createCaptureRing(256, 2).shared).toBe(true);
  });

  it('wraps, interleaves, drops NEW frames when full and counts them', () => {
    const ring = createCaptureRing(256, 2, false);
    expect(ringWrite(ring, planar(200, 0), 200)).toBe(200);
    const out = new Float32Array(2 * 150);
    let d = ringDrain(ring, out);
    expect(d.frames).toBe(150);
    expect(out[2 * 149]).toBe(149);
    expect(out[2 * 149 + 1]).toBe(-149);
    // 50 waiting; write 300 more: only 206 fit, 94 are dropped (the newest)
    expect(ringWrite(ring, planar(300, 200), 300)).toBe(206);
    expect(ringAvailable(ring)).toBe(256);
    const all = new Float32Array(2 * 512);
    d = ringDrain(ring, all);
    expect(d.frames).toBe(256);
    expect(d.overrunFrames).toBe(94);
    expect(d.totalWritten).toBe(406);
    // continuous across the wrap: 150..405
    for (let i = 0; i < 256; i++) expect(all[2 * i]).toBe(150 + i);
  });

  it('copies a mono input to every channel', () => {
    const ring = createCaptureRing(128, 2, false);
    ringWrite(ring, [Float32Array.of(0.5, 0.25)], 2);
    const out = new Float32Array(4);
    ringDrain(ring, out);
    expect(Array.from(out)).toEqual([0.5, 0.5, 0.25, 0.25]);
  });

  it('keeps working when the free-running counters wrap past 2^32', () => {
    const ring = createCaptureRing(128, 1, false);
    const start = 0xffffff00;
    ring.header[RING.WRITE] = start | 0; ring.header[RING.READ] = start | 0;
    for (let k = 0; k < 6; k++) {
      expect(ringWrite(ring, [Float32Array.from({ length: 100 }, (_, i) => k * 100 + i)], 100)).toBe(100);
      const out = new Float32Array(100);
      const d = ringDrain(ring, out);
      expect(d.frames).toBe(100);
      expect(out[0]).toBe(k * 100);
      expect(out[99]).toBe(k * 100 + 99);
    }
    expect((ring.header[RING.WRITE]! >>> 0)).toBe((start + 600) >>> 0);
  });
});

describe('T-C2 state machine', () => {
  const run = (events: CaptureEvent[], s: CaptureSnapshot = initialCapture()) => events.reduce(reduceCapture, s);
  it('walks the happy path and ignores events that do not apply', () => {
    let s = run([{ type: 'enumerate' }, { type: 'enumerated', audioInputs: 2, midiPorts: 2 }]);
    expect(s.state).toBe('pairing');
    s = run([{ type: 'open' }, { type: 'opened' }], s);
    expect(s.state).toBe('armed');
    expect(reduceCapture(s, { type: 'stopped' })).toBe(s);           // not applicable: unchanged
    s = run([{ type: 'record', nowMs: 0 }, { type: 'frames', frames: 441, overrunFrames: 0, nowMs: 10 }, { type: 'frames', frames: 441, overrunFrames: 0, nowMs: 20 }], s);
    expect(s.state).toBe('recording');
    expect(s.framesCaptured).toBe(882);
    s = run([{ type: 'stop' }, { type: 'stopped' }], s);
    expect(s.state).toBe('done');
    expect(run([{ type: 'reset' }], s)).toEqual(initialCapture());
  });

  it('fails with no_input when no audio input exists, and on fail events with the code', () => {
    expect(run([{ type: 'enumerate' }, { type: 'enumerated', audioInputs: 0, midiPorts: 2 }]).failure?.code).toBe('no_input');
    const s = run([{ type: 'open' }, { type: 'fail', code: 'permission_denied', message: 'denied', hint: 'grant it' }]);
    expect(s).toMatchObject({ state: 'failed', failure: { code: 'permission_denied', hint: 'grant it' } });
  });

  it(`adds "stalled" once after ${STALL_MS} ms without audio while recording, and clears on new frames`, () => {
    let s = run([{ type: 'open' }, { type: 'opened' }, { type: 'record', nowMs: 1000 }, { type: 'frames', frames: 100, overrunFrames: 0, nowMs: 1010 }]);
    s = run([{ type: 'tick', nowMs: 1010 + STALL_MS }], s);
    expect(s.stalled).toBe(false);
    s = run([{ type: 'tick', nowMs: 1011 + STALL_MS }, { type: 'tick', nowMs: 1900 }], s);
    expect(s.stalled).toBe(true);
    expect(s.stalls).toBe(1);
    expect(s.warnings.filter((w) => w.code === 'stalled')).toHaveLength(1);
    s = run([{ type: 'frames', frames: 10, overrunFrames: 0, nowMs: 2000 }], s);
    expect(s.stalled).toBe(false);
  });

  it('reports overruns as a warning', () => {
    const s = run([{ type: 'open' }, { type: 'opened' }, { type: 'record' }, { type: 'frames', frames: 10, overrunFrames: 5, nowMs: 1 }]);
    expect(s.overrunFrames).toBe(5);
    expect(s.warnings[0]!.code).toBe('overrun');
  });

  it('a device lost while recording finalises with lostAtFrame instead of truncating silently', () => {
    let s = run([{ type: 'open' }, { type: 'opened' }, { type: 'record' }, { type: 'frames', frames: 12345, overrunFrames: 0, nowMs: 1 }]);
    s = reduceCapture(s, { type: 'lost', reason: 'unplugged' });
    expect(s.state).toBe('stopping');
    expect(s.lostAtFrame).toBe(12345);
    expect(s.warnings.map((w) => w.code)).toContain('device_lost_during_recording');
    const rec = finaliseRecording({ wav: new Uint8Array(8), smf: new Uint8Array(4), frames: 12345, midiEvents: 0 }, 44100, s);
    expect(rec.notes[0]).toMatch(/device lost at frame 12345/);
    expect(rec.lostAtFrame).toBe(12345);
    expect(reduceCapture(run([{ type: 'open' }, { type: 'opened' }]), { type: 'lost', reason: 'x' }).state).toBe('lost');
  });

  it('no_usb_audio_expected is a warning and never blocks open', () => {
    let s = run([{ type: 'enumerate' }, { type: 'enumerated', audioInputs: 1, midiPorts: 2 }, { type: 'warn', warning: { code: 'no_usb_audio_expected', message: 'stock', atFrame: null } }]);
    s = run([{ type: 'open' }, { type: 'opened' }], s);
    expect(s.state).toBe('armed');
    expect(s.warnings[0]!.code).toBe('no_usb_audio_expected');
  });
});

describe('T-C3 outgoing MIDI allowlist', () => {
  it('accepts every channel-voice status with its exact length', () => {
    for (let hi = 0x80; hi <= 0xe0; hi += 0x10) {
      for (const ch of [0, 9, 15]) {
        const s = hi | ch;
        const len = hi === 0xc0 || hi === 0xd0 ? 2 : 3;
        expect(checkOutgoingMidi([s, 60, 100].slice(0, len)), s.toString(16)).toEqual({ ok: true });
        expect(checkOutgoingMidi([s, 60, 100, 1].slice(0, len + 1)).ok).toBe(false);
        expect(checkOutgoingMidi([s, 60, 100].slice(0, len - 1)).ok).toBe(false);
      }
    }
  });

  it('refuses the update trigger, the soft key, a 00 59 frame (cmd 0x21), system messages, running status, two messages, high data bytes', () => {
    const cases: [number[], string][] = [
      [[0xf0, 0x22, 0x24, 0x35, 0x7f, 0xf7], 'sysex'],
      [[0xf0, 0x22, 0x24, 0x35, 0x7d, 0xf7], 'sysex'],
      [[0xf0, 0x00, 0x32, 0x42, 0x00, 0x00, 0x00, 0x40, 0x7f, 0xf7], 'sysex'],      // an encoded 00 59 frame
      [[0xf7], 'sysex'],
      [[0xf1, 1], 'system-common'], [[0xf2, 1, 2], 'system-common'], [[0xf3, 1], 'system-common'], [[0xf6], 'system-common'],
      [[0x3c, 0x64], 'bad-status'],                                                   // running status
      [[0x90, 60, 100, 0x80, 60, 0], 'too-long'],                                     // two messages
      [[0x90, 0x80, 100], 'bad-data'], [[0x90, 60, 0xff], 'bad-data'],
      [[], 'empty'], [[0xf8], 'realtime'], [[0xff], 'realtime'],
    ];
    for (const [bytes, reason] of cases) expect(checkOutgoingMidi(bytes), bytes.map((b) => b.toString(16)).join(' ')).toEqual({ ok: false, reason });
  });

  it('allows F8 FA FB FC only with the realtime option, and counts', () => {
    for (const b of [0xf8, 0xfa, 0xfb, 0xfc]) expect(checkOutgoingMidi([b], { realtime: true }).ok).toBe(true);
    expect(checkOutgoingMidi([0xfe], { realtime: true }).ok).toBe(false);
    const g = new OutgoingMidiGuard();
    expect(g.allow([0x90, 60, 1])).toBe(true);
    for (let i = 0; i < 10; i++) expect(g.allow([0xf0, 0x22, 0x24, 0x35, 0x7f, 0xf7])).toBe(false);
    expect(g.sent).toBe(1);
    expect(g.refused).toBe(10);
    expect(g.refusals).toHaveLength(8);
    expect(g.refusals[0]).toEqual({ reason: 'sysex', firstBytes: [0xf0, 0x22, 0x24, 0x35, 0x7f, 0xf7] });
  });
});

describe('T-C4 health', () => {
  const sr = 44100;
  const tone = (n: number, amp = 0.5) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(i * 0.1));
  it('measures DC, clip runs, identical channels and the 16-bit grid', () => {
    const l = tone(sr).map((v) => v + 0.1);
    const h = analyzeHealth(l, l.slice(), sr);
    expect(h.dcOffset[0]).toBeCloseTo(0.1, 2);
    expect(h.channelsIdentical).toBe(true);
    expect(h.notes.join(' ')).toMatch(/DC offset/);
    const c = tone(1000, 0.2); c.fill(1, 100, 110); c.fill(-1, 500, 502);
    expect(analyzeHealth(c, null, sr).clipRuns).toBe(1);
    const grid = Float32Array.from({ length: 1000 }, (_, i) => Math.round(Math.sin(i) * 10000) / 32768);
    expect(analyzeHealth(grid, grid, sr).sixteenBitGrid).toBe(true);
    expect(analyzeHealth(tone(1000), null, sr).sixteenBitGrid).toBe(false);
  });
  it('recognises digital silence and dropouts inside a signal', () => {
    expect(analyzeHealth(new Float32Array(1000), new Float32Array(1000), sr).digitalSilence).toBe(true);
    const x = tone(4000); x.fill(0, 1000, 1200); x.fill(0, 2000, 2030);
    const h = analyzeHealth(x, x.slice(), sr);
    expect(h.dropouts).toEqual([{ atFrame: 1000, frames: 200 }]);
    // leading zeros are not a dropout
    const y = tone(2000); y.fill(0, 0, 500);
    expect(analyzeHealth(y, null, sr).dropouts).toEqual([]);
  });
});

describe('T-C5 drift and timeline', () => {
  const sr = 44100;
  it('recovers +400 ppm from 40 s of jittered lags; a 32-frame step is a discontinuity, not drift', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
    const lags = Array.from({ length: 40 }, (_, k) => ({ atSeconds: k + 0.5, lagFrames: Math.round(1000 - 400e-6 * sr * (k + 0.5) + rnd() * 2) }));
    const d = driftFromLags(lags, sr, 'device-vs-reference');
    expect(d.ppm!).toBeGreaterThan(390);
    expect(d.ppm!).toBeLessThan(410);
    expect(d.confidence).toBe('usable');
    expect(d.discontinuities).toEqual([]);
    expect(d.effectiveRate!).toBeCloseTo(44117.6, 0);
    const stepped = lags.map((p) => (p.atSeconds > 20 ? { ...p, lagFrames: p.lagFrames + 32 } : p));
    const d2 = driftFromLags(stepped, sr, 'device-vs-reference');
    expect(d2.discontinuities).toHaveLength(1);
    expect(d2.discontinuities[0]!.jumpFrames).toBeGreaterThanOrEqual(30);
    expect(d2.ppm!).toBeGreaterThan(390);
    expect(d2.ppm!).toBeLessThan(410);
    expect(driftFromLags(lags.slice(0, 5), sr, 'midi-vs-audio').confidence).toBe('low');
    expect(driftFromLags(lags.slice(0, 2), sr, 'midi-vs-audio').ppm).toBeNull();
  });

  it('context-vs-wall says it is not the device clock', () => {
    const e = new ClockDriftEstimator(sr);
    for (let k = 0; k <= 100; k++) e.push(k * 20 + (k % 3), Math.round(k * 20 * 44.1 * (1 + 100e-6)));
    const d = e.estimate();
    expect(d.kind).toBe('context-vs-wall');
    expect(d.meaning).toMatch(/NOT the device clock/);
    expect(d.ppm!).toBeGreaterThan(-200);
    expect(d.ppm!).toBeLessThan(400);
    expect(d.confidence).toBe('low');
  });

  it('fits MIDI time to capture frames with a residual', () => {
    const anchors = Array.from({ length: 200 }, (_, k) => ({ timeMs: 5000 + k * 20 + (k % 4) * 0.7, frame: Math.round(k * 20 * 44.1) }));
    const fit = fitTimeline(anchors)!;
    expect(fit.framesPerMs).toBeCloseTo(44.1, 1);
    expect(fit.residualMsMax).toBeLessThan(2);
    expect(frameAt(fit, 5000 + 1000)).toBeGreaterThan(44100 - 100);
    expect(frameAt(fit, 5000 + 1000)).toBeLessThan(44100 + 100);
    expect(fitTimeline([{ timeMs: 1, frame: 1 }])).toBeNull();
  });
});

describe('T-C7 pairing', () => {
  const midi = [{ id: 'mi', name: '3 - Felucca [1]', type: 'input' as const }, { id: 'mo', name: '3 - Felucca [1]', type: 'output' as const }];
  // label table: examples of what Chromium shows on Windows (UNMEASURED except the "Felucca" line, seen on this machine's Device Manager)
  const inputs = [
    { deviceId: 'default', label: 'Default - Line (3- Felucca)' },
    { deviceId: 'communications', label: 'Communications - Line (3- Felucca)' },
    { deviceId: 'a1', label: 'Line (3- Felucca) (1209:0001)' },
    { deviceId: 'a2', label: 'Microphone (2- Arctis Nova Pro Wireless) (1038:2202)' },
    { deviceId: 'a3', label: 'Analogue 1/2 (2- Audient iD14)' },
  ];
  it('ranks the FM-1 input first, skips alias devices, and isFm1 needs a known USB id or a probe', () => {
    const r = scorePairing({ audioInputs: inputs, midiPorts: midi });
    expect(r.candidates.map((c) => c.audioDeviceId)).not.toContain('default');
    expect(isAliasDevice('communications')).toBe(true);
    expect(r.best!.audioDeviceId).toBe('a1');
    expect(r.best!.confidence).toBe('named');
    expect(r.best!.isFm1).toBe(true);
    const noId = scorePairing({ audioInputs: [{ deviceId: 'x', label: 'Line (3- Felucca)' }], midiPorts: midi });
    expect(noId.best!.isFm1).toBeNull();
    expect(noId.best!.evidence.join(' ')).toMatch(/shares "felucca"/);
    expect(r.candidates.find((c) => c.audioDeviceId === 'a2')!.isFm1).toBeNull();
    expect(r.note).toMatch(/heuristic/);
  });
  it('stock identity gives no-audio-input-expected yet lists every input; a probe proves an input', () => {
    const r = scorePairing({ audioInputs: inputs, midiPorts: midi, identity: { family: 'stock', product: 'FM-1', identityText: 'FM-1_015' } });
    expect(r.expectation).toBe('no-audio-input-expected');
    expect(r.candidates).toHaveLength(3);
    const p = scorePairing({ audioInputs: inputs, midiPorts: midi, probe: { audioDeviceId: 'a3', onsetDetected: true, latencyMs: 12 } });
    expect(p.best!.audioDeviceId).toBe('a3');
    expect(p.best!.confidence).toBe('probed');
    expect(p.best!.isFm1).toBe(true);
    const co = scorePairing({ audioInputs: [{ deviceId: 'q', label: 'USB Audio' }], midiPorts: [{ id: 'm', name: 'Port', type: 'input' }], hotplug: [{ kind: 'audio', id: 'q', atMs: 1000, event: 'added' }, { kind: 'midi', id: 'm', atMs: 2500, event: 'added' }] });
    expect(co.best!.confidence).toBe('co-arrived');
  });
  it('detectOnset finds the start of a burst above the floor', () => {
    const sr = 44100, x = new Float32Array(sr);
    let s = 3;
    for (let i = 0; i < x.length; i++) { s = (s * 16807) % 2147483647; x[i] = (s / 2147483647 - 0.5) * 1e-4; }
    for (let i = 20000; i < 30000; i++) x[i] = x[i]! + 0.3 * Math.sin(i * 0.05);
    const o = detectOnset(x, sr)!;
    expect(Math.abs(o.atFrame - 20000)).toBeLessThan(60);
    expect(detectOnset(new Float32Array(sr), sr)).toBeNull();
  });
});

describe('activity, recorder, manifest', () => {
  it('pairs notes and measures latency and RMS on notes vs gaps', () => {
    const sr = 44100, lat = Math.round(0.012 * sr);
    const msgs = [0, 1, 2].flatMap((k) => [{ frame: 22050 + k * 44100, bytes: [0x90, 60 + k, 100] }, { frame: 22050 + k * 44100 + 17640, bytes: [0x80, 60 + k, 0] }]);
    const notes = notesFromMessages(msgs);
    expect(notes).toHaveLength(3);
    const x = new Float32Array(4 * sr);
    for (const n of notes) for (let i = n.onFrame + lat; i < n.offFrame! + lat; i++) x[i] = 0.25 * Math.sin(i * 0.06);
    const a = analyzeActivity(x, sr, notes);
    expect(a.latencyMs.detected).toBe(3);
    expect(a.latencyMs.median!).toBeGreaterThan(10);
    expect(a.latencyMs.median!).toBeLessThan(14);
    expect(a.rmsOnMedianDb!).toBeGreaterThan(-20);
    expect(a.gaps).toHaveLength(2);
    expect(a.rmsOffMedianDb).toBeNull();                 // exact silence between notes
    expect(a.onOffContrastDb!).toBeGreaterThan(90);
  });
  it('chunks bytes and stamps manifests', () => {
    expect(chunkBytes(new Uint8Array(10), 4).map((c) => c.length)).toEqual([4, 4, 2]);
    expect(chunkBytes(new Uint8Array(0))).toHaveLength(1);
    expect(() => buildManifest({ source: 'simulated', simulated: false } as never)).toThrow(/simulated/);
  });
});
