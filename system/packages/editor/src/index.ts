/**
 * @fm1box/editor — renderer application kit (pure part): the preload bridge contract shared by the main
 * process, the preload script and every UI package.
 */
import type { ChangeEvent, Project } from '@fm1box/project-model';
import type { ApprovalRequest, ToolManifest, ToolResult } from '@fm1box/tools';

/** Events pushed from the main process to the renderer. */
export interface BridgeEvents {
  /** The authoritative project changed. `origin` is the clientSeq of the renderer edit that caused it, if any. */
  'project:changed': { event: ChangeEvent; origin?: string };
  /** A different project (or none) is now open. */
  'project:opened': { project: Project | null; revision: number; path: string | null };
  'tool:progress': { callId: string; tool: string; fraction: number; message?: string };
  'tool:log': { callId: string; tool: string; message: string; data?: unknown };
  /** The operator must approve or deny a tool call. Answer with bridge.respondApproval(id, approved). */
  'approval:request': { id: string; request: ApprovalRequest };
  /** Agent harness stream: tokens, tool calls, plan updates, task state. Payload defined by @fm1box/agent. */
  'agent:event': unknown;
  /** Managed service state (ollama, emulator, build worker ...). Payload defined by @fm1box/runtime. */
  'service:status': unknown;
  /** Setup wizard / provisioning progress. Payload defined by @fm1box/runtime. */
  'setup:progress': unknown;
  /** Device hot-plug and bridge status. Payload defined by @fm1box/bridge. */
  'device:event': unknown;
  /** Main asks a renderer-only service (Web MIDI, live audio, device view) to do something. See renderer-services.ts. */
  'renderer:call': { id: string; service: string; payload: unknown };
  /** Generic application log line. */
  log: { level: 'debug' | 'info' | 'warn' | 'error'; scope: string; message: string; at: string };
}

/** Name of a main → renderer push channel. */
export type BridgeChannel = keyof BridgeEvents;

/** Authoritative project state as returned by the `project.get` tool (used to (re)seed the renderer mirror). */
export interface ProjectSnapshot {
  /** null when no project is open. */
  project: Project | null;
  /** Monotonic edit counter of the main-process store (bumps on apply, undo and redo). */
  revision: number;
  /** Working directory (temporary scratch directory until explicit Save), or null when closed. */
  path: string | null;
  /** True until explicit Save promotes this working copy into the workspace. */
  temporary?: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

/** The only API exposed to the sandboxed renderer (window.fm1box). Everything else is a tool call. */
export interface Fm1boxBridge {
  readonly appVersion: string;
  readonly platform: string;
  readonly arch: string;
  /** Invoke a registered tool as the local operator (source "user"). Never rejects; errors are in the result. */
  invokeTool<T = unknown>(name: string, input?: unknown, opts?: { callId?: string }): Promise<ToolResult<T>>;
  cancelTool(callId: string): Promise<void>;
  listTools(): Promise<ToolManifest[]>;
  respondApproval(id: string, approved: boolean): Promise<void>;
  on<C extends BridgeChannel>(channel: C, listener: (payload: BridgeEvents[C]) => void): () => void;
}

export * from './changelog';

/**
 * Every main → renderer push channel, as a runtime list (keep in sync with {@link BridgeEvents}). All
 * channels travel over the single `fm1box:event` IPC message; this list is informational, not a filter.
 */
export const BRIDGE_CHANNELS: readonly BridgeChannel[] = [
  'project:changed', 'project:opened', 'tool:progress', 'tool:log', 'approval:request', 'agent:event',
  'service:status', 'setup:progress', 'device:event', 'renderer:call', 'log',
];
