/**
 * Registration point for package services. Each package contributes tools through
 * `register<Pkg>Tools(registry, host)` from its `/node` entry; wire them here.
 */
import { app, dialog, type BrowserWindow } from 'electron';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { getHardwareProfile, listHardwareProfiles } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type PolicySettings, type ToolRegistry } from '@fm1box/tools';
import type { BridgeEvents } from '@fm1box/editor';
import type { ProjectService } from './projects';
import { registerFirmwareStarterTools } from './firmware-starters';
import { registerTemplateLibrary } from './template-library';
import {registerPipTools} from './pip';
import {registerRestartTools} from './restart-scene';
import { registerDiagnostics } from './diagnostics';
import {registerMusicTools} from './music-workbench';
import { registerFirmwareCacheTools,type FirmwareCache } from './firmware-cache';
import {registerFirmwareStudies} from './firmware-study';
import { createBuiltinGateway, createHostServices, type NetGateway } from './host';
import { createSecretStore } from './secrets';
import { registerTestingTools } from './testing';
import { createBudgetService, registerBudgetTools } from '@fm1box/budget/node';
import { createRuntimeService, registerRuntimeTools, type RuntimeService } from '@fm1box/runtime/node';
import { createHubService, registerHubTools } from '@fm1box/hub/node';
import { registerCanvasTools } from '@fm1box/canvas/node';
import { registerMotionTools } from '@fm1box/motion/node';
import { registerInstrumentsTools } from '@fm1box/instruments/node';
import { createBlenderService, registerBlenderTools } from '@fm1box/blender/node';
import { registerSdkTools } from '@fm1box/sdk/node';
import { registerTwinTools } from '@fm1box/twin/node';
import { registerComposerTools } from '@fm1box/composer/node';
import { createAnatomyService, registerAnatomyTools, targetFromHubRecord } from '@fm1box/anatomy/node';
import { createAgentService, registerAgentTools } from '@fm1box/agent/node';
import { registerDocsTools as registerDocsPackageTools } from '@fm1box/docs/node';
import { registerBridgeTools } from '@fm1box/bridge/node';
import { registerRomHelperTools } from '@fm1box/bridge/romhelper/node';

/**
 * Main-process wiring handed to {@link registerServices}: the tool registry, project service, bridge emitter,
 * scoped log, the live (mutable) policy settings object, user-data directory, the main window, and hooks
 * through which the runtime package takes over policy, the workspace directory and quit-time cleanup.
 */
export interface ServiceContext {
  registry: ToolRegistry;
  projects: ProjectService;
  emit: <C extends keyof BridgeEvents>(channel: C, payload: BridgeEvents[C]) => void;
  log: (level: 'debug' | 'info' | 'warn' | 'error', scope: string, message: string) => void;
  policySettings: PolicySettings;
  userData: string;
  getWindow: () => BrowserWindow | null;
  setPolicyOverlay: (fn: () => Partial<PolicySettings>) => void;
  setWorkspaceOverride: (fn: () => string | null) => void;
  onBeforeQuit: (handler: () => Promise<void>) => void;
}

/** A package registration that must never take the whole app down if it fails to load. */
async function wire(ctx: ServiceContext, name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    ctx.log('info', 'services', `${name} ready`);
  } catch (err) {
    ctx.log('error', 'services', `${name} failed to start: ${(err as Error).stack ?? err}`);
  }
}

/**
 * Register the app-level tools (`app.info`, `tools.list`, `renderer.reply`, `hardware.profile`, `policy.get`,
 * `policy.set`) and wire every package's tools. A package that fails to load is logged and skipped, never
 * fatal. Network: until the runtime package is up, requests go through the built-in offline/LAN gateway
 * (audited to `<userData>/logs/net-audit.jsonl`); afterwards through the runtime's audited gateway.
 * `policy.set` needs the `secrets` permission, so the assistant can never change offline/LAN mode.
 * Renderer-service calls time out after 30 s by default (`timeout`) and fail with `renderer_unavailable`
 * without a window. Test-only `e2e.fakeFlash` is registered only when `FM1BOX_E2E=1` in unpackaged builds.
 * @returns the HostServices passed to the packages.
 */
