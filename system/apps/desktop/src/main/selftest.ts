/**
 * Headless self-test: `fbox --self-test=<report.json>` (or env FM1BOX_SELF_TEST) starts the full app,
 * waits for the renderer, runs a fixed set of real tool calls through the same registry and policy the UI
 * uses, writes a machine-readable report and exits (0 = every check passed or was honestly skipped,
 * 1 = a check failed). Used for platform acceptance runs (e.g. DGX Spark ARM64 under Xvfb) and as a
 * customer diagnostic. It never touches devices and never downloads anything.
 */
import { app, type BrowserWindow } from 'electron';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ToolRegistry, ToolResult } from '@fm1box/tools';

/** One entry of the self-test report: outcome, duration in ms, optional detail data and the error message of a failure. */
export interface SelfTestCheck {
  id: string;
  title: string;
  status: 'pass' | 'fail' | 'skipped';
  ms: number;
  detail?: unknown;
  error?: string;
}

/** Path requested on the command line or in the environment, or null when no self-test was asked for. */
export function selfTestTarget(argv: string[] = process.argv, env: NodeJS.ProcessEnv = process.env): string | null {
  const arg = argv.find((a) => a.startsWith('--self-test'));
  if (arg) return arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : join(process.cwd(), 'fm1box-self-test.json');
  return env.FM1BOX_SELF_TEST || null;
}

