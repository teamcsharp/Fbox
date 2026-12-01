/**
 * Renderer services: capabilities that only exist in the renderer (Web MIDI, Web Audio, on-screen
 * device views) exposed to main-process tools — and therefore to the agent — through a request/response
 * channel. Main calls `host.callRenderer(service, payload)`; the renderer handler registered here runs
 * and its result (or error) is returned to the tool.
 */
import type { Fm1boxBridge } from './index';

/**
 * Handles one `renderer:call`. Its (awaited) return value is sent back as the tool data; a thrown error's
 * `code` / `message` / `hint` become the tool error (code defaults to `renderer_service_error`). The
 * payload comes from a main-process tool (possibly agent-initiated): validate it.
 */
export type RendererServiceHandler = (payload: unknown) => unknown | Promise<unknown>;

const services = new Map<string, RendererServiceHandler>();
let attached = false;

/** Register a handler, e.g. registerRendererService('twin.audition', async (p) => …). */
export function registerRendererService(name: string, handler: RendererServiceHandler): void {
  services.set(name, handler);
}
/** Names of the registered renderer services, sorted. A call to an unregistered name fails with `renderer_service_unavailable`. */
export function listRendererServices(): string[] {
  return [...services.keys()].sort();
}

/** Called once by the app shell after the bridge is available. */
export function attachRendererServices(bridge: Fm1boxBridge): void {
  if (attached) return;
  attached = true;
  bridge.on('renderer:call', ({ id, service, payload }) => {
    const handler = services.get(service);
    const reply = (ok: boolean, data?: unknown, error?: { code: string; message: string; hint?: string }) =>
      void bridge.invokeTool('renderer.reply', { id, ok, data, error });
    if (!handler) {
      reply(false, undefined, { code: 'renderer_service_unavailable', message: `Renderer service "${service}" is not registered`, hint: 'The panel that provides it may not be loaded.' });
      return;
    }
    Promise.resolve()
      .then(() => handler(payload))
      .then((data) => reply(true, data))
      .catch((err: unknown) => {
        const e = err as { code?: string; message?: string; hint?: string };
        reply(false, undefined, { code: e?.code ?? 'renderer_service_error', message: e?.message ?? String(err), hint: e?.hint });
      });
  });
}
