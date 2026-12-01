/**
 * composer.verify: component, integration and regression checks of a composition, each with its numbers and the
 * tolerances it is held to. Emulator checks run through the Twin's tools (twin.open / input / screenshot /
 * renderAudio); when they are not registered those checks are BLOCKED with that reason — never skipped silently.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { analyzeAudio, type AudioAnalysis } from '@fm1box/instruments';
import { createEmptyProject, getHardwareProfile } from '@fm1box/project-model';
import type { ToolContext } from '@fm1box/tools';
import { buildProject, locatePlatform } from '@fm1box/sdk/node';
import type { ComposerService } from './node.ts';
import type { CompositionElement, ExtractionPlan, VerificationCheck } from './model.ts';
import { generateComposition } from './adapters.ts';
import { compareImages, compileWasi, decodePng, decodeWav, litPixels, runWasi } from './verify.ts';

const sha256 = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const AUDIO = new Set(['instrument', 'dsp', 'effect']);
const SCREEN = new Set(['screen', 'widget']);
/** The MIDI script every audio check plays: C4 held 0.8 s. */
export const NOTE_SCRIPT = { note: 60, onMs: 200, offMs: 1000, durationMs: 2000, expectedHz: 261.63 };
/** Tool error codes that mean "this installation cannot build / emulate", not "the composition is wrong". */
export const ENVIRONMENT_CODES = new Set(['toolchain_missing', 'platform_missing', 'sdk_resources_missing', 'no_core', 'twin_worker_unavailable', 'tool_unavailable', 'hash-mismatch', 'unsupported-host']);
/** Panel key the screen regression holds (key.07 = C4 at octave 0). */
export const SCREEN_KEY = 'key.07';
/** Tolerances (explicit, recorded with every result). */
export const TOLERANCES = {
  pitchRel: 0.01,          // fundamental within 1 % (~17 cents) of the expected / original
  minRms: 0.005,           // a held note is audible (linear RMS)
  tailRms: 0.002,          // silence after the release (composed / harness only: the original's effects ring on)
  onsets: 'equal',         // the same number of note onsets in original and composed
  level: 'reported, not gated: the output gain belongs to each host (Felucca: MASTER pot, track LEVEL, mixer; composer: the element options gainShift / mixGain)',
  lcdRatio: 0.999,         // LCD regression: at most 0.1 % of the pixels may differ
};

type Emu = { open(pkg: string, label: string): Promise<string>; shot(id: string, name: string): Promise<{ img: ReturnType<typeof decodePng>; path: string; sha256: string }>; input(id: string, script: unknown[], settleMs: number): Promise<void>; render(id: string, script: unknown[], durationMs: number, name: string): Promise<{ left: Float32Array; right: Float32Array; sampleRate: number; path: string; sha256: string }>; close(id: string): Promise<void> };

