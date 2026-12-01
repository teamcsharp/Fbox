/**
 * Assistant view model (pure — no React, no DOM): event reduction, token-stream batching, the per-turn
 * "changes made" summary and the undo-turn plan. Everything the panel shows is derived here so it can be
 * tested without a browser.
 */
import { MAX_IMAGE_BYTES, inspectImage } from './image-info';
import type { AgentEvent, Blocker, PlanStep, TaskRecord, TaskStatus } from './session';

// ---------------------------------------------------------------------------------------------------
// Token stream batching
// ---------------------------------------------------------------------------------------------------

/** Accumulated text of the model reply currently streaming. */
export interface StreamSnapshot {
  /** Answer text so far. */
  content: string;
  /** Reasoning text so far. */
  thinking: string;
  /** Characters of structured-output JSON received (not shown as text). */
  rawChars: number;
}

/** StreamBatcher timing; the scheduler and clock are injectable for tests (default setTimeout / Date.now). */
export interface BatcherOptions {
  /** Minimum time between two sink calls. 34 ms ≈ 30 fps. */
  minIntervalMs?: number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
  now?: () => number;
}

/**
 * Collects streamed tokens and hands the accumulated text to `sink` at most ~30 times per second.
 * The sink writes to the DOM directly (textContent), so a token never causes a React render.
 */
export class StreamBatcher {
  private content = '';
  private thinking = '';
  private rawChars = 0;
  private dirty = false;
  private timer: unknown = null;
  private lastFlush = -Infinity;
  /** Number of sink calls so far (for tests and diagnostics). */
  flushes = 0;
  private readonly minIntervalMs: number;
  private readonly schedule: (fn: () => void, ms: number) => unknown;
  private readonly cancelTimer: (handle: unknown) => void;
  private readonly now: () => number;

  constructor(private readonly sink: (snapshot: StreamSnapshot) => void, opts: BatcherOptions = {}) {
    this.minIntervalMs = opts.minIntervalMs ?? 34;
    this.schedule = opts.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    this.cancelTimer = opts.cancel ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.now = opts.now ?? (() => Date.now());
  }

  /** Append streamed text; `raw` (structured JSON) is only counted. Schedules a sink call if none is pending. */
  push(channel: 'content' | 'thinking' | 'raw', text: string): void {
    if (!text) return;
    if (channel === 'content') this.content += text;
    else if (channel === 'thinking') this.thinking += text;
    else this.rawChars += text.length;
    this.dirty = true;
    if (this.timer !== null) return;
    const wait = Math.max(0, this.minIntervalMs - (this.now() - this.lastFlush));
    this.timer = this.schedule(() => { this.timer = null; this.flush(); }, wait);
  }

  /** Deliver pending text now (also called when a turn ends, so nothing is left in the buffer). */
  flush(): void {
    if (this.timer !== null) { this.cancelTimer(this.timer); this.timer = null; }
    if (!this.dirty) return;
    this.dirty = false;
    this.lastFlush = this.now();
    this.flushes++;
    this.sink(this.snapshot());
  }

  /** Current accumulated text (no side effects). */
  snapshot(): StreamSnapshot {
    return { content: this.content, thinking: this.thinking, rawChars: this.rawChars };
  }

  /** Start a new model reply: clears the buffers and tells the sink. */
  reset(): void {
    if (this.timer !== null) { this.cancelTimer(this.timer); this.timer = null; }
    this.content = '';
    this.thinking = '';
    this.rawChars = 0;
    this.dirty = false;
    this.sink(this.snapshot());
  }
}

// ---------------------------------------------------------------------------------------------------
// Conversation state
// ---------------------------------------------------------------------------------------------------

/** An attached image as shown in a user bubble. */
export interface AttachmentView {
  id: string;
  name: string;
  width: number | null;
  height: number | null;
  /** Object URL / data URL for the thumbnail (renderer only; absent for restored history). */
  preview?: string;
}

/** One tool call shown in an assistant turn, updated from `tool_call` / `tool_result` events. */
export interface ToolCard {
  callId: string;
  tool: string;
  stepId: string;
  /** Compact one-line rendering of the arguments. */
  args: string;
  status: 'running' | 'ok' | 'error';
  /** Clipped result preview. */
  result?: string;
  errorCode?: string;
  durationMs?: number;
  /** Id of the stored full result. */
  evidenceRef?: string;
}

