/**
 * @fm1box/motion/node — flow.* and motion.* tools (main process).
 *
 * Every edit goes through `host.apply(command, ctx)` so it is attributed (user/agent), validated and
 * undoable. Results are compact: ids, short labels and counts; detail is fetched with a second call.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import { z } from 'zod';
import {
  cmd, displayGeometry, getHardwareProfile, newId, type FlowEdge, type HardwareProfile, type Motion, type Project, type Trigger,
} from '@fm1box/project-model';
import { loadProjectAssets } from '@fm1box/canvas/node';
import { defineTool, fail, type HostServices, type ToolRegistry } from '@fm1box/tools';
import { motionCmd } from './commands';
import { estimateMotionCost, motionEnvFor, renderTargetFromProfile, type MotionCost } from './cost';
import { emitFlowC, FlowEmitError } from './emit';
import {
  controlsForTrigger, formatTrigger, parseTrigger, simulateFlow, validateFlow, type FlowFinding, type FlowScriptItem, type FlowStep,
} from './flow';
import { GUARD_EVENT_VALUE, isValidVariableName, normalizeCondition, parseGuard } from './guard';
import {
  checkMotion, createPresetMotion, hashFrame, motionDuration, motionRequirements, motionToTracks, parseColor565, renderTransitionFrame,
  rgb565ToRgba, solidFrame, spriteSheetFromRaster, testPatternFrame, type SpriteSheet,
} from './motion';
import { decodePng, encodePng, rgbaToRgb565 } from './node-png';
import { applyPreset, materializeMotion, setMotionDuration } from './timeline';

const EasingSchema = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'step', 'bounce']);
const DirectionSchema = z.enum(['left', 'right', 'up', 'down']);
const KindSchema = z.enum(['none', 'slide', 'fade', 'wipe', 'scroll', 'sprite', 'custom']);
const PropertySchema = z.enum(['x', 'y', 'w', 'h', 'opacity', 'clipX', 'clipY', 'clipW', 'clipH', 'frame', 'scrollX', 'scrollY']);
const TrackSchema = z.object({
  target: z.string().min(1).describe('"from", "to", "sprite" or a widget id'),
  property: PropertySchema,
  keyframes: z.array(z.object({ t: z.number().describe('ms from motion start'), value: z.number(), easing: EasingSchema.default('linear') })).max(255),
});
const TriggerSchema = z.object({
  type: z.enum(['button', 'encoder', 'midi', 'timer', 'state', 'boot']),
  ref: z.string().default('').describe('button/encoder: control id (e.g. "button.HOME"); midi: "note:60", "cc:1", "program"; state: variable name; timer: "" or "idle"'),
  event: z.string().default('press').describe('button: press|release|long|double; encoder: cw|ccw|press; midi note: on|off; timer: delay in ms, e.g. "1500"'),
  modifier: z.string().optional().describe('control id that must be held'),
});

const EventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('button'), control: z.string(), action: z.enum(['press', 'release', 'long', 'double']).default('press') }),
  z.object({ type: z.literal('encoder'), control: z.string(), action: z.enum(['cw', 'ccw', 'press']), steps: z.number().int().optional() }),
  z.object({
    type: z.literal('midi'), kind: z.enum(['note', 'cc', 'program']), note: z.number().int().min(0).max(127).optional(),
    on: z.boolean().optional(), velocity: z.number().int().min(0).max(127).optional(), controller: z.number().int().min(0).max(127).optional(),
    value: z.number().int().min(0).max(127).optional(), program: z.number().int().min(0).max(127).optional(),
  }),
  z.object({ type: z.literal('timer'), ms: z.number().int().min(0) }),
  z.object({ type: z.literal('state'), name: z.string(), value: z.number() }),
  z.object({ type: z.literal('boot') }),
  z.object({ type: z.literal('tick'), ms: z.number().int().min(0).max(3600000) }),
]);

const FrameSourceSchema = z.union([
  z.object({ color: z.string().describe('solid colour, e.g. "#102040"') }),
  z.object({ pattern: z.number().int().min(0).max(99).describe('built-in synthetic test pattern number') }),
  z.object({ path: z.string().describe('project-relative PNG or raw RGB565 file of exactly the display size'), format: z.enum(['png', 'rgb565le', 'rgb565be']).optional() }),
]);

function profileFor(project: Project): HardwareProfile {
  try {
    return getHardwareProfile(project.hardwareProfileId);
  } catch {
    return fail('unknown_hardware_profile', `Hardware profile "${project.hardwareProfileId}" is not available.`, { hint: 'Set the project hardware profile to a known one (e.g. "fm1").' });
  }
}

function countFindings(findings: FlowFinding[]): { errors: number; warnings: number } {
  return { errors: findings.filter((f) => f.severity === 'error').length, warnings: findings.filter((f) => f.severity === 'warning').length };
}

const compactFinding = (f: FlowFinding): Record<string, unknown> => ({
  severity: f.severity, code: f.code, message: f.message,
  ...(f.edgeId ? { edgeId: f.edgeId } : {}), ...(f.screenId ? { screenId: f.screenId } : {}), ...(f.hint ? { hint: f.hint } : {}),
});

function edgeSummary(project: Project, e: FlowEdge, profile: HardwareProfile | null): Record<string, unknown> {
  return {
    id: e.id, from: e.from, to: e.to, trigger: formatTrigger(e.trigger, profile),
    ...(e.condition ? { condition: e.condition } : {}), ...(e.motionId ? { motionId: e.motionId } : {}),
  };
}

function requireEdge(project: Project, edgeId: string): FlowEdge {
  const e = project.flow.edges.find((x) => x.id === edgeId);
  if (!e) fail('not_found', `Transition "${edgeId}" does not exist.`, { hint: `Known transitions: ${project.flow.edges.slice(0, 20).map((x) => x.id).join(', ') || '(none)'}. Call flow.get.` });
  return e!;
}

function requireMotion(project: Project, motionId: string): Motion {
  const m = project.motions[motionId];
  if (!m) fail('not_found', `Motion "${motionId}" does not exist.`, { hint: `Known motions: ${Object.keys(project.motions).slice(0, 20).join(', ') || '(none)'}. Create one with motion.create.` });
  return m!;
}

function requireScreen(project: Project, screenId: string, what: string): void {
  if (!project.screens[screenId]) {
    fail('not_found', `${what} screen "${screenId}" does not exist.`, { hint: `Screens: ${Object.keys(project.screens).slice(0, 30).join(', ') || '(none)'}` });
  }
}

/** Reject a transition that could never be built, with an actionable message. */
function checkEdgeParts(project: Project, profile: HardwareProfile, parts: { trigger?: Trigger; condition?: string | null; motionId?: string | null }): void {
  if (parts.trigger) {
    const pt = parseTrigger(parts.trigger);
    if (!pt.ok) fail('invalid_trigger', pt.message, { hint: 'See the trigger field descriptions of flow.addTransition.', retryable: true });
    else {
      const t = pt.trigger;
      if (t.type === 'button' || t.type === 'encoder') {
        const allowed = controlsForTrigger(profile, t.type);
        if (!allowed.some((c) => c.id === t.control)) {
          const exists = profile.controls.find((c) => c.id === t.control);
          fail('unknown_control', exists ? `"${t.control}" is a ${exists.type}, not usable for a ${t.type} trigger.` : `${profile.name} has no control "${t.control}".`, {
            hint: `${t.type} controls: ${allowed.filter((c) => c.type !== 'key').map((c) => c.id).join(', ')}${t.type === 'button' ? ', and keys key.00 .. key.26' : ''}`, retryable: true,
          });
        }
      }
      if (t.modifier && !controlsForTrigger(profile, 'modifier').some((c) => c.id === t.modifier)) {
        fail('unknown_control', `Modifier "${t.modifier}" is not a button on ${profile.name}.`, { hint: `Buttons: ${profile.controls.filter((c) => c.type === 'button').map((c) => c.id).join(', ')}`, retryable: true });
      }
      if (t.type === 'state' && !project.flow.variables.some((v) => v.name === t.variable)) {
        fail('unknown_variable', `State variable "${t.variable}" is not declared.`, { hint: 'Declare it first with flow.setVariable.', retryable: true });
      }
    }
  }
  if (parts.condition) {
    const pg = parseGuard(parts.condition);
    if (!pg.ok) {
      fail('invalid_condition', `Condition error at character ${pg.error.pos + 1}: ${pg.error.message}`, {
        hint: 'Conditions use state variables, whole numbers, == != < <= > >= && || ! and parentheses, e.g. "mode == 1 && !shift".', retryable: true,
      });
    } else {
      const unknown = pg.variables.filter((n) => n !== GUARD_EVENT_VALUE && !project.flow.variables.some((v) => v.name === n));
      if (unknown.length) fail('unknown_variable', `Condition uses undeclared state variable(s): ${unknown.join(', ')}.`, { hint: `Declared: ${project.flow.variables.map((v) => v.name).join(', ') || '(none)'}. Declare with flow.setVariable.`, retryable: true });
    }
  }
  if (parts.motionId) requireMotion(project, parts.motionId);
}

