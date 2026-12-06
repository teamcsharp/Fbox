/**
 * Project Navigator: screens (in screenOrder), instruments, DSP graphs, motions, assets and firmware
 * references. Every change is a Command applied through applyCommand (optimistic + undoable).
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { AudioWaveform, Clapperboard, Image, Microchip, Monitor, Piano, Plus, Workflow } from 'lucide-react';
import type { Project, Widget } from '@fm1box/project-model';
import { cmd } from '@fm1box/project-model';
import {
  ConfidenceBadge, IconButton, Tree, applyCommand, formatKeys, getDialog, getProject, openContextMenu, useDialog, useProjectSelector,
  useSelection, type MenuItem, type SelectionState, type TreeNode, type WorkspaceId,
} from '@fm1box/editor/ui';
import {
  addEntity, canDuplicate, canRename, deleteEntity, duplicateEntity, moveScreen, nodeIdOf, parseNodeId, renameEntity, selectEntity,
  type EntityKind, type EntityRef,
} from '../shell/projectActions';
import { useShell } from '../shell/state';
import { dock } from '../shell/dock';

// ---------------------------------------------------------------------------------------------
// Derived, render-stable view of the project (the tree does not re-render while widgets are dragged)
// ---------------------------------------------------------------------------------------------

interface NavData {
  name: string;
  screens: { id: string; name: string; kind: string; widgets: NavWidget[]; initial: boolean; recovered: boolean }[];
  instruments: { id: string; name: string; category: string; evidence?:string; files:string[];symbol?:string }[];
  graphs: { id: string; name: string; nodes: number }[];
  motions: { id: string; name: string; kind: string }[];
  assets: { id: string; name: string; kind: string }[];
  firmware: { id: string; name: string; role: string; capability: string; confidence: string }[];
}
const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** Stable widget outline; geometry is omitted so dragging does not rebuild the tree. */
interface NavWidget {id:string;name:string;type:string;component?:string;bindings:string[];children:NavWidget[]}
/** Preserve actual widget/group nesting and component/binding references without inventing missing elements. */
function widgetOutline(widget:Widget,project:Project):NavWidget {
  return {id:widget.id,name:widget.name,type:widget.type,component:widget.componentId?project.components[widget.componentId]?.name??widget.componentId:undefined,bindings:Object.entries(widget.bindings).map(([prop,binding])=>`${prop} ← ${binding.source}: ${binding.ref??''}`),children:(widget.children??[]).map(child=>widgetOutline(child,project))};
}
/** Map widgets to selectable rows, retaining screen identity for canvas and inspector selection. */
function widgetNodes(widgets:NavWidget[],screenId:string):TreeNode[] {
  return widgets.map(widget=>({id:`widget:${screenId}:${widget.id}`,label:widget.name||widget.type,title:`${widget.type}${widget.component?` · component ${widget.component}`:''}. Select to inspect; double-click to open Screens.`,badge:<span>{widget.type}</span>,children:widget.children.length||widget.bindings.length||widget.component?[...widgetNodes(widget.children,screenId),...(widget.component?[{id:`module:${screenId}:${widget.id}`,label:`Module: ${widget.component}`,selectable:false,title:'Reusable component referenced by this widget'}]:[]),...widget.bindings.map((binding,index)=>({id:`binding:${screenId}:${widget.id}:${index}`,label:binding,selectable:false,title:'Live data binding defined on this element'}))]:undefined}));
}
/** Decode only widget IDs; group/source-detail rows are not project entities. */
function widgetRef(id:string|null):{screenId:string;widgetId:string}|null {const match=/^widget:([^:]+):(.+)$/.exec(id??'');return match?{screenId:match[1]!,widgetId:match[2]!}:null;}

