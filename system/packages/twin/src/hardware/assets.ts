/**
 * URL of the capture worklet bundle. Renderer-only (a Vite asset import). Same `?worker&url` pattern as the
 * Twin's own worklet (see ../assets.ts): a self-contained same-origin chunk, allowed by `script-src 'self'`,
 * with no blob:, data: or eval.
 */
import captureWorkletUrl from './capture.worklet.ts?worker&url';

/** Same-origin URL to pass to `audioWorklet.addModule()`. */
export const CAPTURE_WORKLET_URL: string = captureWorkletUrl;
