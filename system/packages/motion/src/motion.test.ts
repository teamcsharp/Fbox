import { describe, expect, it } from 'vitest';
import type { Easing, Motion } from '@fm1box/project-model';
import { clampTrackValue, easeQ15, easingTable, EASING_IDS, lerpQ15, Q15_ONE, timeToQ15 } from './easing';
import {
  blend565, checkMotion, createPresetMotion, hashFrame, MOTION_DIRECTIONS, motionDuration, motionRequirements, motionToTracks,
  normalizeTracks, opacityToA5, parseColor565, renderTransitionBand, renderTransitionFrame, rgb565, rgb565ToRgba, sampleMotion,
  sampleTrack, solidFrame, spriteSheetFromRaster, type MotionEnv, type SpriteSheet,
} from './motion';
import { lcg, motion, testFrame } from './test-helpers';

const W = 240;
const H = 240;
const env: MotionEnv = { width: W, height: H };
const FROM = testFrame(1, W, H);
const TO = testFrame(2, W, H);
const px = (f: Uint16Array, x: number, y: number): number => f[y * W + x]!;

function sprite(): SpriteSheet {
  const w = 32, h = 24, frames = 4;
  const pixels = new Uint16Array(w * h * frames);
  for (let f = 0; f < frames; f++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inside = Math.abs(x - 16) + Math.abs(y - 12) < 6 + f * 3;
        pixels[f * w * h + y * w + x] = inside ? rgb565(255, 200 - f * 40, f * 60) : 0xf81f;
      }
    }
  }
  return { width: w, height: h, frames, pixels, transparentKey: 0xf81f };
}

