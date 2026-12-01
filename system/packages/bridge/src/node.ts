/**
 * @fm1box/bridge/node — main-process tools for the physical device.
 *
 * Safety properties this file is responsible for (mandate §15, risk RK-01):
 *   - `device.flash` and `device.restore` declare the `flash` permission, so the policy asks the operator for
 *     EVERY call, for every caller. Nothing here caches an approval, and neither tool calls the other: each
 *     destructive action is its own tool invocation. There is no loop and no retry around a flash.
 *   - The gate table is computed again inside the handler, immediately before the engine starts; any blocking
 *     gate that is not `pass` refuses the call before a single byte is sent.
 *   - Every attempt (also a refused or failed one) writes an evidence file under cacheDir('flash-evidence').
 *   - Simulated devices are driven by separate `device.simulate.*` tools; every result carries `simulated`, and a
 *     simulated flash is never recorded or reported as a hardware flash.
 *   - Backups and extracted images live under cacheDir('backups') — never inside a project directory.
 *
 * MIDI is reachable only in the renderer (Web MIDI), so hardware access goes through renderer services
 * (host.callRenderer); see services.ts and ui.tsx.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { parseFwsc, type FwscPackage } from '@fm1box/hub';
import { getHardwareProfile } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolContext, type ToolRegistry } from '@fm1box/tools';
import {
  BACKUP_SCHEMA, ExtractError, PRESERVES, READBACK_PATHS, ROM_RECOVERY_FEASIBILITY, SIM_MODEL_ASSUMPTIONS, SimulatedFm1, VALIDATION_STATEMENT,
  analyzeImage, analyzePackage, describeOverwrite, deviceKey, engineEntry, examineImage, expectedLoaderIdentity, extractViaRom,
  hardwareFacts, inspectBackupPayload, isSyntheticIdentity, observeState, packageFactsJson, preflightChecks, preflightVerdict, readDeviceIdentity,
  recoveryAfterFailure, recoveryGuide, runSimulatedUpdate, sha256Hex, simIdentify, simScan, simStability, verifyBackup, buildSyntheticFirmware,
  STOCK_V15_SHA256, interpretStage1Stop, planFlash, type FlashPlan,
  type BackupFacts, type BackupRecord, type BridgeHardwareFacts, type Check, type DeviceIdentity, type FlashMode, type ObservedState, type PackageAnalysis,
  type PackageFacts, type PreflightVerdict, type ReleaseCandidate, type RomTransport, type SimFaults, type SimVariant, type StabilityFacts,
  type UpdateEngineOptions, type UpdateProgress, type UpdateResult,
} from './index';
import {
  BRIDGE_SERVICES, type DeviceEvent, type FlashServiceRequest, type IdentifyServiceResult, type MidiPortRef, type ScanServiceResult, type WireRecord,
  type StabilityServiceResult,
} from './services';
import type { ProbeResult } from './webmidi';
import { classifyDump, redactForReport, sectorDiffMap } from './romhelper/dumpmap';

export interface BridgeDeps {
  /** Native mask-ROM transport, when a helper is installed. Without it ROM-mode reads answer rom_transport_unavailable. */
  romTransport?: RomTransport | null;
  now?: () => Date;
  /** Budget verdict for a package built from the open project. Default: the `budget.verdict` tool when registered. */
  budgetVerdict?: () => Promise<{ verdict: 'ok' | 'over' | 'unknown'; detail: string }>;
  profileId?: string;
}

interface DeviceView {
  simulated: boolean;
  identity: DeviceIdentity;
  port: MidiPortRef | null;
  audioInputLabel: string | null;
  usb: { vid: number; pid: number } | null;
  matchingPorts: number;
  /** Messages exchanged during identification (hardware only), as evidence of exactly what was sent. */
  wire?: WireRecord[] | null;
}

interface Target {
  simulated: boolean;
  simId: string | null;
  scan(): Promise<{ inputs: Array<{ id: string; name: string }>; outputs: Array<{ id: string; name: string }>; candidates: MidiPortRef[]; audioInputs: Array<{ deviceId: string; label: string }>; usb: { vid: number; pid: number } | null; sysex: boolean }>;
  identify(port?: { inputId: string; outputId: string }): Promise<DeviceView>;
  stability(port: MidiPortRef, attempts: number): Promise<StabilityFacts>;
  flash(bytes: Uint8Array, sha256: string, engine: Omit<UpdateEngineOptions, 'image' | 'simulated'>, image: Uint8Array, port: MidiPortRef, ctx: ToolContext): Promise<UpdateResult>;
  probe(port: MidiPortRef): Promise<ProbeResult | null>;
  romTransport(): RomTransport | null;
}

interface SimEntry {
  id: string;
  sim: SimulatedFm1;
  clock: { now: number };
  label: string;
  createdAt: string;
  packages: Record<string, { path: string; sha256: string; identity: string; buildId?: string }>;
  /** Synthetic "stock V15" hashes this simulated FM1 Open accepts for its return to stock. */
  openReturnPins: string[];
}

const Sha = z.string().regex(/^[0-9a-fA-F]{64}$/);
const PathIn = z.string().min(1).max(1024);
const SimId = z.string().regex(/^sim[0-9a-z_-]{1,40}$/);
const Ack = z.object({
  power: z.boolean().default(false).describe('The operator confirmed: battery charged, direct USB port.'),
  romFallback: z.boolean().default(false).describe('The operator confirmed: unbricker tool, stock package and data cable are at hand.'),
  route: z.boolean().default(false).describe('The operator acknowledged the plan’s route warning (custom over custom, undocumented updater, unclassified loader).'),
  noReadback: z.boolean().default(false).describe('The operator acknowledged that no read-back exists over MIDI (no backup of what is on the unit can be made by fBox).'),
}).default({ power: false, romFallback: false, route: false, noReadback: false });
/**
 * Set by the one-click flash dialog (ui.tsx `FlashDialog`): a random, single-use token the renderer's approval host
 * matches to the operator's own click on Flash, so that click answers the approval this call raises instead of a second
 * modal. It grants nothing here: the policy still asks for every `flash` call, and only a `user`-source request carrying
 * a nonce the dialog armed moments before is answered that way (oneclick.ts).
 */
const ApprovalNonce = z.string().regex(/^[0-9a-f]{32}$/).optional().describe('Internal: correlates the approval request with the one-click flash dialog. Grants nothing.');

const PackageInput = {
  packagePath: PathIn.optional().describe('Absolute path of the .fwsc package.'),
  expectedSha256: Sha.optional().describe('The SHA-256 the package must have (firmware library record or build output).'),
  buildId: Sha.optional().describe('FM1 Open only: build id from the SDK build (build-identity.json).'),
  packageOrigin: z.enum(['project-build', 'external']).default('project-build').describe('"external" = an official or community release that fBox did not build (no budget verdict applies).'),
  mode: z.enum(['app-only', 'full-restore']).default('app-only').describe('"full-restore" lets the package\'s loader rewrite the boot head: operator only (refused for the agent and extensions); confirmed by the operator\'s click on the flash approval.'),
  fullRestoreConfirmation: z.string().max(120).optional().describe('Deprecated and ignored: the typed full-restore phrase was replaced by the operator\'s one-click flash approval (OP-18).'),
  acknowledge: Ack,
  approvalNonce: ApprovalNonce,
};