/** Project changes made by one assistant turn, bounded by project revisions; the basis of "Undo turn". */
export interface TurnChanges {
  /** Project revision when the turn began (null = unknown / no project). */
  startRevision: number | null;
  /** Project revision when the turn ended. */
  endRevision: number | null;
  /** Labels of the project changes made in this turn, oldest first. */
  labels: string[];
  /** Set once the turn was undone (undo is offered only once). */
  undone: boolean;
}

/** An operator message in the conversation. */
export interface UserItem {
  kind: 'user';
  id: string;
  text: string;
  attachments: AttachmentView[];
}

/** One assistant turn: its text, tool cards, project changes, state, harness notes and speed metrics. */
export interface AssistantItem {
  kind: 'assistant';
  id: string;
  taskId: string | null;
  /** Final text of the turn (the live stream is rendered outside React while the turn runs). */
  text: string;
  tools: ToolCard[];
  changes: TurnChanges | null;
  state: 'running' | 'done' | 'paused' | 'blocked' | 'failed';
  /** Notes the harness reported during the turn (strategy switches, format downgrades). */
  notes: string[];
  metrics: { model: string; firstTokenMs: number | null; tokensPerSecond: number | null; totalMs: number; modelCalls: number } | null;
}

/** An entry of the conversation list. */
export type ChatItem = UserItem | AssistantItem;

/** Everything the assistant panel renders (except the live token stream), produced by reduceAssistant. */
export interface AssistantState {
  /** Task the conversation belongs to; events of other tasks are ignored. */
  taskId: string | null;
  /** `idle` before the first message. */
  status: TaskStatus | 'idle';
  phase: 'plan' | 'act' | 'verify' | 'idle';
  statusReason: string | null;
  items: ChatItem[];
  plan: PlanStep[];
  planSource: TaskRecord['planSource'];
  blocker: Blocker | null;
  /** Last send / task error shown above the composer (not set for an operator cancel). */
  error: string | null;
}

/** State of a new, empty conversation. */
export const EMPTY_STATE: AssistantState = {
  taskId: null, status: 'idle', phase: 'idle', statusReason: null, items: [], plan: [], planSource: null, blocker: null, error: null,
};

let itemSeq = 0;
const nextId = (prefix: string) => `${prefix}${++itemSeq}`;

/** One-line, bounded rendering of tool arguments for a card header. */
export function compactArgs(input: unknown, max = 96): string {
  if (input === undefined || input === null) return '';
  if (typeof input !== 'object') return String(input).slice(0, max);
  const parts: string[] = [];
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    let s: string;
    if (typeof v === 'string') s = v.length > 28 ? `"${v.slice(0, 27)}…"` : `"${v}"`;
    else if (v === null || typeof v !== 'object') s = String(v);
    else if (Array.isArray(v)) s = `[${v.length}]`;
    else s = '{…}';
    parts.push(`${k}: ${s}`);
  }
  const text = parts.join(', ');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Human duration from ms: "420 ms", "3.2 s", "42 s", "2 min 5 s"; "–" for null / non-finite. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '–';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

function lastAssistant(items: ChatItem[]): AssistantItem | null {
  for (let i = items.length - 1; i >= 0; i--) { const it = items[i]!; if (it.kind === 'assistant') return it; }
  return null;
}

function updateLastAssistant(state: AssistantState, fn: (a: AssistantItem) => AssistantItem): AssistantState {
  for (let i = state.items.length - 1; i >= 0; i--) {
    const it = state.items[i]!;
    if (it.kind === 'assistant') {
      const items = state.items.slice();
      items[i] = fn(it);
      return { ...state, items };
    }
  }
  return state;
}

/** Actions of reduceAssistant: task events, the send / start / fail lifecycle of a turn, undo, history load and reset. */
export type AssistantAction =
  | { type: 'event'; event: AgentEvent }
  /** The operator sent something: adds the user bubble and opens a running assistant turn. */
  | { type: 'send'; text: string; attachments: AttachmentView[]; startRevision: number | null }
  | { type: 'started'; taskId: string }
  | { type: 'send_failed'; message: string }
  /** The turn's streamed text and its measured project changes, recorded when the loop stops. */
  | { type: 'turn_end'; text: string; changes: TurnChanges | null }
  | { type: 'undone'; itemId: string }
  | { type: 'load'; state: AssistantState }
  | { type: 'reset' };

const TERMINAL: Record<string, AssistantItem['state']> = { done: 'done', paused: 'paused', blocked: 'blocked', failed: 'failed' };

