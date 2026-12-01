import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { Fm1boxBridge } from '@fm1box/editor';
import { getDialog, listCommands, listPanels, setBridge } from '@fm1box/editor/ui';
import type { ProviderSummary } from './node';
import { AssistantPanel, BlockedCard, ChangesSummary, ModelManagerDialog, ModelRow, PlanList, ProviderRow, ToolCardView, TurnView, agentCss, registerAgentUi } from './ui';
import type { AssistantItem, UserItem } from './ui-model';

const calls: Array<{ name: string; input: unknown }> = [];
const bridge: Fm1boxBridge = {
  appVersion: 'test', platform: 'win32', arch: 'x64',
  invokeTool: async (name: string, input?: unknown) => { calls.push({ name, input }); return { ok: false, error: { code: 'unknown_tool', message: `No tool named "${name}"` } }; },
  cancelTool: async () => undefined,
  listTools: async () => [],
  respondApproval: async () => undefined,
  on: () => () => undefined,
} as Fm1boxBridge;

beforeEach(() => { calls.length = 0; setBridge(bridge); });
afterEach(() => setBridge(null));

const text = (html: string) => html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

describe('registerAgentUi', () => {
  it('registers the assistant panel in every workspace, the model dialog and a command', () => {
    registerAgentUi();
    const panel = listPanels().find((p) => p.id === 'agent.assistant')!;
    expect(panel).toMatchObject({ title: 'Assistant', location: 'right', workspaces: '*', component: AssistantPanel });
    expect(getDialog('agent.models')).toMatchObject({ title: 'Models and providers', component: ModelManagerDialog });
    expect(listCommands().some((c) => c.id === 'agent.models')).toBe(true);
    registerAgentUi(); // idempotent
    expect(listPanels().filter((p) => p.id === 'agent.assistant')).toHaveLength(1);
    expect(agentCss).toContain('.fm-agent-blocked');
    expect(agentCss).toContain('var(--fm-');
  });
});

describe('AssistantPanel (server render smoke)', () => {
  it('renders the empty conversation with composer, attach, history and model controls', () => {
    const html = renderToString(<AssistantPanel />);
    expect(html).toContain('data-testid="agent-assistant"');
    expect(html).toContain('data-testid="agent-modelbar"');
    expect(html).toContain('No model selected');
    expect(html).toContain('not measured yet');
    expect(html).toContain('Ask for a change to your firmware project');
    expect(html).toContain('placeholder="Ask for a change, or paste an image…"');
    expect(html).toContain('accept="image/png,image/jpeg"');
    for (const label of ['Attach an image (PNG or JPEG)', 'Task history', 'New conversation', 'Models and providers', 'Message to the assistant']) expect(html).toContain(`aria-label="${label}"`);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*?Send<\/button>/s); // nothing to send yet
    // Screenshot buttons appear only when their tools are registered; pause/cancel only while a task runs.
    expect(html).not.toContain('Attach a screenshot of the emulator');
    expect(html).not.toContain('aria-label="Pause"');
  });
});

const assistant = (over: Partial<AssistantItem>): AssistantItem => ({ kind: 'assistant', id: 'a1', taskId: 't1', text: '', tools: [], notes: [], metrics: null, state: 'done', changes: null, ...over });

