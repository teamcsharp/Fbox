/** Emulator/DSP worker feeding a bounded shared audio queue. Controls and core replies preserve the existing protocol. */
import { TwinProcessorCore, type WorkletRequest } from './processor.ts';
import { adaptGraphProcessor, type RawGraphProcessor } from './session.ts';
import * as dsp from '@fm1box/instruments/worklet';
import { P, mapPlaybackRing, queuedFrames, writePlayback, playbackTarget, type PlaybackRing } from './playback-ring.ts';

const scope = globalThis as unknown as { postMessage(message: unknown, transfer?: Transferable[]): void; onmessage: ((event: MessageEvent) => void) | null };
const Graph = (dsp as unknown as { GraphProcessor: new (plan: unknown) => RawGraphProcessor }).GraphProcessor;
const waitAsync = (Atomics as unknown as { waitAsync?: (a: Int32Array, index: number, value: number, timeout: number) => { async: boolean; value: Promise<string> | string } }).waitAsync;
let core: TwinProcessorCore | null = null, ring: PlaybackRing | null = null;
let frame = 0, target = 2048, pending = 0, running = false, lastPump = 0, warmedAt = 0, lastGap = 0;
const left = new Float32Array(128), right = new Float32Array(128);
// A task yield services input without the nested setTimeout clamp or waiting for an empty consumer.
const refill = new MessageChannel();
refill.port1.onmessage = pump;

/** Render bounded batches and yield to controls immediately while below target; wait for the consumer's 512-frame low-water wake only when buffered. Adapt stalls up to 186 ms at 44.1 kHz; never emulate on the audio thread. */
function pump(): void {
  if (!core || !ring) return;
  const h = ring.header, now = performance.now();
  if (running && !pending && Atomics.load(h, P.ACK) === Atomics.load(h, P.RESET)) {
    const gap = lastPump ? now - lastPump : 0;
    const misses = Atomics.load(h, P.GAPS);
    if (warmedAt && now - warmedAt > 1000 && (gap > 12 || misses > lastGap)) target = playbackTarget(target,gap,misses>lastGap);
    lastGap = misses;
    while (queuedFrames(ring) < target && performance.now() - now < 12) {
      const began = performance.now();
      core.process(left, right, 128);
      const micros = Math.round((performance.now() - began) * 1000);
      // lastPump excludes this call: previously long JIT/core stalls never informed runway directly.
      if (micros > 12000) target = playbackTarget(target,micros/1000);
      if (micros > Atomics.load(h, P.WORST_US)) Atomics.store(h, P.WORST_US, micros);
      writePlayback(ring, left, right); frame += 128;
    }
    Atomics.store(h, P.TARGET, target);
    if (!Atomics.load(h, P.ENABLED) && queuedFrames(ring) >= target) { Atomics.store(h, P.ENABLED, 1); warmedAt = performance.now(); }
    lastPump = performance.now();
  }
  // Snapshot READ before checking fullness: consumption between the check and wait must wake us.
  if (running && !pending && Atomics.load(h, P.ACK) === Atomics.load(h, P.RESET)) {
    const read = Atomics.load(h, P.READ);
    if (queuedFrames(ring) < target) refill.port2.postMessage(null);
    else {
      const waited = waitAsync?.(h, P.READ, read, 20);
      if (waited?.async) void (waited.value as Promise<string>).then(pump);
      else if (waited) refill.port2.postMessage(null);
      else setTimeout(pump, 1);
    }
  } else setTimeout(pump, 2);
}

/** Boot/reset/shutdown flush old audio through an acknowledged consumer reset; asynchronous initialization is serialized before subsequent control messages. */
async function message(event: MessageEvent): Promise<void> {
  const data = event.data as WorkletRequest & { ring?: SharedArrayBuffer; frame?: number };
  pending++;
  try {
    if (data.type === 'init') {
      ring = mapPlaybackRing(data.ring!); frame = data.frame ?? 0;
      core = new TwinProcessorCore({ sampleRate: 44100, currentFrame: () => frame, now: () => performance.now(), post: (reply, transfer) => scope.postMessage(reply, transfer), createGraphProcessor: plan => adaptGraphProcessor(new Graph(plan)) });
      await core.handleMessage(data); pump();
      return;
    }
    if (!core || !ring) return;
    if (['boot', 'reset', 'restore', 'resume-checkpoint', 'shutdown'].includes(data.type)) {
      Atomics.store(ring.header, P.ENABLED, 0); Atomics.add(ring.header, P.RESET, 1);
      Atomics.store(ring.header, P.GAPS, 0); Atomics.store(ring.header, P.MISSING, 0); Atomics.store(ring.header, P.WORST_US, 0);
      Atomics.store(ring.header, P.RECOVERIES, 0); Atomics.store(ring.header, P.RECOVERING, 0);
      target = 2048; lastPump = 0; warmedAt = 0; lastGap = 0;
    }
    await core.handleMessage(data);
    running = core.hasSession;
  } finally { pending--; }
}
let messages = Promise.resolve();
scope.onmessage = event => { messages = messages.then(() => message(event)).catch(error => scope.postMessage({ type: 'error', code: 'worker_error', message: String(error), fatal: true })); };
