/**
 * HostServices — what the desktop main process hands to every package's `register<Pkg>Tools(registry, host)`.
 * Packages must reach the project, the filesystem and the network only through this object so that
 * policy (workspace scoping, strict offline, LAN mode) is enforced in one place.
 */
import type { ChangeEvent, ChangeSource, Command, Project, ProjectStore } from '@fm1box/project-model';
import type { ToolContext } from './registry';

/** Declared reason for an outgoing request; recorded in the network audit log (it does not change what is allowed). */
export type NetPurpose = 'catalog' | 'download' | 'inference' | 'discovery' | 'update-check' | 'other';

/** Host capabilities injected into every package's tool registration. Errors are thrown as tool failures with the codes noted per member. */
export interface HostServices {
  // ---- project -------------------------------------------------------------------------------
  /** The open project's authoritative store, or null. */
  getStore(): ProjectStore | null;
  /** Like getStore() but fails the tool call with code "no_project" when nothing is open. */
  requireStore(): ProjectStore;
  /** Shorthand for requireStore().project. */
  requireProject(): Project;
  /** Absolute path of the open project directory (fails with "no_project" when nothing is open). */
  requireProjectDir(): string;
  /** Resolve a project-relative path; fails with "path_outside_project" on traversal. */
  resolveInProject(relPath: string): string;
  /**
   * Apply an edit to the open project. Pass the tool context so the change is attributed to the right
   * source (user vs agent). Fails the tool call with "invalid_change" if the result would be invalid.
   */
  apply(command: Command, ctx?: Pick<ToolContext, 'source'> | ChangeSource): ChangeEvent;

  // ---- storage roots ---------------------------------------------------------------------------
  /** Per-user application data directory (settings, caches, logs). Never inside a project. */
  userDataDir: string;
  /** Returns (and creates) a named subdirectory of the app cache, e.g. cacheDir('hub'). */
  cacheDir(name: string): string;
  /** Read-only resources shipped with the app (prebuilt WASM, templates, bundled docs). */
  resourcesDir: string;

  // ---- network ---------------------------------------------------------------------------------
  /**
   * The only permitted way to do HTTP from a package. Enforces strict offline / LAN mode, refuses
   * cloud fallback, and audits destinations. Rejects with an Error whose `.code` is "offline",
   * "lan_disabled" or "destination_not_allowed" when blocked.
   */
  fetch(url: string, init?: RequestInit, opts?: { purpose?: NetPurpose }): Promise<Response>;
/** True while strict offline mode is on (`fetch` then rejects every non-loopback destination with code `offline`). */
  isOffline(): boolean;

  // ---- renderer services ------------------------------------------------------------------------
  /**
   * Ask a renderer-only service (Web MIDI, live audio engine, on-screen device) to do something and wait
   * for its answer. Fails the tool call with "renderer_unavailable" (no window), "renderer_service_unavailable"
   * or "timeout". Services are registered in the renderer with registerRendererService() from @fm1box/editor/ui.
   */
  callRenderer<T = unknown>(service: string, payload?: unknown, opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<T>;

  // ---- events & logging --------------------------------------------------------------------------
  /** Push an event to the renderer (channels are declared in @fm1box/editor BridgeEvents). */
  emit(channel: string, payload: unknown): void;
/** Write a line to the host log; `scope` names the package or subsystem. */
  log(level: 'debug' | 'info' | 'warn' | 'error', scope: string, message: string): void;
}