describe('fixed-point easing', () => {
  it('matches the published Q15 tables (the C runtime must produce these exact numbers)', () => {
    const tables: Record<Easing, number[]> = {
      linear: [0, 2048, 4096, 6144, 8192, 10240, 12288, 14336, 16384, 18432, 20480, 22528, 24576, 26624, 28672, 30720, 32768],
      easeIn: [0, 128, 512, 1152, 2048, 3200, 4608, 6272, 8192, 10368, 12800, 15488, 18432, 21632, 25088, 28800, 32768],
      easeOut: [0, 3968, 7680, 11136, 14336, 17280, 19968, 22400, 24576, 26496, 28160, 29568, 30720, 31616, 32256, 32640, 32768],
      easeInOut: [0, 256, 1024, 2304, 4096, 6400, 9216, 12544, 16384, 20224, 23552, 26368, 28672, 30464, 31744, 32512, 32768],
      step: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 32768],
      bounce: [0, 968, 3872, 8712, 15488, 24200, 31767, 27457, 25082, 24644, 26141, 29574, 31869, 30727, 31514, 32324, 32768],
    };
    for (const e of EASING_IDS) expect([e, easingTable(e, 16)]).toEqual([e, tables[e]]);
  });

  it('is exact at the ends, clamped, integer and within range for every input', () => {
    for (const e of EASING_IDS) {
      expect(easeQ15(e, 0)).toBe(0);
      expect(easeQ15(e, -5)).toBe(0);
      expect(easeQ15(e, Q15_ONE)).toBe(Q15_ONE);
      expect(easeQ15(e, Q15_ONE + 99)).toBe(Q15_ONE);
      expect(easeQ15(e, Number.NaN)).toBe(0);
      let prev = 0;
      for (let u = 0; u <= Q15_ONE; u += 7) {
        const v = easeQ15(e, u);
        expect(Number.isInteger(v) && v >= 0 && v <= Q15_ONE).toBe(true);
        if (e !== 'bounce') expect(v).toBeGreaterThanOrEqual(prev); // monotonic except bounce
        prev = v;
      }
    }
    // the pieces of easeInOut meet at the midpoint
    expect(easeQ15('easeInOut', 16383)).toBe(16382);
    expect(easeQ15('easeInOut', 16384)).toBe(16384);
  });

  it('stays close to the real-valued definitions', () => {
    const real: Record<Easing, (t: number) => number> = {
      linear: (t) => t,
      easeIn: (t) => t * t,
      easeOut: (t) => 1 - (1 - t) * (1 - t),
      easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)),
      step: () => 0,
      bounce: (t) => {
        const n = 7.5625, d = 2.75;
        if (t < 1 / d) return n * t * t;
        if (t < 2 / d) return n * (t - 1.5 / d) ** 2 + 0.75;
        if (t < 2.5 / d) return n * (t - 2.25 / d) ** 2 + 0.9375;
        return n * (t - 2.625 / d) ** 2 + 0.984375;
      },
    };
    for (const e of EASING_IDS) {
      let worst = 0;
      for (let u = 1; u < Q15_ONE; u += 13) worst = Math.max(worst, Math.abs(easeQ15(e, u) / Q15_ONE - real[e](u / Q15_ONE)));
      expect([e, worst < 0.002]).toEqual([e, true]);
    }
  });

  it('converts time and interpolates with symmetric rounding', () => {
    expect(timeToQ15(0, 200)).toBe(0);
    expect(timeToQ15(50, 200)).toBe(8192);
    expect(timeToQ15(1, 3)).toBe(10922);
    expect(timeToQ15(200, 200)).toBe(Q15_ONE);
    expect(timeToQ15(5, 0)).toBe(Q15_ONE);
    expect(timeToQ15(59999, 60000)).toBe(32767);
    expect(lerpQ15(0, 240, 0)).toBe(0);
    expect(lerpQ15(0, 240, Q15_ONE)).toBe(240);
    expect(lerpQ15(0, 240, 16384)).toBe(120);
    expect(lerpQ15(240, 0, 16384)).toBe(120);
    expect(lerpQ15(0, 5, 16384)).toBe(3); // 2.5 rounds away from the start value
    expect(lerpQ15(5, 0, 16384)).toBe(2);
    expect(lerpQ15(0, -5, 16384)).toBe(-3);
    expect(lerpQ15(-32768, 32767, 32767)).toBe(32765);
    // a + (b - a) and b - (b - a) mirror each other, which keeps wipes gap-free
    const rnd = lcg(7);
    for (let i = 0; i < 500; i++) {
      const e = rnd() % (Q15_ONE + 1);
      const w = 1 + (rnd() % 400);
      expect(lerpQ15(w, 0, e) + lerpQ15(0, w, e)).toBe(w);
    }
    expect(clampTrackValue(1.5)).toBe(2);
    expect(clampTrackValue(99999)).toBe(32767);
    expect(clampTrackValue(-99999)).toBe(-32768);
    expect(clampTrackValue(Number.NaN)).toBe(0);
  });
});

