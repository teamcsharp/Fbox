/**
 * LAN / endpoint discovery contract (pure — no node:, no DOM).
 *
 * @fm1box/runtime finds candidates (manual entries, saved endpoints, mDNS answers, a consented bounded
 * subnet probe). Judging a candidate — server type, auth, models, API compatibility, tool calling,
 * vision, latency — is done by `ProbeEndpoint`, which @fm1box/agent implements with its provider
 * adapters and the desktop app injects. This package does not import @fm1box/agent.
 */
import type { NetPurpose } from './netclass';

/** HTTP through the net gateway; the only way a probe may reach the network. */
export type GatewayFetch = (url: string, init?: GatewayRequestInit, opts?: { purpose: NetPurpose }) => Promise<Response>;

export interface GatewayRequestInit {
  method?: string;
  headers?: Record<string, string>;
  /** Request body: text, bytes, or a JSON-serialisable value passed as `json`. */
  body?: string | Uint8Array;
  json?: unknown;
  signal?: AbortSignal;
  /** Whole-request timeout in ms (headers + body). */
  timeoutMs?: number;
  /**
   * Caller's own rule for redirect targets, checked BEFORE a redirect is followed (in addition to the
   * gateway's network policy). Return `null` to allow, or a reason string to refuse: the target is then
   * never contacted and the request fails with code `redirect-refused`.
   */
  allowRedirect?: (url: string) => string | null;
}

export type EndpointState =
  | 'reachable'     // answers and speaks an API FM1box can use
  | 'incompatible'  // something answers, but not a usable inference API
  | 'offline'       // nothing answers (refused / timeout / unresolvable)
  | 'unauthorized'; // a server answers but rejects the (missing or wrong) credential

export type ServerType = 'ollama' | 'llamacpp' | 'vllm' | 'openai-compatible' | 'unknown';

export interface EndpointModel {
  id: string;
  contextLength?: number | null;
  capabilities?: string[];
}

export interface EndpointProbeRequest {
  baseUrl: string;
  /** Credential from OS secure storage, when the operator stored one for this endpoint. */
  apiKey?: string | null;
  timeoutMs: number;
  signal?: AbortSignal;
  fetch: GatewayFetch;
  /** Run the slower capability checks (a tiny tool-call / vision request). */
  deep?: boolean;
}

export interface EndpointProbeResult {
  state: EndpointState;
  serverType: ServerType;
  serverVersion: string | null;
  /** true = a credential is required; null = could not be determined. */
  authRequired: boolean | null;
  models: EndpointModel[];
  api: { native: boolean; openaiCompatible: boolean | null };
  /** null = not determined (e.g. vLLM only reveals tool support when probed with a tools request). */
  toolCalling: boolean | null;
  vision: boolean | null;
  latencyMs: number | null;
  detail: string;
}

/** Implemented by @fm1box/agent (provider capability negotiation); injected into the runtime service. */
export type ProbeEndpoint = (request: EndpointProbeRequest) => Promise<EndpointProbeResult>;

export type CandidateSource = 'manual' | 'saved' | 'mdns' | 'subnet-probe' | 'local';

export interface LanCandidate {
  baseUrl: string;
  host: string;
  port: number;
  sources: CandidateSource[];
  /** settings.providers id when this is a saved endpoint. */
  providerId: string | null;
  probe: EndpointProbeResult;
  /** Which implementation judged it: the injected agent probe or the runtime's built-in basic probe. */
  probedBy: 'agent' | 'basic';
}

export interface LanDiscoveryRequest {
  /** Explicit operator consent for the bounded subnet probe and the mDNS browse. Without it only manual + saved endpoints are checked. */
  consent?: boolean;
  /** Hosts / host:port / URLs typed by the operator. */
  manual?: string[];
  includeSaved?: boolean;
  mdns?: boolean;
  subnetProbe?: boolean;
  /** Subset of LAN_PROBE_LIMITS.ports. */
  ports?: number[];
  deep?: boolean;
}

export interface LanDiscoveryResult {
  startedAt: string;
  durationMs: number;
  candidates: LanCandidate[];
  subnet: { ran: boolean; reason: string; subnets: string[]; hostsProbed: number; portsProbed: number[]; truncated: boolean; openPorts: number };
  mdns: { ran: boolean; reason: string; services: number };
  /** Inputs that were refused, with the reason (public ranges, malformed entries, LAN mode off…). */
  refused: { subject: string; reason: string }[];
}

/** Pull model progress, as reported by the injected `pullModel` (shape follows Ollama's /api/pull stream). */
export interface PullProgress { status: string; completedBytes: number | null; totalBytes: number | null }

/** Implemented by @fm1box/agent's Ollama adapter (or the runtime's built-in /api/pull client). */
export type PullModel = (request: {
  model: string;
  baseUrl: string;
  fetch: GatewayFetch;
  signal?: AbortSignal;
  onProgress?: (p: PullProgress) => void;
}) => Promise<void>;

export const unreachableProbe = (detail: string): EndpointProbeResult => ({
  state: 'offline', serverType: 'unknown', serverVersion: null, authRequired: null, models: [],
  api: { native: false, openaiCompatible: null }, toolCalling: null, vision: null, latencyMs: null, detail,
});
