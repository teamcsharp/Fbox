/**
 * @fm1box/editor/ui — renderer application kit (React part).
 *
 * UI packages import everything they need to talk to the app from here:
 *   - useProject()/useProjectSelector(): the mirrored authoritative project (re-renders on change)
 *   - applyCommand(): optimistic local apply (same frame) + authoritative apply in the main process
 *   - invokeTool()/useTool(): call any registered tool
 *   - useSelection: shared selection state (screen, widgets, graph, nodes, instrument)
 *   - registerPanel()/listPanels(): contribute dockable panels to the workspace
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { create } from 'zustand';
import { ProjectStore, type Command, type Project } from '@fm1box/project-model';
import type { ToolResult } from '@fm1box/tools';
import type { BridgeChannel, BridgeEvents, Fm1boxBridge, ProjectSnapshot } from './index';
import { attachRendererServices } from './renderer-services';

export { registerRendererService, listRendererServices, type RendererServiceHandler } from './renderer-services';

// ---------------------------------------------------------------------------------------------
// Bridge access
// ---------------------------------------------------------------------------------------------

let bridgeOverride: Fm1boxBridge | null = null;
/** Tests and storybook-style harnesses can inject a fake bridge. */
export function setBridge(bridge: Fm1boxBridge | null): void {
  bridgeOverride = bridge;
}
export function getBridge(): Fm1boxBridge {
  const b = bridgeOverride ?? (globalThis as any).fm1box;
  if (!b) throw new Error('FM1box bridge is not available (not running inside the app?)');
  return b as Fm1boxBridge;
}

export function invokeTool<T = unknown>(name: string, input?: unknown, opts?: { callId?: string }): Promise<ToolResult<T>> {
  return getBridge().invokeTool<T>(name, input, opts);
}

/** Invoke a tool and unwrap the result; throws an Error carrying `.code` and `.hint` on failure. */
export async function callTool<T = unknown>(name: string, input?: unknown): Promise<T> {
  const r = await invokeTool<T>(name, input);
  if (r.ok) return r.data;
  throw Object.assign(new Error(r.error.message), { code: r.error.code, hint: r.error.hint, details: r.error.details });
}

export function useBridgeEvent<C extends BridgeChannel>(channel: C, handler: (payload: BridgeEvents[C]) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => getBridge().on(channel, (p) => ref.current(p)), [channel]);
}

export interface ToolQuery<T> {
  data: T | undefined;
  error: { code: string; message: string; hint?: string } | undefined;
  loading: boolean;
  reload: () => void;
}
/** Declarative read: re-runs when `deps` change or reload() is called. */
export function useTool<T = unknown>(name: string | null, input?: unknown, deps: readonly unknown[] = []): ToolQuery<T> {
  const [state, setState] = useState<{ data?: T; error?: ToolQuery<T>['error']; loading: boolean }>({ loading: !!name });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!name) { setState({ loading: false }); return; }
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    invokeTool<T>(name, input).then((r) => {
      if (!alive) return;
      setState(r.ok ? { data: r.data, loading: false } : { error: r.error, loading: false });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, tick, ...deps]);
  return { data: state.data, error: state.error, loading: state.loading, reload: () => setTick((t) => t + 1) };
}

// ---------------------------------------------------------------------------------------------
// Project mirror
// ---------------------------------------------------------------------------------------------

interface MirrorState {
  store: ProjectStore | null;
  path: string | null;
  canUndo: boolean;
  canRedo: boolean;
  /** Bumps on every change so useSyncExternalStore subscribers re-read. */
  version: number;
}
const mirror: MirrorState = { store: null, path: null, canUndo: false, canRedo: false, version: 0 };
const mirrorListeners = new Set<() => void>();
const pendingOrigins = new Set<string>();
let clientSeq = 0;
let connected = false;
const clientId = Math.random().toString(36).slice(2, 8);

function notify(): void {
  mirror.version++;
  for (const l of mirrorListeners) l();
}
function subscribeMirror(cb: () => void): () => void {
  mirrorListeners.add(cb);
  return () => mirrorListeners.delete(cb);
}
function adopt(snap: ProjectSnapshot): void {
  mirror.store = snap.project ? new ProjectStore(snap.project) : null;
  if (mirror.store) (mirror.store as any).rev = snap.revision;
  mirror.path = snap.path;
  mirror.canUndo = snap.canUndo;
  mirror.canRedo = snap.canRedo;
  notify();
}

export async function resyncProject(): Promise<void> {
  const r = await invokeTool<ProjectSnapshot>('project.get');
  if (r.ok) adopt(r.data);
}

