import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_BYTES } from './image-info';
import { RED_PNG_BASE64 } from './providers/probes';
import type { AgentEvent } from './session';
import {
  EMPTY_STATE, StreamBatcher, checkImageBytes, compactArgs, formatDuration, imageFromToolResult, isBusy, planUndo, providerBadge, reduceAssistant,
  runUndo, speedReadout, stateFromTask, summarizeLabels, toBase64, turnChanges,
  type AssistantItem, type AssistantState, type StreamSnapshot,
} from './ui-model';

/** Manual clock + scheduler so batching is tested without real time. */
function fakeClock() {
  let now = 0;
  let timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let seq = 0;
  return {
    now: () => now,
    schedule: (fn: () => void, ms: number) => { const id = ++seq; timers.push({ at: now + ms, fn, id }); return id; },
    cancel: (h: unknown) => { timers = timers.filter((t) => t.id !== h); },
    advance: (ms: number) => {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((t) => t !== next);
        now = next.at;
        next.fn();
      }
      now = end;
    },
    pending: () => timers.length,
  };
}

describe('StreamBatcher', () => {
  it('delivers every token but calls the sink at most ~30 times per second', () => {
    const clock = fakeClock();
    const seen: StreamSnapshot[] = [];
    const b = new StreamBatcher((s) => seen.push(s), clock);
    // 600 tokens over one second (a fast local model): one token every ~1.67 ms.
    let expected = '';
    for (let i = 0; i < 600; i++) {
      b.push('content', `t${i} `);
      expected += `t${i} `;
      clock.advance(1000 / 600);
    }
    clock.advance(100);
    expect(seen.at(-1)!.content).toBe(expected);
    expect(b.flushes).toBeLessThanOrEqual(31);
    expect(b.flushes).toBeGreaterThanOrEqual(25); // still smooth: not starved either
    expect(clock.pending()).toBe(0);
  });

  it('shows the first token without waiting, keeps channels apart and counts raw JSON instead of showing it', () => {
    const clock = fakeClock();
    const seen: StreamSnapshot[] = [];
    const b = new StreamBatcher((s) => seen.push(s), clock);
    b.push('thinking', 'hmm');
    b.push('raw', '{"action":');
    b.push('content', 'Hi');
    expect(seen).toHaveLength(0); // coalesced within the same tick
    clock.advance(0);
    expect(seen).toEqual([{ content: 'Hi', thinking: 'hmm', rawChars: 10 }]);
    b.push('content', ' there');
    clock.advance(10);
    expect(seen).toHaveLength(1); // inside the 34 ms window
    clock.advance(30);
    expect(seen.at(-1)).toEqual({ content: 'Hi there', thinking: 'hmm', rawChars: 10 });
  });

  it('flush() empties the buffer immediately and reset() starts a new reply', () => {
    const clock = fakeClock();
    const seen: StreamSnapshot[] = [];
    const b = new StreamBatcher((s) => seen.push(s), clock);
    b.push('content', 'partial');
    b.flush();
    expect(seen.at(-1)!.content).toBe('partial');
    expect(clock.pending()).toBe(0);
    b.flush();
    expect(seen).toHaveLength(1); // nothing new: no extra sink call
    b.push('content', ' more');
    b.reset();
    expect(seen.at(-1)).toEqual({ content: '', thinking: '', rawChars: 0 });
    clock.advance(100);
    expect(seen.at(-1)!.content).toBe(''); // the cancelled timer did not resurrect old text
  });
});

const ev = (e: Record<string, unknown>): { type: 'event'; event: AgentEvent } => ({ type: 'event', event: { taskId: 't1', ...e } as AgentEvent });

function started(): AssistantState {
  let s = reduceAssistant(EMPTY_STATE, { type: 'send', text: 'Add a cutoff knob', attachments: [{ id: 'att_1', name: 'ref.png', width: 320, height: 240 }], startRevision: 10 });
  s = reduceAssistant(s, { type: 'started', taskId: 't1' });
  return s;
}
const assistantOf = (s: AssistantState) => s.items.filter((i): i is AssistantItem => i.kind === 'assistant').at(-1)!;