function compactCost(c: MotionCost): Record<string, unknown> {
  return {
    motionId: c.motionId, classification: c.classification, reason: c.reason,
    frames: c.frames, redrawHz: c.redrawHz, extraRamBytes: c.extraRamBytes, flashBytes: c.flashBytes,
    pixelsPerFrame: c.pixelsPerFrame.mean, blendOpsPerFrame: c.blendOpsPerFrame.mean, cpuCostPerFrame: c.cpuCostPerFrame.mean,
    frameMs: c.frameTimeMs.mean, peakFrameMs: c.frameTimeMs.peak, frameBudgetMs: c.frameBudgetMs, achievableHz: c.achievableHz,
    ...(c.alternative ? { alternative: c.alternative } : {}),
    confidence: c.confidence,
  };
}

function costOf(project: Project, motion: Motion, profile: HardwareProfile, redrawHz?: number): MotionCost {
  try {
    return estimateMotionCost(motion, renderTargetFromProfile(profile, { redrawHz }), { project });
  } catch (err) {
    return fail('cost_unavailable', (err as Error).message);
  }
}

function traceEntry(s: FlowStep): Record<string, unknown> {
  return {
    t: s.timeMs, event: s.event, outcome: s.outcome, screen: s.screen,
    ...(s.fired.length ? { fired: s.fired.map((f) => `${f.edgeId ?? 'controlMap'}: ${f.from} -> ${f.to}${f.motionId ? ` (${f.motionId}, ${f.durationMs} ms)` : ''}`) } : {}),
    ...(s.transition ? { transition: { from: s.transition.from, to: s.transition.to, motionId: s.transition.motionId, startMs: s.transition.startMs, durationMs: s.transition.durationMs } } : {}),
    ...(s.variableUpdates.length ? { vars: Object.fromEntries(s.variableUpdates.map((u) => [u.name, u.to])) } : {}),
    ...(s.notes.length ? { notes: s.notes } : {}),
  };
}

