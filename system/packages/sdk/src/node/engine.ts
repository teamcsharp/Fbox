/**
 * Build engine (main process): executes a BuildPlan step by step — generate, compile, link, image, package —
 * with a content-addressed incremental cache, cancellation, a logged command list and structured diagnostics.
 *
 * Cache correctness
 *   compile key = sha256(toolchain identity, exact argument list) + sha256 over the content of the source and
 *                 every file the compiler reported in its -MD dependency file. A unit is rebuilt when any of
 *                 those change; touching a header rebuilds exactly the units that include it. Objects are stored
 *                 by key, so going back to an earlier state is a cache hit too.
 *   link key    = sha256(toolchain identity, exact argument list, content of every object, archive and the
 *                 linker script).
 * Nothing is keyed on timestamps.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { buildFwsc, parseFwsc } from '@fm1box/hub';
import { parseCompilerOutput, parseDepFile, parseLinkerOutput, type Diagnostic } from '../diagnostics';
import { elfSizes, parseElf32, EM_PI32V2, type ElfSizeRow } from '../elf';
import { COMMUNITY_FM1, PackError, assembleXipImage, buildCommunityFlash, buildOfficialFlash, concatSections, wrapLoader, type FlashBuild } from '../fwpack';
import type { BuildPlan, CompileUnit, ImagePlan } from '../plan';
import { runProcess, sha256Hex } from './exec';
import type { ToolchainManager } from './toolchain';

/** A file produced or read by a build: path as given in the plan, size in bytes and sha256 (hex). */
export interface FileRef { path: string; bytes: number; sha256: string }

/** One executed (or cache-satisfied) step of a build, with its command, outputs and diagnostics. */
export interface StepRecord {
  seq: number;
  image: string;
  kind: 'generate' | 'compile' | 'link' | 'image' | 'package';
  label: string;
  /** True when the outputs came from the cache and no tool ran. */
  cached: boolean;
  ok: boolean;
  durationMs: number;
  command?: { tool: string; args: string[]; cwd: string };
  exitCode?: number | null;
  outputs: FileRef[];
  diagnostics: Diagnostic[];
  /** Raw tool output (stderr, then stdout), capped. */
  log?: string;
}

/** What one image of the plan produced: objects, ELF summary, map, binary image and (for the loader) ota.bin. Null until that step succeeds. */
export interface ImageResult {
  name: string;
  objects: Array<FileRef & { src: string; role?: string; cached: boolean; deps: number }>;
  elf: (FileRef & { entry: number; machine: number; sections: ElfSizeRow[]; loadBytes: number; bssBytes: number }) | null;
  map: FileRef | null;
  image: (FileRef & { parts: Array<{ section: string; offset: number; size: number; loadAddress: number }>; maxBytes: number }) | null;
  ota: FileRef | null;
}

/**
 * Complete record of a build run, returned by `BuildEngine.run` and written to `<outDir>/build-manifest.json`.
 * `ok` is true only when no step failed, the run was not cancelled and a verified package was written.
 */
export interface BuildManifest {
  schema: 1;
  plan: { id: string; title: string; root: string; outDir: string };
  meta: BuildPlan['meta'];
  toolchain: { id: string; name: string; version: string; identity: string; root: string; filesVerified: number } | null;
  host: { platform: string; arch: string };
  startedAt: string;
  durationMs: number;
  ok: boolean;
  cancelled: boolean;
  failedStep: { seq: number; kind: string; label: string } | null;
  executed: { compiled: number; compileCached: number; linked: number; linkCached: number };
  steps: StepRecord[];
  images: ImageResult[];
  package: (FileRef & { identity: string; layout: string; flashBytes: number; appBytes: number; appSlot: number; regions: FlashBuild['regions']; verified: boolean }) | null;
  diagnostics: Diagnostic[];
}

/** Construction options of `BuildEngine`. */
export interface EngineOptions {
  toolchains: ToolchainManager;
  /** Directory of the content-addressed object / link cache. */
  cacheDir: string;
  /** Parallel compile jobs (default 4). */
  jobs?: number;
}

