/**
 * Reference firmware builds: prove that the provisioned toolchain and the FM1box build engine produce real,
 * bootable packages from pinned upstream source. Sources are copied out of vendor/ (never built in place);
 * outputs live under system/.cache/build/<name>@<commit>/.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { parseFwsc } from '@fm1box/hub';
import { dinghyPlan, hwtestPlan, officialPlan, type BuildPlan } from '../plan';
import { BuildEngine, type BuildManifest } from './engine';
import { emuCheck, type EmuCheckResult } from './emucheck';
import { runProcess, sha256Hex } from './exec';
import type { ToolchainManager } from './toolchain';

/** The upstream reference firmwares: zvenson/dinghy, the felucca-bsp hardware test and m-vave/fm1_open. */
export type ReferenceName = 'dinghy' | 'hwtest' | 'fm1-open';

/** Where reference builds read sources from and write to, plus the emulator assets used to boot the result. */
export interface ReferenceContext {
  manager: ToolchainManager;
  /** vendor/upstream */
  upstreamDir: string;
  /** system/.cache/build */
  buildRoot: string;
  wasmPath: string;
  screenshotDir: string;
  /** Upstream-published packages to compare with, by reference name. */
  upstreamRelease?: Partial<Record<ReferenceName, string>>;
  log?: (line: string) => void;
}

/**
 * Evidence of one reference build: commands run, outputs, and the reproducibility, no-change rebuild,
 * upstream-release comparison and emulator checks. Checks that did not run are null.
 */
export interface ReferenceRecord {
  name: ReferenceName;
  ok: boolean;
  plan: { id: string; title: string };
  meta: BuildPlan['meta'];
  sourceCopy: string;
  /** Working directory of every command (paths in `commands`, `images` and `package` are relative to it). */
  planRoot: string;
  toolchain: BuildManifest['toolchain'];
  commands: Array<{ seq: number; kind: string; label: string; tool: string; args: string[]; cwd: string; exitCode: number | null; ms: number }>;
  images: BuildManifest['images'];
  package: BuildManifest['package'];
  warnings: number;
  failure: null | { step: string; diagnostics: BuildManifest['diagnostics']; log: string | null };
  reproducibility: null | { secondCleanBuildIdentical: boolean; package: [string, string]; differing: string[] };
  incremental: null | { noChange: BuildManifest['executed'] };
  upstreamRelease: null | {
    file: string; sha256: string; bytes: number; identity: string; packageIdentical: boolean;
    app: { identical: boolean; upstreamBytes: number; ourBytes: number; differingBytes: number; firstDifference: number | null };
    ota: { identical: boolean; upstreamBytes: number; ourBytes: number };
    note: string;
  };
  emulator: null | (EmuCheckResult & { verdict: string }) | { error: string };
  /** An earlier attempt with the exact upstream recipe that failed, kept as evidence. */
  upstreamExactAttempt?: { ok: false; step: string; command: { tool: string; args: string[]; cwd: string } | null; stderr: string | null; suspectedCause: string; fix: string };
}

/** Commit hash of HEAD in the git checkout `dir`. Throws `Error` when `git rev-parse` fails. */
export async function gitHead(dir: string): Promise<string> {
  const r = await runProcess('git', ['-C', dir, 'rev-parse', 'HEAD'], { cwd: dir, timeoutMs: 20_000 });
  if (r.code !== 0) throw new Error(`git rev-parse failed in ${dir}: ${r.spawnError ?? r.stderr}`);
  return r.stdout.trim();
}

/** Copy a source tree without its .git directory and without build outputs. */
export function copySource(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true, filter: (src) => { const b = src.split(/[\\/]/).pop()!; return b !== '.git' && b !== 'build' && b !== 'build-fm1box'; } });
}

