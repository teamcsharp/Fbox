/**
 * createRuntimeService(host, deps): the main-process runtime service — settings, secrets, net gateway,
 * system detection, dependency discovery, LAN discovery, provisioning, service supervision, the setup
 * wizard and diagnostics — wired together behind one object. Nothing here imports Electron: everything
 * Electron-specific arrives through `RuntimeHost`.
 */
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CATALOG_RECOMMENDED, USER_IMPORTS, findModel, planProvisioning, recommendModels, type ModelRecommendation, type ProvisionPlan, type UserImportId } from '../catalog';
import { compareVersions, extractVersion, summarizeDependencies, versionAtLeast, type DependencyInstance, type OllamaModelInfo } from '../deps';
import type { EndpointProbeResult, LanDiscoveryRequest, LanDiscoveryResult, ProbeEndpoint, PullModel } from '../lan';
import { hostPortOfUrl, normalizeEndpointInput, type NetClass } from '../netclass';
import type { AuditEntry, ProvisionJobStatus, ServiceStatus, SetupProgressEvent } from '../services';
import {
  SECRET_NAME_PATTERN, SettingsError, profileDefaults, secretNameForProvider, toolPolicyFromSettings, touchesOperatorOnlySettings,
  type Profile, type ProviderEndpoint, type ProviderKind, type Settings, type SettingsLoadReport, type SettingsView,
} from '../settings';
import { summarizeSystem, type KnownUsbDevice, type SystemInfo, type SystemSummary } from '../system';
import {
  WIZARD_STEP_INFO, buildDiagnosticsBundle, buildUninstallPlan, restoreWizardState, runSmokeTest, wizardReducer, wizardView,
  type DiagnosticsBundle, type LogLine, type RemovableId, type SmokeCheckId, type SmokeChecks, type SmokeReport, type UninstallPlan, type WizardEvent, type WizardState,
  type SetupView, type WizardStepId,
} from '../wizard';
import { defaultOllamaModelsDir, detectSystem } from './detect';
import { discoverDependencies, discoverOllamaReport, inspectGhidraDir, inspectJieliDir, listOllamaStoreModels, ollamaBaseUrlFromEnv, queryOllamaApi, type DependencyDiscovery } from './discover';
import { errMessage, isFile, readJsonFile, run, writeFileAtomic, type Runner } from './exec';
import { createNetGateway, type NetGateway } from './gateway';
import { createBasicEndpointProbe, createOllamaPullModel, discoverLan, type LanContext } from './lan-node';
import { createProvisionEngine, type ProvisionEngine } from './provision';
import { createSettingsStore, type SettingsStore } from './settings-store';
import { createInferenceSmokeChecks } from './smoke';
import { createSupervisor, findFreePort, type ServiceLogLine, type Supervisor } from './supervisor';

// ---------------------------------------------------------------------------------------------
// Host contract (implemented by apps/desktop with Electron APIs)
// ---------------------------------------------------------------------------------------------

export interface RuntimeSecrets {
  /** False when the OS has no usable credential storage (e.g. Linux without a keyring). */
  isAvailable(): boolean;
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
  /** Names of stored secrets (never values). */
  list(): Promise<string[]>;
}

