/**
 * AgentSession — the harness loop: plan → act → verify, with persisted state.
 *
 * Designed for 4–7B local models: the model only chooses tools and arguments; everything else (planning
 * shortcuts, tool-family routing, validation, repair, compaction, loop detection, escalation) is deterministic.
 * State is saved after every completed action so a paused or crashed task continues from where it stopped.
 */
import type { ToolDef, ToolManifest, ToolResult } from '@fm1box/tools';
import { RouterError } from './routing';
import {
  DESCRIBE_TOOL, UNTRUSTED_RULE, buildCatalog, compactSchema, describeToolView, extractJson, routeFamilies, runModelTurn, toolSignature,
  wireName, wrapToolOutput,
  type FormatLevel, type ToolMode, type ToolResolver, type ToolView, type TurnOutcome, type ValidatedCall,
} from './strategy';
import { ProviderError, type ChatMessage, type ChatMetrics, type ModelOptions, type Provider, type Role, type RoleSlot } from './types';

/**
 * Task lifecycle: `running` (loop active), `waiting_approval` (a tool call awaits the operator's decision),
 * `paused` (resumable; also the state of a new, not yet started task), `blocked` (needs operator action, see
 * `blocker`), `done`, `failed` (terminal; includes cancelled).
 */
export type TaskStatus = 'running' | 'paused' | 'waiting_approval' | 'blocked' | 'done' | 'failed';

/** One step of a task's plan. */
export interface PlanStep {
  /** "s1", "s2", … in plan order. */
  id: string;
  title: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  /** Attempts made so far (bounded by maxStepRetries + 1). */
  attempts: number;
  /** The model's short result text for a finished step. */
  result?: string;
}

/** Audit record of one tool call made by a task. */
export interface ToolCallEntry {
  id: string;
  /** Plan step the call belongs to. */
  stepId: string;
  tool: string;
  /** Input as sent (large inputs are replaced by a preview; the full value is in the evidence file). */
  input: unknown;
  ok: boolean;
  /** Tool error code when `ok` is false. */
  errorCode?: string;
  /** Clipped result or error text, as shown in the UI. */
  preview: string;
  /** Id of the evidence file holding the full result. */
  evidenceRef?: string;
  /** ISO timestamp. */
  at: string;
  durationMs: number;
}

/** Pointer to a full tool result stored on disk (tasks/<id>/evidence/<ev>.json), so the record stays small. */
export interface EvidenceRef {
  id: string;
  kind: 'tool_result';
  tool: string;
  callId: string;
  /** Size of the stored JSON in bytes. */
  bytes: number;
  at: string;
}

/** Recorded after each completed step: where the task stood, for resume and per-turn change tracking. */
export interface Checkpoint {
  id: string;
  stepId: string;
  at: string;
  /** Project revision when the step completed; null when no project is open / not provided. */
  projectRevision: number | null;
  /** Conversation length at the checkpoint. */
  messageCount: number;
}

/** Why a task stopped with status `blocked` (e.g. a denied tool, an unset role, a step that kept failing). */
export interface Blocker {
  /** Stable machine-readable code (tool error code or harness code). */
  code: string;
  /** Precisely what stopped the task. */
  reason: string;
  /** What the operator has to do before resuming. */
  requiredAction: string;
}

/** Cumulative counters of a task. Tokens are as reported by the server; times in ms. */
export interface TaskMetrics {
  modelCalls: number;
  toolCalls: number;
  /** Malformed model replies that were sent back for repair. */
  repairs: number;
  /** Context compactions performed (see compactHistory). */
  compactions: number;
  promptTokens: number;
  completionTokens: number;
  /** Total wall time spent in model calls. */
  modelMs: number;
  lastFirstTokenMs: number | null;
  lastTokensPerSecond: number | null;
}

/**
 * The persisted state of one assistant task (tasks/<id>/task.json), saved after every completed action so a
 * paused or crashed task continues where it stopped.
 */
export interface TaskRecord {
  version: 1;
  id: string;
  goal: string;
  /** Role whose model runs the task (default `coding`). */
  role: Role;
  /** Tool-call strategy in use and the model it was negotiated for. */
  mode: ToolMode | null;
  model: { providerId: string; model: string } | null;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  plan: PlanStep[];
  /** Who made the plan: the operator, the planning model, the one-step shortcut, or the fallback after a bad plan. */
  planSource: 'operator' | 'model' | 'single' | 'fallback' | null;
  /** Compacted conversation (no system prompt; that is rebuilt from trusted state every turn). */
  messages: ChatMessage[];
  /** Deterministic summary of turns that were compacted away. */
  summary: string;
  toolCalls: ToolCallEntry[];
  evidence: EvidenceRef[];
  checkpoints: Checkpoint[];
  /** Tool families whose full schemas are loaded (router-selected or model-selected). */
  families: string[];
  /** Operator messages not yet delivered to the model. */
  inbox: string[];
  blocker: Blocker | null;
  /** Final answer shown to the operator when the task is done. */
  final: string | null;
  /** Why the task failed (`cancelled` when the operator cancelled it). */
  error: { code: string; message: string } | null;
  metrics: TaskMetrics;
  /** Monotonic counter for call / evidence / checkpoint ids. */
  seq: number;
  /** The one-time grounding challenge (a result claimed before any tool ran) has been used. */
  challenged?: boolean;
  /**
   * One entry per operator turn (the first goal, then each follow-up): the project revision when it began and
   * the first plan step it added. With the step checkpoints this bounds the project changes of a turn.
   */
  turns?: Array<{ at: string; startRevision: number | null; firstStepId: string }>;
  /** Why the strategy differs from what the model's capabilities suggest (e.g. the server ignored think:false). */
  modeReason?: string;
  /** Reference images the operator attached (stored by the service; tools take the id). */
  attachments?: TaskAttachment[];
}

/** Metadata of a reference image attached to a task (bytes are stored by the service; tools take the id). */
export interface TaskAttachment {
  /** Content-derived id. */
  id: string;
  name: string;
  /** image/png or image/jpeg. */
  mime: string;
  /** Pixel size when the header could be read. */
  width: number | null;
  height: number | null;
}

/**
 * Live task events streamed to the UI: model tokens, tool calls and results, plan changes, status / phase
 * changes, per-call and per-task metrics, and blockers.
 */
export type AgentEvent =
  | { type: 'token'; taskId: string; text: string; channel: 'content' | 'thinking' | 'raw' }
  | { type: 'tool_call'; taskId: string; callId: string; stepId: string; tool: string; input: unknown }
  | { type: 'tool_result'; taskId: string; callId: string; tool: string; ok: boolean; errorCode?: string; preview: string; durationMs: number; evidenceRef?: string }
  | { type: 'plan'; taskId: string; steps: PlanStep[]; source: TaskRecord['planSource'] }
  | { type: 'status'; taskId: string; status: TaskStatus; phase: 'plan' | 'act' | 'verify' | 'idle'; reason?: string }
  | { type: 'metrics'; taskId: string; scope: 'model'; model: string; firstTokenMs: number | null; totalMs: number; tokensPerSecond: number | null; promptTokens: number | null; completionTokens: number | null }
  | { type: 'metrics'; taskId: string; scope: 'task'; totals: TaskMetrics }
  | { type: 'blocked'; taskId: string; code: string; reason: string; requiredAction: string };

