/**
 * registerRuntimeTools(registry, service): the runtime's Tool surface. Results are compact (small
 * models read them): summaries by default, `detail: true` for the full record.
 *
 * Permission notes (enforced by @fm1box/tools DefaultPolicy, plus the checks marked below):
 *  - anything that changes the network posture or approves an endpoint is operator-only;
 *  - consent flags (`consent: true`) are only honoured from the local operator, never from the agent
 *    or an extension — a model cannot consent on the operator's behalf;
 *  - secrets are write-only through tools; no tool returns a secret value.
 */
import { z } from 'zod';
import { defineTool, fail, type ToolContext, type ToolDef, type ToolRegistry } from '@fm1box/tools';
import { USER_IMPORTS } from '../catalog';
import { summarizeDependencies } from '../deps';
import { LAN_PROBE_LIMITS } from '../netclass';
import { ProviderKindSchema, ProfileSchema, SettingsError } from '../settings';
import { summarizeSystem } from '../system';
import { SMOKE_CHECK_IDS, WIZARD_STEPS, WizardError } from '../wizard';
import { DownloadError } from './download';
import { NetDeniedError } from './gateway';
import { LanRefusedError } from './lan-node';
import { ProvisionError } from './provision';
import { RuntimeError, type RuntimeService } from './service';
import { ServiceError } from './supervisor';

/** Translate the runtime's typed errors into actionable ToolErrors. */
async function guard<T>(work: () => Promise<T> | T): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof RuntimeError || err instanceof ProvisionError || err instanceof LanRefusedError || err instanceof ServiceError) fail(err.code, err.message, { hint: err.hint, retryable: false });
    if (err instanceof DownloadError) fail(err.code, err.message, { hint: err.hint, retryable: err.code === 'network_error' });
    if (err instanceof SettingsError) fail(err.code === 'invalid' ? 'invalid_input' : err.code, err.message, { details: err.issues, hint: 'Fix the listed settings fields. Secrets do not belong in settings: use settings.setSecret.', retryable: err.code === 'invalid' });
    if (err instanceof WizardError) fail(err.code, err.message, { hint: 'Call setup.state to see the current step.', retryable: false });
    if (err instanceof NetDeniedError) fail('net_denied', err.message, { hint: 'Check strict offline mode, LAN mode and the approved endpoints in Settings.', details: { code: err.code }, retryable: false });
    throw err;
  }
}

/**
 * A credential that passed input validation. The tool registry hands the parsed input to its call log,
 * to approval requests and to traces; this wrapper serialises as "[redacted]" there (JSON and string
 * conversion), and the value lives in a private field that structured cloning does not copy. Only
 * `reveal()` returns it, inside the handler that stores it in OS credential storage.
 */
export class RedactedSecret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  /** The credential itself; call only where it is handed to credential storage or a request header. */
  reveal(): string {
    return this.#value;
  }
  /** Serialised form in logs and traces. */
  toJSON(): string {
    return '[redacted]';
  }
  /** String form in messages. */
  toString(): string {
    return '[redacted]';
  }
}
/** Schema for a credential input: validated as a string, carried as a RedactedSecret. */
const secretInput = (maxLength: number) => z.string().max(maxLength).transform((v) => new RedactedSecret(v));

const operatorOnly = (ctx: ToolContext, what: string): void => {
  if (ctx.source !== 'user') fail('denied', `${what} can only be done by the local operator`, { hint: 'Ask the operator to do this in Setup or Settings.', retryable: false });
};