/** Connect the mirror to the main process. Called once by the app shell at startup. */
export async function connectProjectMirror(): Promise<void> {
  if (connected) return;
  connected = true;
  const bridge = getBridge();
  attachRendererServices(bridge);
  bridge.on('project:opened', () => { void resyncProject(); });
  bridge.on('project:changed', ({ event, origin }) => {
    if (origin && pendingOrigins.delete(origin)) {
      // Echo of our own optimistic edit: already applied locally.
      mirror.canUndo = true; mirror.canRedo = false; notify();
      return;
    }
    if (!mirror.store || !mirror.store.applyRemote(event)) { void resyncProject(); return; }
    if (event.kind === 'apply') { mirror.canUndo = true; mirror.canRedo = false; }
    else if (event.kind === 'undo') mirror.canRedo = true;
    else if (event.kind === 'redo') mirror.canUndo = true;
    notify();
    if (event.kind !== 'apply') void refreshUndoState();
  });
  await resyncProject();
}

async function refreshUndoState(): Promise<void> {
  const r = await invokeTool<{ canUndo: boolean; canRedo: boolean }>('project.historyState');
  if (r.ok) { mirror.canUndo = r.data.canUndo; mirror.canRedo = r.data.canRedo; notify(); }
}

/**
 * Apply an edit. The mirror updates synchronously (so the UI responds within the same frame, with no
 * IPC round-trip and no AI involvement); the main process then applies it authoritatively. If the main
 * process rejects it or revisions diverge, the mirror resyncs from the authoritative state.
 */
export function applyCommand(command: Command): void {
  const store = mirror.store;
  if (!store || command.ops.length === 0) return;
  const baseRevision = store.revision;
  try {
    store.apply(command, { validate: false });
  } catch (err) {
    console.error('applyCommand failed locally', err);
    return;
  }
  mirror.canUndo = true;
  mirror.canRedo = false;
  notify();
  const origin = `${clientId}:${++clientSeq}`;
  pendingOrigins.add(origin);
  void invokeTool<{ revision: number; resync?: boolean }>('project.apply', { command, baseRevision, origin }).then((r) => {
    if (!r.ok || r.data.resync) {
      pendingOrigins.delete(origin);
      if (!r.ok) console.warn('project.apply rejected:', r.error.message);
      void resyncProject();
    }
  });
}

export function undo(): void { void invokeTool('project.undo'); }
export function redo(): void { void invokeTool('project.redo'); }

export function getProject(): Project | null {
  return mirror.store?.project ?? null;
}
export function useProject(): Project | null {
  return useSyncExternalStore(subscribeMirror, getProject, getProject);
}
/** Subscribe to a slice; `select` should return a stable reference for unchanged data (structural sharing makes this natural). */
export function useProjectSelector<T>(select: (project: Project) => T, fallback: T): T {
  const snap = () => {
    const p = mirror.store?.project;
    return p ? select(p) : fallback;
  };
  return useSyncExternalStore(subscribeMirror, snap, snap);
}
export function useProjectMeta(): { path: string | null; canUndo: boolean; canRedo: boolean; revision: number; open: boolean } {
  useSyncExternalStore(subscribeMirror, () => mirror.version, () => mirror.version);
  return { path: mirror.path, canUndo: mirror.canUndo, canRedo: mirror.canRedo, revision: mirror.store?.revision ?? 0, open: !!mirror.store };
}

/** Test helper: load a project into the mirror without a main process. */
export function __setMirrorProject(project: Project | null): void {
  adopt({ project, revision: 0, path: null, canUndo: false, canRedo: false });
}

// ---------------------------------------------------------------------------------------------
// Shared selection
// ---------------------------------------------------------------------------------------------

export interface SelectionState {
  screenId: string | null;
  widgetIds: string[];
  graphId: string | null;
  nodeIds: string[];
  instrumentId: string | null;
  flowEdgeId: string | null;
  motionId: string | null;
  /** What the property inspector should show. */
  focus: 'widget' | 'screen' | 'node' | 'graph' | 'instrument' | 'flowEdge' | 'motion' | 'asset' | 'file' | null;
  /** Deployment explorer selection (path or artifact id). */
  fileRef: string | null;
  assetId: string | null;
  selectAsset: (id: string | null) => void;
  selectScreen: (id: string | null) => void;
  selectWidgets: (ids: string[], additive?: boolean) => void;
  selectGraph: (id: string | null) => void;
  selectNodes: (ids: string[]) => void;
  selectInstrument: (id: string | null) => void;
  selectFlowEdge: (id: string | null) => void;
  selectMotion: (id: string | null) => void;
  selectFile: (ref: string | null) => void;
}

