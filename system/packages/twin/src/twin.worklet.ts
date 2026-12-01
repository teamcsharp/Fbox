/**
 * AudioWorklet entry: registers the `fm1box-twin` processor. Bundled by Vite through
 * `import url from './twin.worklet.ts?worker&url'` (see assets.ts for why that pattern).
 *
 * The emulator core arrives once as bytes in the `init` message and is compiled here: a compiled
 * WebAssembly.Module does not cross into AudioWorkletGlobalScope.
 */
import { PROCESSOR_NAME, TwinProcessorCore, type WorkletReply, type WorkletRequest } from './processor.ts';
import { adaptGraphProcessor, type GraphProcessorLike, type RawGraphProcessor } from './session.ts';
// The worklet-safe surface of the instruments package (graph VM only: no zod, no project model).
import * as dsp from '@fm1box/instruments/worklet';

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

const GraphProcessor = (dsp as unknown as { GraphProcessor?: new (plan: unknown) => RawGraphProcessor }).GraphProcessor;
const createGraphProcessor: ((plan: unknown) => GraphProcessorLike) | undefined =
  typeof GraphProcessor === 'function' ? (plan) => adaptGraphProcessor(new GraphProcessor(plan)) : undefined;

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
      createGraphProcessor,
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
