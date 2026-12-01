/**
 * Evidence run for the FM1box project pipeline: build the template project, prove the incremental cache
 * (no-op, header touch, source touch), break the build on purpose and fix it from the structured diagnostic,
 * boot the package in the emulator. Writes system/tests/results/build-template.json.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEmptyProject } from '@fm1box/project-model';
import { emuCheck } from './emucheck';
import { buildProject, locatePlatform } from './project-build';
import type { BuildManifest } from './engine';
import type { ToolchainManager } from './toolchain';

const here = dirname(fileURLToPath(import.meta.url));
const SYSTEM = resolve(here, '../../../..');

/**
 * Entry point for `cli.ts template`: runs the evidence sequence described above on a fresh template project
 * and writes build-template.json. Returns 0 when the final build succeeds and the emulator did not halt, else 1.
 */
export async function run(_rest: string[], manager: ToolchainManager): Promise<number> {
  const projectDir = resolve(SYSTEM, '.cache/build/fm1box-template');
  const cacheDir = resolve(SYSTEM, '.cache/build/_cache-template');
  rmSync(projectDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  rmSync(cacheDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  mkdirSync(projectDir, { recursive: true });
  const project = createEmptyProject('Template Synth', 'prj_template', new Date('2026-12-01T00:00:00Z'));
  const platform = locatePlatform({});
  const opts = { projectDir, toolchains: manager, cacheDir, platform };
  const brief = (m: BuildManifest): Record<string, unknown> => ({
    ok: m.ok, ms: m.durationMs, executed: m.executed,
    recompiled: m.steps.filter((s) => s.kind === 'compile' && !s.cached).map((s) => s.label.replace(/^compile /, '').split('/').pop()),
    package: m.package ? { sha256: m.package.sha256, bytes: m.package.bytes, appBytes: m.package.appBytes, appSlot: m.package.appSlot } : null,
    errors: m.diagnostics.filter((d) => d.severity === 'error').map((d) => ({ file: d.file, line: d.line, col: d.col, message: d.message, code: d.code, hint: d.hint })),
  });
  const log = (k: string, v: unknown): void => console.log(`[template] ${k}: ${JSON.stringify(v)}`);

  const first = await buildProject(project, opts);
  log('first build', brief(first.manifest));
  if (!first.manifest.ok) {
    for (const s of first.manifest.steps.filter((x) => !x.ok)) console.log(s.label, '\n', s.log);
    return 1;
  }
  const noop = await buildProject(project, opts);
  log('no-op rebuild', brief(noop.manifest));

  // header touched: only its dependents rebuild
  const hdr = join(projectDir, 'src/app_config.h');
  const appC = join(projectDir, 'src/app.c');
  const extraC = join(projectDir, 'src/extra.c');
  writeFileSync(hdr, '#define APP_EXTRA 1\n');
  writeFileSync(extraC, '#include "app_config.h"\nint fm1box_extra(void) { return APP_EXTRA; }\n');
  const withExtra = await buildProject(project, opts);
  log('added src/extra.c (+header)', brief(withExtra.manifest));
  writeFileSync(hdr, '#define APP_EXTRA 2\n');
  const headerTouch = await buildProject(project, opts);
  log('header changed', brief(headerTouch.manifest));
  writeFileSync(hdr, '#define APP_EXTRA 1\n');
  const headerBack = await buildProject(project, opts);
  log('header changed back (content-addressed hit)', brief(headerBack.manifest));

  // deliberate, safe build failure -> structured diagnostic -> correction
  const good = readFileSync(appC, 'utf8');
  writeFileSync(appC, good.replace('voice[pick].inc = fm1box_phase_inc[note];', 'voice[pick].inc = fm1box_phase_table[note]'));
  const broken = await buildProject(project, opts);
  log('deliberate failure', brief(broken.manifest));
  writeFileSync(appC, good);
  const fixed = await buildProject(project, opts);
  log('after correction', brief(fixed.manifest));
  // linker-level failure
  writeFileSync(extraC, '#include "app_config.h"\nextern int fm1box_missing(void);\nint fm1box_extra(void) { return fm1box_missing(); }\nint keep_me(void);\n');
  writeFileSync(appC, good.replace('dirty_title = 1;', 'extern int fm1box_extra(void); dirty_title = (uint8_t)(1 | fm1box_extra());'));
  const linkBroken = await buildProject(project, opts);
  log('deliberate link failure', brief(linkBroken.manifest));
  rmSync(extraC);
  rmSync(hdr);
  writeFileSync(appC, good);
  const final = await buildProject(project, opts);
  log('final', brief(final.manifest));

  const pkg = new Uint8Array(readFileSync(join(projectDir, final.manifest.package!.path)));
  const emu = await emuCheck({ wasmPath: resolve(SYSTEM, 'packages/twin/assets/fm1_web.wasm'), fwsc: pkg, screenshotPath: resolve(SYSTEM, 'tests/results/screenshots/build-template.bmp'), keyId: 14 + 7 });
  log('emulator', emu);

  const repo = resolve(SYSTEM, '..');
  const portable = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'string' ? x.split(repo).join('<repo>').split(repo.replace(/\\/g, '/')).join('<repo>') : x)));
  writeFileSync(resolve(SYSTEM, 'tests/results/build-template.json'), JSON.stringify(portable({
    generatedAt: new Date().toISOString(),
    note: 'Produced by `pnpm exec jiti packages/sdk/src/cli.ts template`: the FM1box project pipeline (buildProject) on the template project.',
    platform: { ...platform }, toolchain: first.manifest.toolchain, meta: first.manifest.meta,
    firstBuild: { ...brief(first.manifest), commands: first.manifest.steps.filter((s) => s.command).map((s) => ({ kind: s.kind, label: s.label, tool: s.command!.tool, args: s.command!.args })), images: first.manifest.images },
    incremental: {
      noChange: brief(noop.manifest), addedSource: brief(withExtra.manifest), headerChanged: brief(headerTouch.manifest), headerChangedBack: brief(headerBack.manifest),
    },
    agentCorrection: { deliberateCompileFailure: brief(broken.manifest), afterCorrection: brief(fixed.manifest), deliberateLinkFailure: brief(linkBroken.manifest), afterRevert: brief(final.manifest) },
    reproducible: final.manifest.package?.sha256 === first.manifest.package?.sha256,
    emulator: emu,
  }), null, 2));
  console.log('wrote system/tests/results/build-template.json');
  return final.manifest.ok && !emu.halted ? 0 : 1;
}
