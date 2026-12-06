import { describe, expect, it } from 'vitest';
import { LiveValueHub, liveValues, subscribeLiveValues, observeTwinControl, getTwinControlObservation, subscribeTwinControls, type LiveUpdate } from './live.ts';

it('publishes stable control snapshots, isolates observer failures, unsubscribes and clears observations',()=>{
  let calls=0;const unsubscribe=subscribeTwinControls(()=>{calls++;});const throwing=subscribeTwinControls(()=>{throw new Error('observer');});
  observeTwinControl({controlId:'encoder.0',label:'SELECT',action:'turn',value:1});const value=getTwinControlObservation();
  expect(value?.label).toBe('SELECT');expect(getTwinControlObservation()).toBe(value);expect(calls).toBe(1);
  unsubscribe();throwing();observeTwinControl(null);expect(calls).toBe(1);expect(getTwinControlObservation()).toBeNull();
});

/** A hub on a manual clock with manual timers. */
function rig() {
  let now = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0;
  const hub = new LiveValueHub({
    now: () => now,
    setTimer: (fn, ms) => { const id = ++ids; timers.push({ at: now + ms, fn, id }); return id; },
    clearTimer: (h) => { const i = timers.findIndex((t) => t.id === h); if (i >= 0) timers.splice(i, 1); },
  });
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      now = t.at;
      t.fn();
    }
    now = end;
  };
  return { hub, advance, timers };
}

describe('LiveValueHub', () => {
  it('tracks CC per channel and omni, notes / velocity / gate, pitch bend, program, aftertouch', () => {
    const { hub } = rig();
    hub.feed([0xb0, 74, 10], 'a');
    hub.feed([0xb2, 74, 99], 'b');                      // channel 3 wins the omni value (latest)
    hub.feed([0x90, 60, 100, 0x90, 64, 80], 'kbd');      // two messages in one packet
    hub.feed([0xe0, 0x00, 0x60]);                        // bend = (0x60 << 7) - 8192 = 4096
    hub.feed([0xc0, 5, 0xd0, 33]);
    let v = hub.current().values.midi;
    expect(v).toMatchObject({ 'cc:74': 99, note: 64, velocity: 80, gate: 1, pitchbend: 4096, program: 5, aftertouch: 33 });
    const s = hub.snapshot();
    expect(s.channels['1']).toMatchObject({ cc: { 74: 10 }, held: [60, 64], note: 64, velocity: 80, pitchbend: 4096, program: 5 });
    expect(s.channels['3']).toMatchObject({ cc: { 74: 99 }, held: [] });
    expect(s.sources).toMatchObject({ a: { messages: 1 }, b: { messages: 1 }, kbd: { messages: 1 } });
    // releasing the newest note: velocity falls back to the still-held note; note-on velocity 0 is a note-off
    hub.feed([0x90, 64, 0]);
    v = hub.current().values.midi;
    expect(v).toMatchObject({ note: 64, velocity: 100, gate: 1 });
    hub.feed([0x80, 60, 0]);
    expect(hub.current().values.midi).toMatchObject({ velocity: 0, gate: 0 });
    // All Notes Off clears held notes of that channel
    hub.feed([0x91, 50, 70, 0xb1, 123, 0]);
    expect(hub.snapshot(2).channels).toEqual({ 2: expect.objectContaining({ held: [] }) });
    expect(hub.current().values.midi.gate).toBe(0);
  });

  it('ignores system / truncated messages without counting a change, and sysex bodies are skipped', () => {
    const { hub } = rig();
    hub.feed([0xf8, 0xfe, 0xfa]);
    hub.feed([0xb0, 7]);
    expect(hub.seq).toBe(0);
    hub.feed([0xf0, 0x7e, 0xb0, 0x01, 0xf7, 0xb0, 1, 42]);
    expect(hub.seq).toBe(1);
    expect(hub.current().values.midi).toEqual({ 'cc:1': 42, gate: 0 });
  });

  it('exposes parameter values; unchanged values are no change; clear and reset', () => {
    const { hub } = rig();
    hub.setParams({ 'g1.cutoff': 440 });
    const s0 = hub.seq;
    hub.setParams({ 'g1.cutoff': 440, bad: Number.NaN });
    expect(hub.seq).toBe(s0);
    expect(hub.current().values.param).toEqual({ 'g1.cutoff': 440 });
    hub.clearParams();
    expect(hub.current().values.param).toEqual({});
    hub.feed([0xb0, 1, 1]);
    hub.reset();
    expect(hub.snapshot()).toMatchObject({ values: { midi: { gate: 0 }, param: {} }, channels: {}, sources: {} });
  });

  it('values are immutable snapshots: a new object per change, the same object while nothing changes', () => {
    const { hub } = rig();
    hub.feed([0xb0, 74, 1]);
    const a = hub.current();
    expect(hub.current()).toBe(a);
    hub.feed([0xb0, 74, 2]);
    expect(hub.current()).not.toBe(a);
    expect(a.values.midi['cc:74']).toBe(1);
  });

  it('subscribers get batched updates at most maxHz, nothing while idle, and nothing after unsubscribe', () => {
    const { hub, advance, timers } = rig();
    const got: LiveUpdate[] = [];
    const off = hub.subscribe((u) => got.push(u));
    advance(0);
    expect(got).toHaveLength(1);                       // the current state once after subscribing
    for (let i = 0; i < 100; i++) { hub.feed([0xb0, 74, i]); advance(1); }   // 100 messages over 100 ms
    advance(20);
    expect(got.length).toBeGreaterThanOrEqual(6);
    expect(got.length).toBeLessThanOrEqual(1 + Math.ceil(120 / (1000 / 60)) + 1);
    expect(got.at(-1)!.values.midi['cc:74']).toBe(99);    // the last value always arrives
    const n = got.length;
    advance(1000);
    expect(got).toHaveLength(n);                        // idle: no deliveries
    expect(timers).toHaveLength(0);
    hub.feed([0xb0, 74, 5]);
    off();
    advance(100);
    expect(got).toHaveLength(n);
    expect(hub.subscribers).toBe(0);
  });

  it('honours a lower maxHz and isolates a failing subscriber', () => {
    const { hub, advance } = rig();
    const slow: number[] = [];
    const errors: unknown[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    try {
      hub.subscribe(() => { throw new Error('boom'); });
      hub.subscribe((u) => slow.push(u.seq), { maxHz: 10 });
      for (let i = 0; i < 50; i++) { hub.feed([0xb0, 1, i]); advance(10); }
      advance(200);
    } finally { console.error = orig; }
    expect(slow.length).toBeLessThanOrEqual(7);       // ~500 ms at 10 Hz (+ the initial delivery)
    expect(slow.at(-1)).toBe(hub.seq);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('liveValues() is one hub per window; subscribeLiveValues uses it', async () => {
    expect(liveValues()).toBe(liveValues());
    liveValues().reset();
    const got = await new Promise<LiveUpdate>((resolve) => {
      const off = subscribeLiveValues((u) => { if (u.values.midi['cc:7'] === 100) { off(); resolve(u); } });
      liveValues().feed([0xb0, 7, 100], 'test');
    });
    expect(got.values.midi['cc:7']).toBe(100);
    liveValues().reset();
  });
});
