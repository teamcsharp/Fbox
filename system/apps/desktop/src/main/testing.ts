/**
 * Project tests and evidence reports (tool families `tests.*` and `evidence.*`).
 *
 * A project test is a named, deterministic script of tool calls with assertions on their machine-readable
 * results — the same tools the editors and the agent use (screen.render, dsp.render, flow.simulate,
 * twin.renderAudio, budget.report, build.run, …). Kinds (ui / midi / dsp / audio / storage / timing /
 * resource / build) are labels for reporting. A failing test produces a failure report with expected and
 * actual values, reproduction steps, relevant state, suspected cause and a corrective test.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { newId, type Project, type ProjectTest } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolRegistry, type ToolResult } from '@fm1box/tools';

const Assertion = z.object({
  /** Dot path into the step result, e.g. "analysis.peak" or "lines.0.status". Empty = the whole result. */
  path: z.string().default(''),
  op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'approx', 'matches', 'exists', 'absent', 'contains', 'length']),
  value: z.unknown().optional(),
  /** Absolute tolerance for `approx`. */
  tolerance: z.number().nonnegative().optional(),
  message: z.string().max(200).optional(),
});
const Step = z.object({
  tool: z.string().max(120),
  input: z.record(z.string(), z.unknown()).default({}),
  /** Expect the tool call itself to fail with this error code (negative tests). */
  expectError: z.string().optional(),
  expect: z.array(Assertion).default([]),
  /** Save a value from the result for later steps: name → path. Use as "$name" inside later inputs. */
  save: z.record(z.string(), z.string()).default({}),
});
/**
 * Schema of a project test script: 1–50 steps, each a tool call with an input (`"$name"` strings are replaced by
 * values saved from earlier steps), assertions on the result (or an expected error code for negative tests)
 * and values to save; plus the purpose and a suspected-cause hint used in failure reports.
 */
export const TestSpec = z.object({
  steps: z.array(Step).min(1).max(50),
  /** What the test protects, shown in failure reports. */
  purpose: z.string().max(300).optional(),
  suspectedCauseHint: z.string().max(300).optional(),
});
/** A parsed {@link TestSpec} (the `spec` of a `ProjectTest`). */
export type TestSpec = z.infer<typeof TestSpec>;

const READ_ONLY_FAMILIES_BLOCKLIST = new Set(['device.flash', 'device.restore', 'project.close', 'project.create', 'project.open', 'project.import', 'project.delete', 'tests.run', 'tests.add', 'tests.remove', 'policy.set', 'renderer.reply']);

function getPath(obj: unknown, path: string): unknown {
  if (!path) return obj;
  let cur: any = obj;
  for (const seg of path.split('.')) {
    if (cur == null) return undefined;
    cur = cur[/^\d+$/.test(seg) && Array.isArray(cur) ? Number(seg) : seg];
  }
  return cur;
}
function substitute(value: unknown, vars: Record<string, unknown>): unknown {
  if (typeof value === 'string' && value.startsWith('$') && value.slice(1) in vars) return vars[value.slice(1)];
  if (Array.isArray(value)) return value.map((v) => substitute(v, vars));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, vars)]));
  return value;
}
function check(a: z.infer<typeof Assertion>, actual: unknown): string | null {
  const v = a.value;
  const num = (x: unknown) => (typeof x === 'number' ? x : Number.NaN);
  switch (a.op) {
    case 'exists': return actual !== undefined && actual !== null ? null : 'expected a value';
    case 'absent': return actual === undefined || actual === null ? null : 'expected no value';
    case 'eq': return JSON.stringify(actual) === JSON.stringify(v) ? null : `expected ${JSON.stringify(v)}`;
    case 'ne': return JSON.stringify(actual) !== JSON.stringify(v) ? null : `expected anything but ${JSON.stringify(v)}`;
    case 'gt': return num(actual) > num(v) ? null : `expected > ${v}`;
    case 'gte': return num(actual) >= num(v) ? null : `expected ≥ ${v}`;
    case 'lt': return num(actual) < num(v) ? null : `expected < ${v}`;
    case 'lte': return num(actual) <= num(v) ? null : `expected ≤ ${v}`;
    case 'approx': return Math.abs(num(actual) - num(v)) <= (a.tolerance ?? 0) ? null : `expected ${v} ± ${a.tolerance ?? 0}`;
    case 'matches': return typeof actual === 'string' && new RegExp(String(v)).test(actual) ? null : `expected to match /${v}/`;
    case 'contains': return (typeof actual === 'string' && actual.includes(String(v))) || (Array.isArray(actual) && actual.some((x) => JSON.stringify(x) === JSON.stringify(v))) ? null : `expected to contain ${JSON.stringify(v)}`;
    case 'length': return (Array.isArray(actual) || typeof actual === 'string') && (actual as { length: number }).length === v ? null : `expected length ${v}`;
  }
}
const brief = (v: unknown, max = 400): string => { const s = JSON.stringify(v); return s === undefined ? 'undefined' : s.length > max ? `${s.slice(0, max)}…` : s; };