describe('reduceAssistant', () => {
  it('builds a turn from events: plan, tool cards, metrics, final state — tokens never touch state', () => {
    let s = started();
    expect(s.items.map((i) => i.kind)).toEqual(['user', 'assistant']);
    expect(s.items[0]).toMatchObject({ text: 'Add a cutoff knob', attachments: [{ id: 'att_1' }] });
    expect(assistantOf(s)).toMatchObject({ taskId: 't1', state: 'running', changes: { startRevision: 10, endRevision: null } });
    expect(isBusy(s)).toBe(true);

    const before = s;
    s = reduceAssistant(s, ev({ type: 'token', text: 'Hel', channel: 'content' }));
    expect(s).toBe(before); // same object: a token causes no re-render

    s = reduceAssistant(s, ev({ type: 'plan', steps: [{ id: 's1', title: 'Add knob', status: 'running', attempts: 1 }], source: 'single' }));
    s = reduceAssistant(s, ev({ type: 'tool_call', callId: 'c1', stepId: 's1', tool: 'screen.addWidget', input: { type: 'knob', x: 12, y: 150, label: 'Cutoff', props: { a: 1 } } }));
    expect(assistantOf(s).tools[0]).toEqual({ callId: 'c1', tool: 'screen.addWidget', stepId: 's1', status: 'running', args: 'type: "knob", x: 12, y: 150, label: "Cutoff", props: {…}' });
    s = reduceAssistant(s, ev({ type: 'tool_result', callId: 'c1', tool: 'screen.addWidget', ok: true, preview: '{"id":"w7"}', durationMs: 12, evidenceRef: 'ev1' }));
    expect(assistantOf(s).tools[0]).toMatchObject({ status: 'ok', result: '{"id":"w7"}', durationMs: 12, evidenceRef: 'ev1' });
    s = reduceAssistant(s, ev({ type: 'metrics', scope: 'model', model: 'qwen3:4b', firstTokenMs: 180, totalMs: 900, tokensPerSecond: 80, promptTokens: 400, completionTokens: 30 }));
    s = reduceAssistant(s, ev({ type: 'metrics', scope: 'model', model: 'qwen3:4b', firstTokenMs: 90, totalMs: 600, tokensPerSecond: 84, promptTokens: 500, completionTokens: 20 }));
    expect(assistantOf(s).metrics).toEqual({ model: 'qwen3:4b', firstTokenMs: 180, tokensPerSecond: 84, totalMs: 1500, modelCalls: 2 });
    s = reduceAssistant(s, ev({ type: 'status', status: 'done', phase: 'idle' }));
    s = reduceAssistant(s, { type: 'turn_end', text: 'Added the Cutoff knob.', changes: turnChanges(10, 11, [{ label: 'Add widget', source: 'agent' }]) });
    expect(assistantOf(s)).toMatchObject({ state: 'done', text: 'Added the Cutoff knob.', changes: { startRevision: 10, endRevision: 11, labels: ['Add widget'] } });
    expect(isBusy(s)).toBe(false);
    expect(s.plan).toHaveLength(1);
  });

  it('reflects waiting_approval, harness notes, the blocker and failures; ignores other tasks', () => {
    let s = started();
    s = reduceAssistant(s, ev({ type: 'status', status: 'waiting_approval', phase: 'act', reason: 'operator approval needed for files.write' }));
    expect(s).toMatchObject({ status: 'waiting_approval', statusReason: 'operator approval needed for files.write' });
    expect(isBusy(s)).toBe(true);
    s = reduceAssistant(s, ev({ type: 'status', status: 'running', phase: 'act', reason: 'native tool calling is not supported by this model/server; switched to validated structured output' }));
    expect(assistantOf(s).notes).toEqual(['native tool calling is not supported by this model/server; switched to validated structured output']);
    s = reduceAssistant(s, ev({ type: 'blocked', code: 'offline', reason: 'Cannot reach http://127.0.0.1:11434: ECONNREFUSED', requiredAction: 'Start Ollama.' }));
    s = reduceAssistant(s, ev({ type: 'status', status: 'blocked', phase: 'act', reason: 'Cannot reach…' }));
    expect(s.blocker).toEqual({ code: 'offline', reason: 'Cannot reach http://127.0.0.1:11434: ECONNREFUSED', requiredAction: 'Start Ollama.' });
    expect(assistantOf(s).state).toBe('blocked');
    const other = reduceAssistant(s, { type: 'event', event: { type: 'status', taskId: 'other', status: 'done', phase: 'idle' } });
    expect(other).toBe(s);
    s = reduceAssistant(s, ev({ type: 'status', status: 'running', phase: 'act' }));
    expect(s.blocker).toBeNull();

    const failed = reduceAssistant(reduceAssistant(EMPTY_STATE, { type: 'send', text: 'x', attachments: [], startRevision: null }), { type: 'send_failed', message: 'No model is assigned to the "coding" role. — Assign one with agent.setRole' });
    expect(failed).toMatchObject({ status: 'idle', error: expect.stringContaining('No model is assigned') });
    expect(assistantOf(failed).state).toBe('failed');
    expect(reduceAssistant(failed, { type: 'reset' })).toBe(EMPTY_STATE);
  });

  it('rebuilds a conversation from a stored task, one turn per operator message', () => {
    const s = stateFromTask({
      id: 't9', goal: 'Rename preset 3', status: 'done', planSource: 'single', blocker: null, final: 'Preset 4 is Glass Bell.', error: null,
      plan: [{ id: 's1', title: 'Rename preset 3', status: 'done', attempts: 1, result: 'Renamed to Soft Pad.' }, { id: 's2', title: 'Follow-up: And preset 4?', status: 'done', attempts: 1, result: 'Preset 4 is Glass Bell.' }],
      toolCalls: [{ id: 'c1', stepId: 's1', tool: 'preset.rename', ok: true, preview: '{"renamed":true}', durationMs: 4, input: { slot: 3, name: 'Soft Pad' } }, { id: 'c2', stepId: 's2', tool: 'preset.get', ok: false, errorCode: 'not_found', preview: 'not_found: no slot' }],
      checkpoints: [{ stepId: 's1', projectRevision: 12 }, { stepId: 's2', projectRevision: 12 }],
      turns: [{ startRevision: 11, firstStepId: 's1' }, { startRevision: 12, firstStepId: 's2' }],
      attachments: [{ id: 'att_1', name: 'ref.png', width: 64, height: 64 }],
    });
    expect(s).toMatchObject({ taskId: 't9', status: 'done' });
    expect(s.items.map((i) => [i.kind, i.text])).toEqual([['user', 'Rename preset 3'], ['assistant', 'Renamed to Soft Pad.'], ['user', 'And preset 4?'], ['assistant', 'Preset 4 is Glass Bell.']]);
    const [first, second] = s.items.filter((i): i is AssistantItem => i.kind === 'assistant');
    expect(first).toMatchObject({ state: 'done', changes: { startRevision: 11, endRevision: 12 }, tools: [{ tool: 'preset.rename', status: 'ok', args: 'slot: 3, name: "Soft Pad"' }] });
    expect(second).toMatchObject({ changes: { startRevision: 12, endRevision: 12 }, tools: [{ tool: 'preset.get', status: 'error', errorCode: 'not_found' }] });
    const blocked = stateFromTask({ id: 't2', goal: 'g', status: 'blocked', planSource: 'single', blocker: { code: 'tool_loop', reason: 'r', requiredAction: 'a' }, final: null, error: null, plan: [{ id: 's1', title: 'g', status: 'failed', attempts: 3 }], toolCalls: [], checkpoints: [] });
    expect(blocked.items[1]).toMatchObject({ state: 'blocked' });
    expect(blocked.blocker).toMatchObject({ code: 'tool_loop' });
  });
});

