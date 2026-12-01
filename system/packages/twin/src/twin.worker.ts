/**
 * Node worker_threads entry of the headless Twin: a message loop around HeadlessTwin so emulation never
 * blocks the Electron main process. The packaged app loads this file as a bundle
 * (`import workerPath from '@fm1box/twin/worker?modulePath'`); tests and unbundled dev runs load it from
 * source through dev-loader.mjs (see node.ts `spawnTwinWorker`).
 *
 * Protocol: { id, method, args } -> { id, ok: true, result } | { id, ok: false, error: { code, message, tier? } }.
 * Typed arrays in results are transferred, not copied.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { HeadlessTwin } from './headless.ts';
import { resampleWindowedSinc } from './hardware/align.ts';
import { runHil } from './hardware/hil.ts';

export interface WorkerCall { id: number; method: string; args: unknown[] }
export interface WorkerData { wasm: Uint8Array | null }

const data = (workerData ?? { wasm: null }) as WorkerData;

const twin = new HeadlessTwin({
  wasm: data.wasm,
  now: () => performance.now(),
  memory: () => { const m = process.memoryUsage(); return { rss: m.rss, heapUsed: m.heapUsed }; },
  loadSimDeps: async () => (await import('./sim-deps.ts')).projectSimDeps(),
});

function collectTransfers(value: unknown, out: ArrayBuffer[], depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 4) return;
  if (ArrayBuffer.isView(value)) {
    const v = value as ArrayBufferView;
    // only whole, unshared buffers: a view into a larger buffer must be copied
    if (v.buffer instanceof ArrayBuffer && v.byteOffset === 0 && v.byteLength === v.buffer.byteLength && !out.includes(v.buffer)) out.push(v.buffer);
    return;
  }
  if (Array.isArray(value)) { for (const v of value) collectTransfers(v, out, depth + 1); return; }
  for (const v of Object.values(value as Record<string, unknown>)) collectTransfers(v, out, depth + 1);
}

const METHODS = new Set(['availability', 'open', 'close', 'list', 'status', 'input', 'screenshot', 'renderAudio', 'snapshotSave', 'snapshotRestore', 'reset', 'audition', 'compat', 'bench']);

/** Pure analysis jobs that run here so the Electron main process never blocks on them. */
const ANALYSIS: Record<string, (...a: unknown[]) => unknown> = {
  hil: (input) => runHil(input as Parameters<typeof runHil>[0]),
  resample: (input) => {
    const { l, r, ratio } = input as { l: Float32Array; r: Float32Array | null; ratio: number };
    return { l: resampleWindowedSinc(l, ratio), r: r ? resampleWindowedSinc(r, ratio) : null };
  },
};

parentPort?.on('message', async (call: WorkerCall) => {
  try {
    const analysis = ANALYSIS[call.method];
    if (!analysis && !METHODS.has(call.method)) throw Object.assign(new Error(`Unknown Twin worker method "${call.method}"`), { code: 'unknown_method' });
    const fn = analysis ?? (twin as unknown as Record<string, (...a: unknown[]) => unknown>)[call.method]!;
    const result = await fn.apply(twin, call.args);
    const transfer: ArrayBuffer[] = [];
    collectTransfers(result, transfer);
    parentPort!.postMessage({ id: call.id, ok: true, result }, transfer);
  } catch (err) {
    const e = err as { code?: string; message?: string; tier?: string };
    parentPort!.postMessage({ id: call.id, ok: false, error: { code: e?.code ?? 'twin_error', message: e?.message ?? String(err), tier: e?.tier } });
  }
});
parentPort?.postMessage({ ready: true });
