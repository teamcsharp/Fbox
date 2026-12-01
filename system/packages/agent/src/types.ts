/**
 * Shared types for the FM1box agent harness. Pure: no node:, DOM or Electron APIs beyond the standard
 * `fetch` shapes (Request/Response), which exist in both Node and the browser.
 */

/** The only way this package performs HTTP. The app injects a gateway that enforces offline/LAN policy. */
export type FetchLike = (url: string, init?: RequestInit & { duplex?: 'half' }) => Promise<Response>;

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

export interface ModelInfo {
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

export interface ProviderInfo {
  kind: ProviderKind;
  baseUrl: string;
  version: string | null;
  state: ProviderState;
  /** The endpoint answered at all (true for reachable, incompatible and unauthorized). */
  reachable: boolean;
  /** The endpoint speaks an API this harness can drive. */
  compatible: boolean;
  /** Precise, operator-readable explanation when state !== 'reachable' (or a warning when it is). */
  reason: string | null;
  models: ModelInfo[];
  latencyMs: number | null;
}

export interface ToolCall {
  /** Provider call id when the API supplies one (OpenAI-compatible, newer Ollama). */
  id?: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Set when the provider delivered arguments that were not a JSON object. */
  argumentsError?: string;
  argumentsRaw?: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Base64-encoded images (no data: prefix) for vision models. */
  images?: string[];
  thinking?: string;
  toolCalls?: ToolCall[];
  /** For role "tool": which tool produced this result. */
  toolName?: string;
  toolCallId?: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the arguments object. */
  parameters: unknown;
}

export interface ModelOptions {
  num_ctx?: number;
  num_gpu?: number;
  temperature?: number;
  num_predict?: number;
  seed?: number;
  top_p?: number;
}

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

export interface ChatMetrics {
  /** Request start → first streamed token of any kind (content, thinking or tool call). */
  firstTokenMs: number | null;
  totalMs: number;
  /** Model load time reported by the server, when available. */
  loadMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** Generation speed. Server-reported when available, otherwise completionTokens / generation time. */
  tokensPerSecond: number | null;
}

export interface ChatResult {
  message: ChatMessage;
  doneReason: string | null;
  metrics: ChatMetrics;
}

export interface ChatOptions {
  signal?: AbortSignal;
  onToken?: (text: string, channel: 'content' | 'thinking') => void;
}

export interface LoadedModel {
  model: string;
  sizeBytes: number | null;
  sizeVramBytes: number | null;
  contextLength: number | null;
  expiresAt: string | null;
}

export interface CapabilityCheck {
  capability: 'tools' | 'vision';
  model: string;
  /** True only when the endpoint actually demonstrated the capability in this call. */
  ok: boolean;
  detail: string;
  metrics: ChatMetrics | null;
}

export interface PullProgress {
  status: string;
  digest?: string;
  completedBytes: number;
  totalBytes: number;
  /** 0..1 across all layers seen so far; null before any layer size is known. */
  fraction: number | null;
}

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

export interface Provider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly baseUrl: string;
  probe(opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<ProviderInfo>;
  chat(req: ChatRequest, opts?: ChatOptions): Promise<ChatResult>;
  embed(model: string, input: string[], opts?: { signal?: AbortSignal }): Promise<number[][]>;
  /** Load a model into memory. Returns the measured wall time; throws `unsupported` when the server has no load API. */
  load(model: string, opts?: { options?: ModelOptions; keepAliveSec?: number; signal?: AbortSignal }): Promise<{ loadMs: number }>;
  unload(model: string, opts?: { signal?: AbortSignal }): Promise<void>;
  loaded(opts?: { signal?: AbortSignal }): Promise<LoadedModel[]>;
  /** Live test: sends a real request and checks that the model emits a well-formed tool call. */
  verifyToolCalling(model: string, opts?: { signal?: AbortSignal; options?: ModelOptions }): Promise<CapabilityCheck>;
  /** Live test: sends a real image and checks that the model describes it. */
  verifyVision(model: string, opts?: { signal?: AbortSignal; options?: ModelOptions }): Promise<CapabilityCheck>;
}

export type Role = 'coding' | 'vision' | 'planning' | 'embedding';
export const ROLES: readonly Role[] = ['coding', 'vision', 'planning', 'embedding'];

export interface RoleSlot {
  providerId: string;
  model: string;
  /** Token budget the harness plans against (also sent as num_ctx unless options.num_ctx is set). */
  contextLimit: number;
  options: ModelOptions;
  /** Enable model thinking for this role (default false: speed first). */
  think?: boolean;
}