/** Per-run options of `BuildEngine.run`: cancellation, step progress callback and cache bypass. */
export interface RunOptions {
  signal?: AbortSignal;
  onStep?: (step: StepRecord, phase: 'start' | 'end', done: number, total: number) => void;
  /** Ignore cached objects and links (they are still written). */
  noCache?: boolean;
}

interface IndexEntry { inputHash: string; deps: string[]; key: string; diagnostics: Diagnostic[] }

const LOG_CAP = 16 * 1024;

/**
 * Executes a `BuildPlan` (generate, compile, link, image, package) with the content-addressed cache described
 * above. `run` fails (via `ToolchainManager.require`) when the plan's toolchain does not verify; after that it
 * compiles units in parallel, stops at the first failed step and reports it in the returned `BuildManifest`.
 */
export class BuildEngine {
  constructor(private readonly o: EngineOptions) {}

  async run(plan: BuildPlan, opts: RunOptions = {}): Promise<BuildManifest> {
    const started = Date.now();
    const tc = await this.o.toolchains.require(plan.toolchainId);
    const root = resolve(plan.root);
    const hashes = new Map<string, string | null>();
    const abs = (p: string): string => (isAbsolute(p) ? p : resolve(root, p));
    const hashOf = (p: string): string | null => {
      const a = abs(p);
      if (!hashes.has(a)) { try { hashes.set(a, sha256Hex(readFileSync(a))); } catch { hashes.set(a, null); } }
      return hashes.get(a)!;
    };
    const ref = (p: string): FileRef => {
      hashes.delete(abs(p));
      const data = readFileSync(abs(p));
      const sha256 = sha256Hex(data);
      hashes.set(abs(p), sha256);
      return { path: p, bytes: data.length, sha256 };
    };
    const manifest: BuildManifest = {
      schema: 1, plan: { id: plan.id, title: plan.title, root, outDir: plan.outDir }, meta: plan.meta,
      toolchain: { id: tc.id, name: tc.name, version: tc.version, identity: tc.identity, root: tc.root, filesVerified: tc.checked },
      host: { platform: process.platform, arch: process.arch }, startedAt: new Date(started).toISOString(), durationMs: 0,
      ok: false, cancelled: false, failedStep: null, executed: { compiled: 0, compileCached: 0, linked: 0, linkCached: 0 },
      steps: [], images: [], package: null, diagnostics: [],
    };
    const total = (plan.generated.length ? 1 : 0) + plan.images.reduce((n, i) => n + i.units.length + 2, 0) + 1;
    let seq = 0, done = 0;
    const begin = (image: string, kind: StepRecord['kind'], label: string): StepRecord => {
      const s: StepRecord = { seq: ++seq, image, kind, label, cached: false, ok: false, durationMs: 0, outputs: [], diagnostics: [] };
      opts.onStep?.(s, 'start', done, total);
      return s;
    };
    const end = (s: StepRecord, t0: number): boolean => {
      s.durationMs = Date.now() - t0;
      manifest.steps.push(s);
      manifest.diagnostics.push(...s.diagnostics);
      done++;
      opts.onStep?.(s, 'end', done, total);
      if (!s.ok && !manifest.failedStep) manifest.failedStep = { seq: s.seq, kind: s.kind, label: s.label };
      return s.ok;
    };
    const finish = (): BuildManifest => {
      manifest.steps.sort((a, b) => a.seq - b.seq);
      manifest.cancelled = !!opts.signal?.aborted;
      manifest.ok = !manifest.failedStep && !manifest.cancelled && manifest.package !== null;
      manifest.durationMs = Date.now() - started;
      try {
        mkdirSync(abs(plan.outDir), { recursive: true });
        writeFileSync(resolve(abs(plan.outDir), 'build-manifest.json'), JSON.stringify(manifest, null, 2));
      } catch { /* the caller still gets the manifest */ }
      return manifest;
    };
    const failStep = (s: StepRecord, t0: number, d: Omit<Diagnostic, 'file' | 'line' | 'col' | 'code' | 'hint'> & Partial<Diagnostic>): void => {
      s.ok = false;
      s.diagnostics.push({ file: null, line: null, col: null, code: null, hint: null, ...d });
      end(s, t0);
    };
    const cacheDir = resolve(this.o.cacheDir);
    mkdirSync(resolve(cacheDir, 'objects'), { recursive: true });
    mkdirSync(resolve(cacheDir, 'index'), { recursive: true });
    mkdirSync(resolve(cacheDir, 'links'), { recursive: true });

    // ---- generated files ------------------------------------------------------------------
    if (plan.generated.length) {
      const s = begin('-', 'generate', `${plan.generated.length} generated file(s)`);
      const t0 = Date.now();
      for (const g of plan.generated) {
        const p = abs(g.path);
        mkdirSync(dirname(p), { recursive: true });
        let same = false;
        try { same = readFileSync(p, 'utf8') === g.content; } catch { /* new file */ }
        if (!same) writeFileSync(p, g.content);
        s.outputs.push(ref(g.path));
      }
      s.ok = true;
      end(s, t0);
    }

    // ---- images -------------------------------------------------------------------------------
    for (const image of plan.images) {
      const result: ImageResult = { name: image.name, objects: [], elf: null, map: null, image: null, ota: null };
      manifest.images.push(result);
      const queue = image.units.map((u, i) => ({ u, i }));
      const objects: ImageResult['objects'] = new Array(image.units.length);
      let failed = false;
      const worker = async (): Promise<void> => {
        for (;;) {
          const job = queue.shift();
          if (!job || failed || opts.signal?.aborted) return;
          const r = await this.compile(plan, image, job.u, tc, { abs, hashOf, ref, begin, end, cacheDir, noCache: !!opts.noCache, signal: opts.signal, root });
          if (!r) { failed = true; return; }
          if (r.cached) manifest.executed.compileCached++; else manifest.executed.compiled++;
          objects[job.i] = r;
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(this.o.jobs ?? 4, image.units.length)) }, () => worker()));
      result.objects = objects.filter(Boolean);
      if (failed || opts.signal?.aborted) return finish();