const MAX_PACKAGE_BYTES = 2_097_152;
const stamp = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const inside = (parent: string, child: string): boolean => {
  const p = resolve(parent);
  const c = resolve(child);
  return c === p || c.startsWith(p + sep);
};
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class BridgeService {
  readonly hw: BridgeHardwareFacts;
  private readonly sims = new Map<string, SimEntry>();
  private simSeq = 0;
  private readonly now: () => Date;
  /** Display only (approval summaries): the identity most recently read. Never used to skip a check. */
  private lastSeen: { identity: string | null; at: string; simulated: boolean } | null = null;

  constructor(private readonly registry: ToolRegistry, private readonly host: HostServices, private readonly deps: BridgeDeps = {}) {
    this.hw = hardwareFacts(getHardwareProfile(deps.profileId ?? 'fm1'));
    this.now = deps.now ?? (() => new Date());
  }

  // ------------------------------------------------------------------------------------- targets

  private emit(event: DeviceEvent): void {
    try { this.host.emit('device:event', event); } catch { /* no window */ }
  }

  private hardware(): Target {
    const host = this.host;
    const self = this;
    return {
      simulated: false,
      simId: null,
      async scan() {
        const r = await host.callRenderer<ScanServiceResult>(BRIDGE_SERVICES.scan, {}, { timeoutMs: 15_000 });
        return { inputs: r.inputs.map((p) => ({ id: p.id, name: p.name })), outputs: r.outputs.map((p) => ({ id: p.id, name: p.name })), candidates: r.candidates, audioInputs: r.audioInputs, usb: null, sysex: r.sysex };
      },
      async identify(port) {
        const r = await host.callRenderer<IdentifyServiceResult>(BRIDGE_SERVICES.identify, port ?? {}, { timeoutMs: 60_000 });
        if (r.devices.length > 1) {
          fail('ambiguous_device', `${r.devices.length} devices answered the identity query (${r.devices.map((d) => `"${d.identity.identityText}" on ${d.port.name}`).join(', ')}). fBox will not guess which one to use.`, { hint: 'Disconnect the others, or pass midiInputId and midiOutputId of the one you mean (device.scan lists them).' });
        }
        const d = r.devices[0];
        if (!d) {
          const silent = r.silent[0];
          return { simulated: false, identity: readDeviceIdentity({ portName: silent?.name ?? null, reply: null }), port: silent ? { inputId: silent.inputId, outputId: silent.outputId, name: silent.name } : null, audioInputLabel: null, usb: null, matchingPorts: r.candidates, wire: silent?.wire ?? null };
        }
        return { simulated: false, identity: d.identity, port: d.port, audioInputLabel: d.audioInput?.label ?? null, usb: null, matchingPorts: r.candidates, wire: d.wire ?? null };
      },
      async stability(port, attempts) {
        const r = await host.callRenderer<StabilityServiceResult>(BRIDGE_SERVICES.stability, { port, attempts }, { timeoutMs: 30_000 });
        return { attempts: r.attempts, replies: r.replies, identical: r.identical };
      },
      async flash(bytes, sha256, engine, _image, port, ctx) {
        const request: FlashServiceRequest = { packageBase64: Buffer.from(bytes).toString('base64'), sha256, port, engine };
        const onAbort = () => { void host.callRenderer(BRIDGE_SERVICES.cancel, {}, { timeoutMs: 5000 }).catch(() => undefined); };
        ctx.signal.addEventListener('abort', onAbort, { once: true });
        try {
          return await host.callRenderer<UpdateResult>(BRIDGE_SERVICES.flash, request, { timeoutMs: 25 * 60_000 });
        } finally {
          ctx.signal.removeEventListener('abort', onAbort);
        }
      },
      async probe(port) {
        return host.callRenderer<ProbeResult>(BRIDGE_SERVICES.probe, { port }, { timeoutMs: 10_000 });
      },
      romTransport: () => self.deps.romTransport ?? null,
    };
  }

  private simTarget(id: string): Target {
    const entry = this.sims.get(id);
    if (!entry) fail('sim_not_found', `No simulated device "${id}".`, { hint: 'Create one with device.simulate.create.' });
    const { sim, clock } = entry;
    const self = this;
    const view = (): DeviceView => {
      const r = simIdentify(sim, clock);
      return { simulated: true, identity: r.identity, port: r.port ? { inputId: r.port.id, outputId: r.port.id, name: r.port.name } : null, audioInputLabel: null, usb: sim.usb(), matchingPorts: sim.ports().length };
    };
    return {
      simulated: true,
      simId: id,
      async scan() {
        const s = simScan(sim);
        return { inputs: s.ports, outputs: s.ports, candidates: s.ports.map((p) => ({ inputId: p.id, outputId: p.id, name: p.name })), audioInputs: [], usb: s.usb, sysex: true };
      },
      async identify() { return view(); },
      async stability(_port, attempts) {
        const r = simStability(sim, clock, attempts);
        return { attempts: r.attempts, replies: r.replies, identical: r.identical };
      },
      async flash(bytes, _sha, engine, image, _port, ctx) {
        sim.register(bytes, undefined, engine.buildId ?? undefined);
        let last = -1;
        return runSimulatedUpdate({ ...engine, image }, sim, clock, {
          onProgress: (progress: UpdateProgress) => {
            const pct = Math.floor(progress.fraction * 20);
            if (pct !== last) { last = pct; self.emit({ type: 'flash-progress', simulated: true, progress }); ctx.progress(progress.fraction, `[SIMULATION] ${progress.message}`); }
          },
        });
      },
      async probe() { return null; },
      romTransport: () => sim.romTransport(),
    };
  }

  target(sim: string | undefined): Target {
    return sim ? this.simTarget(sim) : this.hardware();
  }

  // ------------------------------------------------------------------------------------- storage

  private backupsRoot(t: Pick<Target, 'simulated' | 'simId'>): string {
    const root = t.simulated ? join(this.host.cacheDir('backups'), 'simulated', t.simId ?? 'sim') : join(this.host.cacheDir('backups'), 'devices');
    const store = this.host.getStore();
    if (store) {
      let projectDir: string | null = null;
      try { projectDir = this.host.requireProjectDir(); } catch { projectDir = null; }
      if (projectDir && inside(projectDir, root)) fail('backup_location_unsafe', 'The backup directory resolves inside the open project. Backups are local to this machine and must never be part of a shared project.');
    }
    mkdirSync(root, { recursive: true });
    return root;
  }

  private historyPath(): string {
    return join(this.host.cacheDir('backups'), 'flash-history.json');
  }
  private history(): Record<string, { at: string; packageSha256: string; packageIdentity: string; evidence: string }> {
    try { return JSON.parse(readFileSync(this.historyPath(), 'utf8')); } catch { return {}; }
  }
  private historyKey(t: Pick<Target, 'simulated' | 'simId'>, key: string): string {
    return `${t.simulated ? `sim:${t.simId}` : 'hw'}|${key}`;
  }

  listBackups(t: Pick<Target, 'simulated' | 'simId'>): Array<{ record: BackupRecord; dir: string }> {
    const root = this.backupsRoot(t);
    const out: Array<{ record: BackupRecord; dir: string }> = [];
    for (const key of readdirSync(root, { withFileTypes: true })) {
      if (!key.isDirectory()) continue;
      for (const b of readdirSync(join(root, key.name), { withFileTypes: true })) {
        if (!b.isDirectory()) continue;
        const dir = join(root, key.name, b.name);
        try {
          const record = JSON.parse(readFileSync(join(dir, 'backup.json'), 'utf8')) as BackupRecord;
          if (record.schema === BACKUP_SCHEMA && record.id === b.name) out.push({ record, dir });
        } catch { /* a directory without a readable record is not a backup */ }
      }
    }
    return out.sort((a, b) => b.record.createdAt.localeCompare(a.record.createdAt));
  }

  private findBackup(id: string): { record: BackupRecord; dir: string; target: Pick<Target, 'simulated' | 'simId'> } {
    const scopes: Array<Pick<Target, 'simulated' | 'simId'>> = [{ simulated: false, simId: null }, ...[...this.sims.keys()].map((simId) => ({ simulated: true, simId }))];
    for (const scope of scopes) {
      const hit = this.listBackups(scope).find((b) => b.record.id === id);
      if (hit) return { ...hit, target: scope };
    }
    return fail('backup_not_found', `No backup "${id}".`, { hint: 'device.listBackups shows the available ones.' });
  }

  private readPayload(dir: string, record: BackupRecord): Uint8Array | null {
    try {
      const p = join(dir, basename(record.file));
      if (statSync(p).size > 4 * MAX_PACKAGE_BYTES) return null;
      return new Uint8Array(readFileSync(p));
    } catch { return null; }
  }

  createBackup(t: Pick<Target, 'simulated' | 'simId'>, bytes: Uint8Array, device: DeviceIdentity | null, source: BackupRecord['source'], label: string): BackupRecord {
    const check = inspectBackupPayload(bytes);
    if (!check.ok) fail('invalid_backup', `Not usable as a backup (${check.code}): ${check.message}`, { hint: 'A backup is a valid .fwsc package or a 1 MiB flash image.' });
    if (!t.simulated && check.kind === 'reference-package' && isSyntheticIdentity(check.identity)) fail('invalid_backup', 'A synthetic simulation package cannot be a hardware backup.');
    const key = device && device.identityText ? deviceKey(device) : 'unidentified';
    const createdAt = this.now().toISOString();
    const id = `bk_${stamp(this.now())}_${check.sha256.slice(0, 8)}`;
    const dir = join(this.backupsRoot(t), key, id);
    mkdirSync(dir, { recursive: true });
    const file = check.kind === 'reference-package' ? 'package.fwsc' : 'flash.bin';
    // CR-B5: write to a temporary file, rename, then re-read and re-hash before the record exists.
    writeFileSync(join(dir, `${file}.tmp`), bytes);
    renameSync(join(dir, `${file}.tmp`), join(dir, file));
    const reread = sha256Hex(new Uint8Array(readFileSync(join(dir, file))));
    if (reread !== check.sha256) {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
      fail('backup_write_failed', `The stored backup reads back with SHA-256 ${reread}, not ${check.sha256}. Nothing was recorded.`, { hint: 'Check the disk, then try again.' });
    }
    const record: BackupRecord = {
      schema: 1, id, kind: check.kind, deviceKey: key,
      device: { identityText: device?.identityText ?? null, product: device?.product ?? check.product, family: device?.firmwareFamily ?? check.family, portName: device?.portName ?? null },
      file, sha256: check.sha256, size: bytes.length, identity: check.identity, createdAt, source, simulated: t.simulated, label,
      ...PRESERVES[check.kind],
    };
    writeFileSync(join(dir, 'backup.json'), JSON.stringify(record, null, 2));
    this.emit({ type: 'backups-changed', simulated: t.simulated });
    return record;
  }

  /** The best backup for the device as it is now, re-read and re-verified. */
  private backupFor(t: Target, device: DeviceIdentity): { facts: BackupFacts | null; regions: Array<{ name: string; start: number; end: number }> | null; lastFlashAt: string | null } {
    const all = this.listBackups(t);
    const inLoader = device.loaderState === 'update-loader';
    const key = device.identityText ? deviceKey(device) : null;
    const mine = all.filter((b) => (inLoader ? b.record.device.product === device.product || b.record.kind === 'full-flash-dump' : b.record.deviceKey === key));
    const lastFlashAt = !inLoader && key ? this.history()[this.historyKey(t, key)]?.at ?? null : null;
    let fallback: BackupFacts | null = null;
    for (const b of mine) {
      const bytes = this.readPayload(b.dir, b.record);
      const facts = verifyBackup(b.record, bytes);
      if (facts.readable && facts.parseOk && facts.hashOk && !(lastFlashAt && !(Date.parse(facts.createdAt) > Date.parse(lastFlashAt)))) {
        let regions: Array<{ name: string; start: number; end: number }> | null = null;
        if (bytes && b.record.kind === 'reference-package' && b.record.identity === device.identityText) {
          const a = analyzePackage(bytes);
          if (a.ok) regions = a.declaredRegions;
        }
        return { facts, regions, lastFlashAt };
      }
      fallback ??= facts;
    }
    return { facts: fallback, regions: null, lastFlashAt };
  }

  // ------------------------------------------------------------------------------------- gates

  private loadPackage(path: string): { bytes: Uint8Array | null; analysis: (PackageAnalysis & { parsed?: FwscPackage }) | null } {
    const full = resolve(path);
    try {
      const st = statSync(full);
      if (!st.isFile()) return { bytes: null, analysis: { ok: false, sha256: '', size: 0, code: 'not_a_file', message: `${full} is not a file.` } };
      if (st.size > MAX_PACKAGE_BYTES) return { bytes: null, analysis: { ok: false, sha256: '', size: st.size, code: 'too_large', message: `The file is ${st.size} bytes; a package is at most ${MAX_PACKAGE_BYTES}.` } };
      const bytes = new Uint8Array(readFileSync(full));
      return { bytes, analysis: analyzePackage(bytes, this.hw.bootHeadEnd ?? 0x4000) };
    } catch (err) {
      return { bytes: null, analysis: { ok: false, sha256: '', size: 0, code: 'unreadable', message: `The package could not be read: ${errText(err)}` } };
    }
  }

  private async budget(origin: 'project-build' | 'external', path: string): Promise<{ verdict: 'ok' | 'over' | 'unknown' | 'not-applicable'; detail: string }> {
    let projectDir: string | null = null;
    try { projectDir = this.host.getStore() ? this.host.requireProjectDir() : null; } catch { projectDir = null; }
    const fromProject = !!projectDir && inside(projectDir, path);
    if (origin === 'external' && !fromProject) return { verdict: 'not-applicable', detail: 'official or community release, not built from the open project' };
    if (this.deps.budgetVerdict) return this.deps.budgetVerdict();
    if (!this.registry.has('budget.verdict')) return { verdict: 'unknown', detail: 'the budget engine is not available in this build' };
    const r = await this.registry.invoke<{ deployable: boolean; blockers: string[] }>('budget.verdict', {}, { source: 'system' });
    if (!r.ok) return { verdict: 'unknown', detail: r.error.message };
    if (r.data.deployable) return { verdict: 'ok', detail: 'the measured build is within every budget' };
    const over = r.data.blockers.filter((b) => /over budget/i.test(b));
    return over.length ? { verdict: 'over', detail: over.join(' ') } : { verdict: 'unknown', detail: r.data.blockers.join(' ') || 'no current measured build' };
  }

  async gate(t: Target, input: {
    packagePath?: string; packageBytes?: Uint8Array; expectedSha256?: string; buildId?: string; packageOrigin: 'project-build' | 'external'; mode: FlashMode;
    acknowledge: { power: boolean; romFallback: boolean; route?: boolean; noReadback?: boolean }; midiInputId?: string; midiOutputId?: string;
  }, ctx: Pick<ToolContext, 'source'>): Promise<GateRun> {
    let bytes: Uint8Array | null = null;
    let analysis: (PackageAnalysis & { parsed?: FwscPackage }) | null = null;
    if (input.packageBytes) { bytes = input.packageBytes; analysis = analyzePackage(bytes, this.hw.bootHeadEnd ?? 0x4000); }
    else if (input.packagePath) ({ bytes, analysis } = this.loadPackage(input.packagePath));
    const device = await t.identify(input.midiInputId && input.midiOutputId ? { inputId: input.midiInputId, outputId: input.midiOutputId } : undefined);
    this.lastSeen = { identity: device.identity.identityText, at: this.now().toISOString(), simulated: t.simulated };
    const stability = device.port && device.identity.identityText ? await t.stability(device.port, 5) : null;
    const backup = device.identity.identityText ? this.backupFor(t, device.identity) : { facts: null, regions: null, lastFlashAt: null };
    const budget = input.packagePath || input.packageBytes ? await this.budget(input.packageOrigin, input.packagePath ?? '') : null;
    // FM1 Open returning to stock is armed with the stock package's hash as build id (WebUpdate.js:140).
    const openReturnPins = [STOCK_V15_SHA256, ...(t.simulated && t.simId ? this.sims.get(t.simId)?.openReturnPins ?? [] : [])];
    let buildId = input.buildId?.toLowerCase() ?? null;
    if (!buildId && analysis?.ok && openReturnPins.includes(analysis.sha256) && device.identity.firmwareFamily === 'fm1-open') buildId = analysis.sha256;
    const plan = analysis?.ok && device.identity.identityText ? planFlash(device.identity, packageFactsJson(analysis) as PackageFacts, { buildId, openReturnPins, simulated: t.simulated }) : null;
    const checks = preflightChecks({
      mode: input.mode,
      requestedBy: ctx.source,
      simulated: t.simulated,
      hardware: this.hw,
      device: device.identity,
      stability,
      pkg: analysis ? packageFactsJson(analysis) : null,
      expectedSha256: input.expectedSha256?.toLowerCase() ?? null,
      buildId,
      budget,
      backup: backup.facts,
      lastSuccessfulFlashAt: backup.lastFlashAt,
      romFallbackAcknowledged: input.acknowledge.romFallback,
      romTransportAvailable: !t.simulated && !!this.deps.romTransport,
      powerAcknowledged: input.acknowledge.power,
      installedRegions: backup.regions,
      routeAcknowledged: !!input.acknowledge.route,
      noReadbackAcknowledged: !!input.acknowledge.noReadback,
      openReturnPins,
    });
    return { checks, verdict: preflightVerdict(checks), device, bytes, analysis, buildId, mode: input.mode, plan };
  }

  gateView(t: Target, g: GateRun) {
    const pkg = g.analysis && g.analysis.ok ? g.analysis : null;
    const overwrite = pkg ? describeOverwrite(pkg, this.hw) : null;
    return {
      simulated: t.simulated,
      allowed: g.verdict.allowed,
      refusal: g.verdict.refusal,
      checks: g.checks,
      device: deviceSummary(g.device),
      package: pkg
        ? { identity: pkg.identity, sha256: pkg.sha256, size: pkg.size, family: pkg.family, loaderKind: pkg.loaderKind, flashBytes: pkg.flashBytes, bootHeadSha256: pkg.bootHeadSha256, writeSpan: pkg.writeSpan }
        : g.analysis ? { error: g.analysis.ok ? null : `${g.analysis.code}: ${g.analysis.message}`, sha256: g.analysis.sha256 } : null,
      overwrites: overwrite?.overwrites ?? [],
      notPreserved: overwrite?.notPreserved ?? [],
      /** True when this package's loader writes the boot head, so the flash needs full-restore mode (operator only). */
      fullRestore: g.mode === 'full-restore' || !!(pkg && pkg.writeSpan.start < (this.hw.bootHeadEnd ?? 0x4000)),
      /** The cross-firmware route for this device and package (planner.ts): steps, risk, operator actions, recovery. */
      plan: g.plan,
      note: t.simulated ? 'SIMULATION: no hardware is involved.' : VALIDATION_STATEMENT,
    };
  }

  // ------------------------------------------------------------------------------------- flash

  private writeEvidence(t: Target, tool: string, ctx: ToolContext, body: Record<string, unknown>): string {
    const dir = join(this.host.cacheDir('flash-evidence'), t.simulated ? 'simulated' : 'hardware');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${stamp(this.now())}-${tool.replace(/\./g, '-')}-${ctx.callId}.json`);
    writeFileSync(path, JSON.stringify({
      schema: 1,
      SIMULATION: t.simulated,
      kind: t.simulated ? 'SIMULATED flash — no hardware was involved' : 'hardware flash attempt',
      tool, callId: ctx.callId, source: ctx.source, taskId: ctx.taskId ?? null, writtenAt: this.now().toISOString(),
      hardwareValidation: VALIDATION_STATEMENT,
      ...body,
    }, null, 2));
    return path;
  }

  /**
   * One flash attempt: gates -> engine -> evidence. Called by exactly one tool invocation; there is no retry.
   */
  async runFlash(t: Target, tool: string, input: Parameters<BridgeService['gate']>[1] & { expectDeviceIdentity: string; packageLabel: string }, ctx: ToolContext) {
    const steps: Array<{ at: string; step: string; detail: string }> = [];
    const step = (s: string, detail: string) => { steps.push({ at: this.now().toISOString(), step: s, detail }); ctx.log(`${t.simulated ? '[SIMULATION] ' : ''}${s}: ${detail}`); };
    step('start', `${tool} for "${input.expectDeviceIdentity}" with ${input.packageLabel}, mode ${input.mode}, requested by ${ctx.source}`);
    const g = await this.gate(t, input, ctx);
    const view = this.gateView(t, g);
    step('pre-flight', g.verdict.allowed ? 'all blocking gates passed' : `refused: ${g.verdict.refusal?.code} — ${g.verdict.refusal?.message}`);
    const refuse = (code: string, message: string, hint?: string): never => {
      const evidencePath = this.writeEvidence(t, tool, ctx, { outcome: 'refused', refusal: { code, message }, steps, gates: g.checks, device: view.device, package: view.package, bytesSentToDevice: 'only identity queries (read-only)' });
      this.emit({ type: 'flash-finished', simulated: t.simulated, ok: false, failure: code, evidencePath });
      return fail(code, message, { hint: `${hint ?? 'Resolve the failing gate (device.preflight shows the table) before asking again.'} Evidence: ${evidencePath}`, retryable: false, details: { simulated: t.simulated, checks: g.checks.filter((c) => c.status !== 'pass'), evidencePath } });
    };
    if (g.device.identity.identityText !== input.expectDeviceIdentity) {
      refuse('device_changed', `The approval was for a device answering "${input.expectDeviceIdentity}", but the device now answers "${g.device.identity.identityText ?? 'nothing'}".`, 'Identify the device again and ask for a new approval.');
    }
    if (!g.verdict.allowed) refuse(g.verdict.refusal!.code, `Flashing refused. ${g.verdict.refusal!.message}`);
    const pkg = g.analysis as PackageFacts & { parsed: FwscPackage };
    if (!t.simulated && isSyntheticIdentity(pkg.identity)) refuse('invalid_package', 'Synthetic simulation packages are never written to hardware.');
    if (!g.device.port || !g.bytes) refuse('device_not_identified', 'No MIDI port is open for the device.');

    // The gates passed, so the plan is a direct route; its entry and loader identity drive the engine.
    const plan = g.plan;
    if (!plan || plan.feasibility !== 'direct' || !plan.entry) refuse('wrong_target', `No direct route: ${plan?.refusal?.reason ?? 'no plan'}`);
    step('plan', `${plan!.route}: ${plan!.risk.class}, entry ${plan!.entry}, loader ${plan!.expectedLoaderIdentity ?? 'any ota- of this product'}`);
    const engine: Omit<UpdateEngineOptions, 'image' | 'simulated'> = {
      packageIdentity: pkg.identity,
      expectedDeviceIdentity: input.expectDeviceIdentity,
      entry: plan!.entry ?? engineEntry(g.device.identity, pkg),
      expectedLoaderIdentity: plan!.expectedLoaderIdentity ?? expectedLoaderIdentity({ loaderKind: pkg.loaderKind, identity: pkg.identity, buildId: g.buildId, loaderIdentityHint: pkg.loaderIdentityHint }),
      family: 7,
      buildId: g.buildId,
      confirmBuild: pkg.family === 'fm1-open' && !!g.buildId,
    };
    step('engine', `one attempt, entry "${engine.entry}", image ${pkg.parsed.inner.length} bytes, expected loader ${engine.expectedLoaderIdentity ?? 'any ota- of this product'}`);
    let result: UpdateResult;
    // CR-B7: tell the renderer (capture module) before the port is opened, so it can release its MIDI ports.
    this.emit({ type: 'flash-starting', simulated: t.simulated });
    try {
      result = await t.flash(g.bytes!, pkg.sha256, engine, pkg.parsed.inner, g.device.port!, ctx);
    } catch (err) {
      // The transport to the renderer failed; what happened on the device is unknown.
      const evidencePath = this.writeEvidence(t, tool, ctx, { outcome: 'unknown', error: errText(err), steps, gates: g.checks, device: view.device, package: view.package });
      this.emit({ type: 'flash-finished', simulated: t.simulated, ok: false, failure: 'transport_lost', evidencePath });
      return fail('flash_outcome_unknown', `The connection to the flashing service was lost (${errText(err)}). The state of the device is unknown.`, { hint: `Do not start again blindly: run device.identify and device.recoveryGuide. Evidence: ${evidencePath}`, retryable: false });
    }
    step('engine-finished', result.ok ? `device answers "${result.identityAfter}"` : `${result.failure!.kind}: ${result.failure!.message}`);
    let after: DeviceView | null = null;
    try { after = await t.identify(); } catch { after = null; }
    step('post-identify', after?.identity.identityText ? `"${after.identity.identityText}" (${after.identity.loaderState})` : 'nothing answered');
    const verified = result.ok && after?.identity.identityText === pkg.identity;
    // A stop in stage 1 writes nothing; on some routes where the reads stopped tells why (skiff web/fm1ota.js:34-40).
    const routeNote = result.failure && result.failure.stage <= 1 && !result.destructiveWriteStarted ? interpretStage1Stop(plan!, result.stage1.requests) : null;
    if (routeNote) step('route-interpretation', routeNote);
    const evidencePath = this.writeEvidence(t, tool, ctx, {
      outcome: result.ok ? (verified ? 'flashed-and-reidentified' : 'flashed-identity-not-reconfirmed') : 'failed',
      automaticRetries: 0,
      steps, gates: g.checks, device: view.device, deviceAfter: after ? deviceSummary(after) : null, package: view.package,
      overwrites: view.overwrites, notPreserved: view.notPreserved, engine: { ...engine }, plan, routeInterpretation: routeNote, result,
      notVerified: ['sound output', 'keys, encoders and display', 'user data on the device', ...(t.simulated ? ['anything about real hardware'] : [])],
    });
    if (result.ok && after?.identity.identityText) {
      const h = this.history();
      h[this.historyKey(t, deviceKey(after.identity))] = { at: this.now().toISOString(), packageSha256: pkg.sha256, packageIdentity: pkg.identity, evidence: evidencePath };
      writeFileSync(this.historyPath(), JSON.stringify(h, null, 2));
    }
    this.emit({ type: 'flash-finished', simulated: t.simulated, ok: result.ok, failure: result.failure?.kind ?? null, evidencePath });
    const recovery = result.failure ? recoveryAfterFailure(result.failure) : null;
    return {
      simulated: t.simulated,
      hardwareFlash: !t.simulated,
      ok: result.ok,
      /** True only when the transfer completed AND the device answered with the package identity afterwards. */
      flashedAndReidentified: verified,
      summary: t.simulated
        ? `SIMULATION ONLY — ${result.ok ? 'the simulated device took' : 'the simulated flash of'} ${pkg.identity}${result.ok ? '' : ` failed (${result.failure!.kind})`}. No hardware was touched.`
        : result.ok ? `Transfer complete; the device answers "${result.identityAfter}". Sound, controls and display are NOT verified — run device.verifyBoot and check the unit.` : `Flash failed: ${result.failure!.kind}.`,
      failure: result.failure ? { kind: result.failure.kind, message: result.failure.message, stage: result.failure.stage, likelyDeviceState: result.failure.deviceState, nextStep: routeNote ? `${routeNote} ${result.failure.nextStep}` : result.failure.nextStep, routeInterpretation: routeNote, recoveryState: recovery!.firstCheck } : null,
      route: { id: plan!.route, risk: plan!.risk.class, entry: plan!.entry },
      automaticRetries: 0 as const,
      device: { before: view.device.identity, after: after?.identity.identityText ?? null, loaderSeen: result.loaderIdentity },
      package: { identity: pkg.identity, sha256: pkg.sha256 },
      stages: { verify: { requests: result.stage1.requests, bytes: result.stage1.bytesCovered, finished: result.stage1.finished }, write: { requests: result.stage2.requests, bytes: result.stage2.bytesCovered, finished: result.stage2.finished } },
      destructiveWriteStarted: result.destructiveWriteStarted,
      evidencePath,
    };
  }

  // ------------------------------------------------------------------------------------- simulation

  /**
   * Create a simulated FM-1. `variant` picks the firmware it runs (`skiff`: Skiff on a port named "Felucca", equal-head
   * updater; `other-firmware`: an FM-1 firmware with an undocumented updater). Besides installed / update /
   * head-rewriting it offers a cross-firmware library (`x-…`) so every route can be rehearsed: stock V15 (the boot
   * head of a unit whose `unitBootHead` is v15), stock V16 (the other boot head), Felucca, Skiff, FM1 Open, other.
   */
  createSim(o: { variant: SimVariant | 'skiff'; state: 'app' | 'update-loader' | 'rom' | 'dead'; flashPart?: number; reportFlashId: boolean; identity?: string; faults?: SimFaults; label?: string; installedPath?: string; knownPaths: string[]; unitBootHead?: 'v15' | 'v16' }): SimEntry {
    const id = `sim${(++this.simSeq).toString(36)}_${stamp(this.now()).slice(9, 15).toLowerCase()}`;
    const dir = join(this.host.cacheDir('bridge-sim'), id);
    mkdirSync(dir, { recursive: true });
    const packages: SimEntry['packages'] = {};
    const put = (name: string, bytes: Uint8Array, identity: string, buildId?: string) => {
      const path = join(dir, `${name}.fwsc`);
      writeFileSync(path, bytes);
      packages[name] = { path, sha256: sha256Hex(bytes), identity, ...(buildId ? { buildId } : {}) };
    };
    const skiff = o.variant === 'skiff';
    const variant: SimVariant = o.variant === 'skiff' ? 'felucca-family' : o.variant;
    const open = variant === 'fm1-open';
    const skiffId: Record<string, string> = { '15': '27', '16': '28', '17': '26' };
    const idOf = (n: string) => (skiff ? `FM-1_SIM7${skiffId[n]}` : open ? `FM-1_SIM80000${n}` : variant === 'felucca-family' ? `FM-1_SIM9${n}` : variant === 'other-firmware' ? `FM-1_SIM5${n}` : `FM-1_SIM0${n}`);
    const layout = open ? 'open' as const : 'stock' as const;
    // the unit's own boot head: the stock version it ran first (seed 0x51 = "V15", 0x16 = "V16")
    const headSeed = o.unitBootHead === 'v16' ? 0x16 : 0x51;
    const installed = buildSyntheticFirmware({ identity: idOf('15'), seed: 15, bootSeed: headSeed, layout, loader: 'felucca-family' });
    const update = buildSyntheticFirmware({ identity: idOf('16'), seed: 16, bootSeed: headSeed, layout, loader: 'felucca-family' });
    const headRewriting = buildSyntheticFirmware({ identity: idOf('17'), seed: 17, bootSeed: 99, layout, loader: 'vendor-like' });
    // cross-firmware library: one package of every family the planner knows
    const x: Record<string, { fw: ReturnType<typeof buildSyntheticFirmware>; buildId?: string; variant?: SimVariant }> = {
      'x-stock-v15': { fw: buildSyntheticFirmware({ identity: 'FM-1_SIM015', seed: 115, bootSeed: 0x51, layout: 'stock', loader: 'vendor-like' }) },
      'x-stock-v16': { fw: buildSyntheticFirmware({ identity: 'FM-1_SIM016', seed: 116, bootSeed: 0x16, layout: 'stock', loader: 'vendor-like' }) },
      'x-felucca': { fw: buildSyntheticFirmware({ identity: 'FM-1_SIM918', seed: 118, bootSeed: 0x7a, layout: 'stock', loader: 'felucca-family' }) },
      'x-skiff': { fw: buildSyntheticFirmware({ identity: 'FM-1_SIM729', seed: 129, bootSeed: 0x7b, layout: 'stock', loader: 'felucca-family' }) },
      'x-fm1-open': { fw: buildSyntheticFirmware({ identity: 'FM-1_SIM8000014', seed: 114, bootSeed: 0x51, layout: 'open', loader: 'vendor-like' }), buildId: '14'.repeat(32) },
      'x-other': { fw: buildSyntheticFirmware({ identity: 'FM-1_SIM555', seed: 155, bootSeed: 0x7c, layout: 'stock', loader: 'unknown' }), variant: 'other-firmware' },
    };
    let installedBytes = installed.fwsc;
    const known: Array<{ fwsc: Uint8Array; variant?: SimVariant; buildId?: string }> = [{ fwsc: update.fwsc, variant, buildId: open ? '16'.repeat(32) : undefined }, { fwsc: headRewriting.fwsc, variant, buildId: open ? '17'.repeat(32) : undefined }];
    for (const v of Object.values(x)) known.push({ fwsc: v.fw.fwsc, buildId: v.buildId, variant: v.variant });
    if (o.installedPath) {
      const loaded = this.loadPackage(o.installedPath);
      if (!loaded.bytes || !loaded.analysis?.ok) fail('invalid_package', `The firmware to install on the simulator is not a valid package: ${loaded.analysis && !loaded.analysis.ok ? loaded.analysis.message : 'unreadable'}`);
      installedBytes = loaded.bytes;
      put('installed', installedBytes, loaded.analysis.identity);
    } else put('installed', installed.fwsc, installed.identity, open ? '15'.repeat(32) : undefined);
    put('update', update.fwsc, update.identity, open ? '16'.repeat(32) : undefined);
    put('head-rewriting', headRewriting.fwsc, headRewriting.identity, open ? '17'.repeat(32) : undefined);
    for (const [k, v] of Object.entries(x)) put(k, v.fw.fwsc, v.fw.identity, v.buildId);
    for (const p of o.knownPaths) {
      const loaded = this.loadPackage(p);
      if (loaded.bytes && loaded.analysis?.ok) known.push({ fwsc: loaded.bytes });
    }
    const sim = new SimulatedFm1({
      installed: installedBytes, variant, knownFirmware: known, buildId: open ? '15'.repeat(32) : undefined, identity: o.identity,
      flashJedecId: o.flashPart, reportFlashId: o.reportFlashId, startMode: o.state, faults: o.faults, label: o.label ?? id,
      ...(skiff ? { portName: 'Felucca', headRule: 'equal' as const } : {}),
    });
    const entry: SimEntry = { id, sim, clock: { now: 0 }, label: o.label ?? id, createdAt: this.now().toISOString(), packages, openReturnPins: [packages['x-stock-v15']!.sha256] };
    this.sims.set(id, entry);
    this.emit({ type: 'sim-changed', simId: id });
    return entry;
  }
  sim(id: string): SimEntry {
    return this.sims.get(id) ?? fail('sim_not_found', `No simulated device "${id}".`, { hint: 'Create one with device.simulate.create.' });
  }
  destroySim(id: string): void {
    this.sims.delete(id);
    try { rmSync(join(this.host.cacheDir('bridge-sim'), id), { recursive: true, force: true }); } catch { /* best effort */ }
    try { rmSync(join(this.host.cacheDir('backups'), 'simulated', id), { recursive: true, force: true }); } catch { /* best effort */ }
    this.emit({ type: 'sim-changed', simId: id });
  }
  listSims(): SimEntry[] { return [...this.sims.values()]; }

  // ------------------------------------------------------------------------------------- misc

  summaryFor(tool: string, i: { packagePath?: string; backupId?: string; expectDeviceIdentity: string; mode: FlashMode }): string {
    let pkgText = 'UNREADABLE PACKAGE';
    let overwrite = '';
    try {
      let bytes: Uint8Array | null = null;
      let name = '';
      if (i.backupId) {
        const b = this.findBackup(i.backupId);
        bytes = this.readPayload(b.dir, b.record);
        name = `backup ${b.record.id} (${b.record.label || b.record.kind})`;
      } else if (i.packagePath) {
        bytes = this.loadPackage(i.packagePath).bytes;
        name = basename(i.packagePath);
      }
      if (bytes) {
        const a = analyzePackage(bytes, this.hw.bootHeadEnd ?? 0x4000);
        if (a.ok) {
          const o = describeOverwrite(a, this.hw);
          pkgText = `${name}: ${a.identity}, ${a.size} bytes, SHA-256 ${a.sha256}`;
          overwrite = ` OVERWRITES ${o.overwrites.join('; ')}. NOT PRESERVED: ${o.notPreserved[o.notPreserved.length - 1]}.`;
        } else pkgText = `${name}: INVALID (${a.code}) SHA-256 ${a.sha256}`;
      }
    } catch (err) { pkgText = `package could not be read (${errText(err)})`; }
    const seen = this.lastSeen && !this.lastSeen.simulated ? ` Last identified: "${this.lastSeen.identity ?? 'nothing'}" at ${this.lastSeen.at}.` : ' The device has not been identified in this session.';
    return `${tool === 'device.restore' ? 'RESTORE' : 'FLASH'} the physical FM-1 that answers "${i.expectDeviceIdentity}"${i.mode === 'full-restore' ? ' in FULL-RESTORE mode (boot head rewritten)' : ''} with ${pkgText}.${overwrite}${seen} The identity and every safety gate are checked again immediately before writing; one attempt, no automatic retry.`;
  }

  romAvailable(): boolean { return !!this.deps.romTransport; }
  candidates(t: Pick<Target, 'simulated' | 'simId'>, extraPaths: string[]): ReleaseCandidate[] {
    const out: ReleaseCandidate[] = [];
    const add = (name: string, bytes: Uint8Array | null) => {
      if (!bytes) return;
      try { const p = parseFwsc(bytes); out.push({ name, identity: p.identity, sha256: sha256Hex(bytes), flashRaw: p.flashRaw }); } catch { /* not a package */ }
    };
    for (const b of this.listBackups(t)) if (b.record.kind === 'reference-package') add(`backup ${b.record.id} (${b.record.identity})`, this.readPayload(b.dir, b.record));
    for (const p of extraPaths) add(basename(p), this.loadPackage(p).bytes);
    return out;
  }
  backupBytes(id: string) {
    const b = this.findBackup(id);
    return { ...b, bytes: this.readPayload(b.dir, b.record) };
  }
  recordSeen(v: DeviceView): void { this.lastSeen = { identity: v.identity.identityText, at: this.now().toISOString(), simulated: v.simulated }; }
  lastFlash(t: Pick<Target, 'simulated' | 'simId'>, id: DeviceIdentity) {
    return id.identityText ? this.history()[this.historyKey(t, deviceKey(id))] ?? null : null;
  }
}

interface GateRun {
  plan: FlashPlan | null;
  checks: Check[];
  verdict: PreflightVerdict;
  device: DeviceView;
  bytes: Uint8Array | null;
  analysis: (PackageAnalysis & { parsed?: FwscPackage }) | null;
  buildId: string | null;
  mode: FlashMode;
}

function deviceSummary(v: DeviceView) {
  const i = v.identity;
  return {
    identity: i.identityText, product: i.product, firmwareFamily: i.firmwareFamily, firmwareName: i.firmwareName, version: i.version, loaderState: i.loaderState,
    confidence: i.confidence, hardwareRevisionHints: i.hardwareRevisionHints, notes: i.notes,
    midi: v.port ? { inputId: v.port.inputId, outputId: v.port.outputId, portName: v.port.name } : null,
    audioInputLabel: v.audioInputLabel,
    usb: v.usb,
  };
}

/** Register the `device.*` tools. Returns the service (the desktop shell may inject a ROM transport through `deps`). */
export function registerBridgeTools(registry: ToolRegistry, host: HostServices, deps: BridgeDeps = {}): BridgeService {
  const s = new BridgeService(registry, host, deps);
  const Sim = { sim: SimId.optional().describe('Id of a simulated device (device.simulate.create). Omit for hardware.') };
  const Port = { midiInputId: z.string().max(200).optional(), midiOutputId: z.string().max(200).optional() };
  const observe = (v: DeviceView, extra: { romDiskSeen?: boolean; expectedIdentity?: string | null } = {}): ObservedState =>
    observeState({ identity: v.identity, matchingPorts: v.matchingPorts, romDiskSeen: extra.romDiskSeen || (v.usb?.vid === 0x4c4a && v.usb.pid === 0x8057), expectedIdentity: extra.expectedIdentity, knownFlashParts: s.hw.knownFlashParts });

  registry.registerAll([
    defineTool({
      name: 'device.scan', family: 'device', version: '1.0.0', readOnly: true, permissions: ['device.read'], timeoutMs: 20_000,
      description: 'List MIDI ports and the input/output pairs that could be an FM-1 or its update loader (matched by name, as the official updater does), plus audio capture devices for pairing. Sends nothing to any device.',
      input: z.object({ ...Sim }),
      handler: async (i) => {
        const t = s.target(i.sim);
        const r = await t.scan();
        return {
          simulated: t.simulated, sysex: r.sysex, candidates: r.candidates.map((c) => ({ midiInputId: c.inputId, midiOutputId: c.outputId, portName: c.name })),
          inputs: r.inputs.slice(0, 32), outputs: r.outputs.slice(0, 32), audioInputs: r.audioInputs.slice(0, 16), usb: r.usb,
          hint: r.candidates.length ? 'Run device.identify to ask the candidate for its identity.' : 'No matching MIDI port. If the unit shows as a USB disk "WL82 UBOOT1.00" it is in mask-ROM mode: see device.recoveryGuide.',
        };
      },
    }),
    defineTool({
      name: 'device.identify', family: 'device', version: '1.0.0', readOnly: true, permissions: ['device.read'], timeoutMs: 70_000,
      description: 'Ask the device for its identity (SysEx 0x11, plus the FM1 Open capability block) and classify it: product, firmware family, version, loader state, flash-part hints, confidence. Returns the MIDI port ids and, when it can be matched by label, the audio input of the same device.',
      input: z.object({ ...Sim, ...Port }),
      handler: async (i) => {
        const t = s.target(i.sim);
        const v = await t.identify(i.midiInputId && i.midiOutputId ? { inputId: i.midiInputId, outputId: i.midiOutputId } : undefined);
        s.recordSeen(v);
        return { simulated: t.simulated, ...deviceSummary(v), state: observe(v), capability: v.identity.capability, wire: v.wire ?? null, readBack: 'This firmware family offers no flash read-back over MIDI (see device.extract).' };
      },
    }),
    defineTool({
      name: 'device.status', family: 'device', version: '1.0.0', readOnly: true, permissions: ['device.read'], timeoutMs: 90_000,
      description: 'Identity, connection stability (3 identity round trips), backups on file for this device identity, last successful flash, and whether mask-ROM access is available in this build.',
      input: z.object({ ...Sim, ...Port }),
      handler: async (i) => {
        const t = s.target(i.sim);
        const v = await t.identify(i.midiInputId && i.midiOutputId ? { inputId: i.midiInputId, outputId: i.midiOutputId } : undefined);
        s.recordSeen(v);
        const stability = v.port && v.identity.identityText ? await t.stability(v.port, 3) : null;
        const key = v.identity.identityText ? deviceKey(v.identity) : null;
        const backups = s.listBackups(t).filter((b) => b.record.deviceKey === key);
        return {
          simulated: t.simulated, ...deviceSummary(v), state: observe(v), stability,
          backups: { count: backups.length, newest: backups[0] ? { id: backups[0].record.id, kind: backups[0].record.kind, createdAt: backups[0].record.createdAt, identity: backups[0].record.identity } : null },
          lastSuccessfulFlash: s.lastFlash(t, v.identity),
          romTransportAvailable: t.simulated ? false : s.romAvailable(),
          hardwareValidation: VALIDATION_STATEMENT,
        };
      },
    }),
    defineTool({
      name: 'device.backup', family: 'device', version: '1.0.0', permissions: ['device.read', 'fs.write'], timeoutMs: 90_000,
      description: 'Register a known-good backup for the connected device. The update protocol cannot read the flash, so a backup is a verified .fwsc of the firmware that is on the device (reference package), or a 1 MiB flash image read in mask-ROM mode by device.extract or an external tool. It is hashed, parsed and stored under the app cache (never in a project). User patches and settings are NOT included in a reference package.',
      input: z.object({ ...Sim, ...Port, path: PathIn.describe('A .fwsc package or a 1 MiB flash image.'), label: z.string().max(80).default('').describe('Your own label for the unit; units cannot be told apart over MIDI.'), source: z.enum(['operator-file', 'flashed-package']).default('operator-file') }),
      summarize: (i) => `Store ${basename(i.path)} as a known-good backup for the connected ${i.sim ? 'SIMULATED ' : ''}device`,
      handler: async (i) => {
        const t = s.target(i.sim);
        const full = resolve(i.path);
        let bytes: Uint8Array;
        try {
          if (statSync(full).size > 4 * MAX_PACKAGE_BYTES) fail('invalid_backup', 'The file is too large to be a package or a 1 MiB flash image.');
          bytes = new Uint8Array(readFileSync(full));
        } catch (err) { return fail('not_found', `The file could not be read: ${errText(err)}`); }
        let v: DeviceView | null = null;
        try { v = await t.identify(i.midiInputId && i.midiOutputId ? { inputId: i.midiInputId, outputId: i.midiOutputId } : undefined); } catch { v = null; }
        const record = s.createBackup(t, bytes, v?.identity.identityText ? v.identity : null, t.simulated ? 'simulation' : i.source, i.label);
        const exact = record.kind === 'reference-package' && record.identity === v?.identity.identityText;
        return {
          simulated: t.simulated, id: record.id, kind: record.kind, sha256: record.sha256, size: record.size, identity: record.identity, deviceKey: record.deviceKey, createdAt: record.createdAt,
          matchesDeviceIdentity: exact,
          warning: record.kind === 'reference-package' && !exact ? `The package is ${record.identity}; the device answers ${v?.identity.identityText ?? 'nothing'}. It restores a known-good firmware, not what is on the device now.` : null,
          preserves: record.preserves, doesNotPreserve: record.doesNotPreserve,
          storedUnder: 'app cache / backups (local to this machine; never exported with a project)',
        };
      },
    }),
    defineTool({
      name: 'device.listBackups', family: 'device', version: '1.0.0', readOnly: true, permissions: ['fs.read'],
      description: 'Backups on file (newest first): id, kind, firmware identity, hash, date, what they do and do not preserve.',
      input: z.object({ ...Sim }),
      handler: (i) => {
        const t = i.sim ? { simulated: true, simId: i.sim } : { simulated: false, simId: null };
        if (i.sim) s.sim(i.sim);
        return {
          simulated: t.simulated,
          backups: s.listBackups(t).slice(0, 50).map(({ record: r }) => ({ id: r.id, kind: r.kind, identity: r.identity, deviceIdentity: r.device.identityText, deviceKey: r.deviceKey, sha256: r.sha256, size: r.size, createdAt: r.createdAt, label: r.label, source: r.source, doesNotPreserve: r.doesNotPreserve[0] })),
          note: 'A reference package does not contain user patches, projects, samples or settings.',
        };
      },
    }),
    defineTool({
      name: 'device.verifyBackup', family: 'device', version: '1.0.0', readOnly: true, permissions: ['fs.read'],
      description: 'Re-read a backup, recompute its SHA-256 and parse it again. Reports exactly what failed when it is corrupt.',
      input: z.object({ id: z.string().max(80) }),
      handler: (i) => {
        const b = s.backupBytes(i.id);
        const facts = verifyBackup(b.record, b.bytes);
        return { simulated: b.record.simulated, id: b.record.id, ok: facts.readable && facts.parseOk && facts.hashOk, readable: facts.readable, parseOk: facts.parseOk, hashOk: facts.hashOk, problem: facts.problem ?? null, kind: b.record.kind, identity: b.record.identity, sha256: b.record.sha256, createdAt: b.record.createdAt };
      },
    }),
    defineTool({
      name: 'device.preflight', family: 'device', version: '1.0.0', readOnly: true, permissions: ['device.read', 'fs.read'], timeoutMs: 120_000,
      description: 'The safety gate table for flashing a package onto the connected device: identity, hardware, package validity and hash, chip, firmware-family rules, memory layout, protected regions, budget, connection stability, known-good backup, recovery path, power. Flashing is possible only when every blocking gate is "pass"; "unknown" blocks. Sends only identity queries.',
      input: z.object({ ...Sim, ...Port, ...PackageInput, backupId: z.string().max(80).optional().describe('Check a restore of this backup instead of a package path.') }),
      handler: async (i, ctx) => {
        const t = s.target(i.sim);
        const fromBackup = i.backupId ? s.backupBytes(i.backupId) : null;
        const g = await s.gate(t, { ...i, packageBytes: fromBackup?.bytes ?? undefined, expectedSha256: fromBackup ? fromBackup.record.sha256 : i.expectedSha256, packageOrigin: fromBackup ? 'external' : i.packageOrigin }, ctx);
        return s.gateView(t, g);
      },
    }),
    defineTool({
      name: 'device.flash', family: 'device', version: '1.0.0', permissions: ['flash', 'device.write'], timeoutMs: 30 * 60_000,
      description: 'Write a firmware package to the PHYSICAL FM-1 over USB-MIDI. Always needs a fresh operator approval. Re-runs every safety gate immediately before starting and refuses unless all pass. One attempt: on any failure it stops, classifies the failure and names the next step — it never retries. Writes an evidence file.',
      input: z.object({
        ...Port, ...PackageInput,
        packagePath: PathIn.describe('Absolute path of the .fwsc package.'),
        expectedSha256: Sha.describe('The SHA-256 the package must have.'),
        expectDeviceIdentity: z.string().min(1).max(27).describe('Identity the device answered in device.identify (e.g. "FM-1_015"). The flash is refused if the device answers anything else.'),
      }),
      summarize: (i) => s.summaryFor('device.flash', i),
      handler: (i, ctx) => s.runFlash(s.target(undefined), 'device.flash', { ...i, packageLabel: `${basename(i.packagePath)} (sha256 ${i.expectedSha256.slice(0, 16)}…)` }, ctx),
    }),
    defineTool({
      name: 'device.restore', family: 'device', version: '1.0.0', permissions: ['flash', 'device.write'], timeoutMs: 30 * 60_000,
      description: 'Flash a verified backup package back onto the PHYSICAL FM-1. Same gates, same per-call operator approval and same single attempt as device.flash. A 1 MiB flash image cannot be restored over MIDI (mask-ROM mode only).',
      input: z.object({
        ...Port, backupId: z.string().max(80), expectDeviceIdentity: z.string().min(1).max(27), mode: z.enum(['app-only', 'full-restore']).default('app-only'),
        fullRestoreConfirmation: z.string().max(120).optional(), buildId: Sha.optional(), acknowledge: Ack,
      }),
      summarize: (i) => s.summaryFor('device.restore', i),
      handler: (i, ctx) => {
        const b = s.backupBytes(i.backupId);
        if (b.record.simulated) fail('invalid_backup', 'This is a simulation backup; it cannot be restored to hardware.', { hint: 'Use device.simulate.restore.' });
        if (b.record.kind !== 'reference-package') fail('restore_needs_rom_mode', 'A full flash image can only be written in mask-ROM mode, which fBox cannot do over MIDI.', { hint: 'See device.recoveryGuide state "mask-rom": the external unbricker\'s `full-restore --image` writes it.' });
        if (!b.bytes) fail('backup_corrupt', 'The backup file is missing or unreadable.');
        return s.runFlash(s.target(undefined), 'device.restore', { ...i, packageBytes: b.bytes, expectedSha256: b.record.sha256, packageOrigin: 'external', packageLabel: `backup ${b.record.id} (${b.record.identity})` }, ctx);
      },
    }),
    defineTool({
      name: 'device.verifyBoot', family: 'device', version: '1.0.0', readOnly: true, permissions: ['device.read'], timeoutMs: 90_000,
      description: 'After a flash: identify the device again and compare with the expected identity (default: the last flashed package). Optional functional probe (one quiet MIDI note; silence is inconclusive, not a failure). fBox cannot hear or see the unit: sound, keys and display must be checked by the operator.',
      input: z.object({ ...Sim, ...Port, expectedIdentity: z.string().max(27).optional(), probe: z.boolean().default(false) }),
      handler: async (i) => {
        const t = s.target(i.sim);
        const v = await t.identify(i.midiInputId && i.midiOutputId ? { inputId: i.midiInputId, outputId: i.midiOutputId } : undefined);
        s.recordSeen(v);
        const last = s.lastFlash(t, v.identity);
        const expected = i.expectedIdentity ?? last?.packageIdentity ?? null;
        const identityMatches = !!expected && v.identity.identityText === expected;
        const stability = v.port && v.identity.identityText ? await t.stability(v.port, 3) : null;
        let probe: ProbeResult | null = null;
        if (i.probe && v.port && v.identity.loaderState === 'app') { try { probe = await t.probe(v.port); } catch { probe = null; } }
        const state = observe(v, { expectedIdentity: expected });
        return {
          simulated: t.simulated,
          verified: identityMatches && v.identity.loaderState === 'app' && !!stability && stability.replies === stability.attempts,
          expectedIdentity: expected, identity: v.identity.identityText, identityMatches, loaderState: v.identity.loaderState, stability,
          buildHash: v.identity.capability?.build ?? null,
          probe: probe ?? (i.probe ? { verdict: 'not-run', reason: t.simulated ? 'the simulated device has no audio or note path' : 'no port or not in app mode' } : null),
          state, nextStep: state === 'app-running' ? 'Check sound, keys, encoders and display on the device.' : recoveryGuide(state).title,
          notVerified: ['sound output', 'keys, encoders and display', 'user data'],
          midi: v.port ? { inputId: v.port.inputId, outputId: v.port.outputId, portName: v.port.name } : null, audioInputLabel: v.audioInputLabel,
        };
      },
    }),
    defineTool({
      name: 'device.recoveryGuide', family: 'device', version: '1.0.0', readOnly: true, permissions: ['device.read'], timeoutMs: 70_000,
      description: 'The recovery step for the device state that is observed now (or for a named state): what it means, what fBox does itself, what only the operator can do, which external tool is needed, and what not to do. Operator-controlled; nothing is written.',
      input: z.object({
        ...Sim,
        state: z.enum(['app-running', 'app-unexpected-firmware', 'update-loader', 'mask-rom', 'port-silent', 'nothing-on-usb', 'wrong-product', 'unknown-flash-part']).optional(),
        romDiskSeen: z.boolean().default(false).describe('You see a USB disk "WL82 UBOOT1.00" / USB id 4C4A:8057.'),
        expectedIdentity: z.string().max(27).optional(),
      }),
      handler: async (i) => {
        const t = s.target(i.sim);
        let state = i.state;
        let observed: ReturnType<typeof deviceSummary> | null = null;
        if (!state) {
          let v: DeviceView;
          try { v = await t.identify(); } catch (err) {
            if ((err as { error?: { code?: string } })?.error?.code === 'ambiguous_device') throw err;
            v = { simulated: t.simulated, identity: readDeviceIdentity({}), port: null, audioInputLabel: null, usb: null, matchingPorts: 0 };
          }
          observed = deviceSummary(v);
          state = observe(v, { romDiskSeen: i.romDiskSeen, expectedIdentity: i.expectedIdentity });
        }
        return { simulated: t.simulated, observed, step: recoveryGuide(state), romRecoveryInApp: { available: t.simulated ? false : s.romAvailable(), ...ROM_RECOVERY_FEASIBILITY }, document: 'docs/recovery.md' };
      },
    }),
    defineTool({
      name: 'device.extract', family: 'device', version: '1.0.0', permissions: ['device.read', 'fs.write'], timeoutMs: 20 * 60_000,
      // CR-B2: on a real device the ROM path runs JieLi's RAM loader on the chip: that is a device write (not a flash write).
      permissionsFor: (i) => (i.method === 'rom' && !i.sim ? ['device.write'] : []),
      description: 'Read the firmware out of a device. The SysEx update protocol has NO read-back (stock, FM1 Open, Felucca family), so the only full read is mask-ROM download mode through a native ROM transport: the whole 1 MiB flash is read twice, compared, hashed, analysed and stored with the backups. Answers rom_transport_unavailable when no transport is installed. method "paths" lists every read-back path with evidence.',
      input: z.object({ ...Sim, method: z.enum(['rom', 'paths']).default('rom'), label: z.string().max(80).default(''), allowUnknownFlashPart: z.boolean().default(false) }),
      summarize: (i) => (i.method === 'paths' ? 'List the ways firmware can be read from an FM-1' : i.sim ? `Read the whole flash of SIMULATED device ${i.sim} in mask-ROM mode and store it as a simulation backup` : 'Read the whole 1 MiB flash in mask-ROM download mode through the read-only ROM helper: uses the consent armed by device.rom.prepare to upload and RUN JieLi\'s RAM loader on the single USB 4C4A:8057 device (that identity is the chip family, not the FM-1), reads twice, compares, stores the image with the backups. Flash is not written. Power-cycle the unit afterwards.'),
      handler: async (i, ctx) => {
        const t = s.target(i.sim);
        if (i.method === 'paths') return { simulated: t.simulated, paths: READBACK_PATHS, romTransportAvailable: t.simulated ? true : s.romAvailable() };
        let image;
        try {
          image = await extractViaRom(t.romTransport(), { flashBytes: s.hw.flashBytes ?? undefined, allowUnknownFlashPart: i.allowUnknownFlashPart, onProgress: (f, m) => ctx.progress(f, m) });
        } catch (err) {
          if (err instanceof ExtractError) return fail(err.code, err.message, { hint: err.hint, retryable: err.code === 'read_mismatch' });
          throw err;
        }
        const record = s.createBackup(t, image.image, null, t.simulated ? 'simulation' : 'rom-extract', i.label);
        return {
          simulated: t.simulated, method: image.method, backupId: record.id, sha256: image.sha256, size: image.image.length, regionsRead: image.regionsRead, readsCompared: image.readsCompared,
          identity: { rom: image.rom, firmwareIdentity: null, note: 'Mask-ROM mode has no firmware identity; device.examine matches the image against known releases.' },
          analysis: { bootHeadValid: image.analysis.bootHeadValid, appValid: image.analysis.appValid, chipKey: image.analysis.chipKey, appAreaEnd: image.analysis.appAreaEnd, bootHeadSha256: image.analysis.bootHeadSha256, firmwareSha256: image.analysis.firmwareSha256 },
          storedUnder: 'app cache / backups (never in a project)',
          contains: 'This image contains the unit\'s user data and per-unit data. Do not share it.',
        };
      },
    }),
    defineTool({
      name: 'device.examine', family: 'device', version: '1.0.0', readOnly: true, permissions: ['fs.read'], timeoutMs: 5 * 60_000,
      description: 'Examine an extracted flash image or a backup: layout, validity, region hashes, and which known release it matches (published stock hashes, then sector-by-sector similarity against the packages on file and any given .fwsc). Hands the file to the firmware library / anatomy tools when they are registered.',
      input: z.object({ backupId: z.string().max(80).optional(), path: PathIn.optional(), compareWith: z.array(PathIn).max(12).default([]), inspectWithHub: z.boolean().default(true) })
        .refine((v) => (v.backupId === undefined) !== (v.path === undefined), { message: 'Give exactly one of backupId or path.' }),
      handler: async (i, ctx) => {
        let bytes: Uint8Array | null;
        let path: string;
        let scope: Pick<Target, 'simulated' | 'simId'> = { simulated: false, simId: null };
        if (i.backupId) {
          const b = s.backupBytes(i.backupId);
          bytes = b.bytes; path = join(b.dir, basename(b.record.file)); scope = b.target;
        } else {
          path = resolve(i.path!);
          try { bytes = statSync(path).size <= 4 * MAX_PACKAGE_BYTES ? new Uint8Array(readFileSync(path)) : null; } catch { bytes = null; }
        }
        if (!bytes) return fail('not_found', 'The image could not be read.');
        const isPackage = bytes.length !== 1048576 && analyzePackage(bytes).ok;
        const image = isPackage ? parseFwsc(bytes).flashRaw : bytes;
        const candidates = s.candidates(scope, i.compareWith);
        const ex = examineImage(image, candidates, s.hw.bootHeadEnd ?? 0x4000);
        // CR-B8: region map of a raw dump (profile first, third-party table for the rest), per-unit regions redacted to
        // name, range and hash; sector map against the best-matching package.
        const regionMap = !isPackage ? redactForReport(classifyDump(image, s.hw, ex.analysis)) : null;
        const bestCandidate = ex.best?.packageSha256 ? candidates.find((c) => c.sha256 === ex.best!.packageSha256) ?? null : null;
        const diff = bestCandidate ? sectorDiffMap(image, bestCandidate.flashRaw) : null;
        const handoff: Array<{ tool: string; registered: boolean; ok?: boolean; summary?: unknown; note?: string }> = [];
        if (isPackage && i.inspectWithHub) {
          const registered = registry.has('hub.inspectPackage');
          if (registered) {
            const r = await registry.invoke<Record<string, unknown>>('hub.inspectPackage', { path }, { source: ctx.source, signal: ctx.signal });
            handoff.push({ tool: 'hub.inspectPackage', registered, ok: r.ok, summary: r.ok ? { identity: r.data.identity, entries: Array.isArray(r.data.entries) ? r.data.entries.length : undefined } : r.error.message });
          } else handoff.push({ tool: 'hub.inspectPackage', registered });
        }
        handoff.push({ tool: 'hub.importLocal', registered: registry.has('hub.importLocal'), note: `To file it in the firmware library call hub.importLocal with path "${path}"${isPackage ? '' : ' and authorizedBackup: true'} (it writes to the library, so it is not done implicitly).` });
        handoff.push({ tool: 'anatomy.analyze', registered: registry.has('anatomy.analyze'), note: registry.has('anatomy.analyze') ? `Call anatomy.analyze on "${path}" for dissection.` : 'The anatomy analysis tool is not registered in this build.' });
        return {
          simulated: scope.simulated, kind: isPackage ? 'package (its flash image was examined)' : 'flash image', path,
          sha256: sha256Hex(bytes), size: bytes.length,
          analysis: { layoutRecognized: ex.analysis.layoutRecognized, bootHeadValid: ex.analysis.bootHeadValid, appValid: ex.analysis.appValid, chipKey: ex.analysis.chipKey, appAreaEnd: ex.analysis.appAreaEnd, bootHeadSha256: ex.analysis.bootHeadSha256, firmwareSha256: ex.analysis.firmwareSha256, warnings: ex.analysis.warnings.slice(0, 6) },
          regions: ex.analysis.regions.slice(0, 16),
          regionMap: regionMap?.map((r) => ({ name: r.name, start: r.start, end: r.end, kind: r.kind, perUnit: r.perUnit, shareable: r.shareable, source: r.source, sha256: r.sha256, erased: r.erased })) ?? null,
          sectorDiff: diff && bestCandidate ? { against: bestCandidate.name, ...diff, different: diff.different.slice(0, 64) } : null,
          bestMatch: ex.best, matches: ex.matches.slice(0, 8),
          verdict: ex.best
            ? `${ex.best.match === 'similar' ? `SIMILAR, not identified (${Math.round((ex.best.similarity ?? 0) * 100)}% of firmware sectors equal)` : ex.best.match}: ${ex.best.name} (${ex.best.identity}) — ${ex.best.detail}`
            : 'No known release matches. The firmware region hash is given above for manual comparison.',
          dataWarning: isPackage ? null : 'A raw dump contains this unit\'s user data and per-unit data (Bluetooth pairing, key_mac). It stays in the app cache; per-unit regions are shown as hashes only. Do not share the file.',
          handoff,
        };
      },
    }),

    // ---------------------------------------------------------------- simulation (rehearsal + tests)
    defineTool({
      name: 'device.simulate.create', family: 'device', version: '1.0.0', permissions: ['fs.write'],
      description: 'Create a SIMULATED FM-1 for rehearsal: an in-memory 1 MiB flash running synthetic firmware, speaking the same update protocol, with fault injection. Returns its id and synthetic packages with their hashes: installed / update / head-rewriting, and a cross-firmware library (x-stock-v15, x-stock-v16, x-felucca, x-skiff, x-fm1-open with its build id, x-other) to rehearse every route. Nothing here touches hardware.',
      input: z.object({
        variant: z.enum(['stock', 'fm1-open', 'felucca-family', 'skiff', 'other-firmware', 'other-product']).default('stock').describe('Firmware the simulated unit runs. skiff: Skiff on a port named "Felucca" (equal-head updater); other-firmware: an FM-1 firmware whose updater is undocumented.'),
        unitBootHead: z.enum(['v15', 'v16']).default('v15').describe('Which stock version\'s boot head the simulated unit carries (decides which stock package Skiff accepts).'),
        state: z.enum(['app', 'update-loader', 'rom', 'dead']).default('app'),
        flashPart: z.number().int().min(0).max(0xffffff).optional().describe('JEDEC id, e.g. 0xB36014.'),
        reportFlashId: z.boolean().default(false),
        identity: z.string().max(27).optional().describe('Override the identity text, e.g. "SMK-37 Pro_016".'),
        label: z.string().max(40).optional(),
        installedPath: PathIn.optional().describe('Install this real .fwsc on the simulator instead of the synthetic firmware.'),
        knownPaths: z.array(PathIn).max(8).default([]),
      }),
      summarize: () => 'Create a simulated FM-1 (no hardware involved)',
      handler: (i) => {
        const e = s.createSim({ ...i });
        return { simulated: true, sim: e.id, label: e.label, state: simStateView(e), packages: e.packages, modelAssumptions: SIM_MODEL_ASSUMPTIONS, note: 'SIMULATION: results from this device say nothing about hardware.' };
      },
    }),
    defineTool({
      name: 'device.simulate.list', family: 'device', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Simulated devices that exist in this session.',
      input: z.object({}),
      handler: () => ({ simulated: true, sims: s.listSims().map((e) => ({ sim: e.id, label: e.label, createdAt: e.createdAt, ...simStateView(e) })) }),
    }),
    defineTool({
      name: 'device.simulate.state', family: 'device', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Ground truth of a simulated device (mode, flash validity, update record, events) — what a real unit would not tell you.',
      input: z.object({ sim: SimId }),
      handler: (i) => { const e = s.sim(i.sim); return { simulated: true, sim: e.id, packages: e.packages, ...simStateView(e), events: e.sim.state().events.slice(-15) }; },
    }),
    defineTool({
      name: 'device.simulate.fault', family: 'device', version: '1.0.0', permissions: [],
      description: 'Arm faults on a simulated device for the next flash: unplug at byte N, corrupt a block, stall, reject a checksum, power loss in the write stage, loader or firmware not coming back, wrong identity afterwards.',
      input: z.object({
        sim: SimId,
        unplugAtByte: z.object({ stage: z.union([z.literal(1), z.literal(2)]), bytes: z.number().int().min(1) }).optional(),
        corruptBlock: z.object({ stage: z.union([z.literal(1), z.literal(2)]), index: z.number().int().min(0), how: z.enum(['frame', 'payload']) }).optional(),
        stallAfterRequests: z.object({ stage: z.union([z.literal(1), z.literal(2)]), requests: z.number().int().min(0) }).optional(),
        rejectChecksum: z.object({ stage: z.union([z.literal(1), z.literal(2)]), index: z.number().int().min(0) }).optional(),
        powerLossAtSector: z.object({ index: z.number().int().min(0), recordSurvives: z.boolean().optional() }).optional(),
        loaderNeverAppears: z.boolean().optional(), appNeverReturns: z.boolean().optional(), identityAfterFlash: z.string().max(27).optional(),
      }),
      handler: (i) => { const { sim, ...faults } = i; const e = s.sim(sim); e.sim.setFaults(faults); return { simulated: true, sim, faults }; },
    }),
    defineTool({
      name: 'device.simulate.power', family: 'device', version: '1.0.0', permissions: [],
      description: 'Operate a simulated device: power-cycle it, pull or plug its USB cable, or send it the soft key into mask-ROM mode.',
      input: z.object({ sim: SimId, action: z.enum(['power-cycle', 'unplug', 'plug', 'soft-key-rom']) }),
      handler: (i) => {
        const e = s.sim(i.sim);
        if (i.action === 'power-cycle') e.sim.powerCycle(e.clock.now);
        else if (i.action === 'unplug') e.sim.unplugCable();
        else if (i.action === 'plug') e.sim.plugCable();
        else e.sim.receive(Uint8Array.from([0xf0, 0x22, 0x24, 0x35, 0x7d, 0xf7]), e.clock.now);
        for (let k = 0; k < 400; k++) { e.clock.now += 100; e.sim.tick(e.clock.now); }
        return { simulated: true, sim: e.id, action: i.action, ...simStateView(e) };
      },
    }),
    defineTool({
      name: 'device.simulate.flash', family: 'device', version: '1.0.0', permissions: ['device.read', 'fs.read'], timeoutMs: 10 * 60_000,
      description: 'Rehearsal: flash a package onto a SIMULATED device through the same gates and the same engine as device.flash. The result and the evidence file are marked as simulation; it is never a hardware flash and needs no flash approval — unless rehearseApproval is set, which makes the call carry the `flash` permission so the operator approval path is rehearsed too.',
      input: z.object({
        sim: SimId, ...PackageInput, packagePath: PathIn, expectedSha256: Sha, expectDeviceIdentity: z.string().min(1).max(27),
        rehearseApproval: z.boolean().default(false).describe('Ask for the same per-call flash approval as device.flash (the one-click dialog rehearses its approval path this way).'),
      }),
      // A rehearsal of the approval path goes through the real policy: `flash` = always ask (and denied to extensions).
      permissionsFor: (i) => (i.rehearseApproval ? ['flash'] : []),
      summarize: (i) => `SIMULATION: flash ${basename(i.packagePath)} onto simulated device ${i.sim} (no hardware involved)`,
      handler: (i, ctx) => s.runFlash(s.target(i.sim), 'device.simulate.flash', { ...i, packageLabel: basename(i.packagePath) }, ctx),
    }),
    defineTool({
      name: 'device.simulate.restore', family: 'device', version: '1.0.0', permissions: ['device.read', 'fs.read'], timeoutMs: 10 * 60_000,
      description: 'Rehearsal: restore a simulation backup onto a SIMULATED device (same gates and engine as device.restore). Never a hardware flash.',
      input: z.object({ sim: SimId, backupId: z.string().max(80), expectDeviceIdentity: z.string().min(1).max(27), mode: z.enum(['app-only', 'full-restore']).default('app-only'), fullRestoreConfirmation: z.string().max(120).optional(), acknowledge: Ack }),
      summarize: (i) => `SIMULATION: restore backup ${i.backupId} onto simulated device ${i.sim} (no hardware involved)`,
      handler: (i, ctx) => {
        const b = s.backupBytes(i.backupId);
        if (!b.record.simulated || b.target.simId !== i.sim) fail('invalid_backup', 'That backup does not belong to this simulated device.');
        if (b.record.kind !== 'reference-package' || !b.bytes) fail('invalid_backup', 'Only a readable reference package can be restored over the update protocol.');
        return s.runFlash(s.target(i.sim), 'device.simulate.restore', { ...i, packageBytes: b.bytes, expectedSha256: b.record.sha256, packageOrigin: 'external', packageLabel: `backup ${b.record.id}` }, ctx);
      },
    }),
    defineTool({
      name: 'device.simulate.destroy', family: 'device', version: '1.0.0', permissions: [],
      description: 'Remove a simulated device and its simulation backups.',
      input: z.object({ sim: SimId }),
      handler: (i) => { s.sim(i.sim); s.destroySim(i.sim); return { simulated: true, sim: i.sim, destroyed: true }; },
    }),
  ], '@fm1box/bridge');
  return s;
}

function simStateView(e: SimEntry) {
  const st = e.sim.state();
  return { mode: st.mode, cable: st.cable, identity: st.identity, variant: st.variant, portName: st.portName, usb: st.usb, bootHeadValid: st.bootHeadValid, appValid: st.appValid, updateRecord: st.updateRecord, sectorsWritten: st.sectorsWritten, lastRefusal: st.lastRefusal };
}

export { analyzeImage };
