import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolRegistry, type ToolResult } from '@fm1box/tools';
import { EXCHANGE, IR_VERSION, flattenIrWidgets, parseIr, serializeIr, type SceneIr } from './index';
import { createBlenderService, registerBlenderTools, type BlenderService, type RunResult, type Runner } from './node';
import { ADDON_DIR, createFakeHost, encodeTestPng, sampleProject, sha256, type FakeHost } from './test-helpers';

const BLENDER_TOOLS = ['blender.copyBufferInfo', 'blender.detect', 'blender.exportScene', 'blender.importScene', 'blender.installAddon', 'blender.openInBlender', 'blender.readCopyBuffer', 'blender.render', 'blender.roundTrip', 'blender.status', 'blender.unwatch', 'blender.watch'];
const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '', timedOut: false, error: null, durationMs: 5 });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const until = async (cond: () => boolean, ms = 5000): Promise<void> => {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); }
};

interface Rig {
  host: FakeHost;
  registry: ToolRegistry;
  service: BlenderService;
  calls: Array<{ command: string; args: string[] }>;
  spawned: Array<{ command: string; args: string[] }>;
  exchange: string;
  userScripts: string;
  userConfig: string;
  call<T = any>(tool: string, input?: unknown, source?: 'user' | 'agent'): Promise<ToolResult<T>>;
  data<T = any>(tool: string, input?: unknown): Promise<T>;
}
const rigs: Rig[] = [];

/** A registry + service over a temp project. `blender: null` = no install; otherwise a fake executable answering as that version. */
function rig(opts: { blender?: string | null; project?: ReturnType<typeof sampleProject> | null; policy?: boolean; isolate?: boolean; console?: (command: string, r: { userConfig: string }) => string } = {}): Rig {
  const host = createFakeHost(opts.project === undefined ? {} : { project: opts.project });
  const version = opts.blender === undefined ? '4.0.2' : opts.blender;
  const exe = join(host.root, `Blender ${version ?? 'none'}`, 'blender.exe');
  if (version) { mkdirSync(join(exe, '..'), { recursive: true }); writeFileSync(exe, 'not a real executable'); }
  const userScripts = join(host.root, 'blender-user', 'scripts');
  const userConfig = join(host.root, 'blender-user', 'config');
  const calls: Rig['calls'] = [], spawned: Rig['spawned'] = [];
  const run: Runner = async (command, args) => {
    calls.push({ command, args });
    if (args[0] === '--version') return ok(`Blender ${version}\n\tbuild date: 2023-12-05\n`);
    const script = args[args.indexOf('--python') + 1] ?? '';
    const rest = args.slice(args.indexOf('--') + 1);
    if (script.endsWith('fm1box_admin.py')) {
      const installed = existsSync(join(userScripts, 'addons', 'fm1box_blender', '__init__.py'));
      return ok(`${opts.console?.(rest[0]!, { userConfig }) || 'noise'}\nFM1BOX_JSON:${JSON.stringify({ ok: true, command: rest[0], blenderVersion: version, addonsDir: join(userScripts, 'addons'), configDir: join(host.root, 'blender-user', 'config'), installed, installedVersion: installed ? '0.1.0' : null, enabled: rest[0] === 'enable' })}\n`);
    }
    if (script.endsWith('headless.py') && rest[0] === 'roundtrip') {
      // Stand-in for Blender: hand the scene back unchanged, as the real add-on is shown to do in blender-live.test.ts.
      const dir = rest[rest.indexOf('--exchange') + 1]!;
      const ir = JSON.parse(readFileSync(join(dir, EXCHANGE.fromFm1box), 'utf8')) as SceneIr;
      ir.provenance = { source: 'blender', exportedAt: '2026-12-01T00:00:01.000Z' };
      ir.generator = { tool: 'fm1box-blender-addon', version: '0.1.0', blenderVersion: version ?? undefined };
      writeFileSync(join(dir, EXCHANGE.fromBlender), serializeIr(ir));
      writeFileSync(rest[rest.indexOf('--report') + 1]!, JSON.stringify({ ok: true, blenderVersion: version, timings: { importMs: 40, exportMs: 8 } }));
      return ok('FM1BOX_REPORT {"ok": true}');
    }
    return { code: 1, stdout: '', stderr: 'unexpected invocation', timedOut: false, error: null, durationMs: 1 };
  };
  const service = createBlenderService(host, {
    run, candidates: () => (version ? [{ path: exe, source: 'test fixture' }] : []), addonDir: ADDON_DIR, env: { BLENDER_USER_SCRIPTS: userScripts, FM1BOX_BLENDER: '', ...(opts.isolate ? { BLENDER_USER_CONFIG: userConfig } : {}) },
    spawnDetached: async (command, args) => { spawned.push({ command, args }); return { pid: 4242 }; },
    watchDebounceMs: 30, watchPollMs: 40, now: () => new Date('2026-12-01T10:00:00.000Z'),
  });
  const registry = new ToolRegistry(opts.policy ? { policy: new DefaultPolicy(() => DEFAULT_POLICY_SETTINGS) } : {});
  registerBlenderTools(registry, service);
  const r: Rig = {
    host, registry, service, calls, spawned, userScripts, userConfig, exchange: join(host.projectDir, 'blender', 'exchange'),
    call: (tool, input = {}, source = 'user') => registry.invoke(tool, input, { source }),
    data: async (tool, input = {}) => {
      const res = await registry.invoke<any>(tool, input, { source: 'user' });
      if (!res.ok) throw new Error(`${tool}: ${res.error.code}: ${res.error.message}`);
      return res.data;
    },
  };
  rigs.push(r);
  return r;
}

