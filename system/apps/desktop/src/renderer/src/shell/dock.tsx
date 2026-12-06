/**
 * Dock workspace: dockview (vanilla core) hosting React panels through portals.
 *
 * - One React tree: every panel is a portal from the app root, so panels share context and the kit stores.
 * - Panel host elements are cached per panel id, so a panel that exists in two workspaces (navigator,
 *   inspector, log …) keeps its React state when the operator switches workspace.
 * - Each workspace has a default arrangement derived from PanelDef.workspaces/location/order and a
 *   persisted arrangement in localStorage ("reset layout" drops it).
 */
import { Component, memo, useLayoutEffect, useRef, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { createDockview, themeDark, type DockviewApi, type SerializedDockview } from 'dockview';
import { LayoutPanelLeft, TriangleAlert } from 'lucide-react';
import { EmptyState, PanelVisibleContext, listPanels, type DockLocation, type PanelDef, type WorkspaceId } from '@fm1box/editor/ui';
import { WORKSPACES, readStored, removeStored, useShell, writeStored } from './state';

/** Shell-internal stand-in for the center area when no editor panel is registered for a workspace. */
export const PLACEHOLDER_PANEL = 'shell.centerPlaceholder';
/** Panels that share the lower-right group (the property inspector stays visible under the explorer). */
const INSPECTOR_GROUP = new Set(['shell.inspector', 'shell.history']);

const LAYOUT_VERSION = 1;
const layoutKey = (ws: WorkspaceId) => `fm1box.layout.v${LAYOUT_VERSION}.${ws}`;
interface SavedLayout { v: number; known: string[]; layout: SerializedDockview }

const SIZE = { left: 264, right: 320, bottom: 230, rightUpper: 0.45 };

function panelDef(id: string): PanelDef | undefined {
  return listPanels().find((p) => p.id === id);
}
/** Registered panels that belong in workspace `ws` (`workspaces: '*'` or listing `ws`), in registration order. */
export function panelsForWorkspace(ws: WorkspaceId): PanelDef[] {
  return listPanels().filter((p) => p.workspaces === '*' || p.workspaces.includes(ws));
}
function locationOf(id: string): DockLocation | null {
  if (id === PLACEHOLDER_PANEL) return 'center';
  return panelDef(id)?.location ?? null;
}

// ---------------------------------------------------------------------------------------------
// Mounted panel hosts (external store: dockview creates/destroys them outside React)
// ---------------------------------------------------------------------------------------------

interface Mounted { id: string; name: string; element: HTMLElement; visible: boolean }
let mounted: Record<string, Mounted> = {};
const mountListeners = new Set<() => void>();
const hostElements = new Map<string, HTMLElement>();

function setMounted(next: Record<string, Mounted>): void {
  mounted = next;
  for (const l of mountListeners) l();
}
function hostFor(id: string): HTMLElement {
  let el = hostElements.get(id);
  if (!el) {
    el = document.createElement('div');
    el.className = 'fm-dock-host';
    el.dataset.panelId = id;
    hostElements.set(id, el);
  }
  return el;
}

// ---------------------------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------------------------

class DockController {
  private api: DockviewApi | null = null;
  private workspace: WorkspaceId | null = null;
  private loading = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();

  attach(element: HTMLElement): void {
    this.api = createDockview(element, {
      theme: themeDark,
      disableFloatingGroups: false,
      createComponent: ({ id, name }) => {
        const el = hostFor(id);
        const subs: { dispose(): void }[] = [];
        return {
          element: el,
          init: (params) => {
            setMounted({ ...mounted, [id]: { id, name, element: el, visible: params.api.isVisible } });
            subs.push(params.api.onDidVisibilityChange((e) => {
              const m = mounted[id];
              if (m && m.element === el && m.visible !== e.isVisible) setMounted({ ...mounted, [id]: { ...m, visible: e.isVisible } });
            }));
          },
          dispose: () => {
            for (const s of subs) s.dispose();
            if (mounted[id]?.element === el) {
              const next = { ...mounted };
              delete next[id];
              setMounted(next);
            }
          },
        };
      },
    });
    // Size the grid synchronously (the ResizeObserver only reports after the first frame), so the default
    // arrangement is built against real dimensions instead of 0×0.
    if (element.clientWidth > 0 && element.clientHeight > 0) this.api.layout(element.clientWidth, element.clientHeight);
    this.api.onDidLayoutChange(() => this.scheduleSave());
    this.api.onDidAddPanel(() => this.emit());
    this.api.onDidRemovePanel(() => this.emit());
  }

  detach(): void {
    this.saveNow();
    this.api?.dispose();
    this.api = null;
    this.workspace = null;
    if (Object.keys(mounted).length) setMounted({});
  }

  loadWorkspace(ws: WorkspaceId): void {
    const api = this.api;
    if (!api) return;
    if (this.workspace && this.workspace !== ws) this.saveNow();
    this.loading = true;
    try {
      api.clear();
      this.workspace = ws;
      if (!this.restore(api, ws)) this.buildDefault(api, ws);
    } finally {
      this.loading = false;
    }
    this.emit();
  }

  /** Drop the persisted arrangement of the current workspace and rebuild its default. */
  resetLayout(): void {
    const api = this.api, ws = this.workspace;
    if (!api || !ws) return;
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    removeStored(layoutKey(ws));
    this.loading = true;
    try {
      api.clear();
      this.buildDefault(api, ws);
    } finally {
      this.loading = false;
    }
    this.emit();
  }

  isOpen(id: string): boolean {
    return !!this.api?.getPanel(id);
  }
  openPanelIds(): string[] {
    return this.api?.panels.map((p) => p.id) ?? [];
  }
  /** Show a registered panel in the current workspace (adds it next to panels of the same dock location). */
  openPanel(id: string): boolean {
    const api = this.api;
    const def = panelDef(id);
    if (!api || !def) return false;
    const existing = api.getPanel(id);
    if (existing) { existing.api.setActive(); return true; }
    this.addToExisting(api, def, false);
    api.getPanel(id)?.api.setActive();
    return true;
  }
  /** Open a registered panel to the right of an anchor for simultaneous play/inspection; existing separate groups are retained. */
  openBeside(id: string, anchorId: string): boolean {
    const api=this.api,def=panelDef(id),anchor=api?.getPanel(anchorId);
    if(!api||!def||!anchor)return false;
    const existing=api.getPanel(id);
    if(existing&&existing.group!==anchor.group){existing.api.setActive();return true;}
    if(existing)api.removePanel(existing);
    api.addPanel({id,component:id,title:def.title,position:{referencePanel:anchorId,direction:'right'},initialWidth:Math.max(360,Math.round(api.width*.30))});
    return true;
  }
  closePanel(id: string): void {
    const panel = this.api?.getPanel(id);
    if (panel) this.api!.removePanel(panel);
  }
  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  private emit(): void {
    for (const l of this.listeners) l();
  }

  // -- persistence ------------------------------------------------------------------------------

  private scheduleSave(): void {
    if (this.loading) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.saveNow(); }, 250);
  }
  private saveNow(): void {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    const api = this.api, ws = this.workspace;
    if (!api || !ws || this.loading) return;
    try {
      const saved: SavedLayout = { v: LAYOUT_VERSION, known: panelsForWorkspace(ws).map((p) => p.id), layout: api.toJSON() };
      writeStored(layoutKey(ws), saved);
    } catch (err) {
      console.warn('Could not save the dock layout', err);
    }
  }

  private restore(api: DockviewApi, ws: WorkspaceId): boolean {
    const saved = readStored<SavedLayout | null>(layoutKey(ws), null);
    if (!saved || saved.v !== LAYOUT_VERSION || !saved.layout?.grid) return false;
    try {
      api.fromJSON(saved.layout);
      // Panels whose package is no longer registered disappear; panels registered since the layout was saved appear.
      for (const p of [...api.panels]) {
        if (p.id === PLACEHOLDER_PANEL) continue;
        const def = panelDef(p.id);
        if (!def) api.removePanel(p);
        else if (p.title !== def.title) p.api.setTitle(def.title); // the saved layout carries the title it was saved with
      }
      const known = new Set(saved.known ?? []);
      for (const def of panelsForWorkspace(ws)) if (!known.has(def.id) && !api.getPanel(def.id)) this.addToExisting(api, def, true);
      this.dropPlaceholderIfCovered(api);
      if (api.panels.length === 0) { api.clear(); return false; }
      return true;
    } catch (err) {
      console.warn(`Saved layout for workspace "${ws}" could not be restored; using the default.`, err);
      removeStored(layoutKey(ws));
      api.clear();
      return false;
    }
  }

  // -- default arrangement ------------------------------------------------------------------------

  private buildDefault(api: DockviewApi, ws: WorkspaceId): void {
    const defs = panelsForWorkspace(ws);
    const at = (loc: DockLocation) => defs.filter((d) => d.location === loc);
    const add = (def: PanelDef, position: Record<string, unknown> | undefined, first: boolean, size?: { initialWidth?: number; initialHeight?: number }) => {
      api.addPanel({ id: def.id, component: def.id, title: def.title, ...(position ? { position: position as never } : {}), ...(first ? {} : { inactive: true }), ...(size ?? {}) });
    };
    const addGroup = (list: PanelDef[], firstPosition: Record<string, unknown> | undefined, size?: { initialWidth?: number; initialHeight?: number }) => {
      list.forEach((def, i) => add(def, i === 0 ? firstPosition : { referencePanel: list[0]!.id, direction: 'within' }, i === 0, i === 0 ? size : undefined));
    };

    // center first: it is the area every other group is docked around
    const center = at('center');
    let centerAnchor: string;
    if (center.length) { addGroup(center, undefined); centerAnchor = center[0]!.id; }
    else {
      api.addPanel({ id: PLACEHOLDER_PANEL, component: PLACEHOLDER_PANEL, title: WORKSPACES.find((w) => w.id === ws)?.label ?? 'Workspace' });
      centerAnchor = PLACEHOLDER_PANEL;
    }
    // lower: under the center only, so the side columns keep the full height
    addGroup(at('bottom'), { referencePanel: centerAnchor, direction: 'below' }, { initialHeight: SIZE.bottom });
    // left column
    addGroup(at('left'), { direction: 'left' }, { initialWidth: SIZE.left });
    // right column: feature panels (deployment explorer …) above, property inspector always visible below
    const right = at('right');
    const lower = right.filter((d) => INSPECTOR_GROUP.has(d.id));
    const upper = right.filter((d) => !INSPECTOR_GROUP.has(d.id));
    if (lower.length) {
      addGroup(lower, { direction: 'right' }, { initialWidth: SIZE.right });
      addGroup(upper, { referencePanel: lower[0]!.id, direction: 'above' });
    } else {
      addGroup(upper, { direction: 'right' }, { initialWidth: SIZE.right });
    }
    this.applyDefaultSizes(api, { left: at('left')[0]?.id, right: (lower[0] ?? upper[0])?.id, bottom: at('bottom')[0]?.id, rightUpper: lower.length ? upper[0]?.id : undefined });
    api.getPanel(centerAnchor)?.api.setActive();
  }

  private applyDefaultSizes(api: DockviewApi, ids: { left?: string; right?: string; bottom?: string; rightUpper?: string }): void {
    try {
      if (ids.left) api.getPanel(ids.left)?.group.api.setSize({ width: SIZE.left });
      if (ids.right) api.getPanel(ids.right)?.group.api.setSize({ width: SIZE.right });
      if (ids.bottom) api.getPanel(ids.bottom)?.group.api.setSize({ height: SIZE.bottom });
      if (ids.rightUpper && api.height > 0) api.getPanel(ids.rightUpper)?.group.api.setSize({ height: Math.round(api.height * SIZE.rightUpper) });
    } catch { /* sizes are cosmetic */ }
  }

  private addToExisting(api: DockviewApi, def: PanelDef, inactive: boolean): void {
    const base = { id: def.id, component: def.id, title: def.title, ...(inactive ? { inactive: true } : {}) };
    const sameGroup = INSPECTOR_GROUP.has(def.id);
    const peers = api.panels.filter((p) => p.id !== def.id && locationOf(p.id) === def.location);
    const peer = peers.find((p) => INSPECTOR_GROUP.has(p.id) === sameGroup) ?? peers[0];
    if (peer) {
      api.addPanel({ ...base, position: { referencePanel: peer.id, direction: 'within' } });
    } else if (api.panels.length === 0) {
      api.addPanel(base);
    } else {
      const direction = def.location === 'left' ? 'left' : def.location === 'bottom' ? 'below' : 'right';
      const size = def.location === 'bottom' ? { initialHeight: SIZE.bottom } : { initialWidth: def.location === 'left' ? SIZE.left : SIZE.right };
      api.addPanel({ ...base, position: { direction }, ...size });
    }
    this.dropPlaceholderIfCovered(api);
  }

  private dropPlaceholderIfCovered(api: DockviewApi): void {
    const placeholder = api.getPanel(PLACEHOLDER_PANEL);
    if (placeholder && api.panels.some((p) => p.id !== PLACEHOLDER_PANEL && locationOf(p.id) === 'center')) api.removePanel(placeholder);
  }
}