describe('presets and sampling', () => {
  it('expands every preset to explicit tracks', () => {
    const tracks = (kind: Motion['kind'], direction: Motion['direction']): string[] =>
      motionToTracks(motion('m', { kind, direction, durationMs: 200, easing: 'easeOut' }), env)
        .map((t) => `${t.target}.${t.property}:${t.keyframes.map((k) => `${k.t}=${k.value}/${k.easing}`).join(',')}`);
    expect(tracks('none', 'left')).toEqual([]);
    expect(tracks('custom', 'left')).toEqual([]);
    expect(tracks('slide', 'left')).toEqual(['to.x:0=240/easeOut,200=0/linear']);
    expect(tracks('slide', 'right')).toEqual(['to.x:0=-240/easeOut,200=0/linear']);
    expect(tracks('slide', 'up')).toEqual(['to.y:0=240/easeOut,200=0/linear']);
    expect(tracks('slide', 'down')).toEqual(['to.y:0=-240/easeOut,200=0/linear']);
    expect(tracks('scroll', 'left')).toEqual(['from.x:0=0/easeOut,200=-240/linear', 'to.x:0=240/easeOut,200=0/linear']);
    expect(tracks('scroll', 'down')).toEqual(['from.y:0=0/easeOut,200=240/linear', 'to.y:0=-240/easeOut,200=0/linear']);
    expect(tracks('fade', 'left')).toEqual(['to.opacity:0=0/easeOut,200=255/linear']);
    expect(tracks('wipe', 'left')).toEqual(['to.clipX:0=240/easeOut,200=0/linear']);
    expect(tracks('wipe', 'right')).toEqual(['to.clipW:0=0/easeOut,200=240/linear']);
    expect(tracks('wipe', 'up')).toEqual(['to.clipY:0=240/easeOut,200=0/linear']);
    expect(tracks('wipe', 'down')).toEqual(['to.clipH:0=0/easeOut,200=240/linear']);
    const sp = motionToTracks(motion('m', { kind: 'sprite', durationMs: 300 }), { ...env, sprite: { frames: 4, width: 32, height: 24 } });
    expect(sp.map((t) => `${t.target}.${t.property}`)).toEqual(['sprite.frame', 'from.opacity', 'to.opacity']);
    expect(sp[0]!.keyframes.map((k) => k.value)).toEqual([0, 3]);
    expect(sp[1]!.keyframes).toEqual([{ t: 0, value: 255, easing: 'step' }, { t: 150, value: 0, easing: 'linear' }]);
  });

  it('lets explicit tracks override the preset, and normalises them', () => {
    const m = motion('m', {
      kind: 'slide', durationMs: 100,
      tracks: [{ target: 'to', property: 'y', keyframes: [{ t: 250, value: 10.6, easing: 'linear' }, { t: -5, value: 99999, easing: 'easeIn' }, { t: 40.4, value: 3, easing: 'linear' }] },
        { target: 'from', property: 'x', keyframes: [] }],
    });
    expect(motionToTracks(m, env)).toEqual([
      { target: 'to', property: 'y', keyframes: [{ t: 0, value: 32767, easing: 'easeIn' }, { t: 40, value: 3, easing: 'linear' }, { t: 100, value: 11, easing: 'linear' }] },
    ]);
    expect(normalizeTracks([{ target: 'a', property: 'x', keyframes: [{ t: 5, value: 1, easing: 'linear' }, { t: 5, value: 2, easing: 'linear' }] }], 10)[0]!.keyframes.map((k) => k.value)).toEqual([1, 2]);
  });

  it('samples tracks: holds before/after, eases each segment by its starting keyframe, jumps on duplicates', () => {
    const tr = { target: 'to', property: 'x' as const, keyframes: [
      { t: 100, value: 0, easing: 'linear' as const }, { t: 200, value: 100, easing: 'step' as const },
      { t: 300, value: 200, easing: 'easeIn' as const }, { t: 300, value: 50, easing: 'linear' as const }, { t: 400, value: 150, easing: 'linear' as const },
    ] };
    expect([0, 100, 150, 199, 200, 250, 299, 300, 350, 400, 999].map((t) => sampleTrack(tr, t))).toEqual([0, 0, 50, 99, 100, 100, 100, 50, 100, 150, 150]);
    expect(sampleTrack({ target: 'to', property: 'x', keyframes: [] }, 5)).toBeUndefined();
    const eased = { target: 'to', property: 'x' as const, keyframes: [{ t: 0, value: 0, easing: 'easeIn' as const }, { t: 100, value: 1000, easing: 'linear' as const }] };
    expect(sampleTrack(eased, 50)).toBe(250);
  });

  it('samples layer transforms and widget overrides', () => {
    const s0 = sampleMotion(motion('m', { kind: 'scroll', direction: 'left', durationMs: 200 }), 50, env);
    expect(s0.layers.from.x).toBe(-60);
    expect(s0.layers.to.x).toBe(180);
    expect(s0.layers.to).toMatchObject({ y: 0, opacity: 255, clipX: 0, clipY: 0, clipW: 240, clipH: 240, scrollX: 0, scrollY: 0 });
    expect(s0.done).toBe(false);
    const end = sampleMotion(motion('m', { kind: 'scroll', durationMs: 200 }), 5000, env);
    expect(end).toMatchObject({ tMs: 200, done: true });
    expect(end.layers.to.x).toBe(0);
    const custom = motion('m', {
      kind: 'custom', durationMs: 100,
      tracks: [{ target: 'w_knob', property: 'x', keyframes: [{ t: 0, value: 10, easing: 'linear' }, { t: 100, value: 110, easing: 'linear' }] },
        { target: 'w_knob', property: 'opacity', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 100, value: 255, easing: 'linear' }] }],
    });
    expect(sampleMotion(custom, 50, env).widgets).toEqual({ w_knob: { x: 60, opacity: 128 } });
    expect(motionRequirements(custom, env)).toEqual({ widgetTargets: ['w_knob'], sprite: false });
    expect(motionRequirements(motion('s', { kind: 'sprite' }), env)).toEqual({ widgetTargets: [], sprite: true });
    expect(motionDuration(motion('m', { kind: 'none', durationMs: 500 }))).toBe(0);
    expect(motionDuration(motion('m', { durationMs: 999999 }))).toBe(60000);
    expect(createPresetMotion('m1', 'wipe', { direction: 'up' })).toMatchObject({ id: 'm1', name: 'wipe up', kind: 'wipe', direction: 'up', durationMs: 200, tracks: [] });
    expect(createPresetMotion('m2', 'none')).toMatchObject({ durationMs: 0 });
  });

  it('flags motions the target cannot do', () => {
    const codes = (m: Motion, e: MotionEnv = env): string[] => checkMotion(m, e).map((f) => `${f.severity}:${f.code}`);
    for (const kind of ['slide', 'fade', 'wipe', 'scroll', 'none'] as const) expect([kind, codes(motion('m', { kind }))]).toEqual([kind, []]);
    expect(codes(motion('m', { kind: 'sprite' }))).toEqual(['error:sprite_missing']);
    expect(codes(motion('m', { kind: 'sprite' }), { ...env, sprite: { frames: 4, width: 32, height: 24 } })).toEqual([]);
    expect(codes(motion('m', { kind: 'custom' }))).toEqual(['warning:empty_custom']);
    expect(codes(motion('m', { durationMs: 90000 }))).toEqual(['error:duration_too_long']);
    const scale = motion('m', { kind: 'custom', tracks: [{ target: 'to', property: 'w', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 200, value: 240, easing: 'linear' }] }] });
    expect(codes(scale)).toEqual(['error:layer_scale_unsupported']);
    const unit = motion('m', { kind: 'custom', tracks: [{ target: 'to', property: 'opacity', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 200, value: 1, easing: 'linear' }] }] });
    expect(codes(unit)).toEqual(['warning:opacity_looks_normalised', 'warning:end_state_mismatch']);
    const off = motion('m', { kind: 'custom', tracks: [{ target: 'to', property: 'x', keyframes: [{ t: 0, value: 240, easing: 'linear' }, { t: 900, value: 12.5, easing: 'linear' }] },
      { target: 'to', property: 'x', keyframes: [{ t: 0, value: 0, easing: 'linear' }] }] });
    expect(codes(off)).toEqual(['warning:keyframe_outside_duration', 'warning:value_clamped', 'warning:duplicate_track']);
  });
});