afterEach(() => {
  for (const r of rigs.splice(0)) { r.service.dispose(); r.host.cleanup(); }
});

/** What the add-on would write: the exported IR with edits applied, as `blender.ir.json`. */
function blenderWrites(r: Rig, edit: (ir: SceneIr) => void, raw?: (doc: any) => void): SceneIr {
  const ir = JSON.parse(readFileSync(join(r.exchange, EXCHANGE.fromFm1box), 'utf8')) as SceneIr;
  ir.provenance = { source: 'blender', exportedAt: '2026-12-01T10:05:00.000Z' };
  ir.generator = { tool: 'fm1box-blender-addon', version: '0.1.0', blenderVersion: '4.0.2' };
  edit(ir);
  const doc = clone(ir) as any;
  raw?.(doc);
  writeFileSync(join(r.exchange, EXCHANGE.fromBlender), `${JSON.stringify(doc, null, 2)}\n`);
  return ir;
}
const widget = (ir: SceneIr, id: string) => flattenIrWidgets(ir.screens.flatMap((s) => s.widgets)).find((x) => x.id === id)!;
function orbPng(): Uint8Array {
  const rgba = new Uint8Array(6 * 4 * 4);
  for (let i = 0; i < 24; i++) rgba.set([200, 20, 20, i % 5 ? 255 : 0], i * 4);
  return encodeTestPng(6, 4, rgba);
}
function addRenderedOrb(r: Rig, ir: SceneIr, path = 'assets/blender/ast_orb.png'): Uint8Array {
  const png = orbPng();
  if (!path.includes('..') && !/^([a-zA-Z]:|\/)/.test(path)) { mkdirSync(join(r.exchange, path, '..'), { recursive: true }); writeFileSync(join(r.exchange, path), png); }
  ir.assets.push({ id: 'ast_orb', name: 'Orb', kind: 'image', path, bytes: png.length, sha256: sha256(png), width: 6, height: 4, targetFormat: 'rgb565', role: 'rendered', renderedFrom: { object: 'Orb', engine: 'BLENDER_WORKBENCH', antialiasing: false } });
  ir.screens[0]!.widgets.push({ id: 'w_orb', type: 'image', name: 'Orb', rect: { x: 76, y: 36, w: 6, h: 4 }, z: 100, visible: true, locked: false, props: { assetId: 'ast_orb' }, bindings: {}, blender: { object: 'Orb', renderAsAsset: true } });
  return png;
}

