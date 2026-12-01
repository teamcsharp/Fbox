/**
 * First-run setup wizard state machine, smoke-test orchestration, diagnostics bundle and uninstall plan
 * (pure — no node:, no DOM). The state is plain JSON so it can be persisted and resumed after a restart.
 */
import { z } from 'zod';
import type { DependencyReport } from './deps';
import type { AuditEntry } from './services';
import { ProfileSchema, redactSecrets, type Profile, type Settings } from './settings';
import type { SystemInfo } from './system';

// ---------------------------------------------------------------------------------------------
// Wizard state machine
// ---------------------------------------------------------------------------------------------

export const WIZARD_STEPS = [
  'detect', 'discover', 'profile', 'lan-discovery', 'inference', 'firmware-tooling', 'configure', 'smoke-test', 'ready',
] as const;
export type WizardStepId = (typeof WIZARD_STEPS)[number];

export const WIZARD_STEP_INFO: Record<WizardStepId, { title: string; description: string; skippable: boolean }> = {
  detect: { title: 'Detect this computer', description: 'Operating system, CPU, GPU and memory, disks, audio, MIDI and USB devices.', skippable: false },
  discover: { title: 'Find existing tools', description: 'Ollama and its models, Blender, compilers, Ghidra and other tools already installed.', skippable: false },
  profile: { title: 'Choose a profile', description: 'Standalone (default), private network or developer.', skippable: false },
  'lan-discovery': { title: 'Private network servers', description: 'Optional: find and test inference servers on your own network.', skippable: true },
  inference: { title: 'Local AI', description: 'Provision Ollama and a 4–7B model, or reuse what is installed.', skippable: false },
  'firmware-tooling': { title: 'Firmware tooling', description: 'Compiler toolchain, and imports for tools FM1box may not redistribute.', skippable: true },
  configure: { title: 'Configure', description: 'Workspace, cache and model folders, device profile, audio and MIDI routing.', skippable: false },
  'smoke-test': { title: 'Smoke test', description: 'Check inference, a tool call, a firmware build, the emulator, audio/MIDI and device detection.', skippable: false },
  ready: { title: 'Ready', description: 'Setup is complete.', skippable: false },
};

export type StepStatus = 'pending' | 'active' | 'done' | 'failed' | 'skipped';

