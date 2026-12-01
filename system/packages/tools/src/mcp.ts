/**
 * MCP-compatible extension interface (Model Context Protocol, JSON-RPC 2.0; tools capability only).
 *
 *  - McpServer: exposes the FM1box ToolRegistry to an external MCP client. Calls arrive with source
 *    "extension", so the PolicyEngine applies extension grants and approvals — an external client can
 *    never flash, read secrets, or bypass strict offline.
 *  - McpClient + registerMcpTools: loads tools from an external MCP server (an extension) into the
 *    registry under origin "mcp:<id>" with operator-declared permissions, timeouts and cancellation.
 *
 * Pure and transport-agnostic (no node:). Transports (stdio child process, loopback HTTP) live in
 * mcp-node.ts. Everything received from the other side is untrusted data and is schema-checked.
 */
import { z } from 'zod';
import { defineTool, fail, type Permission, type ToolDef, type ToolRegistry, type ToolResult } from './registry';

/** MCP protocol revision this side speaks by default (offered by the client, answered by the server for unknown requests). */
export const MCP_PROTOCOL_VERSION = '2025-06-18';
/** Protocol revisions accepted from the peer; the client rejects an `initialize` answer outside this list (`incompatible`). */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** A JSON-RPC 2.0 request; without `id` it is a notification and gets no response. */
export interface JsonRpcRequest { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: unknown }
/** A JSON-RPC 2.0 response: `result` or `error` (standard codes: -32600 invalid request, -32601 unknown method, -32602 invalid params, -32603 internal, -32002 not initialized). */
export interface JsonRpcResponse { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string; data?: unknown } }

const RequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().max(200),
  params: z.unknown().optional(),
});

/** MCP tool names allow [A-Za-z0-9_-]; registry names are dotted. `screen.addWidget` ⇄ `screen__addWidget`. */
export function toMcpName(name: string): string { return name.replace(/\./g, '__'); }
/** Inverse of {@link toMcpName}: `screen__addWidget` → `screen.addWidget`. */
export function fromMcpName(name: string): string { return name.replace(/__/g, '.'); }

// ---------------------------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------------------------

/** Server identity, optional `instructions` text and an extra exposure filter. */
export interface McpServerOptions {
  name?: string;
  version?: string;
  /** Further limit which tools are exposed (default: all). Tools needing flash/secrets and the `renderer` family are never exposed. */
  expose?: (tool: { name: string; family: string; permissions: Permission[]; readOnly: boolean }) => boolean;
  instructions?: string;
}

const NEVER_EXPOSED: Permission[] = ['flash', 'secrets'];

/**
 * Serves the tool registry over MCP (`initialize`, `ping`, `tools/list`, `tools/call`, `notifications/cancelled`).
 * Tools needing `flash` or `secrets` and the `renderer` family are never listed or callable; every call runs with
 * source `extension`, so policy grants and operator approvals apply. Tool failures come back as `isError: true` results.
 */
export class McpServer {
  private initialized = false;
  private active = new Map<string | number, AbortController>();
  constructor(private registry: ToolRegistry, private opts: McpServerOptions = {}) {}

  private visible() {
    const expose = this.opts.expose ?? (() => true);
    return this.registry.list().filter((t) => !t.permissions.some((p) => NEVER_EXPOSED.includes(p)) && t.family !== 'renderer' && expose(t));
  }