describe('conversation pieces', () => {
  it('user message with attachments', () => {
    const item: UserItem = { kind: 'user', id: 'u1', text: 'Make a screen like this', attachments: [{ id: 'att_1', name: 'ref.png', width: 320, height: 240 }] };
    const html = renderToString(<TurnView item={item} />);
    expect(text(html)).toBe('Make a screen like this ref.png 320×240');
  });

  it('assistant turn: tool cards, notes, text, changes with Undo turn, measured speed', () => {
    const item = assistant({
      text: 'Added two knobs and made it the start screen.',
      notes: ['the server ignored think:false for this model; using grammar-constrained output to skip reasoning text'],
      tools: [
        { callId: 'c1', tool: 'screen.addWidget', stepId: 's1', args: 'type: "knob", label: "Cutoff"', status: 'ok', result: '{"id":"w7"}', durationMs: 12, evidenceRef: 'ev1' },
        { callId: 'c2', tool: 'hub.fetch', stepId: 's1', args: 'url: "https://example.com"', status: 'error', errorCode: 'denied', result: 'denied: strict offline mode is on', durationMs: 1 },
        { callId: 'c3', tool: 'build.run', stepId: 's1', args: '', status: 'running' },
      ],
      changes: { startRevision: 20, endRevision: 23, labels: ['Add widget', 'Add widget', 'Set start screen'], undone: false },
      metrics: { model: 'qwen3:4b', firstTokenMs: 180, tokensPerSecond: 84.2, totalMs: 1500, modelCalls: 2 },
    });
    const html = renderToString(<TurnView item={item} onUndo={() => undefined} />);
    const t = text(html);
    expect(t).toContain('ok screen.addWidget type: "knob", label: "Cutoff" 12 ms');
    expect(t).toContain('denied hub.fetch');
    expect(t).toContain('Error denied: strict offline mode is on');
    expect(t).toContain('running build.run');
    expect(t).toContain('Waiting for the tool…');
    expect(t).toContain('Full result stored as ev1');
    expect(t).toContain('the server ignored think:false');
    expect(t).toContain('Added two knobs and made it the start screen.');
    expect(t).toContain('Changes made 3 project changes · revision 20 → 23 Undo turn Add widget ×2 Set start screen');
    expect(t).toContain('qwen3:4b · first token 180 ms · 84.2 tok/s · 2 model calls · 1.5 s');
    expect(html.match(/data-testid="agent-tool-card"/g)).toHaveLength(3);
    expect(html).toContain('<details'); // cards are collapsible
  });

  it('changes summary: hidden when nothing changed, marked when undone, no undo button without a handler', () => {
    expect(renderToString(<ChangesSummary changes={{ startRevision: 5, endRevision: 5, labels: [], undone: false }} />)).toBe('');
    expect(renderToString(<ChangesSummary changes={null} />)).toBe('');
    const undone = renderToString(<ChangesSummary changes={{ startRevision: 5, endRevision: 6, labels: ['Add widget'], undone: true }} onUndo={() => undefined} />);
    expect(text(undone)).toBe('Changes (undone) 1 project change · revision 5 → 6 Add widget');
    expect(undone).toContain('is-undone');
    // Restored history: only the revision bounds are known; undo is still offered.
    expect(text(renderToString(<ChangesSummary changes={{ startRevision: 5, endRevision: 8, labels: [], undone: false }} onUndo={() => undefined} />))).toBe('Changes made 3 project changes · revision 5 → 8 Undo turn');
  });

  it('blocked card shows the precise reason and the required operator action', () => {
    const blocker = { code: 'requires_newer_server', reason: 'Model "qwen3.5:4b-q4_K_M" requires a newer Ollama than Ollama 0.22.1 at http://127.0.0.1:11434.', requiredAction: 'Update Ollama on that host (https://ollama.com/download), or choose a model that this version supports.' };
    const html = renderToString(<TurnView item={assistant({ state: 'blocked' })} blocker={blocker} onResume={() => undefined} />);
    expect(html).toContain('role="alert"');
    const t = text(html);
    expect(t).toContain('The assistant is blocked requires_newer_server');
    expect(t).toContain(blocker.reason);
    expect(t).toContain(`What you need to do ${blocker.requiredAction}`);
    expect(t).toContain('Resume or reply below to give guidance');
    expect(text(renderToString(<BlockedCard blocker={blocker} />))).not.toContain('Resume');
    expect(text(renderToString(<TurnView item={assistant({ state: 'paused' })} />))).toContain('Paused. Resume');
  });

  it('plan list shows each step with its status', () => {
    const html = renderToString(<PlanList source="model" plan={[
      { id: 's1', title: 'Create the instrument', status: 'done', attempts: 1 },
      { id: 's2', title: 'Build the screen', status: 'running', attempts: 2 },
      { id: 's3', title: 'Compile', status: 'pending', attempts: 0 },
    ]} />);
    expect(text(html)).toBe('done 1. Create the instrument now 2. Build the screen attempt 2 pending 3. Compile');
    expect(renderToString(<PlanList plan={[]} />)).toBe('');
    expect(text(renderToString(<PlanList source="fallback" plan={[{ id: 's1', title: 'Goal', status: 'pending', attempts: 0 }]} />))).toContain('The model produced no usable plan');
    expect(text(renderToString(<ToolCardView card={{ callId: 'c', tool: 'docs.search', stepId: 's1', args: 'query: "midi"', status: 'ok', result: '3 hits', durationMs: 4 }} />))).toBe('ok docs.search query: "midi" 4 ms Arguments query: "midi" Result 3 hits');
  });
});