describe('Blender is optional', () => {
  it('registers the documented tools with honest permissions', () => {
    const r = rig();
    const tools = r.registry.list({ family: 'blender' });
    expect(tools.map((t) => t.name)).toEqual(BLENDER_TOOLS);
    const perms = Object.fromEntries(tools.map((t) => [t.name, t.permissions]));
    expect(perms['blender.installAddon']).toEqual(['fs.write', 'exec']);
    expect(perms['blender.openInBlender']).toContain('exec');
    expect(perms['blender.roundTrip']).toContain('exec');
    expect(perms['blender.importScene']).toEqual(['project.read', 'project.write']);
    expect(tools.filter((t) => t.readOnly).map((t) => t.name).sort()).toEqual(['blender.copyBufferInfo', 'blender.detect', 'blender.readCopyBuffer', 'blender.status']);
    for (const t of tools) expect(t.permissions).not.toContain('network');
  });

  it('reports blender_not_found with a remediation from every tool that needs Blender', async () => {
    const r = rig({ blender: null });
    const detect = await r.data('blender.detect');
    expect(detect).toMatchObject({ status: 'blender_not_found', installs: [], selected: null });
    expect(detect.remediation).toMatch(/optional.*blender\.org.*Settings/s);
    for (const tool of ['blender.exportScene', 'blender.importScene', 'blender.installAddon', 'blender.openInBlender', 'blender.roundTrip', 'blender.render', 'blender.watch']) {
      const res = await r.call(tool);
      expect(res.ok, tool).toBe(false);
      if (!res.ok) {
        expect(res.error.code, tool).toBe('blender_not_found');
        expect(res.error.hint, tool).toMatch(/Blender is optional/);
      }
    }
    expect(existsSync(r.exchange)).toBe(false); // nothing was written
    expect(r.spawned).toEqual([]);
    expect((await r.call('blender.unwatch')).ok).toBe(true);
    expect((await r.data('blender.status')).watching).toBe(false);
  });

  it('detects installs with version, support range and add-on state', async () => {
    const r = rig({ blender: '4.0.2' });
    const d = await r.data('blender.detect');
    expect(d.status).toBe('ok');
    expect(d.installs).toHaveLength(1);
    expect(d.selected).toMatchObject({ version: '4.0.2', versionSource: 'blender --version', source: 'test fixture', supported: true, note: null, addon: { installed: false, upToDate: false, enabled: false } });
    expect(d.addon).toMatchObject({ available: true, version: '0.1.0', irVersion: IR_VERSION });
    expect(r.calls.filter((c) => c.args[0] === '--version')).toHaveLength(1);
    await r.data('blender.detect'); // cached: Blender is not started again
    expect(r.calls.filter((c) => c.args[0] === '--version')).toHaveLength(1);
    const old = rig({ blender: '3.5.1' });
    const o = await old.data('blender.detect');
    expect(o.selected).toMatchObject({ version: '3.5.1', supported: false });
    expect(o.selected.note).toMatch(/outside the range.*3\.6/);
    const missing = await r.call('blender.roundTrip', { path: join(r.host.root, 'nowhere', 'blender.exe') });
    expect(missing.ok ? '' : missing.error.code).toBe('blender_not_found');
  });
});

