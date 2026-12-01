/**
 * Test support only (not exported from the package entry): a provider whose replies are scripted, so the
 * strategy layer and the harness loop can be tested deterministically and offline.
 */
import {
  ProviderError,
  type CapabilityCheck, type ChatMetrics, type ChatOptions, type ChatRequest, type ChatResult, type LoadedModel, type Provider,
  type ProviderInfo, type ToolCall,
} from './types';

/** One scripted model reply: text and/or tool calls, or an error to throw. */
export interface ScriptReply {
  content?: string;
  toolCalls?: ToolCall[];
  doneReason?: string;
  /** Throw this instead of replying. */
  error?: Error;
  /** Reply only after this promise settles (lets a test pause/cancel mid-call). */
  hold?: Promise<void>;
}

/** A fixed reply, or a function that builds the reply from the request and the 0-based call index. */
export type ScriptEntry = ScriptReply | ((req: ChatRequest, callIndex: number) => ScriptReply);

const METRICS: ChatMetrics = { firstTokenMs: 5, totalMs: 20, loadMs: 0, promptTokens: 100, completionTokens: 20, tokensPerSecond: 50 };

/**
 * Offline Provider that answers chat calls from a queue of ScriptEntry (one consumed per call; throws when
 * the queue is empty) and records every request, load and unload for assertions. Metrics are fixed
 * (5 ms first token, 20 ms total); load reports 1234 ms; vision always fails, tool calling always passes.
 */
export class ScriptedProvider implements Provider {
  readonly kind = 'ollama' as const;
  readonly baseUrl = 'http://127.0.0.1:1';
  /** Every chat request received, in order. */
  readonly requests: ChatRequest[] = [];
  readonly unloaded: string[] = [];
  readonly loadedModels: string[] = [];
  embedCalls = 0;

  constructor(readonly id: string, private script: ScriptEntry[], private readonly opts: { embed?: (text: string) => number[] } = {}) {}

  push(...entries: ScriptEntry[]): void {
    this.script.push(...entries);
  }
  get remaining(): number {
    return this.script.length;
  }

  async probe(): Promise<ProviderInfo> {
    return { kind: 'ollama', baseUrl: this.baseUrl, version: 'test', state: 'reachable', reachable: true, compatible: true, reason: null, models: [], latencyMs: 1 };
  }

  async chat(req: ChatRequest, opts: ChatOptions = {}): Promise<ChatResult> {
    this.requests.push(JSON.parse(JSON.stringify(req)) as ChatRequest);
    if (!this.loadedModels.includes(req.model)) this.loadedModels.push(req.model);
    const entry = this.script.shift();
    if (!entry) throw new Error(`ScriptedProvider "${this.id}": no scripted reply left for call #${this.requests.length}`);
    const reply = typeof entry === 'function' ? entry(req, this.requests.length - 1) : entry;
    if (opts.signal?.aborted) throw new ProviderError('cancelled', 'The request was cancelled.');
    if (reply.hold) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(new ProviderError('cancelled', 'The request was cancelled.'));
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        void reply.hold!.then(() => { opts.signal?.removeEventListener('abort', onAbort); resolve(); });
      });
    }
    if (reply.error) throw reply.error;
    if (reply.content) opts.onToken?.(reply.content, 'content');
    return {
      message: { role: 'assistant', content: reply.content ?? '', ...(reply.toolCalls ? { toolCalls: reply.toolCalls } : {}) },
      doneReason: reply.doneReason ?? 'stop',
      metrics: { ...METRICS },
    };
  }

  async embed(_model: string, input: string[]): Promise<number[][]> {
    this.embedCalls++;
    if (!this.opts.embed) throw new ProviderError('unsupported', 'No embedding function scripted.');
    return input.map(this.opts.embed);
  }
  async load(model: string): Promise<{ loadMs: number }> {
    if (!this.loadedModels.includes(model)) this.loadedModels.push(model);
    return { loadMs: 1234 };
  }
  async unload(model: string): Promise<void> {
    this.unloaded.push(model);
    const i = this.loadedModels.indexOf(model);
    if (i >= 0) this.loadedModels.splice(i, 1);
  }
  async loaded(): Promise<LoadedModel[]> {
    return this.loadedModels.map((model) => ({ model, sizeBytes: null, sizeVramBytes: null, contextLength: null, expiresAt: null }));
  }
  async verifyToolCalling(model: string): Promise<CapabilityCheck> {
    return { capability: 'tools', model, ok: true, detail: 'scripted', metrics: null };
  }
  async verifyVision(model: string): Promise<CapabilityCheck> {
    return { capability: 'vision', model, ok: false, detail: 'scripted', metrics: null };
  }
}

/** In-memory TaskStore that keeps the serialized JSON, like the disk store does. */
export class MemoryTaskStore {
  readonly tasks = new Map<string, string>();
  readonly evidence = new Map<string, string>();
  saves = 0;
  async save(task: { id: string }): Promise<void> {
    this.saves++;
    this.tasks.set(task.id, JSON.stringify(task));
  }
  async load(id: string): Promise<any> {
    const raw = this.tasks.get(id);
    return raw ? JSON.parse(raw) : null;
  }
  async saveEvidence(taskId: string, evidenceId: string, data: unknown): Promise<number> {
    const raw = JSON.stringify(data);
    this.evidence.set(`${taskId}/${evidenceId}`, raw);
    return raw.length;
  }
}