function toScript(events: z.infer<typeof EventSchema>[]): FlowScriptItem[] {
  return events.map((e, i): FlowScriptItem => {
    if (e.type !== 'midi') return e;
    const need = (v: number | undefined, field: string): number => {
      if (v === undefined) fail('invalid_input', `events[${i}]: a MIDI ${e.kind} event needs "${field}".`, { retryable: true });
      return v!;
    };
    if (e.kind === 'note') return { type: 'midi', kind: 'note', note: need(e.note, 'note'), on: e.on, velocity: e.velocity };
    if (e.kind === 'cc') return { type: 'midi', kind: 'cc', controller: need(e.controller, 'controller'), value: need(e.value, 'value') };
    return { type: 'midi', kind: 'program', program: need(e.program, 'program') };
  });
}

/** Register the flow.* and motion.* tools. */
export function registerMotionTools(registry: ToolRegistry, host: HostServices): void {
  // ---- flow: read -------------------------------------------------------------------------------
  registry.register(defineTool({
    name: 'flow.get', family: 'flow', version: '1.0.0', readOnly: true, permissions: ['project.read'],
    description: 'Screen flow summary: start screen, screens, transitions (id, from, to, trigger, condition, motion), state variables and problem counts. Pass screenId to list only transitions touching one screen.',
    input: z.object({ screenId: z.string().optional() }),
    handler: (input) => {
      const project = host.requireProject();
      const profile = profileFor(project);
      if (input.screenId) requireScreen(project, input.screenId, 'The');
      const edges = project.flow.edges.filter((e) => !input.screenId || e.from === input.screenId || e.to === input.screenId);
      const order = [...new Set([...project.screenOrder, ...Object.keys(project.screens)])].filter((id) => project.screens[id]);
      return {
        initial: project.flow.initial ?? null,
        screens: order.map((id) => ({ id, name: project.screens[id]!.name, kind: project.screens[id]!.kind })),
        transitions: edges.map((e) => edgeSummary(project, e, profile)),
        variables: project.flow.variables,
        problems: countFindings(validateFlow(project, profile)),
      };
    },
  }));

  registry.register(defineTool({
    name: 'flow.validate', family: 'flow', version: '1.0.0', readOnly: true, permissions: ['project.read'],
    description: 'Check the screen flow: missing start screen, transitions to missing screens, unreachable screens, dead ends, ambiguous or shadowed triggers, unknown controls / motions / variables, invalid conditions. Also reports motions the device cannot play.',
    input: z.object({ limit: z.number().int().min(1).max(200).default(50) }),
    handler: (input) => {
      const project = host.requireProject();
      const profile = profileFor(project);
      const findings = validateFlow(project, profile);
      const geometry = displayGeometry(profile);
      const motionProblems: Record<string, unknown>[] = [];
      for (const m of Object.values(project.motions)) {
        for (const f of checkMotion(m, motionEnvFor(project, m, geometry))) motionProblems.push({ motionId: m.id, severity: f.severity, code: f.code, message: f.message });
      }
      const counts = countFindings(findings);
      return {
        ok: counts.errors === 0 && !motionProblems.some((f) => f.severity === 'error'),
        ...counts,
        findings: findings.slice(0, input.limit).map(compactFinding),
        ...(findings.length > input.limit ? { truncated: findings.length - input.limit } : {}),
        motionProblems: motionProblems.slice(0, input.limit),
      };
    },
  }));

  registry.register(defineTool({
    name: 'flow.simulate', family: 'flow', version: '1.0.0', readOnly: true, permissions: ['project.read'],
    description: 'Run an event script through the flow state machine from the start screen and return the trace of visited screens and transitions. Events: {type:"button",control,action}, {type:"encoder",control,action:"cw"|"ccw"}, {type:"midi",kind:"note"|"cc"|"program",...}, {type:"state",name,value}, {type:"boot"}, {type:"tick",ms} to let time pass (timers, transition ends, long presses).',
    input: z.object({
      events: z.array(EventSchema).max(500),
      duringTransition: z.enum(['snap', 'ignore', 'queue']).default('snap'),
      synthesizeGestures: z.boolean().default(true).describe('derive long / double presses from press + release + tick timing'),
      limit: z.number().int().min(1).max(500).default(100).describe('maximum trace entries returned'),
    }),
    handler: (input) => {
      const project = host.requireProject();
      const trace = simulateFlow(project, toScript(input.events), { profile: profileFor(project), duringTransition: input.duringTransition, synthesizeGestures: input.synthesizeGestures });
      return {
        start: project.flow.initial ?? null,
        visited: trace.visited,
        final: { screen: trace.final.screen, timeMs: trace.final.timeMs, variables: trace.final.variables, transition: trace.final.transition },
        trace: trace.steps.slice(0, input.limit).map(traceEntry),
        ...(trace.steps.length > input.limit ? { truncated: trace.steps.length - input.limit } : {}),
        ...(trace.problems.length ? { problems: trace.problems.slice(0, 20).map(compactFinding) } : {}),
      };
    },
  }));

  // ---- flow: edit -------------------------------------------------------------------------------
  registry.register(defineTool({
    name: 'flow.addTransition', family: 'flow', version: '1.0.0', permissions: ['project.write'],
    description: 'Add a transition between two screens. trigger = {type, ref, event, modifier?}; optional condition over state variables (e.g. "mode == 1 && !shift") and motionId.',
    input: z.object({
      from: z.string(), to: z.string(), trigger: TriggerSchema,
      condition: z.string().optional(), motionId: z.string().optional(), id: z.string().regex(/^[A-Za-z0-9_.-]+$/).max(64).optional(),
    }),
    summarize: (i) => `Add transition ${i.from} -> ${i.to}`,
    handler: (input, ctx) => {
      const project = host.requireProject();
      const profile = profileFor(project);
      requireScreen(project, input.from, 'Source');
      requireScreen(project, input.to, 'Target');
      checkEdgeParts(project, profile, { trigger: input.trigger, condition: input.condition, motionId: input.motionId });
      const id = input.id ?? newId('edge');
      if (project.flow.edges.some((e) => e.id === id)) fail('duplicate_id', `A transition with id "${id}" already exists.`, { retryable: true });
      const edge: FlowEdge = {
        id, from: input.from, to: input.to,
        trigger: { type: input.trigger.type, ref: input.trigger.ref, event: input.trigger.event, ...(input.trigger.modifier ? { modifier: input.trigger.modifier } : {}) },
        ...(input.condition && input.condition.trim() !== '' ? { condition: input.condition.trim() } : {}),
        ...(input.motionId ? { motionId: input.motionId } : {}),
      };
      host.apply(cmd.addFlowEdge(project, edge), ctx);
      const after = host.requireProject();
      const findings = validateFlow(after, profile).filter((f) => f.edgeId === id);
      return { edgeId: id, transition: edgeSummary(after, edge, profile), ...(findings.length ? { findings: findings.map(compactFinding) } : {}) };
    },
  }));

  registry.register(defineTool({
    name: 'flow.updateTransition', family: 'flow', version: '1.0.0', permissions: ['project.write'],
    description: 'Change a transition: from, to, trigger, condition (null clears it) or motionId (null = cut).',
    input: z.object({
      edgeId: z.string(), from: z.string().optional(), to: z.string().optional(), trigger: TriggerSchema.optional(),
      condition: z.string().nullable().optional(), motionId: z.string().nullable().optional(),
    }),
    summarize: (i) => `Edit transition ${i.edgeId}`,
    handler: (input, ctx) => {
      const project = host.requireProject();
      const profile = profileFor(project);
      requireEdge(project, input.edgeId);
      if (input.from !== undefined) requireScreen(project, input.from, 'Source');
      if (input.to !== undefined) requireScreen(project, input.to, 'Target');
      checkEdgeParts(project, profile, { trigger: input.trigger, condition: input.condition, motionId: input.motionId });
      const patch: Partial<Omit<FlowEdge, 'id'>> = {};
      if (input.from !== undefined) patch.from = input.from;
      if (input.to !== undefined) patch.to = input.to;
      if (input.trigger) patch.trigger = { type: input.trigger.type, ref: input.trigger.ref, event: input.trigger.event, ...(input.trigger.modifier ? { modifier: input.trigger.modifier } : {}) };
      if (input.condition !== undefined) patch.condition = input.condition === null || input.condition.trim() === '' ? undefined : input.condition.trim();
      if (input.motionId !== undefined) patch.motionId = input.motionId === null ? undefined : input.motionId;
      if (Object.keys(patch).length === 0) fail('invalid_input', 'Nothing to change: pass at least one of from, to, trigger, condition, motionId.', { retryable: true });
      host.apply(cmd.updateFlowEdge(project, input.edgeId, patch), ctx);
      const after = host.requireProject();
      const findings = validateFlow(after, profile).filter((f) => f.edgeId === input.edgeId);
      return { edgeId: input.edgeId, transition: edgeSummary(after, requireEdge(after, input.edgeId), profile), ...(findings.length ? { findings: findings.map(compactFinding) } : {}) };
    },
  }));

  registry.register(defineTool({
    name: 'flow.removeTransition', family: 'flow', version: '1.0.0', permissions: ['project.write'],
    description: 'Delete a transition from the screen flow (undoable).',
    input: z.object({ edgeId: z.string() }),
    summarize: (i) => `Delete transition ${i.edgeId}`,
    handler: (input, ctx) => {
      const project = host.requireProject();
      requireEdge(project, input.edgeId);
      host.apply(cmd.removeFlowEdge(project, input.edgeId), ctx);
      return { removed: input.edgeId, transitions: host.requireProject().flow.edges.length };
    },
  }));

  registry.register(defineTool({
    name: 'flow.setInitial', family: 'flow', version: '1.0.0', permissions: ['project.write'],
    description: 'Set the start screen shown at boot.',
    input: z.object({ screenId: z.string() }),
    summarize: (i) => `Set start screen to ${i.screenId}`,
    handler: (input, ctx) => {
      const project = host.requireProject();
      requireScreen(project, input.screenId, 'The');
      host.apply(cmd.setFlowInitial(input.screenId), ctx);
      return { initial: input.screenId };
    },
  }));

  registry.register(defineTool({
    name: 'flow.setVariable', family: 'flow', version: '1.0.0', permissions: ['project.write'],
    description: 'Declare a state variable (32-bit integer) usable in transition conditions, change its initial value, or remove it with remove: true.',
    input: z.object({ name: z.string(), initial: z.number().int().min(-2147483648).max(2147483647).default(0), remove: z.boolean().default(false) }),
    summarize: (i) => (i.remove ? `Delete variable ${i.name}` : `Set variable ${i.name} = ${i.initial}`),
    handler: (input, ctx) => {
      const project = host.requireProject();
      const exists = project.flow.variables.some((v) => v.name === input.name);
      if (input.remove) {
        if (!exists) fail('not_found', `State variable "${input.name}" is not declared.`);
        const users = project.flow.edges.filter((e) => {
          const pg = parseGuard(e.condition);
          return (pg.ok && pg.variables.includes(input.name)) || (e.trigger.type === 'state' && e.trigger.ref === input.name);
        }).map((e) => e.id);
        if (users.length) fail('in_use', `State variable "${input.name}" is used by transition(s): ${users.slice(0, 10).join(', ')}.`, { hint: 'Change or remove those transitions first.' });
        host.apply(motionCmd.removeFlowVariable(project, input.name), ctx);
      } else {
        if (!isValidVariableName(input.name) || input.name === GUARD_EVENT_VALUE) {
          fail('invalid_input', `"${input.name}" is not a valid variable name.`, { hint: 'Use letters, digits, "_" and "." (not starting with a digit); "true", "false" and "_value" are reserved.', retryable: true });
        }
        host.apply(motionCmd.setFlowVariable(project, input.name, input.initial), ctx);
      }
      return { variables: host.requireProject().flow.variables, [input.remove ? 'removed' : exists ? 'updated' : 'added']: input.name };
    },
  }));

  registry.register(defineTool({
    name: 'flow.emitC', family: 'flow', version: '1.0.0', readOnly: true, permissions: ['project.read'],
    description: 'Preview the generated firmware code for the flow: statistics plus a slice of one file (fm1box_flow_tables.c by default). Sizes are estimates; the C runtime matches the simulator in host-compiler tests but has not been built for or run on the device.',
    input: z.object({
      file: z.enum(['fm1box_flow_tables.c', 'fm1box_flow_tables.h', 'fm1box_flow.h', 'fm1box_flow.c']).default('fm1box_flow_tables.c'),
      offset: z.number().int().min(0).default(0).describe('first line (0-based)'),
      limit: z.number().int().min(1).max(400).default(60).describe('lines to return'),
    }),
    handler: (input) => {
      const project = host.requireProject();
      try {
        const out = emitFlowC(project, { profile: profileFor(project) });
        const file = out.files.find((f) => f.path === input.file)!;
        const lines = file.content.split('\n');
        return {
          stats: out.stats,
          files: out.files.map((f) => ({ path: f.path, bytes: f.content.length, lines: f.content.split('\n').length, generated: f.generated })),
          preview: { file: file.path, offset: input.offset, totalLines: lines.length, text: lines.slice(input.offset, input.offset + input.limit).join('\n') },
        };
      } catch (err) {
        if (err instanceof FlowEmitError) {
          return fail('flow_invalid', err.message, { hint: 'Run flow.validate and fix the errors, then call flow.emitC again.', details: err.findings.slice(0, 10).map(compactFinding) });
        }
        throw err;
      }
    },
  }));

  // ---- motion -----------------------------------------------------------------------------------
  registry.register(defineTool({
    name: 'motion.list', family: 'motion', version: '1.0.0', readOnly: true, permissions: ['project.read'],
    description: 'List motions (transition animations) with kind, duration, where they are used and their estimated cost class (ok / expensive / unsupported).',
    input: z.object({}),
    handler: () => {
      const project = host.requireProject();
      const profile = profileFor(project);
      return {
        motions: Object.values(project.motions).map((m) => ({
          id: m.id, name: m.name, kind: m.kind, ...(m.kind === 'slide' || m.kind === 'wipe' || m.kind === 'scroll' ? { direction: m.direction } : {}),
          durationMs: motionDuration(m), easing: m.easing, tracks: m.tracks.length,
          usedBy: project.flow.edges.filter((e) => e.motionId === m.id).map((e) => e.id),
          cost: costOf(project, m, profile).classification,
        })),
      };
    },
  }));

  registry.register(defineTool({
    name: 'motion.create', family: 'motion', version: '1.0.0', permissions: ['project.write'],
    description: 'Create a motion from a preset: slide (new screen covers the old), scroll (both move together), wipe, fade, sprite (needs spriteAssetId) or none (cut). Optionally assign it to a transition. Returns its estimated cost.',
    input: z.object({
      preset: KindSchema, name: z.string().max(80).optional(), direction: DirectionSchema.default('left'),
      durationMs: z.number().min(0).max(60000).optional(), easing: EasingSchema.optional(), spriteAssetId: z.string().optional(),
      assignToEdgeId: z.string().optional(), id: z.string().regex(/^[A-Za-z0-9_.-]+$/).max(64).optional(),
    }),
    summarize: (i) => `Create ${i.preset} motion`,
    handler: (input, ctx) => {
      const project = host.requireProject();
      const profile = profileFor(project);
      const id = input.id ?? newId('motion');
      if (project.motions[id]) fail('duplicate_id', `A motion with id "${id}" already exists.`, { retryable: true });
      if (input.spriteAssetId && !project.assets[input.spriteAssetId]) {
        fail('not_found', `Asset "${input.spriteAssetId}" does not exist.`, { hint: `Sprite assets: ${Object.values(project.assets).filter((a) => a.kind === 'sprite').map((a) => a.id).join(', ') || '(none)'}` });
      }
      if (input.assignToEdgeId) requireEdge(project, input.assignToEdgeId);
      const motion = createPresetMotion(id, input.preset, { name: input.name, direction: input.direction, durationMs: input.durationMs, easing: input.easing, spriteAssetId: input.spriteAssetId });
      host.apply(input.assignToEdgeId ? motionCmd.putMotionOnEdge(project, motion, input.assignToEdgeId) : cmd.putMotion(motion), ctx);
      return { motionId: id, name: motion.name, ...(input.assignToEdgeId ? { assignedTo: input.assignToEdgeId } : {}), cost: compactCost(costOf(host.requireProject(), motion, profile)) };
    },
  }));

  registry.register(defineTool({
    name: 'motion.update', family: 'motion', version: '1.0.0', permissions: ['project.write'],
    description: 'Change a motion: name, duration, easing, preset kind/direction (drops custom tracks), explicit tracks (keyframe t in ms, opacity 0..255), or expandPreset: true to turn the preset into editable tracks.',
    input: z.object({
      motionId: z.string(), name: z.string().max(80).optional(), kind: KindSchema.optional(), direction: DirectionSchema.optional(),
      durationMs: z.number().min(0).max(60000).optional(), rescaleKeyframes: z.boolean().default(true),
      easing: EasingSchema.optional(), tracks: z.array(TrackSchema).max(64).optional(), spriteAssetId: z.string().nullable().optional(),
      expandPreset: z.boolean().optional(),
    }),
    summarize: (i) => `Edit motion ${i.motionId}`,
    handler: (input, ctx) => {
      const project = host.requireProject();
      const profile = profileFor(project);
      let motion: Motion = requireMotion(project, input.motionId);
      const before = motion;
      if (input.spriteAssetId) {
        if (!project.assets[input.spriteAssetId]) fail('not_found', `Asset "${input.spriteAssetId}" does not exist.`);
        motion = { ...motion, spriteAssetId: input.spriteAssetId };
      } else if (input.spriteAssetId === null) {
        const { spriteAssetId: _drop, ...rest } = motion;
        motion = rest;
      }
      if (input.name !== undefined) motion = { ...motion, name: input.name };
      if (input.kind !== undefined || input.direction !== undefined) {
        // changing the preset (or only its direction on a preset motion) replaces explicit tracks
        motion = input.kind !== undefined || motion.tracks.length === 0
          ? applyPreset(motion, input.kind ?? motion.kind, input.direction)
          : { ...motion, direction: input.direction! };
      }
      if (input.easing !== undefined) motion = { ...motion, easing: input.easing };
      if (input.durationMs !== undefined) motion = setMotionDuration(motion, input.durationMs, input.rescaleKeyframes);
      if (input.tracks !== undefined) motion = { ...motion, kind: input.tracks.length > 0 && input.kind === undefined ? 'custom' : motion.kind, tracks: input.tracks };
      const env = motionEnvFor(project, motion, displayGeometry(profile));
      if (input.expandPreset) motion = materializeMotion(motion, env);
      if (motion === before) fail('invalid_input', 'Nothing to change.', { retryable: true });
      host.apply(cmd.putMotion(motion), ctx);
      const findings = checkMotion(motion, env);
      return {
        motionId: motion.id, kind: motion.kind, durationMs: motionDuration(motion), tracks: motion.tracks.length,
        cost: compactCost(costOf(host.requireProject(), motion, profile)),
        ...(findings.length ? { findings: findings.map((f) => ({ severity: f.severity, code: f.code, message: f.message })) } : {}),
      };
    },
  }));

  registry.register(defineTool({
    name: 'motion.remove', family: 'motion', version: '1.0.0', permissions: ['project.write'],
    description: 'Delete a motion. If transitions use it, pass detach: true to turn those transitions into cuts in the same undo step.',
    input: z.object({ motionId: z.string(), detach: z.boolean().default(false) }),
    summarize: (i) => `Delete motion ${i.motionId}`,
    handler: (input, ctx) => {
      const project = host.requireProject();
      requireMotion(project, input.motionId);
      const users = project.flow.edges.filter((e) => e.motionId === input.motionId).map((e) => e.id);
      if (users.length && !input.detach) {
        fail('in_use', `Motion "${input.motionId}" is used by transition(s): ${users.slice(0, 10).join(', ')}.`, { hint: 'Pass detach: true to remove it from them, or assign another motion with flow.updateTransition.' });
      }
      host.apply(motionCmd.removeMotionAndDetach(project, input.motionId), ctx);
      return { removed: input.motionId, detachedFrom: users };
    },
  }));

  registry.register(defineTool({
    name: 'motion.cost', family: 'motion', version: '1.0.0', readOnly: true, permissions: ['project.read'],
    description: 'ESTIMATED cost of a motion on the device (frames, extra RAM, flash, pixels and blends per frame, relative CPU, estimated frame time in ms from an assumed display-bus and CPU clock) with ok / expensive / unsupported, the reason and a cheaper alternative. Omit motionId for a summary of all motions. Not measured on hardware.',
    input: z.object({ motionId: z.string().optional(), redrawHz: z.number().min(1).max(120).optional().describe('assumed app redraw rate (default 30; the real rate is unknown)') }),
    handler: (input) => {
      const project = host.requireProject();
      const profile = profileFor(project);
      if (!input.motionId) return { costs: Object.values(project.motions).map((m) => compactCost(costOf(project, m, profile, input.redrawHz))) };
      const c = costOf(project, requireMotion(project, input.motionId), profile, input.redrawHz);
      return {
        ...compactCost(c),
        durationMs: c.durationMs, twoFullFramesBytes: c.twoFullFramesBytes, spriteFlashBytes: c.spriteFlashBytes, tableBytes: c.tableBytes,
        peak: { pixels: c.pixelsPerFrame.peak, blendOps: c.blendOpsPerFrame.peak, bands: c.bandsPerFrame.peak, cpuCost: c.cpuCostPerFrame.peak },
        busBytesPerSecond: c.busBytesPerSecond,
        frameTimeMs: c.frameTimeMs, timingBasis: c.timingBasis,
        reasons: c.reasons, assumptions: c.assumptions,
        ...(c.findings.length ? { findings: c.findings.map((f) => ({ severity: f.severity, code: f.code, message: f.message })) } : {}),
      };
    },
  }));

  registry.register(defineTool({
    name: 'motion.renderFrames', family: 'motion', version: '1.0.0', permissions: ['project.read', 'project.write'], timeoutMs: 120000,
    description: 'Render frames of a motion between two test images into the project reports/motion/ folder (contact sheet PNG by default). from/to: {color}, {pattern} or {path} to a display-sized PNG / raw RGB565 file. Returns file paths and frame hashes.',
    input: z.object({
      motionId: z.string(),
      from: FrameSourceSchema.default({ pattern: 1 }), to: FrameSourceSchema.default({ pattern: 2 }),
      frames: z.number().int().min(2).max(32).default(5).describe('evenly spaced frames from 0 % to 100 %'),
      times: z.array(z.number().min(0)).max(32).optional().describe('explicit sample times in ms (overrides frames)'),
      output: z.enum(['sheet', 'frames']).default('sheet'),
      name: z.string().regex(/^[A-Za-z0-9_.-]+$/).max(64).optional(),
      ignoreWidgetTracks: z.boolean().default(false),
    }),
    summarize: (i) => `Render frames of motion ${i.motionId} into reports/motion/`,
    handler: (input, ctx) => {
      const project = host.requireProject();
      const profile = profileFor(project);
      const motion = requireMotion(project, input.motionId);
      const { width, height } = displayGeometry(profile);
      const env = motionEnvFor(project, motion, { width, height });
      const errors = checkMotion(motion, env).filter((f) => f.severity === 'error');
      if (errors.length) fail('motion_unsupported', errors[0]!.message, { hint: 'Fix the motion (motion.update) or see motion.cost for a cheaper alternative.' });
      const needs = motionRequirements(motion, env);
      if (needs.widgetTargets.length && !input.ignoreWidgetTracks) {
        fail('needs_screen_renderer', `Motion "${motion.id}" animates widgets (${needs.widgetTargets.join(', ')}); test images cannot show that.`, { hint: 'Pass ignoreWidgetTracks: true to render only the screen-level tracks, or preview it in the Timeline panel.' });
      }
      const load = (src: z.infer<typeof FrameSourceSchema>, label: string): Uint16Array => {
        if ('color' in src) {
          const c = parseColor565(src.color);
          if (c === null) fail('invalid_input', `${label}: "${src.color}" is not a hex colour like "#102040".`, { retryable: true });
          return solidFrame(c!, width, height);
        }
        if ('pattern' in src) return testPatternFrame(src.pattern, width, height);
        return loadImage(host, src.path, src.format, width, height, label);
      };
      const from = load(input.from, 'from');
      const to = load(input.to, 'to');
      let sprite: SpriteSheet | undefined;
      if (needs.sprite) {
        const asset = motion.spriteAssetId ? project.assets[motion.spriteAssetId] : undefined;
        if (!asset || !env.sprite) fail('motion_unsupported', 'The sprite asset of this motion is missing or has no size.');
        const { width: fw, height: fh, frames } = env.sprite!;
        if (extname(asset!.path).toLowerCase() === '.png') {
          // the same conversion every image asset gets (screen.render, screen.assetData, the Timeline
          // preview): RGB565 with colour-key transparency from the PNG alpha
          const loaded = loadProjectAssets(host, project, [asset!.id]);
          const img = loaded.assets[asset!.id];
          if (!img) fail('unreadable_image', `Sprite asset "${asset!.id}" could not be decoded: ${loaded.errors[asset!.id] ?? 'not an image'}.`);
          const sheet = spriteSheetFromRaster(img!, env.sprite!);
          if (!sheet) fail('size_mismatch', `Sprite asset "${asset!.id}" is ${img!.w}x${img!.h} (${img!.format}); expected an RGB565 sheet of ${frames} frames of ${fw}x${fh} stacked vertically.`);
          sprite = sheet!;
        } else {
          // raw RGB565 frames (no alpha, hence no colour key)
          const px = loadImage(host, asset!.path, undefined, fw, fh * frames, 'sprite asset', { width: fw * frames, height: fh, frames });
          sprite = { width: fw, height: fh, frames, pixels: px };
        }
      }
      const duration = motionDuration(motion);
      const times = (input.times ?? Array.from({ length: input.frames }, (_, i) => Math.round((duration * i) / (input.frames - 1)))).map((t) => Math.min(duration, Math.round(t)));
      const tracks = motionToTracks(motion, env);
      const rendered = times.map((tMs, i) => {
        ctx.progress(i / times.length);
        return renderTransitionFrame({ from, to, motion, tMs, width, height, sprite, tracks, widgetTracks: 'ignore' });
      });
      const base = `reports/motion/${input.name ?? motion.id.replace(/[^A-Za-z0-9_.-]/g, '_')}`;
      const files: string[] = [];
      const write = (rel: string, data: Buffer): void => {
        const abs = host.resolveInProject(rel);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, data);
        files.push(rel);
      };
      if (input.output === 'frames') {
        rendered.forEach((frame, i) => {
          const rgba = new Uint8Array(width * height * 4);
          rgb565ToRgba(frame, rgba);
          write(`${base}/frame-${String(i).padStart(2, '0')}-${times[i]}ms.png`, encodePng(width, height, rgba));
        });
      } else {
        const gap = 4;
        const cols = Math.min(rendered.length, 8);
        const rowsN = Math.ceil(rendered.length / cols);
        const sw = cols * width + (cols + 1) * gap;
        const sh = rowsN * height + (rowsN + 1) * gap;
        const sheet = new Uint8Array(sw * sh * 4).fill(0x30);
        const one = new Uint8Array(width * height * 4);
        rendered.forEach((frame, i) => {
          rgb565ToRgba(frame, one);
          const ox = gap + (i % cols) * (width + gap);
          const oy = gap + Math.floor(i / cols) * (height + gap);
          for (let y = 0; y < height; y++) sheet.set(one.subarray(y * width * 4, (y + 1) * width * 4), ((oy + y) * sw + ox) * 4);
        });
        write(`${base}.png`, encodePng(sw, sh, sheet));
      }
      return {
        files, width, height, durationMs: duration, times, hashes: rendered.map(hashFrame),
        cost: costOf(project, motion, profile).classification,
        note: 'Frames come from the reference compositor (same pixels the generated C is specified to produce); they are not captured from a device.',
      };
    },
  }));
}

