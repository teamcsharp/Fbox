/**
 * Built-in smoke checks for the two required checks, "Local inference" and "Model tool call".
 *
 * They talk to the endpoint the operator chose for the assistant (settings.modelRoles.coding) through the
 * audited net gateway — the same endpoint the assistant will use. They are used when the desktop app does
 * not inject checks of its own for these ids (an injected check always wins). Every outcome is a real
 * request/response: nothing is passed that did not answer, and a check that cannot reach a model is
 * BLOCKED (no model chosen) or FAIL (chosen but not working), never PASS.
 */
import type { GatewayFetch } from '../lan';
import type { ProviderEndpoint, Settings } from '../settings';
import type { SmokeCheck, SmokeCheckContext, SmokeCheckOutcome } from '../wizard';
import { errMessage } from './exec';

/** What the built-in checks need from the runtime service. */
export interface InferenceSmokeDeps {
  getSettings: () => Settings;
  fetch: GatewayFetch;
  /** Read a stored credential (OS credential storage); null when absent. */
  getSecret: (name: string) => Promise<string | null>;
  /**
   * Make sure the local Ollama that serves `model` answers and return its base URL (reuses a running
   * one, starts the managed copy when needed). Only called for the local provider.
   */
  ensureLocalOllama?: (model: string) => Promise<string>;
  /** Provider id of the local Ollama ("local-ollama"). */
  localProviderId: string;
  /** Per-request timeout; the smoke runner applies its own overall timeout as well. */
  timeoutMs?: number;
  /**
   * Test this endpoint and model instead of the assistant's (settings.modelRoles.coding). Used by
   * "Test" on an endpoint or a model role, so a model can be checked before it is chosen.
   */
  target?: () => { providerId: string; model: string };
}

/** The tool offered to the model by the tool-call check: small, unambiguous, with an enum argument. */
export const SMOKE_TOOL = {
  name: 'set_led_color',
  description: 'Set the colour of the status LED on the FM-1 synthesizer.',
  parameters: { type: 'object', properties: { color: { type: 'string', enum: ['red', 'green', 'blue'], description: 'The LED colour.' } }, required: ['color'] },
} as const;
const TOOL_PROMPT = 'Set the status LED to green. Use the tool.';
const CHAT_PROMPT = 'Reply with exactly one word: ready';
/** Token budget per answer: enough for a small reasoning model to think before it answers or calls the tool. */
const REPLY_TOKENS = 1536;

interface Target { provider: ProviderEndpoint; model: string; baseUrl: string; apiKey: string | null }
type Resolved = { ok: true; target: Target } | { ok: false; outcome: SmokeCheckOutcome };

interface ChatReply {
  text: string;
  toolCalls: { name: string; arguments: unknown }[];
  latencyMs: number;
  /** Generated tokens and tokens per second when the server reports them. */
  evalCount: number | null;
  tokensPerSecond: number | null;
}

