/**
 * Project lifecycle actions (create / open / save / close) and the navigator's entity edits.
 *
 * Every edit is built with the `cmd.*` builders from @fm1box/project-model (no hand-written ops here).
 */
import {
  cmd, newId, type Asset, type DspGraph, type Instrument, type Motion, type Project, type Screen, type Widget,
} from '@fm1box/project-model';
import { applyCommand, getProject, invokeTool, toast, undo, redo, useDialog, useSelection } from '@fm1box/editor/ui';
import { useShell } from './state';

// ---------------------------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------------------------

function reportFailure(what: string, error: { message: string; hint?: string }): void {
  toast.error(`${what} failed`, error.hint ? `${error.message}\n${error.hint}` : error.message);
}

/** Create and open a new project in the workspace (`project.create`) and add it to the recent list. Failures are shown as a toast; resolves false then. */
export async function createProject(name: string): Promise<boolean> {
  const r = await invokeTool<{ path: string; id: string; name: string }>('project.create', { name: name.trim() });
  if (!r.ok) { reportFailure('Create project', r.error); return false; }
  useShell.getState().addRecent({ name: r.data.name, path: r.data.path });
  return true;
}

/** Open the project at `path` (`project.open`) and record it as recent. On `not_found` the stale recent entry is removed; other failures show a toast. */
export async function openProject(path: string): Promise<boolean> {
  const r = await invokeTool<{ path: string; id: string; name: string }>('project.open', { path });
  if (!r.ok) {
    reportFailure('Open project', r.error);
    if (r.error.code === 'not_found') useShell.getState().removeRecent(path);
    return false;
  }
  useShell.getState().addRecent({ name: r.data.name, path: r.data.path });
  return true;
}

/**
 * Flush pending changes to disk now (`project.save`) and update the shell's dirty / save-error state.
 * `silent` suppresses the success and failure toasts (autosave paths). Resolves false when no project is open or saving failed.
 */
export async function saveProject(opts: { silent?: boolean } = {}): Promise<boolean> {
  if (!getProject()) return false;
  const r = await invokeTool<{ saved: boolean; path: string | null }>('project.save', {});
  if (!r.ok) {
    useShell.getState().setDirty(true, r.error.message);
    if (!opts.silent) reportFailure('Save', r.error);
    return false;
  }
  useShell.getState().setDirty(false);
  if (!opts.silent) toast.ok('Project saved');
  return true;
}

/** Save and close the open project (`project.close`); a no-op without a project. Failures show a toast. */
export async function closeProject(): Promise<void> {
  if (!getProject()) return;
  const r = await invokeTool('project.close', {});
  if (!r.ok) reportFailure('Close project', r.error);
}

/** Open the "New project" dialog (`shell.newProject`). */
export function showNewProjectDialog(): void { useDialog.getState().show('shell.newProject'); }
/** Open the "Open project" dialog (`shell.openProject`: recent and workspace projects). */
export function showOpenProjectDialog(): void { useDialog.getState().show('shell.openProject'); }

/** Undo the last project change (manual or assistant); ignored when no project is open. */
export function undoEdit(): void { if (getProject()) undo(); }
/** Redo the last undone project change; ignored when no project is open. */
export function redoEdit(): void { if (getProject()) redo(); }

// ---------------------------------------------------------------------------------------------
// Navigator entities
// ---------------------------------------------------------------------------------------------

/** Project entity kinds listed in the navigator. */
export type EntityKind = 'screen' | 'instrument' | 'graph' | 'motion' | 'asset' | 'firmware';
/** Reference to one project entity by kind and id. */
export interface EntityRef { kind: EntityKind; id: string }

/** Parse a navigator node id of the form `<kind>:<id>` (inverse of {@link nodeIdOf}); null for group nodes, unknown kinds or empty input. */
export function parseNodeId(nodeId: string | null | undefined): EntityRef | null {
  if (!nodeId) return null;
  const i = nodeId.indexOf(':');
  if (i < 0) return null;
  const kind = nodeId.slice(0, i) as EntityKind;
  if (!['screen', 'instrument', 'graph', 'motion', 'asset', 'firmware'].includes(kind)) return null;
  return { kind, id: nodeId.slice(i + 1) };
}
/** Navigator tree node id for an entity: `<kind>:<id>`. */
export const nodeIdOf = (ref: EntityRef): string => `${ref.kind}:${ref.id}`;

function uniqueName(base: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  if (!names.has(base)) return base;
  const stem = base.replace(/\s+\d+$/, '');
  for (let i = 2; ; i++) if (!names.has(`${stem} ${i}`)) return `${stem} ${i}`;
}
const namesOf = (rec: Record<string, { name: string }>) => Object.values(rec).map((x) => x.name);

function cloneWidget(w: Widget): Widget {
  return { ...structuredClone(w), id: newId('w'), children: w.children?.map(cloneWidget) };
}