describe('pixels', () => {
  it('converts colours', () => {
    expect(rgb565(255, 255, 255)).toBe(0xffff);
    expect(rgb565(255, 0, 0)).toBe(0xf800);
    expect(rgb565(0, 255, 0)).toBe(0x07e0);
    expect(rgb565(0, 0, 255)).toBe(0x001f);
    expect(parseColor565('#ff0000')).toBe(0xf800);
    expect(parseColor565('0f0')).toBe(0x07e0);
    expect(parseColor565('red')).toBeNull();
    const rgba = new Uint8ClampedArray(8);
    rgb565ToRgba(new Uint16Array([0xffff, 0x0000]), rgba);
    expect([...rgba]).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
    expect(hashFrame(solidFrame(0x1234, 4, 4))).toMatch(/^[0-9a-f]{8}$/);
    expect(hashFrame(new Uint16Array([1, 2]))).not.toBe(hashFrame(new Uint16Array([2, 1])));
  });

  it('blends per channel with a 0..32 alpha and no cross-channel carry', () => {
    expect([0, 3, 4, 127, 128, 251, 255, 999, -3].map(opacityToA5)).toEqual([0, 0, 1, 16, 16, 31, 32, 32, 0]);
    const rnd = lcg(99);
    for (let i = 0; i < 4000; i++) {
      const fg = rnd() & 0xffff, bg = rnd() & 0xffff, a = rnd() % 33;
      const got = blend565(fg, bg, a);
      const ch = (c: number, shift: number, mask: number): number => (c >> shift) & mask;
      const mix = (shift: number, mask: number): number => (ch(fg, shift, mask) * a + ch(bg, shift, mask) * (32 - a)) >> 5;
      expect(got).toBe((mix(11, 31) << 11) | (mix(5, 63) << 5) | mix(0, 31));
    }
    expect(blend565(0xffff, 0x0000, 0)).toBe(0x0000);
    expect(blend565(0xffff, 0x0000, 32)).toBe(0xffff);
    expect(blend565(0xffff, 0xffff, 17)).toBe(0xffff);
    expect(blend565(0xffff, 0x0000, 16)).toBe(0x7bef);
  });
});