describe('changes made and undo-turn', () => {
  const recent = [{ label: 'Rename screen', source: 'user' }, { label: 'Add widget', source: 'agent' }, { label: 'Add widget', source: 'agent' }, { label: 'Set start screen', source: 'agent' }];

  it('lists only what the agent changed between the turn checkpoints, with repeats collapsed', () => {
    const c = turnChanges(20, 23, recent);
    expect(c).toEqual({ startRevision: 20, endRevision: 23, labels: ['Add widget', 'Add widget', 'Set start screen'], undone: false });
    expect(summarizeLabels(c.labels)).toEqual([{ label: 'Add widget', count: 2 }, { label: 'Set start screen', count: 1 }]);
    expect(turnChanges(20, 20, recent).labels).toEqual([]);
    expect(turnChanges(null, 23, recent).labels).toEqual([]);
    // A manual edit made while the agent worked is not attributed to the agent.
    expect(turnChanges(19, 23, recent).labels).toEqual(['Add widget', 'Add widget', 'Set start screen']);
  });

  it('plans an undo back to the checkpoint only when that cannot destroy operator work', () => {
    const c = turnChanges(20, 23, recent);
    expect(planUndo(c, { revision: 23, recent })).toEqual({ ok: true, steps: 3, labels: ['Set start screen', 'Add widget', 'Add widget'], reason: null });
    expect(planUndo(c, { revision: 25, recent })).toMatchObject({ ok: false, reason: expect.stringContaining('The project changed after this turn (it is at revision 25; the turn ended at 23)') });
    expect(planUndo(turnChanges(19, 23, recent), { revision: 23, recent })).toMatchObject({ ok: false, reason: expect.stringContaining('Manual edits were made while the agent worked') });
    expect(planUndo(c, { revision: 23, recent: recent.slice(-2) })).toMatchObject({ ok: false, reason: expect.stringContaining('no longer reaches back') });
    expect(planUndo(turnChanges(20, 20, []), { revision: 20, recent })).toMatchObject({ ok: false, reason: 'This turn made no project changes.' });
    expect(planUndo({ ...c, undone: true }, { revision: 23, recent })).toMatchObject({ ok: false, reason: 'This turn has already been undone.' });
    expect(planUndo(null, { revision: 23, recent })).toMatchObject({ ok: false });
    expect(planUndo(turnChanges(null, 23, recent), { revision: 23, recent }).reason).toContain('No project revision checkpoint');
  });

  it('runs the plan and stops at the first unexpected undo', async () => {
    const plan = planUndo(turnChanges(20, 23, recent), { revision: 23, recent });
    const stack = ['Add widget', 'Add widget', 'Set start screen'];
    const ok = await runUndo(plan, async () => ({ undone: true, label: `Undo ${stack.pop()}` }));
    expect(ok).toEqual({ undone: 3, stopped: null });
    const wrong = ['Add widget', 'Move widget', 'Set start screen'];
    expect(await runUndo(plan, async () => ({ undone: true, label: wrong.pop()! }))).toEqual({ undone: 2, stopped: 'Stopped: undid "Move widget" where "Add widget" was expected.' });
    expect(await runUndo(plan, async () => ({ undone: false, label: null }))).toEqual({ undone: 0, stopped: 'Nothing left to undo.' });
  });
});