describe('model manager pieces', () => {
  const provider = (over: Partial<ProviderSummary>): ProviderSummary => ({ id: 'local', kind: 'ollama', baseUrl: 'http://127.0.0.1:11434', label: null, scope: 'loopback', hasApiKey: false, state: 'reachable', version: '0.22.1', reason: null, models: 4, probedAt: null, ...over });

  it('providers show distinct states and where the server is', () => {
    expect(text(renderToString(<ProviderRow provider={provider({})} />))).toBe('reachable local ollama 0.22.1 · http://127.0.0.1:11434 this computer 4 models');
    expect(text(renderToString(<ProviderRow provider={provider({ id: 'lan', state: 'offline', scope: 'lan', models: null, version: null, baseUrl: 'http://10.0.0.5:11434' })} />))).toBe('offline lan ollama · http://10.0.0.5:11434 local network');
    const states = ['incompatible', 'unauthorized', 'unknown'].map((state) => text(renderToString(<ProviderRow provider={provider({ state: state as ProviderSummary['state'], scope: 'public' })} />)).split(' ').slice(0, 2).join(' '));
    expect(states).toEqual(['incompatible local', 'unauthorized local', 'not probed']);
    const withReason = renderToString(<ProviderRow provider={provider({ state: 'incompatible', reason: 'Ollama 0.3.9 is older than the minimum supported 0.5.0' })} />);
    expect(withReason).toContain('title="Ollama 0.3.9 is older than the minimum supported 0.5.0"');
  });

  it('model rows show capabilities, unknowns, roles and measured benchmark numbers', () => {
    const html = renderToString(<table><tbody><ModelRow
      model={{ id: 'qwen3:4b', params: '4.0B', contextLength: 262144, capabilities: ['tools', 'thinking'], unknown: ['vision'] }}
      roles={['coding']} verify="tools: works — Emitted fm1_slot_status({&quot;slot&quot;:7})."
      bench={{ coldLoadMs: 2635, coldLoadNote: null, runs: 3, firstTokenMs: { p50: 81, p95: 100.8 }, tokensPerSecond: { p50: 20, p95: 20.3 } }}
    /></tbody></table>);
    const t = text(html);
    expect(t).toContain('qwen3:4b 4.0B 262144 tools thinking vision? coding');
    expect(t).toContain('measured over 3 runs: cold load 2.6 s · first token p50 81 ms / p95 101 ms · 20 / 20.3 tok/s');
    for (const label of ['Verify tool calling live', 'Benchmark (cold load, first token, tokens/s)', 'Unload from memory', 'Use qwen3:4b as']) expect(html).toContain(`aria-label="${label}"`);
    const unknown = text(renderToString(<table><tbody><ModelRow model={{ id: 'm', params: null, contextLength: null, capabilities: [], remote: true }} roles={[]} bench={{ coldLoadMs: null, coldLoadNote: 'no load API', runs: 3, firstTokenMs: { p50: null, p95: null }, tokensPerSecond: { p50: null, p95: null } }} /></tbody></table>));
    expect(unknown).toContain('m cloud unknown unknown'); // unknown is shown as unknown, never as a value
    expect(unknown).toContain('cold load n/a (no load API) · first token p50 – / p95 – · – / – tok/s');
  });

  it('the dialog renders its sections before any data has arrived', () => {
    const html = renderToString(<ModelManagerDialog />);
    const t = text(html);
    for (const section of ['Providers', 'Roles', 'Models', 'Get a model']) expect(t).toContain(section);
    for (const role of ['coding', 'vision', 'planning', 'embedding']) expect(html).toContain(`data-testid="agent-role-${role}"`);
    expect(t).toContain('uses the coding model');
    expect(html).toContain('placeholder="Model tag, e.g. qwen3.5:4b-q4_K_M"');
    expect(html).toContain('Import GGUF');
    expect(html).toContain('type="password"');
  });
});