describe('compositor', () => {
  const render = (m: Motion, tMs: number, extra: Partial<Parameters<typeof renderTransitionFrame>[0]> = {}): Uint16Array =>
    renderTransitionFrame({ from: FROM, to: TO, motion: m, tMs, width: W, height: H, ...extra });

  it('shows the outgoing screen at t = 0 and the incoming screen at the end, for every preset', () => {
    for (const kind of ['slide', 'fade', 'wipe', 'scroll'] as const) {
      for (const direction of MOTION_DIRECTIONS) {
        const m = motion('m', { kind, direction, durationMs: 200, easing: 'easeInOut' });
        expect([kind, direction, hashFrame(render(m, 0))]).toEqual([kind, direction, hashFrame(FROM)]);
        expect([kind, direction, hashFrame(render(m, 200))]).toEqual([kind, direction, hashFrame(TO)]);
        expect(hashFrame(render(m, 5000))).toBe(hashFrame(TO));
      }
    }
    expect(hashFrame(render(motion('m', { kind: 'none' }), 0))).toBe(hashFrame(TO));
  });

  it('places pixels where the preset says at the midpoint (linear)', () => {
    const at = (kind: Motion['kind'], direction: Motion['direction']): Uint16Array => render(motion('m', { kind, direction, durationMs: 200, easing: 'linear' }), 100);
    // slide left: `to` covers the right half, shifted by 120; `from` stays put on the left
    let f = at('slide', 'left');
    expect(px(f, 10, 50)).toBe(px(FROM, 10, 50));
    expect(px(f, 119, 50)).toBe(px(FROM, 119, 50));
    expect(px(f, 120, 50)).toBe(px(TO, 0, 50));
    expect(px(f, 239, 50)).toBe(px(TO, 119, 50));
    f = at('slide', 'down');
    expect(px(f, 7, 0)).toBe(px(TO, 7, 120));
    expect(px(f, 7, 119)).toBe(px(TO, 7, 239));
    expect(px(f, 7, 120)).toBe(px(FROM, 7, 120));
    // scroll left: both move like one strip
    f = at('scroll', 'left');
    expect(px(f, 0, 9)).toBe(px(FROM, 120, 9));
    expect(px(f, 119, 9)).toBe(px(FROM, 239, 9));
    expect(px(f, 120, 9)).toBe(px(TO, 0, 9));
    f = at('scroll', 'up');
    expect(px(f, 3, 0)).toBe(px(FROM, 3, 120));
    expect(px(f, 3, 120)).toBe(px(TO, 3, 0));
    // wipes: nothing moves, the boundary does
    f = at('wipe', 'right');
    expect(px(f, 119, 30)).toBe(px(TO, 119, 30));
    expect(px(f, 120, 30)).toBe(px(FROM, 120, 30));
    f = at('wipe', 'left');
    expect(px(f, 119, 30)).toBe(px(FROM, 119, 30));
    expect(px(f, 120, 30)).toBe(px(TO, 120, 30));
    f = at('wipe', 'up');
    expect(px(f, 30, 119)).toBe(px(FROM, 30, 119));
    expect(px(f, 30, 120)).toBe(px(TO, 30, 120));
    f = at('wipe', 'down');
    expect(px(f, 30, 119)).toBe(px(TO, 30, 119));
    expect(px(f, 30, 120)).toBe(px(FROM, 30, 120));
    // fade: half-way is the 16/32 blend of both screens
    f = at('fade', 'left');
    for (const [x, y] of [[0, 0], [100, 37], [239, 239]] as const) expect(px(f, x, y)).toBe(blend565(px(TO, x, y), px(FROM, x, y), 16));
  });

  it('matches the golden frame hashes for each preset at 0 / 25 / 50 / 75 / 100 %', () => {
    const golden: Record<string, string[]> = GOLDEN;
    const actual: Record<string, string[]> = {};
    const sheet = sprite();
    const list: [string, Motion, object][] = [];
    for (const kind of ['slide', 'fade', 'wipe', 'scroll'] as const) {
      for (const direction of MOTION_DIRECTIONS) {
        if (kind === 'fade' && direction !== 'left') continue;
        list.push([`${kind}-${direction}`, motion('m', { kind, direction, durationMs: 200, easing: 'easeInOut' }), {}]);
      }
    }
    list.push(['sprite', motion('m', { kind: 'sprite', durationMs: 200, easing: 'linear' }), { sprite: sheet }]);
    list.push(['custom', motion('m', {
      kind: 'custom', durationMs: 200,
      tracks: [
        { target: 'from', property: 'opacity', keyframes: [{ t: 0, value: 255, easing: 'easeIn' }, { t: 200, value: 0, easing: 'linear' }] },
        { target: 'to', property: 'y', keyframes: [{ t: 0, value: -240, easing: 'bounce' }, { t: 200, value: 0, easing: 'linear' }] },
        { target: 'to', property: 'clipX', keyframes: [{ t: 0, value: 100, easing: 'linear' }, { t: 100, value: 0, easing: 'linear' }] },
        { target: 'to', property: 'clipW', keyframes: [{ t: 0, value: 40, easing: 'linear' }, { t: 100, value: 240, easing: 'linear' }] },
        { target: 'from', property: 'scrollX', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 200, value: 37, easing: 'linear' }] },
        { target: 'from', property: 'scrollY', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 200, value: -11, easing: 'linear' }] },
      ],
    }), { background: rgb565(32, 0, 64) }]);
    for (const [name, m, extra] of list) actual[name] = [0, 50, 100, 150, 200].map((t) => hashFrame(render(m, t, extra)));
    expect(actual).toEqual(golden);
  });

  it('renders bands with exactly the pixels of the full frame, for any band height', () => {
    const sheet = sprite();
    const motions: [Motion, object][] = [
      [motion('m', { kind: 'slide', direction: 'up', durationMs: 200, easing: 'bounce' }), {}],
      [motion('m', { kind: 'scroll', direction: 'down', durationMs: 200, easing: 'easeOut' }), {}],
      [motion('m', { kind: 'scroll', direction: 'right', durationMs: 200, easing: 'easeIn' }), {}],
      [motion('m', { kind: 'wipe', direction: 'up', durationMs: 200 }), {}],
      [motion('m', { kind: 'fade', durationMs: 200 }), {}],
      [motion('m', { kind: 'sprite', durationMs: 200 }), { sprite: sheet }],
      [motion('m', { kind: 'custom', durationMs: 200, tracks: [
        { target: 'to', property: 'y', keyframes: [{ t: 0, value: 77, easing: 'linear' }, { t: 200, value: -13, easing: 'linear' }] },
        { target: 'to', property: 'clipY', keyframes: [{ t: 0, value: 31, easing: 'linear' }, { t: 200, value: 5, easing: 'linear' }] },
        { target: 'to', property: 'clipH', keyframes: [{ t: 0, value: 50, easing: 'linear' }, { t: 200, value: 199, easing: 'linear' }] },
        { target: 'from', property: 'scrollY', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 200, value: 500, easing: 'linear' }] },
        { target: 'to', property: 'opacity', keyframes: [{ t: 0, value: 90, easing: 'linear' }, { t: 200, value: 255, easing: 'linear' }] },
      ] }), { background: 0x18c3 }],
    ];
    for (const [m, extra] of motions) {
      for (const tMs of [0, 33, 100, 167, 200]) {
        const full = render(m, tMs, extra);
        for (const bandRows of [16, 1, 7, 240, 100]) {
          const stitched = new Uint16Array(W * H);
          for (let y = 0; y < H; y += bandRows) {
            const band = renderTransitionBand({ from: FROM, to: TO, motion: m, tMs, width: W, height: H, bandY: y, bandRows, ...extra });
            expect(band.length).toBe(W * bandRows);
            stitched.set(band.subarray(0, Math.min(bandRows, H - y) * W), y * W);
          }
          expect([m.kind, tMs, bandRows, hashFrame(stitched)]).toEqual([m.kind, tMs, bandRows, hashFrame(full)]);
        }
      }
    }
    // rows past the bottom of the display are background
    const tail = renderTransitionBand({ from: FROM, to: TO, motion: motion('m', { kind: 'fade' }), tMs: 100, width: W, height: H, bandY: 232, bandRows: 16, background: 0xabcd });
    expect(tail.subarray(8 * W).every((c) => c === 0xabcd)).toBe(true);
    expect(tail.subarray(0, 8 * W).some((c) => c !== 0xabcd)).toBe(true);
  });

  it('draws sprites centred with a colour key, on top of the screen cut', () => {
    const sheet = sprite();
    const m = motion('m', { kind: 'sprite', durationMs: 200, easing: 'linear' });
    const early = render(m, 0, { sprite: sheet });
    const late = render(m, 199, { sprite: sheet });
    expect(px(early, 0, 0)).toBe(px(FROM, 0, 0)); // underneath: `from` before the midpoint
    expect(px(late, 0, 0)).toBe(px(TO, 0, 0)); // `to` after it
    expect(px(early, 120, 120)).toBe(rgb565(255, 200, 0)); // frame 0 centre is opaque sprite colour
    expect(px(early, 104, 108)).toBe(px(FROM, 104, 108)); // sprite corner is keyed out
    expect(() => render(m, 0)).toThrow(/no sprite sheet/);
  });

  it('asks frame providers to re-render with widget overrides, and refuses static frames for widget tracks', () => {
    const m = motion('m', { kind: 'custom', durationMs: 100, tracks: [{ target: 'w1', property: 'x', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 100, value: 50, easing: 'linear' }] }] });
    const seen: unknown[] = [];
    const out = renderTransitionFrame({
      from: (o) => { seen.push(['from', o]); return FROM; }, to: (o) => { seen.push(['to', o]); return TO; }, motion: m, tMs: 50, width: W, height: H,
    });
    expect(seen).toEqual([['from', { w1: { x: 25 } }], ['to', { w1: { x: 25 } }]]);
    expect(hashFrame(out)).toBe(hashFrame(TO));
    expect(() => render(m, 50)).toThrow(/animates widgets \(w1\)/);
    expect(hashFrame(render(m, 50, { widgetTracks: 'ignore' }))).toBe(hashFrame(TO));
  });

  it('validates its inputs', () => {
    const m = motion('m');
    expect(() => renderTransitionFrame({ from: new Uint16Array(10), to: TO, motion: m, tMs: 0, width: W, height: H })).toThrow(/"from" frame has 10 pixels/);
    expect(() => renderTransitionFrame({ from: FROM, to: TO, motion: m, tMs: 0, width: 0, height: H })).toThrow(/positive/);
    expect(() => renderTransitionFrame({ from: FROM, to: TO, motion: m, tMs: 0, width: W, height: H }, new Uint16Array(5))).toThrow(/too small/);
    const reuse = new Uint16Array(W * H);
    expect(renderTransitionFrame({ from: FROM, to: TO, motion: m, tMs: 0, width: W, height: H }, reuse)).toBe(reuse);
  });
});

