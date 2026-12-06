/**
 * Anatomy worker (worker_threads entry). All heavy analysis and every query that touches analysis data runs
 * here, so the Electron main thread never blocks on it. Messages: { id, method, args } → { id, ok, result | error },
 * with { id, progress } in between. Cancellation is a shared flag (the analysis is synchronous and checks it
 * between phases); a worker that does not stop is terminated by the service.
 *
 * This file and everything it imports use erasable TypeScript only (no enums, parameter properties or
 * namespaces) and explicit `.ts` import specifiers, so plain Node can run it without a bundler.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { AnatomyEngine, EngineError } from './engine.ts';
import type { AnalyzeOptions } from './engine.ts';
import type { AnalysisTarget } from './model.ts';

interface Request { id: number; method: string; args: unknown[] }

const cfg = workerData as { cacheDir: string; wasmPath: string | null; cancel: SharedArrayBuffer };
const cancel = new Int32Array(cfg.cancel);
const engine = new AnatomyEngine({ cacheDir: cfg.cacheDir, wasmPath: cfg.wasmPath });

const QUERIES = new Set(['list', 'resolveKey', 'summary', 'entities', 'allEntities', 'systemGraph', 'entity', 'search', 'chunks', 'files', 'sourceRead', 'callGraph', 'functions', 'strings', 'assets', 'regions', 'disassemble', 'compare', 'observe', 'drop', 'widgets', 'uiElements', 'assetPreview']);

parentPort!.on('message', (msg: Request) => {
  const { id, method, args } = msg;
  try {
    let result: unknown;
    if (method === 'analyze') {
      const [target, opts] = args as [AnalysisTarget, Omit<AnalyzeOptions, 'onProgress' | 'cancelled'>];
      let last = 0;
      result = engine.analyze(target, {
        ...opts,
        cancelled: () => Atomics.load(cancel, 0) === id,
        onProgress: (fraction, message) => { const now = Date.now(); if (now - last > 80 || fraction >= 1) { last = now; parentPort!.postMessage({ id, progress: { fraction, message } }); } },
      });
    } else if (method === 'ping') result = { ok: true, wasm: !!cfg.wasmPath };
    else if (QUERIES.has(method)) result = (engine as unknown as Record<string, (...a: unknown[]) => unknown>)[method]!(...args);
    else throw new EngineError('unknown_method', `Unknown worker method "${method}".`);
    parentPort!.postMessage({ id, ok: true, result });
  } catch (err) {
    const e = err as { code?: unknown; message?: unknown; hint?: unknown };
    parentPort!.postMessage({ id, ok: false, error: { code: typeof e.code === 'string' ? e.code : 'analysis_error', message: typeof e.message === 'string' ? e.message : String(err), hint: typeof e.hint === 'string' ? e.hint : undefined } });
  }
});