/** Every tool of the runtime (system, settings, net, lan, models, provision, services, setup, app), bound to `service`. */
export function runtimeTools(service: RuntimeService): ToolDef[] {
  const tools: ToolDef[] = [
    // ---- system ------------------------------------------------------------------------------
    defineTool({
      name: 'system.detect', family: 'system', version: '1.0.0', readOnly: true, timeoutMs: 90_000,
      description: 'Detect OS, CPU, RAM, GPUs/VRAM, acceleration backends, disk space, audio/MIDI endpoints and USB devices. Unknown values are reported as unknown.',
      permissions: ['device.read'],
      input: z.object({ refresh: z.boolean().default(false), detail: z.boolean().default(false) }),
      handler: (i) => guard(async () => {
        const info = await service.detect({ refresh: i.refresh });
        return i.detail ? info : { summary: summarizeSystem(info), detectedAt: info.detectedAt, warnings: info.warnings };
      }),
    }),
    defineTool({
      name: 'system.dependencies', family: 'system', version: '1.0.0', readOnly: true, timeoutMs: 120_000,
      description: 'Discover existing Ollama (version, running, models), Blender, Ghidra + Java, zig, git, Python, C compilers, Docker and configured JieLi toolchains; each is found / missing / outdated / incompatible with a remediation.',
      permissions: ['fs.read', 'exec'],
      input: z.object({ refresh: z.boolean().default(false), detail: z.boolean().default(false), id: z.string().optional() }),
      handler: (i) => guard(async () => {
        const d = await service.dependencies({ refresh: i.refresh });
        const reports = i.id ? d.reports.filter((r) => r.id === i.id) : d.reports;
        return i.detail || i.id ? { discoveredAt: d.discoveredAt, reports } : { discoveredAt: d.discoveredAt, dependencies: summarizeDependencies(reports) };
      }),
    }),

    // ---- settings ----------------------------------------------------------------------------
    defineTool({
      name: 'settings.get', family: 'settings', version: '1.0.0', readOnly: true,
      description: 'Read application settings (profile, offline, LAN mode, directories, device profile, audio/MIDI routing, provider endpoints, model roles). Contains no secrets; lists only the names of stored credentials.',
      permissions: [],
      input: z.object({}),
      handler: () => guard(() => service.settingsView()),
    }),
    defineTool({
      name: 'settings.set', family: 'settings', version: '1.0.0',
      description: 'Change settings with a partial object (deep-merged, validated). profile / offline / lanEnabled / providers / services can only be changed by the local operator.',
      permissions: ['fs.write'],
      input: z.object({ patch: z.record(z.string(), z.unknown()) }),
      summarize: (i) => `Change settings: ${Object.keys(i.patch).join(', ')}`,
      // service.updateSettings rejects operator-only keys for every source except "user".
      handler: (i, ctx) => guard(async () => ({ settings: await service.updateSettings(i.patch, ctx.source) })),
    }),
    defineTool({
      name: 'settings.setSecret', family: 'settings', version: '1.0.0',
      description: 'Store (or with value null, delete) a credential in OS secure storage. Values are never written to settings or project files and cannot be read back through tools.',
      permissions: ['secrets'],
      input: z.object({ name: z.string().min(1).max(128), value: secretInput(8192).nullable() }),
      summarize: (i) => `${i.value === null ? 'Delete' : 'Store'} credential "${i.name}"`,
      handler: (i, ctx) => guard(async () => {
        operatorOnly(ctx, 'Storing credentials');
        return service.setSecret(i.name, i.value === null ? null : i.value.reveal());
      }),
    }),
    defineTool({
      name: 'settings.pickDirectory', family: 'settings', version: '1.0.0', timeoutMs: 600_000,
      description: 'Open the native folder picker and return the chosen path (null when cancelled). Used by Setup and Settings for workspace / cache / model folders.',
      permissions: ['fs.read'],
      input: z.object({ title: z.string().max(120).default('Choose a folder'), defaultPath: z.string().optional() }),
      handler: (i, ctx) => guard(async () => {
        operatorOnly(ctx, 'Opening a folder dialog');
        return { path: await service.pickDirectory(i.title, i.defaultPath) };
      }),
    }),
    defineTool({
      name: 'settings.exportDiagnostics', family: 'settings', version: '1.0.0', timeoutMs: 120_000,
      description: 'Write one JSON diagnostics bundle: system info, dependency states, settings without secrets, service states, recent logs and the network audit log.',
      permissions: ['fs.write'],
      input: z.object({ path: z.string().optional(), pick: z.boolean().default(false) }),
      summarize: (i) => `Export diagnostics${i.path ? ` to ${i.path}` : ''}`,
      handler: (i) => guard(async () => {
        const r = await service.exportDiagnostics({ path: i.path ?? null, pick: i.pick });
        return { path: r.path, bytes: r.bytes, sections: Object.keys(r.bundle), logLines: r.bundle.recentLogs.length, auditEntries: r.bundle.auditLog.length };
      }),
    }),

    // ---- network audit -----------------------------------------------------------------------
    defineTool({
      name: 'net.auditLog', family: 'net', version: '1.0.0', readOnly: true,
      description: 'Read the network audit log: every destination FM1box contacted or refused (time, purpose, host, class, decision, reason).',
      permissions: [],
      input: z.object({ limit: z.number().int().min(1).max(2000).default(200), deniedOnly: z.boolean().default(false) }),
      handler: (i) => guard(async () => {
        const all = await service.auditLog(i.deniedOnly ? 2000 : i.limit);
        const entries = (i.deniedOnly ? all.filter((e) => e.decision === 'deny') : all).slice(-i.limit);
        return { file: service.paths.auditFile, count: entries.length, entries };
      }),
    }),

    // ---- LAN ---------------------------------------------------------------------------------
    defineTool({
      name: 'lan.discover', family: 'lan', version: '1.0.0', timeoutMs: 120_000,
      description: `Find and test inference servers on the private network: saved endpoints, hosts the operator typed, and — only with operator consent — an mDNS browse and a bounded probe of this machine's own private subnet(s) (ports ${LAN_PROBE_LIMITS.ports.join(', ')}; at most ${LAN_PROBE_LIMITS.maxHosts} hosts; never public ranges).`,
      permissions: ['lan'],
      input: z.object({
        consent: z.boolean().default(false),
        manual: z.array(z.string().min(1).max(300)).max(32).default([]),
        includeSaved: z.boolean().default(true),
        mdns: z.boolean().default(false),
        subnetProbe: z.boolean().default(false),
        ports: z.array(z.number().int().min(1).max(65535)).max(8).optional(),
        deep: z.boolean().default(false),
      }),
      summarize: (i) => `Discover LAN inference servers${i.subnetProbe ? ' (probe own subnet)' : ''}${i.mdns ? ' (mDNS)' : ''}`,
      handler: (i, ctx) => guard(async () => {
        // Consent must come from the operator; a model passing consent:true is not consent.
        if ((i.subnetProbe || i.mdns || i.manual.length > 0) && ctx.source !== 'user') operatorOnly(ctx, 'Probing the network');
        const r = await service.discoverLan(i, ctx.signal);
        return {
          durationMs: r.durationMs, subnet: r.subnet, mdns: r.mdns, refused: r.refused,
          candidates: r.candidates.map((c) => ({
            baseUrl: c.baseUrl, sources: c.sources, providerId: c.providerId, state: c.probe.state, serverType: c.probe.serverType, serverVersion: c.probe.serverVersion,
            authRequired: c.probe.authRequired, models: c.probe.models.slice(0, 20).map((m) => m.id), modelCount: c.probe.models.length,
            api: c.probe.api, toolCalling: c.probe.toolCalling, vision: c.probe.vision, latencyMs: c.probe.latencyMs, detail: c.probe.detail, probedBy: c.probedBy,
          })),
        };
      }),
    }),
    defineTool({
      name: 'lan.addEndpoint', family: 'lan', version: '1.0.0', timeoutMs: 60_000,
      description: 'Save and approve an inference endpoint (host, host:port or URL), optionally with an API key that goes to OS secure storage. Private addresses need LAN mode; public addresses need confirmPublic.',
      permissions: ['fs.write', 'secrets'],
      input: z.object({
        url: z.string().min(1).max(300), kind: ProviderKindSchema.optional(), label: z.string().max(120).optional(), apiKey: secretInput(8192).nullable().optional(),
        probe: z.boolean().default(true), confirmPublic: z.boolean().default(false), source: z.enum(['manual', 'discovered']).default('manual'),
      }),
      summarize: (i) => `Approve inference endpoint ${i.url}`,
      handler: (i, ctx) => guard(async () => {
        operatorOnly(ctx, 'Approving a network endpoint');
        const r = await service.addEndpoint({ ...i, apiKey: i.apiKey ? i.apiKey.reveal() : i.apiKey });
        return { provider: r.provider, class: r.class, probe: r.probe ? { state: r.probe.state, serverType: r.probe.serverType, serverVersion: r.probe.serverVersion, authRequired: r.probe.authRequired, models: r.probe.models.map((m) => m.id).slice(0, 20), modelCount: r.probe.models.length, toolCalling: r.probe.toolCalling, vision: r.probe.vision, latencyMs: r.probe.latencyMs, detail: r.probe.detail } : null };
      }),
    }),
    defineTool({
      name: 'lan.removeEndpoint', family: 'lan', version: '1.0.0',
      description: 'Remove a saved endpoint, its stored credential and any model role that used it.',
      permissions: ['fs.write', 'secrets'],
      input: z.object({ id: z.string().min(1) }),
      summarize: (i) => `Remove endpoint ${i.id}`,
      handler: (i, ctx) => guard(async () => {
        operatorOnly(ctx, 'Removing a network endpoint');
        return service.removeEndpoint(i.id);
      }),
    }),

    // ---- provisioning ------------------------------------------------------------------------
    defineTool({
      name: 'provision.plan', family: 'provision', version: '1.0.0', readOnly: true, timeoutMs: 150_000,
      description: 'Plan provisioning for this machine without downloading anything: Ollama (reuse or managed side-by-side copy), recommended ~4B model plus optional 7–8B, zig toolchain, and user-provided imports — with download sizes and memory estimates.',
      permissions: ['fs.read', 'exec', 'device.read'],
      input: z.object({ selectedModel: z.string().optional() }),
      handler: (i) => guard(() => service.provisionPlan({ selectedModel: i.selectedModel })),
    }),
    defineTool({
      name: 'provision.resolve', family: 'provision', version: '1.0.0', timeoutMs: 45_000,
      description: 'Fetch the official zig download index (ziglang.org) so provision.plan can show the exact zig version and size.',
      permissions: ['network'],
      input: z.object({}),
      handler: () => guard(() => service.provisionResolve()),
    }),
    defineTool({
      name: 'provision.start', family: 'provision', version: '1.0.0', timeoutMs: 30_000,
      description: 'Start downloading the selected plan steps (checksum-verified, resumable). Needs the operator\'s consent after seeing the sizes. Returns immediately; follow with provision.status or the setup:progress event.',
      permissions: ['network', 'fs.write', 'exec'],
      input: z.object({ stepIds: z.array(z.string()).optional(), consent: z.boolean().default(false), selectedModel: z.string().optional() }),
      summarize: (i) => `Download and install ${i.stepIds?.join(', ') ?? 'the default provisioning selection'}`,
      handler: (i, ctx) => guard(async () => {
        if (ctx.source !== 'user') operatorOnly(ctx, 'Starting downloads (consent)');
        return service.provisionStart(i);
      }),
    }),
    defineTool({
      name: 'provision.cancel', family: 'provision', version: '1.0.0',
      description: 'Cancel the running provisioning job. Partial downloads are kept and resume when the step is started again.',
      permissions: [],
      input: z.object({ jobId: z.string().optional() }),
      handler: (i) => guard(() => ({ cancelled: service.provisionCancel(i.jobId) })),
    }),
    defineTool({
      name: 'provision.status', family: 'provision', version: '1.0.0', readOnly: true,
      description: 'Progress of the current or last provisioning job: per step state, bytes, total, rate and ETA, and actionable errors.',
      permissions: [],
      input: z.object({}),
      handler: () => guard(async () => ({ job: await service.provisionStatus() })),
    }),
    defineTool({
      name: 'provision.importPath', family: 'provision', version: '1.0.0', timeoutMs: 120_000,
      description: `Validate and register a user-provided dependency FM1box may not download (${USER_IMPORTS.map((e) => e.id).join(', ')}). Without a path a folder/file picker opens.`,
      permissions: ['fs.read', 'fs.write'],
      input: z.object({ id: z.enum(['jieli-toolchain', 'ghidra', 'blender']), path: z.string().optional() }),
      summarize: (i) => `Import ${i.id}${i.path ? ` from ${i.path}` : ''}`,
      handler: (i) => guard(() => service.importPath(i.id, i.path ?? null)),
    }),

    // ---- services ----------------------------------------------------------------------------
    defineTool({
      name: 'services.list', family: 'services', version: '1.0.0', readOnly: true,
      description: 'Managed and external services (Ollama, later emulator and build workers): state, port, restarts, last error.',
      permissions: [],
      input: z.object({ logsFor: z.string().optional(), logLines: z.number().int().min(1).max(500).default(50) }),
      handler: (i) => guard(() => ({ services: service.serviceList(), ...(i.logsFor ? { logs: service.serviceLogs(i.logsFor, i.logLines) } : {}) })),
    }),
    defineTool({
      name: 'services.start', family: 'services', version: '1.0.0', timeoutMs: 90_000,
      description: 'Start a managed service. "ollama" reuses an already running Ollama when it is new enough, otherwise starts one bound to 127.0.0.1 on a free port.',
      permissions: ['exec'],
      input: z.object({ id: z.string().min(1) }),
      summarize: (i) => `Start service ${i.id}`,
      handler: (i) => guard(() => service.serviceStart(i.id)),
    }),
    defineTool({
      name: 'services.stop', family: 'services', version: '1.0.0', timeoutMs: 30_000,
      description: 'Stop a service FM1box started. A user-run (external) service is never stopped.',
      permissions: ['exec'],
      input: z.object({ id: z.string().min(1) }),
      summarize: (i) => `Stop service ${i.id}`,
      handler: (i) => guard(() => service.serviceStop(i.id)),
    }),
    defineTool({
      name: 'services.restart', family: 'services', version: '1.0.0', timeoutMs: 120_000,
      description: 'Restart a service FM1box started.',
      permissions: ['exec'],
      input: z.object({ id: z.string().min(1) }),
      summarize: (i) => `Restart service ${i.id}`,
      handler: (i) => guard(() => service.serviceRestart(i.id)),
    }),

    // ---- setup wizard ------------------------------------------------------------------------
    defineTool({
      name: 'setup.state', family: 'setup', version: '1.0.0', readOnly: true,
      description: 'First-run setup state: current step, per-step status and errors, progress, last smoke-test report.',
      permissions: [],
      input: z.object({}),
      handler: () => guard(() => service.setupView()),
    }),
    defineTool({
      name: 'setup.advance', family: 'setup', version: '1.0.0', timeoutMs: 300_000,
      description: 'Drive the setup wizard: run the current automatic step (detect, discover, smoke-test), or complete / skip / go back / cancel / resume / choose a profile / continue with limitations after a failed smoke test.',
      permissions: ['exec', 'device.read', 'fs.write'],
      input: z.object({
        action: z.enum(['run', 'complete', 'skip', 'back', 'cancel', 'resume', 'set-profile', 'accept-degraded', 'reset']),
        step: z.enum(WIZARD_STEPS).optional(), profile: ProfileSchema.optional(), summary: z.string().max(500).optional(), reason: z.string().max(300).optional(),
      }),
      summarize: (i) => `Setup: ${i.action}${i.step ? ` ${i.step}` : ''}`,
      handler: (i, ctx) => guard(async () => {
        operatorOnly(ctx, 'Driving first-run setup');
        const current = service.setupView().state.current;
        const step = i.step ?? current;
        switch (i.action) {
          case 'run': return service.setupRun(ctx.signal);
          case 'complete': return service.setupEvent({ type: 'complete', step, summary: i.summary });
          case 'skip': return service.setupEvent({ type: 'skip', step, reason: i.reason });
          case 'set-profile':
            if (!i.profile) fail('invalid_input', 'profile is required for set-profile', { retryable: true });
            return service.setupEvent({ type: 'set-profile', profile: i.profile! });
          default: return service.setupEvent({ type: i.action });
        }
      }),
    }),
    defineTool({
      name: 'setup.runSmokeTest', family: 'setup', version: '1.0.0', timeoutMs: 900_000,
      description: 'Run the first-use smoke test (local inference, tool call, firmware build or fixture, emulator launch, audio/MIDI, device detection). Each check reports pass / fail / skipped / blocked with a remediation.',
      permissions: ['exec', 'device.read'],
      input: z.object({ only: z.array(z.enum(SMOKE_CHECK_IDS)).optional() }),
      handler: (i, ctx) => guard(async () => {
        const state = service.setupView().state;
        // Inside the wizard the result also moves the smoke-test step.
        if (!i.only && state.current === 'smoke-test' && !state.cancelled && ctx.source === 'user') return (await service.setupRun(ctx.signal)).smokeReport;
        return service.runSmokeTest({ only: i.only, signal: ctx.signal });
      }),
    }),
    defineTool({
      name: 'setup.repair', family: 'setup', version: '1.0.0', timeoutMs: 900_000,
      description: 'Re-run a setup step that failed or needs redoing; the smoke test is verified again afterwards.',
      permissions: ['exec', 'device.read', 'fs.write'],
      input: z.object({ step: z.enum(WIZARD_STEPS) }),
      summarize: (i) => `Repair setup step ${i.step}`,
      handler: (i, ctx) => guard(async () => {
        operatorOnly(ctx, 'Repairing setup');
        return service.setupRepair(i.step, ctx.signal);
      }),
    }),

    // ---- app ---------------------------------------------------------------------------------
    defineTool({
      name: 'app.uninstallPlan', family: 'app', version: '1.0.0', readOnly: true, timeoutMs: 120_000,
      description: 'What "Remove FM1box data" (app.removeData) deletes, what it never touches (user projects), what is deleted only when ticked, and whether the program uninstaller itself deletes app data (as far as this build knows). Reading the plan deletes nothing.',
      permissions: [],
      input: z.object({}),
      handler: () => guard(() => service.uninstallPlan()),
    }),
    defineTool({
      name: 'app.removeData', family: 'app', version: '1.0.0', timeoutMs: 300_000,
      description: 'Delete FM1box data before uninstalling: stored credentials, managed tools, logs, diagnostics exports, settings and setup state, the default cache; `include` adds the optional items (models, cache). The workspace with the user\'s projects is never deleted. Operator only, needs consent: true; FM1box must be restarted afterwards.',
      permissions: ['fs.write', 'secrets', 'destructive'],
      input: z.object({ consent: z.boolean().default(false), include: z.array(z.enum(['models', 'cache'])).max(2).default([]) }),
      summarize: (i) => `Delete FM1box data (credentials, managed tools, logs, settings${i.include.length ? `, ${i.include.join(', ')}` : ''}); projects are kept`,
      handler: (i, ctx) => guard(async () => {
        operatorOnly(ctx, 'Deleting FM1box data');
        return service.removeAppData({ consent: i.consent, include: i.include });
      }),
    }),

    // ---- models --------------------------------------------------------------------------------
    defineTool({
      name: 'models.test', family: 'models', version: '1.0.0', timeoutMs: 600_000,
      description: 'Test a model on a configured endpoint with a real chat request and a real tool-call request (the smoke-test checks "Local inference" and "Model tool call"). Reports pass / fail / blocked with the reply, latency and a remediation; a model the server does not have fails with its HTTP error.',
      permissions: ['network'],
      input: z.object({ providerId: z.string().min(1).max(80), model: z.string().min(1).max(200) }),
      summarize: (i) => `Test model ${i.model} on ${i.providerId}`,
      handler: (i, ctx) => guard(() => service.testModel({ providerId: i.providerId, model: i.model, signal: ctx.signal })),
    }),
    defineTool({
      name: 'models.importGguf', family: 'models', version: '1.0.0', timeoutMs: 1_800_000,
      description: 'Import a local GGUF model file into the Ollama FM1box uses (Modelfile "FROM <file>", then `ollama create <name>`). Nothing is downloaded. The file is checked for the GGUF signature first.',
      permissions: ['fs.read', 'exec'],
      input: z.object({ path: z.string().min(1).max(1000), name: z.string().min(1).max(120) }),
      summarize: (i) => `Import ${i.path} into Ollama as ${i.name}`,
      handler: (i, ctx) => guard(async () => {
        operatorOnly(ctx, 'Importing a model file');
        return service.importGguf({ path: i.path, name: i.name });
      }),
    }),
    defineTool({
      name: 'system.components', family: 'system', version: '1.0.0', readOnly: true,
      description: 'Check the components this build ships (emulator, local documentation, SDK reference inputs, recovery helper): found or missing, with size. Says so when the build did not list them.',
      permissions: ['fs.read'],
      input: z.object({}),
      handler: () => guard(() => service.components()),
    }),
  ];
  return tools;
}

/** Register runtimeTools(service) in `registry` under the origin "@fm1box/runtime". */
export function registerRuntimeTools(registry: ToolRegistry, service: RuntimeService): void {
  registry.registerAll(runtimeTools(service), '@fm1box/runtime');
}