export async function registerServices(ctx: ServiceContext): Promise<HostServices> {
  const { registry } = ctx;

  let runtime: RuntimeService | null = null;
  let gateway: NetGateway = createBuiltinGateway(
    () => ctx.policySettings,
    (line) => { void appendFile(join(ctx.userData, 'logs', 'net-audit.jsonl'), JSON.stringify(line) + '\n').catch(() => undefined); },
  );
  const pendingRenderer = new Map<string, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  let rendererSeq = 0;
  const callRenderer: HostServices['callRenderer'] = (service, payload, opts) => {
    const win = ctx.getWindow();
    if (!win || win.isDestroyed()) return Promise.reject(Object.assign(new Error('No application window is open'), { code: 'renderer_unavailable' }));
    const id = `rc_${Date.now().toString(36)}_${++rendererSeq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pendingRenderer.delete(id); reject(Object.assign(new Error(`Renderer service "${service}" timed out`), { code: 'timeout' })); }, opts?.timeoutMs ?? 30_000);
      const done = (fn: (v: any) => void) => (v: unknown) => { clearTimeout(timer); pendingRenderer.delete(id); fn(v); };
      pendingRenderer.set(id, { resolve: done(resolve as (v: unknown) => void), reject: done(reject) });
      opts?.signal?.addEventListener('abort', () => pendingRenderer.get(id)?.reject(Object.assign(new Error('cancelled'), { code: 'cancelled' })), { once: true });
      ctx.emit('renderer:call', { id, service, payload });
    });
  };
  const host = createHostServices({
    projects: ctx.projects,
    policySettings: ctx.policySettings,
    emit: (channel, payload) => ctx.emit(channel as keyof BridgeEvents, payload as never),
    log: ctx.log,
    gateway: () => gateway,
    callRenderer: async (service, payload, opts) => {
      try { return await callRenderer(service, payload, opts) as never; }
      catch (err) { const e = err as { code?: string; message?: string; hint?: string }; return fail(e.code ?? 'renderer_service_error', e.message ?? String(err), { hint: e.hint }); }
    },
  });
  void gateway; // replaced by the runtime package's gateway once wired

  registry.registerAll([
    defineTool({
      name: 'app.info', family: 'app', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Application version, platform and runtime versions.',
      input: z.object({}),
      handler: () => ({
        name: 'fBox', version: app.getVersion(), platform: process.platform, arch: process.arch,
        electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
        packaged: app.isPackaged, userData: ctx.userData,
        // Automated runs can suppress the first-run wizard; never set in normal launches.
        skipFirstRunSetup: process.env.FM1BOX_SKIP_SETUP === '1' || process.argv.some((a) => a.startsWith('--self-test')) || !!process.env.FM1BOX_SELF_TEST,
      }),
    }),
    defineTool({
      name: 'tools.list', family: 'tools', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List registered tools (name, family, description, permissions).',
      input: z.object({ family: z.string().optional() }),
      handler: (input) => registry.list(input.family ? { family: input.family } : undefined).map((t) => ({ name: t.name, family: t.family, description: t.description, permissions: t.permissions })),
    }),
    defineTool({
      name: 'renderer.reply', family: 'renderer', version: '1.0.0', permissions: [],
      description: 'Internal: the renderer answers a renderer-service call. Not for agent use.',
      input: z.object({ id: z.string(), ok: z.boolean(), data: z.unknown().optional(), error: z.object({ code: z.string(), message: z.string(), hint: z.string().optional() }).optional() }),
      handler: (input, toolCtx) => {
        if (toolCtx.source !== 'user') fail('denied', 'renderer.reply can only be sent by the application window');
        const p = pendingRenderer.get(input.id);
        if (!p) return { delivered: false };
        if (input.ok) p.resolve(input.data); else p.reject(input.error ?? { code: 'renderer_service_error', message: 'unknown error' });
        return { delivered: true };
      },
    }),
    defineTool({
      name: 'hardware.profile', family: 'hardware', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Evidence-labelled hardware profile (display, controls, memory map, audio, USB). Unknown facts are null with confidence "unknown".',
      input: z.object({ id: z.string().default('fm1') }),
      handler: (input) => {
        try { return getHardwareProfile(input.id); } catch { return fail('not_found', `No hardware profile "${input.id}"`, { hint: `Available: ${listHardwareProfiles().map((p) => p.id).join(', ')}` }); }
      },
    }),
    defineTool({
      name: 'policy.get', family: 'policy', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Current safety policy: strict offline, LAN mode and permissions granted to the agent.',
      input: z.object({}),
      handler: () => ({ ...ctx.policySettings }),
    }),
    defineTool({
      name: 'policy.set', family: 'policy', version: '1.0.0', permissions: ['secrets'],
      description: 'Change strict-offline / LAN mode. Operator only: the agent can never call this.',
      input: z.object({ offline: z.boolean().optional(), lanEnabled: z.boolean().optional() }),
      handler: async (input) => {
        if (runtime) {
          // Operator settings are the single source of truth once the runtime service is up.
          const patch: Record<string, boolean> = {};
          if (input.offline !== undefined) patch.offline = input.offline;
          if (input.lanEnabled !== undefined) patch.lanEnabled = input.lanEnabled;
          await runtime.updateSettings(patch, 'user');
          Object.assign(ctx.policySettings, runtime.policySettings());
        } else {
          if (input.offline !== undefined) ctx.policySettings.offline = input.offline;
          if (input.lanEnabled !== undefined) ctx.policySettings.lanEnabled = input.lanEnabled;
        }
        ctx.log('info', 'policy', `offline=${ctx.policySettings.offline} lan=${ctx.policySettings.lanEnabled}`);
        return { ...ctx.policySettings };
      },
    }),
  ]);

  if (process.env.FM1BOX_E2E === '1' && !app.isPackaged) {
    // Test-only tools (never registered in packaged builds): exercise the approval path end to end.
    registry.register(defineTool({
      name: 'e2e.fakeFlash', family: 'e2e', version: '1.0.0', permissions: ['flash', 'device.write'],
      description: 'TEST ONLY: requires the flash approval and then does nothing.',
      input: z.object({ label: z.string().default('test image') }),
      summarize: (i) => `TEST: pretend to flash "${i.label}" (no device is touched)`,
      handler: (i) => ({ simulated: true, flashed: false, label: i.label }),
    }));
  }

  // ---- package services (added as each package lands) -------------------------------------------
  const secrets = createSecretStore(join(ctx.userData, 'secrets.json'));

  await wire(ctx, 'runtime', async () => {
    const pick = async (props: Electron.OpenDialogOptions['properties'], opts: { title: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) => {
      const win = ctx.getWindow();
      const options: Electron.OpenDialogOptions = { title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters, properties: props };
      const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    };
    const service = createRuntimeService({
      appVersion: app.getVersion(),
      paths: { userData: ctx.userData, logs: join(ctx.userData, 'logs'), documents: app.getPath('documents'), temp: app.getPath('temp') },
      secrets: {
        isAvailable: () => secrets.available(),
        get: async (name) => (await secrets.get(name)) ?? null,
        set: (name, value) => secrets.set(name, value),
        delete: (name) => secrets.delete(name),
        list: () => secrets.list(),
      },
      dialogs: {
        pickDirectory: (o) => pick(['openDirectory', 'createDirectory'], o),
        pickFile: (o) => pick(['openFile'], o),
        saveFile: async (o) => {
          const win = ctx.getWindow();
          const r = win ? await dialog.showSaveDialog(win, o) : await dialog.showSaveDialog(o);
          return r.canceled || !r.filePath ? null : r.filePath;
        },
      },
      emit: (channel, payload) => ctx.emit(channel, payload as never),
      log: (level, scope, message) => ctx.log(level, scope, message),
      onBeforeQuit: (handler) => ctx.onBeforeQuit(handler),
    });
    await service.init();
    runtime = service;
    // From here on every HTTP request of every package goes through the runtime's audited gateway.
    gateway = { fetch: (url, init, opts) => service.net.fetch(url, init as never, { purpose: opts?.purpose ?? 'other' } as never) as Promise<Response> };
    ctx.setPolicyOverlay(() => service.policySettings());
    ctx.setWorkspaceOverride(() => service.settings.get().directories.workspace ?? null);
    registerRuntimeTools(registry, service);
  });

  await wire(ctx, 'canvas', () => { registerCanvasTools(registry, host); });
  await wire(ctx, 'motion', () => { registerMotionTools(registry, host); });
  await wire(ctx, 'instruments', () => { registerInstrumentsTools(registry, host); });
  await wire(ctx, 'sdk', () => { registerSdkTools(registry, host); });
  await wire(ctx, 'twin', () => {
    const twin = registerTwinTools(registry, host, {
      workerPath: join(__dirname, 'twin-worker.js'),
      wasmPath: app.isPackaged ? join(host.resourcesDir, 'twin', 'fm1_web.wasm') : join(__dirname, '../../../../packages/twin/assets/fm1_web.wasm'),
    });
    ctx.onBeforeQuit(async () => { await twin.dispose(); });
  });
  await wire(ctx, 'diagnostics', () => registerDiagnostics(registry, host, ctx.onBeforeQuit));
  await wire(ctx, 'blender', () => {
    const b = createBlenderService(host, {
      appVersion: app.getVersion(),
      configuredPath: () => runtime?.settings.get().toolchains.blenderPath ?? null,
      addonDir: app.isPackaged ? join(host.resourcesDir, 'blender', 'addon') : join(__dirname, '../../../../packages/blender/addon'),
    });
    registerBlenderTools(registry, b);
    ctx.onBeforeQuit(async () => { await b.dispose(); });
  });

  let hubService: ReturnType<typeof createHubService> | null = null;
  let firmwareCache:FirmwareCache|null=null;
  await wire(ctx, 'hub', async () => {
    hubService = createHubService(host, { appVersion: app.getVersion() });
    registerHubTools(registry, hubService);
    firmwareCache=await registerFirmwareCacheTools(registry,host,hubService,{folders:[app.getPath('downloads'),join(app.getPath('documents'),'fBox')],onQuit:ctx.onBeforeQuit});
  });
  let anatomyService: ReturnType<typeof createAnatomyService> | null = null;
  await wire(ctx, 'anatomy', () => {
    const a = createAnatomyService(host, {
      workerEntry: join(__dirname, 'anatomy-worker.js'),
      resolveFirmware: (id, v) => {
        if (!hubService) return null;
        try { return targetFromHubRecord(hubService.get(id), hubService.lib.root, v); } catch { return null; }
      },
    });
    registerAnatomyTools(registry, a);
    anatomyService = a;
    ctx.onBeforeQuit(async () => { await a.dispose(); });
  });
  await wire(ctx, 'composer', () => { registerComposerTools(registry, host, { anatomy: anatomyService }); });
  registerFirmwareStarterTools(registry, ctx.projects, anatomyService);
  registerTemplateLibrary(registry, host, hubService);
  if(hubService&&firmwareCache)await registerFirmwareStudies(registry,host,hubService,firmwareCache,anatomyService,ctx.onBeforeQuit);
  registerTestingTools(registry, host, { appVersion: app.getVersion() });
  const pip=registerPipTools(registry,host,ctx.getWindow);
  registerRestartTools(registry,host,ctx.projects,ctx.userData,pip);
  await wire(ctx,'music',()=>registerMusicTools(registry,host,process.env.PORTABLE_EXECUTABLE_DIR?join(process.env.PORTABLE_EXECUTABLE_DIR,'system'):join(app.getAppPath(),'..','..'),ctx.onBeforeQuit));

  await wire(ctx, 'agent', async () => {
    const agent = createAgentService({
      registry,
      dataDir: join(ctx.userData, 'agent'),
      fetch: ((url: string, init?: RequestInit) => gateway.fetch(String(url), init, { purpose: 'inference' })) as never,
      getSettings: () => ({ ...ctx.policySettings }),
      emit: (channel, payload) => ctx.emit(channel, payload),
      getProjectRevision: () => ctx.projects.getStore()?.revision ?? null,
      secrets,
    });
    registerAgentTools(registry, agent);
    await agent.ready;
  });
  await wire(ctx, 'budget', () => { registerBudgetTools(registry, createBudgetService(host)); });
  await wire(ctx, 'docs', () => { registerDocsPackageTools(registry, host); });
  await wire(ctx, 'bridge', () => {
    const rom = registerRomHelperTools(registry, host);
    registerBridgeTools(registry, host, { romTransport: rom.transport });
    ctx.onBeforeQuit(async () => { await rom.dispose(); });
  });

  return host;
}