/**
 * The single dock controller. `loadWorkspace` restores the saved arrangement of a workspace (localStorage
 * `fm1box.layout.v1.<workspace>`, saved 250 ms after each layout change) or builds the default one;
 * `resetLayout`, `openPanel(id)`, `closePanel(id)`, `isOpen(id)`, `openPanelIds()` and `subscribe` serve
 * commands and menus. All methods are no-ops while the dock is not attached (no project open).
 */
export const dock = new DockController();

/** Ids of the panels currently open in the dock (re-renders when panels are added or removed). */
export function useOpenPanelIds(): string[] {
  const key = useSyncExternalStore((cb) => dock.subscribe(cb), () => dock.openPanelIds().join('\n'), () => '');
  return key ? key.split('\n') : [];
}

// ---------------------------------------------------------------------------------------------
// React side
// ---------------------------------------------------------------------------------------------

class PanelBoundary extends Component<{ title: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(`Panel "${this.props.title}" crashed`, error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <EmptyState
        icon={<TriangleAlert size={22} />}
        title={`${this.props.title} failed to render`}
        actions={<button type="button" className="fm-btn" title={`Render the ${this.props.title} panel again`} onClick={() => this.setState({ error: null })}>Retry</button>}
      >
        <span className="fm-selectable">{this.state.error.message}</span>
      </EmptyState>
    );
  }
}