describe('export / import through the exchange folder', () => {
  it('exports IR and image assets, then imports Blender\'s edit as ONE undo step that undo restores', async () => {
    const r = rig();
    const before = r.host.store!.project;
    const exp = await r.data('blender.exportScene', { assetByteBudget: 65536 });
    expect(exp).toMatchObject({ irVersion: IR_VERSION, summary: { screens: 2, widgets: 22, motions: 2, assets: 1 }, assetsCopied: ['assets/logo.png'], assetsMissing: [] });
    expect(parseIr(JSON.parse(readFileSync(join(r.exchange, EXCHANGE.fromFm1box), 'utf8'))).limits).toEqual({ assetByteBudget: 65536, bandHeight: 16 });
    expect(existsSync(join(r.exchange, 'assets', 'logo.png'))).toBe(true);
    expect(r.host.store!.canUndo).toBe(false);

    let png: Uint8Array = new Uint8Array();
    blenderWrites(r, (ir) => {
      widget(ir, 'w_title').rect.x = 20;
      widget(ir, 'w_cutoff').props.color = '#00FF00';
      widget(ir, 'w_cutoff').blender = { object: 'Cutoff', material: 'Brass' };
      ir.motions[0]!.tracks[0]!.keyframes[1]!.value = 20;
      ir.diagnostics.push({ code: 'easing_approximated', severity: 'info', target: 'w_title', message: 'Bezier handles are approximated as easeInOut.' });
      png = addRenderedOrb(r, ir);
    });
    const preview = await r.data('blender.importScene', { dryRun: true });
    expect(preview).toMatchObject({ applied: false, dryRun: true, assetsCopied: ['assets/blender/ast_orb.png'] });
    expect(r.host.store!.project).toBe(before);
    expect(existsSync(join(r.host.projectDir, 'assets', 'blender'))).toBe(false);

    const imp = await r.data('blender.importScene');
    expect(imp).toMatchObject({
      applied: true, source: 'blender', assetsCopied: ['assets/blender/ast_orb.png'],
      summary: { widgetsAdded: { count: 1, ids: ['w_orb'] }, widgetsUpdated: { count: 2 }, assetsSaved: { count: 1 }, motionsSaved: { count: 1, ids: ['mot_intro'] }, widgetsRemoved: { count: 0 }, blenderStateChanged: true },
      changedScreenIds: ['scr_main'],
    });
    expect(imp.warnings.map((w: any) => w.code)).toContain('easing_approximated');
    // one undo step, attributed to the caller, and the asset file is inside the project
    expect(r.host.store!.history()).toHaveLength(1);
    expect(r.host.store!.history()[0]!.label).toBe('Import from Blender');
    expect(r.host.applied).toHaveLength(1);
    expect((r.host.applied[0]!.source as any).source).toBe('user');
    const after = r.host.store!.project;
    expect(after.screens.scr_main!.widgets.find((x) => x.id === 'w_title')!.x).toBe(20);
    expect(after.screens.scr_main!.widgets.at(-1)).toMatchObject({ id: 'w_orb', type: 'image', props: { assetId: 'ast_orb' } });
    expect(after.assets.ast_orb).toMatchObject({ path: 'assets/blender/ast_orb.png', width: 6, height: 4, bytes: png.length, sha256: sha256(png) });
    expect(sha256(new Uint8Array(readFileSync(join(r.host.projectDir, 'assets', 'blender', 'ast_orb.png'))))).toBe(sha256(png));
    expect(after.screens.scr_menu).toBe(before.screens.scr_menu); // untouched screens keep identity

    // importing the same file again changes nothing and adds no undo step
    const again = await r.data('blender.importScene');
    expect(again).toMatchObject({ applied: false, summary: { opCount: 0 }, assetsCopied: [] });
    expect(r.host.store!.history()).toHaveLength(1);

    r.host.store!.undo();
    expect(r.host.store!.project.screens).toEqual(before.screens);
    expect(r.host.store!.project.motions).toEqual(before.motions);
    expect(r.host.store!.project.assets).toEqual(before.assets);
    expect(r.host.store!.project.settings).toEqual(before.settings);

    const events = r.host.events.filter((e) => e.channel === 'service:status' && e.payload.id === 'blender-link');
    expect(events.at(-1)!.payload.blender.lastSync).toMatchObject({ direction: 'import', applied: false });
    expect(events.some((e) => e.payload.blender.lastSync?.applied === true && e.payload.blender.lastSync.changedScreenIds.includes('scr_main'))).toBe(true);
  });

  it('attributes an agent import to the agent and needs no approval for project-only tools', async () => {
    const r = rig({ policy: true });
    expect((await r.call('blender.exportScene', {}, 'agent')).ok).toBe(true);
    blenderWrites(r, (ir) => { widget(ir, 'w_title').rect.y = 9; });
    const res = await r.call('blender.importScene', {}, 'agent');
    expect(res.ok).toBe(true);
    expect((r.host.applied[0]!.source as any).source).toBe('agent');
    expect(r.host.store!.history()[0]!.source).toBe('agent');
  });

  it('rejects traversal and other unsafe asset paths without writing anything', async () => {
    const r = rig();
    await r.data('blender.exportScene');
    writeFileSync(join(r.host.root, 'evil.png'), orbPng());
    for (const path of ['../evil.png', '../../../evil.png', 'assets/../../evil.png', 'C:/Windows/evil.png', '/etc/evil.png', 'assets\\evil.png', 'assets/blender/../../../evil.png']) {
      blenderWrites(r, (ir) => { addRenderedOrb(r, ir, path); });
      const res = await r.call('blender.importScene');
      expect(res.ok, path).toBe(false);
      if (!res.ok) expect(res.error.code, path).toBe('unsafe_path');
    }
    // a file that exists in the exchange folder but outside assets/ is refused too
    blenderWrites(r, (ir) => { addRenderedOrb(r, ir, 'notassets/ast_orb.png'); });
    const outside = await r.call('blender.importScene');
    expect(outside.ok ? '' : outside.error.code).toBe('unsafe_path');
    expect(r.host.store!.canUndo).toBe(false);
    expect(readdirSync(join(r.host.projectDir, 'assets'))).toEqual(['logo.png']);
    expect(readdirSync(r.host.projectDir).sort()).toEqual(['assets', 'blender']);
  });

  it('rejects symlinked assets, hash mismatches, non-PNG data and wrong projects', async () => {
    const r = rig();
    await r.data('blender.exportScene');
    blenderWrites(r, (ir) => { addRenderedOrb(r, ir); });
    writeFileSync(join(r.exchange, 'assets', 'blender', 'ast_orb.png'), encodeTestPng(1, 1, new Uint8Array([1, 2, 3, 255])));
    const mismatch = await r.call('blender.importScene');
    expect(mismatch.ok ? '' : mismatch.error.code).toBe('hash_mismatch');

    blenderWrites(r, (ir) => { addRenderedOrb(r, ir); const junk = new TextEncoder().encode('MZ this is not an image'); writeFileSync(join(r.exchange, 'assets', 'blender', 'ast_orb.png'), junk); ir.assets.at(-1)!.sha256 = sha256(junk); });
    const notPng = await r.call('blender.importScene');
    expect(notPng.ok ? '' : notPng.error.code).toBe('invalid_asset');

    let linked = true;
    blenderWrites(r, (ir) => {
      addRenderedOrb(r, ir, 'assets/blender/link.png');
      const target = join(r.exchange, 'assets', 'blender', 'link.png');
      writeFileSync(join(r.host.root, 'secret.png'), orbPng());
      try { rmSync(target); symlinkSync(join(r.host.root, 'secret.png'), target); } catch { linked = false; }
    });
    if (linked) {
      const sym = await r.call('blender.importScene');
      expect(sym.ok ? '' : sym.error.code).toBe('unsafe_path');
    }

    blenderWrites(r, (ir) => { ir.project = { id: 'prj_someone_else', name: 'Other' }; });
    const other = await r.call('blender.importScene');
    expect(other.ok ? '' : other.error.code).toBe('project_mismatch');
    expect((await r.call('blender.importScene', { allowOtherProject: true })).ok).toBe(true);
    expect(existsSync(join(r.host.projectDir, 'assets', 'blender'))).toBe(false);
  });

  it('rejects unsupported versions, invalid documents and a missing file', async () => {
    const r = rig();
    const none = await r.call('blender.importScene');
    expect(none.ok ? '' : none.error.code).toBe('not_found');
    await r.data('blender.exportScene');
    blenderWrites(r, () => undefined, (doc) => { doc.irVersion = IR_VERSION + 1; });
    const newer = await r.call('blender.importScene');
    expect(newer.ok ? '' : newer.error.code).toBe('unsupported_version');
    if (!newer.ok) expect(newer.error.hint).toMatch(/add-on/);
    blenderWrites(r, () => undefined, (doc) => { doc.screens[0].widgets[0].rect = 'big'; });
    const invalid = await r.call('blender.importScene');
    expect(invalid.ok ? '' : invalid.error.code).toBe('invalid_ir');
    writeFileSync(join(r.exchange, EXCHANGE.fromBlender), '{ "format": "fm1box-scene-ir", ');
    const partial = await r.call('blender.importScene');
    expect(partial.ok ? '' : partial.error.code).toBe('invalid_ir');
    expect(r.host.store!.canUndo).toBe(false);
    const noProject = rig({ project: null });
    const np = await noProject.call('blender.exportScene');
    expect(np.ok ? '' : np.error.code).toBe('no_project');
  });

  it('keeps widgets Blender did not send unless removeMissing is set', async () => {
    const r = rig();
    await r.data('blender.exportScene');
    blenderWrites(r, (ir) => { ir.screens[0]!.widgets = ir.screens[0]!.widgets.filter((x) => x.id !== 'w_icon'); });
    const kept = await r.data('blender.importScene');
    expect(kept).toMatchObject({ applied: false, summary: { notInIr: { count: 1, ids: ['w_icon'] } } });
    const removed = await r.data('blender.importScene', { removeMissing: true });
    expect(removed).toMatchObject({ applied: true, summary: { widgetsRemoved: { count: 1, ids: ['w_icon'] } } });
    expect(r.host.store!.project.screens.scr_main!.widgets.some((x) => x.id === 'w_icon')).toBe(false);
  });
});