/** Persistence used by a session (the service's file store, or an in-memory store in tests). */
export interface TaskStore {
  save(task: TaskRecord): Promise<void>;
  /** null when no such task exists. */
  load(id: string): Promise<TaskRecord | null>;
  /** Store a full tool result; returns the bytes written. */
  saveEvidence(taskId: string, evidenceId: string, data: unknown): Promise<number>;
}

/** The part of ToolRegistry the session uses (a ToolRegistry instance satisfies it). */
export interface ToolInvoker {
  list(): ToolManifest[];
  get(name: string): ToolDef | undefined;
  invoke<T = unknown>(name: string, input: unknown, options: { source: 'agent'; signal?: AbortSignal; taskId?: string }): Promise<ToolResult<T>>;
}

/** A reserved model for one phase of work (the session-side view of a router Lease). Release it exactly once. */
export interface ModelLease {
  provider: Provider;
  slot: RoleSlot;
  /** Seconds the server should keep the model loaded after each request. */
  keepAliveSec?: number;
  release: () => void;
}

/** Collaborators of an AgentSession, injected by the service (or by tests). */
export interface SessionDeps {
  /** Tool registry; every call is made with source "agent", so policy and approvals apply. */
  tools: ToolInvoker;
  store: TaskStore;
  /** Reserve the model for a role (ModelRouter.acquire). */
  acquireModel: (role: Role, signal: AbortSignal) => Promise<ModelLease>;
  /** Decide the tool-call strategy for a model (from probed / verified capabilities). */
  toolModeFor: (provider: Provider, slot: RoleSlot) => Promise<ToolMode> | ToolMode;
  /** Live event sink (UI). */
  emit: (event: AgentEvent) => void;
  /** Current project revision for checkpoints and turn records. */
  getProjectRevision?: () => number | null;
  /** Predict the policy decision for a call so the task can show `waiting_approval` while the operator decides. */
  predictApproval?: (tool: string, input: unknown) => 'allow' | 'ask' | 'deny';
  /** Deterministic acceptance check for a finished step (e.g. project validation). */
  verifyStep?: (ctx: { task: TaskRecord; step: PlanStep; result: string }) => Promise<{ ok: boolean; reason?: string }> | { ok: boolean; reason?: string };
  /** Product-specific tool-family router. Default: keyword overlap with tool names and descriptions. */
  routeFamilies?: (text: string, views: ToolView[], max: number) => string[];
  /** Told when a model/server behaves unlike its advertised capabilities, so later tasks can start right. */
  reportQuirk?: (slot: RoleSlot, quirk: 'think_ignored') => void;
  /** Base64 of an attachment, for tasks whose own model is the vision model. */
  loadImage?: (attachmentId: string) => Promise<string | null>;
  /** Clock (tests). */
  now?: () => Date;
  /** Delay used between model retries (tests replace it). */
  sleep?: (ms: number) => Promise<void>;
}

/** Harness limits and behaviour switches; see DEFAULT_SESSION_OPTIONS for the defaults. */
export interface SessionOptions {
  /** Model turns allowed within one step attempt. */
  maxTurnsPerStep: number;
  /** Extra attempts for a failed step before escalating to `blocked`. */
  maxStepRetries: number;
  /** Repair prompts for a malformed model reply before the turn fails. */
  maxRepairs: number;
  /** Upper bound on plan length. */
  maxPlanSteps: number;
  /** Retries for a transient provider failure (offline / HTTP 5xx) before escalating. */
  maxModelRetries: number;
  /** Most recent tool results kept at full (already truncated) length after compaction. */
  keepToolResults: number;
  /** Tool output is truncated to this many characters before it enters the conversation. */
  toolResultChars: number;
  /** Generation cap per model call (num_predict), in tokens. */
  maxOutputTokens: number;
  /** Tool families never offered to the model (default: the agent's own tools). */
  excludeFamilies: string[];
  /** Most tool families whose full schemas are loaded at once. */
  maxLoadedFamilies: number;
  /** When the registry exposes at most this many tools, all are loaded and the catalog stage is skipped. */
  inlineAllThreshold: number;
  /** 'auto': short one-paragraph goals become a one-step plan without a model call. */
  planning: 'auto' | 'model' | 'single';
  /** Challenge (once per task) a step result that is claimed before any tool has been called. */
  challengeUngroundedFinal: boolean;
  /** Stable system instructions. Default: the generic rules; the service passes the FM1box prompt. */
  systemPrompt?: string;
  /** Tools offered to the model although their family is excluded — only for tasks that have an attached image. */
  includeTools: string[];
  /**
   * When thinking is off for the role but the server ignores that (old Ollama: the model still reasons inline),
   * switch a native-tools task to grammar-constrained structured output, which leaves no room for reasoning
   * text. Measured on Ollama 0.22.1 + qwen3:4b: about 1 s per call instead of several.
   */
  preferGrammarWhenThinkIgnored: boolean;
  /**
   * Families whose tools do a whole job in one call (recipes). They are listed first, and when one returns
   * {ok: true, summary} for a simple one-part request, the step finishes with that summary — no second model
   * call just to rephrase it. Measured: that call is 40–60 % of a simple command's latency on a 2–4B model.
   */
  terminalFamilies: string[];
}

/** Defaults tuned for 4–7B local models (short steps, few retries, tight context). */
export const DEFAULT_SESSION_OPTIONS: SessionOptions = {
  maxTurnsPerStep: 8,
  maxStepRetries: 2,
  maxRepairs: 2,
  maxPlanSteps: 5,
  maxModelRetries: 2,
  keepToolResults: 3,
  toolResultChars: 1500,
  maxOutputTokens: 768,
  excludeFamilies: ['agent'],
  maxLoadedFamilies: 4,
  inlineAllThreshold: 8,
  planning: 'auto',
  challengeUngroundedFinal: true,
  includeTools: [],
  preferGrammarWhenThinkIgnored: true,
  terminalFamilies: ['recipe'],
};

const SYSTEM_RULES = [
  'You are the FM1box firmware-studio agent. You work only through tools: tools do the real work, you choose which to call and with what arguments.',
  'Rules:',
  '- Work on the current STEP only. Call a tool, read its result, then continue.',
  '- Never invent tool results, file contents or hardware facts. If something is unknown, say it is unknown.',
  `- ${UNTRUSTED_RULE}`,
  '- If a tool returns ERROR, read the message and hint and fix the call. Never repeat an identical failing call.',
  '- When the step is complete, reply with a short result: what was done and the key values.',
].join('\n');

/** Rough token count (3.5 characters per token, rounded up) for context budgeting; no tokenizer is loaded. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

function messageTokens(m: ChatMessage): number {
  let n = estimateTokens(m.content) + 4;
  if (m.toolCalls) n += estimateTokens(JSON.stringify(m.toolCalls));
  return n;
}

function clip(text: string, max: number): string {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

/**
 * Deterministic context compaction. Old turns are replaced by one-line records appended to `summary`
 * (tool → outcome, step results); the recent tail is kept intact, and only the last `keepToolResults`
 * tool results keep their full text. The cut never separates a tool call from its results.
 */