/** Select an entity in the shared selection store (what the inspector and the editors follow). */
export function selectEntity(ref: EntityRef | null): void {
  const sel = useSelection.getState();
  if (!ref) return;
  switch (ref.kind) {
    case 'screen': if (sel.screenId !== ref.id || sel.focus !== 'screen') sel.selectScreen(ref.id); break;
    case 'instrument': sel.selectInstrument(ref.id); break;
    case 'graph': if (sel.graphId !== ref.id || sel.focus !== 'graph') sel.selectGraph(ref.id); break;
    case 'motion': sel.selectMotion(ref.id); break;
    case 'asset': if (sel.assetId !== ref.id || sel.focus !== 'asset') sel.selectAsset(ref.id); break;
    // Firmware references have no shared-selection slot; the navigator keeps them as its own cursor only.
    case 'firmware': break;
  }
}

/** Create a new entity with defaults. Returns its ref, or null when that kind cannot be created here. */
export function addEntity(kind: EntityKind): EntityRef | null {
  const p = getProject();
  if (!p) return null;
  switch (kind) {
    case 'screen': {
      const screen: Screen = { id: newId('scr'), name: uniqueName('Screen 1', namesOf(p.screens)), kind: 'screen', background: '#000000', widgets: [] };
      applyCommand(cmd.addScreen(p, screen));
      return { kind, id: screen.id };
    }
    case 'graph': {
      const graph: DspGraph = { id: newId('gr'), name: uniqueName('Graph 1', namesOf(p.graphs)), polyphony: 1, nodes: [], edges: [], params: [] };
      applyCommand(cmd.addGraph(graph));
      return { kind, id: graph.id };
    }
    case 'instrument': {
      const name = uniqueName('Instrument 1', namesOf(p.instruments));
      const graph: DspGraph = { id: newId('gr'), name: uniqueName(`${name} graph`, namesOf(p.graphs)), polyphony: 1, nodes: [], edges: [], params: [] };
      const instrument: Instrument = { id: newId('ins'), name, category: 'custom', kind: 'graph', graphId: graph.id, presets: [], screenIds: [] };
      applyCommand(cmd.addInstrument(instrument, graph));
      return { kind, id: instrument.id };
    }
    case 'motion': {
      const motion: Motion = { id: newId('mo'), name: uniqueName('Motion 1', namesOf(p.motions)), kind: 'slide', direction: 'left', durationMs: 200, easing: 'easeInOut', tracks: [] };
      applyCommand(cmd.putMotion(motion));
      return { kind, id: motion.id };
    }
    default:
      return null; // assets are imported from files and firmware references come from the Firmware Hub
  }
}

/** Display name of an entity, or null when it does not exist in `p` (also used as the existence check). */
export function entityName(p: Project, ref: EntityRef): string | null {
  switch (ref.kind) {
    case 'screen': return p.screens[ref.id]?.name ?? null;
    case 'instrument': return p.instruments[ref.id]?.name ?? null;
    case 'graph': return p.graphs[ref.id]?.name ?? null;
    case 'motion': return p.motions[ref.id]?.name ?? null;
    case 'asset': return p.assets[ref.id]?.name ?? null;
    case 'firmware': return p.firmware.find((f) => f.id === ref.id)?.name ?? null;
  }
}

/** Whether the navigator offers Rename for this kind (everything except firmware references, whose names come from the Firmware Hub). */
export const canRename = (kind: EntityKind): boolean => kind !== 'firmware';
/** Whether the navigator offers Duplicate for this kind (screens, instruments, graphs and motions). */
export const canDuplicate = (kind: EntityKind): boolean => kind === 'screen' || kind === 'instrument' || kind === 'graph' || kind === 'motion';

/** Rename an entity as one undo step. The name is trimmed; empty or unchanged names and firmware references are ignored. */
export function renameEntity(ref: EntityRef, name: string): void {
  const p = getProject();
  const next = name.trim();
  if (!p || !next || entityName(p, ref) === next) return;
  switch (ref.kind) {
    case 'screen': applyCommand(cmd.renameScreen(ref.id, next)); break;
    case 'instrument': { const x = p.instruments[ref.id]; if (x) applyCommand({ ...cmd.addInstrument({ ...x, name: next }), label: 'Rename instrument' }); break; }
    case 'graph': { const x = p.graphs[ref.id]; if (x) applyCommand({ ...cmd.addGraph({ ...x, name: next }), label: 'Rename DSP graph' }); break; }
    case 'motion': { const x = p.motions[ref.id]; if (x) applyCommand({ ...cmd.putMotion({ ...x, name: next }), label: 'Rename motion' }); break; }
    case 'asset': { const x: Asset | undefined = p.assets[ref.id]; if (x) applyCommand({ ...cmd.putAsset({ ...x, name: next }), label: 'Rename asset' }); break; }
    case 'firmware': break;
  }
}

/**
 * Copy an entity as one undo step with fresh ids and a unique "<name> copy" name; screens are inserted right
 * after their source and get new widget ids, instruments get a copy of their DSP graph (and no screen links).
 * Returns the copy's ref, or null for kinds that cannot be duplicated or a missing source.
 */
