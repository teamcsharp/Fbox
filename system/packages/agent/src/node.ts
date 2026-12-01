/**
 * @fm1box/agent/node — main-process agent service and tool registration.
 *
 * Persistence is plain JSON / JSONL under the caller's `dataDir`:
 *   providers.json · roles.json · pulls.json · benchmarks.jsonl
 *   tasks/<id>/task.json · tasks/<id>/events.jsonl · tasks/<id>/evidence/<ev>.json
 *   index/docs.json
 *   attachments/<id>.png|jpg + <id>.json   (reference images the operator attached)
 * All HTTP goes through the injected `fetch` gateway. Tool permissions that depend on the destination host
 * (none for loopback, `lan` for private ranges, `network` otherwise) are declared per call through
 * `ToolDef.permissionsFor` (see node-tools.ts), so the PolicyEngine decides with the caller's source.
 */
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, openAsBlob, readFileSync } from 'node:fs';
import { appendFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolFailure, fail, type PolicySettings, type ToolRegistry, type ToolSource } from '@fm1box/tools';
import { FM1BOX_SYSTEM_PROMPT, proposePatchWithModel, routeForSession, type PatchProposal, type PatchRequest } from './domain';
import { classifyHost, normalizeBaseUrl } from './http';
import { SAFE_ID, toFailure } from './node-shared';
import { OllamaProvider } from './providers/ollama';
import { OpenAICompatProvider, detectServer } from './providers/openai-compat';
import { DocIndex, hashText, type IndexSnapshot, type SearchHit } from './retrieval';
import { ModelRouter, RouterError, type BenchmarkResult, type RouterEvent } from './routing';
import { AgentSession, type AgentEvent, type SessionOptions, type TaskAttachment, type TaskRecord, type TaskStore } from './session';
import { routeFamilies, type ToolMode, type ToolView } from './strategy';
import { LayoutExtractionError, MAX_IMAGE_BYTES, extractLayoutFromImage, inspectImage, suggestedBindings, toCanvasLayoutSpec, type ImageLayout } from './vision';
import {
  ProviderError, ROLES,
  type CapabilityCheck, type FetchLike, type ModelInfo, type Provider, type ProviderInfo, type PullProgress, type Role, type RoleSlot,
} from './types';

// ---------------------------------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------------------------------

/** Live settings read on every use (policy settings plus model residency and indexing roots). */
export interface AgentServiceSettings extends Partial<PolicySettings> {
  /** Constrained system: keep only one chat model loaded at a time. Default true. */
  sequentialLoading?: boolean;
  /** Unload a model after this much idle time. Default 5 minutes; 0 disables. */
  idleUnloadMs?: number;
  /** Approved roots for docs.index. When unset, only the operator (source "user") may index a path. */
  docRoots?: string[];
}

/**
 * Events pushed to the renderer on the `agent:event` channel: task progress, model pull progress, router
 * load/unload, provider and role list changes, and doc-index size after indexing.
 */
export type AgentServiceEvent =
  | { kind: 'task'; event: AgentEvent }
  | { kind: 'pull'; providerId: string; model: string; status: 'running' | 'done' | 'failed' | 'cancelled'; progress?: PullProgress; error?: string }
  | { kind: 'router'; event: RouterEvent }
  | { kind: 'providers'; providers: ProviderSummary[] }
  | { kind: 'roles'; roles: Partial<Record<Role, RoleSlot>> }
  | { kind: 'index'; docs: number; chunks: number };

/** OS credential storage for provider API keys (keys are referenced by name, never written to JSON). */
export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Dependencies of createAgentService. */
export interface AgentServiceOptions {
  /** Registry the task sessions call tools through (policy and approvals apply). */
  registry: ToolRegistry;
  /** Directory owned by this service (created if missing). */
  dataDir: string;
  /** Network gateway: every request of every provider goes through it. */
  fetch: FetchLike;
  /** Read on every use, so settings changes apply immediately. */
  getSettings: () => AgentServiceSettings;
  /** Push an event to the renderer. Exceptions from it are swallowed. */
  emit: (channel: 'agent:event', payload: AgentServiceEvent) => void;
  /** Current project revision, recorded in task checkpoints (null when no project is open). */
  getProjectRevision?: () => number | null;
  /** OS credential storage for provider API keys. Without it, keys live in memory for this run only. */
  secrets?: SecretStore;
  /** Overrides of DEFAULT_SESSION_OPTIONS for every task. */
  sessionOptions?: Partial<SessionOptions>;
}

/** A configured model server as persisted in providers.json. */
export interface ProviderConfig {
  /** Stable id (slug), referenced by role slots. */
  id: string;
  /** Adapter: native Ollama, or the OpenAI-compatible adapter (llama-server, vLLM, generic). */
  kind: 'ollama' | 'openai-compat';
  baseUrl: string;
  /** Display name. */
  label?: string;
  /** Name of the secret holding the API key (never the key itself). */
  apiKeyRef?: string;
  /** Observed behaviour that differs from the advertised capabilities, per model (tied to the server version). */
  quirks?: Record<string, { thinkIgnored?: boolean; serverVersion: string | null; at: string }>;
  /** Results of live capability tests, per model. */
  verified?: Record<string, { tools?: { ok: boolean; detail: string; at: string }; vision?: { ok: boolean; detail: string; at: string } }>;
}

/** A provider as listed to the UI and tools: config plus the last probe result. The API key is never included. */
export interface ProviderSummary {
  id: string;
  /** Detected server kind after a probe, else the configured adapter. */
  kind: string;
  baseUrl: string;
  label: string | null;
  /** Network scope of the host; decides whether calls need the `lan` or `network` permission. */
  scope: 'loopback' | 'lan' | 'public';
  hasApiKey: boolean;
  /** State from the last probe, `unknown` before the first. */
  state: ProviderInfo['state'] | 'unknown';
  version: string | null;
  reason: string | null;
  /** Number of models from the last probe. */
  models: number | null;
  /** ISO time of the last probe. */
  probedAt: string | null;
}

/** Persisted state of a model download (pulls.json). A `running` pull found at startup is marked `cancelled`. */
export interface PullRecord {
  providerId: string;
  model: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  completedBytes: number;
  totalBytes: number;
  error?: string;
  /** ISO timestamps. */
  startedAt: string;
  updatedAt: string;
}

/** One row of agent.listTasks. */
export interface TaskSummary {
  id: string;
  goal: string;
  status: TaskRecord['status'];
  /** The record says running but no loop owns it (app restarted): resume it with agent.resumeTask. */
  interrupted: boolean;
  /** Plan progress: steps done / total. */
  steps: { done: number; total: number };
  updatedAt: string;
  /** Why the task is blocked, when it is. */
  blocker: string | null;
}

/** Status-bar snapshot of the assistant. */
export interface AgentStatus {
  /** Model of the coding role, or null when unassigned. */
  model: string | null;
  provider: string | null;
  /** Provider state from the last probe, "unknown" before any probe, "unset" when no coding model is assigned. */
  state: ProviderInfo['state'] | 'unknown' | 'unset';
  roles: Partial<Record<Role, { providerId: string; model: string; state: ProviderInfo['state'] | 'unknown' }>>;
  /** Last measured model call (any task), or null before the first one. */
  lastCall: { model: string; firstTokenMs: number | null; tokensPerSecond: number | null; totalMs: number; at: string } | null;
  runningTasks: number;
}