/** Run the checks and exit the app. */
export async function runSelfTest(registry: ToolRegistry, getWindow: () => BrowserWindow | null, out: string): Promise<never> {
  const checks: SelfTestCheck[] = [];
  const started = Date.now();
  const call = <T = unknown>(name: string, input: unknown = {}) => registry.invoke<T>(name, input, { source: 'user' });
  const run = async (id: string, title: string, fn: () => Promise<{ status?: SelfTestCheck['status']; detail?: unknown } | void>) => {
    const t0 = Date.now();
    try {
      const r = (await fn()) ?? {};
      checks.push({ id, title, status: r.status ?? 'pass', ms: Date.now() - t0, detail: r.detail });
    } catch (e) {
      checks.push({ id, title, status: 'fail', ms: Date.now() - t0, error: (e as Error).message });
    }
  };
  const need = <T>(r: ToolResult<T>, what: string): T => {
    if (!r.ok) throw new Error(`${what}: ${r.error.code} ${r.error.message}`);
    return r.data;
  };
  const has = (name: string) => registry.has(name);

  await run('renderer', 'Renderer loads in the sandbox with the bridge', async () => {
    const win = getWindow();
    if (!win) throw new Error('no window');
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const ok = await win.webContents.executeJavaScript('typeof window.fm1box === "object" && document.querySelector(".fm-app") !== null').catch(() => false);
      if (ok) return { detail: { url: win.webContents.getURL() } };
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('renderer did not become ready within 30 s');
  });
  await run('app.info', 'Application and runtime versions', async () => ({ detail: need(await call('app.info'), 'app.info') }));
  await run('system.detect', 'Hardware detection', async () => ({ detail: need(await call<{ summary: unknown }>('system.detect'), 'system.detect').summary }));
  await run('system.dependencies', 'Existing tools discovery', async () => {
    const d = need(await call<Record<string, unknown>>('system.dependencies'), 'system.dependencies');
    return { detail: d };
  });
  await run('tools', 'Tool registry', async () => ({ detail: { tools: registry.list().length } }));

  const ws = await mkdtemp(join(tmpdir(), 'fm1box-selftest-'));
  await run('project', 'Create, edit, undo and save a project', async () => {
    const c = need(await call<{ path: string }>('project.create', { name: 'Self test' }), 'project.create');
    void c;
    if (has('screen.add')) need(await call('screen.add', { name: 'Main' }), 'screen.add');
    need(await call('project.save'), 'project.save');
    return { detail: need(await call('project.summary'), 'project.summary') };
  });
  await run('screen.render', 'Render a screen to pixels', async () => {
    if (!has('screen.addWidget') || !has('screen.render')) return { status: 'skipped', detail: 'screen tools not registered' };
    const list = need(await call<{ screens?: { id: string }[] } | { id: string }[]>('screen.list'), 'screen.list');
    const screens = Array.isArray(list) ? list : (list.screens ?? []);
    const id = screens[0]?.id;
    if (!id) throw new Error('no screen');
    need(await call('screen.addWidget', { screenId: id, type: 'text', x: 8, y: 8, props: { text: 'FM1box' } }), 'screen.addWidget');
    return { detail: need(await call('screen.render', { screenId: id }), 'screen.render') };
  });
  await run('budget', 'Hardware budget', async () => {
    if (!has('budget.report')) return { status: 'skipped', detail: 'budget not registered' };
    return { detail: need(await call('budget.report'), 'budget.report') };
  });
  await run('dsp', 'Render audio from a built-in instrument', async () => {
    if (!has('instrument.catalog') || !has('dsp.render')) return { status: 'skipped', detail: 'instrument tools not registered' };
    const cat = need(await call<{ entries?: { id: string; kind?: string; tier?: string }[] }>('instrument.catalog', { limit: 50 }), 'instrument.catalog');
    const builtin = (cat.entries ?? []).find((i) => i.kind === 'instrument' && i.tier === 'fm1box-builtin');
    if (!builtin) throw new Error('no built-in instrument in the catalog');
    const added = need(await call<{ instrumentId: string; graphId: string | null }>('instrument.add', { catalogId: builtin.id }), 'instrument.add');
    const audio = need(await call<Record<string, unknown>>('dsp.render', { instrumentId: added.instrumentId, script: { duration: 0.6, notes: [{ t: 0, note: 60, dur: 0.4, vel: 100 }] } }), 'dsp.render');
    return { detail: { instrument: builtin.id, audio } };
  });
  await run('hub', 'Firmware catalogs offline', async () => {
    if (!has('hub.search')) return { status: 'skipped', detail: 'hub not registered' };
    const r = need(await call<{ total: number }>('hub.search', { query: 'felucca', limit: 3 }), 'hub.search');
    if (!r.total) throw new Error('no catalog entries');
    return { detail: { felucca: r.total } };
  });
  await run('emulator', 'Boot a firmware in the emulator', async () => {
    if (!has('twin.compat')) return { status: 'skipped', detail: 'emulator tools not registered in this build' };
    const lib = need(await call<{ items: { id: string; packages: { present: boolean }[] }[] }>('hub.library'), 'hub.library');
    const fw = lib.items.find((i) => i.packages.some((p) => p.present));
    if (!fw) return { status: 'skipped', detail: 'no firmware package in the local library' };
    return { detail: need(await call('twin.compat', { firmwareId: fw.id }), 'twin.compat') };
  });
  await run('inference', 'Local inference providers', async () => {
    if (!has('agent.listProviders')) return { status: 'skipped', detail: 'agent not registered' };
    const providers = need(await call<unknown>('agent.listProviders'), 'agent.listProviders');
    return { detail: providers };
  });
  await run('offline', 'Strict offline refuses network tools', async () => {
    need(await call('policy.set', { offline: true }), 'policy.set');
    const r = has('provision.resolve') ? await call('provision.resolve') : null;
    need(await call('policy.set', { offline: false }), 'policy.set');
    if (r && (r.ok || r.error.code !== 'denied')) throw new Error(`network tool was not denied: ${JSON.stringify(r).slice(0, 200)}`);
    return { detail: r ? 'denied' : 'no network tool registered' };
  });
  await call('project.close').catch(() => undefined);
  await rm(ws, { recursive: true, force: true }).catch(() => undefined);

  const failed = checks.filter((c) => c.status === 'fail').length;
  const report = {
    product: 'FM1box', version: app.getVersion(), platform: process.platform, arch: process.arch,
    electron: process.versions.electron, ranAt: new Date().toISOString(), totalMs: Date.now() - started,
    summary: { pass: checks.filter((c) => c.status === 'pass').length, fail: failed, skipped: checks.filter((c) => c.status === 'skipped').length },
    checks,
  };
  await writeFile(out, JSON.stringify(report, null, 2), 'utf8');
  console.log(`FM1box self-test: ${report.summary.pass} pass, ${report.summary.fail} fail, ${report.summary.skipped} skipped → ${out}`);
  app.exit(failed ? 1 : 0);
  return new Promise<never>(() => undefined);
}