/** Result of one test step: the tool, whether every assertion held, its duration (ms) and each failed assertion. */
export interface StepOutcome { tool: string; ok: boolean; durationMs: number; failures: FailureDetail[] }
/** One failed expectation: what was expected, the actual value (JSON, truncated), and where (tool → result path). */
export interface FailureDetail { expected: string; actual: string; where: string }
/**
 * Outcome of one project test. FAIL = a step's call or assertion failed (or the step used a tool not allowed
 * in tests); BLOCKED = a step needs a tool that is not installed. Steps stop at the first failing one.
 */
export interface TestOutcome {
  id: string; name: string; kind: ProjectTest['kind']; status: 'PASS' | 'FAIL' | 'BLOCKED'; durationMs: number; steps: StepOutcome[];
  /** Present on FAIL / BLOCKED (mandate §20 failure-report fields). */
  failureReport?: {
    expected: string; actual: string; reproduction: string[]; state: { projectRevision: number; projectId: string }; suspectedCause: string; correctiveTest: string;
  };
}

async function runOne(registry: ToolRegistry, host: HostServices, test: ProjectTest, signal: AbortSignal): Promise<TestOutcome> {
  const started = Date.now();
  const spec = TestSpec.safeParse(test.spec);
  const store = host.requireStore();
  const base = { id: test.id, name: test.name, kind: test.kind };
  const state = { projectRevision: store.revision, projectId: store.project.id };
  if (!spec.success) {
    return { ...base, status: 'FAIL', durationMs: 0, steps: [], failureReport: { expected: 'a valid test spec', actual: spec.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), reproduction: [`tests.run {"ids":["${test.id}"]}`], state, suspectedCause: 'The test definition is malformed.', correctiveTest: 'Fix the spec with tests.add (same id).' } };
  }
  const vars: Record<string, unknown> = {};
  const steps: StepOutcome[] = [];
  const reproduction: string[] = [];
  let blocked: string | null = null;
  for (const step of spec.data.steps) {
    if (signal.aborted) break;
    const t0 = Date.now();
    const failures: FailureDetail[] = [];
    const input = substitute(step.input, vars) as Record<string, unknown>;
    reproduction.push(`${step.tool} ${brief(input, 300)}`);
    if (READ_ONLY_FAMILIES_BLOCKLIST.has(step.tool)) {
      failures.push({ expected: 'a tool that is allowed inside tests', actual: `${step.tool} may not be called from a project test`, where: step.tool });
      steps.push({ tool: step.tool, ok: false, durationMs: 0, failures });
      break;
    }
    if (!registry.has(step.tool)) {
      blocked = `Tool "${step.tool}" is not available in this installation.`;
      steps.push({ tool: step.tool, ok: false, durationMs: 0, failures: [{ expected: `tool ${step.tool}`, actual: 'not registered', where: step.tool }] });
      break;
    }
    // Tests run with the agent's permissions: anything needing approval is surfaced to the operator.
    const result: ToolResult = await registry.invoke(step.tool, input, { source: 'agent', signal });
    if (step.expectError) {
      if (result.ok) failures.push({ expected: `error ${step.expectError}`, actual: `succeeded: ${brief(result.data, 200)}`, where: step.tool });
      else if (result.error.code !== step.expectError) failures.push({ expected: `error ${step.expectError}`, actual: `error ${result.error.code}: ${result.error.message}`, where: step.tool });
    } else if (!result.ok) {
      failures.push({ expected: 'tool call succeeds', actual: `${result.error.code}: ${result.error.message}${result.error.hint ? ` (${result.error.hint})` : ''}`, where: step.tool });
    } else {
      for (const a of step.expect) {
        const actual = getPath(result.data, a.path);
        const problem = check(a, actual);
        if (problem) failures.push({ expected: `${a.path || '(result)'}: ${problem}${a.message ? ` — ${a.message}` : ''}`, actual: brief(actual, 200), where: `${step.tool} → ${a.path || '(result)'}` });
      }
      for (const [name, path] of Object.entries(step.save)) vars[name] = getPath(result.data, path);
    }
    steps.push({ tool: step.tool, ok: failures.length === 0, durationMs: Date.now() - t0, failures });
    if (failures.length) break;
  }
  const failed = steps.find((s) => !s.ok);
  const outcome: TestOutcome = { ...base, status: blocked ? 'BLOCKED' : failed ? 'FAIL' : 'PASS', durationMs: Date.now() - started, steps };
  if (failed) {
    const f = failed.failures[0]!;
    outcome.failureReport = {
      expected: f.expected, actual: f.actual, reproduction, state,
      suspectedCause: blocked ?? spec.data.suspectedCauseHint ?? `Step "${failed.tool}" did not meet its expectation; inspect its result at ${f.where}.`,
      correctiveTest: blocked ? `Install or enable the component that provides ${failed.tool}, then re-run this test.` : `Re-run tests.run {"ids":["${test.id}"]} after the fix; it must pass without changing the expectation.`,
    };
  }
  return outcome;
}

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((res) => execFile('git', args, { cwd, timeout: 5000, windowsHide: true }, (err, out) => res(err ? null : out.trim())));
}