/** Pure reducer for everything except tokens (those bypass React; see StreamBatcher). */
export function reduceAssistant(state: AssistantState, action: AssistantAction): AssistantState {
  switch (action.type) {
    case 'reset':
      return EMPTY_STATE;
    case 'load':
      return action.state;
    case 'send': {
      const user: UserItem = { kind: 'user', id: nextId('u'), text: action.text, attachments: action.attachments };
      const assistant: AssistantItem = {
        kind: 'assistant', id: nextId('a'), taskId: state.taskId, text: '', tools: [], notes: [], metrics: null, state: 'running',
        changes: { startRevision: action.startRevision, endRevision: null, labels: [], undone: false },
      };
      return { ...state, items: [...state.items, user, assistant], status: 'running', statusReason: null, blocker: null, error: null };
    }
    case 'started':
      return updateLastAssistant({ ...state, taskId: action.taskId }, (a) => ({ ...a, taskId: action.taskId }));
    case 'send_failed':
      return updateLastAssistant({ ...state, status: state.taskId ? state.status : 'idle', error: action.message }, (a) => (a.state === 'running' ? { ...a, state: 'failed', text: action.message } : a));
    case 'turn_end':
      return updateLastAssistant(state, (a) => ({ ...a, text: action.text || a.text, changes: action.changes ?? a.changes }));
    case 'undone':
      return { ...state, items: state.items.map((it) => (it.kind === 'assistant' && it.id === action.itemId && it.changes ? { ...it, changes: { ...it.changes, undone: true } } : it)) };
    case 'event': {
      const e = action.event;
      if (state.taskId && e.taskId !== state.taskId) return state; // another task's stream
      switch (e.type) {
        case 'token':
          return state;
        case 'plan':
          return { ...state, plan: e.steps, planSource: e.source };
        case 'status': {
          const next: AssistantState = { ...state, status: e.status, phase: e.phase, statusReason: e.reason ?? null, blocker: e.status === 'blocked' ? state.blocker : null };
          const terminal = TERMINAL[e.status];
          // Informational "running" events carry harness notes (strategy switch, format downgrade).
          const note = e.status === 'running' && e.reason ? e.reason : null;
          return updateLastAssistant(next, (a) => ({ ...a, state: terminal ?? 'running', notes: note && !a.notes.includes(note) ? [...a.notes, note] : a.notes }));
        }
        case 'blocked':
          return { ...state, blocker: { code: e.code, reason: e.reason, requiredAction: e.requiredAction } };
        case 'tool_call':
          return updateLastAssistant(state, (a) => ({ ...a, tools: [...a.tools, { callId: e.callId, tool: e.tool, stepId: e.stepId, args: compactArgs(e.input), status: 'running' }] }));
        case 'tool_result':
          return updateLastAssistant(state, (a) => ({
            ...a,
            tools: a.tools.map((t) => (t.callId === e.callId && t.status === 'running' ? { ...t, status: e.ok ? 'ok' : 'error', result: e.preview, errorCode: e.errorCode, durationMs: e.durationMs, evidenceRef: e.evidenceRef } : t)),
          }));
        case 'metrics':
          if (e.scope === 'model') {
            return updateLastAssistant(state, (a) => ({
              ...a,
              metrics: { model: e.model, firstTokenMs: a.metrics?.firstTokenMs ?? e.firstTokenMs, tokensPerSecond: e.tokensPerSecond ?? a.metrics?.tokensPerSecond ?? null, totalMs: (a.metrics?.totalMs ?? 0) + e.totalMs, modelCalls: (a.metrics?.modelCalls ?? 0) + 1 },
            }));
          }
          return state;
        default:
          return state;
      }
    }
    default:
      return state;
  }
}

/** True while the task runs or waits for an approval (the composer sends follow-ups instead of new tasks). */
export function isBusy(state: AssistantState): boolean {
  return state.status === 'running' || state.status === 'waiting_approval';
}

