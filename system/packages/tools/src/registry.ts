/**
 * FM1box tool registry.
 *
 * Every operation in the product — a manual UI action, an agent step, an MCP extension call — is a Tool:
 * a named, versioned, schema-validated function with declared permissions, a timeout and cancellation.
 * The renderer invokes tools over IPC with source "user"; the agent harness invokes the same tools with
 * source "agent" and is subject to the PolicyEngine. Tools always return a machine-readable ToolResult.
 */
import { z } from 'zod';

export type Permission =
  | 'project.read'   // read the open project / workspace files
  | 'project.write'  // change the project document or files inside the workspace
  | 'fs.read'        // read files outside the project but inside approved roots
  | 'fs.write'       // write files inside approved roots
  | 'exec'           // spawn a managed process (compiler, emulator, Blender, Ghidra)
  | 'network'        // any non-loopback network access
  | 'lan'            // access to an explicitly enabled LAN service
  | 'device.read'    // enumerate / read from USB / MIDI hardware
  | 'device.write'   // send data to hardware (non-flash)
  | 'flash'          // write firmware to a physical device
  | 'destructive'    // delete / overwrite user data
  | 'secrets';       // read or write stored credentials

export type ToolSource = 'user' | 'agent' | 'extension' | 'system';

export interface ToolError {
  /** Stable machine-readable code, e.g. "invalid_input", "denied", "timeout", "not_found". */
  code: string;
  message: string;
  /** What the caller (human or model) can do about it. */
  hint?: string;
  retryable?: boolean;
  details?: unknown;
}

export type ToolResult<T = unknown> = { ok: true; data: T } | { ok: false; error: ToolError };

export class ToolFailure extends Error {
  constructor(readonly error: ToolError) {
    super(error.message);
    this.name = 'ToolFailure';
  }
}
/** Throw from a handler to return an actionable error. */
export function fail(code: string, message: string, extra: Omit<ToolError, 'code' | 'message'> = {}): never {
  throw new ToolFailure({ code, message, ...extra });
}

export interface ApprovalRequest {
  tool: string;
  source: ToolSource;
  permissions: Permission[];
  summary: string;
  input: unknown;
}

export interface ToolContext {
  source: ToolSource;
  signal: AbortSignal;
  /** Correlates log lines / evidence with one invocation. */
  callId: string;
  taskId?: string;
  log: (message: string, data?: unknown) => void;
  progress: (fraction: number, message?: string) => void;
}

export interface ToolDef<I = any, O = any> {
  /** Dotted name: "<family>.<verb>", e.g. "screen.addWidget". */
  name: string;
  family: string;
  version: string;
  description: string;
  input: z.ZodType<I>;
  permissions: Permission[];
  /**
   * Extra permissions that depend on the validated input (e.g. `network` only when the target host is
   * not loopback). Added to `permissions` for the policy decision and the approval prompt.
   */
  permissionsFor?: (input: I) => Permission[];
  timeoutMs?: number;
  /** Side-effect free tools may be retried and run in parallel. */
  readOnly?: boolean;
  /** One-line, human-readable description of what this call will do (shown in approval prompts). */
  summarize?: (input: I) => string;
  handler: (input: I, ctx: ToolContext) => Promise<O> | O;
}

export interface ToolManifest {
  name: string;
  family: string;
  version: string;
  description: string;
  permissions: Permission[];
  readOnly: boolean;
  timeoutMs: number;
  inputSchema: unknown;
  origin: string;
}

export interface PolicyDecision {
  action: 'allow' | 'deny' | 'ask';
  reason?: string;
}

export interface Policy {
  evaluate(tool: ToolDef, input: unknown, source: ToolSource): PolicyDecision;
}

export interface ToolCallRecord {
  callId: string;
  tool: string;
  version: string;
  source: ToolSource;
  taskId?: string;
  startedAt: string;
  durationMs: number;
  input: unknown;
  ok: boolean;
  error?: ToolError;
  /** Result summary (large payloads are truncated by the logger). */
  result?: unknown;
}

export interface InvokeOptions {
  source: ToolSource;
  signal?: AbortSignal;
  taskId?: string;
  onProgress?: (fraction: number, message?: string) => void;
  onLog?: (message: string, data?: unknown) => void;
}

export interface RegistryOptions {
  policy?: Policy;
  /** Ask the local operator. Must resolve false when no operator is present. */
  requestApproval?: (req: ApprovalRequest) => Promise<boolean>;
  onCall?: (record: ToolCallRecord) => void;
  defaultTimeoutMs?: number;
}

const DEFAULT_TIMEOUT = 60_000;
let callSeq = 0;

export class ToolRegistry {
  private tools = new Map<string, { def: ToolDef; origin: string }>();
  constructor(private opts: RegistryOptions = {}) {}

  configure(opts: Partial<RegistryOptions>): void {
    this.opts = { ...this.opts, ...opts };
  }

  register<I, O>(def: ToolDef<I, O>, origin = 'builtin'): void {
    if (!/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/.test(def.name)) {
      throw new Error(`Invalid tool name "${def.name}" (expected family.verb)`);
    }
    if (this.tools.has(def.name)) throw new Error(`Tool "${def.name}" is already registered`);
    this.tools.set(def.name, { def: def as ToolDef, origin });
  }
  registerAll(defs: ToolDef[], origin = 'builtin'): void {
    for (const d of defs) this.register(d, origin);
  }
  unregisterOrigin(origin: string): void {
    for (const [name, t] of this.tools) if (t.origin === origin) this.tools.delete(name);
  }
  has(name: string): boolean {
    return this.tools.has(name);
  }
  get(name: string): ToolDef | undefined {
    return this.tools.get(name)?.def;
  }