describe('attachments and readouts', () => {
  it('accepts PNG/JPEG by content, rejects other files and oversize images', () => {
    const png = Uint8Array.from(atob(RED_PNG_BASE64), (c) => c.charCodeAt(0));
    expect(checkImageBytes(png)).toEqual({ ok: true, mime: 'image/png', width: 64, height: 64 });
    expect(checkImageBytes(new TextEncoder().encode('%PDF-1.7 not an image at all'))).toEqual({ ok: false, reason: 'Only PNG and JPEG images can be attached.' });
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set(png);
    expect(checkImageBytes(big)).toMatchObject({ ok: false, reason: expect.stringContaining('the limit is 6 MB') });
    expect(toBase64(png)).toBe(RED_PNG_BASE64);
    const large = new Uint8Array(200_000).map((_, i) => i % 251);
    expect(Uint8Array.from(atob(toBase64(large)), (c) => c.charCodeAt(0))).toEqual(large);
  });

  it('finds the image in a screenshot tool result whatever the field is called', () => {
    expect(imageFromToolResult({ pngBase64: RED_PNG_BASE64, width: 64 })).toBe(RED_PNG_BASE64);
    expect(imageFromToolResult({ dataUrl: `data:image/png;base64,${RED_PNG_BASE64}` })).toBe(RED_PNG_BASE64);
    expect(imageFromToolResult(`data:image/jpeg;base64,/9j/4AAQ`)).toBe('/9j/4AAQ');
    expect(imageFromToolResult({ path: 'C:/shot.png' })).toBeNull();
    expect(imageFromToolResult(null)).toBeNull();
  });

  it('formats arguments, durations, speed and provider states', () => {
    expect(compactArgs({ name: 'A very long preset name that keeps going on', list: [1, 2, 3], on: true })).toBe('name: "A very long preset name tha…", list: [3], on: true');
    expect(compactArgs(undefined)).toBe('');
    expect([formatDuration(93), formatDuration(2888), formatDuration(16469), formatDuration(125_000), formatDuration(null)]).toEqual(['93 ms', '2.9 s', '16 s', '2 min 5 s', '–']);
    expect(speedReadout({ firstTokenMs: 93, tokensPerSecond: 20.4 })).toBe('first token 93 ms · 20.4 tok/s');
    expect(speedReadout({ firstTokenMs: null, tokensPerSecond: null })).toBe('first token – · – tok/s');
    expect(speedReadout(null)).toBe('not measured yet');
    expect(['reachable', 'incompatible', 'unauthorized', 'offline', 'unknown', 'unset'].map((s) => `${providerBadge(s).label}/${providerBadge(s).tone}`)).toEqual(['reachable/ok', 'incompatible/warn', 'unauthorized/warn', 'offline/danger', 'not probed/muted', 'no model/muted']);
  });
});
