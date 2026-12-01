/**
 * AudioWorklet entry of the hardware capture path: registers `fm1box-capture`. Bundled by Vite through
 * `import url from './capture.worklet.ts?worker&url'` (hardware/assets.ts; the pattern is explained in
 * ../assets.ts) so it is a same-origin script under `script-src 'self'`.
 *
 * processorOptions: { ring: SharedArrayBuffer } (ring.ts layout). process(inputs) copies the device input
 * into the ring and returns. No postMessage, no allocation, no closure creation inside process(). When the
 * input has no channels (source stopped / not yet running) nothing is written, so the UI side sees a stall
 * instead of invented silence.
 */
import { RING, RING_FLAG, attachCaptureRing, ringWrite, type CaptureRing } from './ring.ts';

declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

/** Name the capture node is created with. */
export const CAPTURE_PROCESSOR_NAME = 'fm1box-capture';

class CaptureProcessor extends AudioWorkletProcessor {
  private readonly ring: CaptureRing;
  constructor(options?: { processorOptions?: { ring?: ArrayBufferLike } }) {
    super(options);
    const buffer = options?.processorOptions?.ring;
    if (!buffer) throw new Error('fm1box-capture: processorOptions.ring is required');
    this.ring = attachCaptureRing(buffer);
  }
  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0];
    if (input !== undefined && input.length > 0) ringWrite(this.ring, input, input[0]!.length);
    return (Atomics.load(this.ring.header, RING.FLAGS) & RING_FLAG.CLOSED) === 0;
  }
}

registerProcessor(CAPTURE_PROCESSOR_NAME, CaptureProcessor);
