import { describe, expect, it } from 'vitest';
import { ClockFollower, DEFAULT_ROUTE, MIDI, MidiRecorder, applyRoute, describeMidi, learnFromMessage, midiDataLength, midiMsg, readSmf, smfTimeline, writeSmf, type SmfFile } from './midi.ts';

describe('MIDI messages', () => {
  it('describes channel and system messages', () => {
    expect(describeMidi([0x90, 60, 100])).toMatchObject({ kind: 'noteOn', channel: 1, data1: 60, data2: 100, text: 'Note On C4 vel 100' });
    expect(describeMidi([0x93, 60, 0])).toMatchObject({ kind: 'noteOff', channel: 4 });
    expect(describeMidi([0x8f, 61, 5])).toMatchObject({ kind: 'noteOff', channel: 16, text: 'Note Off C#4 vel 5' });
    expect(describeMidi([0xb1, 74, 64])).toMatchObject({ kind: 'cc', channel: 2, text: 'CC 74 = 64' });
    expect(describeMidi([0xc0, 5])).toMatchObject({ kind: 'program', data1: 5, data2: null });
    expect(describeMidi([0xe0, 0, 0x40])).toMatchObject({ kind: 'pitchBend', bend: 0 });
    expect(describeMidi([0xe0, 0x7f, 0x7f]).bend).toBe(8191);
    expect(describeMidi([0xf8]).kind).toBe('clock');
    expect(describeMidi([0xfa]).kind).toBe('start');
    expect(describeMidi([0xfc]).kind).toBe('stop');
    expect(describeMidi([0xf0, 0x7e, 0x7f, 6, 1, 0xf7])).toMatchObject({ kind: 'sysex', channel: null });
    expect(midiDataLength(0x90)).toBe(2); expect(midiDataLength(0xc5)).toBe(1); expect(midiDataLength(0xf8)).toBe(0); expect(midiDataLength(0xf0)).toBe(-1); expect(midiDataLength(0xf2)).toBe(2);
  });
  it('builds messages', () => {
    expect(midiMsg.noteOn(60, 100, 2)).toEqual([0x91, 60, 100]);
    expect(midiMsg.noteOff(60)).toEqual([0x80, 60, 0]);
    expect(midiMsg.cc(1, 127, 16)).toEqual([0xbf, 1, 127]);
    expect(midiMsg.pitchBend(0)).toEqual([0xe0, 0, 64]);
    expect(midiMsg.pitchBend(-8192)).toEqual([0xe0, 0, 0]);
    expect(midiMsg.pitchBend(99999)).toEqual([0xe0, 127, 127]);
    expect(midiMsg.program(3, 10)).toEqual([0xc9, 3]);
  });
  it('routes by enable, channel filter, remap, realtime and sysex switches', () => {
    const note = [0x92, 60, 100];
    expect(applyRoute(note, DEFAULT_ROUTE)).toBe(note);
    expect(applyRoute(note, { ...DEFAULT_ROUTE, enabled: false })).toBeNull();
    expect(applyRoute(note, { ...DEFAULT_ROUTE, channel: 1 })).toBeNull();
    expect(applyRoute(note, { ...DEFAULT_ROUTE, channel: 3 })).toBe(note);
    expect(applyRoute(note, { ...DEFAULT_ROUTE, remapTo: 1 })).toEqual([0x90, 60, 100]);
    expect(applyRoute([0xf8], DEFAULT_ROUTE)).toEqual([0xf8]);
    expect(applyRoute([0xf8], { ...DEFAULT_ROUTE, realtime: false })).toBeNull();
    expect(applyRoute([0xf0, 1, 0xf7], DEFAULT_ROUTE)).toBeNull();
    expect(applyRoute([0xf0, 1, 0xf7], { ...DEFAULT_ROUTE, sysex: true })).toEqual([0xf0, 1, 0xf7]);
    expect(applyRoute([60, 100], DEFAULT_ROUTE)).toBeNull();
  });
  it('learns CC / note / program / bend sources and ignores the rest', () => {
    expect(learnFromMessage([0xb2, 74, 1])).toEqual({ kind: 'cc', channel: 3, number: 74 });
    expect(learnFromMessage([0x90, 36, 90])).toEqual({ kind: 'note', channel: 1, number: 36 });
    expect(learnFromMessage([0xc0, 9])).toEqual({ kind: 'program', channel: 1, number: 9 });
    expect(learnFromMessage([0xe1, 0, 64])).toEqual({ kind: 'pitchBend', channel: 2, number: 0 });
    expect(learnFromMessage([0x80, 36, 0])).toBeNull();
    expect(learnFromMessage([0xf8])).toBeNull();
  });
});

