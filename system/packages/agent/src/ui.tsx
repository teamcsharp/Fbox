/**
 * @fm1box/agent/ui — the assistant.
 *
 *  - AssistantPanel ("agent.assistant"): chat with streaming replies, image / screenshot attachments, the live
 *    plan, tool-call cards, a "changes made" summary with Undo-turn, pause / resume / cancel, the blocked-state
 *    card, the model picker with provider state and measured speed, and the task history.
 *  - ModelManagerDialog ("agent.models"): providers, models and capabilities, pull / import, roles, benchmarks.
 *
 * Streaming tokens never go through React state: a StreamBatcher writes them into DOM nodes at ≤ 30 fps.
 * Everything else is a tool call; approvals are shown by the app shell and only reflected here.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react';
import { Bot, Camera, Check, CircleStop, Gauge, History, Hourglass, Monitor, Paperclip, Pause, Play, Plus, RefreshCw, Send, Settings2, Trash2, TriangleAlert, Undo2, X } from 'lucide-react';
import {
  Badge, Button, EmptyState, IconButton, ProgressBar, Section, Select, cx,
  callTool, getBridge, invokeTool, registerCommand, registerDialog, registerPanels, toast, useBridgeEvent, useDialog, useSelection, useTool,
} from '@fm1box/editor/ui';
import { MAX_IMAGE_BYTES } from './image-info';
import type { AgentServiceEvent, AgentStatus, ProviderSummary } from './node';
import type { AgentEvent, Blocker, PlanStep } from './session';
import type { Role } from './types';
import {
  EMPTY_STATE, StreamBatcher, checkImageBytes, formatDuration, imageFromToolResult, isBusy, planUndo, providerBadge, reduceAssistant, runUndo,
  speedReadout, stateFromTask, summarizeLabels, toBase64, turnChanges,
  type AssistantItem, type AttachmentView, type ChatItem, type HistoryEntryView, type ToolCard, type TurnChanges,
} from './ui-model';

interface HistoryState { canUndo: boolean; canRedo: boolean; revision: number; recent: HistoryEntryView[] }
interface TaskSummaryView { id: string; goal: string; status: string; interrupted: boolean; steps: { done: number; total: number }; updatedAt: string; blocker: string | null }
interface ModelRowData { id: string; params: string | null; contextLength: number | null; capabilities: string[]; unknown?: string[]; remote?: boolean; sizeBytes?: number }
type ToolErr = { message: string; hint?: string; code?: string };

const errText = (e: unknown): string => {
  const x = e as ToolErr;
  return `${x?.message ?? String(e)}${x?.hint ? ` — ${x.hint}` : ''}`;
};

// ---------------------------------------------------------------------------------------------------
// Small presentational pieces (exported: they are rendered in tests without a bridge)
// ---------------------------------------------------------------------------------------------------

const STEP_TONE: Record<PlanStep['status'], 'ok' | 'accent' | 'danger' | 'muted'> = { done: 'ok', running: 'accent', failed: 'danger', pending: 'muted' };

/** The task plan as a numbered list with a status badge per step (hover a step for its result). Renders nothing for an empty plan. */
export function PlanList({ plan, source }: { plan: PlanStep[]; source?: string | null }) {
  if (!plan.length) return null;
  return (
    <ol className="fm-agent-plan" data-testid="agent-plan" aria-label="Plan">
      {plan.map((s, i) => (
        <li key={s.id} className={cx('fm-agent-step', `is-${s.status}`)} title={s.result ?? undefined}>
          <Badge tone={STEP_TONE[s.status]}>{s.status === 'running' ? 'now' : s.status}</Badge>
          <span className="fm-agent-step-title">{i + 1}. {s.title}</span>
          {s.attempts > 1 ? <span className="fm-muted">attempt {s.attempts}</span> : null}
        </li>
      ))}
      {source === 'fallback' ? <li className="fm-muted">The model produced no usable plan; the goal is run as one step.</li> : null}
    </ol>
  );
}

/** A collapsible card for one tool call: status, tool name, compact arguments, duration; expands to the result or error. */
export function ToolCardView({ card }: { card: ToolCard }) {
  const tone = card.status === 'ok' ? 'ok' : card.status === 'error' ? 'danger' : 'accent';
  return (
    <details className={cx('fm-agent-tool', `is-${card.status}`)} data-testid="agent-tool-card">
      <summary>
        <Badge tone={tone}>{card.status === 'running' ? 'running' : card.status === 'ok' ? 'ok' : card.errorCode ?? 'error'}</Badge>
        <span className="fm-agent-tool-name">{card.tool}</span>
        <span className="fm-agent-tool-args fm-ellipsis">{card.args}</span>
        <span className="fm-muted">{card.durationMs !== undefined ? formatDuration(card.durationMs) : ''}</span>
      </summary>
      <div className="fm-agent-tool-body">
        {card.args ? <div><span className="fm-label">Arguments</span> <code className="fm-code">{card.args}</code></div> : null}
        {card.result !== undefined ? <div><span className="fm-label">{card.status === 'error' ? 'Error' : 'Result'}</span> <code className="fm-code">{card.result}</code></div> : <div className="fm-muted">Waiting for the tool…</div>}
        {card.evidenceRef ? <div className="fm-muted">Full result stored as {card.evidenceRef}</div> : null}
      </div>
    </details>
  );
}

/** Alert card for a blocked task: the reason, what the operator must do, and an optional Resume button. */
export function BlockedCard({ blocker, onResume }: { blocker: Blocker; onResume?: () => void }) {
  return (
    <div className="fm-agent-blocked" role="alert" data-testid="agent-blocked">
      <div className="fm-agent-blocked-title"><TriangleAlert size={14} /> The assistant is blocked <Badge tone="warn">{blocker.code}</Badge></div>
      <div className="fm-agent-blocked-reason">{blocker.reason}</div>
      <div className="fm-agent-blocked-action"><span className="fm-label">What you need to do</span> {blocker.requiredAction}</div>
      {onResume ? <div className="fm-row"><Button variant="primary" icon={<Play size={12} />} onClick={onResume} title="Resume the task after you have done what is described above">Resume</Button><span className="fm-muted">or reply below to give guidance</span></div> : null}
    </div>
  );
}

/**
 * "Changes made" block of a turn: number of project changes, revision span, grouped change labels and the
 * Undo-turn button. Renders nothing when the turn changed nothing or no revisions were recorded.
 */