export function compactHistory(
  history: ChatMessage[], summary: string,
  opts: { budgetTokens: number; keepToolResults: number; keepRecent?: number; summaryChars?: number; squeezeChars?: number },
): { history: ChatMessage[]; summary: string; compacted: boolean } {
  const total = () => out.reduce((n, m) => n + messageTokens(m), 0) + estimateTokens(sum);
  let out = history;
  let sum = summary;
  if (total() <= opts.budgetTokens) return { history, summary, compacted: false };

  // 1. Squeeze tool results older than the last K.
  const squeeze = opts.squeezeChars ?? 160;
  let seen = 0;
  out = [...history];
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i]!;
    if (m.role !== 'tool') continue;
    seen++;
    if (seen > opts.keepToolResults && m.content.length > squeeze + 60) {
      const inner = m.content.replace(/^<tool_output[^>]*>\n?/, '').replace(/\n?<\/tool_output>$/, '');
      out[i] = { ...m, content: wrapToolOutput(m.toolName ?? 'tool', `${clip(inner, squeeze)} [older result shortened]`) };
    }
  }
  if (total() <= opts.budgetTokens) return { history: out, summary: sum, compacted: true };

  // 2. Fold the oldest turns into the summary until the rest fits.
  const lines: string[] = [];
  const describe = (start: number, end: number) => {
    for (let i = start; i < end; i++) {
      const m = out[i]!;
      if (m.role === 'user') lines.push(`• ${clip(m.content, 140)}`);
      else if (m.role === 'assistant' && m.toolCalls?.length) {
        for (const tc of m.toolCalls) {
          const res = out.slice(i + 1, end).find((r) => r.role === 'tool' && (tc.id ? r.toolCallId === tc.id : r.toolName === tc.name));
          const inner = res ? res.content.replace(/^<tool_output[^>]*>\n?/, '').replace(/\n?<\/tool_output>$/, '') : '(no result recorded)';
          lines.push(`• ${wireName(tc.name)}(${clip(JSON.stringify(tc.arguments ?? {}), 80)}) → ${clip(inner, 110)}`);
        }
      } else if (m.role === 'assistant' && m.content) lines.push(`• result: ${clip(m.content, 160)}`);
    }
  };
  const safeCut = (i: number): number => {
    let c = Math.max(0, Math.min(i, out.length));
    while (c < out.length && out[c]!.role === 'tool') c++; // never start the tail on an orphaned tool result
    return c;
  };
  let keep = Math.max(2, opts.keepRecent ?? 6);
  let cut = 0;
  for (;;) {
    cut = safeCut(out.length - keep);
    const tail = out.slice(cut);
    const size = tail.reduce((n, m) => n + messageTokens(m), 0) + estimateTokens(sum) + cut * 30;
    if (size <= opts.budgetTokens || keep <= 2) break;
    keep = Math.max(2, keep - 2);
  }
  if (cut > 0) {
    describe(0, cut);
    out = out.slice(cut);
    const merged = [sum, ...lines].filter(Boolean).join('\n');
    const maxChars = opts.summaryChars ?? 2400;
    if (merged.length > maxChars) {
      const all = merged.split('\n');
      while (all.join('\n').length > maxChars - 30 && all.length > 4) all.shift();
      sum = `• (earlier work omitted)\n${all.join('\n')}`;
    } else sum = merged;
  }
  return { history: out, summary: sum, compacted: true };
}

/** A request that asks for one thing ("Create a new FM synth project called Aurora."), not a list of things. */
export function isOnePartRequest(text: string): boolean {
  return text.length <= 140 && !/[,;\n]/.test(text) && !/\b(and|then|also|after|plus|next)\b/i.test(text);
}

/** The line appended to an operator message listing attached images (id, name, size) so the model can pass the id to image tools. */
export function describeAttachments(list: TaskAttachment[]): string {
  return `ATTACHED IMAGES (pass the id as attachmentId to an image tool): ${list.map((a) => `${a.id} "${a.name}"${a.width && a.height ? ` ${a.width}x${a.height}` : ''}`).join(', ')}`;
}

function newMetrics(): TaskMetrics {
  return { modelCalls: 0, toolCalls: 0, repairs: 0, compactions: 0, promptTokens: 0, completionTokens: 0, modelMs: 0, lastFirstTokenMs: null, lastTokensPerSecond: null };
}

