import { describe, expect, it } from 'vitest';
import { defaultSettings } from './settings';
import {
  SMOKE_CHECK_IDS, WIZARD_STEPS, WizardError, buildDiagnosticsBundle, buildUninstallPlan, initialWizardState, restoreWizardState, runSmokeTest,
  tryWizardEvent, wizardReducer, wizardView,
  type SmokeChecks, type WizardEvent, type WizardState, type WizardStepId,
} from './wizard';

const T = '2026-12-01T10:00:00.000Z';
const play = (state: WizardState, ...events: WizardEvent[]): WizardState => events.reduce((s, e) => wizardReducer(s, e, T), state);
const done = (step: WizardStepId): WizardEvent[] => [{ type: 'start', step }, { type: 'complete', step }];

/** detect → discover → profile(standalone) done; current is "inference". */
const toInference = () => play(initialWizardState(T), ...done('detect'), ...done('discover'), { type: 'set-profile', profile: 'standalone' }, ...done('profile'));

describe('setup wizard state machine', () => {
  it('walks the steps in order and reaches a clear ready state', () => {
    let s = initialWizardState(T);
    expect(s.current).toBe('detect');
    expect(wizardView(s)).toMatchObject({ index: 0, fraction: 0, ready: false, canGoBack: false, canSkip: false });
    s = play(s, ...done('detect'), ...done('discover'), { type: 'set-profile', profile: 'private-network' }, ...done('profile'));
    expect(s.current).toBe('lan-discovery');
    expect(wizardView(s).canSkip).toBe(true);
    s = play(s, ...done('lan-discovery'), ...done('inference'), ...done('firmware-tooling'), ...done('configure'));
    expect(s.current).toBe('smoke-test');
    expect(wizardView(s).ready).toBe(false);
    s = play(s, ...done('smoke-test'));
    expect(s.current).toBe('ready');
    expect(s.completedAt).toBe(T);
    expect(wizardView(s)).toMatchObject({ ready: true, degraded: false, fraction: 1, failed: [] });
    expect(WIZARD_STEPS.every((id) => s.steps[id].status === 'done')).toBe(true);
  });

  it('skips LAN discovery automatically in the standalone profile and restores it when the profile changes', () => {
    let s = toInference();
    expect(s.current).toBe('inference');
    expect(s.steps['lan-discovery']).toMatchObject({ status: 'skipped', summary: 'Not used in the standalone profile.' });
    // back from inference steps over the LAN step to "profile"
    s = play(s, { type: 'back' });
    expect(s.current).toBe('profile');
    s = play(s, { type: 'set-profile', profile: 'developer' }, ...done('profile'));
    expect(s.current).toBe('lan-discovery');
    expect(s.steps['lan-discovery'].status).toBe('pending');
  });

  it('rejects illegal transitions without changing state', () => {
    const s = initialWizardState(T);
    expect(() => wizardReducer(s, { type: 'complete', step: 'discover' }, T)).toThrow(WizardError);
    expect(tryWizardEvent(s, { type: 'skip', step: 'detect' }, T)).toMatchObject({ ok: false, code: 'not_skippable' });
    expect(tryWizardEvent(s, { type: 'start', step: 'profile' }, T)).toMatchObject({ ok: false, code: 'wrong_step' });
    expect(tryWizardEvent(s, { type: 'back' }, T)).toMatchObject({ ok: false, code: 'invalid_transition' });
    expect(tryWizardEvent(s, { type: 'accept-degraded' }, T)).toMatchObject({ ok: false, code: 'invalid_transition' });
    expect(tryWizardEvent(s, { type: 'repair', step: 'ready' }, T)).toMatchObject({ ok: false });
    expect(s).toEqual(initialWizardState(T)); // reducer is pure
  });

  it('records failures with remediation and lets the step be retried', () => {
    let s = play(initialWizardState(T), { type: 'start', step: 'detect' }, { type: 'fail', step: 'detect', error: 'PowerShell timed out', remediation: 'Try again' });
    expect(s.current).toBe('detect');
    expect(s.steps.detect).toMatchObject({ status: 'failed', attempts: 1, error: { message: 'PowerShell timed out', remediation: 'Try again' } });
    expect(wizardView(s).failed).toEqual(['detect']);
    s = play(s, { type: 'start', step: 'detect' });
    expect(s.steps.detect).toMatchObject({ status: 'active', attempts: 2, error: null });
    s = play(s, { type: 'complete', step: 'detect', summary: 'ok', data: { ramGiB: 64 } });
    expect(s.steps.detect).toMatchObject({ status: 'done', summary: 'ok', data: { ramGiB: 64 } });
    expect(s.current).toBe('discover');
  });

  it('cancel stops a running step; nothing advances until resume', () => {
    let s = play(initialWizardState(T), ...done('detect'), { type: 'start', step: 'discover' }, { type: 'cancel' });
    expect(s.cancelled).toBe(true);
    expect(s.steps.discover).toMatchObject({ status: 'pending', interrupted: true });
    expect(tryWizardEvent(s, { type: 'start', step: 'discover' }, T)).toMatchObject({ ok: false, code: 'cancelled' });
    expect(tryWizardEvent(s, { type: 'complete', step: 'discover' }, T)).toMatchObject({ ok: false, code: 'cancelled' });
    s = play(s, { type: 'resume' });
    expect(s).toMatchObject({ cancelled: false, current: 'discover' });
    s = play(s, ...done('discover'));
    expect(s.steps.discover).toMatchObject({ status: 'done', interrupted: false });
  });

  it('resumes after a restart: persisted JSON round-trips and a step that was running must run again', () => {
    const before = play(toInference(), { type: 'start', step: 'inference' });
    const persisted = JSON.parse(JSON.stringify(before)) as unknown;
    const { state, recovered } = restoreWizardState(persisted, '2026-12-02T08:00:00.000Z');
    expect(recovered).toBe('resumed');
    expect(state.current).toBe('inference');
    expect(state.steps.inference).toMatchObject({ status: 'pending', interrupted: true, attempts: 1 });
    expect(state.steps.detect.status).toBe('done');
    expect(state.profile).toBe('standalone');
    expect(wizardView(state).interrupted).toEqual(['inference']);
    // a completed setup stays completed
    const finished = play(before, { type: 'complete', step: 'inference' }, ...done('firmware-tooling'), ...done('configure'), ...done('smoke-test'));
    expect(restoreWizardState(JSON.parse(JSON.stringify(finished))).state).toMatchObject({ current: 'ready', completedAt: T });
    // a cancelled setup stays cancelled until the operator resumes it
    expect(restoreWizardState(JSON.parse(JSON.stringify(play(before, { type: 'cancel' })))).state.cancelled).toBe(true);
    // nothing persisted / garbage persisted
    expect(restoreWizardState(null).recovered).toBe('fresh');
    expect(restoreWizardState({ version: 1, current: 'nope' })).toMatchObject({ recovered: 'reset-invalid', state: { current: 'detect' } });
    expect(restoreWizardState('garbage').recovered).toBe('reset-invalid');
  });

  it('repair re-runs one step, re-verifies with the smoke test and returns to ready', () => {
    let s = play(toInference(), ...done('inference'), ...done('firmware-tooling'), ...done('configure'), ...done('smoke-test'));
    expect(wizardView(s).ready).toBe(true);
    s = play(s, { type: 'repair', step: 'inference' });
    expect(s).toMatchObject({ current: 'inference', completedAt: null });
    expect(s.steps.inference).toMatchObject({ status: 'pending', attempts: 1 });
    expect(s.steps['smoke-test'].status).toBe('pending');
    expect(s.steps.ready.status).toBe('pending');
    expect(s.steps.configure.status).toBe('done'); // untouched steps are not redone
    expect(wizardView(s).ready).toBe(false);
    s = play(s, ...done('inference'));
    expect(s.current).toBe('smoke-test'); // jumps over the steps that are still done
    s = play(s, ...done('smoke-test'));
    expect(wizardView(s).ready).toBe(true);
    expect(s.steps.inference.attempts).toBe(2);
  });

  it('a failed smoke test blocks ready until it is repaired or explicitly accepted as degraded', () => {
    let s = play(toInference(), ...done('inference'), { type: 'skip', step: 'firmware-tooling', reason: 'later' }, ...done('configure'), { type: 'start', step: 'smoke-test' },
      { type: 'fail', step: 'smoke-test', error: 'Local inference — fail' });
    expect(s.current).toBe('smoke-test');
    expect(wizardView(s).ready).toBe(false);
    const repaired = play(s, { type: 'repair', step: 'smoke-test' }, ...done('smoke-test'));
    expect(wizardView(repaired)).toMatchObject({ ready: true, degraded: false });
    s = play(s, { type: 'accept-degraded' });
    expect(wizardView(s)).toMatchObject({ ready: true, degraded: true });
    expect(s.steps.ready.summary).toBe('Ready with limitations.');
    // repairing later clears the degraded flag
    expect(play(s, { type: 'repair', step: 'smoke-test' }).degraded).toBe(false);
  });

  it('reset starts over', () => {
    expect(play(toInference(), { type: 'reset' })).toEqual(initialWizardState(T));
  });
});