/**
 * Register `tests.list`, `tests.add`, `tests.remove`, `tests.run`, `tests.lastReport` and `evidence.collect`.
 * Test steps run with the assistant's permissions (`source: 'agent'`), so anything that needs approval still
 * asks the operator; flashing, restore, project open/close/create/import, nested test runs, `policy.set` and
 * `renderer.reply` are refused inside tests. `tests.run` writes `reports/test-report.json`; `evidence.collect`
 * writes `reports/evidence-<timestamp>.json` (environment, project identity, git commit, tests, budget, build,
 * device status where those tools exist). Errors: `not_found` (no such test / no matching tests / no report).
 */
export function registerTestingTools(registry: ToolRegistry, host: HostServices, env: { appVersion: string }): void {
  const KINDS = ['ui', 'midi', 'dsp', 'audio', 'storage', 'timing', 'resource', 'build'] as const;
  const reportPath = () => host.resolveInProject('reports/test-report.json');

  registry.registerAll([
    defineTool({
      name: 'tests.list', family: 'tests', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'List the project tests (id, name, kind, number of steps).',
      input: z.object({}),
      handler: () => host.requireProject().tests.map((t) => ({ id: t.id, name: t.name, kind: t.kind, steps: Array.isArray((t.spec as { steps?: unknown[] }).steps) ? (t.spec as { steps: unknown[] }).steps.length : 0 })),
    }),
    defineTool({
      name: 'tests.add', family: 'tests', version: '1.0.0', permissions: ['project.write'],
      description: 'Add or replace a project test: a script of tool calls with assertions on their results (ops: eq ne gt gte lt lte approx matches exists absent contains length).',
      input: z.object({ id: z.string().max(60).optional(), name: z.string().min(1).max(80), kind: z.enum(KINDS), spec: TestSpec }),
      handler: (input, ctx) => {
        const project = host.requireProject();
        const id = input.id ?? newId('tst');
        const test: ProjectTest = { id, name: input.name, kind: input.kind, spec: input.spec as unknown as Record<string, unknown> };
        const idx = project.tests.findIndex((t) => t.id === id);
        host.apply({ label: `${idx >= 0 ? 'Update' : 'Add'} test "${input.name}"`, ops: idx >= 0 ? [{ op: 'set', path: ['tests', idx], value: test }] : [{ op: 'insert', path: ['tests'], index: project.tests.length, value: test }] }, ctx);
        return { id, replaced: idx >= 0 };
      },
    }),
    defineTool({
      name: 'tests.remove', family: 'tests', version: '1.0.0', permissions: ['project.write'],
      description: 'Remove a project test.',
      input: z.object({ id: z.string() }),
      handler: (input, ctx) => {
        const idx = host.requireProject().tests.findIndex((t) => t.id === input.id);
        if (idx < 0) fail('not_found', `No test "${input.id}"`, { hint: 'Call tests.list.' });
        host.apply({ label: 'Remove test', ops: [{ op: 'remove', path: ['tests'], index: idx }] }, ctx);
        return { removed: true };
      },
    }),
    defineTool({
      name: 'tests.run', family: 'tests', version: '1.0.0', permissions: ['project.read', 'project.write', 'exec'], timeoutMs: 30 * 60_000,
      description: 'Run project tests (all, by ids or by kind). Writes reports/test-report.json and returns pass/fail/blocked counts with failure reports.',
      input: z.object({ ids: z.array(z.string()).optional(), kind: z.enum(KINDS).optional() }),
      handler: async (input, ctx) => {
        const project: Project = host.requireProject();
        const selected = project.tests.filter((t) => (!input.ids || input.ids.includes(t.id)) && (!input.kind || t.kind === input.kind));
        if (!selected.length) fail('not_found', 'No matching tests.', { hint: 'Add tests with tests.add or call tests.list.' });
        const outcomes: TestOutcome[] = [];
        for (let i = 0; i < selected.length; i++) {
          if (ctx.signal.aborted) break;
          ctx.progress(i / selected.length, selected[i]!.name);
          outcomes.push(await runOne(registry, host, selected[i]!, ctx.signal));
        }
        const count = (s: TestOutcome['status']) => outcomes.filter((o) => o.status === s).length;
        const report = {
          ranAt: new Date().toISOString(), app: `fBox ${env.appVersion}`, platform: `${process.platform}/${process.arch}`,
          project: { id: project.id, name: project.name, revision: host.requireStore().revision },
          totals: { total: outcomes.length, pass: count('PASS'), fail: count('FAIL'), blocked: count('BLOCKED') }, outcomes,
        };
        await mkdir(host.resolveInProject('reports'), { recursive: true });
        await writeFile(reportPath(), JSON.stringify(report, null, 2), 'utf8');
        return {
          ...report.totals, reportPath: 'reports/test-report.json',
          results: outcomes.map((o) => ({ id: o.id, name: o.name, kind: o.kind, status: o.status, ms: o.durationMs, failure: o.failureReport ? { expected: o.failureReport.expected, actual: o.failureReport.actual, suspectedCause: o.failureReport.suspectedCause } : undefined })),
        };
      },
    }),
    defineTool({
      name: 'tests.lastReport', family: 'tests', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'The most recent test report with full failure reports (expected/actual, reproduction, state, suspected cause, corrective test).',
      input: z.object({ onlyFailures: z.boolean().default(true) }),
      handler: async (input) => {
        let report: any;
        try { report = JSON.parse(await readFile(reportPath(), 'utf8')); } catch { return fail('not_found', 'No test report yet.', { hint: 'Run tests.run first.' }); }
        if (input.onlyFailures) report.outcomes = report.outcomes.filter((o: TestOutcome) => o.status !== 'PASS');
        return report;
      },
    }),
    defineTool({
      name: 'evidence.collect', family: 'evidence', version: '1.0.0', permissions: ['project.read', 'fs.read', 'project.write'], timeoutMs: 120_000,
      description: 'Write an evidence bundle into reports/: environment, project identity + revision, source commit, last test report, budget, build manifest and artifact hashes where available.',
      input: z.object({ note: z.string().max(500).optional() }),
      handler: async (input, ctx) => {
        const project = host.requireProject();
        const dir = host.requireProjectDir();
        const optional = async (tool: string, args: unknown = {}) => {
          if (!registry.has(tool)) return { available: false as const, reason: `${tool} is not registered` };
          const r = await registry.invoke(tool, args, { source: 'system', signal: ctx.signal });
          return r.ok ? { available: true as const, data: r.data } : { available: false as const, reason: `${r.error.code}: ${r.error.message}` };
        };
        let tests: unknown = null;
        try { tests = JSON.parse(await readFile(reportPath(), 'utf8')); } catch { /* none */ }
        const bundle = {
          collectedAt: new Date().toISOString(), note: input.note ?? null,
          environment: { app: `fBox ${env.appVersion}`, platform: process.platform, arch: process.arch, electron: process.versions.electron, node: process.versions.node, system: await optional('system.detect') },
          project: { id: project.id, name: project.name, revision: host.requireStore().revision, hardwareProfileId: project.hardwareProfileId, firmware: project.firmware.map((f) => ({ id: f.id, name: f.name, version: f.version, role: f.role, license: f.provenance.license })) },
          source: { gitCommit: await git(dir, ['rev-parse', 'HEAD']), gitDirty: (await git(dir, ['status', '--porcelain']))?.length ? true : false },
          tests: tests ?? { available: false, reason: 'no test report' },
          budget: await optional('budget.report'),
          build: await optional('build.manifest'),
          artifacts: await optional('build.artifacts'),
          device: await optional('device.status'),
        };
        const name = `reports/evidence-${bundle.collectedAt.replace(/[:.]/g, '-')}.json`;
        await mkdir(join(dir, 'reports'), { recursive: true });
        await writeFile(host.resolveInProject(name), JSON.stringify(bundle, null, 2), 'utf8');
        return { path: name, sections: Object.fromEntries(Object.entries(bundle).map(([k, v]) => [k, v && typeof v === 'object' && 'available' in v ? (v as { available: boolean }).available : true])) };
      },
    }),
  ]);
}