  list(filter?: { family?: string; names?: string[] }): ToolManifest[] {
    const out: ToolManifest[] = [];
    for (const { def, origin } of this.tools.values()) {
      if (filter?.family && def.family !== filter.family) continue;
      if (filter?.names && !filter.names.includes(def.name)) continue;
      out.push({
        name: def.name,
        family: def.family,
        version: def.version,
        description: def.description,
        permissions: def.permissions,
        readOnly: !!def.readOnly,
        timeoutMs: def.timeoutMs ?? this.opts.defaultTimeoutMs ?? DEFAULT_TIMEOUT,
        inputSchema: toJsonSchema(def.input),
        origin,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Validate, authorize, run with timeout + cancellation, log. Never throws. */
  async invoke<T = unknown>(name: string, rawInput: unknown, options: InvokeOptions): Promise<ToolResult<T>> {
    const callId = `call_${Date.now().toString(36)}_${(++callSeq).toString(36)}`;
    const startedAt = new Date();
    const entry = this.tools.get(name);
    const finish = (result: ToolResult<T>, input: unknown, version = '0'): ToolResult<T> => {
      this.opts.onCall?.({
        callId, tool: name, version, source: options.source, taskId: options.taskId,
        startedAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(), input,
        ok: result.ok, error: result.ok ? undefined : result.error, result: result.ok ? result.data : undefined,
      });
      return result;
    };
    if (!entry) {
      const near = [...this.tools.keys()].filter((n) => n.split('.')[0] === name.split('.')[0]).slice(0, 8);
      return finish({ ok: false, error: { code: 'unknown_tool', message: `No tool named "${name}"`, hint: near.length ? `Did you mean: ${near.join(', ')}` : 'Call tools.list to see available tools.' } }, rawInput);
    }
    const { def } = entry;
    const parsed = def.input.safeParse(rawInput ?? {});
    if (!parsed.success) {
      return finish({
        ok: false,
        error: {
          code: 'invalid_input',
          message: `Invalid input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`,
          hint: 'Fix the listed fields to match the tool input schema and call again.',
          retryable: true,
          details: parsed.error.issues,
        },
      }, rawInput, def.version);
    }
    const input = parsed.data;

    let effective: ToolDef = def;
    if (def.permissionsFor) {
      let extra: Permission[];
      try { extra = def.permissionsFor(input); } catch (e) {
        return finish({ ok: false, error: { code: 'invalid_input', message: `Cannot determine permissions for ${name}: ${(e as Error).message}`, retryable: false } }, input, def.version);
      }
      effective = { ...def, permissions: [...new Set([...def.permissions, ...extra])] };
    }
    const decision = this.opts.policy?.evaluate(effective, input, options.source) ?? { action: 'allow' as const };
    if (decision.action === 'deny') {
      return finish({ ok: false, error: { code: 'denied', message: `${name} is not permitted: ${decision.reason ?? 'blocked by policy'}`, retryable: false } }, input, def.version);
    }
    if (decision.action === 'ask') {
      const summary = def.summarize?.(input) ?? `${def.description}`;
      const approved = this.opts.requestApproval
        ? await this.opts.requestApproval({ tool: name, source: options.source, permissions: effective.permissions, summary, input }).catch(() => false)
        : false;
      if (!approved) {
        return finish({ ok: false, error: { code: 'not_approved', message: `The operator did not approve ${name}${decision.reason ? ` (${decision.reason})` : ''}.`, hint: 'Do not retry automatically; ask the operator.', retryable: false } }, input, def.version);
      }
    }

    const timeoutMs = def.timeoutMs ?? this.opts.defaultTimeoutMs ?? DEFAULT_TIMEOUT;
    const controller = new AbortController();
    const onOuterAbort = () => controller.abort(options.signal?.reason);
    if (options.signal?.aborted) controller.abort(options.signal.reason);
    else options.signal?.addEventListener('abort', onOuterAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctx: ToolContext = {
      source: options.source,
      signal: controller.signal,
      callId,
      taskId: options.taskId,
      log: (m, d) => options.onLog?.(m, d),
      progress: (f, m) => options.onProgress?.(f, m),
    };
    try {
      const data = await Promise.race([
        Promise.resolve().then(() => def.handler(input, ctx)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort(new Error('timeout'));
            reject(new ToolFailure({ code: 'timeout', message: `${name} timed out after ${timeoutMs} ms`, retryable: true }));
          }, timeoutMs);
          controller.signal.addEventListener('abort', () => {
            if (options.signal?.aborted) reject(new ToolFailure({ code: 'cancelled', message: `${name} was cancelled`, retryable: false }));
          }, { once: true });
        }),
      ]);
      return finish({ ok: true, data: data as T }, input, def.version);
    } catch (err) {
      const error: ToolError = err instanceof ToolFailure
        ? err.error
        : { code: 'tool_error', message: err instanceof Error ? err.message : String(err), retryable: false };
      return finish({ ok: false, error }, input, def.version);
    } finally {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onOuterAbort);
    }
  }
}

/** JSON Schema for a tool input (used for native tool calling, structured output and MCP). */
export function toJsonSchema(schema: z.ZodType): unknown {
  try {
    const js = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as Record<string, unknown>;
    delete js.$schema;
    return js;
  } catch {
    return { type: 'object' };
  }
}

/** Helper for defining a tool with full type inference. */
export function defineTool<S extends z.ZodType, O>(def: Omit<ToolDef<z.infer<S>, O>, 'input'> & { input: S }): ToolDef<z.infer<S>, O> {
  return def as ToolDef<z.infer<S>, O>;
}
