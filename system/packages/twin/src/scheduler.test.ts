import { describe, expect, it } from 'vitest';
import { FakeSession } from './fake-session.ts';
import { MIDI, readSmf, smfTimeline, writeSmf } from './midi.ts';
import { EventQueue, Musician, SessionRunner, packMidi, renderOffline, scheduleScript } from './scheduler.ts';
import { EV_MIDI, EV_POT, EV_PRESS, EV_TURN, controlIndex } from './session.ts';

const SR = 44100;

describe('EventQueue', () => {
  it('pops in frame order, stable for equal frames, and counts drops when full', () => {
    const q = new EventQueue(8);
    const frames = [50, 10, 30, 10, 10, 70, 0, 30];
    frames.forEach((f, i) => expect(q.push(f, 1, i, 0)).toBe(true));
    expect(q.push(5, 1, 99, 0)).toBe(false);
    expect(q.dropped).toBe(1);
    const out: [number, number][] = [];
    while (q.pop()) out.push([q.frame, q.a]);
    expect(out).toEqual([[0, 6], [10, 1], [10, 3], [10, 4], [30, 2], [30, 7], [50, 0], [70, 5]]);
    expect(q.peekFrame()).toBe(Infinity);
    expect(q.pop()).toBe(false);
  });
  it('stays ordered under a pseudo-random load', () => {
    const q = new EventQueue(2048);
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < 2000; i++) q.push(Math.floor(rnd() * 500), 1, i, 0);
    let last = -1, lastSeq = -1, n = 0;
    while (q.pop()) {
      expect(q.frame).toBeGreaterThanOrEqual(last);
      if (q.frame === last) expect(q.a).toBeGreaterThan(lastSeq);
      last = q.frame; lastSeq = q.a; n++;
    }
    expect(n).toBe(2000);
  });
});

