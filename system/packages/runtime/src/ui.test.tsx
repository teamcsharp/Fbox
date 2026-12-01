/**
 * Renderer-side smoke tests (node environment, no DOM): server-render the dialogs and their panels
 * with a fake bridge. Effects do not run in a server render, so these cover registration, the initial
 * (loading) state and the markup of the data-driven panels.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Fm1boxBridge } from '@fm1box/editor';
import { getDialog, setBridge } from '@fm1box/editor/ui';
import { planProvisioning } from './catalog';
import type { DependencyReport } from './deps';
import { applySettingsPatch, defaultSettings, type SettingsView } from './settings';
import { fact, unknownFact, type SystemInfo, type SystemSummary } from './system';
import { SetupWizard, SettingsDialog, __testing, registerRuntimeUi, runtimeCss, toneOf } from './ui';
import { runSmokeTest } from './wizard';

const { SystemTable, SystemDevices, DependencyTable, JobView, SmokeResults, EndpointManager, ConfigureForm, ProvisionPanel } = __testing;
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  const bridge: Fm1boxBridge = {
    appVersion: 'test', platform: 'win32', arch: 'x64',
    invokeTool: async (name) => { calls.push(name); return { ok: false, error: { code: 'test', message: 'not wired in this test' } }; },
    cancelTool: async () => undefined, listTools: async () => [], respondApproval: async () => undefined, on: () => () => undefined,
  };
  setBridge(bridge);
});
afterEach(() => setBridge(null));

const GIB = 1024 ** 3;
const system: SystemInfo = {
  detectedAt: 't', durationMs: 1,
  os: { platform: fact('win32', 't'), name: fact('Windows 11 Pro', 't'), version: fact('10.0.22621', 't'), build: fact('22621', 't'), arch: fact('x64', 't') },
  cpu: { model: fact('Intel(R) Core(TM) i9-10900X', 't'), physicalCores: fact(10, 't'), logicalCores: fact(20, 't') },
  memory: { totalBytes: fact(64 * GIB, 't') },
  gpus: fact([{ name: fact('NVIDIA GeForce RTX 3070', 't'), vendor: fact('nvidia', 't'), memoryBytes: fact(8 * GIB, 't'), memoryKind: fact('dedicated', 't'), driverVersion: fact('617.14', 't') }], 't'),
  acceleration: (['cuda', 'rocm', 'vulkan', 'metal', 'cpu'] as const).map((id) => ({ id, available: id === 'cuda' || id === 'cpu', evidence: 't' })),
  disks: [{ role: 'appData', path: 'C:\\app', measuredAt: fact('C:\\app', 't'), volume: fact('C:\\', 't'), freeBytes: fact(200 * GIB, 't'), totalBytes: fact(900 * GIB, 't') }, { role: 'models', path: 'E:\\m', measuredAt: fact('E:\\m', 't'), volume: fact('E:\\', 't'), freeBytes: fact(280 * GIB, 't'), totalBytes: fact(900 * GIB, 't') }],
  audio: fact([{ name: 'Speakers (Realtek)', direction: 'output' }, { name: 'Microphone (FM-1)', direction: 'input' }], 't'),
  midi: fact([{ name: 'FM-1 MIDI 1', direction: 'input' }, { name: 'FM-1 MIDI 1', direction: 'output' }], 't'),
  usb: fact([], 't'), warnings: [],
};
const view = (patch: object = {}): SettingsView => ({
  settings: applySettingsPatch(defaultSettings(), patch),
  effective: { workspace: 'C:\\Users\\u\\Documents\\FM1box', cache: 'C:\\app\\cache', models: 'E:\\m', modelsSource: 'OLLAMA_MODELS environment variable', managedTools: 'C:\\app\\tools', userData: 'C:\\app' },
  secrets: { available: true, names: [] }, load: null,
});

describe('registration and stylesheet', () => {
  it('registers the setup wizard and the settings dialog with the shell', () => {
    registerRuntimeUi();
    expect(getDialog('runtime.setup')).toMatchObject({ title: 'Set up FM1box', component: SetupWizard });
    expect(getDialog('runtime.settings')).toMatchObject({ title: 'Settings', component: SettingsDialog });
  });

  it('ships a stylesheet that only uses fm- prefixed classes and the shell variables', () => {
    const classes = [...runtimeCss.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]!).filter((c) => !/^\d/.test(c) && !['2s', '2s}'].includes(c));
    expect(classes.length).toBeGreaterThan(40);
    expect(classes.filter((c) => !c.startsWith('fm-'))).toEqual([]);
    const vars = new Set([...runtimeCss.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]));
    expect([...vars].sort()).toEqual(['--fm-accent', '--fm-bg', '--fm-border', '--fm-danger', '--fm-muted', '--fm-ok', '--fm-panel', '--fm-text', '--fm-warn']);
    expect(runtimeCss).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgb\(/); // no hardcoded colours
  });

  it('maps states to tones so reachable / incompatible / offline / unauthorized look different', () => {
    const endpointTones = [toneOf('reachable'), toneOf('unauthorized'), toneOf('incompatible'), toneOf('offline')];
    expect(endpointTones).toEqual(['ok', 'warn', 'danger', 'muted']);
    expect(new Set(endpointTones).size).toBe(4); // no two endpoint states share a tone
    expect([toneOf('pass'), toneOf('fail'), toneOf('skipped'), toneOf('blocked')]).toEqual(['ok', 'danger', 'muted', 'warn']);
    expect([toneOf('found'), toneOf('missing'), toneOf('outdated'), toneOf('incompatible')]).toEqual(['ok', 'muted', 'warn', 'danger']);
    expect(toneOf(undefined)).toBe('muted');
  });
});

describe('dialogs render before any data has arrived', () => {
  it('SetupWizard and SettingsDialog show a loading state instead of throwing', () => {
    expect(renderToStaticMarkup(<SetupWizard />)).toContain('Loading setup');
    const settings = renderToStaticMarkup(<SettingsDialog props={{ tab: 'audit' }} />);
    for (const tab of ['General', 'Local AI', 'Network', 'Dependencies', 'Diagnostics', 'Network log']) expect(settings).toContain(tab);
    expect(settings).toContain('Loading settings');
    expect(settings).toContain('aria-selected="true"');
  });
});

describe('panels', () => {
  it('SystemTable shows detected values and spells out unknowns', () => {
    const summary: SystemSummary = {
      os: 'Windows 11 Pro (10.0.22621)', arch: 'x64', cpu: 'Intel(R) Core(TM) i9-10900X, 10 cores / 20 threads', ramGiB: 63.7,
      gpus: [{ name: 'NVIDIA GeForce RTX 3070', memoryGiB: 8, memoryKind: 'dedicated', driver: '617.14' }], acceleration: ['cuda', 'vulkan', 'cpu'],
      disks: [{ role: 'models', path: 'E:\\m', freeGiB: 282 }], audioEndpoints: 7, midiEndpoints: 'unknown', usbDevices: 36, warnings: 0,
    };
    const html = renderToStaticMarkup(<SystemTable summary={summary} />);
    expect(html).toContain('NVIDIA GeForce RTX 3070 — 8 GiB dedicated, driver 617.14');
    expect(html).toContain('63.7 GiB');
    expect(html).toContain('cuda, vulkan, cpu');
    expect(html).toMatch(/MIDI endpoints<\/td><td>unknown/);
    const none = renderToStaticMarkup(<SystemTable summary={{ ...summary, gpus: 'unknown', ramGiB: null }} />);
    expect(none).toMatch(/Graphics<\/td><td>unknown/);
    expect(none).toMatch(/Memory<\/td><td>unknown/);
  });

  it('SystemDevices lists the endpoints that were enumerated, with their source, and says unknown when they were not', () => {
    const html = renderToStaticMarkup(<SystemDevices info={{ ...system, usb: fact([{ vid: '1234', pid: 'ABCD', name: 'Some USB device', manufacturer: 'Acme', serial: null, match: 'FM-1' }], 'Get-PnpDevice') }} />);
    expect(html).toContain('Speakers (Realtek)');
    expect(html).toContain('FM-1 MIDI 1');
    expect(html).toContain('1234:ABCD');
    expect(html).toContain('Source: Get-PnpDevice');
    expect(html).toContain('none is opened');
    const unknown = renderToStaticMarkup(<SystemDevices info={{ ...system, midi: unknownFact('winmm could not be loaded'), warnings: ['midi: winmm could not be loaded'] }} />);
    expect(unknown).toContain('MIDI endpoints <span class="fm-rt-muted">(unknown)</span>');
    expect(unknown).toContain('unknown: winmm could not be loaded');
    expect(unknown).toContain('Detection reported 1 problem(s)');
  });

  it('DependencyTable shows the state and the remediation of each tool', () => {
    const html = renderToStaticMarkup(<DependencyTable items={[
      { id: 'ollama', name: 'Ollama', state: 'outdated', need: 'required', version: '0.22.1', detail: 'Existing Ollama 0.22.1 (running at http://127.0.0.1:11434, 2 model(s)) is too old for qwen3.5:4b-q4_K_M.', remediation: 'FM1box can install a managed copy side by side.', models: ['qwen3:4b', 'llama3:8b'] },
      { id: 'git', name: 'Git', state: 'found', need: 'optional', version: '2.38.1', detail: 'Git 2.38.1.', remediation: '' },
      { id: 'ghidra', name: 'Ghidra', state: 'missing', need: 'restricted', version: null, detail: 'Ghidra was not found.', remediation: 'Download Ghidra…' },
    ]} />);
    expect(html).toContain('is too old for qwen3.5:4b-q4_K_M');
    expect(html).toContain('<span class="fm-rt-chip">qwen3:4b</span><span class="fm-rt-chip">llama3:8b</span>');
    expect(html).toMatch(/data-dep="ghidra" data-state="missing"/);
    expect(html).toContain('data-tone="warn">outdated');
    expect(html).toContain('managed copy side by side');
    expect(html).toContain('data-tone="ok">found');
    expect(html).toContain('Nothing — it will be reused.');
    expect(html).toContain('data-tone="muted">missing');
  });

  it('JobView shows bytes, total, rate and ETA while downloading, and errors with their hint', () => {
    const html = renderToStaticMarkup(<JobView onCancel={() => undefined} job={{
      jobId: 'j', state: 'running', startedAt: 't', finishedAt: null, resumable: false,
      steps: [
        { id: 'ollama', title: 'Install managed Ollama 0.40.19', state: 'running', phase: 'downloading ollama-windows-amd64.zip', bytes: 859_000_000, total: 1_718_318_809, bytesPerSecond: 12_000_000, etaSeconds: 72, error: null, result: null },
        { id: 'zig', title: 'Install zig', state: 'failed', phase: null, bytes: 0, total: null, bytesPerSecond: null, etaSeconds: null, error: { code: 'checksum_mismatch', message: 'SHA-256 mismatch for zig.zip', hint: 'Start the download again.' }, result: null },
      ],
    }} />);
    expect(html).toContain('859 MB of 1.72 GB · 12.0 MB/s · 1 min 12 s left');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('downloading ollama-windows-amd64.zip');
    expect(html).toContain('SHA-256 mismatch for zig.zip');
    expect(html).toContain('Start the download again.');
    expect(html).toContain('>Cancel<');
    expect(renderToStaticMarkup(<JobView job={null} onCancel={() => undefined} />)).toBe('');
  });

  it('SmokeResults lists pass / fail / skipped / blocked with remediation', async () => {
    const report = await runSmokeTest({
      localInference: async () => ({ status: 'pass', detail: 'answered in 0.8 s' }),
      toolCall: async () => ({ status: 'fail', detail: 'model returned prose instead of a tool call' }),
      emulatorLaunch: async () => ({ status: 'skipped', detail: 'not requested' }),
    });
    const html = renderToStaticMarkup(<SmokeResults report={report} />);
    expect(html).toContain('data-tone="ok">pass');
    expect(html).toContain('data-tone="danger">fail');
    expect(html).toContain('data-tone="muted">skipped');
    expect(html).toContain('data-tone="warn">blocked');
    expect(html).toContain('Pick the recommended model'); // default remediation of the failed tool call
    expect(html).toContain('@fm1box/bridge'); // who provides the blocked device check
  });

  it('ProvisionPanel shows sizes and memory estimates and asks for consent before any download', () => {
    const dep = (id: string, state: DependencyReport['state'], version: string | null = null): DependencyReport => ({ id: id as DependencyReport['id'], name: id, need: 'optional', state, version, path: null, instances: [], detail: `${id} ${state}`, remediation: '' });
    const plan = planProvisioning({ system, dependencies: [dep('ollama', 'outdated', '0.22.1'), dep('zig', 'missing')], offline: false, installedModels: [] });
    const html = renderToStaticMarkup(<ProvisionPanel plan={plan} job={null} only={(s) => s.dependency === 'ollama' || s.dependency === 'model'} reload={() => undefined} />);
    expect(html).toContain('Install managed Ollama 0.40.19 side by side');
    expect(html).toContain('1.72 GB');
    expect(html).toContain('3.32 GB');
    expect(html).toContain('~4.80 GB');
    expect(html).toContain('I agree to download 5.32 GB');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Download and install/); // disabled until the box is ticked
    // strict offline: nothing to tick, the reason is shown
    const offline = renderToStaticMarkup(<ProvisionPanel plan={planProvisioning({ system, dependencies: [dep('ollama', 'missing'), dep('zig', 'missing')], offline: true, installedModels: [] })} job={null} only={() => true} reload={() => undefined} />);
    expect(offline).toContain('Strict offline mode is on');
    expect(offline).not.toContain('I agree to download');
  });

  it('EndpointManager keeps LAN discovery behind LAN mode and an explicit consent box', () => {
    const off = renderToStaticMarkup(<EndpointManager settings={view().settings} onChanged={() => undefined} lanProgress={null} />);
    expect(off).toContain('Private network services are off');
    expect(off).toMatch(/<input type="checkbox" disabled=""/); // consent cannot even be ticked
    expect(off).toMatch(/<button[^>]*disabled=""[^>]*>Search my network/);
    const on = renderToStaticMarkup(<EndpointManager lanProgress={null} onChanged={() => undefined} settings={view({
      lanEnabled: true,
      providers: [{ id: 'spark', kind: 'ollama', label: 'Spark 1', baseUrl: 'http://10.89.1.246:11434', approved: true, secretRef: 'provider:spark:apiKey', lastProbe: { at: 't', state: 'unauthorized', serverType: 'ollama', latencyMs: 9, modelCount: 0 } }],
    }).settings} />);
    expect(on).not.toContain('Private network services are off');
    expect(on).toContain('Spark 1');
    expect(on).toContain('key stored');
    expect(on).toContain('data-tone="warn">unauthorized');
    expect(on).toContain('ports 11434, 8000, 8080, 9931, 1234 on at most 512 addresses');
    expect(on).toContain('Public addresses are never contacted');
    expect(on).toMatch(/<button[^>]*disabled=""[^>]*>Search my network/); // still needs the consent tick
    expect(on).toContain('type="password"');
    const offline = renderToStaticMarkup(<EndpointManager settings={view({ offline: true, lanEnabled: true }).settings} onChanged={() => undefined} lanProgress={null} />);
    expect(offline).toContain('Strict offline mode is on');
  });

  it('ConfigureForm offers detected audio and MIDI endpoints and says so when they are unknown', () => {
    const html = renderToStaticMarkup(<ConfigureForm view={view({ audio: { outputDevice: 'Old Interface' } })} system={system} saveLabel="Save" onSaved={() => undefined} deviceProfiles={[{ id: 'fm1', label: 'M-VAVE FM-1' }]} />);
    expect(html).toContain('Speakers (Realtek)');
    expect(html).toContain('Old Interface (not connected)');
    expect(html).toContain('Microphone (FM-1)');
    expect(html).toContain('FM-1 MIDI 1');
    expect(html).toContain('M-VAVE FM-1');
    expect(html).toContain('placeholder="C:\\Users\\u\\Documents\\FM1box"');
    const unknownMidi = renderToStaticMarkup(<ConfigureForm view={view()} system={{ ...system, midi: unknownFact('amidi (alsa-utils) is not installed') }} saveLabel="Save" onSaved={() => undefined} />);
    expect(unknownMidi).toContain('MIDI ports could not be listed here (unknown: amidi (alsa-utils) is not installed)');
    expect(calls).toEqual([]); // rendering never calls a tool by itself
  });
});
