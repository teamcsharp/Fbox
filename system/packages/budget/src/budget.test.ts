import { describe, expect, it } from 'vitest';
import { cmd, createEmptyProject, getHardwareProfile, ProjectStore, Screen, type Widget } from '@fm1box/project-model';
import { computeBudget, designFingerprint, summarizeBudget, type BuildMeasurement } from './index';

const profile = getHardwareProfile('fm1');
const widget = (id: string, type: Widget['type'], x: number, y: number, props: Record<string, unknown> = {}): Widget =>
  ({ id, type, name: id, x, y, w: 60, h: 14, visible: true, locked: false, props, bindings: {} });

function designProject(screens = 3, widgetsPerScreen = 12) {
  const store = new ProjectStore(createEmptyProject('Budget', 'prj_budget'));
  for (let s = 0; s < screens; s++) {
    const ws: Widget[] = [];
    for (let i = 0; i < widgetsPerScreen; i++) ws.push(widget(`s${s}w${i}`, i % 3 === 0 ? 'text' : i % 3 === 1 ? 'rect' : 'meter', (i % 4) * 60, Math.floor(i / 4) * 20, { text: `Label ${i}`, value: 0.5 }));
    store.apply(cmd.addScreen(store.project, Screen.parse({ id: `s${s}`, name: `Screen ${s}`, widgets: ws })));
  }
  store.apply(cmd.putMotion({ id: 'm1', name: 'Slide', kind: 'slide', direction: 'left', durationMs: 200, easing: 'easeInOut', tracks: [] }));
  return store;
}

const build = (over: Partial<BuildMeasurement> = {}): BuildMeasurement => ({
  at: '2026-12-01T00:00:00Z', projectRevision: null, target: 'test', appImageBytes: 200_000, staticRamBytes: 100_000,
  flashByCategory: { 'app code': 60_000, 'platform': 120_000, 'graphics assets': 20_000 }, ramByCategory: { '.bss': 90_000, '.data': 10_000 },
  topSymbols: [{ name: 'render_voice', bytes: 4096, region: 'flash', object: 'dsp.o' }, { name: 'voice_state', bytes: 20_000, region: 'ram', object: 'dsp.o' }], ...over,
});