describe('SessionRunner', () => {
  it('applies events at their exact frame by splitting the render', () => {
    const s = new FakeSession();
    const r = new SessionRunner(s);
    r.schedule(0, EV_MIDI, packMidi([0x90, 60, 100]), 3);
    r.schedule(100, EV_MIDI, packMidi([0x80, 60, 0]), 3);
    r.schedule(300, EV_PRESS, 3, 1);
    r.schedule(300, EV_PRESS, 3, 0);
    r.schedule(1000, EV_TURN, 41, -2);
    const l = new Float32Array(1280), rr = new Float32Array(1280);
    for (let o = 0; o < 1280; o += 128) r.process(l, rr, 128, o);
    expect(s.events().map((e) => [e.frame, e.kind, e.b])).toEqual([[0, EV_MIDI, 3], [100, EV_MIDI, 3], [300, EV_PRESS, 1], [300, EV_PRESS, 0], [1000, EV_TURN, -2]]);
    // the audio shows the note exactly from frame 0 up to (not including) frame 100
    expect(l[0]).toBeCloseTo(0.5, 6);
    expect(l[99]).toBeCloseTo(0.5 + 99 / 4000, 6);
    expect(l[100]).toBeCloseTo(100 / 4000, 6);
    expect(rr[100]).toBeCloseTo(-100 / 4000, 6);
    expect(r.frame).toBe(1280);
    expect(s.frames).toBe(1280);
    expect(r.late).toBe(0);
  });
  it('applies late events immediately and counts them; scheduleIn is relative to now', () => {
    const s = new FakeSession();
    const r = new SessionRunner(s);
    r.run(1000);
    r.schedule(10, EV_POT, 48, 512);
    r.scheduleIn(24, EV_PRESS, 0, 1);
    r.run(128);
    expect(r.late).toBe(1);
    expect(s.events().map((e) => e.frame)).toEqual([1000, 1024]);
  });
  it('runs scripts: taps, turns, pot positions and MIDI at millisecond times', () => {
    const s = new FakeSession();
    const r = new SessionRunner(s);
    r.run(441);
    const { endFrame, events } = scheduleScript(r, [
      { atMs: 0, control: 'button.HOME' },                                  // default action: tap, 80 ms
      { atMs: 10, control: 'encoder.2', action: 'turn', value: 3 },
      { atMs: 20, control: 'pot.MASTER', action: 'set', value: 0.5 },
      { atMs: 30, midi: [0x90, 60, 100] },
      { atMs: 40, midi: [0xf0, 1, 2, 3, 4, 0xf7] },                         // sysex: split, same frame, in order
      { atMs: 100, control: 'key.07', action: 'press' },
    ]);
    expect(events).toBe(6);
    expect(endFrame).toBe(441 + 4410);
    renderOffline(r, 8820);
    const ev = s.events();
    const at = (ms: number) => 441 + Math.round(ms * 44.1);
    expect(ev.map((e) => e.frame)).toEqual([at(0), at(10), at(20), at(30), at(40), at(40), at(80), at(100)]);
    expect(ev[0]).toMatchObject({ kind: EV_PRESS, a: controlIndex(s, 'button.HOME'), b: 1 });
    expect(ev[6]).toMatchObject({ kind: EV_PRESS, a: controlIndex(s, 'button.HOME'), b: 0 });
    expect(ev[1]).toMatchObject({ kind: EV_TURN, b: 3 });
    expect(ev[2]).toMatchObject({ kind: EV_POT, b: 512 });
    expect([ev[4]!.a, ev[4]!.b, ev[5]!.a, ev[5]!.b]).toEqual([packMidi([0xf0, 1, 2]), 3, packMidi([3, 4, 0xf7]), 3]);
    expect(() => scheduleScript(r, [{ atMs: 0 }])).toThrow(/needs "control" or "midi"/);
    expect(() => scheduleScript(r, [{ atMs: 0, control: 'button.NOPE' }])).toThrow(/Unknown control/);
    expect(() => scheduleScript(r, [{ atMs: -1, control: 'button.HOME' }])).toThrow(/atMs/);
    expect(() => scheduleScript(r, [{ atMs: 0, control: 'pot.MASTER', action: 'turn' }])).toThrow(/cannot be turned/);
  });
  it('renders identically whatever the block size (events are block-size independent)', () => {
    const render = (block: number): number[] => {
      const s = new FakeSession();
      const r = new SessionRunner(s);
      scheduleScript(r, [{ atMs: 1, midi: [0x90, 60, 1] }, { atMs: 7.3, midi: [0x80, 60, 0] }, { atMs: 9, midi: [0x90, 62, 1] }]);
      const l = new Float32Array(1024), rr = new Float32Array(1024);
      for (let o = 0; o < 1024; o += block) r.process(l, rr, Math.min(block, 1024 - o), o);
      return Array.from(l);
    };
    expect(render(64)).toEqual(render(128));
    expect(render(1024)).toEqual(render(128));
    expect(render(37)).toEqual(render(128));
  });
});

