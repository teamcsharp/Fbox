/**
 * Shared types for the FM1box agent harness. Pure: no node:, DOM or Electron APIs beyond the standard
 * `fetch` shapes (Request/Response), which exist in both Node and the browser.
 */

/** The only way this package performs HTTP. The app injects a gateway that enforces offline/LAN policy. */
export type FetchLike = (url: string, init?: RequestInit & { duplex?: 'half' }) => Promise<Response>;

/**
 * Which local model server a provider talks to. `ollama` uses the native Ollama API (/api/*); the others
 * are driven through the OpenAI-compatible /v1 API and differ only in how they are detected and labelled.
 */
export type ProviderKind = 'ollama' | 'llama-server' | 'vllm' | 'openai-compat';

/** Distinct probe outcomes. `reachable` means reachable AND compatible. */
export type ProviderState = 'reachable' | 'incompatible' | 'offline' | 'unauthorized';

/** `null` means UNKNOWN (the server does not report it) — never rendered as verified. */
export interface ModelCapabilities {
  tools: boolean | null;
  vision: boolean | null;
  thinking: boolean | null;
  embedding: boolean | null;
  jsonSchema: boolean | null;
}

/** One model as listed by a provider probe. Unknown facts are null, never guessed. */
export interface ModelInfo {
  /** Model name as the server addresses it (e.g. "qwen3:4b"). */
  id: string;
  /** Parameter count as reported by the server (e.g. "4.21B"), or null when unknown. */
  params: string | null;
  /** Maximum context length in tokens, or null when unknown. */
  contextLength: number | null;
  capabilities: ModelCapabilities;
  sizeBytes?: number | null;
  quantization?: string | null;
  family?: string | null;
  /** Minimum server version the model declares (Ollama `requires`), when reported. */
  requires?: string | null;
  /** True for models served by a remote cloud (Ollama `remote_host`): using them leaves the machine. */
  remote?: boolean;
}

/** Result of `Provider.probe()`: whether the endpoint is usable, why not, and which models it serves. */
export interface ProviderInfo {
  kind: ProviderKind;
  baseUrl: string;
  /** Server version string when the API reports one. */
  version: string | null;
  state: ProviderState;
  /** The endpoint answered at all (true for reachable, incompatible and unauthorized). */
  reachable: boolean;
  /** The endpoint speaks an API this harness can drive. */
  compatible: boolean;
  /** Precise, operator-readable explanation when state !== 'reachable' (or a warning when it is). */
  reason: string | null;
  models: ModelInfo[];
  /** Round-trip time of the probe request in ms, or null when nothing answered. */
  latencyMs: number | null;
}

/** A tool call emitted by the model. Arguments are untrusted model output and are validated before use. */
export interface ToolCall {
  /** Provider call id when the API supplies one (OpenAI-compatible, newer Ollama). */
  id?: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Set when the provider delivered arguments that were not a JSON object. */
  argumentsError?: string;
  argumentsRaw?: string;
}

/** Provider-neutral chat message; each provider maps it to its own wire format. */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Base64-encoded images (no data: prefix) for vision models. */
  images?: string[];
  /** Reasoning text streamed on the thinking channel (models with thinking enabled). */
  thinking?: string;
  toolCalls?: ToolCall[];
  /** For role "tool": which tool produced this result. */
  toolName?: string;
  toolCallId?: string;
}

/** A tool offered to the model in a chat request (name, description, JSON-Schema arguments). */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the arguments object. */
  parameters: unknown;
}

/**
 * Sampling / runtime options in Ollama naming. The OpenAI-compatible provider maps the ones it can
 * (temperature, top_p, seed, num_predict → max_tokens) and ignores the rest.
 */
export interface ModelOptions {
  /** Context window in tokens. */
  num_ctx?: number;
  /** Layers to offload to the GPU (Ollama). */
  num_gpu?: number;
  temperature?: number;
  /** Maximum tokens to generate. */
  num_predict?: number;
  seed?: number;
  top_p?: number;
}

/** One chat completion request, independent of the provider wire format. */
export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  /** "json" = plain JSON mode; an object = JSON schema the output must satisfy. */
  format?: 'json' | Record<string, unknown>;
  options?: ModelOptions;
  /** Thinking control for models that support it. Omitted = server default. */
  think?: boolean;
  /** Seconds to keep the model loaded after this request (Ollama keep_alive). */
  keepAliveSec?: number;
}

/** Timing and token counts of one chat call. Times are milliseconds; null = not measured / not reported. */
export interface ChatMetrics {
  /** Request start → first streamed token of any kind (content, thinking or tool call). */
  firstTokenMs: number | null;
  /** Request start → stream end. */
  totalMs: number;
  /** Model load time reported by the server, when available. */
  loadMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** Generation speed. Server-reported when available, otherwise completionTokens / generation time. */
  tokensPerSecond: number | null;
}

/** The assembled assistant message of a (streamed) chat call, with why it stopped and its metrics. */
export interface ChatResult {
  message: ChatMessage;
  /** Server stop reason ("stop", "length", "tool_calls", …) when reported. */
  doneReason: string | null;
  metrics: ChatMetrics;
}