describe('budget engine', () => {
  it('uses usable application flash as the limit, never the physical flash size', () => {
    const report = computeBudget(designProject().project, profile);
    const flash = report.lines.find((l) => l.category === 'appFlash')!;
    expect(flash.limit).toBe(profile.memory.flashAppBytes.value);
    expect(flash.limit).toBeLessThan(profile.memory.flashPhysicalBytes.value!);
    expect(flash.source).toBe('estimate');
    expect(flash.used).toBeGreaterThan(0);
    expect(flash.items.some((i) => i.kind === 'screen' && i.children && i.children.length > 0)).toBe(true);
  });

  it('labels unknown values as unknown instead of guessing', () => {
    const report = computeBudget(designProject().project, profile);
    for (const cat of ['stack', 'dynamicRam'] as const) {
      const l = report.lines.find((x) => x.category === cat)!;
      expect(l.used).toBeNull();
      expect(l.source).toBe('unknown');
      expect(l.status).toBe('unknown');
      expect(l.notes.join(' ')).toMatch(/Unknown/);
    }
    expect(report.ramTotal.includesUnknown).toBe(true);
  });

  it('never counts RAM buffers as flash', () => {
    const report = computeBudget(designProject().project, profile);
    const flash = report.lines.find((l) => l.category === 'appFlash')!;
    const ids = JSON.stringify(flash.items.map((i) => i.id));
    expect(ids).not.toMatch(/band-buffer|audio-block|graph-buffers|graph-state/);
    const graphics = report.lines.find((l) => l.category === 'graphics')!;
    expect(graphics.items.some((i) => i.id === 'band-buffer')).toBe(true);
    const audio = report.lines.find((l) => l.category === 'audioBuffers')!;
    expect(audio.items.some((i) => i.id === 'audio-block')).toBe(true);
  });

  it('blocks deployment until a current measured build exists, then allows it when within limits', () => {
    const store = designProject();
    const estimateOnly = computeBudget(store.project, profile, { revision: store.revision });
    expect(estimateOnly.verdict.deployable).toBe(false);
    expect(estimateOnly.verdict.blockers.join(' ')).toMatch(/No measured build/);

    const measured = computeBudget(store.project, profile, { revision: store.revision, measurements: { build: build({ projectRevision: store.revision, designFingerprint: designFingerprint(store.project) }) } });
    const flash = measured.lines.find((l) => l.category === 'appFlash')!;
    expect(flash.source).toBe('measured');
    expect(flash.used).toBe(200_000);
    expect(flash.items.some((i) => i.source === 'measured' && i.label === 'render_voice')).toBe(true);
    expect(measured.verdict.deployable).toBe(true);

    // design changed after the build → stale measurement blocks deployment again
    const computeFingerprintBase = store.project;
    store.apply(cmd.addScreen(store.project, Screen.parse({ id: 's_new', name: 'Added after build', widgets: [widget('nw', 'text', 0, 0, { text: 'x' })] })));
    const builtFrom = designFingerprint(computeFingerprintBase);
    const stale = computeBudget(store.project, profile, { revision: store.revision, measurements: { build: build({ projectRevision: store.revision - 1, designFingerprint: builtFrom }) } });
    expect(stale.verdict.deployable).toBe(false);
    expect(stale.verdict.blockers.join(' ')).toMatch(/rebuild/i);
  });

  it('flags over-budget firmware and blocks deployment (negative test N3)', () => {
    const store = designProject();
    const over = computeBudget(store.project, profile, {
      revision: store.revision,
      measurements: { build: build({ projectRevision: store.revision, designFingerprint: designFingerprint(store.project), appImageBytes: profile.memory.flashAppBytes.value! + 1, staticRamBytes: profile.memory.ramBytes.value! + 10 }) },
    });
    expect(over.lines.find((l) => l.category === 'appFlash')!.status).toBe('over');
    expect(over.ramTotal.status).toBe('over');
    expect(over.verdict.deployable).toBe(false);
    expect(over.verdict.blockers.filter((b) => /over budget/.test(b)).length).toBeGreaterThanOrEqual(2);
    // suggestions exist but nothing in the project was changed
    expect(over.suggestions.length).toBeGreaterThan(0);
    expect(store.project.screenOrder).toHaveLength(3);
  });

  it('shows measured CPU from the emulator as observed, with the emulation caveat', () => {
    const store = designProject();
    const r = computeBudget(store.project, profile, { measurements: { runtime: { at: 'x', source: 'emulator', cpuIdleFraction: 0.4, audioUnderruns: 2 } } });
    const cpu = r.lines.find((l) => l.category === 'dspCpu')!;
    expect(cpu.used).toBeCloseTo(0.6);
    expect(cpu.source).toBe('measured');
    expect(cpu.confidence).toBe('observed');
    expect(cpu.notes.join(' ')).toMatch(/not proof of hardware timing/);
    expect(r.verdict.warnings.join(' ')).toMatch(/underruns/);
  });

  it('recomputes cached estimates fast after a small edit (target ≤ 500 ms; measured)', () => {
    const store = designProject(12, 40);
    const cold = computeBudget(store.project, profile);
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      store.apply(cmd.setWidgetRects(store.project, 's0', [{ id: 's0w1', x: i }]));
      times.push(computeBudget(store.project, profile).computeMs);
    }
    times.sort((a, b) => a - b);
    const p50 = times[10]!, p95 = times[18]!;
    expect(p95).toBeLessThan(500);
    expect(p50).toBeLessThanOrEqual(cold.computeMs + 5); // warm (11 of 12 screens cached) is not slower than cold
    console.log(`budget recompute: cold ${cold.computeMs.toFixed(1)} ms, warm p50 ${p50.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms (12 screens × 40 widgets)`);
  });

  it('summary is compact and machine-readable', () => {
    const s = summarizeBudget(computeBudget(designProject().project, profile));
    expect(s.lines).toHaveLength(8);
    expect(JSON.stringify(s).length).toBeLessThan(4000);
  });
});