describe('live reload', () => {
  it('imports when Blender rewrites blender.ir.json and tells the renderer which screens changed', async () => {
    const r = rig();
    await r.data('blender.exportScene');
    const started = await r.data('blender.watch');
    expect(started).toMatchObject({ watching: true });
    expect(r.host.events.at(-1)!.payload).toMatchObject({ id: 'blender-link', state: 'running' });
    const t0 = Date.now();
    blenderWrites(r, (ir) => { widget(ir, 'm_list').rect.h = 150; });
    await until(() => r.host.store!.canUndo);
    const latency = Date.now() - t0;
    expect(r.host.store!.project.screens.scr_menu!.widgets[0]!.h).toBe(150);
    expect(r.host.store!.history()[0]).toMatchObject({ label: 'Import from Blender', source: 'import' });
    const sync = r.host.events.at(-1)!.payload.blender.lastSync;
    expect(sync).toMatchObject({ ok: true, trigger: 'watch', direction: 'import', applied: true, changedScreenIds: ['scr_menu'] });
    expect(latency).toBeLessThan(3000);

    // a broken file is reported, not applied, and the watcher survives
    writeFileSync(join(r.exchange, EXCHANGE.fromBlender), '{ nope');
    await until(() => r.host.events.at(-1)!.payload.state === 'unhealthy');
    expect(r.host.events.at(-1)!.payload.blender.lastSync).toMatchObject({ ok: false, trigger: 'watch' });
    blenderWrites(r, (ir) => { widget(ir, 'm_list').rect.h = 140; });
    await until(() => r.host.store!.project.screens.scr_menu!.widgets[0]!.h === 140);
    expect(r.host.store!.history()).toHaveLength(2);

    const stopped = await r.data('blender.unwatch');
    expect(stopped.watching).toBe(false);
    blenderWrites(r, (ir) => { widget(ir, 'm_list').rect.h = 130; });
    await new Promise((res) => setTimeout(res, 250));
    expect(r.host.store!.project.screens.scr_menu!.widgets[0]!.h).toBe(140);
  });
});