const StepStateSchema = z.object({
  status: z.enum(['pending', 'active', 'done', 'failed', 'skipped']),
  attempts: z.number().int().nonnegative(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  /** The step was running when the app stopped (or setup was cancelled) and must be run again. */
  interrupted: z.boolean(),
  summary: z.string().nullable(),
  error: z.object({ message: z.string(), remediation: z.string().nullable() }).nullable(),
  /** Small JSON result for the UI (never secrets). */
  data: z.unknown().optional(),
});
export type StepState = z.infer<typeof StepStateSchema>;

export const WizardStateSchema = z.object({
  version: z.literal(1),
  current: z.enum(WIZARD_STEPS),
  steps: z.object(Object.fromEntries(WIZARD_STEPS.map((s) => [s, StepStateSchema])) as Record<WizardStepId, typeof StepStateSchema>),
  profile: ProfileSchema.nullable(),
  cancelled: z.boolean(),
  /** The operator finished setup although the smoke test did not fully pass. */
  degraded: z.boolean(),
  completedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type WizardState = z.infer<typeof WizardStateSchema>;

export type WizardEvent =
  | { type: 'start'; step: WizardStepId }
  | { type: 'complete'; step: WizardStepId; summary?: string; data?: unknown }
  | { type: 'fail'; step: WizardStepId; error: string; remediation?: string; data?: unknown }
  | { type: 'skip'; step: WizardStepId; reason?: string }
  | { type: 'set-profile'; profile: Profile }
  | { type: 'back' }
  | { type: 'cancel' }
  | { type: 'resume' }
  | { type: 'repair'; step: WizardStepId }
  | { type: 'accept-degraded' }
  | { type: 'reset' };

export class WizardError extends Error {
  constructor(readonly code: 'wrong_step' | 'not_skippable' | 'cancelled' | 'invalid_transition' | 'not_ready', message: string) {
    super(message);
    this.name = 'WizardError';
  }
}

const blankStep = (): StepState => ({ status: 'pending', attempts: 0, startedAt: null, finishedAt: null, interrupted: false, summary: null, error: null });

export function initialWizardState(now: string = new Date().toISOString()): WizardState {
  return {
    version: 1,
    current: 'detect',
    steps: Object.fromEntries(WIZARD_STEPS.map((s) => [s, blankStep()])) as Record<WizardStepId, StepState>,
    profile: null,
    cancelled: false,
    degraded: false,
    completedAt: null,
    updatedAt: now,
  };
}

const indexOf = (s: WizardStepId) => WIZARD_STEPS.indexOf(s);
const settled = (s: StepState) => s.status === 'done' || s.status === 'skipped';

/** First step that still needs work; 'ready' when everything before it is settled. */
function firstUnsettled(steps: Record<WizardStepId, StepState>): WizardStepId {
  for (const id of WIZARD_STEPS) if (id !== 'ready' && !settled(steps[id])) return id;
  return 'ready';
}

function withStep(state: WizardState, id: WizardStepId, patch: Partial<StepState>): WizardState {
  return { ...state, steps: { ...state.steps, [id]: { ...state.steps[id], ...patch } } };
}

/** A smoke check that did not run to a verdict (blocked or skipped), as recorded in the smoke-test step. */
export interface UnverifiedCheck { id: string; title: string; status: 'blocked' | 'skipped'; remediation: string | null }

/**
 * Checks of the finished smoke-test step that never ran to a verdict. Read from the step's own
 * persisted data, so the answer survives a restart and needs no separate report file.
 */
export function unverifiedChecks(state: WizardState): UnverifiedCheck[] {
  const step = state.steps['smoke-test'];
  if (step.status !== 'done' || !Array.isArray(step.data)) return [];
  const out: UnverifiedCheck[] = [];
  for (const r of step.data as { id?: unknown; title?: unknown; status?: unknown; remediation?: unknown }[]) {
    if (!r || (r.status !== 'blocked' && r.status !== 'skipped')) continue;
    out.push({ id: String(r.id), title: typeof r.title === 'string' ? r.title : String(r.id), status: r.status, remediation: typeof r.remediation === 'string' && r.remediation ? r.remediation : null });
  }
  return out;
}

/** Move to the next step that needs work; marks `ready` done when nothing is left. */
function advance(state: WizardState, now: string): WizardState {
  let next = { ...state };
  // Standalone profile has no LAN step.
  if (next.profile === 'standalone' && next.steps['lan-discovery'].status === 'pending' && settled(next.steps.profile)) {
    next = withStep(next, 'lan-discovery', { status: 'skipped', summary: 'Not used in the standalone profile.', finishedAt: now });
  }
  const target = firstUnsettled(next.steps);
  next.current = target;
  if (target === 'ready') {
    const notRun = unverifiedChecks(next).length;
    const summary = next.degraded ? 'Ready with limitations.' : notRun ? `Ready, not fully verified: ${notRun} smoke check(s) could not run.` : 'Ready.';
    next = withStep(next, 'ready', { status: 'done', finishedAt: now, summary });
    next.completedAt = next.completedAt ?? now;
  }
  return next;
}

function requireCurrent(state: WizardState, step: WizardStepId, verb: string): void {
  if (state.cancelled) throw new WizardError('cancelled', `setup is cancelled; resume it before you ${verb} a step`);
  if (state.current !== step) throw new WizardError('wrong_step', `cannot ${verb} "${step}": the current step is "${state.current}"`);
}

/** Pure reducer. Throws WizardError on an illegal transition; never mutates `state`. */
export function wizardReducer(state: WizardState, event: WizardEvent, now: string = new Date().toISOString()): WizardState {
  let next: WizardState;
  switch (event.type) {
    case 'reset':
      return initialWizardState(now);

    case 'start': {
      requireCurrent(state, event.step, 'start');
      const s = state.steps[event.step];
      if (event.step === 'ready') throw new WizardError('invalid_transition', '"ready" is not a step that runs');
      if (s.status === 'active') return state;
      next = withStep(state, event.step, { status: 'active', attempts: s.attempts + 1, startedAt: now, finishedAt: null, interrupted: false, error: null });
      break;
    }

    case 'complete': {
      requireCurrent(state, event.step, 'complete');
      if (event.step === 'ready') throw new WizardError('invalid_transition', '"ready" completes by itself');
      const s = state.steps[event.step];
      next = withStep(state, event.step, {
        status: 'done', finishedAt: now, startedAt: s.startedAt ?? now, attempts: Math.max(1, s.attempts), interrupted: false, error: null,
        summary: event.summary ?? s.summary, ...(event.data !== undefined ? { data: event.data } : {}),
      });
      next = advance(next, now);
      break;
    }

    case 'fail': {
      requireCurrent(state, event.step, 'fail');
      const s = state.steps[event.step];
      next = withStep(state, event.step, {
        status: 'failed', finishedAt: now, attempts: Math.max(1, s.attempts), interrupted: false,
        error: { message: event.error, remediation: event.remediation ?? null },
        ...(event.data !== undefined ? { data: event.data } : {}),
      });
      break;
    }

    case 'skip': {
      requireCurrent(state, event.step, 'skip');
      if (!WIZARD_STEP_INFO[event.step].skippable) throw new WizardError('not_skippable', `"${event.step}" cannot be skipped`);
      next = withStep(state, event.step, { status: 'skipped', finishedAt: now, interrupted: false, error: null, summary: event.reason ?? 'Skipped.' });
      next = advance(next, now);
      break;
    }

    case 'set-profile': {
      next = { ...state, profile: event.profile };
      // Choosing a network profile after LAN discovery was auto-skipped brings the step back.
      if (event.profile !== 'standalone' && state.steps['lan-discovery'].status === 'skipped' && state.steps['lan-discovery'].summary === 'Not used in the standalone profile.') {
        next = withStep(next, 'lan-discovery', blankStep());
      }
      break;
    }

    case 'back': {
      if (state.cancelled) throw new WizardError('cancelled', 'setup is cancelled');
      let i = indexOf(state.current) - 1;
      // LAN discovery does not exist in the standalone profile: step over it.
      while (i >= 0 && WIZARD_STEPS[i] === 'lan-discovery' && state.profile === 'standalone') i--;
      if (i < 0) throw new WizardError('invalid_transition', 'already at the first step');
      const target = WIZARD_STEPS[i]!;
      next = withStep(state, target, { status: 'pending', interrupted: false, error: null });
      if (state.steps[state.current].status === 'active') next = withStep(next, state.current, { status: 'pending', interrupted: true });
      next = { ...next, current: target, completedAt: null };
      if (next.steps.ready.status === 'done') next = withStep(next, 'ready', blankStep());
      break;
    }

    case 'cancel': {
      next = { ...state, cancelled: true };
      for (const id of WIZARD_STEPS) if (next.steps[id].status === 'active') next = withStep(next, id, { status: 'pending', interrupted: true });
      break;
    }

    case 'resume': {
      next = { ...state, cancelled: false };
      for (const id of WIZARD_STEPS) if (next.steps[id].status === 'active') next = withStep(next, id, { status: 'pending', interrupted: true });
      if (!next.completedAt) next = { ...next, current: firstUnsettled(next.steps) };
      break;
    }

    case 'repair': {
      if (event.step === 'ready') throw new WizardError('invalid_transition', 'repair a step before "ready", for example "smoke-test"');
      const s = state.steps[event.step];
      next = withStep({ ...state, cancelled: false }, event.step, { ...blankStep(), attempts: s.attempts, data: s.data });
      // Whatever is repaired, the result is verified again.
      if (event.step !== 'smoke-test') next = withStep(next, 'smoke-test', { ...blankStep(), attempts: next.steps['smoke-test'].attempts });
      next = withStep(next, 'ready', blankStep());
      next = { ...next, current: event.step, completedAt: null, degraded: false };
      break;
    }

    case 'accept-degraded': {
      if (state.cancelled) throw new WizardError('cancelled', 'setup is cancelled');
      if (state.current !== 'smoke-test' || state.steps['smoke-test'].status !== 'failed') {
        throw new WizardError('invalid_transition', 'continuing with limitations is only possible after a failed smoke test');
      }
      next = withStep({ ...state, degraded: true }, 'smoke-test', { status: 'done', summary: 'Finished with limitations: not every check passed.' });
      next = advance(next, now);
      break;
    }
  }
  return { ...next, updatedAt: now };
}

/** Like wizardReducer but returns the error instead of throwing. */
export function tryWizardEvent(state: WizardState, event: WizardEvent, now?: string): { ok: true; state: WizardState } | { ok: false; code: string; message: string } {
  try {
    return { ok: true, state: wizardReducer(state, event, now) };
  } catch (err) {
    if (err instanceof WizardError) return { ok: false, code: err.code, message: err.message };
    throw err;
  }
}

/**
 * Load persisted wizard state after a restart. A step that was running is marked interrupted and must
 * run again; an unreadable document starts setup over (reported through `recovered`).
 */
export function restoreWizardState(persisted: unknown, now: string = new Date().toISOString()): { state: WizardState; recovered: 'fresh' | 'resumed' | 'reset-invalid' } {
  if (persisted === null || persisted === undefined) return { state: initialWizardState(now), recovered: 'fresh' };
  const parsed = WizardStateSchema.safeParse(persisted);
  if (!parsed.success) return { state: initialWizardState(now), recovered: 'reset-invalid' };
  let state = parsed.data;
  const wasCancelled = state.cancelled;
  state = wizardReducer(state, { type: 'resume' }, now);
  return { state: { ...state, cancelled: wasCancelled }, recovered: 'resumed' };
}

/** UI-ready summary of the wizard state, computed by wizardView(). */
export interface WizardView {
  current: WizardStepId;
  index: number;
  total: number;
  /** 0..1 over the steps before "ready". */
  fraction: number;
  ready: boolean;
  /** The operator finished setup although a smoke check failed. */
  degraded: boolean;
  /**
   * Smoke checks that never ran (blocked or skipped) in the finished smoke test. A ready state with
   * entries here is "ready, not fully verified": what these checks stand for was not shown to work.
   */
  unverified: UnverifiedCheck[];
  /** Every smoke check ran and passed: the only state that may be presented as fully verified. */
  verified: boolean;
  cancelled: boolean;
  canSkip: boolean;
  canGoBack: boolean;
  failed: WizardStepId[];
  interrupted: WizardStepId[];
}

/** Derived, UI-ready view of the wizard state (progress, ready / degraded / unverified, what can be done). */
export function wizardView(state: WizardState): WizardView {
  const work = WIZARD_STEPS.filter((s) => s !== 'ready');
  const settledCount = work.filter((s) => settled(state.steps[s])).length;
  const unverified = unverifiedChecks(state);
  const smoke = state.steps['smoke-test'];
  const smokeData = Array.isArray(smoke.data) ? (smoke.data as { status?: unknown }[]) : [];
  return {
    current: state.current,
    index: indexOf(state.current),
    total: WIZARD_STEPS.length,
    fraction: settledCount / work.length,
    ready: state.steps.ready.status === 'done' && !!state.completedAt,
    degraded: state.degraded,
    unverified,
    verified: smoke.status === 'done' && !state.degraded && smokeData.length > 0 && smokeData.every((r) => r?.status === 'pass'),
    cancelled: state.cancelled,
    canSkip: WIZARD_STEP_INFO[state.current].skippable && !state.cancelled,
    canGoBack: indexOf(state.current) > 0 && !state.cancelled,
    failed: WIZARD_STEPS.filter((s) => state.steps[s].status === 'failed'),
    interrupted: WIZARD_STEPS.filter((s) => state.steps[s].interrupted),
  };
}

// ---------------------------------------------------------------------------------------------
// Smoke test
// ---------------------------------------------------------------------------------------------

export const SMOKE_CHECK_IDS = ['localInference', 'toolCall', 'firmwareBuild', 'emulatorLaunch', 'audioMidi', 'deviceDetection'] as const;
export type SmokeCheckId = (typeof SMOKE_CHECK_IDS)[number];
/** pass / fail are verdicts; skipped = deliberately not run; blocked = could not be run (missing component or hardware). */
export type SmokeStatus = 'pass' | 'fail' | 'skipped' | 'blocked';

export interface SmokeCheckOutcome {
  status: SmokeStatus;
  detail: string;
  remediation?: string;
  /** Small machine-readable evidence (latency, artifact path, device id…). */
  evidence?: unknown;
}
export interface SmokeCheckContext {
  signal: AbortSignal;
  /** Outcomes of checks that already ran. */
  previous: Partial<Record<SmokeCheckId, SmokeCheckResult>>;
}
export type SmokeCheck = (ctx: SmokeCheckContext) => Promise<SmokeCheckOutcome> | SmokeCheckOutcome;
/** Injected by the desktop app from the packages that own each capability. */
export type SmokeChecks = Partial<Record<SmokeCheckId, SmokeCheck>>;

export interface SmokeCheckResult extends SmokeCheckOutcome {
  id: SmokeCheckId;
  title: string;
  remediation: string;
  durationMs: number;
}

export interface SmokeReport {
  startedAt: string;
  finishedAt: string;
  results: SmokeCheckResult[];
  counts: Record<SmokeStatus, number>;
  /** pass = every check passed; fail = at least one failed; incomplete = no failure but something was skipped or blocked. */
  verdict: 'pass' | 'fail' | 'incomplete';
  /** Whether the wizard may treat the step as successful: no failure and the required checks passed. */
  acceptable: boolean;
}

export const SMOKE_CHECK_INFO: Record<SmokeCheckId, { title: string; owner: string; required: boolean; needs?: SmokeCheckId; defaultRemediation: string }> = {
  localInference: {
    title: 'Local inference', owner: '@fm1box/agent', required: true,
    defaultRemediation: 'Open Settings → Local AI: check that Ollama is running and a model is downloaded, then repair this step.',
  },
  toolCall: {
    title: 'Model tool call', owner: '@fm1box/agent', required: true, needs: 'localInference',
    defaultRemediation: 'The selected model did not produce a valid tool call. Pick the recommended model in Settings → Local AI and run the test again.',
  },
  firmwareBuild: {
    title: 'Reference firmware build (or verified fixture)', owner: '@fm1box/sdk', required: false,
    defaultRemediation: 'Install the zig toolchain in Setup → Firmware tooling. Target (FM-1) builds additionally need the JieLi toolchain you import yourself.',
  },
  emulatorLaunch: {
    title: 'Emulator launch', owner: '@fm1box/twin', required: false,
    defaultRemediation: 'Open the Twin panel and check its log; export diagnostics if it does not start.',
  },
  audioMidi: {
    title: 'Audio and MIDI', owner: '@fm1box/twin', required: false,
    defaultRemediation: 'Choose an audio output and MIDI input in Settings → Audio/MIDI, and check that the device is not in exclusive use by another program.',
  },
  deviceDetection: {
    title: 'FM-1 device detection', owner: '@fm1box/bridge', required: false,
    defaultRemediation: 'Connect the FM-1 with a USB data cable and power it on. This check is optional: everything except backup and flashing works without a device.',
  },
};

/**
 * Run the injected checks in order. A missing check is BLOCKED (never passed); a thrown error or a
 * timeout is FAIL; cancelling marks the remaining checks SKIPPED. Every non-pass carries a remediation.
 */
export async function runSmokeTest(
  checks: SmokeChecks,
  opts: { signal?: AbortSignal; timeoutMs?: number; only?: SmokeCheckId[]; onProgress?: (done: number, total: number, last: SmokeCheckResult | null, running: SmokeCheckId | null) => void; now?: () => number } = {},
): Promise<SmokeReport> {
  const now = opts.now ?? (() => Date.now());
  const ids = SMOKE_CHECK_IDS.filter((id) => !opts.only || opts.only.includes(id));
  const startedAt = new Date(now()).toISOString();
  const results: SmokeCheckResult[] = [];
  const previous: Partial<Record<SmokeCheckId, SmokeCheckResult>> = {};
  const timeoutMs = opts.timeoutMs ?? 120_000;

  for (const id of ids) {
    const info = SMOKE_CHECK_INFO[id];
    const t0 = now();
    opts.onProgress?.(results.length, ids.length, results.at(-1) ?? null, id);
    let outcome: SmokeCheckOutcome;
    const check = checks[id];
    if (opts.signal?.aborted) {
      outcome = { status: 'skipped', detail: 'The smoke test was cancelled before this check ran.', remediation: 'Run the smoke test again.' };
    } else if (!check) {
      outcome = { status: 'blocked', detail: `This check is not available in this build: ${info.owner} did not provide it.`, remediation: `Blocked until ${info.owner} supplies the "${id}" check.` };
    } else if (info.needs && previous[info.needs] && previous[info.needs]!.status !== 'pass') {
      outcome = { status: 'blocked', detail: `Not run because "${SMOKE_CHECK_INFO[info.needs].title}" did not pass.`, remediation: previous[info.needs]!.remediation };
    } else {
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        outcome = await Promise.race([
          Promise.resolve().then(() => check({ signal: controller.signal, previous })),
          new Promise<SmokeCheckOutcome>((resolve) => {
            timer = setTimeout(() => {
              controller.abort();
              resolve({ status: 'fail', detail: `Timed out after ${Math.round(timeoutMs / 1000)} s.` });
            }, timeoutMs);
          }),
          new Promise<SmokeCheckOutcome>((resolve) => {
            controller.signal.addEventListener('abort', () => {
              if (opts.signal?.aborted) resolve({ status: 'skipped', detail: 'Cancelled while running.', remediation: 'Run the smoke test again.' });
            }, { once: true });
          }),
        ]);
        if (!outcome || !['pass', 'fail', 'skipped', 'blocked'].includes(outcome.status)) {
          outcome = { status: 'fail', detail: 'The check returned no verdict.' };
        }
      } catch (err) {
        outcome = { status: 'fail', detail: err instanceof Error ? err.message : String(err), remediation: (err as { hint?: string } | null)?.hint };
      } finally {
        if (timer) clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
      }
    }
    const result: SmokeCheckResult = {
      id, title: info.title, status: outcome.status, detail: outcome.detail,
      remediation: outcome.status === 'pass' ? '' : outcome.remediation || info.defaultRemediation,
      durationMs: Math.max(0, now() - t0),
      ...(outcome.evidence !== undefined ? { evidence: outcome.evidence } : {}),
    };
    results.push(result);
    previous[id] = result;
  }
  opts.onProgress?.(results.length, ids.length, results.at(-1) ?? null, null);

  const counts: Record<SmokeStatus, number> = { pass: 0, fail: 0, skipped: 0, blocked: 0 };
  for (const r of results) counts[r.status]++;
  const verdict = counts.fail > 0 ? 'fail' : counts.pass === results.length ? 'pass' : 'incomplete';
  const requiredOk = results.filter((r) => SMOKE_CHECK_INFO[r.id].required).every((r) => r.status === 'pass');
  return { startedAt, finishedAt: new Date(now()).toISOString(), results, counts, verdict, acceptable: counts.fail === 0 && requiredOk };
}

// ---------------------------------------------------------------------------------------------
// Diagnostics bundle (one JSON file, no archive)
// ---------------------------------------------------------------------------------------------

export interface LogLine { at: string; level: 'debug' | 'info' | 'warn' | 'error'; scope: string; message: string; data?: unknown }

export interface DiagnosticsInput {
  appVersion: string;
  generatedAt?: string;
  system: SystemInfo | null;
  dependencies: DependencyReport[] | null;
  settings: Settings;
  /** Names of stored secrets (never their values). */
  secretNames?: string[];
  wizard: WizardState | null;
  smokeReport?: SmokeReport | null;
  services?: unknown;
  provisioning?: unknown;
  recentLogs: LogLine[];
  auditLog: AuditEntry[];
}

export interface DiagnosticsBundle {
  format: 'fm1box-diagnostics';
  formatVersion: 1;
  generatedAt: string;
  appVersion: string;
  /** Stated so a reader knows what was deliberately left out. */
  excludes: string[];
  system: SystemInfo | null;
  dependencies: DependencyReport[] | null;
  settings: Settings;
  secretNames: string[];
  wizard: WizardState | null;
  smokeReport: SmokeReport | null;
  services: unknown;
  provisioning: unknown;
  recentLogs: LogLine[];
  auditLog: AuditEntry[];
}

/** Assemble the diagnostics export. Settings hold no secrets by construction; everything is scrubbed again anyway. */
export function buildDiagnosticsBundle(input: DiagnosticsInput): DiagnosticsBundle {
  return redactSecrets({
    format: 'fm1box-diagnostics' as const,
    formatVersion: 1 as const,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    appVersion: input.appVersion,
    excludes: ['secret values (API keys, LAN tokens)', 'project contents', 'conversations', 'device backups'],
    system: input.system,
    dependencies: input.dependencies,
    settings: input.settings,
    secretNames: input.secretNames ?? [],
    wizard: input.wizard,
    smokeReport: input.smokeReport ?? null,
    services: input.services ?? null,
    provisioning: input.provisioning ?? null,
    recentLogs: input.recentLogs.slice(-500),
    auditLog: input.auditLog.slice(-1000),
  });
}

// ---------------------------------------------------------------------------------------------
// Uninstall plan
// ---------------------------------------------------------------------------------------------

/** Stable ids of what "Remove FM1box data" can delete (`optional` ids are only deleted when ticked). */
export type RemovableId = 'credentials' | 'managed-tools' | 'download-cache' | 'diagnostics' | 'logs' | 'settings' | 'models' | 'cache';

/** One entry of the removal plan: a folder, a set of files in a folder, or (path null) OS credential entries. */
export interface UninstallItem {
  /** Set for items "Remove FM1box data" deletes; absent for items that are only listed (preserved). */
  id?: RemovableId;
  path: string | null;
  /** When set, only these files inside `path` are deleted, never the folder itself. */
  files?: string[];
  what: string;
  why: string;
}
/**
 * What "Remove FM1box data" (app.removeData) deletes and what it never touches, plus what the program
 * uninstaller itself does as far as the host knows. Nothing here is deleted by merely reading the plan.
 */
export interface UninstallPlan {
  /** Deleted by "Remove FM1box data". */
  removes: UninstallItem[];
  /** Never deleted by FM1box, neither by "Remove FM1box data" nor by the uninstaller. */
  preserves: UninstallItem[];
  /** Deleted by "Remove FM1box data" only when the operator ticks them. */
  optional: UninstallItem[];
  /** Whether the program uninstaller also deletes the app data folder: true / false as configured by the host, null when the host did not say. */
  installerRemovesAppData: boolean | null;
  notes: string[];
}

/** Paths and facts buildUninstallPlan needs (all supplied by the runtime service). */
export interface UninstallInput {
  userDataDir: string;
  managedToolsDir: string;
  logsDir: string;
  /** Diagnostics exports written to the app folder. */
  diagnosticsDir: string;
  /** Default download / build cache in the app folder (used when settings.directories.cache is not set). */
  defaultCacheDir: string;
  /** Runtime state files in the app data folder (settings, setup state, smoke report, provisioning state). */
  stateFiles: string[];
  settings: Settings;
  /** Default workspace when settings.directories.workspace is not set. */
  defaultWorkspaceDir: string;
  /** Model store FM1box created for its managed Ollama (null when the user's own Ollama store is used). */
  managedModelsDir: string | null;
  /** Installs FM1box found but did not create (never touched). */
  externalInstalls: { name: string; path: string | null }[];
  secretNames: string[];
  /** From the host: does the program uninstaller delete the app data folder? null when unknown. */
  installerRemovesAppData?: boolean | null;
}

/** Path containment, case-insensitive and separator-agnostic (`child` equal to `parent` counts as inside). */
export const isInsidePath = (child: string, parent: string): boolean => {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const c = norm(child);
  const p = norm(parent);
  return c === p || c.startsWith(`${p}/`);
};
const baseName = (p: string): string => p.replace(/\\/g, '/').split('/').filter(Boolean).at(-1) ?? p;

/**
 * What "Remove FM1box data" deletes and what it leaves. User projects are always preserved: an item that
 * lies inside the workspace, or contains it, is moved to `preserves` instead of being deleted.
 */
export function buildUninstallPlan(input: UninstallInput): UninstallPlan {
  const workspace = input.settings.directories.workspace ?? input.defaultWorkspaceDir;
  const removes: UninstallItem[] = [
    { id: 'credentials', path: null, what: `Stored credentials (${input.secretNames.length ? input.secretNames.join(', ') : 'none stored'})`, why: 'Deleted from the encrypted credential store so no secret outlives FM1box.' },
    { id: 'managed-tools', path: input.managedToolsDir, what: 'Managed tools (Ollama copy, zig toolchain)', why: 'Downloaded by FM1box; can be provisioned again.' },
    { id: 'logs', path: input.logsDir, what: 'Logs and the network audit log', why: 'Application data.' },
    { id: 'diagnostics', path: input.diagnosticsDir, what: 'Diagnostics exports saved in the app folder', why: 'Application data.' },
    { id: 'settings', path: input.userDataDir, files: input.stateFiles.map(baseName), what: 'Settings, setup progress and the last smoke-test and download state', why: 'FM1box starts with first-run setup afterwards.' },
  ];
  if (!input.settings.directories.cache) removes.push({ id: 'download-cache', path: input.defaultCacheDir, what: 'Download and build cache', why: 'Can be rebuilt.' });
  const preserves: UninstallItem[] = [
    { path: workspace, what: 'Your projects (workspace folder)', why: 'User projects are never deleted by FM1box.' },
  ];
  for (const e of input.externalInstalls) preserves.push({ path: e.path, what: e.name, why: 'Installed by you, not by FM1box.' });
  for (const dir of input.settings.toolchains.jieliDirs) preserves.push({ path: dir, what: 'JieLi toolchain folder', why: 'Imported by you; FM1box only references it.' });
  if (input.settings.toolchains.ghidraDir) preserves.push({ path: input.settings.toolchains.ghidraDir, what: 'Ghidra', why: 'Imported by you.' });
  if (input.settings.toolchains.blenderPath) preserves.push({ path: input.settings.toolchains.blenderPath, what: 'Blender', why: 'Imported by you.' });

  const optional: UninstallItem[] = [];
  const models = input.settings.directories.models ?? input.managedModelsDir;
  if (models) optional.push({ id: 'models', path: models, what: 'Downloaded AI models', why: 'Large and reusable by another Ollama; kept unless you tick this.' });
  if (input.settings.directories.cache) optional.push({ id: 'cache', path: input.settings.directories.cache, what: 'Download and build cache (your chosen folder)', why: 'Can be rebuilt.' });

  // Never delete the workspace or anything that contains it.
  const safe = (item: UninstallItem): boolean => !item.path || item.files !== undefined || !(isInsidePath(workspace, item.path) || isInsidePath(item.path, workspace));
  for (const list of [removes, optional]) {
    for (let i = list.length - 1; i >= 0; i--) {
      const item = list[i]!;
      if (safe(item)) continue;
      list.splice(i, 1);
      preserves.push({ path: item.path, what: item.what, why: 'Kept because it contains or lies inside your workspace folder.' });
    }
  }

  const installer = input.installerRemovesAppData ?? null;
  const notes: string[] = [];
  notes.push(installer === false
    ? 'The program uninstaller removes the program files only. It leaves everything listed under "Deleted by Remove FM1box data" in place, including stored credentials. Use "Remove FM1box data" before uninstalling if you want it gone.'
    : installer === true
      ? 'The program uninstaller also deletes the app data folder. Your workspace folder is kept.'
      : 'Whether the program uninstaller also deletes the app data folder is not known to this build. Use "Remove FM1box data" before uninstalling to be sure.');
  notes.push('Other FM1box components may keep their own data in the app data folder (for example the firmware library). "Remove FM1box data" deletes only the items listed here.');
  if (isInsidePath(workspace, input.userDataDir)) notes.push('The workspace folder is inside the app data folder: it is kept, and only the listed items around it are deleted.');
  notes.push('Models pulled into your own Ollama store stay there and remain usable from Ollama.');
  return { removes, preserves, optional, installerRemovesAppData: installer, notes };
}

/** What "Remove FM1box data" (app.removeData) did, item by item. */
export interface RemoveDataResult {
  removed: { id: string; path: string | null; what: string }[];
  /** Listed but not removed (for example a file another program still holds open), with the reason. */
  failed: { id: string; path: string | null; what: string; error: string }[];
  /** Credential names that were deleted from the credential store. */
  credentialsDeleted: string[];
  /** FM1box must be restarted: its in-memory state still describes the deleted data. */
  restartRequired: true;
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

/** Result of `system.components` (`injected: false` when the desktop did not list its components). */
export interface ComponentsReport {
  injected: boolean;
  checkedAt: string;
  components: (BundledComponent & { state: 'found' | 'missing'; bytes: number | null })[];
}

/** Result of the `setup.state` / `setup.advance` / `setup.repair` tools. */
export interface SetupView {
  state: WizardState;
  view: WizardView;
  steps: { id: WizardStepId; title: string; description: string; skippable: boolean }[];
  smokeReport: SmokeReport | null;
}