/** Remove a reasoning model's <think>…</think> preamble from a reply. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*<\/think>/i, '').trim();
}

/** Tool-call arguments arrive as an object (Ollama) or a JSON string (OpenAI-compatible servers). */
function parseArgs(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function resolveTarget(deps: InferenceSmokeDeps): Promise<Resolved> {
  const s = deps.getSettings();
  const role = deps.target ? deps.target() : s.modelRoles.coding;
  if (!role) {
    return { ok: false, outcome: { status: 'blocked', detail: 'No model is selected for the assistant, so there is nothing to test.', remediation: 'Choose a model in Setup → Local AI (or Settings → Local AI), then run the smoke test again.' } };
  }
  let provider = s.providers.find((p) => p.id === role.providerId);
  if (!provider) {
    return { ok: false, outcome: { status: 'fail', detail: `The assistant model refers to an endpoint "${role.providerId}" that is not configured.`, remediation: 'Select the assistant model again in Settings → Local AI.' } };
  }
  if (provider.id === deps.localProviderId && deps.ensureLocalOllama) {
    try {
      await deps.ensureLocalOllama(role.model);
    } catch (err) {
      const e = err as { message?: string; hint?: string };
      return { ok: false, outcome: { status: 'fail', detail: `Ollama for ${role.model} is not available: ${e.message ?? errMessage(err)}`, remediation: e.hint ?? 'Open Settings → Local AI → Services and start Ollama.' } };
    }
    provider = deps.getSettings().providers.find((p) => p.id === role.providerId) ?? provider;
  }
  const apiKey = provider.secretRef ? await deps.getSecret(provider.secretRef).catch(() => null) : null;
  return { ok: true, target: { provider, model: role.model, baseUrl: provider.baseUrl.replace(/\/+$/, ''), apiKey } };
}

async function chat(deps: InferenceSmokeDeps, t: Target, prompt: string, withTool: boolean, signal: AbortSignal): Promise<ChatReply> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(t.apiKey ? { authorization: `Bearer ${t.apiKey}` } : {}) };
  const timeoutMs = deps.timeoutMs ?? 90_000;
  const messages = [{ role: 'user', content: prompt }];
  const t0 = Date.now();
  if (t.provider.kind === 'ollama') {
    // No `think` flag: Ollama then returns a reasoning model's thoughts in a separate `thinking` field
    // (measured on 0.22.1 with qwen3:4b, `think: false` leaked the reasoning into `content` instead and
    // the tool call never came). Room for the reasoning is left in num_predict.
    const body: Record<string, unknown> = {
      model: t.model, messages, stream: false, keep_alive: '5m',
      options: { temperature: 0, num_predict: REPLY_TOKENS },
      ...(withTool ? { tools: [{ type: 'function', function: SMOKE_TOOL }] } : {}),
    };
    const res = await deps.fetch(`${t.baseUrl}/api/chat`, { method: 'POST', headers, json: body, timeoutMs, signal }, { purpose: 'inference' });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${t.baseUrl}/api/chat: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { message?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] }; eval_count?: number; eval_duration?: number };
    const evalCount = typeof data.eval_count === 'number' ? data.eval_count : null;
    return {
      text: stripThinking(data.message?.content ?? ''),
      toolCalls: (data.message?.tool_calls ?? []).map((c) => ({ name: c.function?.name ?? '', arguments: parseArgs(c.function?.arguments) })),
      latencyMs: Date.now() - t0, evalCount,
      tokensPerSecond: evalCount !== null && typeof data.eval_duration === 'number' && data.eval_duration > 0 ? Math.round((evalCount / (data.eval_duration / 1e9)) * 10) / 10 : null,
    };
  }
  const root = /\/v1$/.test(t.baseUrl) ? t.baseUrl : `${t.baseUrl}/v1`;
  const body = {
    model: t.model, messages, stream: false, temperature: 0, max_tokens: REPLY_TOKENS,
    ...(withTool ? { tools: [{ type: 'function', function: SMOKE_TOOL }], tool_choice: 'auto' } : {}),
  };
  const res = await deps.fetch(`${root}/chat/completions`, { method: 'POST', headers, json: body, timeoutMs, signal }, { purpose: 'inference' });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${root}/chat/completions: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: { function?: { name?: string; arguments?: unknown } }[] } }[]; usage?: { completion_tokens?: number } };
  const msg = data.choices?.[0]?.message;
  return {
    text: stripThinking(msg?.content ?? ''),
    toolCalls: (msg?.tool_calls ?? []).map((c) => ({ name: c.function?.name ?? '', arguments: parseArgs(c.function?.arguments) })),
    latencyMs: Date.now() - t0, evalCount: data.usage?.completion_tokens ?? null, tokensPerSecond: null,
  };
}

const where = (t: Target) => `${t.model} on ${t.provider.label || t.provider.id} (${t.baseUrl})`;
const failed = (t: Target, err: unknown, remediation: string): SmokeCheckOutcome => ({
  status: 'fail', detail: `${where(t)} did not answer: ${errMessage(err)}`, remediation,
  evidence: { provider: t.provider.id, model: t.model, baseUrl: t.baseUrl },
});