function listFiles(root: string, rel = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(root, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

async function planFor(name: ReferenceName, ctx: ReferenceContext, variant = 0): Promise<{ plan: BuildPlan; copy: string }> {
  const pack = await ctx.manager.require('ac79-pack-1.2.1').catch(() => null);
  const resources = pack ? { uboot: join(pack.root, 'uboot.boot'), cfgTool: join(pack.root, 'cfg_tool.bin'), eqCfg: join(pack.root, 'cfg', 'eq_cfg_hw.bin') } : { uboot: '', cfgTool: '', eqCfg: '' };
  if (name === 'dinghy') {
    const src = join(ctx.upstreamDir, 'zvenson__dinghy');
    const commit = await gitHead(src);
    const copy = join(ctx.buildRoot, `dinghy@${commit.slice(0, 12)}`);
    copySource(src, copy);
    return { plan: dinghyPlan({ root: copy, commit, release: '0.6.1', resources }), copy };
  }
  if (name === 'hwtest') {
    const src = join(ctx.upstreamDir, 'hugelton__felucca-bsp');
    const commit = await gitHead(src);
    const copy = join(ctx.buildRoot, `felucca-bsp@${commit.slice(0, 12)}`);
    copySource(src, copy);
    return { plan: hwtestPlan({ root: copy, commit, resources, gcSections: variant > 0 }), copy };
  }
  const src = join(ctx.upstreamDir, 'm-vave__fm1_open');
  const commit = await gitHead(src);
  const copy = join(ctx.buildRoot, `fm1-open@${commit.slice(0, 12)}`);
  copySource(src, copy);
  const tc = await ctx.manager.require('jieli-pi32v2-2.5.3');
  const appFiles = listFiles(join(copy, 'app')).map((f) => 'app/' + f).sort();
  const sources = appFiles.filter((f) => /\.(c|S)$/.test(f) && !f.startsWith('app/synth/'));
  // Build identity (Build.ps1:392-396): sha256 over profile, manifest hash and "path:sha256" of every file under app/.
  const sha = (rel: string): string => sha256Hex(readFileSync(join(copy, rel)));
  const identity = sha256Hex(['dx7', sha('sdk/manifest.json'), ...appFiles.map((f) => `${f}:${sha(f)}`)].join('\n'));
  const version = readFileSync(join(copy, 'app/version.h'), 'utf8');
  const product = /^#define FM1_UPDATE_PRODUCT "(FM-1_8[0-9]{6})"\s*$/m.exec(version)?.[1];
  if (!product) throw new Error('app/version.h has no compatible FM1_UPDATE_PRODUCT');
  const plan = officialPlan({
    root: copy, sep: sep as '\\' | '/', commit, sources, linkerTemplate: readFileSync(join(copy, 'sdk/config/linker.ld.in'), 'utf8'),
    product, buildIdentity: identity, ltoPlugin: ctx.manager.toolPath(tc, 'ltoPlugin'),
  });
  return { plan, copy };
}

function diffBytes(a: Uint8Array, b: Uint8Array): { identical: boolean; differingBytes: number; firstDifference: number | null } {
  const n = Math.max(a.length, b.length);
  let diff = 0, first: number | null = null;
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) { diff++; first ??= i; }
  return { identical: diff === 0, differingBytes: diff, firstDifference: first };
}

/**
 * Builds one reference firmware from a fresh copy of its vendored source: a clean build, a second clean build
 * (reproducibility), a no-change rebuild (incremental cache), an optional comparison with the upstream release
 * and an emulator boot. If the exact hwtest link line fails, it retries with `--gc-sections -e _start` and keeps
 * the failed attempt in `upstreamExactAttempt`.
 */
export async function buildReference(name: ReferenceName, ctx: ReferenceContext, variant = 0): Promise<ReferenceRecord> {
  const log = ctx.log ?? (() => undefined);
  const { plan, copy } = await planFor(name, ctx, variant);
  const engine = new BuildEngine({ toolchains: ctx.manager, cacheDir: join(ctx.buildRoot, '_cache') });
  const outAbs = resolve(plan.root, plan.outDir);
  const wipe = (): void => {
    if (plan.outDir === '.') { for (const d of ['obj', 'generated', 'sdk.elf', 'sdk.map']) rmSync(join(outAbs, d), { recursive: true, force: true }); }
    else rmSync(outAbs, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  };
  wipe();
  log(`[${name}] build 1 (clean, no cache) in ${copy}`);
  const m1 = await engine.run(plan, { noCache: true, onStep: (s, phase) => { if (phase === 'end') log(`  ${s.ok ? 'ok  ' : 'FAIL'} ${s.kind.padEnd(8)} ${s.label} (${s.durationMs} ms)`); } });
  const rec: ReferenceRecord = {
    name, ok: m1.ok, plan: { id: plan.id, title: plan.title }, meta: plan.meta, sourceCopy: copy, planRoot: plan.root, toolchain: m1.toolchain,
    commands: m1.steps.filter((s) => s.command).map((s) => ({ seq: s.seq, kind: s.kind, label: s.label, tool: s.command!.tool, args: s.command!.args, cwd: s.command!.cwd, exitCode: s.exitCode ?? null, ms: s.durationMs })),
    images: m1.images, package: m1.package, warnings: m1.diagnostics.filter((d) => d.severity === 'warning').length,
    failure: null, reproducibility: null, incremental: null, upstreamRelease: null, emulator: null,
  };
  if (!m1.ok) {
    const bad = m1.steps.find((s) => !s.ok);
    rec.failure = { step: m1.failedStep ? `${m1.failedStep.kind}: ${m1.failedStep.label}` : 'unknown', diagnostics: m1.diagnostics.filter((d) => d.severity === 'error').slice(0, 20), log: bad?.log ?? null };
    if (name === 'hwtest' && variant === 0 && bad?.kind === 'link') {
      log('[hwtest] the exact upstream link line failed; retrying with --gc-sections -e _start (the fm1-base link line)');
      const second = await buildReference(name, ctx, 1);
      second.upstreamExactAttempt = {
        ok: false, step: rec.failure.step, command: bad.command ?? null, stderr: bad.log ?? null,
        suspectedCause: 'chip/fm1_isr.S:21-22 defines isr_spi1, which calls the weak symbol fm1_spi1_irq ("linked only where used"). examples/hwtest/build.sh:22 links without --gc-sections, so the section stays and the call to an undefined weak symbol (address 0) is out of range for R_PI32V2_LONG_JUMP_23M2. The example script predates that ISR.',
        fix: 'Link with --gc-sections -e _start (what fm1-base does for every app), or define fm1_spi1_irq in the app.',
      };
      return second;
    }
    return rec;
  }
  const pkg1 = new Uint8Array(readFileSync(join(plan.root, plan.package.out)));
  const snapshot = (m: BuildManifest): Record<string, string> => {
    const o: Record<string, string> = {};
    for (const i of m.images) {
      for (const ob of i.objects) o[ob.path] = ob.sha256;
      if (i.elf) o[i.elf.path] = i.elf.sha256;
      if (i.image) o[i.image.path] = i.image.sha256;
      if (i.ota) o[i.ota.path] = i.ota.sha256;
    }
    if (m.package) o[m.package.path] = m.package.sha256;
    return o;
  };
  // ---- second clean build ------------------------------------------------------------------
  wipe();
  log(`[${name}] build 2 (clean, no cache) for the reproducibility check`);
  const m2 = await engine.run(plan, { noCache: true });
  const a = snapshot(m1), b = snapshot(m2);
  const differing = Object.keys(a).filter((k) => a[k] !== b[k]);
  rec.reproducibility = { secondCleanBuildIdentical: m2.ok && differing.length === 0, package: [m1.package!.sha256, m2.package?.sha256 ?? '(build 2 failed)'], differing };
  // ---- no-change rebuild ---------------------------------------------------------------------
  const m3 = await engine.run(plan);
  rec.incremental = { noChange: m3.executed };
  log(`[${name}] reproducible: ${rec.reproducibility.secondCleanBuildIdentical}; no-change rebuild compiled ${m3.executed.compiled}, linked ${m3.executed.linked}`);

  // ---- upstream release comparison ---------------------------------------------------------
  const rel = ctx.upstreamRelease?.[name];
  if (rel && existsSync(rel)) {
    const up = new Uint8Array(readFileSync(rel));
    const u = parseFwsc(up, { strict: false });
    const o = parseFwsc(pkg1, { strict: false });
    const img = (p: ReturnType<typeof parseFwsc>): Uint8Array => (p.flashLayout.appImage ? p.flash.subarray(p.flashLayout.appImage.start, p.flashLayout.appImage.end) : new Uint8Array(0));
    const trim = (x: Uint8Array): Uint8Array => { let n = x.length; while (n > 0 && x[n - 1] === 0xff) n--; return x.subarray(0, n); };
    const ua = trim(img(u)), oa = trim(img(o));
    const d = diffBytes(ua, oa);
    const otaSame = diffBytes(u.ota, o.ota).identical;
    rec.upstreamRelease = {
      file: rel, sha256: sha256Hex(up), bytes: up.length, identity: u.identity, packageIdentical: sha256Hex(up) === m1.package!.sha256,
      app: { ...d, upstreamBytes: ua.length, ourBytes: oa.length }, ota: { identical: otaSame, upstreamBytes: u.ota.length, ourBytes: o.ota.length },
      note: sha256Hex(up) === m1.package!.sha256 ? 'Byte-identical to the upstream-published package.'
        : 'Not byte-identical. Upstream builds releases in CI with JieLi\'s Linux toolchain (latest from pkgman.jieliapp.com); this build used the Windows toolchain 2.5.3, and the vendored source may be a later commit than the release tag.',
    };
  }

  // ---- emulator ----------------------------------------------------------------------------
  try {
    const e = await emuCheck({ wasmPath: ctx.wasmPath, fwsc: pkg1, screenshotPath: join(ctx.screenshotDir, `build-${name}.bmp`) });
    const sound = e.midiNote.held.rms > Math.max(0.001, e.quiet.rms * 4);
    const verdict = `${e.halted ? 'CPU halted' : 'runs'}; LCD ${e.lcd.litPixels} lit pixels, ${e.lcd.distinctColours} colours; ${sound ? `MIDI note ${e.midiNote.note} -> audio rms ${e.midiNote.held.rms}${e.midiNote.held.hz ? ` at ${e.midiNote.held.hz} Hz (expected ${e.midiNote.expectedHz})` : ''}` : `no audio on MIDI note (rms ${e.midiNote.held.rms}, quiet ${e.quiet.rms})`}`;
    rec.emulator = { ...e, verdict };
    log(`[${name}] emulator: ${verdict}`);
  } catch (err) {
    rec.emulator = { error: err instanceof Error ? err.message : String(err) };
    log(`[${name}] emulator: ${rec.emulator.error}`);
  }
  return rec;
}

/** Total size in bytes of all regular files under `dir`, recursively. */
export function directorySize(dir: string): number {
  let n = 0;
  for (const f of listFiles(dir)) n += statSync(join(dir, f)).size;
  return n;
}