  /** Handle one decoded JSON-RPC message. Returns a response, or null for notifications. Never throws. */
  async handle(raw: unknown): Promise<JsonRpcResponse | null> {
    const parsed = RequestSchema.safeParse(raw);
    if (!parsed.success) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    const { id, method, params } = parsed.data;
    const isNotification = id === undefined;
    const ok = (result: unknown): JsonRpcResponse | null => (isNotification ? null : { jsonrpc: '2.0', id: id ?? null, result });
    const err = (code: number, message: string): JsonRpcResponse | null => (isNotification ? null : { jsonrpc: '2.0', id: id ?? null, error: { code, message } });
    try {
      switch (method) {
        case 'initialize': {
          const requested = (params as { protocolVersion?: unknown } | undefined)?.protocolVersion;
          const version = typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSION;
          this.initialized = true;
          return ok({
            protocolVersion: version,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: this.opts.name ?? 'fm1box', version: this.opts.version ?? '0.0.0' },
            instructions: this.opts.instructions ?? 'FM1box firmware studio tools. Calls run with extension permissions; destructive actions need operator approval in the app.',
          });
        }
        case 'notifications/initialized': return null;
        case 'ping': return ok({});
        case 'notifications/cancelled': {
          const reqId = (params as { requestId?: string | number } | undefined)?.requestId;
          if (reqId !== undefined) this.active.get(reqId)?.abort(new Error('cancelled by client'));
          return null;
        }
        case 'tools/list': {
          if (!this.initialized) return err(-32002, 'Server not initialized');
          return ok({
            tools: this.visible().map((t) => ({
              name: toMcpName(t.name),
              description: t.description,
              inputSchema: t.inputSchema ?? { type: 'object' },
              annotations: { readOnlyHint: t.readOnly, destructiveHint: t.permissions.includes('destructive') },
            })),
          });
        }
        case 'tools/call': {
          if (!this.initialized) return err(-32002, 'Server not initialized');
          const p = z.object({ name: z.string().max(128), arguments: z.unknown().optional() }).safeParse(params);
          if (!p.success) return err(-32602, 'Invalid params: expected { name, arguments }');
          const name = fromMcpName(p.data.name);
          if (!this.visible().some((t) => t.name === name)) return err(-32602, `Unknown tool: ${p.data.name}`);
          const controller = new AbortController();
          if (id !== undefined && id !== null) this.active.set(id, controller);
          let result: ToolResult;
          try {
            result = await this.registry.invoke(name, p.data.arguments ?? {}, { source: 'extension', signal: controller.signal });
          } finally {
            if (id !== undefined && id !== null) this.active.delete(id);
          }
          return ok(result.ok
            ? { content: [{ type: 'text', text: safeJson(result.data) }], structuredContent: wrapStructured(result.data), isError: false }
            : { content: [{ type: 'text', text: safeJson(result.error) }], structuredContent: { error: result.error }, isError: true });
        }
        default:
          return err(-32601, `Method not found: ${method}`);
      }
    } catch (e) {
      return err(-32603, `Internal error: ${(e as Error).message}`);
    }
  }
}

function safeJson(v: unknown): string {
  try { return JSON.stringify(v ?? null); } catch { return '"[unserializable result]"'; }
}
function wrapStructured(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { result: v ?? null };
}

// ---------------------------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------------------------

/** A bidirectional message channel to an MCP server (stdio child process, loopback HTTP…); messages are already JSON-decoded objects. */
export interface McpTransport {
  send(message: JsonRpcRequest): void | Promise<void>;
  /** Register the single message handler. */
  onMessage(handler: (message: unknown) => void): void;
  close(): void | Promise<void>;
}

const RemoteTool = z.object({
  name: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  description: z.string().max(4000).optional(),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
});
const CallResult = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() }).loose()).default([]),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  isError: z.boolean().optional(),
});

/**
 * Minimal MCP client: request/response correlation by numeric id, per-request timeout (default 30 000 ms) and
 * cancellation (both send `notifications/cancelled`). Rejected promises carry `code`: `timeout`, `cancelled`, `closed`,
 * `mcp_error` (with `rpcCode`) or `incompatible`. Responses are schema-checked; invalid tool entries are skipped.
 */
export class McpClient {
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  serverInfo: { name?: string; version?: string } = {};

  constructor(private transport: McpTransport, private defaultTimeoutMs = 30_000) {
    transport.onMessage((raw) => this.onMessage(raw));
  }

  private onMessage(raw: unknown): void {
    const m = raw as Partial<JsonRpcResponse>;
    if (!m || m.jsonrpc !== '2.0' || typeof m.id !== 'number') return; // ignore notifications / server requests
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.error) p.reject(Object.assign(new Error(String(m.error.message ?? 'MCP error')), { code: 'mcp_error', rpcCode: m.error.code }));
    else p.resolve(m.result);
  }

/** Send one request and resolve with its `result`; rejects on error response, timeout (ms), abort or a send failure. */
  request(method: string, params?: unknown, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<unknown> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        void this.transport.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'timeout' } });
        reject(Object.assign(new Error(`MCP request ${method} timed out`), { code: 'timeout' }));
      }, opts.timeoutMs ?? this.defaultTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      opts.signal?.addEventListener('abort', () => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        void this.transport.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: 'cancelled' } });
        reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }));
      }, { once: true });
      Promise.resolve(this.transport.send({ jsonrpc: '2.0', id, method, params })).catch((e) => {
        this.pending.delete(id); clearTimeout(timer); reject(e as Error);
      });
    });
  }