export function ChangesSummary({ changes, onUndo, busy }: { changes: TurnChanges | null; onUndo?: () => void; busy?: boolean }) {
  if (!changes || changes.startRevision === null || changes.endRevision === null) return null;
  const count = changes.endRevision - changes.startRevision;
  if (count <= 0) return null;
  const grouped = summarizeLabels(changes.labels);
  return (
    <div className={cx('fm-agent-changes', changes.undone && 'is-undone')} data-testid="agent-changes">
      <div className="fm-row">
        <span className="fm-label">{changes.undone ? 'Changes (undone)' : 'Changes made'}</span>
        <span className="fm-muted">{count} project change{count === 1 ? '' : 's'} · revision {changes.startRevision} → {changes.endRevision}</span>
        <span className="fm-spacer" />
        {onUndo && !changes.undone ? <Button className="fm-btn-sm" icon={<Undo2 size={12} />} disabled={busy} onClick={onUndo} title="Undo every project change of this turn">Undo turn</Button> : null}
      </div>
      {grouped.length ? (
        <ul>{grouped.map((g) => <li key={g.label}>{g.label}{g.count > 1 ? <span className="fm-muted"> ×{g.count}</span> : null}</li>)}</ul>
      ) : null}
    </div>
  );
}

/**
 * One conversation entry: a user bubble (text and image thumbnails) or an assistant turn (tool cards, harness
 * notes, the live stream while running, final text, blocked / paused state, changes and speed metrics).
 */