      // link
      {
        const s = begin(image.name, 'link', `link ${image.link.elf}`);
        const t0 = Date.now();
        const inv = this.o.toolchains.invocation(tc, 'ld', image.link.args);
        s.command = { tool: inv.file, args: inv.args, cwd: root };
        const inputHashes = image.link.inputs.map((p) => `${p}:${hashOf(p)}`);
        const missing = image.link.inputs.filter((p) => hashOf(p) === null);
        if (missing.length) { failStep(s, t0, { severity: 'error', message: `Linker input missing: ${missing.join(', ')}`, tool: 'ld', code: 'missing-input' }); return finish(); }
        const key = sha256Hex(JSON.stringify([tc.identity, 'ld', inv.args, inputHashes]));
        const cElf = resolve(cacheDir, 'links', key + '.elf'), cMap = resolve(cacheDir, 'links', key + '.map');
        if (!opts.noCache && existsSync(cElf) && existsSync(cMap)) {
          restore(cElf, abs(image.link.elf));
          restore(cMap, abs(image.link.map));
          s.cached = true;
          manifest.executed.linkCached++;
        } else {
          mkdirSync(dirname(abs(image.link.elf)), { recursive: true });
          const r = await runProcess(inv.file, inv.args, { cwd: root, signal: opts.signal, timeoutMs: 10 * 60_000 });
          s.exitCode = r.code;
          s.log = (r.stderr + r.stdout).slice(0, LOG_CAP);
          s.diagnostics = parseLinkerOutput(r.stderr + '\n' + r.stdout);
          if (r.code !== 0) {
            if (!s.diagnostics.some((d) => d.severity === 'error')) s.diagnostics.push({ severity: 'error', file: null, line: null, col: null, code: r.spawnError ? 'spawn-failed' : 'link-failed', hint: null, tool: 'ld', message: r.cancelled ? 'Link cancelled.' : r.spawnError ?? `The linker exited with code ${r.code}: ${r.stderr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 400)}` });
            s.ok = false; end(s, t0); return finish();
          }
          // A GNU ld given -M=<file> prints the map to stdout; keep it where the plan expects it.
          if (!existsSync(abs(image.link.map)) && r.stdout.length) writeFileSync(abs(image.link.map), r.stdout);
          if (!existsSync(abs(image.link.map))) writeFileSync(abs(image.link.map), '');
          copyFileSync(abs(image.link.elf), cElf);
          copyFileSync(abs(image.link.map), cMap);
          manifest.executed.linked++;
        }
        s.outputs = [ref(image.link.elf), ref(image.link.map)];
        s.ok = true;
        end(s, t0);
      }