/** Rebuild the conversation from a stored task (task history / resume after restart). */
export function stateFromTask(task: {
  id: string; goal: string; status: TaskStatus; plan: PlanStep[]; planSource: TaskRecord['planSource']; blocker: Blocker | null; final: string | null;
  error: { code: string; message: string } | null;
  toolCalls: Array<{ id: string; stepId?: string; tool: string; ok: boolean; errorCode?: string; preview: string | null; evidenceRef?: string; durationMs?: number; input?: unknown }>;
  checkpoints: Array<{ stepId: string; projectRevision: number | null }>;
  turns?: Array<{ startRevision: number | null; firstStepId: string }>;
  attachments?: Array<{ id: string; name: string; width: number | null; height: number | null }>;
}): AssistantState {
  const turns = task.turns?.length ? task.turns : [{ startRevision: null, firstStepId: task.plan[0]?.id ?? 's1' }];
  const items: ChatItem[] = [];
  const stepIndex = (id: string) => task.plan.findIndex((s) => s.id === id);
  turns.forEach((turn, ti) => {
    const from = Math.max(0, stepIndex(turn.firstStepId));
    const to = ti + 1 < turns.length ? Math.max(from, stepIndex(turns[ti + 1]!.firstStepId)) : task.plan.length;
    const steps = task.plan.slice(from, to);
    const ids = new Set(steps.map((s) => s.id));
    const last = ti === turns.length - 1;
    const text = ti === 0 ? task.goal : (steps[0]?.title ?? '').replace(/^Follow-up:\s*/, '');
    items.push({ kind: 'user', id: nextId('u'), text, attachments: ti === 0 ? (task.attachments ?? []).map((a) => ({ id: a.id, name: a.name, width: a.width, height: a.height })) : [] });
    const end = [...task.checkpoints].reverse().find((c) => ids.has(c.stepId))?.projectRevision ?? null;
    const done = steps.length > 0 && steps.every((s) => s.status === 'done');
    items.push({
      kind: 'assistant', id: nextId('a'), taskId: task.id, notes: [], metrics: null,
      text: last ? (task.final ?? (task.error ? task.error.message : '')) : (steps[steps.length - 1]?.result ?? ''),
      tools: task.toolCalls.filter((c) => !c.stepId || ids.has(c.stepId)).filter((c) => (c.stepId ? true : last)).map((c) => ({
        callId: c.id, tool: c.tool, stepId: c.stepId ?? '', args: compactArgs(c.input), status: c.ok ? 'ok' as const : 'error' as const,
        result: c.preview ?? undefined, errorCode: c.errorCode, durationMs: c.durationMs, evidenceRef: c.evidenceRef,
      })),
      // Labels are read from the project history when the operator asks to undo; here only the bounds are known.
      changes: { startRevision: turn.startRevision, endRevision: end, labels: [], undone: false },
      state: !last || done ? 'done' : task.status === 'blocked' ? 'blocked' : task.status === 'failed' ? 'failed' : task.status === 'paused' ? 'paused' : 'running',
    });
  });
  return {
    taskId: task.id, status: task.status, phase: 'idle', statusReason: null, items, plan: task.plan, planSource: task.planSource,
    blocker: task.blocker, error: task.error && task.error.code !== 'cancelled' ? task.error.message : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// Changes made + undo turn
// ---------------------------------------------------------------------------------------------------

/** A project history entry as needed for undo checks: its label and who made it ("agent", "user", …). */
export interface HistoryEntryView {
  label: string;
  source: string;
}

/** Collapse repeated labels ("Move widget" ×4) while keeping first-seen order. */
export function summarizeLabels(labels: string[]): Array<{ label: string; count: number }> {
  const out: Array<{ label: string; count: number }> = [];
  for (const label of labels) {
    const hit = out.find((x) => x.label === label);
    if (hit) hit.count++;
    else out.push({ label, count: 1 });
  }
  return out;
}

/**
 * What a turn changed, from the project revision when it began, the revision when it ended and the project
 * history at that moment. Only the agent's own changes are listed.
 */
export function turnChanges(startRevision: number | null, endRevision: number | null, recent: HistoryEntryView[]): TurnChanges {
  const span = startRevision !== null && endRevision !== null ? Math.max(0, endRevision - startRevision) : 0;
  const labels = span > 0 ? recent.slice(-span).filter((h) => h.source === 'agent').map((h) => h.label) : [];
  return { startRevision, endRevision, labels, undone: false };
}

/** Result of planUndo: whether "Undo turn" is safe, and exactly which history entries it would undo. */
export interface UndoPlan {
  ok: boolean;
  /** Number of project.undo calls that return the project to the revision checkpoint at the start of the turn. */
  steps: number;
  /** Labels that will be undone, newest first. */
  labels: string[];
  /** Why undo is not offered (shown to the operator). */
  reason: string | null;
}

/**
 * Decide whether "Undo turn" is safe: the project must still be exactly where the turn left it, and the
 * newest history entries must all be the agent's — otherwise undoing would silently remove the operator's work.
 */
export function planUndo(changes: TurnChanges | null, current: { revision: number; recent: HistoryEntryView[] }): UndoPlan {
  const no = (reason: string): UndoPlan => ({ ok: false, steps: 0, labels: [], reason });
  if (!changes || changes.startRevision === null || changes.endRevision === null) return no('No project revision checkpoint was recorded for this turn.');
  if (changes.undone) return no('This turn has already been undone.');
  const steps = changes.endRevision - changes.startRevision;
  if (steps <= 0) return no('This turn made no project changes.');
  if (current.revision !== changes.endRevision) return no(`The project changed after this turn (it is at revision ${current.revision}; the turn ended at ${changes.endRevision}). Undo the later edits first.`);
  const mine = current.recent.slice(-steps);
  if (mine.length < steps) return no('The undo history no longer reaches back to the start of this turn.');
  if (mine.some((h) => h.source !== 'agent')) return no('Manual edits were made while the agent worked; undo step by step in the History panel instead.');
  return { ok: true, steps, labels: mine.map((h) => h.label).reverse(), reason: null };
}

/** Run an undo plan. Stops at the first undo that does not report the expected change. */
export async function runUndo(plan: UndoPlan, undo: () => Promise<{ undone: boolean; label: string | null }>): Promise<{ undone: number; stopped: string | null }> {
  let undone = 0;
  for (const expected of plan.labels) {
    const r = await undo();
    if (!r.undone) return { undone, stopped: 'Nothing left to undo.' };
    undone++;
    if (r.label !== null && r.label !== expected && r.label !== `Undo ${expected}`) return { undone, stopped: `Stopped: undid "${r.label}" where "${expected}" was expected.` };
  }
  return { undone, stopped: null };
}

// ---------------------------------------------------------------------------------------------------
// Attachments, providers
// ---------------------------------------------------------------------------------------------------

/** Check a picked / pasted / dropped file before reading it into memory and uploading it. */
export function checkImageBytes(bytes: Uint8Array): { ok: true; mime: string; width: number | null; height: number | null } | { ok: false; reason: string } {
  if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, reason: `The image is ${(bytes.length / 1e6).toFixed(1)} MB; the limit is ${Math.round(MAX_IMAGE_BYTES / 1e6)} MB.` };
  const info = inspectImage(bytes);
  if (!info) return { ok: false, reason: 'Only PNG and JPEG images can be attached.' };
  return { ok: true, mime: info.mime, width: info.width, height: info.height };
}

/** Base64 without building one huge argument list (works for multi-megabyte images). */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Find the image in a screenshot tool's result, whatever field the owning package used. */
export function imageFromToolResult(data: unknown): string | null {
  const looks = (v: unknown): v is string => typeof v === 'string' && (/^data:image\/(png|jpeg);base64,/.test(v) || /^(iVBORw0KGgo|\/9j\/)/.test(v));
  if (looks(data)) return data.replace(/^data:[^;,]+;base64,/, '');
  if (data && typeof data === 'object') {
    for (const key of ['pngBase64', 'png', 'base64', 'dataUrl', 'image', 'data', 'screenshot', 'jpegBase64']) {
      const v = (data as Record<string, unknown>)[key];
      if (looks(v)) return v.replace(/^data:[^;,]+;base64,/, '');
    }
  }
  return null;
}

/** Badge colour tone (same names as the editor kit's BadgeTone). */
export type Tone = 'default' | 'ok' | 'warn' | 'danger' | 'muted' | 'accent';

/** Badge for a provider state. Each state is distinct: an old server is not "offline", a bad key is not "down". */
export function providerBadge(state: string): { tone: Tone; label: string; meaning: string } {
  switch (state) {
    case 'reachable': return { tone: 'ok', label: 'reachable', meaning: 'The server answers and speaks an API the assistant can use.' };
    case 'incompatible': return { tone: 'warn', label: 'incompatible', meaning: 'The server answers, but not with a supported API or version.' };
    case 'unauthorized': return { tone: 'warn', label: 'unauthorized', meaning: 'The server needs a valid API key.' };
    case 'offline': return { tone: 'danger', label: 'offline', meaning: 'The server does not answer.' };
    case 'unset': return { tone: 'muted', label: 'no model', meaning: 'No model is assigned to this role.' };
    default: return { tone: 'muted', label: 'not probed', meaning: 'The server has not been contacted in this session.' };
  }
}

/** Status-line speed text, e.g. "first token 420 ms · 38.5 tok/s"; "not measured yet" before any call. */
export function speedReadout(m: { firstTokenMs: number | null; tokensPerSecond: number | null } | null | undefined): string {
  if (!m) return 'not measured yet';
  const first = m.firstTokenMs === null ? 'first token –' : `first token ${formatDuration(m.firstTokenMs)}`;
  const speed = m.tokensPerSecond === null ? '– tok/s' : `${m.tokensPerSecond.toFixed(1)} tok/s`;
  return `${first} · ${speed}`;
}