/**
 * Load a display-sized image from inside the project as RGB565. `alt` describes an accepted second
 * layout (sprite sheets laid out horizontally), which is rearranged into vertically stacked frames.
 */
function loadImage(
  host: HostServices, relPath: string, format: 'png' | 'rgb565le' | 'rgb565be' | undefined, width: number, height: number, label: string,
  alt?: { width: number; height: number; frames: number },
): Uint16Array {
  const abs = host.resolveInProject(relPath);
  let bytes: Buffer;
  try {
    bytes = readFileSync(abs);
  } catch (err) {
    return fail('not_found', `${label}: cannot read "${relPath}" (${(err as NodeJS.ErrnoException).code ?? 'error'}).`, { hint: 'Paths are relative to the project folder.' });
  }
  const fmt = format ?? (extname(relPath).toLowerCase() === '.png' ? 'png' : 'rgb565le');
  if (fmt === 'png') {
    let png: ReturnType<typeof decodePng>;
    try {
      png = decodePng(bytes);
    } catch (err) {
      return fail('unreadable_image', `${label}: "${relPath}" could not be decoded: ${(err as Error).message}.`);
    }
    if (png.width === width && png.height === height) return rgbaToRgb565(png.rgba, width * height);
    if (alt && png.width === alt.width && png.height === alt.height) {
      const strip = rgbaToRgb565(png.rgba, alt.width * alt.height);
      const out = new Uint16Array(width * height);
      const fh = alt.height;
      for (let f = 0; f < alt.frames; f++) {
        for (let y = 0; y < fh; y++) out.set(strip.subarray(y * alt.width + f * width, y * alt.width + (f + 1) * width), (f * fh + y) * width);
      }
      return out;
    }
    return fail('size_mismatch', `${label}: "${relPath}" is ${png.width}x${png.height}, expected ${width}x${height}${alt ? ` (or ${alt.width}x${alt.height})` : ''}.`);
  }
  if (bytes.length !== width * height * 2) {
    return fail('size_mismatch', `${label}: "${relPath}" has ${bytes.length} bytes, expected ${width * height * 2} (${width}x${height} RGB565).`, { hint: 'Use a PNG, or raw 16-bit RGB565 pixels with no header.' });
  }
  const out = new Uint16Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = fmt === 'rgb565be' ? bytes.readUInt16BE(i * 2) : bytes.readUInt16LE(i * 2);
  return out;
}