export interface RuntimeDialogs {
  pickDirectory(opts: { title: string; defaultPath?: string }): Promise<string | null>;
  pickFile(opts: { title: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>;
  saveFile(opts: { title: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }): Promise<string | null>;
}

/** Everything Electron-specific the runtime needs. apps/desktop implements it; tests pass a plain object. */
export interface RuntimeHost {
  appVersion: string;
  paths: {
    /** app.getPath('userData'): settings, setup state, managed tools, caches. */
    userData: string;
    /** app.getPath('logs'). */
    logs: string;
    /** app.getPath('documents'): the default workspace is <documents>/FM1box. */
    documents: string;
    temp: string;
  };
  /** Backed by Electron safeStorage. */
  secrets: RuntimeSecrets;
  dialogs?: RuntimeDialogs;
  /** Push a bridge event to the renderer(s). */
  emit(channel: 'service:status' | 'setup:progress', payload: unknown): void;
  log(level: 'debug' | 'info' | 'warn' | 'error', scope: string, message: string, data?: unknown): void;
  /** Register work to finish before the app quits (the service stops its managed processes there). */
  onBeforeQuit?(handler: () => Promise<void>): void;
  /**
   * What the program installer is configured to do, so the removal plan can say it truthfully.
   * `removesAppData`: does the uninstaller delete the app data folder? Omitted = not known.
   */
  installer?: { removesAppData: boolean | null };
}

/** A file the desktop build ships (emulator, documentation, SDK reference inputs, recovery helper) that setup verifies. */
export interface BundledComponent {
  id: string;
  name: string;
  /** What it is needed for, in the operator's words. */
  purpose: string;
  /** Absolute path of the file or folder in the installed app. */
  path: string;
}

/** Result of checking the bundled components (`injected: false` when the desktop did not list them). */
export interface ComponentsReport {
  injected: boolean;
  checkedAt: string;
  components: (BundledComponent & { state: 'found' | 'missing'; bytes: number | null })[];
}

/** What "Remove FM1box data" did, item by item. */
export interface RemoveDataResult {
  removed: { id: string; path: string | null; what: string }[];
  /** Listed but kept (for example a file another program still holds open). */
  failed: { id: string; path: string | null; what: string; error: string }[];
  /** Credential names that were deleted from the credential store. */
  credentialsDeleted: string[];
  /** FM1box must be restarted: its in-memory state still describes the deleted data. */
  restartRequired: true;
}

/** Capabilities owned by other packages, injected by the desktop app. All optional: a missing one is reported, never faked. */
export interface RuntimeDeps {
  /** @fm1box/agent: provider capability negotiation. Without it the built-in basic probe is used. */
  probeEndpoint?: ProbeEndpoint;
  /** @fm1box/agent: model pull. Without it the built-in Ollama /api/pull client is used. */
  pullModel?: PullModel;
  /**
   * Smoke-test checks from agent / sdk / twin / bridge. A missing check is reported as BLOCKED. The
   * runtime has its own `localInference` and `toolCall` checks against the assistant's endpoint; an
   * injected check with the same id replaces it.
   */
  smokeChecks?: SmokeChecks;
  /** USB identities to label in the device list (from the hardware profile; nothing is hardcoded here). */
  knownUsbDevices?: KnownUsbDevice[];
  /** App-wide recent log lines for diagnostics; the runtime's own ring is used when absent. */
  recentLogs?: () => LogLine[];
  runner?: Runner;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  /** Search conventional install locations during dependency discovery (default true). */
  scanDefaultLocations?: boolean;
  lan?: Pick<LanContext, 'interfaces' | 'tcpProbe' | 'mdnsBrowse'>;
  resolveHost?: (host: string) => Promise<string[]>;
  /**
   * Bundled components setup verifies (R3.7): the emulator WASM, the local documentation, the SDK
   * reference inputs and the recovery helper. Supplied by the desktop (it knows its resources folder);
   * when absent, setup says they were not checked.
   */
  bundledComponents?: BundledComponent[];
}

export class RuntimeError extends Error {
  constructor(readonly code: string, message: string, readonly hint?: string) {
    super(message);
    this.name = 'RuntimeError';
  }
}

export interface RuntimeService {
  readonly host: RuntimeHost;
  readonly settings: SettingsStore;
  /** The only HTTP path for the whole app: other packages receive `net.fetch`. */
  readonly net: NetGateway;
  readonly supervisor: Supervisor;
  readonly paths: { settingsFile: string; wizardFile: string; auditFile: string; toolsDir: string; downloadsDir: string; diagnosticsDir: string; defaultWorkspace: string };

  /** Load settings and setup state. Call once at startup before anything else. */
  init(): Promise<{ settings: SettingsLoadReport; setup: 'fresh' | 'resumed' | 'reset-invalid'; firstRun: boolean }>;
  shutdown(): Promise<void>;

  detect(opts?: { refresh?: boolean }): Promise<SystemInfo>;
  dependencies(opts?: { refresh?: boolean; selectedModel?: string | null }): Promise<DependencyDiscovery>;
  recommend(): Promise<ModelRecommendation>;

  settingsView(): Promise<SettingsView>;
  updateSettings(patch: unknown, source: string): Promise<Settings>;
  /** For @fm1box/tools DefaultPolicy: `new DefaultPolicy(() => ({ ...defaults, ...service.policySettings() }))`. */
  policySettings(): { offline: boolean; lanEnabled: boolean };
  setSecret(name: string, value: string | null): Promise<{ name: string; stored: boolean }>;
  /** Native folder picker (RuntimeHost.dialogs); null when cancelled. */
  pickDirectory(title: string, defaultPath?: string): Promise<string | null>;

  auditLog(limit?: number): Promise<AuditEntry[]>;
  discoverLan(request: LanDiscoveryRequest, signal?: AbortSignal): Promise<LanDiscoveryResult>;
  addEndpoint(input: AddEndpointInput): Promise<{ provider: ProviderEndpoint; probe: EndpointProbeResult | null; class: NetClass | 'unresolved' }>;
  removeEndpoint(id: string): Promise<{ removed: boolean }>;

  provisionPlan(opts?: { selectedModel?: string | null }): Promise<ProvisionPlan>;
  /** Fetch size data that needs the network (zig index) so the plan can show it. */
  provisionResolve(): Promise<{ zig: string }>;
  provisionStart(opts: { stepIds?: string[]; consent: boolean; selectedModel?: string | null }): Promise<ProvisionJobStatus>;
  provisionCancel(jobId?: string): boolean;
  provisionStatus(): Promise<ProvisionJobStatus | null>;
  importPath(id: UserImportId, candidate?: string | null): Promise<{ ok: boolean; path: string | null; version: string | null; problems: string[] }>;

  /** Make sure an Ollama able to run `model` is available (reusing a running one) and return its base URL. */
  ensureOllama(model?: string | null): Promise<string>;
  serviceList(): ServiceStatus[];
  serviceStart(id: string): Promise<ServiceStatus>;
  serviceStop(id: string): Promise<ServiceStatus>;
  serviceRestart(id: string): Promise<ServiceStatus>;
  serviceLogs(id: string, limit?: number): ServiceLogLine[];

  setupView(): SetupView;
  setupEvent(event: WizardEvent): Promise<SetupView>;
  /** Run the automatic work of the current step (detect, discover, smoke-test). */
  setupRun(signal?: AbortSignal): Promise<SetupView>;
  runSmokeTest(opts?: { only?: SmokeCheckId[]; signal?: AbortSignal }): Promise<SmokeReport>;
  setupRepair(step: WizardStepId, signal?: AbortSignal): Promise<SetupView>;

  exportDiagnostics(opts?: { path?: string | null; pick?: boolean }): Promise<{ path: string; bytes: number; bundle: DiagnosticsBundle }>;
  /** What "Remove FM1box data" deletes and keeps; reading it deletes nothing. */
  uninstallPlan(): Promise<UninstallPlan>;
  /**
   * Delete the items of the removal plan (credentials, managed tools, logs, diagnostics, settings and
   * setup state, the default cache; `include` adds ticked optional items). The workspace is never touched.
   * Needs `consent: true`. Afterwards the service refuses further changes until FM1box is restarted.
   */
  removeAppData(opts: { consent: boolean; include?: RemovableId[] }): Promise<RemoveDataResult>;

  /**
   * Run the inference and tool-call checks against a given endpoint and model (not necessarily the
   * assistant's): a real chat request and a real tool-call request through the audited gateway.
   */
  testModel(opts: { providerId: string; model: string; signal?: AbortSignal }): Promise<SmokeReport>;
  /** Import a local GGUF file into the Ollama FM1box uses (`ollama create <name>` with `FROM <file>`). */
  importGguf(opts: { path: string; name: string }): Promise<{ ok: boolean; name: string; path: string; bytes: number | null; problems: string[]; output: string }>;
  /** Check the bundled components the desktop listed (see RuntimeDeps.bundledComponents). */
  components(): Promise<ComponentsReport>;
}

export interface AddEndpointInput {
  /** host, host:port or URL. */
  url: string;
  kind?: ProviderKind;
  label?: string;
  /** Stored in OS credential storage, never in settings. */
  apiKey?: string | null;
  /** Probe it before saving (default true). */
  probe?: boolean;
  /** Required to save an endpoint on a public address. */
  confirmPublic?: boolean;
  source?: 'manual' | 'discovered';
}

const OLLAMA_SERVICE = 'ollama';
const USER_OLLAMA_SERVICE = 'ollama-user';
const LOCAL_PROVIDER_ID = 'local-ollama';

export function createRuntimeService(host: RuntimeHost, deps: RuntimeDeps = {}): RuntimeService {
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const arch = deps.arch ?? process.arch;
  const runner = deps.runner ?? run;
  const userData = host.paths.userData;
  const paths = {
    settingsFile: path.join(userData, 'settings.json'),
    wizardFile: path.join(userData, 'setup-state.json'),
    provisionFile: path.join(userData, 'provision-state.json'),
    smokeFile: path.join(userData, 'smoke-report.json'),
    auditFile: path.join(host.paths.logs, 'net-audit.jsonl'),
    toolsDir: path.join(userData, 'tools'),
    downloadsDir: path.join(userData, 'cache', 'downloads'),
    diagnosticsDir: path.join(userData, 'diagnostics'),
    defaultWorkspace: path.join(host.paths.documents, 'FM1box'),
  };

  const logRing: LogLine[] = [];
  const log = (level: LogLine['level'], scope: string, message: string, data?: unknown) => {
    logRing.push({ at: new Date().toISOString(), level, scope, message, ...(data !== undefined ? { data } : {}) });
    if (logRing.length > 500) logRing.splice(0, logRing.length - 500);
    try {
      host.log(level, scope, message, data);
    } catch {
      /* logging must never break the service */
    }
  };
  const emit = (channel: 'service:status' | 'setup:progress', payload: unknown) => {
    try {
      host.emit(channel, payload);
    } catch {
      /* no renderer attached */
    }
  };
  const progress = (e: SetupProgressEvent) => emit('setup:progress', e);

  const store = createSettingsStore({ file: paths.settingsFile, log: (level, m) => log(level, 'settings', m) });
  const gateway = createNetGateway({ getSettings: () => store.get(), log: (level, m, d) => log(level, 'net', m, d), auditFile: paths.auditFile, resolveHost: deps.resolveHost });
  const supervisor = createSupervisor({ log: (level, m) => log(level, 'services', m) });
  supervisor.onStatus((s) => emit('service:status', s));

  let loadReport: SettingsLoadReport | null = null;
  let wizard: WizardState = restoreWizardState(null).state;
  let smokeReport: SmokeReport | null = null;
  let lastSystem: SystemInfo | null = null;
  let lastDeps: DependencyDiscovery | null = null;
  let zigIndex: unknown;
  let lastJob: ProvisionJobStatus | null = null;
  let persistChain: Promise<unknown> = Promise.resolve();
  /** The automatic step that is running right now (pausing setup aborts it). */
  let activeRun: AbortController | null = null;
  /** Set by removeAppData: the files behind the in-memory state are gone; nothing may be written again. */
  let dataRemoved = false;
  const refuseAfterRemoval = () => {
    if (dataRemoved) throw new RuntimeError('data_removed', 'FM1box data was removed in this session', 'Quit FM1box and start it again; setup then begins from the first step.');
  };

  const effectiveDirs = () => {
    const s = store.get();
    const models = s.directories.models ? { path: s.directories.models, source: 'settings' } : defaultOllamaModelsDir(env);
    return {
      workspace: s.directories.workspace ?? paths.defaultWorkspace,
      cache: s.directories.cache ?? path.join(userData, 'cache'),
      models: models.path, modelsSource: models.source,
      managedTools: paths.toolsDir, userData,
    };
  };

  // ---- detection / discovery ------------------------------------------------------------------

  async function detect(opts: { refresh?: boolean } = {}): Promise<SystemInfo> {
    if (lastSystem && !opts.refresh) return lastSystem;
    const dirs = effectiveDirs();
    lastSystem = await detectSystem({
      paths: { workspace: dirs.workspace, models: dirs.models, cache: dirs.cache, appData: userData },
      knownUsbDevices: deps.knownUsbDevices, runner, platform, arch, env,
      onPhase: (phase) => progress({ kind: 'detect', phase }),
    });
    log('info', 'detect', `system detected in ${lastSystem.durationMs} ms`, summarizeSystem(lastSystem));
    return lastSystem;
  }

  const managedOllamaUrl = (): string | null => {
    if (!supervisor.has(OLLAMA_SERVICE)) return null;
    const st = supervisor.status(OLLAMA_SERVICE);
    return st.managed && st.state === 'running' ? st.url : null;
  };
  const modelInUse = (explicit?: string | null) => explicit ?? store.get().modelRoles.coding?.model ?? CATALOG_RECOMMENDED.default4b;

  async function dependencies(opts: { refresh?: boolean; selectedModel?: string | null } = {}): Promise<DependencyDiscovery> {
    if (lastDeps && !opts.refresh && opts.selectedModel === undefined) return lastDeps;
    const extra = managedOllamaUrl();
    lastDeps = await discoverDependencies({
      settings: store.get(), fetch: gateway.fetch, managedToolsDir: paths.toolsDir, selectedModel: modelInUse(opts.selectedModel),
      extraOllamaUrls: extra ? [extra] : [], runner, platform, arch, env, scanDefaultLocations: deps.scanDefaultLocations,
      onPhase: (phase) => progress({ kind: 'detect', phase }),
    });
    log('info', 'discover', `dependencies discovered in ${lastDeps.durationMs} ms`, summarizeDependencies(lastDeps.reports));
    return lastDeps;
  }

  // ---- settings and secrets -------------------------------------------------------------------

  async function secretNames(): Promise<string[]> {
    try {
      return host.secrets.isAvailable() ? await host.secrets.list() : [];
    } catch {
      return [];
    }
  }

  async function updateSettings(patch: unknown, source: string): Promise<Settings> {
    refuseAfterRemoval();
    const restricted = touchesOperatorOnlySettings(patch);
    if (restricted.length && source !== 'user' && source !== 'system') {
      throw new RuntimeError('denied', `only the local operator may change ${restricted.join(', ')}`, 'Ask the operator to change this in Settings.');
    }
    const before = store.get();
    let effectivePatch = patch;
    // Picking a profile also sets the network flag that goes with it, unless the same patch sets it explicitly.
    const p = patch as { profile?: Profile; lanEnabled?: boolean } | null;
    if (p && typeof p === 'object' && p.profile && p.profile !== before.profile && p.lanEnabled === undefined) {
      effectivePatch = { ...(patch as object), ...profileDefaults(p.profile) };
    }
    const next = await store.update(effectivePatch);
    if (before.offline !== next.offline || before.lanEnabled !== next.lanEnabled || before.profile !== next.profile) {
      log('info', 'settings', `network posture: profile=${next.profile} offline=${next.offline} lanEnabled=${next.lanEnabled} (changed by ${source})`);
    }
    return next;
  }

  async function setSecret(name: string, value: string | null): Promise<{ name: string; stored: boolean }> {
    refuseAfterRemoval();
    if (!SECRET_NAME_PATTERN.test(name)) throw new RuntimeError('invalid_input', 'secret names may only contain letters, digits and _ . : -');
    if (!host.secrets.isAvailable()) {
      throw new RuntimeError('secrets_unavailable', 'this system has no secure credential storage available', 'On Linux install and unlock a keyring (gnome-keyring or KWallet). FM1box will not store credentials in plain files.');
    }
    if (value === null || value === '') {
      await host.secrets.delete(name);
      return { name, stored: false };
    }
    await host.secrets.set(name, value);
    return { name, stored: true };
  }

  async function upsertProvider(provider: ProviderEndpoint): Promise<void> {
    refuseAfterRemoval();
    const list = store.get().providers;
    const next = list.some((p) => p.id === provider.id) ? list.map((p) => (p.id === provider.id ? provider : p)) : [...list, provider];
    await store.update({ providers: next });
  }

  // ---- Ollama ---------------------------------------------------------------------------------

  const requiredOllamaFor = (model: string): string | null => findModel(model)?.requiresOllama ?? null;
  const healthOf = (url: string) => async () => (await queryOllamaApi(gateway.fetch, url, 2000)).running;

  async function ensureOllama(model?: string | null): Promise<string> {
    const tag = modelInUse(model);
    const required = requiredOllamaFor(tag);
    const settings = store.get();
    const mode = settings.services.ollamaMode;

    // A managed instance that is already up and new enough.
    if (supervisor.has(OLLAMA_SERVICE)) {
      const st = supervisor.status(OLLAMA_SERVICE);
      if (st.url && (st.state === 'running' || st.state === 'external')) {
        const api = await queryOllamaApi(gateway.fetch, st.url, 2000);
        if (api.running && versionAtLeast(api.version, required) !== false) return st.url;
      }
    }

    // A user-run Ollama is reused when it is new enough; it is never stopped or modified.
    const userUrl = ollamaBaseUrlFromEnv(env);
    const userApi = mode === 'managed' ? null : await queryOllamaApi(gateway.fetch, userUrl, 2500);
    if (userApi?.running) {
      const ok = versionAtLeast(userApi.version, required);
      if (ok !== false) {
        const hp = hostPortOfUrl(userUrl);
        if (supervisor.has(OLLAMA_SERVICE) && supervisor.status(OLLAMA_SERVICE).managed) await supervisor.unregister(OLLAMA_SERVICE);
        supervisor.registerExternal({ id: OLLAMA_SERVICE, name: 'Ollama (your own, reused)', url: userUrl, port: hp?.port ?? null, detail: `Ollama ${userApi.version} was already running; FM1box uses it and never stops it.` });
        await upsertProvider({ id: LOCAL_PROVIDER_ID, kind: 'ollama', label: 'Local Ollama', baseUrl: userUrl, source: 'local', approved: true, secretRef: null, addedAt: new Date().toISOString(), lastProbe: null });
        return userUrl;
      }
      if (mode === 'external') {
        throw new RuntimeError('ollama_outdated', `the running Ollama ${userApi.version} is too old for ${tag} (needs >= ${required})`, 'Update your Ollama, pick another model, or set Ollama mode to "auto" so FM1box can run a managed copy side by side.');
      }
      // Keep it visible; it stays untouched while a managed copy runs next to it.
      const hp = hostPortOfUrl(userUrl);
      supervisor.registerExternal({ id: USER_OLLAMA_SERVICE, name: 'Ollama (your own, too old for the selected model)', url: userUrl, port: hp?.port ?? null, detail: `Ollama ${userApi.version} keeps running untouched; ${tag} needs >= ${required}, so FM1box uses its managed copy instead.` });
    } else if (mode === 'external') {
      throw new RuntimeError('ollama_not_running', `Ollama mode is "external" but nothing answers at ${userUrl}`, 'Start your Ollama, or set Ollama mode to "auto" in Settings.');
    }

    // Pick a binary: the user's own install when it is new enough, otherwise the managed copy.
    const report = await discoverOllamaReport({ settings, fetch: gateway.fetch, managedToolsDir: paths.toolsDir, selectedModel: tag, runner, platform, arch, env, scanDefaultLocations: deps.scanDefaultLocations });
    const managed = (report.extra?.managed ?? null) as { path: string | null; version: string | null } | null;
    const candidates: DependencyInstance[] = [
      ...(mode === 'managed' ? [] : report.instances.filter((i) => i.source !== 'FM1box managed tools directory')),
      ...(managed?.path ? [{ path: managed.path, version: managed.version, source: 'FM1box managed tools directory' }] : []),
    ];
    // A binary whose version was read and is new enough wins over one whose version is unknown.
    const chosen = candidates.find((c) => c.path && versionAtLeast(c.version, required) === true) ?? candidates.find((c) => c.path && versionAtLeast(c.version, required) === null);
    if (!chosen?.path) {
      throw new RuntimeError(
        candidates.length ? 'ollama_outdated' : 'ollama_missing',
        candidates.length ? `no installed Ollama is new enough for ${tag} (needs >= ${required}; found ${candidates.map((c) => c.version ?? '?').join(', ')})` : 'Ollama is not installed',
        'Run Setup → Local AI (provision.start) to install the managed Ollama copy.',
      );
    }

    const port = await findFreePort(11434);
    const url = `http://127.0.0.1:${port}`;
    if (supervisor.has(OLLAMA_SERVICE)) await supervisor.unregister(OLLAMA_SERVICE);
    supervisor.register({
      id: OLLAMA_SERVICE, name: chosen.source === 'FM1box managed tools directory' ? `Ollama ${chosen.version ?? ''} (managed)`.replace('  ', ' ') : `Ollama ${chosen.version ?? ''} (started by FM1box)`.replace('  ', ' '),
      command: chosen.path, args: ['serve'], port, url,
      env: {
        ...env,
        OLLAMA_HOST: `127.0.0.1:${port}`, // loopback only
        OLLAMA_NO_CLOUD: '1', // no cloud models, no web search
        ...(settings.directories.models ? { OLLAMA_MODELS: settings.directories.models } : {}),
      },
      health: healthOf(url), startTimeoutMs: 60_000, healthIntervalMs: 10_000,
    });
    const st = await supervisor.start(OLLAMA_SERVICE);
    if (st.state !== 'running') {
      const tail = supervisor.logs(OLLAMA_SERVICE, 5).map((l) => l.line).join(' | ');
      throw new RuntimeError('ollama_start_failed', `Ollama did not start (${st.lastError ?? st.state})`, tail ? `Last output: ${tail}` : 'See Settings → Services → Ollama → Logs.');
    }
    await upsertProvider({ id: LOCAL_PROVIDER_ID, kind: 'ollama', label: 'Local Ollama (managed)', baseUrl: url, source: 'managed', approved: true, secretRef: null, addedAt: new Date().toISOString(), lastProbe: null });
    return url;
  }

  // ---- provisioning ---------------------------------------------------------------------------

  const engine: ProvisionEngine = createProvisionEngine({
    fetch: gateway.fetch, managedToolsDir: paths.toolsDir, downloadsDir: paths.downloadsDir, stateFile: paths.provisionFile,
    isOffline: () => store.get().offline,
    pullModel: deps.pullModel ?? createOllamaPullModel(),
    ensureOllama: (model) => ensureOllama(model),
    onStatus: (job) => {
      lastJob = job;
      progress({ kind: 'provision', job });
    },
    onInstalled: async (dependency, dir) => {
      log('info', 'provision', `${dependency} installed at ${dir}`);
      lastDeps = null; // discovery results are stale now
      if (dependency === 'ollama') await store.update({ services: { managedOllamaVersion: path.basename(dir) } });
    },
    log: (level, m) => log(level, 'provision', m), runner, platform, arch, env,
  });

  /** Models available to the Ollama that will serve requests (its API when it runs, otherwise its store on disk). */
  async function installedModels(): Promise<string[]> {
    const d = await dependencies();
    const ollama = d.reports.find((r) => r.id === 'ollama');
    const extra = ollama?.extra ?? {};
    const fromApi = ((extra.models ?? null) as OllamaModelInfo[] | null)?.map((m) => m.name) ?? null;
    // A managed copy that is installed but not started yet has no API to ask: read the store it will use.
    const managedIdle = !!extra.managed && extra.startedByApp !== true && ollama?.path === (extra.managed as { path: string | null }).path;
    if (fromApi && !managedIdle) return fromApi;
    return (await listOllamaStoreModels(effectiveDirs().models)) ?? fromApi ?? [];
  }

  async function provisionPlan(opts: { selectedModel?: string | null } = {}): Promise<ProvisionPlan> {
    const system = await detect();
    const d = await dependencies(opts.selectedModel ? { selectedModel: opts.selectedModel } : {});
    return planProvisioning({ system, dependencies: d.reports, offline: store.get().offline, installedModels: await installedModels(), selectedModel: opts.selectedModel ?? null, zigIndex });
  }

  // ---- user-provided imports ------------------------------------------------------------------

  async function importPath(id: UserImportId, candidate?: string | null) {
    const entry = USER_IMPORTS.find((e) => e.id === id);
    if (!entry) throw new RuntimeError('invalid_input', `unknown import "${id}"`);
    let target = candidate ?? null;
    if (!target) {
      if (!host.dialogs) throw new RuntimeError('no_dialog', 'no path was given and no file dialog is available', 'Pass the path explicitly.');
      target = id === 'blender' ? await host.dialogs.pickFile({ title: `Select ${entry.name}` }) : await host.dialogs.pickDirectory({ title: `Select the ${entry.name} folder` });
      if (!target) return { ok: false, path: null, version: null, problems: ['cancelled'] };
    }
    target = path.resolve(target);
    if (id === 'jieli-toolchain') {
      const r = await inspectJieliDir(target);
      const problems = !r.exists ? ['the folder does not exist'] : r.missingFiles.map((f) => `missing ${f}`);
      if (problems.length) return { ok: false, path: target, version: null, problems };
      const dirs = store.get().toolchains.jieliDirs;
      if (!dirs.includes(target)) await store.update({ toolchains: { jieliDirs: [...dirs, target] } });
      lastDeps = null;
      return { ok: true, path: target, version: null, problems: platform === 'win32' && arch === 'x64' ? [] : [`note: these tools are Windows x64 executables; this host is ${platform}/${arch}`] };
    }
    if (id === 'ghidra') {
      const r = await inspectGhidraDir(target);
      if (!r.ok) return { ok: false, path: target, version: r.version, problems: r.problems };
      await store.update({ toolchains: { ghidraDir: target } });
      lastDeps = null;
      return { ok: true, path: target, version: r.version, problems: [] };
    }
    if (!(await isFile(target))) return { ok: false, path: target, version: null, problems: ['not a file'] };
    if (!/^blender(\.exe)?$/i.test(path.basename(target))) return { ok: false, path: target, version: null, problems: ['the file is not named blender / blender.exe'] };
    const v = await runner(target, ['--version'], { timeoutMs: 15_000 });
    const version = /Blender\s+(\d+\.\d+(?:\.\d+)?)/.exec(v.stdout)?.[1] ?? null;
    if (!version) return { ok: false, path: target, version: null, problems: [`\`${path.basename(target)} --version\` did not identify itself as Blender (${v.error ?? `exit ${v.code}`})`] };
    await store.update({ toolchains: { blenderPath: target } });
    lastDeps = null;
    return { ok: true, path: target, version: extractVersion(version), problems: [] };
  }

  // ---- LAN ------------------------------------------------------------------------------------

  const lanContext = (signal?: AbortSignal): LanContext => ({
    getSettings: () => store.get(), gateway, probeEndpoint: deps.probeEndpoint,
    getSecret: (name) => host.secrets.get(name), signal, ...deps.lan,
    onProgress: (phase, done, total) => progress({ kind: 'lan', phase, done, total }),
  });

  async function addEndpoint(input: AddEndpointInput) {
    const baseUrl = normalizeEndpointInput(input.url);
    const hp = baseUrl ? hostPortOfUrl(baseUrl) : null;
    if (!baseUrl || !hp) throw new RuntimeError('invalid_input', `"${input.url}" is not a host, host:port or http(s) URL`, 'Examples: 192.168.1.20:11434, http://my-server:8000');
    const settings = store.get();
    // The operator typed this host: that approves contacting it for classification and the probe.
    const revoke = gateway.grantSession(hp, 60_000);
    try {
      const check = await gateway.check(baseUrl, 'lan-probe');
      const cls: NetClass | 'unresolved' = check.destination?.cls ?? 'unresolved';
      if (cls === 'public' && input.confirmPublic !== true) {
        throw new RuntimeError('public_endpoint', `${hp.host} is a public internet address`, 'FM1box is local-first and never adds cloud endpoints on its own. Pass confirmPublic: true only if this is your own server and you accept that prompts and project content are sent to it.');
      }
      if (cls === 'public' && settings.offline) throw new RuntimeError('offline', 'strict offline mode is on', 'Turn strict offline mode off first.');
      if (cls !== 'public' && !check.decision.allow) {
        throw new RuntimeError(check.decision.code, check.decision.reason, check.decision.code === 'lan-disabled' ? 'Enable LAN services in Settings (or choose the private network profile).' : check.decision.code === 'offline' ? 'Turn strict offline mode off first.' : undefined);
      }
      const base = hp.host.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'endpoint';
      let id = `${base}-${hp.port}`.slice(0, 60);
      const existing = settings.providers.find((p) => p.baseUrl.replace(/\/+$/, '').toLowerCase() === baseUrl.toLowerCase());
      if (existing) id = existing.id;
      else for (let n = 2; settings.providers.some((p) => p.id === id); n++) id = `${base}-${hp.port}-${n}`.slice(0, 64);

      let secretRef = existing?.secretRef ?? null;
      if (input.apiKey) {
        secretRef = secretNameForProvider(id);
        await setSecret(secretRef, input.apiKey);
      }
      let probe: EndpointProbeResult | null = null;
      if (input.probe !== false) {
        if (cls === 'public') gateway.grantSession(hp, 60_000);
        const fn = deps.probeEndpoint ?? createBasicEndpointProbe();
        try {
          probe = await fn({ baseUrl, apiKey: input.apiKey ?? (secretRef ? await host.secrets.get(secretRef).catch(() => null) : null), timeoutMs: 5000, fetch: gateway.fetch });
        } catch (err) {
          probe = { state: 'offline', serverType: 'unknown', serverVersion: null, authRequired: null, models: [], api: { native: false, openaiCompatible: null }, toolCalling: null, vision: null, latencyMs: null, detail: errMessage(err) };
        }
      }
      const kind: ProviderKind = input.kind ?? (probe && probe.serverType !== 'unknown' ? probe.serverType : existing?.kind ?? 'openai-compatible');
      const provider: ProviderEndpoint = {
        id, kind, label: input.label ?? existing?.label ?? `${hp.host}:${hp.port}`, baseUrl, source: input.source ?? existing?.source ?? 'manual', approved: true, secretRef,
        addedAt: existing?.addedAt ?? new Date().toISOString(),
        lastProbe: probe ? { at: new Date().toISOString(), state: probe.state, serverType: probe.serverType, latencyMs: probe.latencyMs, modelCount: probe.models.length } : existing?.lastProbe ?? null,
      };
      await upsertProvider(provider);
      log('info', 'lan', `endpoint ${id} saved (${cls}, ${probe?.state ?? 'not probed'})`);
      return { provider, probe, class: cls };
    } finally {
      revoke();
    }
  }

  async function removeEndpoint(id: string): Promise<{ removed: boolean }> {
    const settings = store.get();
    const provider = settings.providers.find((p) => p.id === id);
    if (!provider) return { removed: false };
    const roles = Object.fromEntries(Object.entries(settings.modelRoles).map(([k, v]) => [k, v && v.providerId === id ? null : v]));
    await store.update({ providers: settings.providers.filter((p) => p.id !== id), modelRoles: roles });
    if (provider.secretRef && host.secrets.isAvailable()) await host.secrets.delete(provider.secretRef).catch(() => undefined);
    return { removed: true };
  }

  // ---- models on an endpoint ------------------------------------------------------------------

  /** Models an endpoint offers right now; `known: false` when it could not be asked (then nothing is refused). */
  async function modelsOffered(provider: ProviderEndpoint): Promise<{ known: boolean; models: string[] }> {
    if (provider.id === LOCAL_PROVIDER_ID) {
      const d = await dependencies().catch(() => null);
      const ollama = d?.reports.find((r) => r.id === 'ollama');
      if (!ollama || ollama.state === 'missing') return { known: false, models: [] };
      const models = await installedModels().catch(() => null);
      return models && models.length ? { known: true, models } : { known: false, models: [] };
    }
    const fn = deps.probeEndpoint ?? createBasicEndpointProbe();
    try {
      const apiKey = provider.secretRef && host.secrets.isAvailable() ? await host.secrets.get(provider.secretRef).catch(() => null) : null;
      const p = await fn({ baseUrl: provider.baseUrl, apiKey, timeoutMs: 5000, fetch: gateway.fetch });
      return p.state === 'reachable' ? { known: true, models: p.models.map((m) => m.id) } : { known: false, models: [] };
    } catch {
      return { known: false, models: [] };
    }
  }

  async function testModel(opts: { providerId: string; model: string; signal?: AbortSignal }): Promise<SmokeReport> {
    const s = store.get();
    if (!s.providers.some((p) => p.id === opts.providerId)) throw new RuntimeError('invalid_input', `no endpoint "${opts.providerId}" is configured`, 'Add or approve the endpoint first (Settings → Network).');
    if (!opts.model.trim()) throw new RuntimeError('invalid_input', 'a model name is required');
    const checks = createInferenceSmokeChecks({
      getSettings: () => store.get(), fetch: gateway.fetch, localProviderId: LOCAL_PROVIDER_ID,
      getSecret: async (name) => (host.secrets.isAvailable() ? host.secrets.get(name) : null),
      ensureLocalOllama: (model) => ensureOllama(model),
      target: () => ({ providerId: opts.providerId, model: opts.model.trim() }),
    });
    const report = await runSmokeTest(checks, { only: ['localInference', 'toolCall'], signal: opts.signal });
    log(report.verdict === 'pass' ? 'info' : 'warn', 'models', `test of ${opts.model} on ${opts.providerId}: ${report.verdict}`, report.counts);
    return report;
  }

  async function importGguf(opts: { path: string; name: string }) {
    refuseAfterRemoval();
    const file = path.resolve(opts.path);
    const name = opts.name.trim();
    const problems: string[] = [];
    if (!/^[a-z0-9][a-z0-9._-]{0,79}(:[a-z0-9._-]{1,40})?$/i.test(name)) problems.push('the model name may contain letters, digits, . _ - and one ":tag" (for example my-model:q4)');
    let bytes: number | null = null;
    try {
      const st = await fsp.stat(file);
      if (!st.isFile()) problems.push('not a file');
      else {
        bytes = st.size;
        const fh = await fsp.open(file, 'r');
        try {
          const head = Buffer.alloc(4);
          await fh.read(head, 0, 4, 0);
          if (head.toString('latin1') !== 'GGUF') problems.push('not a GGUF file (it does not start with the GGUF signature)');
        } finally {
          await fh.close();
        }
      }
    } catch {
      problems.push('the file does not exist or cannot be read');
    }
    if (problems.length) return { ok: false, name, path: file, bytes, problems, output: '' };
    const url = await ensureOllama();
    const d = await dependencies({ refresh: true });
    const bin = d.reports.find((r) => r.id === 'ollama')?.path ?? null;
    if (!bin) throw new RuntimeError('ollama_missing', 'no Ollama program was found to import the file with', 'Install Ollama in Setup → Local AI first.');
    const dir = await fsp.mkdtemp(path.join(host.paths.temp, 'fm1box-gguf-'));
    try {
      const modelfile = path.join(dir, 'Modelfile');
      const from = file.replace(/\\/g, '/');
      await fsp.writeFile(modelfile, `FROM ${/\s/.test(from) ? `"${from}"` : from}\n`, 'utf8');
      const hp = hostPortOfUrl(url);
      const r = await runner(bin, ['create', name, '-f', modelfile], { timeoutMs: 30 * 60_000, env: { ...env, OLLAMA_HOST: hp ? `${hp.host}:${hp.port}` : url } });
      const output = `${r.stdout}\n${r.stderr}`.trim().slice(-2000);
      lastDeps = null;
      if (r.code !== 0 || r.error) return { ok: false, name, path: file, bytes, problems: [`ollama create failed (${r.error ?? `exit ${r.code}`})`], output };
      log('info', 'models', `imported ${file} as ${name}`);
      return { ok: true, name, path: file, bytes, problems: [], output };
    } finally {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async function components(): Promise<ComponentsReport> {
    const list = deps.bundledComponents;
    const checkedAt = new Date().toISOString();
    if (!list) return { injected: false, checkedAt, components: [] };
    const out: ComponentsReport['components'] = [];
    for (const c of list) {
      try {
        const st = await fsp.stat(c.path);
        out.push({ ...c, state: 'found', bytes: st.isFile() ? st.size : null });
      } catch {
        out.push({ ...c, state: 'missing', bytes: null });
      }
    }
    return { injected: true, checkedAt, components: out };
  }

  // ---- setup wizard ---------------------------------------------------------------------------

  const setupView = (): SetupView => ({
    state: wizard, view: wizardView(wizard), smokeReport,
    steps: (Object.keys(WIZARD_STEP_INFO) as WizardStepId[]).map((id) => ({ id, ...WIZARD_STEP_INFO[id] })),
  });

  function persistWizard(): Promise<unknown> {
    if (dataRemoved) return persistChain;
    const snapshot = JSON.stringify(wizard, null, 2);
    persistChain = persistChain.then(() => writeFileAtomic(paths.wizardFile, snapshot)).catch((err) => log('error', 'setup', `could not persist setup state: ${errMessage(err)}`));
    const v = wizardView(wizard);
    progress({ kind: 'wizard', current: wizard.current, fraction: v.fraction, ready: v.ready });
    return persistChain;
  }

  /** A step may only be completed when what it stands for is actually in place. */
  async function checkStepPreconditions(step: WizardStepId): Promise<void> {
    const s = store.get();
    if (step === 'detect' && !lastSystem) throw new RuntimeError('step_not_run', 'system detection has not run', 'Run the step (setup.advance {action:"run"}).');
    if (step === 'discover' && !lastDeps) throw new RuntimeError('step_not_run', 'dependency discovery has not run', 'Run the step (setup.advance {action:"run"}).');
    if (step === 'profile' && !wizard.profile) throw new RuntimeError('profile_not_chosen', 'no profile has been chosen', 'Choose standalone, private network or developer.');
    if (step === 'inference') {
      const role = s.modelRoles.coding;
      if (!role) throw new RuntimeError('inference_not_configured', 'no model is selected for the assistant', 'Provision or select a model (Local AI), or pick a model on an approved private network endpoint.');
      const provider = s.providers.find((p) => p.id === role.providerId);
      if (!provider) throw new RuntimeError('inference_not_configured', `the selected model refers to an unknown provider "${role.providerId}"`, 'Select the model again.');
      // N4: a model the endpoint does not offer is refused here, not discovered later by a failing request.
      const offered = await modelsOffered(provider);
      if (offered.known && !offered.models.some((m) => sameModel(m, role.model, provider.kind))) {
        throw new RuntimeError('model_not_available', `${provider.label || provider.id} does not offer the model "${role.model}" (it lists ${offered.models.length ? offered.models.slice(0, 10).join(', ') : 'no models'})`, 'Choose one of the listed models, or download the model on that server first.');
      }
    }
    if (step === 'smoke-test') {
      // The step stands for checks that ran: a complete without a fresh, acceptable report is refused.
      const st = wizard.steps['smoke-test'];
      if (!smokeReport || !st.startedAt || smokeReport.finishedAt < st.startedAt) throw new RuntimeError('step_not_run', 'the smoke test has not run for this attempt', 'Run the checks (setup.advance {action:"run"}).');
      if (!smokeReport.acceptable) throw new RuntimeError('smoke_not_passed', 'the smoke test did not pass', 'Repair the failed checks, or choose "Continue with limitations" (setup.advance {action:"accept-degraded"}).');
    }
    if (step === 'configure') {
      const workspace = s.directories.workspace ?? paths.defaultWorkspace;
      try {
        await fsp.mkdir(workspace, { recursive: true });
        await fsp.access(workspace, 2 /* W_OK */);
      } catch (err) {
        throw new RuntimeError('workspace_unusable', `the workspace folder ${workspace} cannot be created or written: ${errMessage(err)}`, 'Choose another workspace folder.');
      }
      if (!s.directories.workspace) await store.update({ directories: { workspace } });
    }
  }

  async function setupEvent(event: WizardEvent): Promise<SetupView> {
    refuseAfterRemoval();
    if (event.type === 'complete') await checkStepPreconditions(event.step);
    wizard = wizardReducer(wizard, event);
    if (event.type === 'set-profile') await updateSettings({ profile: event.profile }, 'user');
    if (event.type === 'reset') smokeReport = null;
    // Pausing setup stops a smoke test that is running; detection / discovery finish but their result is discarded.
    if (event.type === 'cancel') activeRun?.abort();
    await persistWizard();
    return setupView();
  }

  const builtinSmoke = createInferenceSmokeChecks({
    getSettings: () => store.get(), fetch: gateway.fetch, localProviderId: LOCAL_PROVIDER_ID,
    getSecret: async (name) => (host.secrets.isAvailable() ? host.secrets.get(name) : null),
    ensureLocalOllama: (model) => ensureOllama(model),
  });

  async function runSmoke(opts: { only?: SmokeCheckId[]; signal?: AbortSignal } = {}): Promise<SmokeReport> {
    const report = await runSmokeTest({ ...builtinSmoke, ...(deps.smokeChecks ?? {}) }, {
      only: opts.only, signal: opts.signal,
      onProgress: (done, total, last, running) => progress({ kind: 'smoke', done, total, running, last: last ? { id: last.id, status: last.status } : null }),
    });
    // A partial or cancelled run does not replace the verdict of the last full run in the wizard.
    if (!opts.only && !opts.signal?.aborted) {
      smokeReport = report;
      await writeFileAtomic(paths.smokeFile, JSON.stringify(report, null, 2)).catch(() => undefined);
    }
    log(report.verdict === 'fail' ? 'warn' : 'info', 'setup', `smoke test: ${report.verdict}`, report.counts);
    return report;
  }

  async function setupRun(signal?: AbortSignal): Promise<SetupView> {
    const step = wizard.current;
    if (step === 'ready') return setupView();
    if (step !== 'detect' && step !== 'discover' && step !== 'smoke-test') {
      throw new RuntimeError('interactive_step', `"${step}" is completed by the operator, not run automatically`, 'Finish the step in the UI, then send setup.advance {action:"complete"}.');
    }
    refuseAfterRemoval();
    wizard = wizardReducer(wizard, { type: 'start', step });
    await persistWizard();
    const run = new AbortController();
    const onAbort = () => run.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    // A newer run of the step (after pause and resume) owns the step from here on; this one only finishes quietly.
    activeRun?.abort();
    activeRun = run;
    /**
     * Detection and discovery cannot be interrupted half-way, so their result can arrive after setup was
     * paused, or after a resumed run of the same step started. Such a result belongs to no current run:
     * it is dropped without touching the wizard, and the step's own run decides its outcome.
     */
    const stale = (): boolean => run.signal.aborted || activeRun !== run;
    const dropStale = (): never => {
      log('info', 'setup', `result of an earlier "${step}" run discarded (setup was paused or the step was started again)`);
      // Stopped from outside without a pause (e.g. the caller went away): do not leave the step "active" forever.
      if (activeRun === run && wizard.current === step && wizard.steps[step].status === 'active') {
        wizard = wizardReducer(wizard, { type: 'fail', step, error: 'The step was stopped before it finished.', remediation: 'Run the step again.' });
        void persistWizard();
      }
      throw new RuntimeError('cancelled', `the "${step}" run was stopped; its result was discarded`, 'Resume setup: the step runs again.');
    };
    try {
      if (step === 'detect') {
        const info = await detect({ refresh: true });
        if (stale()) dropStale();
        const sum = summarizeSystem(info);
        wizard = wizardReducer(wizard, { type: 'complete', step, summary: describeSystem(sum), data: sum });
      } else if (step === 'discover') {
        const d = await dependencies({ refresh: true });
        if (stale()) dropStale();
        const sum = summarizeDependencies(d.reports);
        const found = sum.filter((x) => x.state === 'found').length;
        wizard = wizardReducer(wizard, { type: 'complete', step, summary: `${found} of ${sum.length} tools found; ${sum.filter((x) => x.state !== 'found' && x.need === 'required').map((x) => `${x.name} ${x.state}`).join(', ') || 'nothing required is missing'}.`, data: sum });
      } else {
        const report = await runSmoke({ signal: run.signal });
        if (stale()) dropStale();
        const brief = report.results.map((r) => ({ id: r.id, title: r.title, status: r.status, detail: r.detail, remediation: r.remediation }));
        if (report.acceptable) {
          wizard = wizardReducer(wizard, { type: 'complete', step, summary: `${report.counts.pass} passed, ${report.counts.blocked} blocked, ${report.counts.skipped} skipped.`, data: brief });
        } else {
          const bad = report.results.filter((r) => r.status === 'fail' || (r.status !== 'pass' && ['localInference', 'toolCall'].includes(r.id)));
          wizard = wizardReducer(wizard, { type: 'fail', step, error: `Smoke test did not pass: ${bad.map((r) => `${r.title} — ${r.status}`).join('; ')}`, remediation: bad[0]?.remediation, data: brief });
        }
      }
    } catch (err) {
      if (err instanceof RuntimeError && err.code === 'cancelled') throw err;
      if (stale()) dropStale();
      if (wizard.current === step && wizard.steps[step].status === 'active') {
        wizard = wizardReducer(wizard, { type: 'fail', step, error: errMessage(err), remediation: (err as { hint?: string }).hint ?? 'Export diagnostics (Settings → Diagnostics) and try the step again.' });
      } else throw err;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (activeRun === run) activeRun = null;
    }
    await persistWizard();
    return setupView();
  }

  async function setupRepair(step: WizardStepId, signal?: AbortSignal): Promise<SetupView> {
    wizard = wizardReducer(wizard, { type: 'repair', step });
    await persistWizard();
    if (step === 'detect' || step === 'discover' || step === 'smoke-test') return setupRun(signal);
    return setupView();
  }

  // ---- diagnostics / uninstall ----------------------------------------------------------------

  async function exportDiagnostics(opts: { path?: string | null; pick?: boolean } = {}) {
    const bundle = buildDiagnosticsBundle({
      appVersion: host.appVersion,
      system: lastSystem ?? (await detect().catch(() => null)),
      dependencies: lastDeps?.reports ?? (await dependencies().then((d) => d.reports, () => null)),
      settings: store.get(), secretNames: await secretNames(), wizard, smokeReport,
      services: supervisor.list().map((s) => ({ ...s, recentLog: supervisor.logs(s.id, 40) })),
      provisioning: lastJob,
      recentLogs: deps.recentLogs?.() ?? logRing,
      auditLog: await gateway.readAuditLog({ limit: 1000 }),
    });
    const name = `fm1box-diagnostics-${bundle.generatedAt.replace(/[:.]/g, '-')}.json`;
    let target = opts.path ?? null;
    if (!target && opts.pick && host.dialogs) {
      target = await host.dialogs.saveFile({ title: 'Export diagnostics', defaultPath: path.join(host.paths.documents, name), filters: [{ name: 'JSON', extensions: ['json'] }] });
      if (!target) throw new RuntimeError('cancelled', 'export cancelled');
    }
    target ??= path.join(paths.diagnosticsDir, name);
    const text = JSON.stringify(bundle, null, 2);
    await writeFileAtomic(target, text);
    return { path: target, bytes: Buffer.byteLength(text), bundle };
  }

  async function uninstallPlan(): Promise<UninstallPlan> {
    const d = lastDeps ?? (await dependencies().catch(() => null));
    const external = (d?.reports ?? [])
      .filter((r) => r.state !== 'missing' && r.path && !r.path.startsWith(paths.toolsDir))
      .map((r) => ({ name: `${r.name}${r.version ? ` ${r.version}` : ''}`, path: r.path }));
    const s = store.get();
    return buildUninstallPlan({
      userDataDir: userData, managedToolsDir: paths.toolsDir, logsDir: host.paths.logs, diagnosticsDir: paths.diagnosticsDir,
      defaultCacheDir: path.join(userData, 'cache'), stateFiles: [paths.settingsFile, paths.wizardFile, paths.smokeFile, paths.provisionFile],
      settings: s, defaultWorkspaceDir: paths.defaultWorkspace,
      managedModelsDir: s.directories.models, externalInstalls: external, secretNames: await secretNames(),
      installerRemovesAppData: host.installer?.removesAppData ?? null,
    });
  }

  async function removeAppData(opts: { consent: boolean; include?: RemovableId[] }): Promise<RemoveDataResult> {
    if (opts.consent !== true) throw new RuntimeError('consent_required', 'deleting FM1box data needs your explicit agreement', 'Tick the box that confirms what is deleted, then press "Delete now".');
    refuseAfterRemoval();
    const plan = await uninstallPlan();
    const include = new Set(opts.include ?? []);
    const items = [...plan.removes, ...plan.optional.filter((i) => i.id && include.has(i.id))];
    // Stop everything that writes into these folders first: downloads, managed services, pending audit lines.
    activeRun?.abort();
    engine.cancel();
    await engine.wait().catch(() => undefined);
    await supervisor.shutdown().catch(() => undefined);
    await persistChain.catch(() => undefined);
    await gateway.flush().catch(() => undefined);
    dataRemoved = true;
    const result: RemoveDataResult = { removed: [], failed: [], credentialsDeleted: [], restartRequired: true };
    for (const item of items) {
      const id = item.id ?? 'unknown';
      if (id === 'credentials') {
        const errors: string[] = [];
        for (const name of await secretNames()) {
          try {
            await host.secrets.delete(name);
            result.credentialsDeleted.push(name);
          } catch (err) {
            errors.push(`${name}: ${errMessage(err)}`);
          }
        }
        if (errors.length) result.failed.push({ id, path: null, what: item.what, error: errors.join('; ') });
        else result.removed.push({ id, path: null, what: item.what });
        continue;
      }
      if (!item.path) continue;
      const targets = item.files ? item.files.map((f) => path.join(item.path!, f)) : [item.path];
      const errors: string[] = [];
      for (const t of targets) {
        try {
          await fsp.rm(t, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
        } catch (err) {
          errors.push(`${t}: ${errMessage(err)}`);
        }
      }
      if (errors.length) result.failed.push({ id, path: item.path, what: item.what, error: errors.join('; ') });
      else result.removed.push({ id, path: item.path, what: item.what });
    }
    lastDeps = null;
    lastJob = null;
    smokeReport = null;
    try {
      host.log('warn', 'runtime', `FM1box data removed by the operator: ${result.removed.map((r) => r.id).join(', ')}${result.failed.length ? `; not removed: ${result.failed.map((f) => f.id).join(', ')}` : ''}`);
    } catch {
      /* logging must never break the removal */
    }
    return result;
  }

  // ---- lifecycle ------------------------------------------------------------------------------

  let shuttingDown: Promise<void> | null = null;
  const shutdown = (): Promise<void> => {
    shuttingDown ??= (async () => {
      engine.cancel();
      await engine.wait().catch(() => undefined);
      await supervisor.shutdown();
      await persistChain.catch(() => undefined);
      await gateway.flush();
    })();
    return shuttingDown;
  };
  host.onBeforeQuit?.(shutdown);

  return {
    host, settings: store, net: gateway, supervisor,
    paths: { settingsFile: paths.settingsFile, wizardFile: paths.wizardFile, auditFile: paths.auditFile, toolsDir: paths.toolsDir, downloadsDir: paths.downloadsDir, diagnosticsDir: paths.diagnosticsDir, defaultWorkspace: paths.defaultWorkspace },

    async init() {
      await fsp.mkdir(userData, { recursive: true });
      loadReport = await store.load();
      const saved = await readJsonFile(paths.wizardFile);
      const restored = restoreWizardState(saved.found && !saved.error ? saved.value : null);
      wizard = restored.state;
      if (saved.found && saved.error) log('warn', 'setup', `setup state was unreadable (${saved.error}); setup starts over`);
      const smoke = await readJsonFile(paths.smokeFile);
      if (smoke.found && !smoke.error) smokeReport = smoke.value as SmokeReport;
      const job = await readJsonFile(paths.provisionFile);
      if (job.found && !job.error) {
        lastJob = job.value as ProvisionJobStatus;
        // A job that was running when the app stopped is not running any more; its partial downloads remain.
        if (lastJob.state === 'running') lastJob = { ...lastJob, state: 'cancelled', resumable: true, steps: lastJob.steps.map((s) => (s.state === 'running' || s.state === 'pending' ? { ...s, state: 'cancelled', phase: null } : s)) };
      }
      if (restored.recovered === 'resumed') await persistWizard();
      return { settings: loadReport, setup: restored.recovered, firstRun: !wizard.completedAt };
    },
    shutdown,

    detect, dependencies,
    async recommend() {
      return recommendModels(await detect());
    },

    async settingsView() {
      return { settings: store.get(), effective: effectiveDirs(), secrets: { available: host.secrets.isAvailable(), names: await secretNames() }, load: loadReport };
    },
    updateSettings,
    policySettings: () => toolPolicyFromSettings(store.get()),
    setSecret,
    async pickDirectory(title, defaultPath) {
      if (!host.dialogs) throw new RuntimeError('no_dialog', 'no folder dialog is available in this environment', 'Type the path instead.');
      return host.dialogs.pickDirectory({ title, defaultPath });
    },

    auditLog: (limit) => gateway.readAuditLog({ limit }),
    discoverLan: (request, signal) => discoverLan(request, lanContext(signal)),
    addEndpoint, removeEndpoint,

    provisionPlan,
    async provisionResolve() {
      const res = await gateway.fetch('https://ziglang.org/download/index.json', { timeoutMs: 30_000 }, { purpose: 'provision' });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new RuntimeError('http_error', `ziglang.org answered HTTP ${res.status}`);
      }
      zigIndex = await res.json();
      const versions = Object.keys(zigIndex as object).filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v)).sort(compareVersions);
      return { zig: versions.at(-1) ?? 'unknown' };
    },
    async provisionStart(opts) {
      refuseAfterRemoval();
      const plan = await provisionPlan({ selectedModel: opts.selectedModel });
      return engine.start({ plan, stepIds: opts.stepIds, consent: opts.consent });
    },
    provisionCancel: (jobId) => engine.cancel(jobId),
    async provisionStatus() {
      return engine.status() ?? lastJob;
    },
    importPath,

    ensureOllama,
    serviceList: () => supervisor.list(),
    async serviceStart(id) {
      if (id === OLLAMA_SERVICE) {
        await ensureOllama();
        return supervisor.status(OLLAMA_SERVICE);
      }
      return supervisor.start(id);
    },
    serviceStop: (id) => supervisor.stop(id),
    async serviceRestart(id) {
      if (id === OLLAMA_SERVICE && !supervisor.has(id)) {
        await ensureOllama();
        return supervisor.status(id);
      }
      return supervisor.restart(id);
    },
    serviceLogs: (id, limit) => supervisor.logs(id, limit),

    setupView, setupEvent, setupRun,
    runSmokeTest: runSmoke,
    setupRepair,

    exportDiagnostics, uninstallPlan, removeAppData,
    testModel, importGguf, components,
  };
}

/** Same model on an endpoint? Ollama treats "name" and "name:latest" as one model. */
function sameModel(offered: string, wanted: string, kind: ProviderKind): boolean {
  const a = offered.trim().toLowerCase();
  const b = wanted.trim().toLowerCase();
  if (a === b) return true;
  if (kind !== 'ollama') return false;
  const tag = (x: string) => (x.includes(':') ? x : `${x}:latest`);
  return tag(a) === tag(b);
}

function describeSystem(s: SystemSummary): string {
  const gpu = s.gpus === 'unknown' ? 'GPU unknown' : s.gpus.length ? s.gpus.map((g) => `${g.name}${g.memoryGiB !== null ? ` ${g.memoryGiB} GiB` : ''}`).join(', ') : 'no GPU';
  return `${s.os}, ${s.arch}; ${s.cpu}; ${s.ramGiB ?? '?'} GiB RAM; ${gpu}; acceleration: ${s.acceleration.join(', ')}.`;
}

/** Temp-dir host for tests and headless tools: secrets live in memory only. */
export function createMemoryHost(root: string, overrides: Partial<RuntimeHost> = {}): RuntimeHost & { events: { channel: string; payload: unknown }[]; secretValues: Map<string, string> } {
  const secretValues = new Map<string, string>();
  const events: { channel: string; payload: unknown }[] = [];
  return {
    appVersion: '0.0.0-test',
    paths: { userData: path.join(root, 'userData'), logs: path.join(root, 'logs'), documents: path.join(root, 'documents'), temp: os.tmpdir() },
    secrets: {
      isAvailable: () => true,
      get: async (n) => secretValues.get(n) ?? null,
      set: async (n, v) => void secretValues.set(n, v),
      delete: async (n) => void secretValues.delete(n),
      list: async () => [...secretValues.keys()],
    },
    emit: (channel, payload) => void events.push({ channel, payload }),
    log: () => undefined,
    ...overrides,
    events, secretValues,
  };
}

export { SettingsError };