/** Separate named pages from primitive routine studies while preserving every editable widget and source-study row. */
function screenNodes(screens:NavData['screens']):TreeNode[]{
  /** Describe a page or routine and its real nested elements; an empty recovery is explicit. */
  const row=(screen:NavData['screens'][number]):TreeNode=>({id:`screen:${screen.id}`,label:screen.name,icon:<Monitor size={13}/>,draggable:!screen.recovered,title:`${screen.recovered?'Recovered drawing routine; not a confirmed page':screen.kind}. Expand to inspect elements and modules.`,badge:<span>{screen.widgets.length}</span>,children:screen.widgets.length?widgetNodes(screen.widgets,screen.id):[{id:`screen-empty:${screen.id}`,label:'No editable elements recovered',selectable:false,muted:true,title:'Play the original firmware in the Twin; source recovery did not establish this layout.'}]});
  const routines=screens.filter(screen=>screen.recovered);
  return [...screens.filter(screen=>!screen.recovered).map(row),...(routines.length?[{id:'studies:screen',label:'Drawing routine studies',selectable:false,title:'Source drawing functions and helpers; these are not necessarily complete firmware pages.',badge:<span>{routines.length}</span>,children:routines.map(row)}]:[])];
}

/** Derive labels and nested element outlines, identifying reconstructed routines as such. */
function deriveNav(p: Project): NavData {
  return {
    name: p.name,
    screens: p.screenOrder.filter((id) => p.screens[id]).map((id) => {
      const s = p.screens[id]!;
      return { id, name: s.name, kind: s.kind, widgets: s.widgets.map(widget=>widgetOutline(widget,p)), initial: p.flow.initial === id, recovered:!!s.notes?.startsWith('Rebuilt from ') };
    }),
    instruments: Object.values(p.instruments).map((i) => ({ id: i.id, name: i.name, category: i.category,evidence:i.provenance?.note,files:i.sourceRef?.files??[],symbol:i.sourceRef?.symbol })).sort(byName),
    graphs: Object.values(p.graphs).map((g) => ({ id: g.id, name: g.name, nodes: g.nodes.length })).sort(byName),
    // Only fields that change rarely: values edited by dragging (durations, positions) stay out of the tree.
    motions: Object.values(p.motions).map((m) => ({ id: m.id, name: m.name, kind: m.kind })).sort(byName),
    assets: Object.values(p.assets).map((a) => ({ id: a.id, name: a.name, kind: a.kind })).sort(byName),
    firmware: p.firmware.map((f) => ({ id: f.id, name: f.name, role: f.role, capability: f.capability, confidence: f.provenance.confidence })),
  };
}

/** Selector that returns the same string until something the navigator shows actually changes. */
function makeNavSelector(): (p: Project) => string {
  let deps: unknown[] = [];
  let cached = '';
  return (p) => {
    const next = [p.name, p.screens, p.screenOrder, p.flow.initial, p.instruments, p.graphs, p.motions, p.assets, p.firmware,p.components];
    if (next.length === deps.length && next.every((d, i) => d === deps[i])) return cached;
    deps = next;
    const key = JSON.stringify(deriveNav(p));
    if (key !== cached) cached = key;
    return cached;
  };
}

/** Reflect canvas element selection in the project tree as well as top-level entities. */
function selectionNodeId(s: SelectionState): string | null {
  switch (s.focus) {
    case 'widget': return s.screenId&&s.widgetIds[0]?`widget:${s.screenId}:${s.widgetIds[0]}`:s.screenId?`screen:${s.screenId}`:null;
    case 'screen': return s.screenId ? `screen:${s.screenId}` : null;
    case 'instrument': return s.instrumentId ? `instrument:${s.instrumentId}` : null;
    case 'graph': case 'node': return s.graphId ? `graph:${s.graphId}` : null;
    case 'motion': return s.motionId ? `motion:${s.motionId}` : null;
    case 'asset': return s.assetId ? `asset:${s.assetId}` : null;
    default: return null;
  }
}

const WORKSPACE_FOR: Partial<Record<EntityKind, WorkspaceId>> = { screen: 'screens', instrument: 'instruments', graph: 'dsp', motion: 'motion' };
const GROUP_LABEL: Record<EntityKind, string> = { screen: 'screen', instrument: 'instrument', graph: 'DSP graph', motion: 'motion', asset: 'asset', firmware: 'firmware reference' };