/**
 * The built-in `localInference` and `toolCall` checks.
 * localInference passes when the assistant model returns non-empty text to a one-line prompt;
 * toolCall passes when the model answers a tool-use prompt with a call to `set_led_color` whose
 * `color` argument is "green" (the smoke runner already blocks it when localInference did not pass).
 */
export function createInferenceSmokeChecks(deps: InferenceSmokeDeps): { localInference: SmokeCheck; toolCall: SmokeCheck } {
  const localInference: SmokeCheck = async (ctx: SmokeCheckContext) => {
    const r = await resolveTarget(deps);
    if (!r.ok) return r.outcome;
    const t = r.target;
    let reply: ChatReply;
    try {
      reply = await chat(deps, t, CHAT_PROMPT, false, ctx.signal);
    } catch (err) {
      return failed(t, err, t.provider.id === deps.localProviderId ? `Check that Ollama runs and has ${t.model} (Settings → Local AI), then repair this step.` : `Check that ${t.baseUrl} is running and serves ${t.model} (Settings → Network → Test), then repair this step.`);
    }
    // The verdict needs an answer; whether it followed the one-word instruction is recorded as evidence.
    const matchedPrompt = /^\W*ready\W*$/i.test(reply.text);
    const evidence = { provider: t.provider.id, model: t.model, baseUrl: t.baseUrl, latencyMs: reply.latencyMs, evalCount: reply.evalCount, tokensPerSecond: reply.tokensPerSecond, reply: reply.text.slice(0, 80), matchedPrompt };
    if (!reply.text) return { status: 'fail', detail: `${where(t)} answered with no text.`, remediation: 'Pick another model in Settings → Local AI and run the test again.', evidence };
    const speed = reply.tokensPerSecond !== null ? `, ${reply.tokensPerSecond} tokens/s` : '';
    return { status: 'pass', detail: `${where(t)} answered "${reply.text.slice(0, 40)}" in ${(reply.latencyMs / 1000).toFixed(1)} s${speed}.`, evidence };
  };

  const toolCall: SmokeCheck = async (ctx: SmokeCheckContext) => {
    const r = await resolveTarget(deps);
    if (!r.ok) return r.outcome;
    const t = r.target;
    let reply: ChatReply;
    try {
      reply = await chat(deps, t, TOOL_PROMPT, true, ctx.signal);
    } catch (err) {
      return failed(t, err, `The endpoint rejected a request with tools. Pick a model with tool support (for example the recommended one) in Settings → Local AI.`);
    }
    const call = reply.toolCalls.find((c) => c.name === SMOKE_TOOL.name);
    const evidence = { provider: t.provider.id, model: t.model, latencyMs: reply.latencyMs, toolCalls: reply.toolCalls.slice(0, 3), text: reply.text.slice(0, 120) };
    if (!call) {
      const got = reply.toolCalls.length ? `called ${reply.toolCalls.map((c) => c.name || '(unnamed)').join(', ')}` : `answered with text instead of a tool call ("${reply.text.slice(0, 60)}")`;
      return { status: 'fail', detail: `${where(t)} ${got}.`, remediation: 'The selected model did not produce a valid tool call. Pick the recommended model in Settings → Local AI and run the test again.', evidence };
    }
    const color = (call.arguments as { color?: unknown } | null)?.color;
    if (color !== 'green') {
      return { status: 'fail', detail: `${where(t)} called ${SMOKE_TOOL.name} with ${JSON.stringify(call.arguments)} instead of {"color":"green"}.`, remediation: 'The model misread a simple instruction. Pick the recommended model in Settings → Local AI and run the test again.', evidence };
    }
    return { status: 'pass', detail: `${where(t)} called ${SMOKE_TOOL.name}({"color":"green"}) in ${(reply.latencyMs / 1000).toFixed(1)} s.`, evidence };
  };

  return { localInference, toolCall };
}