function CenterPlaceholder() {
  const workspace = useShell((s) => s.workspace);
  const info = WORKSPACES.find((w) => w.id === workspace);
  return (
    <div className="fm-panel" data-testid="center-placeholder">
      <EmptyState icon={<LayoutPanelLeft size={28} />} title={`No editor is loaded for the ${info?.label ?? workspace} workspace`}>
        {info?.description}. The feature package that provides this editor has not registered a center panel yet;
        the project navigator, inspector, history and log work without it.
      </EmptyState>
    </div>
  );
}

const PanelFrame = memo(function PanelFrame({ name, visible }: { name: string; visible: boolean }) {
  if (name === PLACEHOLDER_PANEL) return <CenterPlaceholder />;
  const def = panelDef(name);
  if (!def) return <EmptyState title="Panel not available">The package that provides “{name}” is not loaded.</EmptyState>;
  const Panel = def.component;
  return (
    <PanelVisibleContext.Provider value={visible}>
      <PanelBoundary title={def.title}>
        <Panel />
      </PanelBoundary>
    </PanelVisibleContext.Provider>
  );
});

function DockPortals() {
  const items = useSyncExternalStore((cb) => { mountListeners.add(cb); return () => mountListeners.delete(cb); }, () => mounted, () => mounted);
  return <>{Object.values(items).map((m) => createPortal(<PanelFrame name={m.name} visible={m.visible} />, m.element, m.id))}</>;
}

/** The dock area. Mounted only while a project is open. */
export function Dock() {
  const workspace = useShell((s) => s.workspace);
  const openIds = useOpenPanelIds();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    dock.attach(ref.current!);
    return () => dock.detach();
  }, []);
  useLayoutEffect(() => { dock.loadWorkspace(workspace); }, [workspace]);
  return (
    <>
      <div ref={ref} className="fm-dock" data-testid="dock" data-workspace={workspace} data-panels={[...openIds].sort().join(' ')} />
      <DockPortals />
    </>
  );
}