describe('smoke test orchestration', () => {
  const pass = (detail: string) => async () => ({ status: 'pass' as const, detail });
  const all: SmokeChecks = { localInference: pass('1.2 s'), toolCall: pass('ok'), firmwareBuild: pass('fixture verified'), emulatorLaunch: pass('up'), audioMidi: pass('1 kHz'), deviceDetection: pass('FM-1') };

  it('passes only when every check passes', async () => {
    const r = await runSmokeTest(all);
    expect(r.results.map((x) => x.id)).toEqual([...SMOKE_CHECK_IDS]);
    expect(r).toMatchObject({ verdict: 'pass', acceptable: true, counts: { pass: 6, fail: 0, skipped: 0, blocked: 0 } });
    expect(r.results.every((x) => x.remediation === '')).toBe(true);
  });

  it('reports a missing check as blocked (never passed) with the owning package', async () => {
    const r = await runSmokeTest({ localInference: pass('ok'), toolCall: pass('ok') });
    expect(r.verdict).toBe('incomplete');
    expect(r.acceptable).toBe(true); // required checks passed, nothing failed
    const build = r.results.find((x) => x.id === 'firmwareBuild')!;
    expect(build.status).toBe('blocked');
    expect(build.detail).toContain('@fm1box/sdk');
    expect(build.remediation.length).toBeGreaterThan(10);
    const none = await runSmokeTest({});
    expect(none).toMatchObject({ verdict: 'incomplete', acceptable: false, counts: { blocked: 6 } });
  });

  it('turns exceptions and timeouts into failures with remediation, and blocks dependants', async () => {
    const r = await runSmokeTest({
      ...all,
      localInference: () => { throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), { hint: 'Start Ollama.' }); },
      emulatorLaunch: () => new Promise(() => undefined),
      deviceDetection: async () => ({ status: 'blocked', detail: 'No FM-1 attached.' }),
    }, { timeoutMs: 30 });
    const by = Object.fromEntries(r.results.map((x) => [x.id, x]));
    expect(by.localInference).toMatchObject({ status: 'fail', detail: 'connect ECONNREFUSED 127.0.0.1:11434', remediation: 'Start Ollama.' });
    expect(by.toolCall).toMatchObject({ status: 'blocked', remediation: 'Start Ollama.' });
    expect(by.toolCall!.detail).toContain('Local inference');
    expect(by.emulatorLaunch!.status).toBe('fail');
    expect(by.emulatorLaunch!.detail).toMatch(/Timed out/);
    expect(by.deviceDetection).toMatchObject({ status: 'blocked', detail: 'No FM-1 attached.' });
    expect(by.deviceDetection!.remediation).toContain('USB');
    expect(r).toMatchObject({ verdict: 'fail', acceptable: false });
  });

  it('cancelling marks the remaining checks skipped, and `only` limits the run', async () => {
    const controller = new AbortController();
    const r = await runSmokeTest(all, { signal: controller.signal, onProgress: (finished) => { if (finished === 2) controller.abort(); } });
    expect(r.results.map((x) => x.status)).toEqual(['pass', 'pass', 'skipped', 'skipped', 'skipped', 'skipped']);
    expect(r.verdict).toBe('incomplete');
    const one = await runSmokeTest(all, { only: ['audioMidi'] });
    expect(one.results.map((x) => x.id)).toEqual(['audioMidi']);
  });

  it('reports progress', async () => {
    const seen: [number, number, string | null][] = [];
    await runSmokeTest(all, { onProgress: (d, t, _last, running) => seen.push([d, t, running]) });
    expect(seen[0]).toEqual([0, 6, 'localInference']);
    expect(seen.at(-1)).toEqual([6, 6, null]);
  });
});

