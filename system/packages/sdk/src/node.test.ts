/**
 * The SDK tools on a real designed project, with the real budget service: build.run (generate -> compile -> link
 * -> package), the measured sizes handed to budget.recordBuild, the no-op rebuild, a deliberate compile error
 * coming back as a structured diagnostic, inspection tools and path scoping.
 *
 * Needs the verified JieLi toolchain, the AC79 packaging files and the pinned felucca-bsp tree in
 * system/.cache (git-ignored); skips with the reason when they are not provisioned.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createBudgetService, registerBudgetTools } from '@fm1box/budget/node';
import { ProjectStore, type ChangeEvent, type Command, type Project } from '@fm1box/project-model';
import { ToolRegistry, fail, type HostServices } from '@fm1box/tools';
import { registerSdkTools } from './node';
import { designedDemoProject } from './node/project-cli';
import { FELUCCA_BSP_COMMIT } from './project';

const SYSTEM = resolve(__dirname, '../../..');
const needs = [
  join(SYSTEM, '.cache/toolchains/jieli-pi32v2-2.5.3/pi32/bin/clang.exe'),
  join(SYSTEM, '.cache/toolchains/ac79-pack-1.2.1/uboot.boot'),
  join(SYSTEM, `.cache/build/felucca-bsp@${FELUCCA_BSP_COMMIT.slice(0, 12)}/chip/crt0.S`),
];
const missing = needs.filter((p) => !existsSync(p));
const skip = missing.length ? `not provisioned: ${missing.map((p) => p.replace(SYSTEM, 'system')).join(', ')} (pnpm exec jiti packages/sdk/src/cli.ts provision / reference)` : '';

function createHost(project: Project): HostServices & { root: string; projectDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'fm1box-sdk-'));
  const projectDir = join(root, 'project');
  mkdirSync(projectDir, { recursive: true });
  const store = new ProjectStore(project);
  const host: HostServices & { root: string; projectDir: string } = {
    root, projectDir,
    getStore: () => store,
    requireStore: () => store,
    requireProject: () => store.project,
    requireProjectDir: () => projectDir,
    resolveInProject: (rel: string) => {
      const full = resolve(projectDir, rel);
      if (full !== projectDir && !full.startsWith(projectDir + sep)) fail('path_outside_project', `"${rel}" is outside the project.`);
      return full;
    },
    apply: (command: Command): ChangeEvent => store.apply(command, { source: 'user' as never }),
    userDataDir: join(root, 'userdata'),
    cacheDir: (name: string) => { const d = join(root, 'cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: join(root, 'resources'),
    fetch: async () => { throw Object.assign(new Error('network is not available in tests'), { code: 'offline' }); },
    isOffline: () => true,
    callRenderer: async () => fail('renderer_unavailable', 'No renderer in tests.'),
    emit: () => undefined,
    log: () => undefined,
  };
  return host;
}

describe('SDK tools', () => {
  const host = createHost(designedDemoProject());
  const registry = new ToolRegistry();
  registerBudgetTools(registry, createBudgetService(host));
  registerSdkTools(registry, host);
  const call = async <T = any>(name: string, input: unknown = {}): Promise<T> => {
    const r = await registry.invoke<T>(name, input, { source: 'user' });
    if (!r.ok) throw new Error(`${name}: ${r.error.code}: ${r.error.message}`);
    return r.data;
  };
  afterAll(() => rmSync(host.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it('registers the toolchain, build, package, flash, source and git tools', () => {
    const names = registry.list().map((t) => t.name);
    for (const n of ['toolchain.status', 'toolchain.provision', 'toolchain.setPath', 'build.run', 'build.status', 'build.diagnostics', 'build.clean', 'build.manifest', 'build.artifacts', 'build.map',
      'package.inspect', 'package.diff', 'flash.layout', 'source.tree', 'source.read', 'source.search', 'source.write', 'git.status', 'git.commit', 'git.log', 'git.diff']) expect(names).toContain(n);
  });

  it.skipIf(!!skip)(`builds a designed project, records the measured budget, rebuilds with zero compile steps, reports a compile error as a diagnostic${skip ? ` [skips: ${skip}]` : ''}`, async () => {
    const first = await call('build.run');
    expect(first).toMatchObject({ ok: true, errors: 0, firmware: { kind: 'designed', screens: ['Main', 'Detail'], instrument: 'g1 (8 voices)' }, budget: { recorded: true } });
    expect(first.executed.compiled).toBeGreaterThanOrEqual(14);
    const measured = await call('budget.measurements');
    expect(measured.build).toMatchObject({ appImageBytes: first.package.appBytes, packageSha256: first.package.sha256 });
    expect(measured.build.staticRamBytes).toBeGreaterThan(0);
    expect(measured.build.designFingerprint).toMatch(/^fp1-/);
    const again = await call('build.run');
    expect(again.executed).toMatchObject({ compiled: 0, linked: 0 });
    expect(again.package.sha256).toBe(first.package.sha256);

    const cats = await call('build.map', { by: 'category' });
    expect(cats.totals.flash).toBeGreaterThan(0);
    expect(cats.categories.map((c: { category: string }) => c.category)).toContain('platform');
    const layout = await call('flash.layout');
    expect(layout.regions[0]).toMatchObject({ name: 'boot head', protected: true });
    expect((await call('package.inspect')).valid).toBe(true);
    const tree = await call('source.tree');
    expect(tree.generated.map((f: { path: string }) => f.path)).toContain('build/gen/fm1box_screens.c');
    expect(tree.firmware).toMatch(/^designed/);

    // a deliberate error in user code: structured diagnostic, then fixed
    await call('source.write', { path: 'src/extra.c', content: 'int fm1box_extra(void)\n{\n    return undeclared_value;\n}\n' });
    const broken = await call('build.run');
    expect(broken.ok).toBe(false);
    expect(broken.firstErrors[0]).toMatchObject({ file: 'src/extra.c', line: 3, col: 12, code: 'undeclared-identifier' });
    expect(broken.budget).toBeUndefined();
    await call('source.write', { path: 'src/extra.c', find: 'undeclared_value', replace: '1' });
    expect((await call('build.run')).ok).toBe(true);
  }, 300_000);

  it('scopes source writes to src/ and cleans build outputs', async () => {
    const r = await registry.invoke('source.write', { path: 'build/gen/x.c', content: '' }, { source: 'user' });
    expect(r.ok ? null : r.error.code).toBe('path_not_allowed');
    const out = await registry.invoke('source.read', { path: '../outside.c' }, { source: 'user' });
    expect(out.ok).toBe(false);
    writeFileSync(join(host.projectDir, 'keep.txt'), 'x');
    mkdirSync(join(host.projectDir, 'build'), { recursive: true });
    expect(await call('build.clean')).toMatchObject({ removed: 'build/' });
    expect(existsSync(join(host.projectDir, 'build'))).toBe(false);
    expect(existsSync(join(host.projectDir, 'keep.txt'))).toBe(true);
  });
});
