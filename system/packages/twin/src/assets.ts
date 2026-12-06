/**
 * URLs of the two files the renderer loads at run time. Renderer-only (Vite asset imports).
 *
 * Worklet bundling — why `?worker&url`:
 *   Vite 8's `vite:worker` plugin (node_modules/vite/dist/node/chunks/node.js, `webWorkerPlugin.load`)
 *   treats `?worker&url` as "bundle this entry as a worker and export the URL of the emitted file":
 *     - build: `bundleWorkerEntry` writes a self-contained chunk (worker.format, default "iife") under
 *       assets/ and the import becomes its same-origin URL — allowed by `script-src 'self'`; no blob:,
 *       no data:, no eval
 *     - dev: the URL is `<file>?worker_file&type=module`, an ES module the dev server transforms on demand
 *   `audioWorklet.addModule(url)` accepts both (an IIFE is a valid module script). The alternatives fail
 *   here: `new URL('./x.worklet.ts', import.meta.url)` only copies the file (TypeScript and its imports
 *   are not compiled unless the expression is `new Worker(new URL(...))`), and `?worker&inline` produces a
 *   blob:/data: URL, which the CSP's script-src does not allow for worklet modules.
 *
 * The emulator core is a plain asset (`?url`): the renderer fetches it (connect-src 'self') and posts the
 * bytes to the worklet once, which compiles it there ('wasm-unsafe-eval').
 */
import workletUrl from './twin.worklet.ts?worker&url';
import wasmUrl from '../assets/fm1_web.wasm?url';
import playbackUrl from './playback.worklet.ts?worker&url';
import renderWorkerUrl from './playback.worker.ts?worker&url';

export const TWIN_WORKLET_URL: string = workletUrl;
export const TWIN_WASM_URL: string = wasmUrl;
export const PLAYBACK_WORKLET_URL: string = playbackUrl;
export const PLAYBACK_WORKER_URL: string = renderWorkerUrl;
