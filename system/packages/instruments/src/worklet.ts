/**
 * @fm1box/instruments/worklet — the minimal surface an AudioWorklet (or any real-time host) needs:
 * the graph VM and the hot-swap host. No zod, no project model, no DOM, no node:.
 *
 * The control thread compiles (compileGraph) and posts the resulting `Plan` (plain JSON) to the worklet,
 * which constructs a GraphProcessor from it and hands it to ProcessorHost.swap().
 */
export { GraphProcessor, ProcessorHost, type Meter, type Tap } from './processor';
export type { Plan } from './compiler';
export { EMPTY_SAMPLE, quantizeSample, SAMPLE_SLOTS, type KernelFn, type SampleRes } from './runtime';