describe('tools that start Blender', () => {
  it('runs the headless round trip with an explicit argument array and returns diff + evidence', async () => {
    const r = rig();
    const rt = await r.data('blender.roundTrip');
    expect(rt).toMatchObject({ equal: true, counts: { added: 0, removed: 0, changed: 0 }, changes: [], reimportDesignOps: 0, blender: { version: '4.0.2' }, summary: { exported: { widgets: 22 }, returned: { widgets: 22, source: 'blender' } } });
    for (const key of ['irIn', 'irOut', 'report', 'log', 'diff'] as const) expect(existsSync(rt.evidence[key]), key).toBe(true);
    expect(rt.evidence.dir).toContain('/blender/roundtrip/2026-12-01T10-00-00-000Z');
    expect(rt.lossy.length).toBeGreaterThan(5);
    const launch = r.calls.find((c) => c.args.includes('roundtrip'))!;
    expect(launch.args.slice(0, 5)).toEqual(['--background', '--factory-startup', '--python-exit-code', '1', '--python']);
    expect(launch.args[5]).toMatch(/fm1box_blender[\\/]headless\.py$/);
    expect(launch.args.slice(6, 9)).toEqual(['--', 'roundtrip', '--exchange']);
    expect(r.host.store!.canUndo).toBe(false); // the check never changes the project
    expect(r.spawned).toEqual([]);
  });

  it('fails clearly when Blender exits with an error or there is no .blend to render', async () => {
    const r = rig();
    const render = await r.call('blender.render');
    expect(render.ok ? '' : render.error.code).toBe('blend_not_found');
    if (!render.ok) expect(render.error.hint).toMatch(/blender\/scene\.blend/);
    mkdirSync(join(r.host.projectDir, 'blender'), { recursive: true });
    writeFileSync(join(r.host.projectDir, 'blender', 'scene.blend'), 'BLENDER');
    const failed = await r.call('blender.render'); // the fake answers exit code 1 for anything but roundtrip
    expect(failed.ok ? '' : failed.error.code).toBe('blender_failed');
    if (!failed.ok) expect(failed.error.message).toMatch(/failed during "render"/);
    const escape = await r.call('blender.render', { blend: '../outside.blend' });
    expect(escape.ok ? '' : escape.error.code).toBe('unsafe_path');
  });

  it('installs the add-on: copies exactly the shipped files, removes stale ones, enables it', async () => {
    const r = rig();
    const target = join(r.userScripts, 'addons', 'fm1box_blender');
    mkdirSync(join(target, '__pycache__'), { recursive: true });
    writeFileSync(join(target, 'old_module.py'), '# from an older version');
    writeFileSync(join(target, '__pycache__', 'x.pyc'), 'x');
    const res = await r.data('blender.installAddon');
    const names = res.written.map((f: any) => f.path.split('/fm1box_blender/')[1]).sort();
    expect(names).toEqual(['__init__.py', 'copybuffer.py', 'fcurves.py', 'headless.py', 'ir.py', 'mesh2d.py', 'pngio.py', 'quantize.py', 'render.py', 'scene.py', 'ui.py', 'validate.py']);
    for (const f of res.written) {
      expect(f.path.startsWith(target.replace(/\\/g, '/'))).toBe(true);
      expect(sha256(new Uint8Array(readFileSync(f.path)))).toBe(f.sha256);
    }
    expect(res.removed.map((p: string) => p.split('/').pop()).sort()).toEqual(['__pycache__', 'old_module.py']);
    expect(res).toMatchObject({ enabled: true, preferencesSaved: true, addonVersion: '0.1.0', blender: { version: '4.0.2' }, preferencesFile: null });
    expect(readFileSync(join(target, '__init__.py'), 'utf8')).toMatch(/SPDX-License-Identifier: GPL-3\.0-or-later/);
    const admin = r.calls.filter((c) => c.args.some((a) => a.endsWith('fm1box_admin.py')));
    expect(admin.map((c) => c.args.at(-1))).toEqual(['paths', 'enable']); // no redirected profile: no pre-flight needed
    expect(admin[1]!.args).not.toContain('--factory-startup'); // enabling must edit the real preferences
    const d = await r.data('blender.detect');
    expect(d.selected.addon).toMatchObject({ installed: true, upToDate: true, version: '0.1.0', enabled: true });
  });

  it('reports the preferences file Blender saved, and refuses to enable when a redirected profile is ignored', async () => {
    const REAL = 'C:\\Users\\me\\AppData\\Roaming\\Blender Foundation\\Blender\\4.0\\config\\userpref.blend';
    // normal install: enabling saves the user's userpref.blend, and the tool says so
    const normal = rig({ console: (c) => (c === 'enable' ? `Read prefs: "${REAL}"\nWriting userprefs: "${REAL}" ok` : '') });
    const res = await normal.data('blender.installAddon');
    expect(res.preferencesFile).toBe(REAL.replace(/\\/g, '/'));
    expect(normal.registry.get('blender.installAddon')!.summarize!({ enable: true })).toMatch(/saves Blender preferences/);

    // redirected profile that Blender ignores (it does so when the directory is missing): nothing may be enabled or saved
    const leaky = rig({ console: () => `Read prefs: "${REAL}"`, isolate: true });
    const refused = await leaky.call('blender.installAddon');
    expect(refused.ok ? '' : refused.error.code).toBe('profile_isolation_failed');
    if (!refused.ok) expect(refused.error.message).toMatch(/NOT enabled, and no preferences were changed/);
    expect(leaky.calls.filter((c) => c.args.some((a) => a.endsWith('fm1box_admin.py'))).map((c) => c.args[c.args.indexOf('--') + 1])).toEqual(['paths', 'status']); // `enable` never ran
    expect(existsSync(leaky.userConfig)).toBe(true); // the service creates the redirected directory so that Blender honours it

    // redirected profile that is honoured: the guard flag is passed into Blender and the saved file is inside it
    const good = rig({ console: (c, r) => (c === 'enable' ? `Writing userprefs: "${join(r.userConfig, 'userpref.blend')}" ok` : ''), isolate: true });
    const fine = await good.data('blender.installAddon');
    expect(fine.preferencesFile).toBe(join(good.userConfig, 'userpref.blend').replace(/\\/g, '/'));
    const enable = good.calls.find((c) => c.args.includes('enable'))!;
    expect(enable.args.slice(-2)).toEqual(['--require-config-dir', good.userConfig]);
    expect(good.calls.find((c) => c.args.includes('paths'))!.args).not.toContain('--require-config-dir');

    // and if Blender still reports saving elsewhere, the tool fails loudly instead of claiming success
    const wrong = rig({ console: (c) => (c === 'enable' ? 'Writing userprefs: "C:\\elsewhere\\userpref.blend" ok' : ''), isolate: true });
    const bad = await wrong.call('blender.installAddon');
    expect(bad.ok ? '' : bad.error.code).toBe('profile_isolation_failed');
  });

  it('opens the GUI only as an operator action: the agent needs approval', async () => {
    const r = rig({ policy: true });
    const denied = await r.call('blender.openInBlender', {}, 'agent');
    expect(denied.ok ? '' : denied.error.code).toBe('not_approved');
    const install = await r.call('blender.installAddon', {}, 'agent');
    expect(install.ok ? '' : install.error.code).toBe('not_approved');
    expect(r.spawned).toEqual([]);
    expect(existsSync(r.exchange)).toBe(false);

    const opened = await r.data('blender.openInBlender', { liveLink: true });
    expect(opened).toMatchObject({ launched: true, pid: 4242, blend: null, liveLink: true, summary: { screens: 2 } });
    expect(r.spawned).toHaveLength(1);
    expect(r.spawned[0]!.args).toEqual(['--python', join(r.exchange, 'fm1box_open.py')]);
    const script = readFileSync(join(r.exchange, 'fm1box_open.py'), 'utf8');
    expect(script).toContain(`EXCHANGE = ${JSON.stringify(r.exchange)}`);
    expect(script).toContain('LIVE = True');
    expect(script).not.toMatch(/socket|urllib|http|subprocess/);
    expect(existsSync(join(r.exchange, EXCHANGE.fromFm1box))).toBe(true);
    // with a saved scene the .blend is opened first
    mkdirSync(join(r.host.projectDir, 'blender'), { recursive: true });
    writeFileSync(join(r.host.projectDir, 'blender', 'scene.blend'), 'BLENDER');
    const again = await r.data('blender.openInBlender', { liveLink: false });
    expect(again.blend).toBe('blender/scene.blend');
    expect(r.spawned[1]!.args[0]).toBe(join(r.host.projectDir, 'blender', 'scene.blend'));
    expect(readFileSync(join(r.exchange, 'fm1box_open.py'), 'utf8')).toContain('LIVE = False');
  });
});