/** Run the checks; returns the summary, the checks and (record) where the record and the project tests went. */
export async function runVerification(s: ComposerService, opts: { ids?: string[]; elements?: string[]; levels?: Array<'component' | 'integration' | 'regression'>; record?: boolean; build?: boolean }, ctx: ToolContext): Promise<Record<string, unknown>> {
  const project = s.host.requireProject();
  const dir = s.host.requireProjectDir();
  const c = s.composition();
  const levels = new Set(opts.levels ?? ['component', 'integration', 'regression']);
  const els = c.elements.filter((e) => e.mode === 'source' && (!opts.elements || opts.elements.includes(e.id)));
  const plans: Record<string, ExtractionPlan> = {};
  for (const e of els) plans[e.id] = await s.plan(e.analysisKey, e.entityId, (e.options.extraSeeds as string[] | undefined) ?? [], ctx);
  const reports = join(dir, 'reports', 'composer');
  mkdirSync(reports, { recursive: true });
  const rel = (abs: string): string => abs.slice(dir.length + 1).replace(/\\/g, '/');
  const twin = s.has('twin.open') && s.has('twin.screenshot') && s.has('twin.renderAudio') && s.has('twin.input');
  const noTwin = 'the Twin is not available here (twin.* tools are not registered): emulator checks cannot run';
  const emu: Emu = {
    open: async (pkg, label) => (await s.tool<{ sessionId: string }>('twin.open', { path: pkg, bootMs: 3000, label: label.slice(0, 80) }, ctx)).sessionId,
    shot: async (id, name) => {
      const r = await s.tool<{ path: string; sha256: string }>('twin.screenshot', { sessionId: id, scale: 1, path: `reports/composer/screens/${name}.png` }, ctx);
      return { img: decodePng(new Uint8Array(readFileSync(r.path))), path: rel(r.path), sha256: r.sha256 };
    },
    input: async (id, script, settleMs) => { await s.tool('twin.input', { sessionId: id, script, settleMs }, ctx); },
    render: async (id, script, durationMs, name) => {
      const r = await s.tool<{ path: string; sha256: string }>('twin.renderAudio', { sessionId: id, script, durationMs, format: 'float32', path: `reports/composer/audio/${name}.wav` }, ctx);
      const w = decodeWav(new Uint8Array(readFileSync(r.path)));
      return { left: w.channels[0]!, right: w.channels[1] ?? w.channels[0]!, sampleRate: w.sampleRate, path: rel(r.path), sha256: r.sha256 };
    },
    close: async (id) => { await s.tool('twin.close', { sessionId: id }, ctx).catch(() => undefined); },
  };

  // ---- the checks, declared lazily so `ids` can pick any of them ------------------------------------------
  interface Spec { id: string; level: VerificationCheck['level']; element: string | null; what: string; run: () => Promise<Omit<VerificationCheck, 'id' | 'level' | 'element' | 'what'>> }
  const specs: Spec[] = [];
  const memo = new Map<string, Promise<unknown>>();
  const once = <T>(k: string, f: () => Promise<T>): Promise<T> => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k) as Promise<T>; };

  const audioOf = async (pkg: string, label: string): Promise<{ held: AudioAnalysis; tail: AudioAnalysis; whole: AudioAnalysis; path: string; sha256: string }> => {
    const id = await emu.open(pkg, label);
    try {
      const r = await emu.render(id, [{ atMs: NOTE_SCRIPT.onMs, midi: [0x90, NOTE_SCRIPT.note, 100] }, { atMs: NOTE_SCRIPT.offMs, midi: [0x80, NOTE_SCRIPT.note, 0] }], NOTE_SCRIPT.durationMs, label);
      const sl = (a: number, b: number) => ({ left: r.left.subarray(Math.floor(a * r.sampleRate / 1000), Math.floor(b * r.sampleRate / 1000)), right: r.right.subarray(Math.floor(a * r.sampleRate / 1000), Math.floor(b * r.sampleRate / 1000)), sampleRate: r.sampleRate });
      return { held: analyzeAudio(sl(NOTE_SCRIPT.onMs + 150, NOTE_SCRIPT.offMs)), tail: analyzeAudio(sl(NOTE_SCRIPT.offMs + 600, NOTE_SCRIPT.durationMs)), whole: analyzeAudio({ left: r.left, right: r.right, sampleRate: r.sampleRate }), path: r.path, sha256: r.sha256 };
    } finally { await emu.close(id); }
  };
  const screensOf = async (pkg: string, label: string): Promise<Record<string, { img: ReturnType<typeof decodePng>; path: string; sha256: string }>> => {
    const id = await emu.open(pkg, label);
    try {
      const out: Record<string, { img: ReturnType<typeof decodePng>; path: string; sha256: string }> = {};
      // panel input, as a player would: hold the C4 key (key.07), release it, press OCT+
      out.boot = await emu.shot(id, `${label}-boot`);
      await emu.input(id, [{ atMs: 0, control: SCREEN_KEY, action: 'press' }], 400);
      out.note = await emu.shot(id, `${label}-key-held`);
      await emu.input(id, [{ atMs: 0, control: SCREEN_KEY, action: 'release' }, { atMs: 150, control: 'button.OCT_UP', action: 'tap', holdMs: 80 }], 700);
      out.control = await emu.shot(id, `${label}-oct-up`);
      return out;
    } finally { await emu.close(id); }
  };

  /** Build one element alone with the composer host (a template project under build/composer-harness/<el>). */
  const harness = (e: CompositionElement): Promise<{ ok: boolean; pkg: string | null; sha256: string | null; appBytes: number | null; errors: string[]; ms: number }> => once(`harness:${e.id}`, async () => {
    const hdir = join(dir, 'build', 'composer-harness', e.id);
    rmSync(join(hdir, 'src'), { recursive: true, force: true });
    rmSync(join(hdir, 'composer'), { recursive: true, force: true });
    const plan = plans[e.id]!;
    const sources = new Map<string, string>();
    for (const f of [...plan.files.map((x) => x.path), ...plan.upstreamTests.map((t) => t.file)]) sources.set(`${plan.firmware.key}|${f}`, await s.fileText(plan.firmware.key, f));
    const gen = generateComposition({ elements: [e], plans: { [e.id]: plan }, controlMap: [], controls: getHardwareProfile(project.hardwareProfileId).controls, mode: 'app', sources });
    for (const f of gen.files) {
      const out = join(hdir, f.path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, f.content !== undefined ? Buffer.from(f.content, 'utf8') : Buffer.from(await s.fileBytes(f.copy!.analysisKey, f.copy!.treePath)));
    }
    const t0 = Date.now();
    const r = await buildProject(createEmptyProject(`Harness ${e.id}`, `prj_harness_${e.id}`, new Date('2026-12-01T00:00:00Z')), { projectDir: hdir, toolchains: s.toolchains(), cacheDir: s.host.cacheDir('sdk-build'), platform: locatePlatform({ resourcesDir: s.host.resourcesDir }), nativeDir: s.sdkNativeDir() ?? undefined, signal: ctx.signal });
    const m = r.manifest;
    return { ok: m.ok, pkg: m.package ? join(hdir, m.package.path) : null, sha256: m.package?.sha256 ?? null, appBytes: m.package?.appBytes ?? null, errors: m.diagnostics.filter((d) => d.severity === 'error').slice(0, 6).map((d) => `${d.file}:${d.line}: ${d.message}`), ms: Date.now() - t0 };
  });
  const projectBuild = (): Promise<{ ok: boolean; pkg: string | null; sha256: string | null; appBytes: number | null; summary: unknown }> => once('project-build', async () => {
    if (opts.build !== false) {
      const r = await s.tool<{ ok: boolean; package: { path: string; sha256: string; appBytes: number } | null; firstErrors?: unknown[] }>('build.run', {}, ctx);
      return { ok: r.ok, pkg: r.package ? join(dir, r.package.path) : null, sha256: r.package?.sha256 ?? null, appBytes: r.package?.appBytes ?? null, summary: { firstErrors: r.firstErrors } };
    }
    const m = JSON.parse(readFileSync(join(dir, 'build', 'build-manifest.json'), 'utf8')) as { ok: boolean; package: { path: string; sha256: string; appBytes: number } | null };
    return { ok: m.ok, pkg: m.package ? join(dir, m.package.path) : null, sha256: m.package?.sha256 ?? null, appBytes: m.package?.appBytes ?? null, summary: 'last build (build: false)' };
  });

  for (const e of els) {
    const plan = plans[e.id]!;
    if (plan.role === 'control-map') continue;    // data only: exercised by integration:screen (OCT+)
    // ---- component: copies ----
    specs.push({ id: `component:${e.id}:copies`, level: 'component', element: e.id, what: 'copied files are byte-identical to the original tree', run: async () => {
      const rows = [];
      for (const f of plan.files.filter((x) => x.copy === 'whole')) {
        const p = join(dir, 'composer', e.id, f.path.slice(f.path.lastIndexOf('/') + 1));
        const orig = sha256(await s.fileBytes(plan.firmware.key, f.path));
        const copy = existsSync(p) ? sha256(readFileSync(p)) : null;
        rows.push({ file: f.path, original: orig, copy, identical: orig === copy });
      }
      const ok = rows.every((r) => r.identical);
      return { status: ok ? 'PASS' : 'FAIL', measured: { files: rows }, tolerances: { identical: true }, evidence: rows.map((r) => r.file), reason: ok ? undefined : 'run composer.generateAdapters (a copy is missing or changed)' };
    } });
    // ---- component: the original's own tests with golden output, compiled to WASI ----
    const golden = plan.upstreamTests.find((t) => t.golden && /host/i.test(t.file)) ?? plan.upstreamTests.find((t) => t.golden);
    if (golden && plan.adapters.some((a) => a.id === 'tables.felucca-engines')) {
      specs.push({ id: `component:${e.id}:upstream-test`, level: 'component', element: e.id, what: `the original's own test ${golden.file} against ${golden.golden}, with the copied files and the composer's generated tables, compiled to wasm32-wasi and run in the WASI sandbox`, run: async () => {
        const zig = await s.zig();
        if (!zig) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'zig (host C compiler for the WASI harness) is not provisioned: toolchain.provision zig-0.17.1' };
        const tree = await s.tree(plan.firmware.key);
        const wdir = join(s.host.cacheDir('composer'), 'wasi', `${e.id}-${sha256(plan.id).slice(0, 10)}`);
        rmSync(wdir, { recursive: true, force: true });
        const ti = tree.ctx.fileIndex.get(golden.file)!;
        const need = [golden.file, ...tree.ctx.closure(ti).map((i) => tree.ctx.model.files[i]!.path)];
        const copied = new Set(plan.files.filter((f) => f.copy === 'whole').map((f) => f.path));
        for (const p of need) {
          const out = join(wdir, 'tree', p);
          mkdirSync(dirname(out), { recursive: true });
          const projCopy = join(dir, 'composer', e.id, p.slice(p.lastIndexOf('/') + 1));
          writeFileSync(out, copied.has(p) && existsSync(projCopy) ? readFileSync(projCopy) : Buffer.from(await s.fileBytes(plan.firmware.key, p)));
        }
        mkdirSync(join(wdir, 'gen'), { recursive: true });
        writeFileSync(join(wdir, 'gen', 'fe_tables.h'), s.feTables());
        const comp = await compileWasi(zig, [join(wdir, 'tree', golden.file)], [join(wdir, 'gen')], join(wdir, 'test.wasm'), { signal: ctx.signal });
        if (!comp.ok) return { status: 'FAIL', measured: { compileLog: comp.log.slice(-1500) }, tolerances: {}, evidence: [], reason: 'the original test does not compile against the copied files' };
        const run = await runWasi(join(wdir, 'test.wasm'), join(wdir, 'stdout.txt'));
        const got = run.stdout.trim().split(/\r?\n/);
        const gold = (await s.fileText(plan.firmware.key, golden.golden!)).trim().split(/\r?\n/);
        const tag = plan.entity.name.toLowerCase().replace(/[^a-z0-9]+/g, '');
        let same = 0, mine = 0, mineSame = 0;
        const diffs: string[] = [];
        gold.forEach((l, k) => { const ok = got[k] === l; if (ok) same++; else if (diffs.length < 5) diffs.push(`${l} | ${got[k] ?? '(missing)'}`); if (l.startsWith(`${tag}/`)) { mine++; if (ok) mineSame++; } });
        const pass = mine > 0 && mineSame === mine;
        writeFileSync(join(reports, `${e.id}-upstream-test.txt`), run.stdout);
        return { status: pass ? 'PASS' : 'FAIL', measured: { goldenLines: gold.length, outputLines: got.length, identicalLines: same, elementLines: mine, elementIdentical: mineSame, exitCode: run.exitCode, compileMs: comp.ms, runMs: run.ms, firstDifferences: diffs }, tolerances: { elementLinesIdentical: 'all (bit-exact hash of every render)' }, evidence: [golden.file, golden.golden!, `reports/composer/${e.id}-upstream-test.txt`], reason: pass ? undefined : 'renders differ from the original golden file' };
      } });
    }
    // ---- component: the element alone with its adapter, built for the target and run in the emulator ----
    specs.push({ id: `component:${e.id}:harness-build`, level: 'component', element: e.id, what: 'the element alone with its adapter and the composer host, built with the SDK (template project under build/composer-harness)', run: async () => {
      const h = await harness(e);
      return { status: h.ok ? 'PASS' : 'FAIL', measured: { packageSha256: h.sha256, appBytes: h.appBytes, ms: h.ms, errors: h.errors }, tolerances: {}, evidence: h.pkg ? [rel(h.pkg)] : [], reason: h.ok ? undefined : h.errors[0] };
    } });
    specs.push({ id: `component:${e.id}:harness-run`, level: 'component', element: e.id, what: AUDIO.has(e.role) ? `the harness in the emulator: MIDI note ${NOTE_SCRIPT.note} -> pitch, level, silence after release` : 'the harness in the emulator: the element draws the panel', run: async () => {
      if (!twin) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: noTwin };
      const h = await harness(e);
      if (!h.ok || !h.pkg) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'the harness did not build' };
      if (AUDIO.has(e.role)) {
        const a = await audioOf(h.pkg, `harness-${e.id}`);
        const f0 = a.held.fundamentalHz;
        const pitchOk = f0 !== null && Math.abs(f0 / NOTE_SCRIPT.expectedHz - 1) <= TOLERANCES.pitchRel;
        const pass = pitchOk && a.held.rms >= TOLERANCES.minRms && a.tail.rms <= TOLERANCES.tailRms;
        return { status: pass ? 'PASS' : 'FAIL', measured: { fundamentalHz: f0, expectedHz: NOTE_SCRIPT.expectedHz, rmsHeld: +a.held.rms.toFixed(5), peakHeld: +a.held.peak.toFixed(5), rmsTail: +a.tail.rms.toFixed(6), clipping: a.whole.clipping, spectralPeakHz: a.held.spectralPeakHz }, tolerances: { pitchRel: TOLERANCES.pitchRel, minRms: TOLERANCES.minRms, tailRms: TOLERANCES.tailRms }, evidence: [a.path] };
      }
      const id = await emu.open(h.pkg, `harness-${e.id}`);
      try {
        const shot = await emu.shot(id, `harness-${e.id}`);
        const lit = litPixels(shot.img);
        return { status: lit > 100 ? 'PASS' : 'FAIL', measured: { litPixels: lit, sha256: shot.sha256 }, tolerances: { minLitPixels: 100 }, evidence: [shot.path] };
      } finally { await emu.close(id); }
    } });
  }

  // ---- integration ---------------------------------------------------------------------------------------------
  specs.push({ id: 'integration:build', level: 'integration', element: null, what: 'build.run of the project with every element (SDK, felucca-bsp platform)', run: async () => {
    if (!s.has('build.run') && opts.build !== false) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'build.run is not registered' };
    const b = await projectBuild();
    return { status: b.ok ? 'PASS' : 'FAIL', measured: { packageSha256: b.sha256, appBytes: b.appBytes, detail: b.summary }, tolerances: {}, evidence: b.pkg ? [rel(b.pkg)] : [] };
  } });
  if (els.some((e) => AUDIO.has(e.role))) specs.push({ id: 'integration:audio', level: 'integration', element: null, what: `the composed firmware in the emulator: MIDI note ${NOTE_SCRIPT.note}`, run: async () => {
    if (!twin) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: noTwin };
    const b = await projectBuild();
    if (!b.ok || !b.pkg) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'the project did not build' };
    const a = await once('project-audio', () => audioOf(b.pkg!, 'composed'));
    const f0 = a.held.fundamentalHz;
    const pass = f0 !== null && Math.abs(f0 / NOTE_SCRIPT.expectedHz - 1) <= TOLERANCES.pitchRel && a.held.rms >= TOLERANCES.minRms && a.tail.rms <= TOLERANCES.tailRms;
    return { status: pass ? 'PASS' : 'FAIL', measured: { fundamentalHz: f0, rmsHeld: +a.held.rms.toFixed(5), rmsTail: +a.tail.rms.toFixed(6), clipping: a.whole.clipping }, tolerances: { pitchRel: TOLERANCES.pitchRel, minRms: TOLERANCES.minRms, tailRms: TOLERANCES.tailRms }, evidence: [a.path] };
  } });
  if (els.some((e) => SCREEN.has(e.role))) specs.push({ id: 'integration:screen', level: 'integration', element: null, what: 'the composed firmware in the emulator: the panel is drawn and follows a note and OCT+', run: async () => {
    if (!twin) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: noTwin };
    const b = await projectBuild();
    if (!b.ok || !b.pkg) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'the project did not build' };
    const sc = await once('project-screens', () => screensOf(b.pkg!, 'composed'));
    const changedNote = sc.note!.sha256 !== sc.boot!.sha256, changedCtl = sc.control!.sha256 !== sc.note!.sha256;
    const pass = litPixels(sc.boot!.img) > 100 && changedNote && changedCtl;
    return { status: pass ? 'PASS' : 'FAIL', measured: { litBoot: litPixels(sc.boot!.img), changedOnNote: changedNote, changedOnOctUp: changedCtl }, tolerances: { minLitPixels: 100 }, evidence: [sc.boot!.path, sc.note!.path, sc.control!.path] };
  } });

  // ---- regression against the originals -------------------------------------------------------------------------
  for (const e of els) {
    const original = (e.options.originalPackage as string | undefined) ?? (await s.info(e.analysisKey)).packagePath;
    const why = (e.options.originalNote as string | undefined) ?? null;
    if (AUDIO.has(e.role)) specs.push({ id: `regression:${e.id}:audio`, level: 'regression', element: e.id, what: `the same MIDI script through the original firmware${original ? ` (${original.replace(/^.*[\\/]vendor[\\/]/, 'vendor/')})` : ''} and the composed firmware: pitch, level, onsets`, run: async () => {
      if (!original || !existsSync(original)) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'no package of the original firmware: set the element option originalPackage (a .fwsc) or analyse the firmware with its package' };
      if (!twin) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: noTwin };
      const b = await projectBuild();
      if (!b.ok || !b.pkg) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'the project did not build' };
      const o = await once(`orig-audio:${original}`, () => audioOf(original, `original-${e.id}`));
      const n = await once('project-audio', () => audioOf(b.pkg!, 'composed'));
      const fo = o.held.fundamentalHz, fn = n.held.fundamentalHz;
      const pitchRatio = fo && fn ? fn / fo : null;
      const levelDb = o.held.rms > 0 && n.held.rms > 0 ? 20 * Math.log10(n.held.rms / o.held.rms) : null;
      const onsetsOk = o.whole.onsets.length === n.whole.onsets.length && n.whole.onsets.length >= 1;
      const pass = pitchRatio !== null && Math.abs(pitchRatio - 1) <= TOLERANCES.pitchRel && o.held.rms >= TOLERANCES.minRms && n.held.rms >= TOLERANCES.minRms && onsetsOk;
      return {
        status: pass ? 'PASS' : 'FAIL',
        measured: {
          original: { fundamentalHz: fo, rms: +o.held.rms.toFixed(5), spectralPeakHz: o.held.spectralPeakHz, onsets: o.whole.onsets, rmsTail: +o.tail.rms.toFixed(5) },
          composed: { fundamentalHz: fn, rms: +n.held.rms.toFixed(5), spectralPeakHz: n.held.spectralPeakHz, onsets: n.whole.onsets, rmsTail: +n.tail.rms.toFixed(5) },
          pitchRatio: pitchRatio === null ? null : +pitchRatio.toFixed(5), pitchCents: pitchRatio === null ? null : +(1200 * Math.log2(pitchRatio)).toFixed(2), levelDifferenceDb: levelDb === null ? null : +levelDb.toFixed(2),
          levelMatchGain: levelDb === null ? null : `mixGain ${(10 ** (-levelDb / 20)).toFixed(3)} would match the original's level`, note: why,
        },
        tolerances: { pitchRel: TOLERANCES.pitchRel, minRms: TOLERANCES.minRms, onsets: TOLERANCES.onsets, level: TOLERANCES.level, notCompared: 'timbre and sample values: the original plays the engine through its own voice host (ADSR, filter envelope, LFO, effects), the composed firmware through the composer\'s reference voice host; the engine code itself is held bit-exact by component:<el>:upstream-test' },
        evidence: [o.path, n.path],
      };
    } });
    if (SCREEN.has(e.role)) for (const state of ['boot', 'note', 'control'] as const) specs.push({ id: `regression:${e.id}:screen:${state}`, level: 'regression', element: e.id, what: `LCD of the original and the composed firmware, ${state === 'boot' ? 'after power-on' : state === 'note' ? `with the panel key ${SCREEN_KEY} (C4) held` : `after releasing ${SCREEN_KEY} and pressing OCT+`}`, run: async () => {
      if (!original || !existsSync(original)) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'no package of the original firmware: set the element option originalPackage' };
      if (!twin) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: noTwin };
      const b = await projectBuild();
      if (!b.ok || !b.pkg) return { status: 'BLOCKED', measured: {}, tolerances: {}, evidence: [], reason: 'the project did not build' };
      const o = await once(`orig-screens:${original}`, () => screensOf(original, `original-${e.id}`));
      const n = await once('project-screens', () => screensOf(b.pkg!, 'composed'));
      const cmp = compareImages(o[state]!.img, n[state]!.img);
      return { status: cmp.ratio >= TOLERANCES.lcdRatio ? 'PASS' : 'FAIL', measured: { ...cmp, pixelExact: cmp.ratio === 1, originalSha256: o[state]!.sha256, composedSha256: n[state]!.sha256, litOriginal: litPixels(o[state]!.img), litComposed: litPixels(n[state]!.img) }, tolerances: { minEqualRatio: TOLERANCES.lcdRatio }, evidence: [o[state]!.path, n[state]!.path] };
    } });
  }

  // ---- run -------------------------------------------------------------------------------------------------------
  const pick = specs.filter((x) => levels.has(x.level) && (!opts.ids || opts.ids.some((id) => x.id === id || x.id.startsWith(`${id}:`))));
  const checks: VerificationCheck[] = [];
  for (let k = 0; k < pick.length; k++) {
    const sp = pick[k]!;
    if (ctx.signal.aborted) break;
    ctx.progress(k / Math.max(1, pick.length), sp.id);
    try { checks.push({ id: sp.id, level: sp.level, element: sp.element, what: sp.what, ...(await sp.run()) }); }
    catch (err) {
      const e = err as { message?: string; error?: { code: string; message: string } };
      const code = e.error?.code ?? '';
      // a missing toolchain / platform / SDK resource is the environment, not the composition: BLOCKED, with the reason
      const env = ENVIRONMENT_CODES.has(code);
      checks.push({ id: sp.id, level: sp.level, element: sp.element, what: sp.what, status: env ? 'BLOCKED' : 'FAIL', measured: {}, tolerances: {}, evidence: [], reason: e.error ? `${code}: ${e.error.message}` : e.message ?? String(err) });
    }
  }
  const summary = { total: checks.length, pass: checks.filter((x) => x.status === 'PASS').length, fail: checks.filter((x) => x.status === 'FAIL').length, blocked: checks.filter((x) => x.status === 'BLOCKED').length };
  let recordPath: string | null = null;
  const tests: string[] = [];
  if (opts.record) {
    const at = new Date().toISOString();
    recordPath = `reports/composer/verify-${at.replace(/[:.]/g, '-')}.json`;
    writeFileSync(join(dir, recordPath), JSON.stringify({ schema: 'fm1box.composer.verify/1', at, project: { id: project.id, name: project.name }, elements: els.map((e) => ({ id: e.id, firmware: `${e.firmwareName} ${e.version}`, analysisKey: e.analysisKey, entity: e.entityId, licence: e.licence })), tolerances: TOLERANCES, script: NOTE_SCRIPT, summary, checks }, null, 2));
    if (s.has('tests.add')) {
      for (const ch of checks) {
        const id = `composer_${ch.id.replace(/[^a-z0-9]+/gi, '_')}`.slice(0, 60);
        const kind = ch.id.includes(':audio') || /harness-run/.test(ch.id) && AUDIO.has(c.elements.find((e) => e.id === ch.element)?.role ?? '') ? 'audio' : ch.id.includes(':screen') || /harness-run/.test(ch.id) ? 'ui' : /build/.test(ch.id) ? 'build' : 'dsp';
        await s.tool('tests.add', { id, name: `Composer: ${ch.id}`.slice(0, 80), kind, spec: { purpose: ch.what.slice(0, 300), suspectedCauseHint: 'The extracted element, its adapter or the composed firmware changed; re-run composer.verify for the numbers.', steps: [{ tool: 'composer.verify', input: { ids: [ch.id], record: false, build: ch.id === 'integration:build' }, expect: [{ path: 'summary.fail', op: 'eq', value: 0 }, { path: 'summary.blocked', op: 'eq', value: 0 }, { path: 'summary.pass', op: 'gte', value: 1 }] }] } }, ctx);
        tests.push(id);
      }
    }
    const c2 = s.composition();
    c2.lastVerification = { at, pass: summary.pass, fail: summary.fail, blocked: summary.blocked, recordPath };
    s.saveComposition(c2, 'Record composer verification', ctx);
  }
  return { summary, checks, recordPath, tests, tolerances: TOLERANCES, twin: twin ? 'available' : noTwin };
}