// ---------------------------------------------------------------------------------------------
// Imperative handle used by the shell's shortcut registry (F2, Delete, Mod+D, Alt+↑/↓)
// ---------------------------------------------------------------------------------------------

interface NavigatorHandle {
  hasFocus: () => boolean;
  current: () => EntityRef | null;
  rename: () => void;
  duplicate: () => void;
  remove: () => void;
  move: (delta: number) => void;
}
let handle: NavigatorHandle | null = null;
/**
 * Imperative access to the mounted navigator for the shell's Edit commands (F2 rename, Mod+D duplicate,
 * Delete, Alt+Up/Down move screen). Every method is a no-op (or null/false) while no navigator is mounted.
 */
export const navigatorApi = {
  /** True when the navigator tree has keyboard focus and an entity is selected in it. */
  active: (): boolean => !!handle && handle.hasFocus() && handle.current() !== null,
  current: (): EntityRef | null => handle?.current() ?? null,
  rename: (): void => handle?.rename(),
  duplicate: (): void => handle?.duplicate(),
  remove: (): void => handle?.remove(),
  move: (delta: number): void => handle?.move(delta),
};

// ---------------------------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------------------------

/**
 * Panel `shell.navigator` ("Project"): a tree of the project's screens, instruments, DSP graphs, motions,
 * assets and firmware references. Selecting a node selects the entity for the editors and inspector;
 * activating it switches to its workspace; the context menu and shortcuts rename, duplicate, delete and
 * reorder screens (drag or Alt+Up/Down). Each group has an "Add" button for kinds that can be created here.
 */
