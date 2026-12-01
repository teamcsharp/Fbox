import { describe, expect, it } from 'vitest';
import { cmd, createEmptyProject, getHardwareProfile, ProjectStore, Screen, type Widget } from '@fm1box/project-model';
import { getInstrumentTemplate } from '@fm1box/instruments';
import { computeBudget, designFingerprint, summarizeBudget, verdictText, type BuildMeasurement } from './index';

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

  it('marks only estimates as partial when a contribution of unknown size is left out', () => {
    const store = designProject(1, 2);
    const asset = { id: 'ast_x', name: 'No size', kind: 'image' as const, path: 'assets/x.png', bytes: 10 };
    store.apply({ label: 'asset', ops: [{ op: 'set', path: ['assets', 'ast_x'], value: asset }] });
    // an unsized image nobody uses is not part of the firmware
    let flash = computeBudget(store.project, profile).lines.find((l) => l.category === 'appFlash')!;
    expect(flash.items.some((i) => i.id === 'image:asset:ast_x')).toBe(false);
    expect(flash.partial).toBe(false);
    // placed on a screen it is: unknown size, the estimate is partial
    store.apply(cmd.addScreen(store.project, Screen.parse({ id: 's_img', name: 'Img', widgets: [widget('wi', 'image', 0, 0, { assetId: 'ast_x' })] })));
    flash = computeBudget(store.project, profile).lines.find((l) => l.category === 'appFlash')!;
    expect(flash.items.find((i) => i.id === 'image:asset:ast_x')?.value).toBeNull();
    expect(flash.partial).toBe(true);
    // a measured total already contains it
    const measured = computeBudget(store.project, profile, { measurements: { build: build({ designFingerprint: designFingerprint(store.project) }) } });
    expect(measured.lines.find((l) => l.category === 'appFlash')!.partial).toBe(false);
  });

  it('suggests reducing polyphony only when RAM or CPU is near or over its limit', () => {
    const store = new ProjectStore(createEmptyProject('Poly', 'prj_poly'));
    const graph = { ...getInstrumentTemplate('fm1box.fmBell')!.build('g1'), name: 'Poly' };
    store.apply({ label: 'graph', ops: [{ op: 'set', path: ['graphs', 'g1'], value: graph }] });
    const relaxed = computeBudget(store.project, profile);
    expect(relaxed.errors).toEqual([]);
    expect(relaxed.lines.find((l) => l.category === 'staticRam')!.items.some((i) => /\(8 voices\)/.test(i.label))).toBe(true);
    expect(relaxed.suggestions.some((s) => /polyphony/.test(s.title))).toBe(false);
    const tight = computeBudget(store.project, profile, { measurements: { runtime: { at: 'x', source: 'emulator', cpuIdleFraction: 0.05, designFingerprint: designFingerprint(store.project) } } });
    expect(tight.lines.find((l) => l.category === 'dspCpu')!.status).toBe('warn');
    expect(tight.suggestions.some((s) => /Reduce polyphony of "Poly"/.test(s.title))).toBe(true);
  });

  it('never reports CPU load as 0% just because there are no DSP graphs', () => {
    const cpu = computeBudget(designProject().project, profile).lines.find((l) => l.category === 'dspCpu')!;
    expect(cpu.used).toBeNull();
    expect(cpu.source).toBe('unknown');
    expect(cpu.notes[0]).toMatch(/no DSP graphs to estimate, and the platform and engine load is unknown/);
  });

  it('blocks deployment on a measured CPU overrun and on audio underruns of the current design (R14.5)', () => {
    const store = designProject();
    const fp = designFingerprint(store.project);
    const current = build({ designFingerprint: fp });
    const r = computeBudget(store.project, profile, { measurements: { build: current, runtime: { at: 'x', source: 'device', designFingerprint: fp, cpuIdleFraction: 0, audioUnderruns: 500 } } });
    const cpu = r.lines.find((l) => l.category === 'dspCpu')!;
    expect(cpu.status).toBe('over');
    expect(r.verdict.deployable).toBe(false);
    expect(r.verdict.state).toBe('over');
    expect(r.verdict.blockers).toContain('CPU is over budget: 100% busy measured on the device, no headroom left for the audio deadline.');
    expect(r.verdict.blockers.some((b) => /^500 audio underruns recorded on the device running this design/.test(b))).toBe(true);
    expect(verdictText(r.verdict)).toBe('Over budget');

    // underruns alone (headroom left) block too, and an emulator run says that it blocks
    const emu = computeBudget(store.project, profile, { measurements: { build: current, runtime: { at: 'x', source: 'emulator', designFingerprint: fp, cpuIdleFraction: 0.5, audioUnderruns: 1 } } });
    expect(emu.lines.find((l) => l.category === 'dspCpu')!.status).toBe('ok');
    expect(emu.verdict.deployable).toBe(false);
    expect(emu.verdict.state).toBe('over');
    expect(emu.verdict.reason).toMatch(/^1 audio underrun recorded on the emulator running this design: the audio deadline was missed\. Emulator underruns block deployment too/);

    // a clean run of the current design does not block
    const clean = computeBudget(store.project, profile, { measurements: { build: current, runtime: { at: 'x', source: 'device', designFingerprint: fp, cpuIdleFraction: 0.3, audioUnderruns: 0 } } });
    expect(clean.verdict.deployable).toBe(true);

    // underruns of an older design are a warning (re-run), not a blocker
    const old = computeBudget(store.project, profile, { measurements: { build: current, runtime: { at: 'x', source: 'device', designFingerprint: 'fp1-00000000000000000000000000000000', cpuIdleFraction: 0.5, audioUnderruns: 3 } } });
    expect(old.verdict.deployable).toBe(true);
    expect(old.verdict.warnings.join(' ')).toMatch(/3 audio underruns recorded in the last runtime test, on an older design/);
  });

  it('a measured verdict names what is unknown instead of claiming a full pass (R14.2)', () => {
    const store = designProject();
    const r = computeBudget(store.project, profile, { measurements: { build: build({ designFingerprint: designFingerprint(store.project), appSlotBytes: profile.memory.flashAppBytes.value!, layout: 'official' }) } });
    expect(r.verdict.deployable).toBe(true);
    expect(r.verdict.state).toBe('ok');
    expect(r.verdict.unknown).toEqual(['dynamicRam', 'stack', 'dspCpu']);
    expect(r.verdict.warnings).toContain('Not measured: heap high-water mark, stack high-water mark, CPU load. They are unknown, so the verdict does not cover them; run a runtime test in the emulator or on a device to measure them.');
    expect(verdictText(r.verdict)).toBe('Measured within budget · heap, stack, CPU unknown');
    // everything measured: the plain text
    const fp = designFingerprint(store.project);
    const full = computeBudget(store.project, profile, { measurements: {
      build: build({ designFingerprint: fp, stackBytes: 8192, heapBytes: 4096, appSlotBytes: profile.memory.flashAppBytes.value! }),
      runtime: { at: 'x', source: 'device', designFingerprint: fp, cpuIdleFraction: 0.5, stackHighWaterBytes: 1000, heapHighWaterBytes: 0, audioUnderruns: 0 },
    } });
    expect(full.verdict.unknown).toEqual([]);
    expect(verdictText(full.verdict)).toBe('Within budget (measured)');
  });

  it('judges app flash against the measured package\'s own app slot and says so when it differs from the profile (R14.4)', () => {
    const store = designProject();
    const fp = designFingerprint(store.project);
    const profileLimit = profile.memory.flashAppBytes.value!;
    // 470 000 B fits the community layout's 581 564-byte slot but not the profile's layout
    const r = computeBudget(store.project, profile, { measurements: { build: build({ designFingerprint: fp, appImageBytes: 470_000, appSlotBytes: 0x8dfbc, layout: 'community-fm1' }) } });
    const flash = r.lines.find((l) => l.category === 'appFlash')!;
    expect(flash.limit).toBe(0x8dfbc);
    expect(flash.limitConfidence).toBe('measured');
    expect(flash.limitEvidence).toBe('app slot of the measured package (layout community-fm1)');
    expect(flash.status).toBe('ok');
    expect(flash.notes.join(' ')).toMatch(new RegExp(`usable application area is ${profileLimit} bytes .*different layout, so its own slot is the limit`));
    expect(r.verdict.warnings.some((w) => w.startsWith(`App flash is judged against the measured package's app slot (581564 B, layout community-fm1), not the hardware profile's ${profileLimit} bytes`))).toBe(true);
    expect(r.lines.find((l) => l.category === 'storage')!.limit).toBe(0x8dfbc);
    // over the package's slot: blocked
    const over = computeBudget(store.project, profile, { measurements: { build: build({ designFingerprint: fp, appImageBytes: 0x8dfbc + 1, appSlotBytes: 0x8dfbc, layout: 'community-fm1' }) } });
    expect(over.verdict.deployable).toBe(false);
    expect(over.verdict.reason).toBe(`App flash is over budget: ${0x8dfbc + 1} of ${0x8dfbc} bytes.`);
    // no slot stated: the profile limit, with a warning that names it
    const noSlot = computeBudget(store.project, profile, { measurements: { build: build({ designFingerprint: fp }) } });
    expect(noSlot.lines.find((l) => l.category === 'appFlash')!.limit).toBe(profileLimit);
    expect(noSlot.verdict.warnings.some((w) => w.startsWith('The measured build does not state its package\'s app slot'))).toBe(true);
  });

  it('a stale runtime measurement does not hide an estimated CPU overrun of the current design', () => {
    const store = new ProjectStore(createEmptyProject('Cpu', 'prj_cpu'));
    const graph = { ...getInstrumentTemplate('fm1box.fmKeys')!.build('g1'), name: 'Keys' };
    store.apply({ label: 'graph', ops: [{ op: 'set', path: ['graphs', 'g1'], value: graph }] });
    // a profile with a known (very slow) clock, so the estimate is a load figure, and over
    const slow = { ...profile, cpu: { ...profile.cpu, mhz: { value: 1, confidence: 'inferred' as const, evidence: 'test profile' } } };
    const fp = designFingerprint(store.project);
    const estimateOnly = computeBudget(store.project, slow);
    expect(estimateOnly.lines.find((l) => l.category === 'dspCpu')!.status).toBe('over');
    const stale = computeBudget(store.project, slow, { measurements: {
      build: build({ designFingerprint: fp }), runtime: { at: 'x', source: 'device', designFingerprint: 'fp1-00000000000000000000000000000000', cpuIdleFraction: 0.8 },
    } });
    const cpu = stale.lines.find((l) => l.category === 'dspCpu')!;
    expect(cpu.used).toBeCloseTo(0.2); // the old measured figure is still shown, labelled stale
    expect(cpu.stale).toBe(true);
    expect(cpu.status).toBe('over');
    expect(stale.verdict.deployable).toBe(false);
    expect(stale.verdict.blockers[0]).toMatch(/^CPU is over budget: the current design is estimated at \d+% \(estimate, worst case\); the last runtime test was of an older design\.$/);
    // a CURRENT measurement is authoritative over the estimate
    const current = computeBudget(store.project, slow, { measurements: { build: build({ designFingerprint: fp }), runtime: { at: 'x', source: 'device', designFingerprint: fp, cpuIdleFraction: 0.8 } } });
    expect(current.lines.find((l) => l.category === 'dspCpu')!.status).toBe('ok');
  });

  it('summary is compact and machine-readable', () => {
    const s = summarizeBudget(computeBudget(designProject().project, profile));
    expect(s.lines).toHaveLength(8);
    expect(JSON.stringify(s).length).toBeLessThan(4000);
  });
});