      // image
      {
        const s = begin(image.name, 'image', `image ${image.image.out}`);
        const t0 = Date.now();
        try {
          const elfBytes = new Uint8Array(readFileSync(abs(image.link.elf)));
          const elf = parseElf32(elfBytes, { requireMachine: EM_PI32V2 });
          const sizes = elfSizes(elf);
          result.elf = { ...ref(image.link.elf), entry: elf.entry, machine: elf.machine, sections: sizes.sections, loadBytes: sizes.loadBytes, bssBytes: sizes.bssBytes };
          result.map = ref(image.link.map);
          if (elf.entry !== image.entry) throw new PackError('bad_entry', `ELF entry point is 0x${elf.entry.toString(16)}, expected 0x${image.entry.toString(16)}.`);
          let bin: Uint8Array;
          let parts: Array<{ section: string; offset: number; size: number; loadAddress: number }>;
          if (image.image.kind === 'xip') ({ image: bin, parts } = assembleXipImage(elf, image.entry));
          else if (image.image.kind === 'sections') ({ image: bin, parts } = concatSections(elf, image.image.sections));
          else {
            // The loader rewrites the flash: nothing may be linked into XIP (fm1-base tools/build.py:951-954).
            const inFlash = sizes.sections.filter((x) => x.addr >= 0x02000000 && x.addr < 0x03000000);
            if (inFlash.length) throw new PackError('loader_in_flash', `Loader section ${inFlash[0].name} at 0x${inFlash[0].addr.toString(16)} is outside RAM.`);
            ({ image: bin, parts } = concatSections(elf, ['.text']));
          }
          if (bin.length === 0) throw new PackError('empty_image', 'The image is empty.');
          if (bin.length > image.image.maxBytes) {
            throw new PackError('image_too_large', `${image.name} image is ${bin.length} bytes; the limit is ${image.image.maxBytes}.`, `Remove ${bin.length - image.image.maxBytes} bytes: build.map lists the largest objects and symbols.`);
          }
          mkdirSync(dirname(abs(image.image.out)), { recursive: true });
          writeFileSync(abs(image.image.out), bin);
          result.image = { ...ref(image.image.out), parts, maxBytes: image.image.maxBytes };
          s.outputs.push(result.image);
          if (image.image.kind === 'loader') {
            writeFileSync(abs(image.image.ota), wrapLoader(bin, image.image.loadAddress));
            result.ota = ref(image.image.ota);
            s.outputs.push(result.ota);
          }
          s.ok = true;
          end(s, t0);
        } catch (e) {
          failStep(s, t0, { severity: 'error', message: e instanceof Error ? e.message : String(e), tool: 'pack', code: e instanceof PackError ? e.code : 'image-failed', hint: e instanceof PackError ? e.hint ?? null : null });
          return finish();
        }
      }
    }

    // ---- package ------------------------------------------------------------------------------
    {
      const s = begin('-', 'package', `package ${plan.package.out}`);
      const t0 = Date.now();
      try {
        const app = manifest.images.find((i) => i.name === 'app')?.image;
        if (!app) throw new PackError('no_app', 'The plan produced no app image.');
        const appBytes = new Uint8Array(readFileSync(abs(app.path)));
        const res = (name: string): Uint8Array => {
          const p = plan.package.resources[name];
          if (!p || !existsSync(p)) throw new PackError('missing_resource', `Packaging resource "${name}" is missing (${p ?? 'no path'}).`, 'Provision the packaging files: toolchain.provision id="ac79-pack-1.2.1".');
          return new Uint8Array(readFileSync(p));
        };
        let ota: Uint8Array;
        if (plan.package.ota.from === 'loader-image') {
          const l = manifest.images.find((i) => i.name === 'loader')?.ota;
          if (!l) throw new PackError('no_loader', 'The plan produced no update loader.');
          ota = new Uint8Array(readFileSync(abs(l.path)));
        } else {
          ota = new Uint8Array(readFileSync(plan.package.ota.path));
          if (plan.package.ota.sha256 && sha256Hex(ota) !== plan.package.ota.sha256) throw new PackError('bad_resource', `The prebuilt update loader ${plan.package.ota.path} does not have the pinned sha256.`);
        }
        let flash: FlashBuild;
        let pkg: Uint8Array;
        if (plan.package.layout === 'community-fm1') {
          flash = buildCommunityFlash(appBytes, { uboot: res('uboot'), cfgTool: res('cfgTool'), eqCfg: res('eqCfg') }, COMMUNITY_FM1);
          pkg = buildFwsc({ flash: flash.flashRaw, flashIsRaw: true, ota, identity: plan.package.identity, padTail: false });
        } else {
          flash = buildOfficialFlash(appBytes, { uboot: res('uboot'), bootConfig: res('bootConfig'), cfgTool: res('cfgTool') });
          pkg = buildFwsc({ flash: flash.flashRaw, flashIsRaw: true, ota, identity: plan.package.identity });
        }
        // Read the package back with the strict parser: every CRC in the container and the flash image must hold.
        const back = parseFwsc(pkg);
        const stored = back.flashLayout.appImage ? back.flash.subarray(back.flashLayout.appImage.start, back.flashLayout.appImage.start + appBytes.length) : null;
        const verified = back.identity === plan.package.identity && back.warnings.length === 0 && !!stored && stored.length === appBytes.length && stored.every((v, i) => v === appBytes[i]);
        if (!verified) throw new PackError('verify_failed', `The package did not read back cleanly: ${back.warnings.join('; ') || 'app image or identity differs'}.`);
        mkdirSync(dirname(abs(plan.package.out)), { recursive: true });
        writeFileSync(abs(plan.package.out), pkg);
        manifest.package = { ...ref(plan.package.out), identity: plan.package.identity, layout: plan.package.layout, flashBytes: flash.flashRaw.length, appBytes: flash.appBytes, appSlot: flash.appSlot, regions: flash.regions, verified };
        s.outputs.push(manifest.package);
        s.ok = true;
        end(s, t0);
      } catch (e) {
        failStep(s, t0, { severity: 'error', message: e instanceof Error ? e.message : String(e), tool: 'pack', code: e instanceof PackError ? e.code : 'package-failed', hint: e instanceof PackError ? e.hint ?? null : null });
      }
    }
    return finish();
  }

  private async compile(plan: BuildPlan, image: ImagePlan, unit: CompileUnit, tc: { id: string; root: string; identity: string }, c: {
    abs: (p: string) => string; hashOf: (p: string) => string | null; ref: (p: string) => FileRef;
    begin: (image: string, kind: StepRecord['kind'], label: string) => StepRecord; end: (s: StepRecord, t0: number) => boolean;
    cacheDir: string; noCache: boolean; signal?: AbortSignal; root: string;
  }): Promise<ImageResult['objects'][number] | null> {
    const s = c.begin(image.name, 'compile', `compile ${displayPath(unit.src, c.root)}`);
    const t0 = Date.now();
    const dep = unit.obj + '.d';
    const args = [...unit.flags, '-MD', '-MF', dep, '-c', unit.src, '-o', unit.obj];
    const inv = this.o.toolchains.invocation(tc, 'cc', args);
    s.command = { tool: inv.file, args: inv.args, cwd: c.root };
    const cmdHash = sha256Hex(JSON.stringify([tc.identity, 'cc', inv.args]));
    const indexFile = resolve(c.cacheDir, 'index', cmdHash + '.json');
    let index: IndexEntry[] = [];
    try { index = JSON.parse(readFileSync(indexFile, 'utf8')) as IndexEntry[]; } catch { /* none yet */ }
    const inputHash = (deps: string[]): string | null => {
      const lines: string[] = [];
      for (const d of deps) { const h = c.hashOf(d); if (h === null) return null; lines.push(`${d}:${h}`); }
      return sha256Hex(lines.join('\n'));
    };
    if (!c.noCache) {
      for (const e of index) {
        const cached = resolve(c.cacheDir, 'objects', e.key);
        if (inputHash(e.deps) !== e.inputHash || !existsSync(cached)) continue;
        restore(cached, c.abs(unit.obj));
        s.cached = true; s.ok = true;
        s.diagnostics = e.diagnostics ?? [];
        const r = c.ref(unit.obj);
        s.outputs = [r];
        c.end(s, t0);
        return { ...r, src: unit.src, role: unit.role, cached: true, deps: e.deps.length };
      }
    }
    mkdirSync(dirname(c.abs(unit.obj)), { recursive: true });
    const r = await runProcess(inv.file, inv.args, { cwd: c.root, signal: c.signal, timeoutMs: 10 * 60_000 });
    s.exitCode = r.code;
    s.log = (r.stderr + r.stdout).slice(0, LOG_CAP);
    s.diagnostics = parseCompilerOutput(r.stderr);
    if (r.code !== 0) {
      if (!s.diagnostics.some((d) => d.severity === 'error')) {
        s.diagnostics.push({ severity: 'error', file: displayPath(unit.src, c.root), line: null, col: null, code: r.spawnError ? 'spawn-failed' : 'compile-failed', hint: null, tool: 'cc', message: r.cancelled ? 'Compile cancelled.' : r.spawnError ?? `The compiler exited with code ${r.code}: ${r.stderr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 400)}` });
      }
      s.ok = false;
      c.end(s, t0);
      return null;
    }
    let deps: string[] = [];
    try { deps = parseDepFile(readFileSync(c.abs(dep), 'utf8')); } catch { /* assembler units may write none */ }
    deps = [...new Set([unit.src, ...deps].map((d) => normaliseDep(d, c.root)))];
    const obj = c.ref(unit.obj);
    const ih = inputHash(deps);
    if (ih !== null) {
      const key = sha256Hex(cmdHash + ih);
      copyFileSync(c.abs(unit.obj), resolve(c.cacheDir, 'objects', key));
      const warnings = s.diagnostics.filter((d) => d.severity !== 'error');
      index = [{ inputHash: ih, deps, key, diagnostics: warnings }, ...index.filter((e) => e.key !== key)].slice(0, 8);
      writeFileSync(indexFile, JSON.stringify(index));
    }
    s.outputs = [obj];
    s.ok = true;
    c.end(s, t0);
    return { ...obj, src: unit.src, role: unit.role, cached: false, deps: deps.length };
  }
}

function restore(from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  try {
    if (existsSync(to) && readFileSync(to).equals(readFileSync(from))) return;
  } catch { /* fall through to copy */ }
  copyFileSync(from, to);
}

/** Paths inside the build root are stored relative (forward slashes) so cache entries survive moving the project. */
function normaliseDep(p: string, root: string): string {
  if (!isAbsolute(p)) return p.replace(/\\/g, '/');
  const rel = relative(root, p);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : p;
}

function displayPath(p: string, root: string): string {
  return normaliseDep(p, root).replace(/\\/g, '/');
}