/** Input of agent.imageToLayout: one image source (an attachment id or raw base64 PNG/JPEG) and what to do with it. */
export interface ImageToLayoutInput {
  /** Id returned by attachImage. */
  attachmentId?: string;
  /** Raw image bytes, base64 (no data: prefix); size-capped by MAX_IMAGE_BYTES. */
  imageBase64?: string;
  /** What the image shows, in the operator's words. */
  hint?: string;
  /** Name for the new screen. */
  name?: string;
  /** Replace the widgets of an existing screen instead of creating one. */
  screenId?: string;
  /** false: return the validated layout spec without touching the project. */
  apply?: boolean;
}

/** Result of agent.imageToLayout. */
export interface ImageToLayoutResult {
  /** True when a screen was created / replaced through screen.fromLayoutSpec. */
  applied: boolean;
  /** Vision model that read the image. */
  model: string;
  /** Number of widgets extracted. */
  widgets: number;
  /** Widget count per type. */
  types: Record<string, number>;
  /** Times the model's reply had to be repaired before it validated. */
  repairs: number;
  /** Suggested parameter bindings (suggestions only; nothing is bound automatically). */
  bindings: Array<{ widget: string; type: string; binding: string }>;
  /** Result of screen.fromLayoutSpec when applied. */
  screen?: unknown;
  /** The canvas LayoutSpec, returned when it was not applied. */
  spec?: unknown;
  /** The validated model-level layout. */
  layout?: ImageLayout;
  /** Wall time in ms. */
  ms: number;
}

/**
 * Main-process assistant service: provider and role management, model downloads, benchmarks, task sessions
 * (plan → act → verify loops that call tools through the registry), reference images and doc retrieval.
 * State persists as JSON under `dataDir`; all HTTP goes through the injected gateway. Methods reject with
 * ProviderError / RouterError / ToolFailure, which the tool layer turns into tool error codes.
 */
export interface AgentService {
  /** Resolves when persisted providers (and their secrets) are loaded. */
  readonly ready: Promise<void>;
  readonly router: ModelRouter;
  listProviders(): ProviderSummary[];
  /**
   * Probe and add a model server (`auto` detects the kind). The API key goes to the SecretStore when available
   * (`apiKeyPersisted` false = memory only for this run; null = no key given).
   */
  addProvider(input: { id?: string; kind: 'auto' | 'ollama' | 'openai-compat'; baseUrl: string; label?: string; apiKey?: string }, signal?: AbortSignal): Promise<ProviderSummary & { apiKeyPersisted: boolean | null }>;
  /** Remove a provider, its stored key, and every role that pointed at it. Fails `in_use` while a running task uses it. */
  removeProvider(id: string): Promise<{ removed: boolean; clearedRoles: Role[] }>;
  probeProvider(id: string, signal?: AbortSignal): Promise<ProviderInfo>;
  /**
   * Models of a provider from the last probe; probes again when `refresh` is set or the cached probe was not
   * reachable. Rejects with ProviderError `offline` / `unauthorized` / `incompatible`.
   */
  listModels(id: string, opts?: { refresh?: boolean; signal?: AbortSignal }): Promise<ModelInfo[]>;
  /**
   * Download a model (Ollama only, else fails `unsupported`; `in_progress` when the same pull runs). The server
   * resumes a partial download. Progress is also emitted as `pull` events and persisted in pulls.json.
   */
  pullModel(id: string, model: string, opts?: { signal?: AbortSignal; onProgress?: (p: PullProgress) => void }): Promise<{ model: string; totalBytes: number; resumedFromBytes: number }>;
  /** Create an Ollama model from a local .gguf file (uploaded as a blob unless the server already has its sha256). */
  importGguf(id: string, path: string, model: string, opts?: { signal?: AbortSignal; onProgress?: (fraction: number, message: string) => void }): Promise<{ model: string; digest: string; bytes: number; uploaded: boolean }>;
  /** Assign (or clear with null) a role's model; returns warnings such as missing capabilities. Persists roles.json. */
  setRole(role: Role, slot: { providerId: string; model: string; contextLimit?: number; options?: RoleSlot['options']; think?: boolean } | null, signal?: AbortSignal): Promise<{ role: Role; slot: RoleSlot | null; warnings: string[] }>;
  /** Unload now; fails while a running task uses the model, or with `unsupported` on servers without unload. */
  unloadModel(providerId: string, model: string): Promise<void>;
  /** ModelRouter.benchmark, with the result appended to benchmarks.jsonl. */
  benchmark(target: { providerId: string; model: string; options?: RoleSlot['options'] }, opts?: { runs?: number; signal?: AbortSignal }): Promise<BenchmarkResult>;
  /** Run live tool-calling / vision probes and record the outcome on the provider config. */
  verifyModel(providerId: string, model: string, checks: Array<'tools' | 'vision'>, signal?: AbortSignal): Promise<CapabilityCheck[]>;
  /** Create a task and start its loop in the background; resolves with the initial record. */
  startTask(input: { goal: string; plan?: string[]; role?: Role; attachments?: string[] }): Promise<TaskRecord>;
  /** Add an operator message (and optional attachments) to a task and continue it. */
  sendMessage(taskId: string, text: string, attachments?: string[]): Promise<TaskRecord>;
  /** Role and status of a task without awaiting (in memory, else one small synchronous read). For permission checks. */
  peekTask(taskId: string): { role: Role; status: TaskRecord['status'] } | null;
  /** Store a reference image (PNG/JPEG, size-capped, identified by its bytes). */
  attachImage(input: { dataBase64: string; name?: string }): Promise<TaskAttachment & { bytes: number }>;
  /** Read a stored attachment back (null when unknown). */
  loadAttachment(id: string): Promise<{ meta: TaskAttachment; base64: string } | null>;
  /** What the status bar shows: the coding model, its provider state and the last measured speed. */
  status(): AgentStatus;
  /** Reference image → validated layout → (optionally) a real screen through the canvas tool. */
  imageToLayout(input: ImageToLayoutInput, ctx: { source: ToolSource; signal?: AbortSignal; taskId?: string }): Promise<ImageToLayoutResult>;
  /** Ask the coding model for a small source patch (used by recipe.fixBuildError). */
  proposePatch(request: PatchRequest, signal: AbortSignal): Promise<Omit<PatchProposal, 'source'>>;
  /** Pause at the next safe point: the in-flight model call is aborted, a running tool call completes. Resumable. */
  pauseTask(taskId: string): Promise<TaskRecord>;
  /** Continue a paused, blocked or interrupted task in the background. Fails `task_closed` for done / failed tasks. */
  resumeTask(taskId: string): Promise<TaskRecord>;
  /** Abort the running model call and any running tool call; the task ends as failed (code `cancelled`). */
  cancelTask(taskId: string): Promise<TaskRecord>;
  getTask(taskId: string): Promise<TaskRecord | null>;
  /** Full stored output of a tool call (the task record keeps only a preview + this reference). */
  getEvidence(taskId: string, evidenceId: string): Promise<unknown>;
  listTasks(): Promise<TaskSummary[]>;
  /** Resolves when the task's loop stops (done / paused / blocked / failed). For tests and scripted use. */
  waitForTask(taskId: string): Promise<TaskRecord | null>;
  /** BM25 search of the local doc index, reranked with the embedding role when requested and available. */
  searchDocs(query: string, opts?: { k?: number; scope?: string | string[]; rerank?: boolean }): Promise<{ hits: SearchHit[]; reranked: boolean; rerankError: string | null; ms: number }>;
  /** Walk `roots` and (re)index changed text files by content hash; removes files that disappeared. Persists index/docs.json. */
  indexDocs(input: { roots: string[]; scope?: string; extensions?: string[]; maxFileBytes?: number }, signal?: AbortSignal): Promise<{ files: number; changed: number; removed: number; skipped: number; chunks: number; ms: number }>;
  /** URL the role's provider lives at (for permission gating), or null when the role is unset. */
  roleUrl(role: Role): string | null;
  /** Base URL of a provider (for permission gating), or null when unknown. */
  providerUrl(id: string): string | null;
  /** Approved roots for docs.index (from settings). */
  docRoots(): string[];
  /** App shutdown: pause running tasks (resumable later), stop idle timers, save the index and flush pending writes. Idempotent. */
  dispose(): Promise<void>;
}

