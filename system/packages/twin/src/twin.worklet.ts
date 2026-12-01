/**
 * AudioWorklet entry: registers the `fm1box-twin` processor. Bundled by Vite through
 * `import url from './twin.worklet.ts?worker&url'` (see assets.ts for why that pattern).
 *
 * The emulator core arrives once as bytes in the `init` message and is compiled here: a compiled
 * WebAssembly.Module does not cross into AudioWorkletGlobalScope.
 */
import { PROCESSOR_NAME, TwinProcessorCore, type WorkletReply, type WorkletRequest } from './processor.ts';
import { projectSimDeps } from './sim-deps.ts';
import type { ProjectSimDeps } from './session.ts';

declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

// AudioWorkletGlobalScope has no performance.now() everywhere: fall back to whole milliseconds (statistics only).
const perf = (globalThis as { performance?: { now?: () => number } }).performance;
const now: () => number = perf && typeof perf.now === 'function' ? () => perf.now!() : () => Date.now();

let simDeps: ProjectSimDeps | undefined;
try { simDeps = projectSimDeps(); } catch { simDeps = undefined; }

class TwinProcessor extends AudioWorkletProcessor {
  private readonly core: TwinProcessorCore;
  constructor(options?: unknown) {
    super(options);
    const port = this.port;
    this.core = new TwinProcessorCore({
      post: (message: WorkletReply, transfer?: Transferable[]) => port.postMessage(message, transfer ?? []),
      now,
      sampleRate,
      currentFrame: () => currentFrame,
      simDeps,
    });
    port.onmessage = (e: MessageEvent) => { void this.core.handleMessage(e.data as WorkletRequest); };
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0];
    if (!out || !out[0]) return true;
    this.core.process(out[0], out[1] ?? null, out[0].length);
    return true;
  }
}

registerProcessor(PROCESSOR_NAME, TwinProcessor);
