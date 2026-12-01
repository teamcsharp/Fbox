/**
 * Sandboxed preload: the only surface the renderer gets. No Node APIs, no ipcRenderer passthrough —
 * just the narrow Fm1boxBridge (see @fm1box/editor). Channel names are fixed here.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

const CHANNELS = new Set([
  'project:changed', 'project:opened', 'tool:progress', 'tool:log', 'approval:request', 'agent:event',
  'service:status', 'setup:progress', 'device:event', 'renderer:call', 'log',
]);

declare const __FM1BOX_VERSION__: string;
type Listener = (payload: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

ipcRenderer.on('fm1box:event', (_event: IpcRendererEvent, channel: unknown, payload: unknown) => {
  if (typeof channel !== 'string') return;
  const set = listeners.get(channel);
  if (!set) return;
  for (const l of set) {
    try { l(payload); } catch (err) { console.error(`[fm1box] listener for ${channel} failed`, err); }
  }
});

contextBridge.exposeInMainWorld('fm1box', {
  appVersion: __FM1BOX_VERSION__,
  platform: process.platform,
  arch: process.arch,
  invokeTool: (name: string, input?: unknown, opts?: { callId?: string }) => ipcRenderer.invoke('fm1box:tool:invoke', name, input, opts?.callId),
  cancelTool: (callId: string) => ipcRenderer.invoke('fm1box:tool:cancel', callId),
  listTools: () => ipcRenderer.invoke('fm1box:tool:list'),
  respondApproval: (id: string, approved: boolean) => ipcRenderer.invoke('fm1box:approval:respond', id, approved === true),
  on: (channel: string, listener: Listener) => {
    if (!CHANNELS.has(channel)) throw new Error(`Unknown channel: ${channel}`);
    let set = listeners.get(channel);
    if (!set) { set = new Set(); listeners.set(channel, set); }
    set.add(listener);
    return () => { set!.delete(listener); };
  },
});