// ---------------------------------------------------------------------------------------------------
// JSON persistence helpers
// ---------------------------------------------------------------------------------------------------

let tmpSeq = 0;

/** Atomic JSON write: temp file + rename, retried briefly on Windows sharing violations. */
async function writeJsonAtomic(file: string, value: unknown): Promise<number> {
  const data = JSON.stringify(value);
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  await writeFile(tmp, data, 'utf8');
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, file);
      return Buffer.byteLength(data);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        await rm(tmp, { force: true }).catch(() => undefined);
        throw err;
      }
      await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
    }
  }
}

function readJsonSync<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw new Error(`Cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** One writer at a time per key, so a slow write can never be overtaken by an older snapshot. */
class WriteQueue {
  private chains = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.catch(() => undefined);
    this.chains.set(key, settled);
    void settled.then(() => { if (this.chains.get(key) === settled) this.chains.delete(key); });
    return next;
  }
  async idle(): Promise<void> {
    await Promise.all([...this.chains.values()]);
  }
}


class FileTaskStore implements TaskStore {
  private queue = new WriteQueue();
  constructor(private readonly dir: string) {}

  private taskDir(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error(`Invalid task id "${id}"`);
    return join(this.dir, id);
  }
  save(task: TaskRecord): Promise<void> {
    const dir = this.taskDir(task.id);
    const snapshot = JSON.parse(JSON.stringify(task)) as TaskRecord;
    return this.queue.run(task.id, async () => {
      await mkdir(dir, { recursive: true });
      await writeJsonAtomic(join(dir, 'task.json'), snapshot);
    });
  }
  load(id: string): Promise<TaskRecord | null> {
    return readJson<TaskRecord>(join(this.taskDir(id), 'task.json'));
  }
  async saveEvidence(taskId: string, evidenceId: string, data: unknown): Promise<number> {
    if (!SAFE_ID.test(evidenceId)) throw new Error(`Invalid evidence id "${evidenceId}"`);
    const dir = join(this.taskDir(taskId), 'evidence');
    await mkdir(dir, { recursive: true });
    let payload = data;
    const raw = JSON.stringify(data);
    if (raw.length > 2_000_000) payload = { truncated: true, bytes: raw.length, preview: raw.slice(0, 200_000) };
    return writeJsonAtomic(join(dir, `${evidenceId}.json`), payload);
  }
  loadEvidence(taskId: string, evidenceId: string): Promise<unknown> {
    if (!SAFE_ID.test(evidenceId)) throw new Error(`Invalid evidence id "${evidenceId}"`);
    return readJson<unknown>(join(this.taskDir(taskId), 'evidence', `${evidenceId}.json`));
  }
  appendEvent(taskId: string, event: unknown): Promise<void> {
    const dir = this.taskDir(taskId);
    return this.queue.run(`${taskId}:events`, async () => {
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'events.jsonl'), `${JSON.stringify(event)}\n`, 'utf8');
    });
  }
  async list(): Promise<TaskRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const out: TaskRecord[] = [];
    for (const name of names) {
      if (!SAFE_ID.test(name)) continue;
      const task = await readJson<TaskRecord>(join(this.dir, name, 'task.json')).catch(() => null);
      if (task) out.push(task);
    }
    return out;
  }
  idle(): Promise<void> {
    return this.queue.idle();
  }
}

// ---------------------------------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------------------------------

const DEFAULT_IDLE_UNLOAD_MS = 5 * 60_000;
const DEFAULT_DOC_EXTENSIONS = ['.md', '.mdx', '.txt', '.rst', '.ts', '.tsx', '.js', '.mjs', '.c', '.h', '.cpp', '.hpp', '.cc', '.py', '.rs', '.zig', '.s', '.asm', '.ld', '.json', '.yaml', '.yml', '.toml', '.cmake', '.mk'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.cache', 'target', '.pnpm']);



function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'provider';
}

/**
 * Create the agent service. Synchronously creates `dataDir` and reads providers.json, roles.json and
 * pulls.json (throws on a corrupt file); API keys are loaded asynchronously — await `ready` before use.
 */
export function createAgentService(options: AgentServiceOptions): AgentService {
  const { registry, dataDir, getSettings } = options;
  mkdirSync(dataDir, { recursive: true });
  const files = {
    providers: join(dataDir, 'providers.json'),
    roles: join(dataDir, 'roles.json'),
    pulls: join(dataDir, 'pulls.json'),
    benchmarks: join(dataDir, 'benchmarks.jsonl'),
    index: join(dataDir, 'index', 'docs.json'),
  };
  const queue = new WriteQueue();
  const store = new FileTaskStore(join(dataDir, 'tasks'));
  const emit = (payload: AgentServiceEvent) => {
    try { options.emit('agent:event', payload); } catch { /* a broken listener must not break the harness */ }
  };

  const configs = new Map<string, ProviderConfig>();
  const providers = new Map<string, Provider>();
  const memoryKeys = new Map<string, string>();
  const probes = new Map<string, { info: ProviderInfo; at: string }>();
  const sessions = new Map<string, AgentSession>();
  const pulls = new Map<string, PullRecord>();
  let disposed = false;

  for (const c of readJsonSync<{ providers?: ProviderConfig[] }>(files.providers, {}).providers ?? []) configs.set(c.id, c);
  for (const p of readJsonSync<{ pulls?: PullRecord[] }>(files.pulls, {}).pulls ?? []) {
    // A pull recorded as running belongs to a previous run; the server keeps the partial download for resume.
    pulls.set(`${p.providerId}\u0000${p.model}`, p.status === 'running' ? { ...p, status: 'cancelled', error: 'interrupted by application restart; run agent.pullModel again to resume' } : p);
  }

  const router = new ModelRouter({
    getProvider: (id) => providers.get(id),
    sequential: () => getSettings().sequentialLoading ?? true,
    idleUnloadMs: () => getSettings().idleUnloadMs ?? DEFAULT_IDLE_UNLOAD_MS,
    onEvent: (event) => emit({ kind: 'router', event }),
  });
  router.loadRoles(readJsonSync<{ roles?: Partial<Record<Role, RoleSlot>> }>(files.roles, {}).roles ?? {});

  const buildProvider = (c: ProviderConfig, apiKey: string | undefined): Provider =>
    c.kind === 'ollama'
      ? new OllamaProvider({ id: c.id, baseUrl: c.baseUrl, fetch: options.fetch, apiKey })
      : new OpenAICompatProvider({ id: c.id, baseUrl: c.baseUrl, fetch: options.fetch, apiKey });

  const ready = (async () => {
    for (const c of configs.values()) {
      let key: string | undefined;
      if (c.apiKeyRef && options.secrets) key = await options.secrets.get(c.apiKeyRef).catch(() => undefined);
      providers.set(c.id, buildProvider(c, key));
    }
  })();

  const saveProviders = () => queue.run('providers', () => writeJsonAtomic(files.providers, { version: 1, providers: [...configs.values()] }));
  const saveRoles = () => queue.run('roles', () => writeJsonAtomic(files.roles, { version: 1, roles: router.roles() }));
  const savePulls = () => queue.run('pulls', () => writeJsonAtomic(files.pulls, { version: 1, pulls: [...pulls.values()] }));

  const summary = (c: ProviderConfig): ProviderSummary => {
    const probe = probes.get(c.id);
    return {
      id: c.id, kind: providers.get(c.id)?.kind ?? c.kind, baseUrl: c.baseUrl, label: c.label ?? null, scope: classifyHost(c.baseUrl),
      hasApiKey: !!c.apiKeyRef || memoryKeys.has(c.id),
      state: probe?.info.state ?? 'unknown', version: probe?.info.version ?? null, reason: probe?.info.reason ?? null,
      models: probe ? probe.info.models.length : null, probedAt: probe?.at ?? null,
    };
  };

  const need = (id: string): { config: ProviderConfig; provider: Provider } => {
    const config = configs.get(id);
    const provider = providers.get(id);
    if (!config || !provider) fail('not_found', `No provider with id "${id}".`, { hint: `Known providers: ${[...configs.keys()].join(', ') || '(none)'}. Add one with agent.addProvider.` });
    return { config, provider };
  };

  const probe = async (id: string, signal?: AbortSignal): Promise<ProviderInfo> => {
    const { provider } = need(id);
    const info = await provider.probe({ signal });
    probes.set(id, { info, at: new Date().toISOString() });
    return info;
  };

  const modelInfo = async (id: string, model: string, signal?: AbortSignal): Promise<ModelInfo | undefined> => {
    let cached = probes.get(id)?.info;
    if (!cached || cached.state !== 'reachable') cached = await probe(id, signal);
    return cached.models.find((m) => m.id === model);
  };

  /** Strategy negotiation: verified result > server-reported capability > one live probe when unknown. */
  const toolModeFor = async (provider: Provider, slot: RoleSlot): Promise<ToolMode> => {
    const config = configs.get(slot.providerId);
    // Seen before on this server version: think:false is ignored, so the model reasons at length on every
    // native call. Grammar-constrained output leaves no room for that (measured: ~1 s instead of several).
    const quirk = config?.quirks?.[slot.model];
    if (quirk?.thinkIgnored && slot.think !== true) {
      const version = probes.get(slot.providerId)?.info.version ?? null;
      if (version === null || quirk.serverVersion === null || version === quirk.serverVersion) return 'structured';
    }
    const verified = config?.verified?.[slot.model]?.tools;
    if (verified) return verified.ok ? 'native' : 'structured';
    const info = await modelInfo(slot.providerId, slot.model).catch(() => undefined);
    if (info?.capabilities.tools === true) return 'native';
    if (info?.capabilities.tools === false) return 'structured';
    const check = await provider.verifyToolCalling(slot.model, { options: { num_ctx: slot.contextLimit, ...slot.options } });
    if (config) {
      config.verified = { ...config.verified, [slot.model]: { ...config.verified?.[slot.model], tools: { ok: check.ok, detail: check.detail, at: new Date().toISOString() } } };
      await saveProviders();
    }
    return check.ok ? 'native' : 'structured';
  };

  const policySettings = (): PolicySettings => {
    const s = getSettings();
    return {
      offline: s.offline ?? DEFAULT_POLICY_SETTINGS.offline,
      lanEnabled: s.lanEnabled ?? DEFAULT_POLICY_SETTINGS.lanEnabled,
      agentGrants: s.agentGrants ?? DEFAULT_POLICY_SETTINGS.agentGrants,
      extensionGrants: s.extensionGrants ?? DEFAULT_POLICY_SETTINGS.extensionGrants,
    };
  };
  const predictor = new DefaultPolicy(policySettings);

  let lastCall: AgentStatus['lastCall'] = null;
  const sessionOptions: Partial<SessionOptions> = { systemPrompt: FM1BOX_SYSTEM_PROMPT, includeTools: ['agent.imageToLayout'], ...options.sessionOptions };
  const attachmentsDir = join(dataDir, 'attachments');
  const attachmentMeta = async (ids: string[] | undefined): Promise<TaskAttachment[]> => {
    const out: TaskAttachment[] = [];
    for (const id of ids ?? []) {
      const a = await service.loadAttachment(id);
      if (!a) fail('not_found', `No attachment with id "${id}".`, { hint: 'Attach the image again (agent.attachImage).' });
      out.push(a.meta);
    }
    return out;
  };

  const sessionDeps = () => ({
    tools: registry,
    store,
    acquireModel: (role: Role, signal: AbortSignal) => router.acquire(role, { signal }),
    toolModeFor,
    routeFamilies: (text: string, views: ToolView[], max: number) => routeForSession(text, views, max, (t, v, m) => routeFamilies(t, v, { max: m })),
    loadImage: async (id: string) => (await service.loadAttachment(id))?.base64 ?? null,
    reportQuirk: (slot: RoleSlot, quirk: 'think_ignored') => {
      const config = configs.get(slot.providerId);
      if (!config || quirk !== 'think_ignored' || config.quirks?.[slot.model]?.thinkIgnored) return;
      config.quirks = { ...config.quirks, [slot.model]: { thinkIgnored: true, serverVersion: probes.get(slot.providerId)?.info.version ?? null, at: new Date().toISOString() } };
      void saveProviders().catch(() => undefined);
    },
    emit: (event: AgentEvent) => {
      if (event.type === 'metrics' && event.scope === 'model') lastCall = { model: event.model, firstTokenMs: event.firstTokenMs, tokensPerSecond: event.tokensPerSecond, totalMs: event.totalMs, at: new Date().toISOString() };
      emit({ kind: 'task', event });
      if (event.type !== 'token') void store.appendEvent(event.taskId, { at: new Date().toISOString(), ...event }).catch(() => undefined);
    },
    getProjectRevision: options.getProjectRevision,
    predictApproval: (tool: string, input: unknown) => {
      const def = registry.get(tool);
      return def ? predictor.evaluate(def, input, 'agent').action : 'allow';
    },
  });

  const session = async (taskId: string): Promise<AgentSession> => {
    if (!SAFE_ID.test(taskId)) fail('invalid_input', `Invalid task id "${taskId}".`);
    let s = sessions.get(taskId);
    if (!s) {
      const loaded = await AgentSession.load(sessionDeps(), taskId, sessionOptions);
      if (!loaded) fail('not_found', `No task with id "${taskId}".`, { hint: 'Call agent.listTasks to see task ids.' });
      s = loaded;
      sessions.set(taskId, s);
    }
    return s;
  };

  // ---- retrieval -----------------------------------------------------------------------------------

  let index: DocIndex | null = null;
  const getIndex = async (): Promise<DocIndex> => {
    if (index) return index;
    const snapshot = await readJson<IndexSnapshot>(files.index).catch(() => null);
    try {
      index = snapshot ? DocIndex.restore(snapshot) : new DocIndex();
    } catch {
      index = new DocIndex(); // unreadable snapshot: rebuilt by the next docs.index
    }
    return index;
  };
  const saveIndex = async (): Promise<void> => {
    if (!index || !index.dirty) return;
    const snapshot = index.snapshot();
    await queue.run('index', async () => {
      await mkdir(join(dataDir, 'index'), { recursive: true });
      await writeJsonAtomic(files.index, snapshot);
    });
  };

  async function* walk(dir: string, exts: Set<string>, signal?: AbortSignal): AsyncGenerator<string> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (signal?.aborted) return;
      const full = join(dir, e.name);
      if (e.isSymbolicLink()) continue; // never follow links out of an approved root
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) yield* walk(full, exts, signal);
      } else if (e.isFile() && exts.has(extname(e.name).toLowerCase())) {
        yield full;
      }
    }
  }

  // ---- service object ------------------------------------------------------------------------------

  const service: AgentService = {
    ready,
    router,

    listProviders: () => [...configs.values()].map(summary),

    async addProvider(input, signal) {
      await ready;
      let baseUrl: string;
      try {
        baseUrl = normalizeBaseUrl(input.baseUrl);
      } catch (err) {
        fail('invalid_input', `Invalid provider URL "${input.baseUrl}": ${err instanceof Error ? err.message : String(err)}`, { hint: 'Use a full URL such as http://127.0.0.1:11434' });
      }
      let kind: 'ollama' | 'openai-compat';
      if (input.kind === 'auto') {
        const d = await detectServer(baseUrl, options.fetch, { apiKey: input.apiKey, signal }).catch(toFailure);
        if (!d.reachable) fail('offline', `Cannot detect the server type: ${d.reason}`, { hint: 'Start the server, or add the provider with an explicit kind ("ollama" or "openai-compat").', retryable: true });
        if (!d.kind && !d.unauthorized) fail('incompatible', d.reason ?? `${baseUrl} is not a supported model server.`, { hint: 'Supported: Ollama, llama.cpp llama-server, vLLM, or any OpenAI-compatible /v1 API.' });
        kind = d.kind === 'ollama' ? 'ollama' : 'openai-compat';
      } else kind = input.kind;

      let id = input.id ?? slug(`${kind === 'ollama' ? 'ollama' : 'openai'}-${new URL(baseUrl).host}`);
      if (!SAFE_ID.test(id)) fail('invalid_input', `Invalid provider id "${id}" (letters, digits, "-" and "_" only).`);
      if (!input.id) { for (let n = 2; configs.has(id); n++) id = `${slug(`${kind === 'ollama' ? 'ollama' : 'openai'}-${new URL(baseUrl).host}`)}-${n}`; }
      else if (configs.has(id)) fail('conflict', `A provider with id "${id}" already exists.`, { hint: 'Remove it first or choose another id.' });

      const config: ProviderConfig = { id, kind, baseUrl, label: input.label };
      let apiKeyPersisted: boolean | null = null;
      if (input.apiKey) {
        if (options.secrets) {
          config.apiKeyRef = `agent.provider.${id}.apiKey`;
          await options.secrets.set(config.apiKeyRef, input.apiKey);
          apiKeyPersisted = true;
        } else {
          memoryKeys.set(id, input.apiKey);
          apiKeyPersisted = false; // reported to the caller: the key is lost when the app exits
        }
      }
      configs.set(id, config);
      providers.set(id, buildProvider(config, input.apiKey));
      await saveProviders();
      await probe(id, signal).catch((err) => { if (err instanceof ProviderError && err.code === 'cancelled') throw err; });
      emit({ kind: 'providers', providers: service.listProviders() });
      return { ...summary(config), apiKeyPersisted };
    },

    async removeProvider(id) {
      await ready;
      const config = configs.get(id);
      if (!config) return { removed: false, clearedRoles: [] };
      const using = [...sessions.values()].filter((s) => s.running && s.task.model?.providerId === id);
      if (using.length) fail('in_use', `Provider "${id}" is used by ${using.length} running task(s).`, { hint: 'Pause or cancel those tasks first (agent.listTasks).' });
      const clearedRoles: Role[] = [];
      for (const role of ROLES) if (router.getRole(role)?.providerId === id) { router.setRole(role, null); clearedRoles.push(role); }
      if (config.apiKeyRef && options.secrets) await options.secrets.delete(config.apiKeyRef).catch(() => undefined);
      memoryKeys.delete(id);
      configs.delete(id);
      providers.delete(id);
      probes.delete(id);
      await saveProviders();
      if (clearedRoles.length) await saveRoles();
      emit({ kind: 'providers', providers: service.listProviders() });
      return { removed: true, clearedRoles };
    },

    async probeProvider(id, signal) {
      await ready;
      const info = await probe(id, signal);
      emit({ kind: 'providers', providers: service.listProviders() });
      return info;
    },

    async listModels(id, opts = {}) {
      await ready;
      need(id);
      let cached = probes.get(id)?.info;
      if (!cached || opts.refresh || cached.state !== 'reachable') cached = await probe(id, opts.signal);
      if (cached.state !== 'reachable') throw new ProviderError(cached.state === 'unauthorized' ? 'unauthorized' : cached.state === 'offline' ? 'offline' : 'incompatible', cached.reason ?? `Provider "${id}" is ${cached.state}.`, { hint: 'Run agent.probeProvider for details.' });
      return cached.models;
    },

    async pullModel(id, model, opts = {}) {
      await ready;
      const { provider } = need(id);
      if (!(provider instanceof OllamaProvider)) fail('unsupported', `Provider "${id}" (${provider.kind}) cannot download models; only Ollama has a pull API.`, { hint: 'Download the model with that server\'s own tooling.' });
      const key = `${id}\u0000${model}`;
      if (pulls.get(key)?.status === 'running') fail('in_progress', `"${model}" is already being pulled on "${id}".`, { hint: 'Wait for it to finish or cancel that call.' });
      const now = new Date().toISOString();
      const record: PullRecord = { providerId: id, model, status: 'running', completedBytes: 0, totalBytes: 0, startedAt: now, updatedAt: now };
      pulls.set(key, record);
      await savePulls();
      let resumedFromBytes = -1;
      let lastSave = 0;
      try {
        const result = await provider.pull(model, {
          signal: opts.signal,
          onProgress: (p) => {
            if (resumedFromBytes < 0 && p.totalBytes > 0) resumedFromBytes = p.completedBytes;
            record.completedBytes = p.completedBytes;
            record.totalBytes = p.totalBytes;
            record.updatedAt = new Date().toISOString();
            opts.onProgress?.(p);
            emit({ kind: 'pull', providerId: id, model, status: 'running', progress: p });
            if (Date.now() - lastSave > 5000) { lastSave = Date.now(); void savePulls().catch(() => undefined); }
          },
        });
        record.status = 'done';
        record.completedBytes = record.totalBytes = result.totalBytes;
        emit({ kind: 'pull', providerId: id, model, status: 'done' });
        probes.delete(id); // the model list changed
        return { model, totalBytes: result.totalBytes, resumedFromBytes: Math.max(0, resumedFromBytes) };
      } catch (err) {
        const cancelled = err instanceof ProviderError && err.code === 'cancelled';
        record.status = cancelled ? 'cancelled' : 'failed';
        record.error = err instanceof Error ? err.message : String(err);
        emit({ kind: 'pull', providerId: id, model, status: record.status, error: record.error });
        throw err;
      } finally {
        record.updatedAt = new Date().toISOString();
        await savePulls().catch(() => undefined);
      }
    },

    async importGguf(id, path, model, opts = {}) {
      await ready;
      const { provider } = need(id);
      if (!(provider instanceof OllamaProvider)) fail('unsupported', `Provider "${id}" (${provider.kind}) has no model import API; only Ollama supports GGUF import.`, { hint: 'Start llama-server / vLLM with the model file directly.' });
      const file = resolve(path);
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) fail('not_found', `No file at ${file}.`, { hint: 'Pick an existing .gguf file.' });
      const fh = await open(file, 'r');
      try {
        const magic = Buffer.alloc(4);
        await fh.read(magic, 0, 4, 0);
        if (magic.toString('latin1') !== 'GGUF') fail('invalid_input', `${basename(file)} is not a GGUF file (bad magic).`, { hint: 'Ollama does not quantize or convert on import; provide a .gguf model file.' });
      } finally {
        await fh.close();
      }
      const hash = createHash('sha256');
      let read = 0;
      await new Promise<void>((resolvePromise, reject) => {
        const stream = createReadStream(file, { highWaterMark: 4 * 1024 * 1024 });
        const onAbort = () => stream.destroy(new ProviderError('cancelled', 'The import was cancelled.'));
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        stream.on('data', (chunk) => {
          hash.update(chunk);
          read += chunk.length;
          opts.onProgress?.(0.4 * (read / info.size), 'hashing');
        });
        stream.on('error', (err) => { opts.signal?.removeEventListener('abort', onAbort); reject(err); });
        stream.on('end', () => { opts.signal?.removeEventListener('abort', onAbort); resolvePromise(); });
      });
      const digest = `sha256:${hash.digest('hex')}`;
      let uploaded = false;
      if (!(await provider.hasBlob(digest, { signal: opts.signal }))) {
        opts.onProgress?.(0.4, 'uploading');
        await provider.uploadBlob(digest, await openAsBlob(file), { signal: opts.signal });
        uploaded = true;
      }
      opts.onProgress?.(0.9, 'creating model');
      await provider.createFromBlobs(model, { [basename(file)]: digest }, { signal: opts.signal, onStatus: (s) => opts.onProgress?.(0.95, s) });
      probes.delete(id);
      opts.onProgress?.(1, 'done');
      return { model, digest, bytes: info.size, uploaded };
    },

    async setRole(role, slot, signal) {
      await ready;
      const warnings: string[] = [];
      if (!slot) {
        router.setRole(role, null);
        await saveRoles();
        emit({ kind: 'roles', roles: router.roles() });
        return { role, slot: null, warnings };
      }
      need(slot.providerId);
      const info = await modelInfo(slot.providerId, slot.model, signal).catch((err) => {
        if (err instanceof ProviderError && err.code === 'cancelled') throw err;
        warnings.push(`The provider could not be probed (${err instanceof Error ? err.message : String(err)}); the model was not validated.`);
        return undefined;
      });
      const state = probes.get(slot.providerId)?.info;
      if (state && state.state !== 'reachable') warnings.push(`Provider "${slot.providerId}" is ${state.state}: ${state.reason ?? 'no detail'}. The model was not validated.`);
      else if (!info && !warnings.length) fail('model_not_found', `Model "${slot.model}" is not present on provider "${slot.providerId}".`, { hint: 'Pull it first (agent.pullModel) or pick one from agent.listModels.' });
      if (info) {
        const caps = info.capabilities;
        if (role === 'embedding' && caps.embedding === false) fail('capability_mismatch', `"${slot.model}" is not an embedding model.`, { hint: 'Choose a model with the "embedding" capability (e.g. nomic-embed-text).' });
        if (role !== 'embedding' && caps.embedding === true) fail('capability_mismatch', `"${slot.model}" is an embedding model and cannot serve the ${role} role.`, { hint: 'Choose a chat model.' });
        if (role === 'vision' && caps.vision === false) fail('capability_mismatch', `"${slot.model}" does not report the "vision" capability.`, { hint: 'Choose a vision model, or run agent.verifyModel to test it.' });
        if (role === 'vision' && caps.vision === null) warnings.push('Vision support is unknown for this model; run agent.verifyModel (checks: ["vision"]) to test it.');
        if ((role === 'coding' || role === 'planning') && caps.tools === false) warnings.push('This model has no native tool calling; the harness will use validated structured output instead.');
        if ((role === 'coding' || role === 'planning') && caps.tools === null) warnings.push('Tool-calling support is unknown; it will be tested live on first use (or run agent.verifyModel).');
        if (info.remote) warnings.push('This is a cloud-hosted model: prompts leave this machine and it does not work offline.');
      }
      const max = info?.contextLength ?? null;
      let contextLimit = slot.contextLimit ?? Math.min(max ?? 8192, 8192);
      if (max && contextLimit > max) { warnings.push(`contextLimit ${contextLimit} exceeds the model maximum ${max}; using ${max}.`); contextLimit = max; }
      const full: RoleSlot = { providerId: slot.providerId, model: slot.model, contextLimit, options: { ...slot.options }, ...(slot.think !== undefined ? { think: slot.think } : {}) };
      router.setRole(role, full);
      await saveRoles();
      emit({ kind: 'roles', roles: router.roles() });
      return { role, slot: full, warnings };
    },

    async unloadModel(providerId, model) {
      await ready;
      need(providerId);
      await router.unload(providerId, model);
    },

    async benchmark(target, opts = {}) {
      await ready;
      need(target.providerId);
      const result = await router.benchmark(target, { runs: opts.runs, signal: opts.signal });
      await appendFile(files.benchmarks, `${JSON.stringify(result)}\n`, 'utf8').catch(() => undefined);
      return result;
    },

    async verifyModel(providerId, model, checks, signal) {
      await ready;
      const { config, provider } = need(providerId);
      const out: CapabilityCheck[] = [];
      for (const check of checks) {
        const r = check === 'tools' ? await provider.verifyToolCalling(model, { signal }) : await provider.verifyVision(model, { signal });
        out.push(r);
        config.verified = { ...config.verified, [model]: { ...config.verified?.[model], [check]: { ok: r.ok, detail: r.detail, at: new Date().toISOString() } } };
      }
      await saveProviders();
      return out;
    },

    async startTask(input) {
      await ready;
      const role = input.role ?? 'coding';
      try {
        router.resolve(role);
      } catch (err) {
        toFailure(err);
      }
      const attachments = await attachmentMeta(input.attachments);
      const s = AgentSession.create(sessionDeps(), { goal: input.goal, plan: input.plan, role, attachments }, sessionOptions);
      sessions.set(s.task.id, s);
      await store.save(s.task);
      void s.start();
      return s.task;
    },

    async sendMessage(taskId, text, attachmentIds) {
      const s = await session(taskId);
      const attachments = await attachmentMeta(attachmentIds);
      try {
        return await s.send(text, attachments);
      } catch (err) {
        fail('task_closed', err instanceof Error ? err.message : String(err), { hint: 'Start a new task with agent.startTask.' });
      }
    },

    async pauseTask(taskId) {
      const s = await session(taskId);
      await s.pause();
      return s.task;
    },

    async resumeTask(taskId) {
      const s = await session(taskId);
      if (s.task.status === 'done' || s.task.status === 'failed') fail('task_closed', `Task ${taskId} has already ended (${s.task.status}).`, { hint: 'Send a follow-up with agent.sendMessage (done tasks) or start a new task.' });
      void s.resume();
      return s.task;
    },

    async cancelTask(taskId) {
      const s = await session(taskId);
      await s.cancel();
      return s.task;
    },

    async getTask(taskId) {
      if (!SAFE_ID.test(taskId)) return null;
      return sessions.get(taskId)?.task ?? (await store.load(taskId));
    },

    getEvidence: (taskId, evidenceId) => store.loadEvidence(taskId, evidenceId),

    peekTask(taskId) {
      if (!SAFE_ID.test(taskId)) return null;
      const live = sessions.get(taskId)?.task;
      if (live) return { role: live.role, status: live.status };
      const disk = readJsonSync<TaskRecord | null>(join(dataDir, 'tasks', taskId, 'task.json'), null);
      return disk ? { role: disk.role, status: disk.status } : null;
    },

    async attachImage(input) {
      const data = input.dataBase64.replace(/^data:[^;,]+;base64,/, '');
      if (data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 8) fail('too_large', `The image is larger than ${Math.round(MAX_IMAGE_BYTES / 1e6)} MB.`, { hint: 'Crop or downscale it; a screen reference does not need more.' });
      const bytes = Buffer.from(data, 'base64');
      const info = inspectImage(bytes);
      if (!info) fail('unsupported_image', 'Only PNG and JPEG images can be attached (identified by content, not by file name).', { hint: 'Convert the image to PNG or JPEG.' });
      if (bytes.length > MAX_IMAGE_BYTES) fail('too_large', `The image is larger than ${Math.round(MAX_IMAGE_BYTES / 1e6)} MB.`, { hint: 'Crop or downscale it.' });
      const id = `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const name = (input.name ?? 'image').replace(/[^\w .()-]+/g, '_').slice(0, 60) || 'image';
      const meta: TaskAttachment = { id, name, mime: info.mime, width: info.width, height: info.height };
      await mkdir(attachmentsDir, { recursive: true });
      await writeFile(join(attachmentsDir, `${id}.${info.mime === 'image/png' ? 'png' : 'jpg'}`), bytes);
      await writeJsonAtomic(join(attachmentsDir, `${id}.json`), meta);
      return { ...meta, bytes: bytes.length };
    },

    async loadAttachment(id) {
      if (!SAFE_ID.test(id)) return null;
      const meta = await readJson<TaskAttachment>(join(attachmentsDir, `${id}.json`)).catch(() => null);
      if (!meta) return null;
      const bytes = await readFile(join(attachmentsDir, `${id}.${meta.mime === 'image/png' ? 'png' : 'jpg'}`)).catch(() => null);
      return bytes ? { meta, base64: bytes.toString('base64') } : null;
    },

    status() {
      const roles: AgentStatus['roles'] = {};
      for (const role of ROLES) {
        const slot = router.getRole(role);
        if (slot) roles[role] = { providerId: slot.providerId, model: slot.model, state: probes.get(slot.providerId)?.info.state ?? 'unknown' };
      }
      const coding = roles.coding;
      return {
        model: coding?.model ?? null, provider: coding?.providerId ?? null, state: coding ? coding.state : 'unset', roles, lastCall,
        runningTasks: [...sessions.values()].filter((x) => x.running).length,
      };
    },

    async imageToLayout(input, ctx) {
      await ready;
      const t0 = performance.now();
      const slot = router.getRole('vision');
      const how = 'List candidates with agent.listModels {capability:"vision"} and assign one with agent.setRole {role:"vision", providerId, model} (for example qwen3.5:4b-q4_K_M). A reference image is never embedded as an image widget.';
      if (!slot) fail('no_vision_model', 'No vision-capable model is assigned, so the image cannot be turned into editable widgets.', { hint: how });
      const info = await modelInfo(slot.providerId, slot.model, ctx.signal).catch(() => undefined);
      if (info?.capabilities.vision === false) fail('no_vision_model', `The model assigned to the vision role ("${slot.model}") cannot read images.`, { hint: how });
      const apply = input.apply ?? true;
      // Checked BEFORE the (slow) vision call, so a missing canvas tool does not waste an inference.
      if (apply && !registry.has('screen.fromLayoutSpec')) {
        fail('tool_unavailable', 'The canvas tool screen.fromLayoutSpec is not registered, so the layout cannot be turned into a screen yet.', { hint: 'Call again with apply:false to get the validated layout spec, or enable the screen editor package.' });
      }
      let base64 = input.imageBase64?.replace(/^data:[^;,]+;base64,/, '');
      if (input.attachmentId) {
        const a = await service.loadAttachment(input.attachmentId);
        if (!a) fail('not_found', `No attachment with id "${input.attachmentId}".`, { hint: 'Use an id from ATTACHED IMAGES, or attach the image again.' });
        base64 = a.base64;
      }
      if (!base64) fail('invalid_input', 'Give attachmentId or imageBase64.', { hint: 'Attach an image first (agent.attachImage) and pass its id.' });
      const bytes = Buffer.from(base64, 'base64');
      if (!inspectImage(bytes)) fail('unsupported_image', 'Only PNG and JPEG images are supported.', { hint: 'Convert the image to PNG or JPEG.' });
      if (bytes.length > MAX_IMAGE_BYTES) fail('too_large', `The image is larger than ${Math.round(MAX_IMAGE_BYTES / 1e6)} MB.`, { hint: 'Crop or downscale it.' });

      const lease = await router.acquire('vision', { signal: ctx.signal });
      let layout: ImageLayout;
      let repairs: number;
      try {
        ({ layout, repairs } = await extractLayoutFromImage({
          provider: lease.provider, model: lease.slot.model, imageBase64: base64, hint: input.hint, signal: ctx.signal,
          options: { num_ctx: lease.slot.contextLimit, ...lease.slot.options }, think: lease.slot.think ?? false, keepAliveSec: lease.keepAliveSec,
          onMetrics: (m) => { lastCall = { model: lease.slot.model, firstTokenMs: m.firstTokenMs, tokensPerSecond: m.tokensPerSecond, totalMs: m.totalMs, at: new Date().toISOString() }; },
        }));
      } catch (err) {
        if (err instanceof LayoutExtractionError) fail(err.code, err.message, { hint: 'Try a sharper or larger image, add a hint describing the screen, or assign a stronger vision model. Nothing was changed.', details: { lastReply: err.lastReply } });
        throw err;
      } finally {
        lease.release();
      }
      if (input.name) layout.name = input.name.slice(0, 64);
      const spec = toCanvasLayoutSpec(layout);
      const types: Record<string, number> = {};
      for (const w of layout.widgets) types[w.type] = (types[w.type] ?? 0) + 1;
      const base = { model: lease.slot.model, widgets: layout.widgets.length, types, repairs, bindings: suggestedBindings(layout) };
      if (!apply) return { applied: false, ...base, spec, layout, ms: Math.round(performance.now() - t0) };
      const made = await registry.invoke('screen.fromLayoutSpec', { spec, ...(input.screenId ? { screenId: input.screenId } : {}), ...(layout.name ? { name: layout.name } : {}) }, { source: ctx.source, signal: ctx.signal, taskId: ctx.taskId });
      if (!made.ok) fail(made.error.code, `The layout was extracted (${layout.widgets.length} widgets) but the screen could not be created: ${made.error.message}`, { hint: made.error.hint ?? 'Call again with apply:false to inspect the layout spec.', details: { spec } });
      return { applied: true, ...base, screen: made.data, ms: Math.round(performance.now() - t0) };
    },

    async proposePatch(request, signal) {
      await ready;
      const lease = await router.acquire('coding', { signal });
      try {
        return await proposePatchWithModel({
          request, signal,
          chat: async (req, sig) => (await lease.provider.chat({
            model: lease.slot.model, messages: req.messages, format: req.format, think: lease.slot.think ?? false, keepAliveSec: lease.keepAliveSec,
            options: { num_ctx: lease.slot.contextLimit, temperature: 0, num_predict: 600, ...lease.slot.options },
          }, { signal: sig })).message.content,
        });
      } finally {
        lease.release();
      }
    },

    async listTasks() {
      const disk = await store.list();
      const byId = new Map(disk.map((t) => [t.id, t] as const));
      for (const s of sessions.values()) byId.set(s.task.id, s.task);
      return [...byId.values()]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((t): TaskSummary => ({
          id: t.id, goal: t.goal.length > 120 ? `${t.goal.slice(0, 119)}…` : t.goal, status: t.status,
          interrupted: (t.status === 'running' || t.status === 'waiting_approval') && !sessions.get(t.id)?.running,
          steps: { done: t.plan.filter((p) => p.status === 'done').length, total: t.plan.length },
          updatedAt: t.updatedAt, blocker: t.blocker?.reason ?? null,
        }));
    },

    async waitForTask(taskId) {
      const s = sessions.get(taskId);
      if (!s) return store.load(taskId);
      while (s.running) await s.start();
      return s.task;
    },

    async searchDocs(query, opts = {}) {
      const idx = await getIndex();
      const t0 = performance.now();
      const embedSlot = router.getRole('embedding');
      const wantRerank = opts.rerank ?? false;
      if (wantRerank && !embedSlot) fail('role_unset', 'Reranking needs an embedding model, and none is assigned.', { hint: 'Assign one with agent.setRole (role: "embedding"), or search with rerank: false.' });
      if (wantRerank && embedSlot) {
        try {
          const hits = await idx.searchReranked(query, {
            k: opts.k, scope: opts.scope, model: `${embedSlot.providerId}/${embedSlot.model}`,
            embed: async (texts) => {
              const lease = await router.acquire('embedding');
              try { return await lease.provider.embed(lease.slot.model, texts); } finally { lease.release(); }
            },
          });
          void saveIndex().catch(() => undefined);
          return { hits, reranked: true, rerankError: null, ms: Math.round((performance.now() - t0) * 10) / 10 };
        } catch (err) {
          // The lexical result is still correct; the failed rerank is reported, not hidden.
          const hits = idx.search(query, { k: opts.k, scope: opts.scope });
          return { hits, reranked: false, rerankError: err instanceof Error ? err.message : String(err), ms: Math.round((performance.now() - t0) * 10) / 10 };
        }
      }
      const hits = idx.search(query, { k: opts.k, scope: opts.scope });
      return { hits, reranked: false, rerankError: null, ms: Math.round((performance.now() - t0) * 10) / 10 };
    },

    async indexDocs(input, signal) {
      const idx = await getIndex();
      const t0 = performance.now();
      const exts = new Set((input.extensions ?? DEFAULT_DOC_EXTENSIONS).map((e) => (e.startsWith('.') ? e : `.${e}`).toLowerCase()));
      const maxBytes = input.maxFileBytes ?? 512 * 1024;
      const scope = input.scope ?? 'docs';
      let filesSeen = 0;
      let changed = 0;
      let skipped = 0;
      let removed = 0;
      for (const rootRaw of input.roots) {
        const root = resolve(rootRaw);
        const info = await stat(root).catch(() => null);
        if (!info) fail('not_found', `No such path: ${root}`, { hint: 'Pass an existing file or directory.' });
        const seen = new Set<string>();
        const paths = info.isDirectory() ? walk(root, exts, signal) : (async function* () { yield root; })();
        for await (const file of paths) {
          if (signal?.aborted) throw new ProviderError('cancelled', 'Indexing was cancelled.');
          const st = await stat(file).catch(() => null);
          if (!st || st.size > maxBytes) { skipped++; continue; }
          const text = await readFile(file, 'utf8').catch(() => null);
          if (text === null || text.includes('\u0000')) { skipped++; continue; } // unreadable or binary
          filesSeen++;
          seen.add(file);
          if (idx.upsert({ path: file, text, scope, hash: hashText(text) }).changed) changed++;
        }
        // Incremental invalidation: files that disappeared from this root leave the index.
        const prefix = info.isDirectory() ? root + sep : root;
        for (const p of idx.paths(scope)) {
          if ((p === root || p.startsWith(prefix)) && !seen.has(p)) { idx.remove(p); removed++; }
        }
      }
      await saveIndex();
      const stats = idx.stats();
      emit({ kind: 'index', docs: stats.docs, chunks: stats.chunks });
      return { files: filesSeen, changed, removed, skipped, chunks: stats.chunks, ms: Math.round(performance.now() - t0) };
    },

    roleUrl(role) {
      // Read from the persisted configuration, not from provider instances: the answer drives permission
      // gating and must be correct even before `ready` has built the providers.
      const slot = router.getRole(role) ?? (role === 'planning' ? router.getRole('coding') : undefined);
      return slot ? configs.get(slot.providerId)?.baseUrl ?? null : null;
    },
    providerUrl: (id) => configs.get(id)?.baseUrl ?? null,
    docRoots: () => getSettings().docRoots ?? [],

    async dispose() {
      if (disposed) return;
      disposed = true;
      await Promise.all([...sessions.values()].filter((s) => s.running).map((s) => s.pause().catch(() => undefined)));
      router.dispose();
      await saveIndex().catch(() => undefined);
      await queue.idle();
      await store.idle();
    },
  };
  return service;
}

export { registerAgentTools } from './node-tools';