export function NavigatorPanel() {
  const selector = useMemo(makeNavSelector, []);
  const key = useProjectSelector(selector, '');
  const data = useMemo<NavData | null>(() => (key ? JSON.parse(key) as NavData : null), [key]);
  const sharedNodeId = useSelection(selectionNodeId);
  const [cursor, setCursor] = useState<string | null>(sharedNodeId);
  const [editing, setEditing] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;

  // follow selection made elsewhere (canvas, graph editor, agent)
  useEffect(() => { if (sharedNodeId) setCursor(sharedNodeId); }, [sharedNodeId]);

  const focusTree = () => rootRef.current?.querySelector<HTMLElement>('.fm-tree')?.focus({ preventScroll: true });
  /** After an inline rename ends, give the tree the keyboard back — unless the operator clicked somewhere else. */
  const refocusAfterEdit = () => requestAnimationFrame(() => {
    if (!document.activeElement || document.activeElement === document.body) focusTree();
  });
  /** Select a nested element in its owning screen, or a top-level entity. */
  const select = (nodeId: string) => {
    setCursor(nodeId);
    const widget=widgetRef(nodeId);
    if(widget){useSelection.getState().selectScreen(widget.screenId);useSelection.getState().selectWidgets([widget.widgetId]);return;}
    selectEntity(parseNodeId(nodeId));
  };
  const add = (kind: EntityKind) => {
    const ref = addEntity(kind);
    if (!ref) return;
    select(nodeIdOf(ref));
    focusTree();
  };
  const remove = (ref: EntityRef) => {
    if (deleteEntity(ref) && cursorRef.current === nodeIdOf(ref)) setCursor(null);
    focusTree();
  };
  const duplicate = (ref: EntityRef) => {
    const copy = duplicateEntity(ref);
    if (copy) select(nodeIdOf(copy));
    focusTree();
  };

  useEffect(() => {
    const mine: NavigatorHandle = {
      hasFocus: () => !!rootRef.current && rootRef.current.contains(document.activeElement),
      current: () => {
        const ref = parseNodeId(cursorRef.current);
        const p = getProject();
        if (!ref || !p) return null;
        return ref;
      },
      rename: () => { const ref = parseNodeId(cursorRef.current); if (ref && canRename(ref.kind)) setEditing(nodeIdOf(ref)); },
      duplicate: () => { const ref = parseNodeId(cursorRef.current); if (ref && canDuplicate(ref.kind)) duplicate(ref); },
      remove: () => { const ref = parseNodeId(cursorRef.current); if (ref) remove(ref); },
      move: (delta) => { const ref = parseNodeId(cursorRef.current); if (ref?.kind === 'screen') moveScreen(ref.id, { delta }); },
    };
    handle = mine;
    return () => { if (handle === mine) handle = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nodes = useMemo<TreeNode[]>(() => {
    if (!data) return [];
    const addButton = (kind: EntityKind) => (
      <IconButton label={`Add ${GROUP_LABEL[kind]}`} className="fm-btn-sm" data-testid={`nav-add-${kind}`} onClick={() => add(kind)}>
        <Plus size={13} />
      </IconButton>
    );
    const group = (kind: EntityKind, label: string, children: TreeNode[], emptyText: string, canAdd: boolean): TreeNode => ({
      id: `group:${kind}`,
      label,
      selectable: false,
      badge: <span>{children.length}</span>,
      actions: canAdd ? addButton(kind) : undefined,
      children: children.length ? children : [{ id: `empty:${kind}`, label: emptyText, selectable: false, muted: true }],
    });
    return [
      group('screen', 'Screens', screenNodes(data.screens), 'No screens yet', true),
      group('instrument', 'Instruments', data.instruments.map((i) => ({
        id: `instrument:${i.id}`, label: i.name, icon: <Piano size={13} />, badge: <span>{i.category}</span>,title:i.evidence??'Select to inspect, export or reuse this instrument',children:i.files.length?[{id:`instrument-entry:${i.id}`,label:`Entry: ${i.symbol??'unresolved'}`,selectable:false,title:i.evidence},...i.files.map((file,index)=>({id:`instrument-file:${i.id}:${index}`,label:file,selectable:false,title:`Source dependency: ${file}`}))]:undefined,
      })), data.firmware.length?'No instruments identified; coverage incomplete':'No instruments yet', true),
      group('graph', 'DSP graphs', data.graphs.map((g) => ({
        id: `graph:${g.id}`, label: g.name, icon: <Workflow size={13} />, badge: <span>{g.nodes} node{g.nodes === 1 ? '' : 's'}</span>,
      })), 'No DSP graphs yet', true),
      group('motion', 'Motions', data.motions.map((m) => ({
        id: `motion:${m.id}`, label: m.name, icon: <Clapperboard size={13} />, badge: <span>{m.kind}</span>,
      })), 'No motions yet', true),
      group('asset', 'Assets', data.assets.map((a) => ({
        id: `asset:${a.id}`, label: a.name, icon: a.kind === 'sample' || a.kind === 'midi' ? <AudioWaveform size={13} /> : <Image size={13} />, badge: <span>{a.kind}</span>,
      })), 'No assets imported', false),
      group('firmware', 'Firmware', data.firmware.map((f) => ({
        id: `firmware:${f.id}`, label: f.name, icon: <Microchip size={13} />,
        title: `${f.role} · ${f.capability}`,
        badge: <><span>{f.role}</span><ConfidenceBadge level={f.confidence as never} compact /></>,
      })), 'No firmware referenced', false),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const onContextMenu = (e: ReactMouseEvent, nodeId: string) => {
    const ref = parseNodeId(nodeId);
    if (!ref) {
      const kind = nodeId.startsWith('group:') ? (nodeId.slice(6) as EntityKind) : null;
      if (kind && ['screen', 'instrument', 'graph', 'motion'].includes(kind)) {
        openContextMenu(e, [{ id: 'add', label: `Add ${GROUP_LABEL[kind]}`, icon: <Plus size={13} />, onSelect: () => add(kind) }]);
      }
      return;
    }
    const p = getProject();
    const items: MenuItem[] = [];
    const ws = WORKSPACE_FOR[ref.kind];
    if (ws) items.push({ id: 'open', label: `Open in ${ws} workspace`, onSelect: () => useShell.getState().setWorkspace(ws) });
    if (ref.kind === 'firmware' && getDialog('firmware.workbench')) {
      items.push({ id: 'workbench', label: 'Open Firmware Workbench', onSelect: () => useDialog.getState().show('firmware.workbench', { firmwareId: ref.id }) });
    }
    if (items.length) items.push({ separator: true });
    if (canRename(ref.kind)) items.push({ id: 'rename', label: 'Rename', shortcut: formatKeys('F2'), onSelect: () => setEditing(nodeId) });
    if (canDuplicate(ref.kind)) items.push({ id: 'duplicate', label: 'Duplicate', shortcut: formatKeys('Mod+D'), onSelect: () => duplicate(ref) });
    if (ref.kind === 'screen' && p) {
      const index = p.screenOrder.indexOf(ref.id);
      items.push(
        { id: 'move-up', label: 'Move up', shortcut: formatKeys('Alt+ArrowUp'), disabled: index <= 0, onSelect: () => moveScreen(ref.id, { delta: -1 }) },
        { id: 'move-down', label: 'Move down', shortcut: formatKeys('Alt+ArrowDown'), disabled: index < 0 || index >= p.screenOrder.length - 1, onSelect: () => moveScreen(ref.id, { delta: 1 }) },
        { id: 'set-start', label: 'Set as start screen', disabled: p.flow.initial === ref.id, checked: p.flow.initial === ref.id, onSelect: () => applyCommand(cmd.setFlowInitial(ref.id)) },
      );
    }
    items.push({ separator: true }, { id: 'delete', label: 'Delete', danger: true, shortcut: formatKeys('Delete'), onSelect: () => remove(ref) });
    openContextMenu(e, items);
  };

  const onMove = (dragId: string, targetId: string, where: 'before' | 'after') => {
    const from = parseNodeId(dragId), to = parseNodeId(targetId);
    const p = getProject();
    if (!p || from?.kind !== 'screen' || to?.kind !== 'screen') return;
    const fromIndex = p.screenOrder.indexOf(from.id);
    let index = p.screenOrder.indexOf(to.id) + (where === 'after' ? 1 : 0);
    if (fromIndex < 0 || index < 0) return;
    if (fromIndex < index) index -= 1; // the dragged item leaves its old slot first
    moveScreen(from.id, { index });
  };

  /** Open the editor for an entity or nested screen element. */
  const onActivate = (nodeId: string) => {
    if(widgetRef(nodeId)){select(nodeId);useShell.getState().setWorkspace('screens');return;}
    const ref = parseNodeId(nodeId);
    if (!ref) return;
    const ws = WORKSPACE_FOR[ref.kind];
    if (ws) useShell.getState().setWorkspace(ws);
    else if (ref.kind === 'firmware' && getDialog('firmware.workbench')) useDialog.getState().show('firmware.workbench', { firmwareId: ref.id });
  };

  if (!data) return <div className="fm-panel"><div className="fm-empty">No project is open.</div></div>;
  return (
    <div className="fm-panel fm-navigator" ref={rootRef} data-testid="navigator">
      <button
        type="button"
        className="fm-panel-header fm-navigator-project"
        title="Show project properties in the inspector"
        data-testid="navigator-project"
        onClick={() => { setCursor(null); useSelection.setState({ focus: null }); }}
      >
        <span className="fm-ellipsis">{data.name}</span>
      </button>
      <div className="fm-panel-body">
        {!!data.firmware.length && <button type="button" className="fm-btn" title="Inspect recovered source connections and evidence; original firmware playback is available in the Twin" data-testid="open-firmware-map" onClick={()=>dock.openPanel('composer.system')}>Firmware system map</button>}
        <Tree
          aria-label="Project"
          collapseNewBranchesAtDepth={1}
          nodes={nodes}
          selectedId={cursor}
          editingId={editing}
          onSelect={(id) => select(id)}
          onActivate={onActivate}
          onContextMenu={(e, id) => onContextMenu(e, id)}
          onRename={(id, label) => { const ref = parseNodeId(id); if (ref) renameEntity(ref, label); setEditing(null); refocusAfterEdit(); }}
          onRenameCancel={() => { setEditing(null); refocusAfterEdit(); }}
          onMove={onMove}
        />
      </div>
    </div>
  );
}