export function duplicateEntity(ref: EntityRef): EntityRef | null {
  const p = getProject();
  if (!p) return null;
  switch (ref.kind) {
    case 'screen': {
      const src = p.screens[ref.id];
      if (!src) return null;
      const copy: Screen = { ...structuredClone(src), id: newId('scr'), name: uniqueName(`${src.name} copy`, namesOf(p.screens)), widgets: src.widgets.map(cloneWidget) };
      const add = cmd.addScreen(p, copy);
      // place the copy right after its source
      const at = p.screenOrder.indexOf(ref.id);
      const ops = add.ops.map((op) => (op.op === 'insert' && op.path[0] === 'screenOrder' && at >= 0 ? { ...op, index: at + 1 } : op));
      applyCommand({ label: `Duplicate screen "${src.name}"`, ops });
      return { kind: 'screen', id: copy.id };
    }
    case 'graph': {
      const src = p.graphs[ref.id];
      if (!src) return null;
      const copy: DspGraph = { ...structuredClone(src), id: newId('gr'), name: uniqueName(`${src.name} copy`, namesOf(p.graphs)) };
      applyCommand({ ...cmd.addGraph(copy), label: `Duplicate DSP graph "${src.name}"` });
      return { kind: 'graph', id: copy.id };
    }
    case 'instrument': {
      const src = p.instruments[ref.id];
      if (!src) return null;
      const srcGraph = src.graphId ? p.graphs[src.graphId] : undefined;
      const name = uniqueName(`${src.name} copy`, namesOf(p.instruments));
      const graph: DspGraph | undefined = srcGraph ? { ...structuredClone(srcGraph), id: newId('gr'), name: uniqueName(`${name} graph`, namesOf(p.graphs)) } : undefined;
      const copy: Instrument = { ...structuredClone(src), id: newId('ins'), name, graphId: graph?.id ?? src.graphId, screenIds: [] };
      applyCommand({ ...cmd.addInstrument(copy, graph), label: `Duplicate instrument "${src.name}"` });
      return { kind: 'instrument', id: copy.id };
    }
    case 'motion': {
      const src = p.motions[ref.id];
      if (!src) return null;
      const copy: Motion = { ...structuredClone(src), id: newId('mo'), name: uniqueName(`${src.name} copy`, namesOf(p.motions)) };
      applyCommand({ ...cmd.putMotion(copy), label: `Duplicate motion "${src.name}"` });
      return { kind: 'motion', id: copy.id };
    }
    default:
      return null;
  }
}

/**
 * Delete an entity as one undo step and clear it from the selection. Deleting a graph still used by instruments,
 * or a motion used by flow transitions, proceeds but warns with a toast (undo restores it).
 * Returns false when there is no project or the entity does not exist.
 */
export function deleteEntity(ref: EntityRef): boolean {
  const p = getProject();
  if (!p || entityName(p, ref) === null) return false;
  const sel = useSelection.getState();
  switch (ref.kind) {
    case 'screen':
      applyCommand(cmd.removeScreen(p, ref.id));
      if (sel.screenId === ref.id) sel.selectScreen(null);
      break;
    case 'instrument':
      applyCommand(cmd.removeInstrument(ref.id));
      if (sel.instrumentId === ref.id) sel.selectInstrument(null);
      break;
    case 'graph': {
      const users = Object.values(p.instruments).filter((i) => i.graphId === ref.id);
      applyCommand(cmd.removeGraph(ref.id));
      if (sel.graphId === ref.id) sel.selectGraph(null);
      if (users.length) toast.warn(`${users.length} instrument${users.length === 1 ? '' : 's'} referenced this graph`, `${users.map((u) => u.name).join(', ')} — undo to restore it.`);
      break;
    }
    case 'motion': {
      const users = p.flow.edges.filter((e) => e.motionId === ref.id).length;
      applyCommand(cmd.removeMotion(ref.id));
      if (sel.motionId === ref.id) sel.selectMotion(null);
      if (users) toast.warn(`${users} transition${users === 1 ? '' : 's'} referenced this motion`, 'Undo to restore it.');
      break;
    }
    case 'asset':
      applyCommand(cmd.removeAsset(ref.id));
      if (sel.assetId === ref.id) sel.selectAsset(null);
      break;
    case 'firmware':
      applyCommand(cmd.removeFirmwareRef(p, ref.id));
      break;
  }
  return true;
}

/** Move a screen one step up (-1) or down (+1), or to an absolute index. */
export function moveScreen(screenId: string, target: { delta: number } | { index: number }): void {
  const p = getProject();
  if (!p) return;
  const from = p.screenOrder.indexOf(screenId);
  if (from < 0) return;
  const to = 'delta' in target ? from + target.delta : target.index;
  const command = cmd.moveScreen(p, screenId, to);
  if (command.ops.length) applyCommand(command);
}
