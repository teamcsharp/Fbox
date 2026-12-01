import { describe, expect, it } from 'vitest';
import { getHardwareProfile, HardwareProfile, type Motion } from '@fm1box/project-model';
import { estimateMotionCost, estimateProjectMotionCost, renderTargetFromProfile, spriteEnvOf } from './cost';
import { makeProject, motion } from './test-helpers';

const fm1 = getHardwareProfile('fm1');
const target = renderTargetFromProfile(fm1);
const cost = (patch: Partial<Motion>, opts: Parameters<typeof estimateMotionCost>[2] = {}) => estimateMotionCost(motion('m', { easing: 'linear', ...patch }), target, opts);

describe('render target from the hardware profile', () => {
  it('reads the display and the band buffer from the FM-1 profile with their confidence', () => {
    expect(target).toMatchObject({ profileId: 'fm1', width: 240, height: 240, bytesPerPixel: 2 });
    expect(target.bandRows).toMatchObject({ value: 16, confidence: 'verified-source' });
    expect(target.fullFramebuffer.value).toBe(false);
    expect(target.ramBytes.value).toBe(fm1.memory.ramBytes.value);
    expect(target.flashAppBytes.value).toBe(fm1.memory.flashAppBytes.value);
    // the app redraw rate is not established by discovery: it is an assumption and labelled as one
    expect(target.redrawHz).toMatchObject({ value: 30, confidence: 'inferred' });
    expect(target.redrawHz.note).toMatch(/unknown/);
    expect(renderTargetFromProfile(fm1, { redrawHz: 20 }).redrawHz).toMatchObject({ value: 20, note: 'supplied by caller' });
  });

  it('does not invent a band buffer or a display size the profile does not state', () => {
    const bare = HardwareProfile.parse({ ...fm1, notes: [] });
    const t = renderTargetFromProfile(bare);
    expect(t.bandRows).toMatchObject({ value: null, confidence: 'unknown' });
    expect(t.fullFramebuffer.value).toBeNull();
    const c = estimateMotionCost(motion('m', { kind: 'fade' }), t);
    expect(c.assumptions.join(' ')).toMatch(/band height unknown/);
    expect(c.extraRamBytes).toBe(240 * 240 * 2); // worst case: a second full-frame buffer
    expect(c.classification).toBe('expensive');
    const noSize = HardwareProfile.parse({ ...fm1, display: { ...fm1.display, width: { value: null, confidence: 'unknown' } } });
    expect(() => renderTargetFromProfile(noSize)).toThrow(/Display size .* unknown/);
  });
});