describe('add-on packaging', () => {
  it('ships a GPL-compatible, network-free add-on whose pure modules never import bpy', () => {
    const dir = join(ADDON_DIR, 'fm1box_blender');
    const files = readdirSync(dir).filter((f) => f.endsWith('.py')).sort();
    expect(files).toEqual(['__init__.py', 'copybuffer.py', 'fcurves.py', 'headless.py', 'ir.py', 'mesh2d.py', 'pngio.py', 'quantize.py', 'render.py', 'scene.py', 'ui.py', 'validate.py']);
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src.split('\n')[0], f).toBe('# SPDX-License-Identifier: GPL-3.0-or-later');
      expect(src, f).not.toMatch(/^\s*(import|from)\s+(socket|urllib|http|requests|subprocess|ftplib|smtplib)\b/m);
      if (['fcurves.py', 'ir.py', 'mesh2d.py', 'pngio.py', 'quantize.py', 'validate.py'].includes(f)) expect(src, f).not.toMatch(/^\s*(import|from)\s+(bpy|mathutils|bmesh)\b/m);
    }
    expect(readFileSync(join(dir, 'ir.py'), 'utf8')).toMatch(new RegExp(`^IR_VERSION = ${IR_VERSION}$`, 'm'));
    expect(existsSync(join(ADDON_DIR, '..', 'LICENSE-NOTE.md'))).toBe(true);
    expect(existsSync(join(ADDON_DIR, '..', 'IR.md'))).toBe(true);
  });
});
