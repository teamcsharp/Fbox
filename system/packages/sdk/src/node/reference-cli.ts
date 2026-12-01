/** CLI glue for reference builds: runs them and writes system/tests/results/build-reference.json. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReference, type ReferenceContext, type ReferenceName, type ReferenceRecord } from './reference';
import type { ToolchainManager } from './toolchain';

const here = dirname(fileURLToPath(import.meta.url));
const SYSTEM = resolve(here, '../../../..');
const RESULTS = resolve(SYSTEM, 'tests/results');

/**
 * The `ReferenceContext` of this repository: sources from `vendor/upstream`, builds under `system/.cache/build`,
 * the twin's emulator wasm, screenshots in `system/tests/results/screenshots`, and the Dinghy 0.6.1 release to compare with.
 */
export function referenceContext(manager: ToolchainManager): ReferenceContext {
  return {
    manager,
    upstreamDir: resolve(SYSTEM, '../vendor/upstream'),
    buildRoot: resolve(SYSTEM, '.cache/build'),
    wasmPath: resolve(SYSTEM, 'packages/twin/assets/fm1_web.wasm'),
    screenshotDir: resolve(RESULTS, 'screenshots'),
    upstreamRelease: { dinghy: resolve(SYSTEM, '../vendor/hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc') },
    log: (l) => console.log(l),
  };
}

const rel = (p: string): string => p.replace(resolve(SYSTEM, '..'), '').replace(/\\/g, '/').replace(/^\//, '');

/** Make absolute paths in a record repository-relative so the evidence file is the same on every machine. */
function portable<T>(v: T): T {
  const base = resolve(SYSTEM, '..');
  const fix = (s: string): string => s.split(base).join('<repo>').split(base.replace(/\\/g, '/')).join('<repo>');
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'string' ? fix(x) : x))) as T;
}

/**
 * Entry point for `cli.ts reference <name|all>` (and `template`, delegated to template-cli). Builds the named
 * references, merges their records into build-reference.json with repository-relative paths, and returns the
 * process exit code: 0 when every build succeeded, 1 otherwise.
 */
export async function run(cmd: string, rest: string[], manager: ToolchainManager): Promise<number> {
  if (cmd === 'template') {
    const mod = await import('./template-cli');
    return mod.run(rest, manager);
  }
  const which = rest[0] ?? 'all';
  const names: ReferenceName[] = which === 'all' ? ['dinghy', 'hwtest', 'fm1-open'] : [which as ReferenceName];
  const ctx = referenceContext(manager);
  const file = resolve(RESULTS, 'build-reference.json');
  let doc: { generatedAt: string; host: unknown; note: string; builds: Record<string, ReferenceRecord> } = { generatedAt: '', host: {}, note: '', builds: {} };
  if (existsSync(file)) { try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch { /* rewrite */ } }
  let failed = 0;
  for (const name of names) {
    let rec: ReferenceRecord;
    try { rec = await buildReference(name, ctx); }
    catch (e) {
      console.error(`[${name}] could not run:`, e instanceof Error ? e.message : e);
      failed++;
      continue;
    }
    if (!rec.ok) {
      failed++;
      console.log(`[${name}] FAILED at ${rec.failure?.step}`);
      for (const d of rec.failure?.diagnostics ?? []) console.log(`   ${d.file ?? ''}:${d.line ?? ''}: ${d.message}`);
      if (rec.failure?.log) console.log(rec.failure.log.slice(0, 3000));
    } else {
      console.log(`[${name}] package ${rel(resolve(rec.planRoot, rec.package!.path))} ${rec.package!.bytes} B sha256 ${rec.package!.sha256}`);
    }
    doc.builds[name] = portable(rec);
  }
  doc.generatedAt = new Date().toISOString();
  doc.host = { platform: process.platform, arch: process.arch, node: process.version };
  doc.note = 'Produced by `pnpm exec jiti packages/sdk/src/cli.ts reference <name>`. <repo> is the repository root. Artifacts are under system/.cache/build/<name>@<commit>/ (git-ignored).';
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(file, JSON.stringify(doc, null, 2));
  console.log(`wrote ${rel(file)}`);
  return failed ? 1 : 0;
}