describe('motion cost estimates', () => {
  it('labels every estimate as inferred and lists its assumptions', () => {
    for (const kind of ['none', 'slide', 'fade', 'wipe', 'scroll', 'custom'] as const) {
      const c = cost({ kind });
      expect(c.confidence).toBe('inferred');
      expect(c.assumptions.length).toBeGreaterThanOrEqual(3);
      expect(c.assumptions[0]).toMatch(/redraw rate 30 fps/);
      expect(c.twoFullFramesBytes).toBe(230400);
    }
  });

  it('counts frames at the redraw rate', () => {
    expect(cost({ kind: 'slide', durationMs: 200 }).frames).toBe(6);
    expect(cost({ kind: 'slide', durationMs: 1000 }).frames).toBe(30);
    expect(cost({ kind: 'slide', durationMs: 10 }).frames).toBe(1);
    expect(cost({ kind: 'none', durationMs: 500 })).toMatchObject({ frames: 0, classification: 'ok', reason: 'Instant cut: nothing to animate.' });
    expect(estimateMotionCost(motion('m', { durationMs: 200 }), renderTargetFromProfile(fm1, { redrawHz: 60 })).frames).toBe(12);
  });

  it('charges a second band buffer only when a layer cannot be rendered straight into the band', () => {
    const band = 240 * 16 * 2;
    expect(cost({ kind: 'slide', direction: 'up' }).extraRamBytes).toBe(0);
    expect(cost({ kind: 'scroll', direction: 'down' }).extraRamBytes).toBe(0);
    expect(cost({ kind: 'wipe', direction: 'up' }).extraRamBytes).toBe(0);
    expect(cost({ kind: 'slide', direction: 'left' }).extraRamBytes).toBe(band);
    expect(cost({ kind: 'scroll', direction: 'right' }).extraRamBytes).toBe(band);
    expect(cost({ kind: 'wipe', direction: 'left' }).extraRamBytes).toBe(band);
    expect(cost({ kind: 'fade' }).extraRamBytes).toBe(band);
  });

  it('reports pixels touched, blends and relative CPU per frame', () => {
    const wipe = cost({ kind: 'wipe', direction: 'down', durationMs: 200 });
    expect(wipe.pixelsPerFrame).toEqual({ mean: 9600, peak: 9840 }); // 40 rows x 240 px revealed per frame
    expect(wipe.blendOpsPerFrame).toEqual({ mean: 0, peak: 0 });
    expect(wipe.bandsPerFrame.peak).toBeLessThanOrEqual(4);
    expect(wipe.cpuCostPerFrame.mean).toBeLessThan(0.5);
    expect(wipe.busBytesPerSecond).toBe(9600 * 2 * 30);

    const push = cost({ kind: 'scroll', direction: 'up', durationMs: 200 });
    expect(push.pixelsPerFrame).toEqual({ mean: 57600, peak: 57600 });
    expect(push.renderedPixelsPerFrame.peak).toBe(57600); // every row comes from exactly one screen
    expect(push.cpuCostPerFrame).toEqual({ mean: 1, peak: 1 });

    const fade = cost({ kind: 'fade', durationMs: 200 });
    expect(fade.pixelsPerFrame.peak).toBe(57600);
    expect(fade.blendOpsPerFrame.peak).toBe(57600);
    expect(fade.renderedPixelsPerFrame.peak).toBe(115200); // both screens re-rendered
    expect(fade.cpuCostPerFrame.peak).toBe(2.5);
    expect(fade.tableBytes).toBe(6 + 8 + 2 * 6);
    expect(fade.flashBytes).toBe(fade.tableBytes);
  });

  it('estimates frame time in ms from the assumed display bus and CPU clocks, labelled as an assumption', () => {
    expect(target.displayBusHz).toMatchObject({ value: 12_000_000, confidence: 'inferred' });
    expect(target.cpuHz).toMatchObject({ value: 360_000_000, confidence: 'inferred' }); // profile cpu.mhz is unknown
    // the model reproduces the community measurement it is calibrated on: a 240x72 strip at 12 MHz took 23 ms
    expect((240 * 72 * 16 * 1000) / target.displayBusHz.value).toBeCloseTo(23.04, 2);
    const strip = cost({ kind: 'wipe', direction: 'down', durationMs: 100 });
    expect(strip.frameTimeMs.pushPeak).toBeCloseTo((strip.pixelsPerFrame.peak * 16 * 1000) / 12e6, 2);
    const push = cost({ kind: 'scroll', direction: 'up', durationMs: 200 });
    // full screen: push 57600 px x 16 bit / 12 MHz = 76.8 ms; render 57600 x 12 cycles / 360 MHz = 1.92 ms
    expect(push.frameTimeMs).toMatchObject({ pushPeak: 76.8, cpuPeak: 1.92, peak: 78.72 });
    expect(push.frameBudgetMs).toBe(33.33);
    expect(push.achievableHz).toBe(12);
    expect(push.timingBasis).toEqual({ displayBusHz: 12e6, cpuHz: 360e6 });
    expect(push.assumptions.join('\n')).toMatch(/peak frame time 78.72 ms exceeds the 33.33 ms budget of 30 fps/);
    expect(push.assumptions.join('\n')).toMatch(/12 MHz display bus .*\(not measured\)/);
    const fade = cost({ kind: 'fade', durationMs: 200 });
    expect(fade.frameTimeMs.cpuPeak).toBeGreaterThan(push.frameTimeMs.cpuPeak); // two renders + blends
    const wipe = cost({ kind: 'wipe', direction: 'down', durationMs: 200 });
    expect(wipe.frameTimeMs.peak).toBeLessThan(wipe.frameBudgetMs);
    expect(wipe.assumptions.join('\n')).not.toMatch(/exceeds the .* budget/);
    expect(cost({ kind: 'none' })).toMatchObject({ achievableHz: null, frameTimeMs: { mean: 0, peak: 0 } });
  });

  it('classifies cheap presets ok, blending expensive, and suggests a cheaper preset the model itself rates ok', () => {
    expect(cost({ kind: 'slide', direction: 'left' }).classification).toBe('ok');
    expect(cost({ kind: 'slide', direction: 'up' }).classification).toBe('ok');
    expect(cost({ kind: 'wipe', direction: 'right' }).classification).toBe('ok');
    expect(cost({ kind: 'scroll', direction: 'down' }).classification).toBe('ok');
    expect(cost({ kind: 'slide' }).alternative).toBeUndefined();

    const fade = cost({ kind: 'fade' });
    expect(fade.classification).toBe('expensive');
    expect(fade.reason).toMatch(/Blends up to 57600 pixels per frame \(100 % of the display\)/);
    expect(fade.reason).toMatch(/7680-byte band buffer/);
    expect(fade.alternative).toMatchObject({ kind: 'wipe', direction: 'down' });
    expect(fade.alternative!.note).toMatch(/0 bytes of extra RAM \(estimate\)/);
    expect(fade.alternative!.note).toMatch(/dithered dissolve is not available/);
    const alt = cost({ kind: fade.alternative!.kind, direction: fade.alternative!.direction });
    expect(alt.classification).toBe('ok');
    expect(alt.cpuCostPerFrame.mean).toBeLessThan(fade.cpuCostPerFrame.mean);

    const push = cost({ kind: 'scroll', direction: 'left' });
    expect(push.classification).toBe('expensive');
    expect(push.reason).toMatch(/x a plain full-screen redraw/);
    expect(push.alternative).toBeDefined();
    expect(['wipe', 'slide', 'scroll']).toContain(push.alternative!.kind);
    // thresholds are heuristics the caller can move
    expect(cost({ kind: 'fade' }, { thresholds: { expensiveBlendFraction: 2, expensiveCpu: 10 } }).classification).toBe('ok');
  });

  it('marks what the device cannot do as unsupported, with the reason first', () => {
    const scale = cost({ kind: 'custom', tracks: [{ target: 'to', property: 'w', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 200, value: 240, easing: 'linear' }] }] });
    expect(scale.classification).toBe('unsupported');
    expect(scale.reason).toMatch(/no scaler/);
    expect(scale.alternative).toMatchObject({ kind: 'wipe' });
    const noSprite = cost({ kind: 'sprite' });
    expect(noSprite.classification).toBe('unsupported');
    expect(noSprite.reason).toMatch(/no sprite asset/);
    expect(cost({ durationMs: 120000 }).classification).toBe('unsupported');
  });

  it('sizes sprite flash from the asset and flags sprites that do not fit', () => {
    const p = makeProject((q) => {
      q.assets.small = { id: 'small', name: 'spark', kind: 'sprite', path: 'assets/spark.bin', bytes: 0, width: 32, height: 256, frames: 8 }; // sheets: frames stacked vertically
      q.assets.big = { id: 'big', name: 'boom', kind: 'sprite', path: 'assets/boom.bin', bytes: 0, width: 120, height: 480, frames: 4 };
      q.assets.huge = { id: 'huge', name: 'movie', kind: 'sprite', path: 'assets/movie.bin', bytes: 0, width: 240, height: 2880, frames: 12 };
      q.assets.nosize = { id: 'nosize', name: 'x', kind: 'sprite', path: 'assets/x.bin', bytes: 0 };
      q.motions.s_small = motion('s_small', { kind: 'sprite', spriteAssetId: 'small' });
      q.motions.s_big = motion('s_big', { kind: 'sprite', spriteAssetId: 'big' });
      q.motions.s_huge = motion('s_huge', { kind: 'sprite', spriteAssetId: 'huge' });
      q.motions.s_nosize = motion('s_nosize', { kind: 'sprite', spriteAssetId: 'nosize' });
    });
    expect(spriteEnvOf(p, p.motions.s_small!)).toEqual({ frames: 8, width: 32, height: 32 });
    expect(spriteEnvOf(p, p.motions.s_nosize!)).toBeUndefined();
    // a sheet whose height does not divide by its frame count is not a valid sprite
    expect(spriteEnvOf({ assets: { odd: { ...p.assets.small!, id: 'odd', height: 250 } } }, motion('o', { kind: 'sprite', spriteAssetId: 'odd' }))).toBeUndefined();
    // ... and is reported with its real cause, not the generic "no sprite asset"
    const odd = estimateMotionCost(motion('o', { kind: 'sprite', spriteAssetId: 'odd' }), target, { project: { screens: {}, assets: { odd: { ...p.assets.small!, id: 'odd', height: 250 } } } });
    expect(odd.findings.map((f) => f.code)).toEqual(['sprite_invalid_sheet']);
    expect(odd.classification).toBe('unsupported');
    expect(odd.reason).toMatch(/250 does not divide by 8/);
    expect(estimateProjectMotionCost(p, 's_nosize', fm1).findings.map((f) => f.code)).toEqual(['sprite_missing']);
    const small = estimateProjectMotionCost(p, 's_small', fm1);
    expect(small).toMatchObject({ classification: 'ok', spriteFlashBytes: 8 * 32 * 32 * 2, extraRamBytes: 0 });
    expect(small.flashBytes).toBe(small.spriteFlashBytes + small.tableBytes);
    expect(small.assumptions.join(' ')).toMatch(/raw uncompressed/);
    const big = estimateProjectMotionCost(p, 's_big', fm1);
    expect(big).toMatchObject({ classification: 'expensive', spriteFlashBytes: 115200 });
    expect(big.reason).toMatch(/115200 bytes of flash \(25\.4 % of the application area\)/);
    const huge = estimateProjectMotionCost(p, 's_huge', fm1);
    expect(huge.classification).toBe('unsupported'); // 1.38 MB of frames in a 454 KB application area
    expect(huge.reason).toMatch(/1382400 bytes of flash/);
    expect(huge.alternative).toMatchObject({ kind: 'wipe' });
    expect(estimateProjectMotionCost(p, 's_nosize', fm1).classification).toBe('unsupported');
    expect(() => estimateProjectMotionCost(p, 'ghost', fm1)).toThrow(/not found/);
  });

  it('estimates widget tracks from the widget rectangle, and assumes the worst when it is unknown', () => {
    const p = makeProject((q) => {
      q.screens.home!.widgets.push({ id: 'w_knob', type: 'knob', name: 'Knob', x: 10, y: 10, w: 40, h: 40, visible: true, locked: false, props: {}, bindings: {} });
    });
    const tracks = (id: string): Motion['tracks'] => [{ target: id, property: 'x', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 200, value: 100, easing: 'linear' }] }];
    const known = estimateMotionCost(motion('m', { kind: 'custom', tracks: tracks('w_knob') }), target, { project: p });
    expect(known.classification).toBe('ok');
    expect(known.pixelsPerFrame.mean).toBe(1600);
    const unknown = estimateMotionCost(motion('m', { kind: 'custom', tracks: tracks('w_ghost') }), target, { project: p });
    expect(unknown.classification).toBe('expensive');
    expect(unknown.reason).toMatch(/size is unknown/);
  });
});
