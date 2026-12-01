/**
 * Tool layer: approvals, gates at the point of flashing, evidence, backups, extraction, simulation separation.
 *
 * "Hardware" in this file is the REAL hardware code path (tool -> renderer service -> Web MIDI driver -> engine)
 * talking to a fake MIDIAccess backed by the simulated device. It proves the plumbing and the refusals; it is
 * not evidence about a physical FM-1.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildFwsc } from '@fm1box/hub';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolRegistry, fail, type ApprovalRequest, type HostServices, type ToolResult } from '@fm1box/tools';
import { SimulatedFm1, buildSyntheticFlash, buildSyntheticLoader, describeMessage, sha256Hex, type RomTransport, type SimulatedFm1Options } from './index';
import { registerBridgeTools, type BridgeDeps } from './node';
import { createBridgeRendererServices } from './renderer';
import { simMidiAccess, type SimMidiAccess } from './testkit';

// Test-only packages with realistic identities (the synthetic builder insists on a "SIM" marker for anything
// the app itself creates). They contain filler, not firmware.
function fakeFirmware(identity: string, seed: number, loader: 'felucca-family' | 'vendor-like' = 'felucca-family', bootSeed = 0x51): Uint8Array {
  return buildFwsc({ flash: buildSyntheticFlash({ identity, seed, bootSeed, flashBytes: 0x10000, layout: 'stock' }), ota: buildSyntheticLoader(loader, seed), identity });
}
const FW918 = fakeFirmware('FM-1_918', 18);
const FW919 = fakeFirmware('FM-1_919', 19);
const FW917_HEAD = fakeFirmware('FM-1_917', 17, 'vendor-like', 77);

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 3 }); });

interface Rig {
  registry: ToolRegistry;
  host: HostServices;
  root: string;
  projectDir: string;
  approvals: ApprovalRequest[];
  approve: { value: boolean };
  sim: SimulatedFm1;
  access: SimMidiAccess;
  call<T = any>(name: string, input?: unknown, source?: 'user' | 'agent'): Promise<ToolResult<T>>;
  ok<T = any>(name: string, input?: unknown, source?: 'user' | 'agent'): Promise<T>;
  write(name: string, bytes: Uint8Array): string;
  stop(): void;
}

function makeRig(simOpts: Partial<SimulatedFm1Options> = {}, deps: BridgeDeps = {}, o: { operator?: boolean; cacheInProject?: boolean } = {}): Rig {
  const root = mkdtempSync(join(tmpdir(), 'fm1box-bridge-'));
  roots.push(root);
  const projectDir = join(root, 'project');
  mkdirSync(projectDir, { recursive: true });
  const sim = new SimulatedFm1({ installed: FW918, variant: 'felucca-family', knownFirmware: [{ fwsc: FW919 }, { fwsc: FW917_HEAD }], rebootMs: 40, readTryMs: 300, ...simOpts });
  const access = simMidiAccess(sim);
  const services = createBridgeRendererServices({
    midiAccess: async () => access,
    enumerateMedia: async () => [{ kind: 'audioinput', label: 'FM-1 Audio', deviceId: 'aud-1' }, { kind: 'audioinput', label: 'Webcam microphone', deviceId: 'aud-2' }],
    tickMs: 5, scanMs: 30, timeouts: { identityMs: 250, capabilityMs: 40, gapMs: 5 }, engineTiming: { stage1IdleMs: 1500 },
  });
  const host = {
    getStore: () => ({}) as never,
    requireStore: () => ({}) as never,
    requireProject: () => ({}) as never,
    requireProjectDir: () => projectDir,
    resolveInProject: (rel: string) => join(projectDir, rel),
    apply: () => fail('unsupported', 'not used'),
    userDataDir: root,
    cacheDir: (name: string) => { const d = o.cacheInProject ? join(projectDir, '.cache', name) : join(root, 'cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: join(root, 'resources'),
    fetch: async () => { throw new Error('no network in tests'); },
    isOffline: () => true,
    callRenderer: async (service: string, payload?: unknown) => {
      const handler = (services as Record<string, (p: unknown) => Promise<unknown>>)[service];
      if (!handler) fail('renderer_service_unavailable', `no service ${service}`);
      return handler(payload) as never;
    },
    emit: () => undefined,
    log: () => undefined,
  } as unknown as HostServices;
  const approvals: ApprovalRequest[] = [];
  const approve = { value: true };
  const registry = new ToolRegistry({
    policy: new DefaultPolicy(() => DEFAULT_POLICY_SETTINGS),
    requestApproval: o.operator === false ? undefined : async (req) => { approvals.push(req); return approve.value; },
  });
  registerBridgeTools(registry, host, deps);
  const call = <T,>(name: string, input: unknown = {}, source: 'user' | 'agent' = 'user') => registry.invoke<T>(name, input, { source });
  return {
    registry, host, root, projectDir, approvals, approve, sim, access, call,
    ok: async <T,>(name: string, input: unknown = {}, source: 'user' | 'agent' = 'user') => {
      const r = await call<T>(name, input, source);
      if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
      return r.data;
    },
    write: (name, bytes) => { const p = join(root, name); writeFileSync(p, bytes); return p; },
    stop: () => access.stop(),
  };
}

let rig: Rig;
beforeEach(() => { rig = makeRig(); });
afterEach(() => rig.stop());

const ACK = { power: true, romFallback: true };
const upgrades = (sent: Uint8Array[]) => sent.filter((b) => describeMessage(b).kind === 'enter-update').length;
const onlyIdentityQueries = (sent: Uint8Array[]) => sent.every((b) => { const d = describeMessage(b); return d.kind === 'frame' && (d.commandName === 'identity' || d.commandName === 'capability'); });
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

async function backedUp(r: Rig): Promise<{ pkg: string; flashInput: Record<string, unknown> }> {
  await r.ok('device.backup', { path: r.write('installed.fwsc', FW918), label: 'bench unit' });
  const pkg = r.write('update.fwsc', FW919);
  return { pkg, flashInput: { packagePath: pkg, expectedSha256: sha256Hex(FW919), expectDeviceIdentity: 'FM-1_918', packageOrigin: 'external', acknowledge: ACK } };
}

describe('registration', () => {
  it('registers the device tools; only flash and restore carry the flash permission', () => {
    const tools = rig.registry.list({ family: 'device' });
    expect(tools.map((t) => t.name)).toEqual([
      'device.backup', 'device.examine', 'device.extract', 'device.flash', 'device.identify', 'device.listBackups', 'device.preflight', 'device.recoveryGuide',
      'device.restore', 'device.scan', 'device.simulate.create', 'device.simulate.destroy', 'device.simulate.fault', 'device.simulate.flash', 'device.simulate.list',
      'device.simulate.power', 'device.simulate.restore', 'device.simulate.state', 'device.status', 'device.verifyBackup', 'device.verifyBoot',
    ]);
    expect(tools.filter((t) => t.permissions.includes('flash')).map((t) => t.name)).toEqual(['device.flash', 'device.restore']);
    expect(tools.filter((t) => t.name.startsWith('device.simulate.')).every((t) => !t.permissions.includes('flash') && !t.permissions.includes('device.write'))).toBe(true);
  });
});

describe('scan / identify / status (hardware code path over a fake MIDI device)', () => {
  it('reports identity, MIDI port ids and the matching audio input', async () => {
    const scan = await rig.ok('device.scan');
    expect(scan).toMatchObject({ simulated: false, sysex: true });
    expect(scan.candidates).toHaveLength(1);
    expect(scan.candidates[0]).toMatchObject({ portName: 'FM-1 Midi' });
    expect(scan.audioInputs.map((a: { label: string }) => a.label)).toContain('FM-1 Audio');
    expect(rig.access.sent).toHaveLength(0); // a scan sends nothing

    const id = await rig.ok('device.identify');
    expect(id).toMatchObject({ simulated: false, identity: 'FM-1_918', product: 'FM-1', firmwareFamily: 'felucca-family', loaderState: 'app', confidence: 'high', state: 'app-running', audioInputLabel: 'FM-1 Audio' });
    expect(id.midi).toMatchObject({ inputId: scan.candidates[0].midiInputId, outputId: scan.candidates[0].midiOutputId, portName: 'FM-1 Midi' });
    expect(onlyIdentityQueries(rig.access.sent)).toBe(true);

    const status = await rig.ok('device.status');
    expect(status).toMatchObject({ stability: { attempts: 3, replies: 3, identical: true }, backups: { count: 0, newest: null }, romTransportAvailable: false });
    expect(status.hardwareValidation).toMatch(/NOT validated on hardware/);
  });

  it('sends only command 0x11 to firmware that is not FM1 Open, and returns the wire log as evidence', async () => {
    const id = await rig.ok('device.identify');
    expect(rig.access.sent.length).toBeGreaterThan(0);
    for (const b of rig.access.sent) expect(describeMessage(b)).toMatchObject({ kind: 'frame', commandName: 'identity' });
    const tx = id.wire.filter((w: { dir: string }) => w.dir === 'tx');
    expect(tx.length).toBe(rig.access.sent.length);
    expect(tx.every((w: { summary: string }) => /^identity/.test(w.summary))).toBe(true);
    expect(id.wire.some((w: { dir: string; summary: string }) => w.dir === 'rx' && /FM-1_918/.test(w.summary))).toBe(true);
  });

  it('FM1 Open (and only FM1 Open) is also asked for its capability block', async () => {
    const open = makeRig({ variant: 'fm1-open', installed: fakeFirmware('FM-1_8000014', 14), buildId: '14'.repeat(32), knownFirmware: [] });
    try {
      const id = await open.ok('device.identify');
      expect(id.firmwareFamily).toBe('fm1-open');
      expect(open.access.sent.map((b) => describeMessage(b).commandName)).toContain('capability');
    } finally { open.stop(); }
  });
});

describe('backups', () => {
  it('are verified, keyed by device identity, stored in the app cache and never in the project directory', async () => {
    const b = await rig.ok('device.backup', { path: rig.write('installed.fwsc', FW918), label: 'bench unit' });
    expect(b).toMatchObject({ simulated: false, kind: 'reference-package', identity: 'FM-1_918', deviceKey: 'FM-1__felucca-family__FM-1_918', matchesDeviceIdentity: true, sha256: sha256Hex(FW918) });
    expect(b.doesNotPreserve.join(' ')).toMatch(/user patches, projects, samples and settings/);
    const dir = join(rig.root, 'cache', 'backups', 'devices', b.deviceKey, b.id);
    expect(existsSync(join(dir, 'package.fwsc')) && existsSync(join(dir, 'backup.json'))).toBe(true);
    expect(walk(rig.projectDir)).toEqual([]);

    const list = await rig.ok('device.listBackups');
    expect(list.backups).toHaveLength(1);
    expect(await rig.ok('device.verifyBackup', { id: b.id })).toMatchObject({ ok: true, hashOk: true, parseOk: true });

    // a backup of a different firmware is accepted but flagged
    const other = await rig.ok('device.backup', { path: rig.write('other.fwsc', FW919) });
    expect(other.matchesDeviceIdentity).toBe(false);
    expect(other.warning).toMatch(/not what is on the device now/);

    // garbage is refused
    expect((await rig.call('device.backup', { path: rig.write('junk.bin', new Uint8Array(5000).fill(3)) })).ok).toBe(false);

    // corruption is detected on re-verification
    const file = join(dir, 'package.fwsc');
    const bytes = readFileSync(file); bytes[9000]! ^= 0xff; writeFileSync(file, bytes);
    const v = await rig.ok('device.verifyBackup', { id: b.id });
    expect(v).toMatchObject({ ok: false, hashOk: false });
    expect(v.problem).toMatch(/SHA-256/);
  });

  it('refuse to be created when the cache resolves inside the open project', async () => {
    const r = makeRig({}, {}, { cacheInProject: true });
    try {
      const res = await r.call('device.backup', { path: r.write('installed.fwsc', FW918) });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('backup_location_unsafe');
      expect(walk(r.projectDir).filter((f) => /backups/.test(f))).toEqual([]);
    } finally { r.stop(); }
  });
});

describe('device.preflight', () => {
  it('returns the gate table and says what will be overwritten and what is not preserved', async () => {
    const { pkg } = await backedUp(rig);
    const p = await rig.ok('device.preflight', { packagePath: pkg, expectedSha256: sha256Hex(FW919), packageOrigin: 'external', acknowledge: ACK });
    expect(p).toMatchObject({ simulated: false, allowed: true, refusal: null });
    expect(p.checks.map((c: { id: string }) => c.id)).toEqual(['device.identity', 'device.hardware', 'package.valid', 'package.sha256', 'package.chip', 'package.target', 'layout.fits', 'layout.protected', 'layout.user-data', 'budget', 'connection.stable', 'backup.known-good', 'recovery.path', 'power']);
    expect(p.package).toMatchObject({ identity: 'FM-1_919', loaderKind: 'felucca-family' });
    expect(p.overwrites.join(' ')).toMatch(/0x04000/);
    expect(p.notPreserved.join(' ')).toMatch(/NOT part of any backup fBox can make over MIDI/);
    expect(upgrades(rig.access.sent)).toBe(0);

    const none = await rig.ok('device.preflight', { packagePath: pkg, acknowledge: { power: false, romFallback: false } });
    expect(none.allowed).toBe(false);
    expect(none.checks.filter((c: { status: string; blocking: boolean }) => c.blocking && c.status === 'unknown').map((c: { id: string }) => c.id)).toEqual(['package.sha256', 'budget', 'recovery.path', 'power']);
  });
});

describe('device.flash — approval', () => {
  it('asks the operator once per call, and a denial aborts before a single byte is sent', async () => {
    const { flashInput } = await backedUp(rig);
    rig.access.sent.length = 0;
    rig.approve.value = false;
    const denied = await rig.call('device.flash', flashInput);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('not_approved');
    expect(rig.approvals).toHaveLength(1);
    expect(rig.approvals[0]!.permissions).toEqual(['flash', 'device.write']);
    expect(rig.access.sent).toHaveLength(0); // not even an identity query: the handler never ran
    expect(rig.sim.state().sectorsErased).toBe(0);
    // the approval prompt spells out the device, the package, its hash and what is overwritten
    const summary = rig.approvals[0]!.summary;
    expect(summary).toMatch(/FLASH the physical FM-1 that answers "FM-1_918"/);
    expect(summary).toContain(`FM-1_919, ${FW919.length} bytes, SHA-256 ${sha256Hex(FW919)}`);
    expect(summary).toMatch(/OVERWRITES flash 0x04000/);
    expect(summary).toMatch(/NOT PRESERVED: user patches/);
    expect(summary).toMatch(/one attempt, no automatic retry/);

    // asking again asks again: nothing was cached
    await rig.call('device.flash', flashInput);
    expect(rig.approvals).toHaveLength(2);
  });

  it('the agent can never flash without the operator: no operator present = refused, and its approval is per call', async () => {
    const r = makeRig({}, {}, { operator: false });
    try {
      const input = (await backedUp(r)).flashInput;
      r.access.sent.length = 0;
      for (const source of ['agent', 'user'] as const) {
        const res = await r.call('device.flash', input, source);
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.error.code).toBe('not_approved');
      }
      const restore = await r.call('device.restore', { backupId: 'bk_x', expectDeviceIdentity: 'FM-1_918', acknowledge: ACK }, 'agent');
      if (!restore.ok) expect(restore.error.code).toBe('not_approved');
      expect(r.access.sent).toHaveLength(0);
    } finally { r.stop(); }
    // with an operator, the agent's call still goes through the operator, every time
    const { flashInput } = await backedUp(rig);
    rig.approve.value = false;
    await rig.call('device.flash', flashInput, 'agent');
    await rig.call('device.flash', flashInput, 'agent');
    expect(rig.approvals.map((a) => a.source)).toEqual(['agent', 'agent']);
  });
});

describe('device.flash — gates at the point of writing', () => {
  const refused = async (r: Rig, input: Record<string, unknown>, code: string, says: RegExp) => {
    r.access.sent.length = 0;
    const res = await r.call('device.flash', input);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe(code);
    expect(res.error.message).toMatch(says);
    expect(res.error.retryable).toBe(false);
    // refused after approval, before any update byte: only read-only identity traffic, nothing erased
    expect(upgrades(r.access.sent)).toBe(0);
    expect(onlyIdentityQueries(r.access.sent)).toBe(true);
    expect(r.sim.state().sectorsErased).toBe(0);
    const evidence = (res.error.details as { evidencePath: string }).evidencePath;
    const doc = JSON.parse(readFileSync(evidence, 'utf8'));
    expect(doc).toMatchObject({ SIMULATION: false, outcome: 'refused', tool: 'device.flash' });
    expect(doc.refusal.code).toBe(code);
  };

  it('missing backup', async () => {
    const pkg = rig.write('update.fwsc', FW919);
    await refused(rig, { packagePath: pkg, expectedSha256: sha256Hex(FW919), expectDeviceIdentity: 'FM-1_918', packageOrigin: 'external', acknowledge: ACK }, 'backup_missing', /No backup exists/);
  });
  it('corrupt backup', async () => {
    const { flashInput } = await backedUp(rig);
    const dir = join(rig.root, 'cache', 'backups', 'devices', 'FM-1__felucca-family__FM-1_918');
    const file = join(dir, readdirSync(dir)[0]!, 'package.fwsc');
    const bytes = readFileSync(file); bytes[12000]! ^= 1; writeFileSync(file, bytes);
    await refused(rig, flashInput, 'backup_corrupt', /corrupt or unreadable/);
  });
  it('invalid package', async () => {
    const { flashInput } = await backedUp(rig);
    const bad = FW919.slice(); bad[20000]! ^= 0x40;
    await refused(rig, { ...flashInput, packagePath: rig.write('bad.fwsc', bad), expectedSha256: sha256Hex(bad) }, 'invalid_package', /Invalid package \(bad_entry_crc\)/);
    await refused(rig, { ...flashInput, packagePath: join(rig.root, 'does-not-exist.fwsc') }, 'invalid_package', /could not be read/);
  });
  it('hash differs from the approved one', async () => {
    const { flashInput } = await backedUp(rig);
    await refused(rig, { ...flashInput, expectedSha256: 'ab'.repeat(32) }, 'hash_mismatch', /SHA-256 mismatch/);
  });
  it('over budget', async () => {
    const r = makeRig({}, { budgetVerdict: async () => ({ verdict: 'over', detail: 'App flash is over budget: 470000 of 453921 bytes.' }) });
    try {
      const { flashInput } = await backedUp(r);
      await refused(r, { ...flashInput, packageOrigin: 'project-build' }, 'over_budget', /Over budget: App flash is over budget/);
    } finally { r.stop(); }
  });
  it('a package inside the project is always a project build: "external" cannot dodge the budget gate', async () => {
    const { flashInput } = await backedUp(rig);
    const inProject = join(rig.projectDir, 'build.fwsc');
    writeFileSync(inProject, FW919);
    await refused(rig, { ...flashInput, packagePath: inProject, packageOrigin: 'external' }, 'not_verified', /budget engine is not available/);
  });
  it('wrong hardware', async () => {
    const r = makeRig({ variant: 'other-product', identity: 'SMK-37 Pro_016', portName: 'USB-Midi' });
    try {
      const pkg = r.write('update.fwsc', FW919);
      await refused(r, { packagePath: pkg, expectedSha256: sha256Hex(FW919), expectDeviceIdentity: 'SMK-37 Pro_016', packageOrigin: 'external', acknowledge: ACK }, 'wrong_hardware', /Wrong hardware: the device identifies as "SMK-37 Pro"/);
    } finally { r.stop(); }
  });
  it('the device is not the one the approval named', async () => {
    const { flashInput } = await backedUp(rig);
    await refused(rig, { ...flashInput, expectDeviceIdentity: 'FM-1_015' }, 'device_changed', /approval was for a device answering "FM-1_015"/);
  });
  it('protected region: a boot-head-rewriting package is refused in app-only mode, and for the agent in any mode', async () => {
    const { flashInput } = await backedUp(rig);
    const head = { ...flashInput, packagePath: rig.write('head.fwsc', FW917_HEAD), expectedSha256: sha256Hex(FW917_HEAD) };
    // FM-1_917 over FM-1_918 is the same firmware line, so only the protected-region gate is in the way
    await refused(rig, head, 'protected_region', /Protected-region write refused/);
    rig.access.sent.length = 0;
    const agent = await rig.call('device.flash', { ...head, mode: 'full-restore', fullRestoreConfirmation: 'OVERWRITE BOOT HEAD ON FM-1_918' }, 'agent');
    if (!agent.ok) expect(agent.error.message).toMatch(/only be started by the operator/);
    expect(agent.ok).toBe(false);
    expect(upgrades(rig.access.sent)).toBe(0);
  });
  it('synthetic simulation packages never reach hardware', async () => {
    const sim = await rig.ok('device.simulate.create', { variant: 'stock' });
    const { flashInput } = await backedUp(rig);
    await refused(rig, { ...flashInput, packagePath: sim.packages.update.path, expectedSha256: sha256Hex(new Uint8Array(readFileSync(sim.packages.update.path))) }, 'invalid_package', /synthetic simulation package/);
  });
});

describe('device.flash — one attempt, evidence, no retry', () => {
  it('flashes through verify and write stages, re-identifies, records evidence; the next flash needs a new backup and a new approval', async () => {
    const { flashInput } = await backedUp(rig);
    rig.access.sent.length = 0;
    const r = await rig.ok('device.flash', flashInput);
    expect(rig.approvals).toHaveLength(1);
    expect(r).toMatchObject({ simulated: false, hardwareFlash: true, ok: true, flashedAndReidentified: true, automaticRetries: 0, failure: null, destructiveWriteStarted: true });
    expect(r.device).toMatchObject({ before: 'FM-1_918', after: 'FM-1_919', loaderSeen: 'ota-FM-1_900' });
    expect(r.summary).toMatch(/NOT verified — run device.verifyBoot/);
    expect(upgrades(rig.access.sent)).toBe(2);
    expect(rig.sim.state()).toMatchObject({ mode: 'app', identity: 'FM-1_919', appValid: true });

    const doc = JSON.parse(readFileSync(r.evidencePath, 'utf8'));
    expect(r.evidencePath).toContain(join('flash-evidence', 'hardware'));
    expect(doc).toMatchObject({ SIMULATION: false, outcome: 'flashed-and-reidentified', automaticRetries: 0, tool: 'device.flash', source: 'user' });
    expect(doc.steps.map((s: { step: string }) => s.step)).toEqual(['start', 'pre-flight', 'plan', 'engine', 'engine-finished', 'post-identify']);
    expect(doc.gates.every((g: { status: string; blocking: boolean }) => !g.blocking || g.status === 'pass')).toBe(true);
    expect(doc.result.log.length).toBeGreaterThan(100);
    expect(doc.notVerified).toEqual(expect.arrayContaining(['sound output']));
    expect(doc.hardwareValidation).toMatch(/NOT validated on hardware/);

    const boot = await rig.ok('device.verifyBoot', { probe: true });
    expect(boot).toMatchObject({ simulated: false, verified: true, identityMatches: true, expectedIdentity: 'FM-1_919', state: 'app-running', probe: { verdict: 'inconclusive' } });
    expect(boot.notVerified).toContain('sound output');

    // flashing back needs its own approval, and the old backup no longer counts (there is none for FM-1_919)
    const back = await rig.call('device.flash', { ...flashInput, packagePath: rig.write('old.fwsc', FW918), expectedSha256: sha256Hex(FW918), expectDeviceIdentity: 'FM-1_919' });
    expect(rig.approvals).toHaveLength(2);
    expect(back.ok).toBe(false);
    if (!back.ok) expect(back.error.code).toBe('backup_missing');
  }, 30_000);

  it('a backup older than the last successful flash of that identity is stale', async () => {
    const { flashInput } = await backedUp(rig);
    await rig.ok('device.flash', flashInput); // device is now FM-1_919
    await rig.ok('device.backup', { path: rig.write('now.fwsc', FW919) });
    await rig.ok('device.flash', { ...flashInput, packagePath: rig.write('old.fwsc', FW918), expectedSha256: sha256Hex(FW918), expectDeviceIdentity: 'FM-1_919' }); // back on FM-1_918
    expect(rig.sim.state().identity).toBe('FM-1_918');
    // the FM-1_918 backup from the start predates this flash
    const again = await rig.call('device.flash', flashInput);
    expect(again.ok).toBe(false);
    if (!again.ok) { expect(again.error.code).toBe('backup_stale'); expect(again.error.message).toMatch(/before the last successful flash/); }
    expect(rig.approvals).toHaveLength(3);
  }, 40_000);

  it('a failure stops the attempt: classified, next step named, no second upgrade command', async () => {
    const { flashInput } = await backedUp(rig);
    rig.sim.setFaults({ stallAfterRequests: { stage: 1, requests: 3 } });
    rig.access.sent.length = 0;
    const r = await rig.ok('device.flash', flashInput);
    expect(r).toMatchObject({ ok: false, hardwareFlash: true, flashedAndReidentified: false, automaticRetries: 0, destructiveWriteStarted: false });
    expect(r.failure).toMatchObject({ kind: 'timeout', stage: 1, likelyDeviceState: 'app-running-staging-discarded', recoveryState: 'app-running' });
    expect(r.failure.nextStep).toMatch(/new attempt needs a new approval/);
    expect(upgrades(rig.access.sent)).toBe(1);
    expect(rig.approvals).toHaveLength(1);
    expect(JSON.parse(readFileSync(r.evidencePath, 'utf8'))).toMatchObject({ outcome: 'failed', automaticRetries: 0 });
    expect(rig.sim.state()).toMatchObject({ sectorsErased: 0, identity: 'FM-1_918' });
  }, 30_000);
});

describe('device.restore', () => {
  it('is its own tool call with its own approval and the same gates', async () => {
    const { flashInput } = await backedUp(rig);
    await rig.ok('device.flash', flashInput); // now FM-1_919
    const list = await rig.ok('device.listBackups');
    const old = list.backups.find((b: { identity: string }) => b.identity === 'FM-1_918');
    // same gates: no backup of the current firmware yet
    const refused = await rig.call('device.restore', { backupId: old.id, expectDeviceIdentity: 'FM-1_919', acknowledge: ACK });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe('backup_missing');
    expect(rig.approvals.map((a) => a.tool)).toEqual(['device.flash', 'device.restore']);
    expect(rig.approvals[1]!.summary).toMatch(/RESTORE the physical FM-1 that answers "FM-1_919".*FM-1_918/);

    await rig.ok('device.backup', { path: rig.write('now.fwsc', FW919) });
    const r = await rig.ok('device.restore', { backupId: old.id, expectDeviceIdentity: 'FM-1_919', acknowledge: ACK });
    expect(r).toMatchObject({ ok: true, hardwareFlash: true, flashedAndReidentified: true });
    expect(rig.approvals).toHaveLength(3);
    expect(rig.sim.state().identity).toBe('FM-1_918');
    expect(r.evidencePath).toMatch(/device-restore/);
  }, 40_000);
});

describe('simulation is never a hardware flash', () => {
  it('rehearses flash -> verify -> boot check without any approval and marks everything as simulation', async () => {
    const made = await rig.ok('device.simulate.create', { variant: 'stock', label: 'rehearsal' });
    expect(made).toMatchObject({ simulated: true });
    expect(made.note).toMatch(/SIMULATION/);
    const sim = made.sim as string;
    expect(await rig.ok('device.identify', { sim })).toMatchObject({ simulated: true, identity: 'FM-1_SIM015', state: 'app-running' });
    await rig.ok('device.backup', { sim, path: made.packages.installed.path });
    const input = { sim, packagePath: made.packages.update.path, expectedSha256: made.packages.update.sha256, expectDeviceIdentity: 'FM-1_SIM015', packageOrigin: 'external', acknowledge: ACK };
    expect(await rig.ok('device.preflight', input)).toMatchObject({ simulated: true, allowed: true });
    const hardwareBytesBefore = rig.access.sent.length;
    const r = await rig.ok('device.simulate.flash', input);
    expect(r).toMatchObject({ simulated: true, hardwareFlash: false, ok: true, flashedAndReidentified: true });
    expect(r.summary).toMatch(/^SIMULATION ONLY/);
    expect(rig.approvals).toHaveLength(0); // no flash permission, no approval
    expect(rig.access.sent.length).toBe(hardwareBytesBefore); // the real MIDI path was not touched
    const doc = JSON.parse(readFileSync(r.evidencePath, 'utf8'));
    expect(r.evidencePath).toContain(join('flash-evidence', 'simulated'));
    expect(doc).toMatchObject({ SIMULATION: true, kind: 'SIMULATED flash — no hardware was involved' });
    expect(doc.result.simulated).toBe(true);
    expect(await rig.ok('device.verifyBoot', { sim })).toMatchObject({ simulated: true, verified: true, identity: 'FM-1_SIM016' });
    // simulation state is separate: the hardware device has no backup and no flash history from this
    expect((await rig.ok('device.listBackups')).backups).toHaveLength(0);
    expect((await rig.ok('device.status')).lastSuccessfulFlash).toBeNull();
    expect(existsSync(join(rig.root, 'cache', 'flash-evidence', 'hardware'))).toBe(false);
    // a simulation backup cannot be restored to hardware, and device.flash has no "sim" parameter at all
    const simBackup = (await rig.ok('device.listBackups', { sim })).backups[0];
    const res = await rig.call('device.restore', { backupId: simBackup.id, expectDeviceIdentity: 'FM-1_918', acknowledge: ACK });
    if (!res.ok) expect(res.error.message).toMatch(/simulation backup/);
    expect(res.ok).toBe(false);
    expect(walk(rig.projectDir)).toEqual([]);
  });

  it('drives injected faults and the recovery decision tree', async () => {
    const made = await rig.ok('device.simulate.create', { variant: 'stock' });
    const sim = made.sim as string;
    await rig.ok('device.backup', { sim, path: made.packages.installed.path });
    const input = { sim, packagePath: made.packages.update.path, expectedSha256: made.packages.update.sha256, expectDeviceIdentity: 'FM-1_SIM015', packageOrigin: 'external', acknowledge: ACK };
    await rig.ok('device.simulate.fault', { sim, powerLossAtSector: { index: 2 } });
    const r = await rig.ok('device.simulate.flash', input);
    expect(r).toMatchObject({ simulated: true, ok: false, automaticRetries: 0 });
    expect(r.failure).toMatchObject({ kind: 'device_disconnected', stage: 2, likelyDeviceState: 'app-area-partially-written', recoveryState: 'update-loader' });
    expect(await rig.ok('device.simulate.power', { sim, action: 'power-cycle' })).toMatchObject({ mode: 'update-loader', appValid: false, updateRecord: true });
    const guide = await rig.ok('device.recoveryGuide', { sim });
    expect(guide).toMatchObject({ simulated: true, step: { state: 'update-loader' } });
    expect(guide.step.validation).toMatch(/NOT validated on hardware/);
    expect(guide.romRecoveryInApp).toMatchObject({ available: false, inRenderer: false });
    // resume: a new call with the same package; the device identity is now the loader's
    const resume = await rig.ok('device.simulate.flash', { ...input, expectDeviceIdentity: 'ota-FM-1_900' });
    expect(resume).toMatchObject({ ok: true, flashedAndReidentified: true });
    expect(resume.stages.verify.requests).toBe(0);

    // wrong product and mask-ROM states
    const smk = await rig.ok('device.simulate.create', { variant: 'other-product', identity: 'SMK-37 Pro_016' });
    expect((await rig.ok('device.recoveryGuide', { sim: smk.sim })).step.state).toBe('wrong-product');
    const rom = await rig.ok('device.simulate.create', { variant: 'stock', state: 'rom' });
    const romGuide = await rig.ok('device.recoveryGuide', { sim: rom.sim });
    expect(romGuide.step).toMatchObject({ state: 'mask-rom' });
    expect(romGuide.step.external).toMatch(/MvaveFM1Unbricker/);
    const dead = await rig.ok('device.simulate.create', { variant: 'stock', state: 'dead' });
    expect((await rig.ok('device.recoveryGuide', { sim: dead.sim })).step.state).toBe('nothing-on-usb');
    expect((await rig.ok('device.recoveryGuide', { state: 'unknown-flash-part' })).step.title).toMatch(/flash part/);
    expect((await rig.ok('device.simulate.list')).sims.length).toBe(4);
    await rig.ok('device.simulate.destroy', { sim: dead.sim });
    expect((await rig.call('device.simulate.state', { sim: dead.sim })).ok).toBe(false);
  });

  it('rehearses a full restore: operator only, no typed phrase (OP-18)', async () => {
    const made = await rig.ok('device.simulate.create', { variant: 'stock' });
    const sim = made.sim as string;
    await rig.ok('device.backup', { sim, path: made.packages.installed.path });
    const input = { sim, packagePath: made.packages['head-rewriting'].path, expectedSha256: made.packages['head-rewriting'].sha256, expectDeviceIdentity: 'FM-1_SIM015', packageOrigin: 'external', acknowledge: ACK };
    const plain = await rig.ok('device.preflight', input);
    expect(plain).toMatchObject({ allowed: false, refusal: { code: 'protected_region' }, fullRestore: true });
    expect(plain).not.toHaveProperty('fullRestorePhrase');
    const before = (await rig.ok('device.simulate.state', { sim }));
    const res = await rig.call('device.simulate.flash', { ...input, mode: 'full-restore', fullRestoreConfirmation: 'OVERWRITE BOOT HEAD ON FM-1_SIM015' }, 'agent');
    expect(res.ok).toBe(false); // the agent cannot start a full restore even in simulation, whatever it types
    if (!res.ok) expect(res.error.message).toMatch(/only be started by the operator/);
    const ok = await rig.ok('device.simulate.flash', { ...input, mode: 'full-restore' });
    expect(ok).toMatchObject({ ok: true, simulated: true });
    expect((await rig.ok('device.simulate.state', { sim })).identity).toBe('FM-1_SIM017');
    expect(before.identity).toBe('FM-1_SIM015');
  });

  it('rehearses the runbook route on a simulated Skiff: plan, a refused stock version (nothing written, interpreted), then the right one', async () => {
    const made = await rig.ok('device.simulate.create', { variant: 'skiff', unitBootHead: 'v15' });
    const sim = made.sim as string;
    const id = await rig.ok('device.identify', { sim });
    expect(id).toMatchObject({ identity: 'FM-1_SIM727', firmwareFamily: 'felucca-family', firmwareName: 'SIMULATED Skiff 2.7 (Felucca fork)' });
    const v16 = made.packages['x-stock-v16'];
    const base = { sim, packagePath: v16.path, expectedSha256: v16.sha256, expectDeviceIdentity: 'FM-1_SIM727', packageOrigin: 'external', acknowledge: { ...ACK, noReadback: true } };
    const pre = await rig.ok('device.preflight', base);
    expect(pre.plan).toMatchObject({ feasibility: 'direct', route: 'felucca-equal-head->stock', risk: { class: 'boot-head-rewrite', mode: 'full-restore' }, expectedLoaderIdentity: 'ota-FM-1_015' });
    expect(pre.refusal.code).toBe('protected_region'); // app-only mode: the boot head is never written
    const full = { ...base, mode: 'full-restore', fullRestoreConfirmation: 'OVERWRITE BOOT HEAD ON FM-1_SIM727' };
    expect(await rig.ok('device.preflight', full)).toMatchObject({ allowed: true });
    const refused = await rig.ok('device.simulate.flash', full);
    expect(refused).toMatchObject({ ok: false, destructiveWriteStarted: false });
    expect(refused.failure.routeInterpretation).toMatch(/boot head is not the one on this unit/);
    expect((await rig.ok('device.simulate.state', { sim })).identity).toBe('FM-1_SIM727');
    const v15 = made.packages['x-stock-v15'];
    const ok = await rig.ok('device.simulate.flash', { ...full, packagePath: v15.path, expectedSha256: v15.sha256 });
    expect(ok).toMatchObject({ ok: true, flashedAndReidentified: true, route: { id: 'felucca-equal-head->stock', risk: 'boot-head-rewrite', entry: 'legacy' } });
    expect((await rig.ok('device.identify', { sim })).identity).toBe('FM-1_SIM015');
  });

  it('every rehearsal device offers the cross-firmware library; FM1 Open returns to the pinned stock V15 only', async () => {
    const made = await rig.ok('device.simulate.create', { variant: 'fm1-open' });
    expect(Object.keys(made.packages)).toEqual(expect.arrayContaining(['x-stock-v15', 'x-stock-v16', 'x-felucca', 'x-skiff', 'x-fm1-open', 'x-other']));
    const sim = made.sim as string;
    const ident = (await rig.ok('device.identify', { sim })).identity;
    const pre = (k: string) => rig.ok('device.preflight', { sim, packagePath: made.packages[k].path, expectedSha256: made.packages[k].sha256, packageOrigin: 'external', acknowledge: { ...ACK, noReadback: true }, mode: 'full-restore', fullRestoreConfirmation: `OVERWRITE BOOT HEAD ON ${ident}` });
    expect((await pre('x-felucca')).plan).toMatchObject({ feasibility: 'via-intermediate', hops: [{ needs: { kind: 'stock-v15' } }, { needs: { kind: 'this-package' } }] });
    expect(await pre('x-stock-v15')).toMatchObject({ allowed: true, plan: { entry: 'tagged', route: 'fm1-open->stock-v15 (armed by hash)' } });
  });
});

describe('one-click flash (OP-18): the approval stays per call and policy-driven', () => {
  it('a rehearsal with rehearseApproval asks for the flash approval through the real policy; Deny writes nothing', async () => {
    const made = await rig.ok('device.simulate.create', { variant: 'stock' });
    const sim = made.sim as string;
    const input = { sim, packagePath: made.packages.update.path, expectedSha256: made.packages.update.sha256, expectDeviceIdentity: 'FM-1_SIM015', packageOrigin: 'external', acknowledge: { ...ACK, noReadback: true }, rehearseApproval: true, approvalNonce: 'ab'.repeat(16) };
    rig.approve.value = false;
    const denied = await rig.call('device.simulate.flash', input);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('not_approved');
    expect(rig.approvals).toHaveLength(1);
    // the approval request carries the flash permission and the nonce the renderer matches the click with
    expect(rig.approvals[0]).toMatchObject({ tool: 'device.simulate.flash', source: 'user', input: { approvalNonce: 'ab'.repeat(16), packagePath: made.packages.update.path } });
    expect(rig.approvals[0]!.permissions).toContain('flash');
    expect((await rig.ok('device.simulate.state', { sim })).identity).toBe('FM-1_SIM015');
    rig.approve.value = true;
    expect(await rig.ok('device.simulate.flash', input)).toMatchObject({ ok: true, simulated: true, flashedAndReidentified: true });
    expect(rig.approvals).toHaveLength(2); // one approval per call, nothing cached
    // without rehearseApproval a rehearsal stays approval-free, as before
    await rig.ok('device.simulate.flash', { ...input, rehearseApproval: false, expectDeviceIdentity: 'FM-1_SIM016', packagePath: made.packages.installed.path, expectedSha256: made.packages.installed.sha256 }).catch(() => undefined);
    expect(rig.approvals).toHaveLength(2);
  });
  it('a nonce grants nothing: the agent is still asked, an extension is still denied', async () => {
    const made = await rig.ok('device.simulate.create', { variant: 'stock' });
    const input = { sim: made.sim, packagePath: made.packages.update.path, expectedSha256: made.packages.update.sha256, expectDeviceIdentity: 'FM-1_SIM015', packageOrigin: 'external', acknowledge: { ...ACK, noReadback: true }, rehearseApproval: true, approvalNonce: 'cd'.repeat(16) };
    rig.approve.value = false;
    const agent = await rig.call('device.simulate.flash', input, 'agent');
    expect(agent.ok).toBe(false);
    expect(rig.approvals.map((a) => a.source)).toEqual(['agent']);
    const ext = await rig.registry.invoke('device.simulate.flash', input, { source: 'extension' });
    expect(ext.ok).toBe(false);
    if (!ext.ok) expect(ext.error.code).toBe('denied');
    // hardware: the nonce is accepted in the schema and changes nothing about the approval
    const { flashInput } = await backedUp(rig);
    const hw = await rig.call('device.flash', { ...flashInput, approvalNonce: 'ef'.repeat(16) });
    expect(hw.ok).toBe(false);
    if (!hw.ok) expect(hw.error.code).toBe('not_approved');
    expect(rig.approvals.at(-1)).toMatchObject({ tool: 'device.flash', permissions: expect.arrayContaining(['flash']) });
    expect(rig.sim.state().identity).toBe('FM-1_918');
  });
});

describe('device.extract / device.examine (firmware read-back)', () => {
  it('states that the update protocol has no read-back and lists every path with evidence', async () => {
    const p = await rig.ok('device.extract', { method: 'paths' });
    expect(p.paths.map((x: { id: string; status: string }) => [x.id, x.status])).toEqual([
      ['sysex-update', 'impossible'], ['fm1-open-library', 'user-data-only'], ['mbootloader-midi', 'documented-not-implemented'],
      ['mask-rom-scsi', 'via-injected-transport'], ['external-dump-import', 'implemented'],
    ]);
    expect(p.paths.every((x: { evidence: string[] }) => x.evidence.length > 0)).toBe(true);
  });

  it('answers rom_transport_unavailable with remediation when no transport is injected', async () => {
    const res = await rig.call('device.extract', {});
    expect(res.ok).toBe(false);
    if (!res.ok) { expect(res.error.code).toBe('rom_transport_unavailable'); expect(res.error.hint).toMatch(/fm1_unbrick\.py backup/); }
    expect(rig.access.sent).toHaveLength(0);
  });

  it('reads the whole flash twice through an injected ROM transport, stores it with the backups and identifies the release', async () => {
    // a ROM transport over a simulated unit that is in mask-ROM mode after a bricked boot head
    const unit = new SimulatedFm1({ installed: FW918, variant: 'felucca-family', startMode: 'app' });
    unit.receive(Uint8Array.from([0xf0, 0x22, 0x24, 0x35, 0x7d, 0xf7]), 0); // soft key -> mask-ROM mode
    expect(unit.state().mode).toBe('rom');
    let reads = 0;
    const base = unit.romTransport();
    const transport: RomTransport = { identify: base.identify, readFlash: async (o, n, p) => { reads++; return base.readFlash(o, n, p); } };
    const r = makeRig({}, { romTransport: transport });
    try {
      const x = await r.ok('device.extract', { label: 'unit A' });
      expect(reads).toBe(2);
      expect(x).toMatchObject({ simulated: false, method: 'mask-rom-scsi', size: 1048576, readsCompared: 2, regionsRead: [{ start: 0, end: 1048576 }], sha256: sha256Hex(unit.flashCopy()) });
      expect(x.identity.rom).toMatchObject({ vendor: 'WL82', product: 'UBOOT1.00', flashId: 0x856014 });
      expect(x.analysis).toMatchObject({ bootHeadValid: true, appValid: true, chipKey: '0x980F' });
      const stored = join(r.root, 'cache', 'backups', 'devices', 'unidentified', x.backupId, 'flash.bin');
      expect(statSync(stored).size).toBe(1048576);
      expect(walk(r.projectDir)).toEqual([]);
      expect((await r.ok('device.listBackups')).backups[0]).toMatchObject({ kind: 'full-flash-dump', source: 'rom-extract' });

      const ex = await r.ok('device.examine', { backupId: x.backupId, compareWith: [r.write('a.fwsc', FW918), r.write('b.fwsc', FW919)] });
      expect(ex.bestMatch).toMatchObject({ identity: 'FM-1_918', match: 'exact-app-area', similarity: 1, bootHeadEqual: true });
      expect(ex.verdict).toMatch(/exact-app-area: a\.fwsc \(FM-1_918\)/);
      expect(ex.handoff.map((h: { tool: string; registered: boolean }) => [h.tool, h.registered])).toEqual([['hub.importLocal', false], ['anatomy.analyze', false]]);
      // a full image cannot be restored over MIDI
      const restore = await r.call('device.restore', { backupId: x.backupId, expectDeviceIdentity: 'FM-1_918', acknowledge: ACK });
      if (!restore.ok) expect(restore.error.code).toBe('restore_needs_rom_mode');
      expect(restore.ok).toBe(false);

      // unreliable transport: the two reads differ -> nothing is stored
      let n = 0;
      const flaky = makeRig({}, { romTransport: { identify: base.identify, readFlash: async (o, len) => { const b = await base.readFlash(o, len); if (n++ === 1) b[0x5000]! ^= 1; return b; } } });
      try {
        const bad = await flaky.call('device.extract', {});
        if (!bad.ok) expect(bad.error.code).toBe('read_mismatch');
        expect(bad.ok).toBe(false);
        expect((await flaky.ok('device.listBackups')).backups).toHaveLength(0);
      } finally { flaky.stop(); }
      // not a ROM-mode device
      const wrong = makeRig({}, { romTransport: { identify: async () => ({ vendor: 'SanDisk', product: 'Cruzer' }), readFlash: async () => new Uint8Array(0) } });
      try {
        const no = await wrong.call('device.extract', {});
        if (!no.ok) expect(no.error.code).toBe('not_rom_device');
      } finally { wrong.stop(); }
    } finally { r.stop(); }
  });

  it('rehearses extraction on a simulated device in mask-ROM mode; a package can be examined too', async () => {
    const made = await rig.ok('device.simulate.create', { variant: 'stock' });
    const notRom = await rig.call('device.extract', { sim: made.sim });
    if (!notRom.ok) expect(notRom.error.code).toBe('not_rom_device');
    await rig.ok('device.simulate.power', { sim: made.sim, action: 'soft-key-rom' });
    const x = await rig.ok('device.extract', { sim: made.sim });
    expect(x).toMatchObject({ simulated: true, size: 1048576 });
    const ex = await rig.ok('device.examine', { backupId: x.backupId, compareWith: [made.packages.installed.path] });
    expect(ex).toMatchObject({ simulated: true, bestMatch: { identity: 'FM-1_SIM015', match: 'exact-app-area' } });
    const pkg = await rig.ok('device.examine', { path: made.packages.update.path, compareWith: [made.packages.installed.path] });
    expect(pkg.kind).toMatch(/package/);
    expect(pkg.handoff[0]).toMatchObject({ tool: 'hub.inspectPackage', registered: false });
  });
});