describe('diagnostics bundle and uninstall plan', () => {
  it('builds one JSON bundle without secret values', () => {
    const settings = { ...defaultSettings(), providers: [{ id: 'spark', kind: 'ollama' as const, label: '', baseUrl: 'http://10.0.0.5:11434', source: 'manual' as const, approved: true, secretRef: 'provider:spark:apiKey', addedAt: null, lastProbe: null }] };
    const bundle = buildDiagnosticsBundle({
      appVersion: '0.1.0', generatedAt: T, system: null, dependencies: null, settings, secretNames: ['provider:spark:apiKey'], wizard: initialWizardState(T),
      recentLogs: [{ at: T, level: 'info', scope: 'net', message: 'sent Authorization: Bearer sk-live-abcdefghijklmnop', data: { apiKey: 'sk-live-abcdefghijklmnop', url: 'http://admin:pw@10.0.0.5/' } }],
      auditLog: [{ at: T, purpose: 'inference', method: 'POST', url: 'http://10.0.0.5:11434/api/chat', host: '10.0.0.5', port: 11434, addresses: ['10.0.0.5'], class: 'private', decision: 'allow', code: 'ok', reason: 'approved LAN endpoint', status: 200 }],
    });
    const text = JSON.stringify(bundle);
    expect(bundle).toMatchObject({ format: 'fm1box-diagnostics', formatVersion: 1, appVersion: '0.1.0', secretNames: ['provider:spark:apiKey'] });
    expect(text).not.toContain('sk-live');
    expect(text).not.toContain('admin:pw');
    expect(bundle.settings.providers[0]!.secretRef).toBe('provider:spark:apiKey');
    expect(bundle.auditLog).toHaveLength(1);
    expect(bundle.excludes.join(' ')).toContain('secret values');
    expect(() => JSON.parse(text)).not.toThrow();
  });

  it('uninstall always preserves user projects and user-provided tools', () => {
    const settings = { ...defaultSettings(), directories: { workspace: 'D:\\Music\\FM1box', cache: null, models: 'E:\\models' }, toolchains: { ...defaultSettings().toolchains, jieliDirs: ['C:\\JL\\pi32'], ghidraDir: 'C:\\tools\\ghidra_11.3' } };
    const app = 'C:\\Users\\u\\AppData\\Roaming\\FM1box';
    const plan = buildUninstallPlan({
      userDataDir: app, managedToolsDir: `${app}\\tools`, logsDir: `${app}\\logs`, diagnosticsDir: `${app}\\diagnostics`, defaultCacheDir: `${app}\\cache`,
      stateFiles: [`${app}\\settings.json`, `${app}\\setup-state.json`],
      settings, defaultWorkspaceDir: 'C:\\Users\\u\\Documents\\FM1box', managedModelsDir: null, externalInstalls: [{ name: 'Ollama 0.22.1', path: 'C:\\Ollama\\ollama.exe' }], secretNames: ['lan:token'],
      installerRemovesAppData: false,
    });
    expect(plan.preserves[0]).toMatchObject({ path: 'D:\\Music\\FM1box', what: 'Your projects (workspace folder)' });
    expect(plan.preserves.map((p) => p.path)).toEqual(expect.arrayContaining(['C:\\Ollama\\ollama.exe', 'C:\\JL\\pi32', 'C:\\tools\\ghidra_11.3']));
    expect(plan.removes.map((r) => r.path)).not.toContain('D:\\Music\\FM1box');
    expect(plan.removes.find((r) => r.id === 'credentials')!.what).toContain('lan:token');
    expect(plan.removes.find((r) => r.id === 'settings')).toMatchObject({ path: app, files: ['settings.json', 'setup-state.json'] });
    expect(plan.removes.map((r) => r.id)).toEqual(['credentials', 'managed-tools', 'logs', 'diagnostics', 'settings', 'download-cache']);
    expect(plan.optional.map((o) => [o.id, o.path])).toEqual([['models', 'E:\\models']]);
    // the installer configuration is stated as given, never assumed
    expect(plan.installerRemovesAppData).toBe(false);
    expect(plan.notes[0]).toMatch(/uninstaller removes the program files only.*including stored credentials/);
    // a workspace inside the app data folder is still preserved, and the plan says so
    const home = '/home/u/.config/FM1box';
    const inside = buildUninstallPlan({
      userDataDir: home, managedToolsDir: `${home}/tools`, logsDir: `${home}/logs`, diagnosticsDir: `${home}/diagnostics`, defaultCacheDir: `${home}/cache`, stateFiles: [`${home}/settings.json`],
      settings: { ...defaultSettings(), directories: { workspace: `${home}/projects`, cache: null, models: null } },
      defaultWorkspaceDir: '/home/u/Documents/FM1box', managedModelsDir: null, externalInstalls: [], secretNames: [],
    });
    expect(inside.preserves[0]!.path).toBe(`${home}/projects`);
    expect(inside.installerRemovesAppData).toBeNull();
    expect(inside.notes[0]).toContain('not known to this build');
    expect(inside.notes.some((n) => n.includes('inside the app data folder'))).toBe(true);
    // a cache folder that holds the workspace is never deleted
    const nested = buildUninstallPlan({
      userDataDir: home, managedToolsDir: `${home}/tools`, logsDir: `${home}/logs`, diagnosticsDir: `${home}/diagnostics`, defaultCacheDir: `${home}/cache`, stateFiles: [],
      settings: { ...defaultSettings(), directories: { workspace: '/data/cache/projects', cache: '/data/cache', models: null } },
      defaultWorkspaceDir: '/home/u/Documents/FM1box', managedModelsDir: null, externalInstalls: [], secretNames: [],
    });
    expect(nested.optional.map((o) => o.id)).toEqual([]);
    expect(nested.preserves.some((p) => p.path === '/data/cache' && /workspace/.test(p.why))).toBe(true);
  });

  it('a ready state is "not fully verified" while smoke checks did not run, and verified only when all passed', () => {
    const walk = (brief: { id: string; title: string; status: string; remediation: string }[]) => {
      let s = initialWizardState('2026-01-01T00:00:00.000Z');
      for (const step of ['detect', 'discover'] as const) s = wizardReducer(s, { type: 'complete', step, data: {} });
      s = wizardReducer(s, { type: 'set-profile', profile: 'standalone' });
      for (const step of ['profile', 'inference', 'firmware-tooling', 'configure'] as const) s = wizardReducer(s, { type: 'complete', step });
      return wizardReducer(s, { type: 'complete', step: 'smoke-test', data: brief });
    };
    const pass = (id: string) => ({ id, title: id, status: 'pass', remediation: '' });
    const partly = walk([pass('localInference'), pass('toolCall'), { id: 'emulatorLaunch', title: 'Emulator launch', status: 'blocked', remediation: 'Blocked until @fm1box/twin supplies it.' }]);
    const v = wizardView(partly);
    expect(v.ready).toBe(true);
    expect(v.degraded).toBe(false);
    expect(v.verified).toBe(false);
    expect(v.unverified).toEqual([{ id: 'emulatorLaunch', title: 'Emulator launch', status: 'blocked', remediation: 'Blocked until @fm1box/twin supplies it.' }]);
    expect(partly.steps.ready.summary).toMatch(/not fully verified: 1 smoke check/);
    const all = wizardView(walk([pass('localInference'), pass('toolCall')]));
    expect([all.verified, all.unverified.length]).toEqual([true, 0]);
  });
});