export function TurnView({ item, live, blocker, onUndo, onResume, busy }: { item: ChatItem; live?: ReactNode; blocker?: Blocker | null; onUndo?: (item: AssistantItem) => void; onResume?: () => void; busy?: boolean }) {
  if (item.kind === 'user') {
    return (
      <div className="fm-agent-msg fm-agent-user" data-testid="agent-user-msg">
        {item.text ? <div className="fm-agent-text">{item.text}</div> : null}
        {item.attachments.length ? (
          <div className="fm-agent-thumbs">
            {item.attachments.map((a) => (a.preview
              ? <img key={a.id} src={a.preview} alt={a.name} title={`${a.name}${a.width ? ` ${a.width}×${a.height}` : ''}`} />
              : <Badge key={a.id} tone="muted" title={a.id}>{a.name}{a.width ? ` ${a.width}×${a.height}` : ''}</Badge>))}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className={cx('fm-agent-msg fm-agent-assistant', `is-${item.state}`)} data-testid="agent-assistant-msg">
      {item.tools.map((t) => <ToolCardView key={t.callId} card={t} />)}
      {item.notes.map((n) => <div key={n} className="fm-agent-note fm-muted">{n}</div>)}
      {live}
      {item.text ? <div className="fm-agent-text">{item.text}</div> : null}
      {item.state === 'blocked' && blocker ? <BlockedCard blocker={blocker} onResume={onResume} /> : null}
      {item.state === 'paused' ? <div className="fm-agent-note">Paused. <button type="button" className="fm-btn fm-btn-ghost fm-btn-sm" title="Resume the paused task" onClick={onResume}>Resume</button></div> : null}
      <ChangesSummary changes={item.changes} busy={busy} onUndo={onUndo ? () => onUndo(item) : undefined} />
      {item.metrics ? <div className="fm-agent-metrics fm-muted">{item.metrics.model} · {speedReadout(item.metrics)} · {item.metrics.modelCalls} model call{item.metrics.modelCalls === 1 ? '' : 's'} · {formatDuration(item.metrics.totalMs)}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Assistant panel
// ---------------------------------------------------------------------------------------------------

function useToolNames(): Set<string> {
  const [names, setNames] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let alive = true;
    void getBridge().listTools().then((list) => { if (alive) setNames(new Set(list.map((t) => t.name))); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return names;
}

function ModelPicker({ status, live, onChanged }: { status: AgentStatus | undefined; live: { firstTokenMs: number | null; tokensPerSecond: number | null } | null; onChanged: () => void }) {
  const show = useDialog((s) => s.show);
  const providerId = status?.provider ?? null;
  const models = useTool<{ models: ModelRowData[] }>(providerId ? 'agent.listModels' : null, { providerId, limit: 200 }, [providerId]);
  const badge = providerBadge(status?.state ?? 'unknown');
  const options = useMemo(() => {
    const list = (models.data?.models ?? []).filter((m) => !m.capabilities.includes('embedding'));
    const ids = list.map((m) => ({ value: m.id, label: `${m.id}${m.params ? ` · ${m.params}` : ''}${m.capabilities.includes('tools') ? '' : ' · no native tools'}` }));
    if (status?.model && !ids.some((o) => o.value === status.model)) ids.unshift({ value: status.model, label: status.model });
    return ids;
  }, [models.data, status?.model]);
  return (
    <div className="fm-toolbar fm-agent-modelbar" data-testid="agent-modelbar">
      <Bot size={14} />
      {status?.model && providerId ? (
        <Select
          aria-label="Coding model" title="Model that runs the assistant (the coding role)" value={status.model} options={options} className="fm-agent-model-select"
          onChange={(model) => { void callTool('agent.setRole', { role: 'coding', providerId, model }).then(onChanged, (e) => toast.error('Could not switch model', errText(e))); }}
        />
      ) : <span className="fm-muted">No model selected</span>}
      <Badge tone={badge.tone} title={badge.meaning}>{badge.label}</Badge>
      <span className="fm-muted fm-ellipsis" title="Measured on the most recent model call" data-testid="agent-speed">{speedReadout(live ?? status?.lastCall ?? null)}</span>
      <span className="fm-spacer" />
      <IconButton label="Models and providers" onClick={() => show('agent.models')}><Settings2 size={14} /></IconButton>
    </div>
  );
}

/**
 * The Assistant panel (`agent.assistant`): chat with the local model, attachments (file, paste, drop,
 * screen / emulator screenshot), live plan and tool cards, pause / resume / cancel, Undo turn and task history.
 * All actions are tool calls through the bridge; approvals are answered in the shell's approval dialog.
 */
export function AssistantPanel() {
  const [state, dispatch] = useReducer(reduceAssistant, EMPTY_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<AttachmentView[]>([]);
  const [working, setWorking] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const tools = useToolNames();
  const screenId = useSelection((s) => s.screenId);

  const streamEl = useRef<HTMLDivElement>(null);
  const thinkEl = useRef<HTMLDivElement>(null);
  const rawEl = useRef<HTMLSpanElement>(null);
  const listEl = useRef<HTMLDivElement>(null);
  const fileEl = useRef<HTMLInputElement>(null);
  // Tokens are written straight to the DOM, at most ~30 times a second.
  const batcher = useMemo(() => new StreamBatcher((snap) => {
    if (streamEl.current) streamEl.current.textContent = snap.content;
    if (thinkEl.current) thinkEl.current.textContent = snap.thinking.length > 320 ? `…${snap.thinking.slice(-320)}` : snap.thinking;
    if (rawEl.current) rawEl.current.textContent = snap.rawChars ? `composing a tool call… (${snap.rawChars} chars)` : '';
    const list = listEl.current;
    if (list && list.scrollHeight - list.scrollTop - list.clientHeight < 120) list.scrollTop = list.scrollHeight;
  }), []);

  const status = useTool<AgentStatus>('agent.status', {}, [state.status, state.taskId]);
  const history = useTool<{ tasks: TaskSummaryView[] }>(showHistory ? 'agent.listTasks' : null, { limit: 25 }, [showHistory, state.status]);

  const finishTurn = useCallback(async (taskId: string) => {
    batcher.flush();
    const streamed = batcher.snapshot().content;
    const item = [...stateRef.current.items].reverse().find((i): i is AssistantItem => i.kind === 'assistant');
    const [task, hist] = await Promise.all([
      invokeTool<{ final: string | null; error: { code: string; message: string } | null; status: string }>('agent.getTask', { taskId }),
      invokeTool<HistoryState>('project.historyState', { limit: 200 }),
    ]);
    const start = item?.changes?.startRevision ?? null;
    const changes = hist.ok ? turnChanges(start, hist.data.revision, hist.data.recent) : null;
    const text = task.ok ? task.data.final ?? (task.data.status === 'failed' ? task.data.error?.message ?? '' : streamed) : streamed;
    dispatch({ type: 'turn_end', text, changes });
    batcher.reset();
  }, [batcher]);

  // startTask answers after the loop has already emitted its first events; they wait here for the task id.
  const awaitingTask = useRef(false);
  // Set synchronously (state updates only reach stateRef after the next render; events do not wait for that).
  const currentTask = useRef<string | null>(null);
  const early = useRef<AgentEvent[]>([]);
  const handleEvent = useCallback((e: AgentEvent) => {
    if (e.type === 'token') { batcher.push(e.channel, e.text); return; }
    if (e.type === 'tool_call') batcher.reset(); // text before a tool call was preamble, not the answer
    dispatch({ type: 'event', event: e });
    if (e.type === 'status' && (e.status === 'done' || e.status === 'paused' || e.status === 'blocked' || e.status === 'failed')) void finishTurn(e.taskId);
  }, [batcher, finishTurn]);
  useBridgeEvent('agent:event', (payload) => {
    const p = payload as AgentServiceEvent | null;
    if (!p || p.kind !== 'task') return;
    const id = currentTask.current;
    if (!id) { if (awaitingTask.current && early.current.length < 2000) early.current.push(p.event); return; }
    if (p.event.taskId === id) handleEvent(p.event);
  });

  useEffect(() => { const list = listEl.current; if (list) list.scrollTop = list.scrollHeight; }, [state.items.length]);

  const attachBytes = useCallback(async (bytes: Uint8Array, name: string, preview?: string) => {
    const check = checkImageBytes(bytes);
    if (!check.ok) { toast.warn(`${name} was not attached`, check.reason); return; }
    try {
      const a = await callTool<{ id: string; name: string; width: number | null; height: number | null }>('agent.attachImage', { dataBase64: toBase64(bytes), name });
      setPending((list) => [...list, { id: a.id, name: a.name, width: a.width, height: a.height, preview: preview ?? `data:${check.mime};base64,${toBase64(bytes)}` }].slice(-8));
    } catch (e) {
      toast.error(`${name} was not attached`, errText(e));
    }
  }, []);

  const attachFiles = useCallback(async (files: File[]) => {
    for (const file of files) {
      if (!/^image\/(png|jpeg)$/.test(file.type)) { toast.warn(`${file.name} was not attached`, 'Only PNG and JPEG images can be attached.'); continue; }
      if (file.size > MAX_IMAGE_BYTES) { toast.warn(`${file.name} was not attached`, `It is ${(file.size / 1e6).toFixed(1)} MB; the limit is ${Math.round(MAX_IMAGE_BYTES / 1e6)} MB.`); continue; }
      await attachBytes(new Uint8Array(await file.arrayBuffer()), file.name || 'pasted image');
    }
  }, [attachBytes]);

  const attachScreenshot = useCallback(async (tool: 'screen.render' | 'twin.screenshot') => {
    const r = await invokeTool(tool, tool === 'screen.render' ? (screenId ? { screenId } : {}) : {});
    if (!r.ok) { toast.error('Screenshot failed', errText(r.error)); return; }
    const b64 = imageFromToolResult(r.data);
    if (!b64) { toast.error('Screenshot failed', `${tool} did not return a PNG or JPEG image.`); return; }
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await attachBytes(bytes, tool === 'screen.render' ? 'current screen.png' : 'emulator.png');
  }, [attachBytes, screenId]);

  const send = useCallback(async () => {
    const text = draft.trim();
    const attachments = pending;
    if (!text && !attachments.length) return;
    const cur = stateRef.current;
    const hist = await invokeTool<HistoryState>('project.historyState', { limit: 0 });
    dispatch({ type: 'send', text, attachments, startRevision: hist.ok ? hist.data.revision : null });
    setDraft('');
    setPending([]);
    batcher.reset();
    const ids = attachments.map((a) => a.id);
    const continuing = cur.taskId && cur.status !== 'failed' && cur.status !== 'idle';
    if (!continuing) { early.current = []; currentTask.current = null; awaitingTask.current = true; }
    const r = continuing
      ? await invokeTool<{ taskId: string; status: string }>('agent.sendMessage', { taskId: cur.taskId, text, attachments: ids })
      : await invokeTool<{ taskId: string; status: string }>('agent.startTask', { goal: text || 'Use the attached image.', attachments: ids });
    awaitingTask.current = false;
    if (!r.ok) { dispatch({ type: 'send_failed', message: errText(r.error) }); return; }
    if (!continuing) {
      currentTask.current = r.data.taskId;
      dispatch({ type: 'started', taskId: r.data.taskId });
      for (const e of early.current.splice(0)) if (e.taskId === r.data.taskId) handleEvent(e);
    }
    // A message to a paused task is an instruction to go on.
    else if (r.data.status === 'paused') void invokeTool('agent.resumeTask', { taskId: r.data.taskId });
  }, [draft, pending, batcher, handleEvent]);

  const control = useCallback(async (tool: 'agent.pauseTask' | 'agent.resumeTask' | 'agent.cancelTask') => {
    const taskId = stateRef.current.taskId;
    if (!taskId) return;
    setWorking(true);
    const r = await invokeTool(tool, { taskId });
    setWorking(false);
    if (!r.ok) toast.error('The assistant did not respond', errText(r.error));
  }, []);

  const undoTurn = useCallback(async (item: AssistantItem) => {
    const span = item.changes && item.changes.startRevision !== null && item.changes.endRevision !== null ? item.changes.endRevision - item.changes.startRevision : 0;
    const hist = await invokeTool<HistoryState>('project.historyState', { limit: Math.min(200, Math.max(1, span)) });
    if (!hist.ok) { toast.error('Undo is not available', errText(hist.error)); return; }
    const plan = planUndo(item.changes, hist.data);
    if (!plan.ok) { toast.warn('This turn cannot be undone automatically', plan.reason ?? undefined); return; }
    setWorking(true);
    const done = await runUndo(plan, () => callTool<{ undone: boolean; label: string | null }>('project.undo', {}));
    setWorking(false);
    if (done.undone === plan.steps) { dispatch({ type: 'undone', itemId: item.id }); toast.ok(`Undid ${done.undone} change${done.undone === 1 ? '' : 's'}`, 'The project is back at the revision from before this turn. Redo brings them back.'); }
    else toast.warn(`Undid ${done.undone} of ${plan.steps} changes`, done.stopped ?? undefined);
  }, []);

  const openTask = useCallback(async (taskId: string, resume: boolean) => {
    try {
      const task = await callTool<Parameters<typeof stateFromTask>[0]>('agent.getTask', { taskId, detail: true });
      batcher.reset();
      currentTask.current = taskId;
      dispatch({ type: 'load', state: stateFromTask(task) });
      setShowHistory(false);
      if (resume) { const r = await invokeTool('agent.resumeTask', { taskId }); if (!r.ok) toast.error('Could not resume the task', errText(r.error)); }
    } catch (e) {
      toast.error('Could not open the task', errText(e));
    }
  }, [batcher]);

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.items].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter((f): f is File => !!f);
    if (files.length) { e.preventDefault(); void attachFiles(files); }
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    void attachFiles([...e.dataTransfer.files]);
  };

  const busy = isBusy(state);
  const lastAssistant = [...state.items].reverse().find((i): i is AssistantItem => i.kind === 'assistant') ?? null;
  const live = (
    <div className="fm-agent-live" aria-live="polite">
      <div ref={thinkEl} className="fm-agent-thinking fm-muted" />
      <div ref={streamEl} className="fm-agent-text fm-agent-stream" />
      <span ref={rawEl} className="fm-muted" />
    </div>
  );

  return (
    <div className="fm-panel fm-agent" data-testid="agent-assistant" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <ModelPicker status={status.data} live={lastAssistant?.metrics ?? null} onChanged={status.reload} />
      <div className="fm-toolbar">
        <Badge tone={state.status === 'blocked' ? 'warn' : state.status === 'failed' ? 'danger' : busy ? 'accent' : 'muted'} title={state.statusReason ?? undefined}>
          {state.status === 'idle' ? 'ready' : state.status === 'waiting_approval' ? 'waiting for approval' : state.status}{busy && state.phase !== 'idle' ? ` · ${state.phase}` : ''}
        </Badge>
        <span className="fm-spacer" />
        {state.status === 'running' ? <IconButton label="Pause" disabled={working} onClick={() => void control('agent.pauseTask')}><Pause size={14} /></IconButton> : null}
        {state.status === 'paused' || state.status === 'blocked' ? <IconButton label="Resume" disabled={working} onClick={() => void control('agent.resumeTask')}><Play size={14} /></IconButton> : null}
        {busy || state.status === 'paused' || state.status === 'blocked' ? <IconButton label="Cancel task" disabled={working} onClick={() => void control('agent.cancelTask')}><CircleStop size={14} /></IconButton> : null}
        <IconButton label="Task history" active={showHistory} onClick={() => setShowHistory((v) => !v)}><History size={14} /></IconButton>
        <IconButton label="New conversation" disabled={busy} onClick={() => { batcher.reset(); currentTask.current = null; dispatch({ type: 'reset' }); }}><Plus size={14} /></IconButton>
      </div>

      {showHistory ? (
        <div className="fm-agent-history fm-scroll" data-testid="agent-history">
          {history.data?.tasks.length ? history.data.tasks.map((t) => (
            <div key={t.id} className={cx('fm-list-item', t.id === state.taskId && 'is-selected')} onClick={() => void openTask(t.id, false)}>
              <Badge tone={t.interrupted ? 'warn' : t.status === 'done' ? 'ok' : t.status === 'failed' ? 'danger' : t.status === 'blocked' ? 'warn' : 'muted'}>{t.interrupted ? 'interrupted' : t.status}</Badge>
              <span className="fm-grow fm-ellipsis" title={t.blocker ?? t.goal}>{t.goal}</span>
              <span className="fm-muted">{t.steps.done}/{t.steps.total}</span>
              {t.interrupted || t.status === 'paused' || t.status === 'blocked'
                ? <button type="button" className="fm-btn fm-btn-sm" title="Open this task and continue it" onClick={(e) => { e.stopPropagation(); void openTask(t.id, true); }}>Resume</button> : null}
            </div>
          )) : <div className="fm-muted fm-agent-pad">{history.loading ? 'Loading…' : history.error ? history.error.message : 'No earlier tasks.'}</div>}
        </div>
      ) : null}

      <PlanList plan={state.plan.length > 1 || state.plan.some((s) => s.status === 'failed') ? state.plan : []} source={state.planSource} />

      <div ref={listEl} className="fm-agent-list fm-scroll" data-testid="agent-messages">
        {state.items.length === 0 ? (
          <EmptyState icon={<Bot size={22} />} title="Ask for a change to your firmware project">
            Describe what you want, or attach a reference image or a screenshot. Every change the assistant makes is listed and can be undone.
          </EmptyState>
        ) : state.items.map((item) => (
          <TurnView
            key={item.id} item={item} busy={working || busy}
            live={item === lastAssistant && item.state === 'running' ? live : undefined}
            blocker={item === lastAssistant ? state.blocker : null}
            onUndo={(it) => void undoTurn(it)} onResume={() => void control('agent.resumeTask')}
          />
        ))}
        {state.status === 'waiting_approval' ? (
          <div className="fm-agent-note" data-testid="agent-waiting"><Hourglass size={12} /> Waiting for your approval: {state.statusReason ?? 'a tool needs permission'}. Answer in the approval dialog.</div>
        ) : null}
        {state.error ? <div className="fm-agent-note fm-agent-error" role="alert">{state.error}</div> : null}
      </div>

      <div className="fm-agent-composer">
        {pending.length ? (
          <div className="fm-agent-thumbs">
            {pending.map((a) => (
              <span key={a.id} className="fm-agent-thumb">
                {a.preview ? <img src={a.preview} alt={a.name} /> : null}
                <span className="fm-ellipsis" title={a.name}>{a.name}</span>
                <button type="button" className="fm-btn fm-btn-icon fm-btn-ghost" aria-label={`Remove ${a.name}`} title={`Remove ${a.name}`} onClick={() => setPending((l) => l.filter((x) => x.id !== a.id))}><X size={11} /></button>
              </span>
            ))}
          </div>
        ) : null}
        <textarea
          className="fm-input fm-agent-input" rows={3} value={draft} spellCheck={false}
          placeholder={state.status === 'blocked' ? 'Reply to unblock the assistant…' : 'Ask for a change, or paste an image…'}
          aria-label="Message to the assistant"
          title="Message to the assistant. Enter sends, Shift+Enter adds a line; paste or drop PNG/JPEG images to attach them"
          onChange={(e) => setDraft(e.target.value)} onPaste={onPaste}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
        />
        <div className="fm-row">
          <input ref={fileEl} type="file" accept="image/png,image/jpeg" multiple hidden aria-label="Choose PNG or JPEG images to attach" title="Choose PNG or JPEG images to attach" onChange={(e) => { void attachFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
          <IconButton label="Attach an image (PNG or JPEG)" onClick={() => fileEl.current?.click()}><Paperclip size={14} /></IconButton>
          {tools.has('screen.render') ? <IconButton label="Attach a picture of the current screen" onClick={() => void attachScreenshot('screen.render')}><Monitor size={14} /></IconButton> : null}
          {tools.has('twin.screenshot') ? <IconButton label="Attach a screenshot of the emulator" onClick={() => void attachScreenshot('twin.screenshot')}><Camera size={14} /></IconButton> : null}
          <span className="fm-spacer" />
          <Button variant="primary" icon={<Send size={12} />} disabled={!draft.trim() && !pending.length} onClick={() => void send()} title="Send the message (Enter)">Send</Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Model manager
// ---------------------------------------------------------------------------------------------------

const ROLE_LIST: readonly Role[] = ['coding', 'vision', 'planning', 'embedding'];
const SCOPE_LABEL: Record<string, string> = { loopback: 'this computer', lan: 'local network', public: 'internet' };

/** A provider list row: state badge (hover for the reason), name, kind / version / address, network scope, model count, probe and remove actions. */
export function ProviderRow({ provider, selected, onSelect, onProbe, onRemove }: { provider: ProviderSummary; selected?: boolean; onSelect?: () => void; onProbe?: () => void; onRemove?: () => void }) {
  const badge = providerBadge(provider.state);
  return (
    <div className={cx('fm-list-item fm-agent-provider', selected && 'is-selected')} onClick={onSelect} data-testid="agent-provider">
      <Badge tone={badge.tone} title={provider.reason ?? badge.meaning}>{badge.label}</Badge>
      <span className="fm-grow fm-ellipsis" title={provider.baseUrl}>{provider.label ?? provider.id} <span className="fm-muted">{provider.kind}{provider.version ? ` ${provider.version}` : ''} · {provider.baseUrl}</span></span>
      <Badge tone={provider.scope === 'loopback' ? 'muted' : provider.scope === 'lan' ? 'accent' : 'warn'}>{SCOPE_LABEL[provider.scope] ?? provider.scope}</Badge>
      {provider.models !== null ? <span className="fm-muted">{provider.models} models</span> : null}
      {onProbe ? <IconButton label="Probe now" onClick={(e) => { e.stopPropagation(); onProbe(); }}><RefreshCw size={12} /></IconButton> : null}
      {onRemove ? <IconButton label="Remove provider" onClick={(e) => { e.stopPropagation(); onRemove(); }}><Trash2 size={12} /></IconButton> : null}
    </div>
  );
}

interface Bench { coldLoadMs: number | null; coldLoadNote: string | null; firstTokenMs: { p50: number | null; p95: number | null }; tokensPerSecond: { p50: number | null; p95: number | null }; runs: number }

/**
 * A model table row: id (with a "cloud" warning for remote models), parameters, context, reported and unknown
 * capabilities, assigned roles, and the role picker / verify / benchmark / unload actions with their results.
 */
export function ModelRow({ model, roles, bench, verify, busy, onRole, onVerify, onBenchmark, onUnload }: {
  model: ModelRowData; roles: Role[]; bench?: Bench; verify?: string; busy?: boolean;
  onRole?: (role: Role) => void; onVerify?: () => void; onBenchmark?: () => void; onUnload?: () => void;
}) {
  return (
    <tr data-testid="agent-model-row">
      <td className="fm-ellipsis" title={model.id}>{model.id}{model.remote ? <Badge tone="warn" title="Runs on a remote cloud: prompts leave this machine">cloud</Badge> : null}</td>
      <td>{model.params ?? <span className="fm-muted" title="Not reported by the server">unknown</span>}</td>
      <td>{model.contextLength ?? <span className="fm-muted" title="Not reported by the server">unknown</span>}</td>
      <td>
        {model.capabilities.map((c) => <Badge key={c} tone={c === 'tools' ? 'ok' : 'default'}>{c}</Badge>)}
        {(model.unknown ?? []).map((c) => <Badge key={c} tone="muted" title="The server does not report this; run Verify to test it">{c}?</Badge>)}
        {roles.map((r) => <Badge key={r} tone="accent" title={`Assigned to the ${r} role`}>{r}</Badge>)}
      </td>
      <td className="fm-agent-model-actions">
        <Select aria-label={`Use ${model.id} as`} title={`Assign ${model.id} to a role (coding, vision, planning, embedding)`} value="" options={[{ value: '', label: 'Use as…' }, ...ROLE_LIST.map((r) => ({ value: r, label: r }))]} onChange={(r) => { if (r) onRole?.(r as Role); }} disabled={busy} />
        <IconButton label="Verify tool calling live" disabled={busy} onClick={onVerify}><Check size={12} /></IconButton>
        <IconButton label="Benchmark (cold load, first token, tokens/s)" disabled={busy} onClick={onBenchmark}><Gauge size={12} /></IconButton>
        <IconButton label="Unload from memory" disabled={busy} onClick={onUnload}><X size={12} /></IconButton>
        {verify ? <div className="fm-muted fm-agent-model-note">{verify}</div> : null}
        {bench ? (
          <div className="fm-muted fm-agent-model-note" data-testid="agent-bench">
            measured over {bench.runs} runs: cold load {bench.coldLoadMs === null ? `n/a${bench.coldLoadNote ? ` (${bench.coldLoadNote})` : ''}` : formatDuration(bench.coldLoadMs)} · first token p50 {formatDuration(bench.firstTokenMs.p50)} / p95 {formatDuration(bench.firstTokenMs.p95)} · {bench.tokensPerSecond.p50 ?? '–'} / {bench.tokensPerSecond.p95 ?? '–'} tok/s
          </div>
        ) : null}
      </td>
    </tr>
  );
}

interface Job { kind: 'pull' | 'import'; callId: string; label: string; fraction: number | null; message: string; state: 'running' | 'done' | 'failed' | 'cancelled' }

/**
 * The "Models and providers" dialog (`agent.models`): add / probe / remove model servers, assign roles,
 * list models with capabilities, verify / benchmark / unload them, download a model or import a GGUF file
 * with progress and cancel. Adding a LAN or internet server is subject to the app's network policy.
 */
export function ModelManagerDialog() {
  const providers = useTool<ProviderSummary[]>('agent.listProviders', {}, []);
  const status = useTool<AgentStatus>('agent.status', {}, []);
  const [selected, setSelected] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const providerId = selected ?? providers.data?.[0]?.id ?? null;
  const models = useTool<{ total: number; models: ModelRowData[] }>(providerId ? 'agent.listModels' : null, { providerId, limit: 200, refresh: tick > 0 }, [providerId, tick]);
  const [url, setUrl] = useState('http://127.0.0.1:11434');
  const [kind, setKind] = useState<'auto' | 'ollama' | 'openai-compat'>('auto');
  const [apiKey, setApiKey] = useState('');
  const [pullName, setPullName] = useState('');
  const [ggufPath, setGgufPath] = useState('');
  const [ggufName, setGgufName] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [bench, setBench] = useState<Record<string, Bench>>({});
  const [verified, setVerified] = useState<Record<string, string>>({});
  const jobRef = useRef(job);
  jobRef.current = job;
  const lastProgress = useRef(0);

  const reloadAll = () => { providers.reload(); status.reload(); };
  useBridgeEvent('agent:event', (payload) => {
    const p = payload as AgentServiceEvent | null;
    if (p?.kind === 'providers' || p?.kind === 'roles') reloadAll();
  });
  useBridgeEvent('tool:progress', (p) => {
    const j = jobRef.current;
    if (!j || p.callId !== j.callId) return;
    const now = Date.now();
    if (now - lastProgress.current < 100 && p.fraction < 1) return; // at most ~10 updates per second
    lastProgress.current = now;
    setJob({ ...j, fraction: p.fraction, message: p.message ?? j.message });
  });

  const act = async (key: string, fn: () => Promise<unknown>, okMessage?: string) => {
    setBusy(key);
    try { await fn(); if (okMessage) toast.ok(okMessage); } catch (e) { toast.error('That did not work', errText(e)); } finally { setBusy(null); reloadAll(); }
  };
  const runJob = async (kind_: Job['kind'], label: string, tool: string, input: unknown) => {
    const callId = `${kind_}_${Date.now().toString(36)}`;
    setJob({ kind: kind_, callId, label, fraction: null, message: 'starting', state: 'running' });
    const r = await invokeTool(tool, input, { callId });
    setJob((j) => (j && j.callId === callId ? { ...j, state: r.ok ? 'done' : r.error.code === 'cancelled' ? 'cancelled' : 'failed', fraction: r.ok ? 1 : j.fraction, message: r.ok ? 'done' : errText(r.error) } : j));
    if (r.ok) setTick((t) => t + 1);
    reloadAll();
  };
  const rolesOf = (model: string): Role[] => ROLE_LIST.filter((r) => status.data?.roles[r]?.providerId === providerId && status.data?.roles[r]?.model === model);

  return (
    <div className="fm-col fm-agent-models" data-testid="agent-models">
      <Section title="Providers">
        <div className="fm-list">
          {(providers.data ?? []).map((p) => (
            <ProviderRow
              key={p.id} provider={p} selected={p.id === providerId} onSelect={() => setSelected(p.id)}
              onProbe={() => void act(`probe:${p.id}`, () => callTool('agent.probeProvider', { id: p.id }))}
              onRemove={() => void act(`remove:${p.id}`, () => callTool('agent.removeProvider', { id: p.id }), `Removed ${p.id}`)}
            />
          ))}
          {providers.data && providers.data.length === 0 ? <div className="fm-muted fm-agent-pad">No provider yet. Add a local Ollama, llama-server or vLLM endpoint below.</div> : null}
          {providers.error ? <div className="fm-agent-error fm-agent-pad">{providers.error.message}</div> : null}
        </div>
        <div className="fm-row fm-agent-form">
          <input className="fm-input fm-grow" aria-label="Server address" title="Base URL of the model server (Ollama default: http://127.0.0.1:11434)" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:11434" />
          <Select aria-label="Server type" title="Server type: detect automatically, Ollama, or OpenAI-compatible (llama-server, vLLM)" value={kind} onChange={setKind} options={[{ value: 'auto', label: 'detect' }, { value: 'ollama', label: 'Ollama' }, { value: 'openai-compat', label: 'OpenAI-compatible' }]} />
          <input className="fm-input" aria-label="API key (optional)" title="API key, only for servers that require one; kept in the OS credential store when available, never in project files" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="API key (optional)" autoComplete="off" />
          <Button icon={<Plus size={12} />} title="Probe the server and add it as a provider" disabled={busy !== null || !url.trim()} onClick={() => void act('add', async () => { const r = await callTool<{ id: string; state: string; reason: string | null }>('agent.addProvider', { baseUrl: url.trim(), kind, ...(apiKey ? { apiKey } : {}) }); setSelected(r.id); setApiKey(''); if (r.state !== 'reachable') toast.warn(`Added, but the server is ${r.state}`, r.reason ?? undefined); })}>Add</Button>
        </div>
      </Section>

      <Section title="Roles">
        <table className="fm-table"><tbody>
          {ROLE_LIST.map((role) => {
            const slot = status.data?.roles[role];
            const badge = providerBadge(slot ? slot.state : 'unset');
            return (
              <tr key={role} data-testid={`agent-role-${role}`}>
                <td><span className="fm-label">{role}</span></td>
                <td className="fm-ellipsis">{slot ? `${slot.model} on ${slot.providerId}` : <span className="fm-muted">{role === 'planning' ? 'uses the coding model' : 'not assigned'}</span>}</td>
                <td><Badge tone={badge.tone} title={badge.meaning}>{badge.label}</Badge></td>
                <td>{slot ? <button type="button" className="fm-btn fm-btn-sm fm-btn-ghost" title={`Unassign the ${role} model`} onClick={() => void act(`clear:${role}`, () => callTool('agent.setRole', { role, clear: true }))}>Clear</button> : null}</td>
              </tr>
            );
          })}
        </tbody></table>
        <div className="fm-muted">Last measured: {speedReadout(status.data?.lastCall ?? null)}{status.data?.lastCall ? ` (${status.data.lastCall.model})` : ''}</div>
      </Section>

      <Section title={providerId ? `Models on ${providerId}` : 'Models'} actions={providerId ? <IconButton label="Refresh model list" onClick={() => setTick((t) => t + 1)}><RefreshCw size={12} /></IconButton> : null}>
        {models.error ? <div className="fm-agent-error fm-agent-pad" role="alert">{models.error.message}{models.error.hint ? ` — ${models.error.hint}` : ''}</div> : null}
        {models.loading && !models.data ? <div className="fm-muted fm-agent-pad">Loading…</div> : null}
        {models.data ? (
          <table className="fm-table fm-agent-model-table">
            <thead><tr><th>Model</th><th>Params</th><th>Context</th><th>Capabilities</th><th>Actions</th></tr></thead>
            <tbody>
              {models.data.models.map((m) => (
                <ModelRow
                  key={m.id} model={m} roles={rolesOf(m.id)} bench={bench[m.id]} verify={verified[m.id]} busy={busy !== null}
                  onRole={(role) => void act(`role:${m.id}`, async () => { const r = await callTool<{ warnings: string[] }>('agent.setRole', { role, providerId, model: m.id }); if (r.warnings.length) toast.warn(`${m.id} is now the ${role} model`, r.warnings.join(' ')); else toast.ok(`${m.id} is now the ${role} model`); })}
                  onVerify={() => void act(`verify:${m.id}`, async () => { const r = await callTool<Array<{ capability: string; ok: boolean; detail: string }>>('agent.verifyModel', { providerId, model: m.id, checks: m.capabilities.includes('vision') ? ['tools', 'vision'] : ['tools'] }); setVerified((v) => ({ ...v, [m.id]: r.map((x) => `${x.capability}: ${x.ok ? 'works' : 'does not work'} — ${x.detail}`).join(' | ') })); })}
                  onBenchmark={() => void act(`bench:${m.id}`, async () => { const r = await callTool<Bench>('agent.benchmark', { providerId, model: m.id, runs: 3 }); setBench((b) => ({ ...b, [m.id]: r })); })}
                  onUnload={() => void act(`unload:${m.id}`, () => callTool('agent.unloadModel', { providerId, model: m.id }), `Unloaded ${m.id}`)}
                />
              ))}
            </tbody>
          </table>
        ) : null}
      </Section>

      <Section title="Get a model">
        <div className="fm-row fm-agent-form">
          <input className="fm-input fm-grow" aria-label="Model to download" title="Model tag to download from the Ollama library" value={pullName} onChange={(e) => setPullName(e.target.value)} placeholder="Model tag, e.g. qwen3.5:4b-q4_K_M" />
          <Button title="Download the model to the selected provider (Ollama only; a cancelled download resumes)" disabled={!providerId || !pullName.trim() || job?.state === 'running'} onClick={() => void runJob('pull', pullName.trim(), 'agent.pullModel', { providerId, model: pullName.trim() })}>
            {job?.kind === 'pull' && job.state === 'cancelled' && job.label === pullName.trim() ? 'Resume download' : 'Download'}
          </Button>
        </div>
        <div className="fm-row fm-agent-form">
          <input className="fm-input fm-grow" aria-label="Path of a .gguf file" title="Full path of a .gguf model file on this computer" value={ggufPath} onChange={(e) => setGgufPath(e.target.value)} placeholder="Path of a .gguf file on this computer" />
          <input className="fm-input" aria-label="Name for the imported model" title="Model name the server will list the import under" value={ggufName} onChange={(e) => setGgufName(e.target.value)} placeholder="Model name" />
          <Button title="Create a model on the selected Ollama provider from the GGUF file" disabled={!providerId || !ggufPath.trim() || !ggufName.trim() || job?.state === 'running'} onClick={() => void runJob('import', ggufName.trim(), 'agent.importGguf', { providerId, path: ggufPath.trim(), model: ggufName.trim() })}>Import GGUF</Button>
        </div>
        {job ? (
          <div className="fm-agent-job" data-testid="agent-job">
            <div className="fm-row">
              <span className="fm-grow fm-ellipsis">{job.kind === 'pull' ? 'Downloading' : 'Importing'} {job.label}: {job.message}</span>
              {job.state === 'running'
                ? <Button className="fm-btn-sm" title="Stop the transfer (downloaded data is kept for resume)" onClick={() => void getBridge().cancelTool(job.callId)}>Cancel</Button>
                : <Badge tone={job.state === 'done' ? 'ok' : job.state === 'cancelled' ? 'warn' : 'danger'}>{job.state === 'cancelled' ? 'cancelled — downloaded data is kept' : job.state}</Badge>}
            </div>
            <ProgressBar value={job.state === 'running' || job.fraction !== null ? job.fraction : 0} tone={job.state === 'failed' ? 'danger' : job.state === 'done' ? 'ok' : undefined} label={job.fraction !== null ? `${Math.round(job.fraction * 100)}%` : undefined} />
          </div>
        ) : null}
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Registration and styles
// ---------------------------------------------------------------------------------------------------

/** Plug the assistant into the shell. Idempotent. */
export function registerAgentUi(): void {
  registerPanels([{ id: 'agent.assistant', title: 'Assistant', component: AssistantPanel, location: 'right', workspaces: '*', order: 40 }]);
  registerDialog('agent.models', { title: 'Models and providers', component: ModelManagerDialog, width: 900, height: 640 });
  registerCommand({ id: 'agent.models', title: 'Assistant: Models and Providers…', group: 'View', run: () => useDialog.getState().show('agent.models') });
}

/** Styles for the classes this package adds on top of the shared fm-* vocabulary. */
export const agentCss = `
.fm-agent { display: flex; flex-direction: column; min-height: 0; height: 100%; }
.fm-agent-modelbar { gap: var(--fm-space-3); }
.fm-agent-model-select { max-width: 46%; min-width: 0; }
.fm-agent-pad { padding: var(--fm-space-4); }
.fm-agent-history { max-height: 38%; border-bottom: 1px solid var(--fm-border); }
.fm-agent-plan { list-style: none; margin: 0; padding: var(--fm-space-3) var(--fm-space-4); border-bottom: 1px solid var(--fm-border); display: flex; flex-direction: column; gap: var(--fm-space-2); }
.fm-agent-step { display: flex; align-items: center; gap: var(--fm-space-3); min-width: 0; }
.fm-agent-step-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fm-agent-step.is-done .fm-agent-step-title { color: var(--fm-muted); }
.fm-agent-list { flex: 1; min-height: 0; padding: var(--fm-space-4); display: flex; flex-direction: column; gap: var(--fm-space-4); }
.fm-agent-msg { display: flex; flex-direction: column; gap: var(--fm-space-3); max-width: 100%; min-width: 0; }
.fm-agent-user { align-self: flex-end; max-width: 88%; padding: var(--fm-space-3) var(--fm-space-4); background: var(--fm-accent-soft); border-radius: var(--fm-radius-lg); }
.fm-agent-assistant { align-self: stretch; }
.fm-agent-text { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; line-height: 1.5; }
.fm-agent-stream:empty, .fm-agent-thinking:empty { display: none; }
.fm-agent-thinking { white-space: pre-wrap; font-style: italic; font-size: var(--fm-font-size-sm); border-left: 2px solid var(--fm-border-strong); padding-left: var(--fm-space-3); }
.fm-agent-note { display: flex; align-items: center; gap: var(--fm-space-2); font-size: var(--fm-font-size-sm); }
.fm-agent-error { color: var(--fm-danger); }
.fm-agent-metrics { font-size: var(--fm-font-size-sm); }
.fm-agent-tool { border: 1px solid var(--fm-border); border-radius: var(--fm-radius); background: var(--fm-panel-2); }
.fm-agent-tool > summary { display: flex; align-items: center; gap: var(--fm-space-3); padding: var(--fm-space-2) var(--fm-space-3); cursor: pointer; list-style: none; min-width: 0; }
.fm-agent-tool > summary::-webkit-details-marker { display: none; }
.fm-agent-tool.is-error { border-color: var(--fm-danger); }
.fm-agent-tool-name { font-family: var(--fm-mono); color: var(--fm-text-strong); white-space: nowrap; }
.fm-agent-tool-args { flex: 1; min-width: 0; font-family: var(--fm-mono); color: var(--fm-muted); }
.fm-agent-tool-body { display: flex; flex-direction: column; gap: var(--fm-space-2); padding: var(--fm-space-3); border-top: 1px solid var(--fm-border); }
.fm-agent-tool-body .fm-code { white-space: pre-wrap; overflow-wrap: anywhere; }
.fm-agent-changes { border: 1px solid var(--fm-border); border-radius: var(--fm-radius); padding: var(--fm-space-3); background: var(--fm-ok-soft); }
.fm-agent-changes.is-undone { background: transparent; opacity: 0.7; }
.fm-agent-changes.is-undone ul { text-decoration: line-through; }
.fm-agent-changes ul { margin: var(--fm-space-2) 0 0; padding-left: var(--fm-space-6); }
.fm-agent-blocked { border: 1px solid var(--fm-warn); border-radius: var(--fm-radius); background: var(--fm-warn-soft); padding: var(--fm-space-4); display: flex; flex-direction: column; gap: var(--fm-space-3); }
.fm-agent-blocked-title { display: flex; align-items: center; gap: var(--fm-space-3); font-weight: 600; color: var(--fm-text-strong); }
.fm-agent-blocked-reason, .fm-agent-blocked-action { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.fm-agent-composer { border-top: 1px solid var(--fm-border); padding: var(--fm-space-3); display: flex; flex-direction: column; gap: var(--fm-space-3); }
.fm-agent-input { width: 100%; height: auto; min-height: 52px; resize: vertical; padding: var(--fm-space-3); line-height: 1.4; font-family: var(--fm-font); }
.fm-agent-thumbs { display: flex; flex-wrap: wrap; gap: var(--fm-space-3); }
.fm-agent-thumbs img { max-width: 120px; max-height: 80px; border: 1px solid var(--fm-border); border-radius: var(--fm-radius-sm); object-fit: contain; background: #000; }
.fm-agent-thumb { display: inline-flex; align-items: center; gap: var(--fm-space-2); max-width: 200px; padding: 2px var(--fm-space-2); border: 1px solid var(--fm-border); border-radius: var(--fm-radius); background: var(--fm-panel-2); }
.fm-agent-thumb img { max-width: 36px; max-height: 24px; }
.fm-agent-models { gap: var(--fm-space-4); }
.fm-agent-form { padding: var(--fm-space-3) 0; }
.fm-agent-model-table td { vertical-align: top; padding-top: var(--fm-space-2); padding-bottom: var(--fm-space-2); }
.fm-agent-model-table .fm-badge { margin-right: var(--fm-space-2); }
.fm-agent-model-actions { white-space: nowrap; }
.fm-agent-model-note { white-space: normal; max-width: 420px; font-size: var(--fm-font-size-sm); }
.fm-agent-job { display: flex; flex-direction: column; gap: var(--fm-space-2); padding: var(--fm-space-3) 0; }
`;