export const useSelection = create<SelectionState>((set) => ({
  screenId: null, widgetIds: [], graphId: null, nodeIds: [], instrumentId: null, flowEdgeId: null, motionId: null, focus: null, fileRef: null, assetId: null,
  selectAsset: (id) => set({ assetId: id, focus: id ? 'asset' : null }),
  selectScreen: (id) => set({ screenId: id, widgetIds: [], focus: id ? 'screen' : null }),
  selectWidgets: (ids, additive) => set((s) => {
    const next = additive ? [...new Set([...s.widgetIds.filter((w) => !ids.includes(w)), ...ids.filter((w) => !s.widgetIds.includes(w))])] : ids;
    return { widgetIds: next, focus: next.length ? 'widget' : 'screen' };
  }),
  selectGraph: (id) => set({ graphId: id, nodeIds: [], focus: id ? 'graph' : null }),
  selectNodes: (ids) => set({ nodeIds: ids, focus: ids.length ? 'node' : 'graph' }),
  selectInstrument: (id) => set({ instrumentId: id, focus: id ? 'instrument' : null }),
  selectFlowEdge: (id) => set({ flowEdgeId: id, focus: id ? 'flowEdge' : null }),
  selectMotion: (id) => set({ motionId: id, focus: id ? 'motion' : null }),
  selectFile: (ref) => set({ fileRef: ref, focus: ref ? 'file' : null }),
}));

// ---------------------------------------------------------------------------------------------
// Panel registry
// ---------------------------------------------------------------------------------------------

export type DockLocation = 'left' | 'center' | 'right' | 'bottom';
export type WorkspaceId = 'instruments' | 'screens' | 'dsp' | 'motion' | 'anatomy' | 'testing' | 'deployment';

export interface PanelDef {
  /** Stable id, "<package>.<panel>", e.g. "canvas.screenEditor". */
  id: string;
  title: string;
  component: ComponentType;
  location: DockLocation;
  /** Workspaces in which this panel is shown by default ("*" = all). */
  workspaces: WorkspaceId[] | '*';
  /** Lower comes first within a dock group. */
  order?: number;
}

const panels = new Map<string, PanelDef>();
export function registerPanel(def: PanelDef): void {
  panels.set(def.id, def);
}
export function registerPanels(defs: PanelDef[]): void {
  for (const d of defs) registerPanel(d);
}
export function listPanels(): PanelDef[] {
  return [...panels.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

/** Modal / popup dialogs any package can open through the shell (e.g. the Firmware Workbench). */
export interface DialogState {
  open: { id: string; props?: unknown } | null;
  show: (id: string, props?: unknown) => void;
  close: () => void;
}
export const useDialog = create<DialogState>((set) => ({
  open: null,
  show: (id, props) => set({ open: { id, props } }),
  close: () => set({ open: null }),
}));
const dialogs = new Map<string, { title: string; component: ComponentType<{ props?: any }>; width?: number; height?: number }>();
export function registerDialog(id: string, def: { title: string; component: ComponentType<{ props?: any }>; width?: number; height?: number }): void {
  dialogs.set(id, def);
}
export function getDialog(id: string) {
  return dialogs.get(id);
}

// ---------------------------------------------------------------------------------------------
// Inspector and Firmware Workbench registries
// ---------------------------------------------------------------------------------------------

/** Property inspector sections, keyed by SelectionState.focus. The shell's Inspector panel renders the match. */
const inspectors = new Map<string, ComponentType>();
export function registerInspector(focus: NonNullable<SelectionState['focus']>, component: ComponentType): void {
  inspectors.set(focus, component);
}
export function getInspector(focus: string | null): ComponentType | undefined {
  return focus ? inspectors.get(focus) : undefined;
}

/** Component rendered in the persistent bottom hardware resource bar (registered by @fm1box/budget). */
let resourceBar: ComponentType | null = null;
export function registerResourceBar(component: ComponentType): void {
  resourceBar = component;
}
export function getResourceBar(): ComponentType | null {
  return resourceBar;
}

/**
 * Firmware Workbench (dialog id "firmware.workbench", opened with props { firmwareId }): the popup for
 * working with one firmware of any type. Packages contribute tabs; `appliesTo` filters by capability.
 */
export interface WorkbenchTab {
  id: string;
  title: string;
  order?: number;
  component: ComponentType<{ firmwareId: string }>;
  /** Return false to hide the tab for a firmware (e.g. "Source" for binary-only releases). */
  appliesTo?: (firmware: { capability?: string; kind?: string }) => boolean;
}
const workbenchTabs = new Map<string, WorkbenchTab>();
export function registerWorkbenchTab(tab: WorkbenchTab): void {
  workbenchTabs.set(tab.id, tab);
}
export function listWorkbenchTabs(): WorkbenchTab[] {
  return [...workbenchTabs.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

// ---------------------------------------------------------------------------------------------
// Appended by the shell owner: shared UI primitives, command/shortcut registry, shell extension points.
// (Append-only — nothing above this line was changed.)
// ---------------------------------------------------------------------------------------------

export * from './primitives';
export * from './actions';
export * from './extensions';

/** Registered dialogs (id + title), for the command palette. */
export function listDialogs(): { id: string; title: string; width?: number; height?: number }[] {
  return [...dialogs.entries()].map(([id, d]) => ({ id, title: d.title, width: d.width, height: d.height }));
}
