/** Deadline-safe audio consumer: emulation, compilation and display work stay in the worker. */
import { mapPlaybackRing, PlaybackConsumer } from './playback-ring.ts';
declare class AudioWorkletProcessor { constructor(options?: unknown); }
declare function registerProcessor(name: string, ctor: unknown): void;
class BufferedPlayback extends AudioWorkletProcessor {
  private readonly consumer: PlaybackConsumer;
  /** Map the validated main-renderer-owned queue once at node construction. */
  constructor(options: { processorOptions: { ring: SharedArrayBuffer } }) { super(options); this.consumer = new PlaybackConsumer(mapPlaybackRing(options.processorOptions.ring)); }
  /** Consume ready samples with short boundary fades and bounded refill recovery; interrupted output remains counted. */
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const channels = outputs[0];
    if (channels?.[0]) this.consumer.process(channels[0], channels[1] ?? null);
    return true;
  }
}
registerProcessor('fm1box-buffered-playback', BufferedPlayback);