/** Golden FNV-1a hashes of composited 240x240 frames (FROM = testFrame(1), TO = testFrame(2)). */
const GOLDEN: Record<string, string[]> = {
  'slide-left': ['bc7157a5', '1ad12885', '1ce58775', '08e5ae75', 'e3dad125'],
  'slide-right': ['bc7157a5', '93a1c0f5', 'c6911af5', '0ea23e65', 'e3dad125'],
  'slide-up': ['bc7157a5', '07e31835', '707a1435', '91924265', 'e3dad125'],
  'slide-down': ['bc7157a5', '8b383265', '266598d5', 'dc47aa15', 'e3dad125'],
  'fade-left': ['bc7157a5', '6b526755', 'de335b45', 'cbede0c5', 'e3dad125'],
  'wipe-left': ['bc7157a5', '5eb19015', 'd16b5e95', '90f4d505', 'e3dad125'],
  'wipe-right': ['bc7157a5', '957dbdc5', 'ade63ab5', '47e2fd65', 'e3dad125'],
  'wipe-up': ['bc7157a5', '834a8115', 'a9a9b975', '1b5a3a05', 'e3dad125'],
  'wipe-down': ['bc7157a5', '1a8ffbc5', 'bc169995', 'fdce1cf5', 'e3dad125'],
  'scroll-left': ['bc7157a5', '2cba9315', '9982bc55', '24eb26e5', 'e3dad125'],
  'scroll-right': ['bc7157a5', '449db625', 'a0162495', '13cafe25', 'e3dad125'],
  'scroll-up': ['bc7157a5', 'f11dfbc5', 'ab284995', '824b7775', 'e3dad125'],
  'scroll-down': ['bc7157a5', '4e023b15', '795d2eb5', '2b1d7585', 'e3dad125'],
  sprite: ['a74fcd4f', 'd621e064', 'f44dcefb', 'f44dcefb', '8b4c960e'],
  custom: ['bc7157a5', '97afd558', '35a81b45', '53339755', 'e3dad125'],
};

describe('sprite sheets from converted image assets', () => {
  it('accepts an RGB565 sheet of the frame size with frames stacked vertically, keeping its colour key', () => {
    const data = new Uint16Array(4 * 6 * 3).map((_, i) => i);
    const sheet = spriteSheetFromRaster({ w: 4, h: 18, format: 'rgb565', data, key: 0xf81f }, { width: 4, height: 6, frames: 3 });
    expect(sheet).toEqual({ width: 4, height: 6, frames: 3, pixels: data, transparentKey: 0xf81f });
    expect(spriteSheetFromRaster({ w: 4, h: 18, format: 'rgb565', data, key: -1 }, { width: 4, height: 6, frames: 3 })).not.toHaveProperty('transparentKey');
  });
  it('refuses 1-bit images and sheets of another size', () => {
    expect(spriteSheetFromRaster({ w: 4, h: 18, format: 'mono1', data: new Uint8Array(18), key: -1 }, { width: 4, height: 6, frames: 3 })).toBeNull();
    expect(spriteSheetFromRaster({ w: 12, h: 6, format: 'rgb565', data: new Uint16Array(72), key: -1 }, { width: 4, height: 6, frames: 3 })).toBeNull();
  });
});