/** Per-call options: cancellation, and a callback for each streamed text delta. */
export interface ChatOptions {
  /** Aborting rejects the call with ProviderError `cancelled`. */
  signal?: AbortSignal;
  /** Called per streamed delta, separately for answer text and thinking text. */
  onToken?: (text: string, channel: 'content' | 'thinking') => void;
}

/** A model currently resident in the server's memory (Ollama /api/ps). */
export interface LoadedModel {
  model: string;
  /** Total resident size in bytes. */
  sizeBytes: number | null;
  /** Portion of that size held in GPU memory, in bytes. */
  sizeVramBytes: number | null;
  /** Context length (tokens) the model was loaded with. */
  contextLength: number | null;
  /** ISO time at which the server will unload it (keep-alive expiry). */
  expiresAt: string | null;
}

/** Outcome of a live capability test (`verifyToolCalling` / `verifyVision`). */
export interface CapabilityCheck {
  capability: 'tools' | 'vision';
  model: string;
  /** True only when the endpoint actually demonstrated the capability in this call. */
  ok: boolean;
  detail: string;
  metrics: ChatMetrics | null;
}

/** Progress of a model download (Ollama /api/pull), summed over all layers seen so far. */
export interface PullProgress {
  /** Server status line ("pulling manifest", "verifying sha256 digest", "success", …). */
  status: string;
  /** Layer currently transferring. */
  digest?: string;
  completedBytes: number;
  totalBytes: number;
  /** 0..1 across all layers seen so far; null before any layer size is known. */
  fraction: number | null;
}

/**
 * Stable failure codes of a provider call: `offline` (nothing answered), `unauthorized` (401/403),
 * `incompatible` (answers but not a supported API), `model_not_found`, `requires_newer_server`,
 * `tools_unsupported` (model rejects tools), `bad_request` (4xx), `http_error` (other status),
 * `bad_response` (unparseable body), `cancelled` (aborted), `unsupported` (server lacks the API, e.g. load
 * on an OpenAI-compatible server) and `digest_mismatch` (pull verification failed).
 */
export type ProviderErrorCode =
  | 'offline'
  | 'unauthorized'
  | 'incompatible'
  | 'model_not_found'
  | 'requires_newer_server'
  | 'tools_unsupported'
  | 'bad_request'
  | 'http_error'
  | 'bad_response'
  | 'cancelled'
  | 'unsupported'
  | 'digest_mismatch';

/** Every provider failure carries a stable code and an operator action. */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly hint?: string;
  readonly status?: number;
  constructor(code: ProviderErrorCode, message: string, extra: { hint?: string; status?: number } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.hint = extra.hint;
    this.status = extra.status;
  }
}

/**
 * A local model server. All HTTP goes through the injected FetchLike gateway (offline/LAN policy); every
 * method rejects with a ProviderError on failure.
 */
export interface Provider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly baseUrl: string;
  /** Detect version, compatibility and models. Never throws for an unreachable server: reports state instead. */
  probe(opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<ProviderInfo>;
  /** Streamed chat completion; resolves with the assembled message and metrics. */
  chat(req: ChatRequest, opts?: ChatOptions): Promise<ChatResult>;
  /** One embedding vector per input string, in input order. */
  embed(model: string, input: string[], opts?: { signal?: AbortSignal }): Promise<number[][]>;
  /** Load a model into memory. Returns the measured wall time; throws `unsupported` when the server has no load API. */
  load(model: string, opts?: { options?: ModelOptions; keepAliveSec?: number; signal?: AbortSignal }): Promise<{ loadMs: number }>;
  /** Evict a model from memory (throws `unsupported` when the server has no unload API). */
  unload(model: string, opts?: { signal?: AbortSignal }): Promise<void>;
  /** Models currently resident in memory. */
  loaded(opts?: { signal?: AbortSignal }): Promise<LoadedModel[]>;
  /** Live test: sends a real request and checks that the model emits a well-formed tool call. */
  verifyToolCalling(model: string, opts?: { signal?: AbortSignal; options?: ModelOptions }): Promise<CapabilityCheck>;
  /** Live test: sends a real image and checks that the model describes it. */
  verifyVision(model: string, opts?: { signal?: AbortSignal; options?: ModelOptions }): Promise<CapabilityCheck>;
}

/** What a model is assigned to do: drive tool calls, read images, plan, or embed documentation chunks. */
export type Role = 'coding' | 'vision' | 'planning' | 'embedding';
/** All roles, in display order. */
export const ROLES: readonly Role[] = ['coding', 'vision', 'planning', 'embedding'];

/** The model assigned to a role: which provider, which model, and how to run it. */
export interface RoleSlot {
  /** Id of a configured provider (see ProviderConfig). */
  providerId: string;
  model: string;
  /** Token budget the harness plans against (also sent as num_ctx unless options.num_ctx is set). */
  contextLimit: number;
  options: ModelOptions;
  /** Enable model thinking for this role (default false: speed first). */
  think?: boolean;
}