describe('Musician', () => {
  const setup = () => { const s = new FakeSession(); const r = new SessionRunner(s); return { s, r, m: new Musician(r, SR) }; };
  const play = (r: SessionRunner, m: Musician, frames: number) => {
    const l = new Float32Array(frames), rr = new Float32Array(frames);
    for (let o = 0; o < frames; o += 128) { const n = Math.min(128, frames - o); m.advance(n); r.process(l, rr, n, o); m.mixClick(l, rr, n, o); }
    return { l, rr };
  };

  it('sends 24 clock ticks per beat at exact frames, with start / stop', () => {
    const { s, r, m } = setup();
    m.bpm = 120; m.sendClock = true;
    const out: [number, number][] = [];
    m.onRealtimeOut = (status, frame) => out.push([status, frame]);
    m.start();
    play(r, m, SR);            // one second = 2 beats = 48 ticks
    m.stop();
    play(r, m, 128);
    const clocks = s.events().filter((e) => e.a === MIDI.CLOCK).map((e) => e.frame);
    expect(clocks).toHaveLength(48);
    clocks.forEach((f, k) => expect(Math.abs(f - (k * SR) / 48)).toBeLessThanOrEqual(1));
    const statuses = s.events().map((e) => e.a);
    expect(statuses[0]).toBe(MIDI.START);
    expect(statuses.at(-1)).toBe(MIDI.STOP);
    expect(out.filter((o) => o[0] === MIDI.CLOCK)).toHaveLength(48);
    expect(m.beats).toBeCloseTo(2, 2);
  });

  it('steps the sequencer sample-accurately with gate lengths, and releases on stop', () => {
    const { s, r, m } = setup();
    m.bpm = 150; m.seqEnabled = true; m.seqChannel = 2; m.seqGate = 0.25;
    m.seqOn.set([1, 0, 1, 1]); m.seqNote.set([60, 0, 64, 67]); m.seqVelocity.set([100, 0, 90, 80]);
    m.seqLength = 4;
    m.start();
    const stepFrames = (60 * SR) / 150 / 4;      // 4410 frames
    play(r, m, Math.round(stepFrames * 4.5));
    const ev = s.events().filter((e) => e.kind === EV_MIDI).map((e) => ({ frame: e.frame, status: e.a & 0xff, note: (e.a >> 8) & 0xff, vel: (e.a >> 16) & 0xff }));
    const ons = ev.filter((e) => e.status === 0x91), offs = ev.filter((e) => e.status === 0x81);
    expect(ons.map((e) => [e.frame, e.note, e.vel])).toEqual([[0, 60, 100], [Math.round(2 * stepFrames), 64, 90], [Math.round(3 * stepFrames), 67, 80], [Math.round(4 * stepFrames), 60, 100]]);
    expect(offs[0]).toMatchObject({ frame: Math.round(stepFrames * 0.25), note: 60 });
    expect(m.seqStep).toBe(0);
    m.stop();
    play(r, m, 128);
    expect(m.seqStep).toBe(-1);
    expect(s.held).toBe(0);
  });

  it('mixes a metronome click on every beat', () => {
    const { r, m } = setup();
    m.bpm = 120; m.metronome = true; m.clickGain = 0.5;
    m.start();
    const { l } = play(r, m, SR);
    const base = (i: number) => (i % 1000) / 4000;
    const deviation = (i: number) => Math.abs(l[i]! - base(i));
    // a click starts at frame 0 and at frame 22050 and lasts 30 ms; in between the signal is untouched
    let energy0 = 0, energyMid = 0, energy1 = 0;
    for (let i = 0; i < 1323; i++) { energy0 += deviation(i); energy1 += deviation(22050 + i); energyMid += deviation(10000 + i); }
    expect(energy0).toBeGreaterThan(10);
    expect(energy1).toBeGreaterThan(10);
    expect(energyMid).toBeLessThan(1e-3);
    expect(deviation(22049)).toBeLessThan(1e-6);
  });

  it('plays a Standard MIDI File timeline at its frames', () => {
    const { s, r, m } = setup();
    const smf = writeSmf({ format: 0, ppq: 480, tracks: [[
      { tick: 0, bytes: Uint8Array.of(0x90, 60, 100) }, { tick: 240, bytes: Uint8Array.of(0x80, 60, 0) }, { tick: 480, bytes: Uint8Array.of(0x90, 62, 100) }, { tick: 960, bytes: Uint8Array.of(0x80, 62, 0) },
    ]] });
    m.loadTimeline(smfTimeline(readSmf(smf)).events);
    expect(m.timelineSeconds).toBeCloseTo(1, 6);
    play(r, m, 1000);                 // not playing yet
    expect(s.logCount).toBe(0);
    m.playTimeline();
    play(r, m, SR + 2000);
    expect(s.events().map((e) => e.frame - 1000)).toEqual([0, 11025, 22050, 44100]);
    expect(m.tlPlaying).toBe(false);
    m.playTimeline();
    play(r, m, 5000);
    m.stopTimeline();
    play(r, m, 128);
    expect(s.held).toBe(0);
  });
});