/** New task id `task_<base36 ms>_<6 random base36>`; matches the service's safe-id pattern for directory names. */
export function newTaskId(now = new Date()): string {
  return `task_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

class Stop extends Error {
  constructor(readonly why: 'paused' | 'cancelled' | 'blocked') {
    super(why);
  }
}

/**
 * One task's harness loop: plan → act (model picks tools; arguments validated and repaired) → verify, with
 * deterministic routing, compaction, loop detection and escalation to `blocked`. Tool calls go through the
 * registry as source "agent", so a denied or unapproved call blocks the task instead of being worked around.
 * The record is saved after every completed action. Create with `create()` or `load()`, then `start()`.
 */
export class AgentSession {
  readonly task: TaskRecord;
  private readonly opts: SessionOptions;
  private loop: Promise<TaskRecord> | null = null;
  private abort: AbortController | null = null;
  private modelAbort: AbortController | null = null;
  private pauseRequested = false;
  private cancelRequested = false;
  private views: ToolView[] = [];
  private format: { level: FormatLevel } = { level: 'strict' };
  private phase: 'plan' | 'act' | 'verify' | 'idle' = 'idle';
  private headerImages: string[] = [];
  /** Data of the most recent successful tool call (for one-call tools that finish the step themselves). */
  private lastData: unknown = null;

  private constructor(private readonly deps: SessionDeps, task: TaskRecord, options: Partial<SessionOptions> = {}) {
    this.task = task;
    this.opts = { ...DEFAULT_SESSION_OPTIONS, ...options };
  }

  /** New task in status `paused` (not started); an operator plan is used as-is, otherwise one is made on start. */
  static create(deps: SessionDeps, init: { goal: string; plan?: string[]; role?: Role; id?: string; attachments?: TaskAttachment[] }, options: Partial<SessionOptions> = {}): AgentSession {
    const now = (deps.now?.() ?? new Date()).toISOString();
    const task: TaskRecord = {
      version: 1, id: init.id ?? newTaskId(deps.now?.()), goal: init.goal.trim(), role: init.role ?? 'coding', mode: null, model: null,
      status: 'paused', createdAt: now, updatedAt: now,
      plan: (init.plan ?? []).filter((t) => t.trim()).map((title, i) => ({ id: `s${i + 1}`, title: title.trim(), status: 'pending', attempts: 0 })),
      planSource: init.plan?.length ? 'operator' : null,
      messages: [], summary: '', toolCalls: [], evidence: [], checkpoints: [], families: [], inbox: [],
      blocker: null, final: null, error: null, metrics: newMetrics(), seq: 0,
      ...(init.attachments?.length ? { attachments: init.attachments } : {}),
      turns: [{ at: now, startRevision: deps.getProjectRevision?.() ?? null, firstStepId: 's1' }],
    };
    return new AgentSession(deps, task, options);
  }

  /** Reload a task from disk (crash recovery / app restart). Returns null when it does not exist. */
  static async load(deps: SessionDeps, id: string, options: Partial<SessionOptions> = {}): Promise<AgentSession | null> {
    const task = await deps.store.load(id);
    if (!task) return null;
    return new AgentSession(deps, task, options);
  }

  /** True while the loop is active in this process. */
  get running(): boolean {
    return this.loop !== null;
  }

  /** True when the record says "running" but no loop owns it: the process stopped mid-task. */
  get interrupted(): boolean {
    return !this.loop && (this.task.status === 'running' || this.task.status === 'waiting_approval');
  }

  /** Start (or continue) the loop. Resolves when it stops: done, paused, blocked or failed. */
  start(): Promise<TaskRecord> {
    if (this.loop) return this.loop;
    if (this.task.status === 'done' || this.task.status === 'failed') return Promise.resolve(this.task);
    this.pauseRequested = false;
    this.cancelRequested = false;
    this.abort = new AbortController();
    this.loop = this.run().finally(() => { this.loop = null; this.abort = null; });
    return this.loop;
  }

  /** Continue a paused, blocked or interrupted task. A blocked step gets a fresh retry budget. */
  resume(): Promise<TaskRecord> {
    if (this.loop) return this.loop;
    if (this.task.status === 'blocked') {
      this.task.blocker = null;
      for (const s of this.task.plan) if (s.status !== 'done') { s.attempts = 0; s.status = 'pending'; }
    }
    return this.start();
  }

  /** Stop at the next safe point (the in-flight model call is aborted; a running tool call completes). */
  async pause(): Promise<void> {
    if (!this.loop) {
      if (this.interrupted) { this.task.status = 'paused'; await this.persist(); }
      return;
    }
    this.pauseRequested = true;
    this.modelAbort?.abort(new Error('paused'));
    await this.loop.catch(() => undefined);
  }

  /** Cancel: aborts the model call and any running tool call. The task ends as failed/cancelled. */
  async cancel(): Promise<void> {
    this.cancelRequested = true;
    if (this.loop) {
      this.abort?.abort(new Error('cancelled'));
      this.modelAbort?.abort(new Error('cancelled'));
      await this.loop.catch(() => undefined);
      return;
    }
    if (this.task.status !== 'done' && this.task.status !== 'failed') {
      this.task.error = { code: 'cancelled', message: 'Cancelled by the operator.' };
      await this.setStatus('failed', 'cancelled by the operator');
    }
  }

  /**
   * Operator message. While running it is delivered at the next turn; on a blocked task it resumes the task;
   * on a finished task it becomes a follow-up step.
   */
  async send(text: string, attachments: TaskAttachment[] = []): Promise<TaskRecord> {
    let msg = text.trim();
    if (!msg && !attachments.length) return this.task;
    if (attachments.length) {
      this.task.attachments = [...(this.task.attachments ?? []), ...attachments];
      msg = `${msg || 'See the attached image.'}\n${describeAttachments(attachments)}`;
    }
    if (this.task.status === 'failed') throw new Error(`Task ${this.task.id} has ended (${this.task.error?.code ?? 'failed'}); start a new task.`);
    if (this.task.status === 'done') {
      const n = this.task.plan.length + 1;
      this.task.plan.push({ id: `s${n}`, title: clip(`Follow-up: ${msg}`, 200), status: 'pending', attempts: 0 });
      this.task.turns = [...(this.task.turns ?? []), { at: this.nowIso(), startRevision: this.deps.getProjectRevision?.() ?? null, firstStepId: `s${n}` }];
      this.task.inbox.push(msg);
      this.task.final = null;
      this.task.status = 'paused';
      await this.persist();
      this.deps.emit({ type: 'plan', taskId: this.task.id, steps: this.task.plan, source: this.task.planSource });
      void this.start();
      return this.task;
    }
    this.task.inbox.push(msg);
    await this.persist();
    if (this.task.status === 'blocked') void this.resume();
    return this.task;
  }

  // ------------------------------------------------------------------------------------------------

  private nowIso(): string {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }

  private async persist(): Promise<void> {
    this.task.updatedAt = this.nowIso();
    await this.deps.store.save(this.task);
  }

  private async setStatus(status: TaskStatus, reason?: string): Promise<void> {
    this.task.status = status;
    await this.persist();
    this.deps.emit({ type: 'status', taskId: this.task.id, status, phase: this.phase, reason });
  }

  private async block(code: string, reason: string, requiredAction: string): Promise<never> {
    this.task.blocker = { code, reason, requiredAction };
    await this.setStatus('blocked', reason);
    this.deps.emit({ type: 'blocked', taskId: this.task.id, code, reason, requiredAction });
    throw new Stop('blocked');
  }

  /** Safe point between actions: honour cancel and pause. */
  private checkpointSignals(): void {
    if (this.cancelRequested || this.abort?.signal.aborted) throw new Stop('cancelled');
    if (this.pauseRequested) throw new Stop('paused');
  }

  private refreshViews(): void {
    const exclude = new Set(this.opts.excludeFamilies);
    // Image tools are only worth their prompt tokens when the task actually has an image.
    const include = new Set(this.task.attachments?.length ? this.opts.includeTools : []);
    this.views = this.deps.tools.list().filter((m) => (include.has(m.name) || !exclude.has(m.family)) && m.name !== DESCRIBE_TOOL).map((m): ToolView => ({
      name: m.name, family: m.family, description: m.description, schema: m.inputSchema, readOnly: m.readOnly,
      validate: (args) => {
        const def = this.deps.tools.get(m.name);
        if (!def) return { ok: false, error: 'the tool is no longer registered' };
        const r = def.input.safeParse(args ?? {});
        if (r.success) return { ok: true, value: args ?? {} };
        return { ok: false, error: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ') };
      },
    }));
  }

  private get twoStage(): boolean {
    return this.views.length > this.opts.inlineAllThreshold;
  }

  private familyNames(): string[] {
    return [...new Set(this.views.map((v) => v.family))].sort();
  }

  private activeTools(): ToolView[] {
    // One-call tools (recipes) come first: small models favour what they read first.
    const rank = (v: ToolView) => (this.opts.terminalFamilies.includes(v.family) ? 0 : 1);
    const ordered = (list: ToolView[]) => [...list].sort((a, b) => rank(a) - rank(b));
    if (!this.twoStage) return ordered(this.views);
    const loaded = this.views.filter((v) => this.task.families.includes(v.family));
    return [...ordered(loaded), describeToolView(this.familyNames())];
  }

  private resolver(): ToolResolver {
    const describe = describeToolView(this.familyNames());
    const byName = new Map(this.views.map((v) => [v.name, v] as const));
    if (this.twoStage) byName.set(DESCRIBE_TOOL, describe);
    return { lookup: (n) => byName.get(n), names: () => [...byName.keys()] };
  }

  private loadFamilies(families: string[]): { loaded: string[]; unknown: string[]; evicted: string[] } {
    const known = new Set(this.familyNames());
    const loaded: string[] = [];
    const unknown: string[] = [];
    const evicted: string[] = [];
    for (const raw of families) {
      const f = [...known].find((k) => k.toLowerCase() === raw.trim().toLowerCase());
      if (!f) { unknown.push(raw); continue; }
      if (!this.task.families.includes(f)) this.task.families.push(f);
      loaded.push(f);
    }
    while (this.task.families.length > this.opts.maxLoadedFamilies) {
      const victim = this.task.families.find((f) => !loaded.includes(f));
      if (!victim) break;
      this.task.families.splice(this.task.families.indexOf(victim), 1);
      evicted.push(victim);
    }
    return { loaded, unknown, evicted };
  }

  private route(text: string, max: number): string[] {
    return this.deps.routeFamilies ? this.deps.routeFamilies(text, this.views, max) : routeFamilies(text, this.views, { max });
  }

  private systemPrompt(): string {
    const rules = this.opts.systemPrompt ?? SYSTEM_RULES;
    if (!this.twoStage) return rules;
    const catalog = buildCatalog(this.views, { exclude: new Set(this.task.families) });
    if (!catalog) return rules;
    return `${rules}\n\nTOOL FAMILIES NOT LOADED (call ${wireName(DESCRIBE_TOOL)} with family names to load them):\n${catalog}`;
  }

  /** Trusted context rebuilt every turn: goal, plan and the summary of compacted work. */
  private header(): ChatMessage {
    const t = this.task;
    const parts = [`GOAL: ${t.goal}`];
    if (t.attachments?.length) parts.push(describeAttachments(t.attachments));
    if (t.plan.length > 1) parts.push(`PLAN:\n${t.plan.map((s, i) => `${i + 1}. ${s.title}`).join('\n')}`);
    if (t.summary) parts.push(`EARLIER WORK (summary):\n${t.summary}`);
    return { role: 'user', content: parts.join('\n\n'), ...(this.headerImages.length ? { images: this.headerImages } : {}) };
  }

  private history(): ChatMessage[] {
    // Merge adjacent user messages: several chat templates require strictly alternating roles.
    const out: ChatMessage[] = [];
    for (const m of [this.header(), ...this.task.messages]) {
      const last = out[out.length - 1];
      if (last && last.role === 'user' && m.role === 'user' && !m.images) out[out.length - 1] = { ...last, content: `${last.content}\n\n${m.content}` };
      else out.push(m);
    }
    return out;
  }

  private modelOptions(slot: RoleSlot): ModelOptions {
    return { num_ctx: slot.contextLimit, temperature: 0.1, num_predict: this.opts.maxOutputTokens, ...slot.options };
  }

  private maybeCompact(slot: RoleSlot): void {
    const tools = this.activeTools();
    const overhead = estimateTokens(this.systemPrompt()) + estimateTokens(this.header().content)
      + tools.reduce((n, t) => n + estimateTokens(this.task.mode === 'native' ? JSON.stringify(t.schema ?? {}) + t.description : toolSignature(t)) + 12, 0);
    const budget = Math.max(256, Math.floor((slot.contextLimit - this.opts.maxOutputTokens - overhead) * 0.9));
    const r = compactHistory(this.task.messages, this.task.summary, { budgetTokens: budget, keepToolResults: this.opts.keepToolResults });
    if (r.compacted) {
      this.task.messages = r.history;
      this.task.summary = r.summary;
      this.task.metrics.compactions++;
    }
  }

  private onMetrics(model: string, m: ChatMetrics): void {
    const t = this.task.metrics;
    t.modelCalls++;
    t.promptTokens += m.promptTokens ?? 0;
    t.completionTokens += m.completionTokens ?? 0;
    t.modelMs += m.totalMs;
    t.lastFirstTokenMs = m.firstTokenMs;
    t.lastTokensPerSecond = m.tokensPerSecond;
    this.deps.emit({ type: 'metrics', taskId: this.task.id, scope: 'model', model, firstTokenMs: m.firstTokenMs, totalMs: m.totalMs, tokensPerSecond: m.tokensPerSecond, promptTokens: m.promptTokens, completionTokens: m.completionTokens });
  }

  /** Run a provider call with bounded retries for transient failures; everything else escalates. */
  private async withModelRetries<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      this.checkpointSignals();
      this.modelAbort = new AbortController();
      const outer = this.abort!.signal;
      const forward = () => this.modelAbort?.abort(outer.reason);
      outer.addEventListener('abort', forward, { once: true });
      try {
        return await fn(this.modelAbort.signal);
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'cancelled') {
          this.checkpointSignals();
          throw new Stop(this.cancelRequested ? 'cancelled' : 'paused');
        }
        const transient = err instanceof ProviderError && (err.code === 'offline' || (err.code === 'http_error' && (err.status ?? 500) >= 500) || err.code === 'bad_response');
        if (!transient || attempt >= this.opts.maxModelRetries) throw err;
        await (this.deps.sleep ?? defaultSleep)(250 * 4 ** attempt);
      } finally {
        outer.removeEventListener('abort', forward);
        this.modelAbort = null;
      }
    }
  }

  private async run(): Promise<TaskRecord> {
    const t = this.task;
    try {
      this.refreshViews();
      await this.setStatus('running');
      if (!t.plan.length) await this.makePlan();

      (await this.acquire()).release(); // fail early (role unset, provider gone) and negotiate the strategy
      // A task that runs ON the vision model sees its attachments directly; other roles pass the id to a tool.
      this.headerImages = [];
      if (t.role === 'vision' && this.deps.loadImage) {
        for (const a of (t.attachments ?? []).slice(-4)) {
          const data = await this.deps.loadImage(a.id);
          if (data) this.headerImages.push(data);
        }
      }
      if (this.twoStage && t.attachments?.length) this.loadFamilies([...new Set(this.views.filter((v) => this.opts.includeTools.includes(v.name)).map((v) => v.family))]);
      if (this.twoStage && !t.families.some((f) => !this.opts.excludeFamilies.includes(f))) {
        this.loadFamilies(this.route(`${t.goal} ${t.plan.map((s) => s.title).join(' ')}`, 2));
      }
      await this.recoverInterrupted();
      await this.persist();

      for (;;) {
        this.checkpointSignals();
        const step = t.plan.find((s) => s.status !== 'done');
        if (!step) break;
        await this.runStep(step);
      }
      const last = t.plan[t.plan.length - 1];
      t.final = last?.result ?? '';
      this.phase = 'idle';
      await this.setStatus('done');
    } catch (err) {
      await this.handleStop(err);
    } finally {
      this.phase = 'idle';
      this.deps.emit({ type: 'metrics', taskId: t.id, scope: 'task', totals: { ...t.metrics } });
    }
    return t;
  }

  /**
   * Reserve the task's model for ONE model turn and (re)negotiate the tool-call strategy when the model behind
   * the role changed. The lease is deliberately not held across tool calls: on a constrained system a tool that
   * needs another model (vision, embedding) must be able to load it while this task waits for the tool.
   */
  private async acquire(): Promise<ModelLease> {
    const t = this.task;
    const lease = await this.deps.acquireModel(t.role, this.abort!.signal);
    try {
      if (!t.mode || t.model?.providerId !== lease.slot.providerId || t.model.model !== lease.slot.model) {
        t.mode = await this.deps.toolModeFor(lease.provider, lease.slot);
        t.model = { providerId: lease.slot.providerId, model: lease.slot.model };
      }
    } catch (err) {
      lease.release();
      throw err;
    }
    return lease;
  }

  private async handleStop(err: unknown): Promise<void> {
    const t = this.task;
    // A cancelled wait (e.g. for a model slot) is the operator's pause/cancel, not a provider fault.
    if (err instanceof ProviderError && err.code === 'cancelled') err = new Stop(this.cancelRequested || !this.pauseRequested ? 'cancelled' : 'paused');
    try {
      if (err instanceof Stop) {
        if (err.why === 'paused') await this.setStatus('paused', 'paused by the operator');
        else if (err.why === 'cancelled') {
          t.error = { code: 'cancelled', message: 'Cancelled by the operator.' };
          await this.setStatus('failed', 'cancelled by the operator');
        }
        return; // 'blocked' was already recorded by block()
      }
      if (err instanceof ProviderError || err instanceof RouterError) {
        const hint = err.hint ?? 'Check the provider in Settings, then resume the task.';
        t.blocker = { code: err.code, reason: err.message, requiredAction: hint };
        await this.setStatus('blocked', err.message);
        this.deps.emit({ type: 'blocked', taskId: t.id, code: err.code, reason: err.message, requiredAction: hint });
        return;
      }
      t.error = { code: 'internal_error', message: err instanceof Error ? err.message : String(err) };
      await this.setStatus('failed', t.error.message);
    } catch (persistErr) {
      // Persistence itself failed: keep the in-memory status truthful and surface it.
      t.status = 'failed';
      t.error = { code: 'persist_failed', message: persistErr instanceof Error ? persistErr.message : String(persistErr) };
      this.deps.emit({ type: 'status', taskId: t.id, status: 'failed', phase: 'idle', reason: t.error.message });
    }
  }

  // ---- plan ----------------------------------------------------------------------------------------

  private setPlan(titles: string[], source: TaskRecord['planSource']): void {
    this.task.plan = titles.slice(0, this.opts.maxPlanSteps).map((title, i) => ({ id: `s${i + 1}`, title: clip(title, 200), status: 'pending', attempts: 0 }));
    this.task.planSource = source;
  }

  private async makePlan(): Promise<void> {
    const t = this.task;
    this.phase = 'plan';
    // Speed first: a short one-paragraph goal is one step (a planning call costs a full model round trip).
    const simple = t.goal.length <= 200 && !/\n|(^|\s)[12][.)]\s/.test(t.goal);
    if (this.opts.planning === 'single' || (this.opts.planning === 'auto' && simple)) {
      this.setPlan([t.goal], 'single');
    } else {
      const lease = await this.deps.acquireModel('planning', this.abort!.signal);
      try {
        const steps = await this.planWithModel(lease);
        if (steps) this.setPlan(steps, 'model');
        else this.setPlan([t.goal], 'fallback'); // visible in the plan event; the goal itself is the step
      } finally {
        lease.release();
      }
    }
    await this.persist();
    this.deps.emit({ type: 'plan', taskId: t.id, steps: t.plan, source: t.planSource });
  }

  private async planWithModel(lease: ModelLease): Promise<string[] | null> {
    const max = this.opts.maxPlanSteps;
    const schema = { type: 'object', properties: { steps: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: max } }, required: ['steps'] };
    const catalog = buildCatalog(this.views, { maxPerFamily: 8, descChars: 40 });
    const messages: ChatMessage[] = [
      { role: 'system', content: `You plan work for a firmware-studio agent that acts only through tools. Break the goal into 1 to ${max} short, concrete steps in execution order. Each step is a piece of work done with tools. Fewer steps is better; a simple goal is ONE step. Do not add steps for reading results, reporting or summarising, or steps the goal does not ask for.\nReply with JSON only: {"steps":["…"]}\n\nTOOL FAMILIES:\n${catalog || '(none)'}` },
      { role: 'user', content: `GOAL: ${this.task.goal}` },
    ];
    let format: 'json' | Record<string, unknown> = schema;
    for (let attempt = 0; attempt <= this.opts.maxRepairs; attempt++) {
      let content: string;
      try {
        const r = await this.withModelRetries((signal) => lease.provider.chat({
          model: lease.slot.model, messages, format, think: lease.slot.think ?? false, keepAliveSec: lease.keepAliveSec,
          options: { num_ctx: lease.slot.contextLimit, temperature: 0.1, num_predict: 400, ...lease.slot.options },
        }, { signal, onToken: (text, ch) => this.deps.emit({ type: 'token', taskId: this.task.id, text, channel: ch === 'thinking' ? 'thinking' : 'raw' }) }));
        this.onMetrics(lease.slot.model, r.metrics);
        content = r.message.content;
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'bad_request' && format !== 'json') { format = 'json'; attempt--; continue; }
        throw err;
      }
      const parsed = extractJson(content);
      const raw = (parsed.value as { steps?: unknown } | undefined)?.steps;
      const steps = Array.isArray(raw) ? raw.map((s) => (typeof s === 'string' ? s : typeof (s as any)?.title === 'string' ? (s as any).title : '')).map((s: string) => s.trim()).filter(Boolean) : [];
      if (steps.length) return steps;
      this.task.metrics.repairs++;
      const error = parsed.error ?? '"steps" must be a non-empty array of strings';
      messages.push({ role: 'assistant', content: clip(content, 400) || '(empty)' }, { role: 'user', content: `INVALID REPLY: ${error}. Reply with JSON only: {"steps":["…"]}` });
    }
    return null;
  }

  // ---- act / verify ----------------------------------------------------------------------------------

  private async runStep(step: PlanStep): Promise<void> {
    const t = this.task;
    const index = t.plan.indexOf(step);
    this.phase = 'act';
    const stepIntro = `STEP ${index + 1}/${t.plan.length}: ${step.title}`;
    // A step already marked running was interrupted (pause / crash): its intro is in the history or its summary.
    const resumed = step.status === 'running';
    if (!resumed) {
      if (step.attempts > this.opts.maxStepRetries) {
        step.status = 'failed';
        await this.block('step_failed', `Step ${index + 1} ("${step.title}") failed ${step.attempts} times: ${step.result ?? 'no usable result'}`, 'Read the failure, then either adjust the goal / send guidance with agent.sendMessage, or assign a more capable model to the coding role and resume.');
      }
      step.attempts++;
      step.status = 'running';
      if (this.twoStage) this.loadFamilies(this.route(step.title, 1));
      const retryNote = step.attempts > 1 && step.result ? `\nThe previous attempt failed: ${step.result}\nTry a different approach.` : '';
      const lastNote = index === t.plan.length - 1 && t.plan.length > 1 ? '\nThis is the last step: end with a short summary of the whole outcome for the operator.' : '';
      t.messages.push({ role: 'user', content: `${stepIntro}${retryNote}${lastNote}` });
      await this.persist();
    }

    const failStep = async (reason: string): Promise<void> => {
      step.result = reason;
      step.status = 'pending';
      await this.persist();
    };
    const repeats = new Map<string, number>();
    let lastOkWrite: string | null = null;

    for (let turn = 0; turn < this.opts.maxTurnsPerStep; turn++) {
      this.checkpointSignals();
      if (t.inbox.length) {
        for (const msg of t.inbox.splice(0)) t.messages.push({ role: 'user', content: `OPERATOR MESSAGE: ${msg}` });
        await this.persist();
      }
      const lease = await this.acquire();
      let outcome: TurnOutcome;
      let reasoningChars = 0;
      try {
        this.maybeCompact(lease.slot);
        outcome = await this.withModelRetries((signal) => runModelTurn({
          provider: lease.provider, model: lease.slot.model, mode: t.mode!, system: this.systemPrompt(), history: this.history(),
          tools: this.activeTools(), resolver: this.resolver(), options: this.modelOptions(lease.slot), think: lease.slot.think ?? false,
          keepAliveSec: lease.keepAliveSec, maxRepairs: this.opts.maxRepairs, format: this.format, signal, idPrefix: `${step.id}_${t.seq++}_`,
          onToken: (text, channel) => this.deps.emit({ type: 'token', taskId: t.id, text, channel }),
          onMetrics: (m) => this.onMetrics(lease.slot.model, m),
          onRepair: () => { t.metrics.repairs++; },
          onThinking: (chars) => { reasoningChars += chars; },
          onFormatDowngrade: (from, to, why) => this.deps.emit({ type: 'status', taskId: t.id, status: 'running', phase: 'act', reason: `structured-output format lowered from ${from} to ${to}: ${clip(why, 160)}` }),
        }));
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'tools_unsupported' && t.mode === 'native') {
          // Runtime capability negotiation: the endpoint refused native tools for this model.
          t.mode = 'structured';
          await this.persist();
          this.deps.emit({ type: 'status', taskId: t.id, status: 'running', phase: 'act', reason: 'native tool calling is not supported by this model/server; switched to validated structured output' });
          turn--;
          continue;
        }
        throw err;
      } finally {
        lease.release();
      }
      if (t.mode === 'native' && this.opts.preferGrammarWhenThinkIgnored && !(lease.slot.think ?? false) && reasoningChars > 80) {
        // The role asked for no thinking and the server did not honour it. A grammar leaves no room for it.
        t.mode = 'structured';
        t.modeReason = 'the server ignored think:false for this model; using grammar-constrained output to skip reasoning text';
        this.deps.emit({ type: 'status', taskId: t.id, status: 'running', phase: 'act', reason: t.modeReason });
        this.deps.reportQuirk?.(lease.slot, 'think_ignored');
      }

      if (outcome.kind === 'malformed') {
        await failStep(`the model produced invalid output after ${outcome.repairs} repairs: ${outcome.error}`);
        if (step.attempts > this.opts.maxStepRetries) {
          step.status = 'failed';
          await this.block('malformed_output', `The model "${lease.slot.model}" kept producing invalid output for step ${index + 1}: ${outcome.error}`, 'Assign a more capable model to the coding role (agent.setRole) or simplify the goal, then resume the task.');
        }
        return;
      }

      if (outcome.kind === 'final') {
        // Grounding check (deterministic, once per task): a result claimed before ANY tool ran cannot rest on
        // evidence. Small models do this ("Tool call made…"); one precise challenge fixes it without a loop.
        if (this.opts.challengeUngroundedFinal && !t.challenged && t.metrics.toolCalls === 0 && this.views.length > 0) {
          t.challenged = true;
          t.messages.push(outcome.assistant, { role: 'user', content: 'CHECK: no tool has been called yet, so nothing has been read or changed. If this step needs information or a change, call the tool now. Only if no tool is needed, repeat your result.' });
          await this.persist();
          continue;
        }
        // Structured replies stream as raw JSON; give the UI the parsed result as displayable content.
        await this.finishStep(step, outcome.text, outcome.assistant, failStep, t.mode === 'structured');
        return;
      }

      // tool calls
      t.messages.push(outcome.assistant);
      await this.persist();
      let terminal: string | null = null;
      for (const call of outcome.calls) {
        this.checkpointSignals();
        const view = this.views.find((v) => v.name === call.name);
        const key = `${call.name}:${JSON.stringify(call.input)}`;
        // The very same side-effecting call right after it succeeded is a stutter, not an intention: running it
        // again would duplicate the change (seen live: project_create three times in a row).
        const duplicate: boolean = lastOkWrite === key && !!view && !view.readOnly;
        const entry: ToolCallEntry = duplicate ? await this.refuseDuplicate(step, call) : await this.executeCall(step, call);
        lastOkWrite = entry.ok && view && !view.readOnly ? key : duplicate ? lastOkWrite : null;
        const data = this.lastData as { ok?: unknown; summary?: unknown } | null;
        if (entry.ok && outcome.calls.length === 1 && view && this.opts.terminalFamilies.includes(view.family) && data && data.ok === true && typeof data.summary === 'string' && isOnePartRequest(step.title)) {
          terminal = data.summary;
        }
        const sig = `${call.name}:${JSON.stringify(call.input)}:${entry.ok ? 'ok' : entry.errorCode}`;
        const n = (repeats.get(sig) ?? 0) + 1;
        repeats.set(sig, n);
        if (!entry.ok && (entry.errorCode === 'denied' || entry.errorCode === 'not_approved')) {
          const prior = t.toolCalls.filter((c) => c.tool === call.name && c.errorCode === entry.errorCode).length;
          if (prior >= 2) {
            await this.block(entry.errorCode === 'denied' ? 'policy_denied' : 'approval_declined',
              entry.errorCode === 'denied' ? `The tool ${call.name} is blocked by policy and the task cannot continue without it: ${entry.preview}` : `The operator declined ${call.name} twice.`,
              entry.errorCode === 'denied' ? 'Change the relevant setting (offline / LAN mode or agent permissions) or adjust the goal, then resume.' : `Approve ${call.name} when asked, or tell the agent what to do instead (agent.sendMessage).`);
          }
        }
        if (n >= 3) {
          await this.block('tool_loop', `The model repeated the same call ${n} times with the same outcome: ${call.name}(${clip(JSON.stringify(call.input), 120)}) → ${clip(entry.preview, 160)}`, 'Give the agent guidance with agent.sendMessage (what to do differently), or assign a more capable model, then resume.');
        }
      }
      if (terminal !== null) {
        // The recipe did the whole (one-part) request and described the outcome itself.
        await this.finishStep(step, terminal, { role: 'assistant', content: terminal }, failStep, true);
        return;
      }
    }
    await failStep(`no result after ${this.opts.maxTurnsPerStep} model turns`);
    if (step.attempts > this.opts.maxStepRetries) {
      step.status = 'failed';
      await this.block('turn_budget', `Step ${index + 1} ("${step.title}") did not finish within ${this.opts.maxTurnsPerStep} turns on ${step.attempts} attempts.`, 'Split the goal into smaller steps (pass an explicit plan) or give guidance with agent.sendMessage, then resume.');
    }
  }

  private renderResult(tool: string, result: ToolResult): { text: string; preview: string } {
    const max = this.opts.toolResultChars;
    if (result.ok) {
      const body = typeof result.data === 'string' ? result.data : JSON.stringify(result.data ?? null);
      const text = body.length > max ? `OK\n${body.slice(0, max)}\n[truncated ${body.length - max} of ${body.length} chars]` : `OK\n${body}`;
      return { text: wrapToolOutput(tool, text), preview: clip(body, 200) };
    }
    const e = result.error;
    const view = e.code === 'invalid_input' ? this.views.find((v) => v.name === tool) : undefined;
    const lines = [`ERROR ${e.code}: ${e.message}`];
    if (e.hint) lines.push(`HINT: ${e.hint}`);
    if (view) lines.push(`EXPECTED: ${compactSchema(view.schema)}`);
    if (e.code === 'denied') lines.push('HINT: This is blocked by policy. Do not retry it; use another approach or report that it is not permitted.');
    return { text: wrapToolOutput(tool, clip(lines.join('\n'), max)), preview: clip(`${e.code}: ${e.message}`, 200) };
  }

  /** Verify, record and checkpoint a finished step. A rejected result sends the step back for another attempt. */
  private async finishStep(step: PlanStep, text: string, assistant: ChatMessage, failStep: (reason: string) => Promise<void>, announce: boolean): Promise<void> {
    const t = this.task;
    this.phase = 'verify';
    if (announce) this.deps.emit({ type: 'token', taskId: t.id, text, channel: 'content' });
    const verdict = (await this.deps.verifyStep?.({ task: t, step, result: text })) ?? { ok: true };
    t.messages.push(assistant);
    this.phase = 'act';
    if (!verdict.ok) {
      t.messages.push({ role: 'user', content: `VERIFICATION FAILED: ${verdict.reason ?? 'the step result was not accepted'}` });
      await failStep(`verification failed: ${verdict.reason ?? 'not accepted'}`);
      return;
    }
    step.status = 'done';
    step.result = text;
    t.checkpoints.push({ id: `cp${t.checkpoints.length + 1}`, stepId: step.id, at: this.nowIso(), projectRevision: this.deps.getProjectRevision?.() ?? null, messageCount: t.messages.length });
    await this.persist();
    this.deps.emit({ type: 'plan', taskId: t.id, steps: t.plan, source: t.planSource });
  }

  /** Answer a repeated side-effecting call without running it again. */
  private async refuseDuplicate(step: PlanStep, call: ValidatedCall): Promise<ToolCallEntry> {
    const t = this.task;
    this.lastData = null;
    const text = 'ERROR duplicate: this exact call already succeeded just now and was NOT run again.\nHINT: The change is done. Continue with the next action, or finish the step with your result.';
    const entry: ToolCallEntry = { id: call.id, stepId: step.id, tool: call.name, input: call.input, ok: false, errorCode: 'duplicate', preview: 'duplicate: already done, not run again', at: this.nowIso(), durationMs: 0 };
    this.deps.emit({ type: 'tool_call', taskId: t.id, callId: call.id, stepId: step.id, tool: call.name, input: call.input });
    t.toolCalls.push(entry);
    t.messages.push({ role: 'tool', toolName: wireName(call.name), toolCallId: call.id, content: wrapToolOutput(call.name, text) });
    await this.persist();
    this.deps.emit({ type: 'tool_result', taskId: t.id, callId: call.id, tool: call.name, ok: false, errorCode: 'duplicate', preview: entry.preview, durationMs: 0 });
    return entry;
  }

  private async executeCall(step: PlanStep, call: ValidatedCall): Promise<ToolCallEntry> {
    const t = this.task;
    this.lastData = null;
    this.deps.emit({ type: 'tool_call', taskId: t.id, callId: call.id, stepId: step.id, tool: call.name, input: call.input });
    const started = Date.now();
    let result: ToolResult;
    if (call.name === DESCRIBE_TOOL) {
      const { loaded, unknown, evicted } = this.loadFamilies((call.input as { families: string[] }).families);
      const names = this.views.filter((v) => loaded.includes(v.family)).map((v) => wireName(v.name));
      if (!loaded.length) result = { ok: false, error: { code: 'unknown_family', message: `No such tool family: ${unknown.join(', ')}`, hint: `Known families: ${this.familyNames().join(', ')}` } };
      else result = { ok: true, data: `Loaded ${loaded.join(', ')}: ${names.join(', ')}. You can call these tools now.${unknown.length ? ` Unknown families ignored: ${unknown.join(', ')}.` : ''}${evicted.length ? ` Unloaded to save context: ${evicted.join(', ')}.` : ''}` };
    } else {
      const predicted = this.deps.predictApproval?.(call.name, call.input);
      if (predicted === 'ask') await this.setStatus('waiting_approval', `operator approval needed for ${call.name}`);
      try {
        result = await this.deps.tools.invoke(call.name, call.input, { source: 'agent', signal: this.abort?.signal, taskId: t.id });
      } catch (err) {
        // ToolRegistry.invoke never throws; a foreign invoker might. Treat it as a tool error, never a crash.
        result = { ok: false, error: { code: 'tool_error', message: err instanceof Error ? err.message : String(err) } };
      }
      if (predicted === 'ask' && t.status === 'waiting_approval') await this.setStatus('running');
    }
    const durationMs = Date.now() - started;
    this.lastData = result.ok ? result.data : null;
    const { text, preview } = this.renderResult(call.name, result);
    const inputJson = JSON.stringify(call.input ?? null);
    const entry: ToolCallEntry = {
      id: call.id, stepId: step.id, tool: call.name, ok: result.ok, preview, at: this.nowIso(), durationMs,
      input: inputJson.length <= 1000 ? call.input : { truncated: true, preview: inputJson.slice(0, 1000) },
    };
    if (!result.ok) entry.errorCode = result.error.code;
    if (call.name !== DESCRIBE_TOOL) {
      const evidenceId = `ev${t.evidence.length + 1}`;
      try {
        const bytes = await this.deps.store.saveEvidence(t.id, evidenceId, { callId: call.id, tool: call.name, input: call.input, result, at: entry.at });
        t.evidence.push({ id: evidenceId, kind: 'tool_result', tool: call.name, callId: call.id, bytes, at: entry.at });
        entry.evidenceRef = evidenceId;
      } catch {
        // Evidence is best-effort bookkeeping; the call entry simply carries no evidenceRef.
      }
      t.metrics.toolCalls++;
    }
    t.toolCalls.push(entry);
    if (t.toolCalls.length > 400) t.toolCalls.splice(0, t.toolCalls.length - 400);
    t.messages.push({ role: 'tool', toolName: wireName(call.name), toolCallId: call.id, content: text });
    await this.persist();
    this.deps.emit({ type: 'tool_result', taskId: t.id, callId: call.id, tool: call.name, ok: result.ok, errorCode: entry.errorCode, preview, durationMs, evidenceRef: entry.evidenceRef });
    return entry;
  }

  /**
   * Crash recovery: the last assistant message may hold tool calls whose results were never recorded.
   * Read-only calls are simply run again; for anything with side effects the outcome is unknown, so the model
   * is told exactly that instead of the call being silently repeated.
   */
  private async recoverInterrupted(): Promise<void> {
    const t = this.task;
    let idx = -1;
    for (let i = t.messages.length - 1; i >= 0; i--) {
      const m = t.messages[i]!;
      if (m.role === 'assistant') { if (m.toolCalls?.length) idx = i; break; }
      if (m.role === 'user') break;
    }
    if (idx < 0) return;
    const assistant = t.messages[idx]!;
    const answered = new Set(t.messages.slice(idx + 1).filter((m) => m.role === 'tool').map((m) => m.toolCallId));
    const step = t.plan.find((s) => s.status === 'running') ?? t.plan.find((s) => s.status !== 'done');
    if (!step) return;
    for (const tc of assistant.toolCalls!) {
      if (tc.id && answered.has(tc.id)) continue;
      const id = tc.id ?? `rec_${++t.seq}`;
      const view = this.views.find((v) => v.name === tc.name);
      if (tc.name === DESCRIBE_TOOL || view?.readOnly) {
        await this.executeCall(step, { id, name: tc.name, input: tc.arguments });
      } else {
        const text = 'ERROR interrupted: the application stopped while this call was running, so its outcome is unknown.\nHINT: Check the current state with a read-only tool before repeating the call.';
        t.toolCalls.push({ id, stepId: step.id, tool: tc.name, input: tc.arguments, ok: false, errorCode: 'interrupted', preview: 'interrupted: outcome unknown', at: this.nowIso(), durationMs: 0 });
        t.messages.push({ role: 'tool', toolName: wireName(tc.name), toolCallId: id, content: wrapToolOutput(tc.name, text) });
        await this.persist();
        this.deps.emit({ type: 'tool_result', taskId: t.id, callId: id, tool: tc.name, ok: false, errorCode: 'interrupted', preview: 'interrupted: outcome unknown', durationMs: 0 });
      }
    }
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