describe('Standard MIDI File', () => {
  const file: SmfFile = {
    format: 1, ppq: 480,
    tracks: [
      [{ tick: 0, meta: 0x51, bytes: Uint8Array.of(0x07, 0xa1, 0x20) }, { tick: 0, meta: 0x58, bytes: Uint8Array.of(4, 2, 24, 8) }, { tick: 1920, meta: 0x51, bytes: Uint8Array.of(0x03, 0xd0, 0x90) }],
      [
        { tick: 0, bytes: Uint8Array.of(0x90, 60, 100) }, { tick: 480, bytes: Uint8Array.of(0x80, 60, 0) },
        { tick: 480, bytes: Uint8Array.of(0xb0, 74, 127) }, { tick: 960, bytes: Uint8Array.of(0xc0, 5) },
        { tick: 200000, bytes: Uint8Array.of(0xe0, 0, 64) }, { tick: 1000, bytes: Uint8Array.of(0xf0, 0x7d, 1, 2, 0xf7) },
      ],
    ],
  };
  it('write -> read round-trips events, order, sysex, meta and long delta times', () => {
    const bytes = writeSmf(file);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('MThd');
    const back = readSmf(bytes);
    expect(back.format).toBe(1);
    expect(back.ppq).toBe(480);
    expect(back.tracks).toHaveLength(2);
    const strip = (t: SmfFile['tracks'][number]) => t.filter((e) => e.meta !== 0x2f).map((e) => ({ tick: e.tick, meta: e.meta, bytes: Array.from(e.bytes) }));
    const sorted = (t: SmfFile['tracks'][number]) => [...t].map((e, i) => ({ e, i })).sort((a, b) => a.e.tick - b.e.tick || a.i - b.i).map((x) => x.e);
    expect(strip(back.tracks[0]!)).toEqual(strip(sorted(file.tracks[0]!)));
    expect(strip(back.tracks[1]!)).toEqual(strip(sorted(file.tracks[1]!)));
    expect(back.tracks[1]!.at(-1)).toMatchObject({ meta: 0x2f });
    // idempotent
    expect(Array.from(writeSmf(back))).toEqual(Array.from(bytes));
  });
  it('converts ticks to seconds through the tempo map', () => {
    const tl = smfTimeline(readSmf(writeSmf(file)));
    expect(tl.tempoChanges.map((t) => Math.round(t.bpm))).toEqual([120, 240]);
    const at = (status: number) => tl.events.find((e) => e.bytes[0] === status)!.seconds;
    expect(at(0x90)).toBe(0);
    expect(at(0x80)).toBeCloseTo(0.5, 6);
    expect(at(0xc0)).toBeCloseTo(1.0, 6);
    // 1920 ticks at 120 bpm = 2 s, the rest at 240 bpm (0.25 s per beat)
    expect(at(0xe0)).toBeCloseTo(2 + ((200000 - 1920) / 480) * 0.25, 4);
    expect(tl.events.map((e) => e.seconds)).toEqual([...tl.events.map((e) => e.seconds)].sort((a, b) => a - b));
  });
  it('reads running status and rejects non-SMF data', () => {
    const raw = Uint8Array.of(
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96,
      0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 17,
      0, 0x90, 60, 100, 96, 62, 100, 96, 60, 0, 0, 62, 0, 0, 0xff, 0x2f, 0,
    );
    const f = readSmf(raw);
    expect(f.tracks[0]!.filter((e) => e.meta === undefined).map((e) => [e.tick, ...e.bytes])).toEqual([[0, 0x90, 60, 100], [96, 0x90, 62, 100], [192, 0x90, 60, 0], [192, 0x90, 62, 0]]);
    expect(() => readSmf(new Uint8Array(20))).toThrow(/not a Standard MIDI File/);
    expect(() => writeSmf({ format: 0, ppq: 0, tracks: [[]] })).toThrow(/ppq/);
  });
  it('MidiRecorder writes what it heard with millisecond timing, minus clock bytes', () => {
    const rec = new MidiRecorder(120, 480);
    rec.push([0x90, 60, 100], 5);            // before start: ignored
    rec.start(1000);
    rec.push([0x90, 60, 100], 1000);
    rec.push([0xf8], 1010);
    rec.push([0x80, 60, 0], 1500);
    rec.stop();
    rec.push([0x90, 61, 1], 2000);           // after stop: ignored
    expect(rec.count).toBe(2);
    expect(rec.durationMs).toBe(500);
    const tl = smfTimeline(readSmf(rec.toBytes()));
    expect(tl.events.map((e) => [+e.seconds.toFixed(3), ...e.bytes])).toEqual([[0, 0x90, 60, 100], [0.5, 0x80, 60, 0]]);
  });
});

describe('ClockFollower', () => {
  it('estimates tempo from 24 PPQN ticks and follows start / stop / continue', () => {
    const f = new ClockFollower();
    expect(f.feed(MIDI.START, 0)).toBeNull();
    expect(f.running).toBe(true);
    const interval = 60000 / (128 * 24);
    let t = 0;
    for (let i = 0; i < 48; i++) { f.feed(MIDI.CLOCK, t); t += interval; }
    expect(f.bpm).toBeCloseTo(128, 3);
    expect(f.ticks).toBe(48);
    f.feed(MIDI.STOP, t);
    expect(f.running).toBe(false);
    f.feed(MIDI.CONTINUE, t);
    expect(f.running).toBe(true);
    // a long gap restarts the estimate instead of averaging it in
    f.feed(MIDI.CLOCK, t + 10_000);
    expect(f.bpm).toBeNull();
  });
});