/** Handshake: offer {@link MCP_PROTOCOL_VERSION}, verify the answer is supported, record `serverInfo`, then send `notifications/initialized`. */
  async initialize(clientInfo = { name: 'fm1box', version: '0.0.0' }): Promise<void> {
    const res = (await this.request('initialize', { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo })) as { protocolVersion?: string; serverInfo?: { name?: string; version?: string } };
    if (!res || typeof res.protocolVersion !== 'string' || !SUPPORTED_PROTOCOL_VERSIONS.includes(res.protocolVersion)) {
      throw Object.assign(new Error(`Unsupported MCP protocol version: ${String(res?.protocolVersion)}`), { code: 'incompatible' });
    }
    this.serverInfo = res.serverInfo ?? {};
    await this.transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

/** The server's tools (at most 500 entries; entries with an invalid name / shape are dropped). */
  async listTools(): Promise<z.infer<typeof RemoteTool>[]> {
    const res = (await this.request('tools/list')) as { tools?: unknown };
    const tools = z.array(z.unknown()).max(500).parse(res?.tools ?? []);
    // Skip (rather than trust) entries that do not validate.
    return tools.flatMap((t) => { const r = RemoteTool.safeParse(t); return r.success ? [r.data] : []; });
  }

/** Call a remote tool; returns its joined text content (capped at 200 000 chars), structured content and error flag. */
  async callTool(name: string, args: unknown, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<{ isError: boolean; text: string; structured?: Record<string, unknown> }> {
    const res = CallResult.parse(await this.request('tools/call', { name, arguments: args ?? {} }, opts));
    const text = res.content.filter((c) => c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n');
    return { isError: !!res.isError, text: text.slice(0, 200_000), structured: res.structuredContent };
  }

/** Reject all pending requests with `closed` and close the transport. */
  close(): void {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(Object.assign(new Error('MCP connection closed'), { code: 'closed' })); }
    this.pending.clear();
    void this.transport.close();
  }
}

/**
 * Operator-installed MCP extension descriptor: how to start it, which env vars to pass through,
 * the permissions its tools get (never `flash` or `secrets`), a per-call timeout (1–600 s) and whether it is enabled
 * (off by default).
 */
export const ExtensionManifest = z.object({
  /** Stable id: lowercase letters, digits, dashes. */
  id: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
  name: z.string().max(80),
  version: z.string().max(40),
  description: z.string().max(500).default(''),
  /** How to start the MCP server (stdio). Resolved relative to the extension directory. */
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  /** Names of environment variables to pass through (everything else is stripped). */
  envAllow: z.array(z.string()).default([]),
  /** What this extension's tools may do. Shown to the operator at install; enforced by policy. */
  permissions: z.array(z.enum(['project.read', 'project.write', 'fs.read', 'fs.write', 'exec', 'network', 'lan', 'device.read', 'device.write', 'destructive'])).default(['exec']),
  timeoutMs: z.number().int().min(1000).max(600_000).default(60_000),
  enabled: z.boolean().default(false),
});
export type ExtensionManifest = z.infer<typeof ExtensionManifest>;

/**
 * Register an extension's tools in the registry under origin `mcp:<id>` (replacing that origin's previous
 * tools). Names are camel-cased: extension `wave-tools` + tool `wave_generate` → `waveTools.waveGenerate`;
 * tools whose name does not start with a letter, or that collide with an existing tool, are skipped.
 * Every tool carries the operator-declared `permissions` (so policy, approvals and strict offline apply).
 * Their output is untrusted data: it is returned as text/structured data and never interpreted.
 * @returns the registered tool names.
 */
export async function registerMcpTools(registry: ToolRegistry, client: McpClient, manifest: Pick<ExtensionManifest, 'id' | 'version' | 'permissions' | 'timeoutMs'>): Promise<string[]> {
  const origin = `mcp:${manifest.id}`;
  registry.unregisterOrigin(origin);
  const family = manifest.id.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
  const names: string[] = [];
  for (const tool of await client.listTools()) {
    const verb = tool.name.replace(/[-_]+([A-Za-z0-9])/g, (_m, c: string) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, '');
    if (!/^[A-Za-z]/.test(verb)) continue;
    const name = `${family}.${verb}`;
    if (registry.has(name)) continue;
    const def: ToolDef = defineTool({
      name, family, version: manifest.version,
      description: `[extension ${manifest.id}] ${tool.description ?? tool.name}`.slice(0, 600),
      // Extensions always involve another process; "exec" keeps them behind the policy for agent use.
      permissions: [...new Set<Permission>(['exec', ...manifest.permissions])],
      timeoutMs: manifest.timeoutMs,
      input: z.record(z.string(), z.unknown()),
      handler: async (input, ctx) => {
        let res;
        try {
          res = await client.callTool(tool.name, input, { timeoutMs: manifest.timeoutMs, signal: ctx.signal });
        } catch (e) {
          const err = e as { code?: string; message?: string };
          return fail(err.code ?? 'extension_error', `Extension ${manifest.id} failed: ${err.message ?? String(e)}`, { retryable: err.code === 'timeout' });
        }
        if (res.isError) fail('extension_tool_error', res.text.slice(0, 2000) || 'The extension tool reported an error');
        return { untrusted: true, source: origin, text: res.text, structured: res.structured };
      },
    });
    registry.register(def, origin);
    names.push(name);
  }
  return names;
}
