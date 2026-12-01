/**
 * @fm1box/motion/ui — Flow Editor, Timeline and the transition / motion inspectors.
 *
 * Rules followed here:
 *   - every edit is a Command sent through applyCommand() (optimistic, undoable);
 *   - one pointer gesture = one undo step (a keyframe drag is drafted locally and committed on release;
 *     number scrubs share a coalesce key);
 *   - scrubbing and playback draw imperatively into canvases — no React render per pointer move / frame;
 *   - hardware controls come from the HardwareProfile, never from constants;
 *   - cost figures are estimates and are labelled as such.
 */
import '@xyflow/react/dist/style.css';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background, BaseEdge, Controls, EdgeLabelRenderer, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, getBezierPath,
  type Connection, type Edge, type EdgeProps, type Node, type NodeProps, type OnNodeDrag, type OnNodesChange,
} from '@xyflow/react';
import { Diamond, Flag, LayoutGrid, Pause, Play, Plus, Power, Repeat, RotateCcw, SkipBack, Trash2, TriangleAlert, Zap } from 'lucide-react';
import { ASSET_OPTIONS_SETTING, compileScreen, rasterFromWire, renderToBuffer, type RasterImage, type WireImage } from '@fm1box/canvas';
import {
  Badge, Button, Checkbox, ConfidenceBadge, EmptyState, Field, IconButton, NumberInput, Section, Select, TextInput, applyCommand, callTool, cx,
  getProject, registerInspector, registerPanels, usePanelVisible, useProject, useProjectSelector, useSelection,
} from '@fm1box/editor/ui';
import {
  cmd, displayGeometry, getHardwareProfile, newId, type Command, type Easing, type FlowEdge, type HardwareProfile, type Motion, type MotionTrack,
  type Op, type Project, type Trigger,
} from '@fm1box/project-model';
import { motionCmd } from './commands';
import { estimateMotionCost, motionEnvFor, renderTargetFromProfile, type MotionCost } from './cost';
import { EASING_IDS } from './easing';
import {
  BUTTON_EVENTS, ENCODER_EVENTS, TRIGGER_TYPES, controlsForTrigger, createFlowRuntime, formatTrigger, parseTrigger, validateFlow,
  type FlowEvent, type FlowFinding, type FlowRuntime, type FlowRuntimeState, type FlowStep,
} from './flow';
import { autoLayoutFlow, buildFlowGraph, defaultTriggerFor, flowEdgeDetour, summarizeFindings, type FlowEdgeModel, type FlowNodeModel } from './flowview';
import { GUARD_EVENT_VALUE, isValidVariableName, parseGuard } from './guard';
import {
  MOTION_DIRECTIONS, MOTION_KINDS, MOTION_PROPERTIES, WIDGET_TRACK_PROPERTIES, applyWidgetOverrides, checkMotion, createPresetMotion,
  isLayerTarget, motionDuration, motionToTracks, renderTransitionFrame, rgb565ToRgba, spriteSheetFromRaster, testPatternFrame,
  type FrameInput, type MotionEnv, type MotionProperty, type WidgetOverrides,
} from './motion';
import {
  DEFAULT_TIMELINE_LAYOUT, addKeyframe, addTrack, applyPreset, deleteKeyframe, hitTestTimeline, materializeMotion, moveKeyframe, playheadAt,
  removeTrack, rowToY, rulerStep, setKeyframe, setMotionDuration, snapTime, timeToX, timelineHeight, xToTime, type TimelineLayout,
} from './timeline';

// ---------------------------------------------------------------------------------------------
// Styles (the shell adopts this string; xyflow's own stylesheet is imported above and bundled as a file)
// ---------------------------------------------------------------------------------------------

export const motionCss = `
.fm-motion-flow { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--fm-bg); color: var(--fm-text); }
.fm-motion-flow-body { display: flex; flex: 1 1 auto; min-height: 0; }
.fm-motion-graph { position: relative; flex: 1 1 auto; min-width: 0; min-height: 120px; outline: none; }
.fm-motion-graph .react-flow { background: var(--fm-bg); }
.fm-motion-graph .react-flow__controls button { background: var(--fm-panel); color: var(--fm-text); border-bottom: 1px solid var(--fm-border); }
.fm-motion-graph .react-flow__controls button svg { fill: currentColor; }
.fm-motion-graph .react-flow__attribution { background: transparent; color: var(--fm-muted); }
.fm-motion-graph .react-flow__attribution a { color: inherit; }
.fm-motion-node { width: 132px; padding: 5px; border: 1px solid var(--fm-border); border-radius: 6px; background: var(--fm-panel); color: var(--fm-text); font-size: 11px; }
.fm-motion-node.is-selected { border-color: var(--fm-accent); }
.fm-motion-node.is-active { border-color: var(--fm-ok); box-shadow: 0 0 0 2px var(--fm-ok); }
.fm-motion-node.is-leaving { border-color: var(--fm-warn); }
.fm-motion-node.has-error { border-color: var(--fm-danger); }
.fm-motion-node-head { display: flex; align-items: center; gap: 4px; min-height: 18px; margin-bottom: 4px; }
.fm-motion-node-name { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.fm-motion-thumb { display: block; width: 120px; height: 120px; background: #000; image-rendering: pixelated; border: 1px solid var(--fm-border); }
.fm-motion-node-foot { display: flex; align-items: center; gap: 4px; margin-top: 4px; min-height: 16px; color: var(--fm-muted); }
.fm-motion-node .react-flow__handle { width: 9px; height: 9px; background: var(--fm-accent); border: 1px solid var(--fm-bg); }
.fm-motion-edge-label { position: absolute; max-width: 190px; overflow: hidden; text-overflow: ellipsis; padding: 1px 5px; border: 1px solid var(--fm-border); border-radius: 3px; background: var(--fm-panel); color: var(--fm-text); font-size: 10px; white-space: nowrap; pointer-events: all; cursor: pointer; }
.fm-motion-graph .react-flow__edgelabel-renderer { z-index: 1001; }
.fm-motion-edge-label.is-selected { border-color: var(--fm-accent); }
.fm-motion-edge-label.is-active { border-color: var(--fm-ok); color: var(--fm-ok); }
.fm-motion-edge-label.is-error { border-color: var(--fm-danger); color: var(--fm-danger); }
.fm-motion-edge-label.is-warning { border-color: var(--fm-warn); }
.fm-motion-graph .react-flow__edge-path { stroke: var(--fm-muted); stroke-width: 1.5; }
.fm-motion-graph .react-flow__edge.selected .react-flow__edge-path { stroke: var(--fm-accent); stroke-width: 2; }
.fm-motion-graph .react-flow__edge.is-active .react-flow__edge-path { stroke: var(--fm-ok); stroke-width: 2.5; }
.fm-motion-problems { max-height: 132px; overflow: auto; border-bottom: 1px solid var(--fm-border); background: var(--fm-panel); }
.fm-motion-sim { flex: 0 0 248px; overflow: auto; padding: 6px; border-left: 1px solid var(--fm-border); background: var(--fm-panel); font-size: 11px; }
.fm-motion-sim-grid { display: flex; flex-wrap: wrap; gap: 3px; margin-bottom: 6px; }
.fm-motion-sim-grid .fm-btn { min-width: 44px; padding: 2px 5px; font-size: 10px; }
.fm-motion-sim-key { min-width: 18px !important; padding: 2px 0 !important; }
.fm-motion-sim-midi .fm-row { gap: 3px; margin-bottom: 3px; }
.fm-motion-sim-midi .fm-number { width: 52px; flex: 0 0 auto; }
.fm-motion-sim-midi .fm-btn { padding: 2px 6px; font-size: 10px; }
.fm-motion-sim-midi-label { flex: 0 0 30px; color: var(--fm-muted); }
.fm-motion-sim-log { margin: 0; padding: 0; list-style: none; color: var(--fm-muted); font-family: var(--fm-mono, monospace); font-size: 10px; }
.fm-motion-sim-log li.is-nav { color: var(--fm-ok); }
.fm-motion-timeline { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--fm-bg); color: var(--fm-text); }
.fm-motion-timeline-body { display: flex; flex: 1 1 auto; min-height: 0; }
.fm-motion-preview { flex: 0 0 auto; display: flex; gap: 6px; min-height: 0; padding: 6px; border-right: 1px solid var(--fm-border); }
.fm-motion-preview canvas { display: block; flex: 0 0 auto; height: 100%; max-height: 240px; min-height: 48px; width: auto; aspect-ratio: 1 / 1; box-sizing: border-box; background: #000; image-rendering: pixelated; border: 1px solid var(--fm-border); }
.fm-motion-preview-info { flex: 0 0 132px; width: 132px; overflow: auto; color: var(--fm-muted); font-size: 10px; }
.fm-motion-tracks { flex: 1 1 auto; min-width: 0; overflow: auto; }
.fm-motion-tracks canvas { display: block; outline: none; cursor: default; }
.fm-motion-keybar-hint { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fm-muted); }
.fm-motion-keybar .fm-btn { flex: 0 0 auto; }
.fm-motion-keybar { display: flex; flex: 0 0 auto; align-items: center; gap: 6px; padding: 4px 6px; border-top: 1px solid var(--fm-border); background: var(--fm-panel); font-size: 11px; }
.fm-motion-keybar .fm-number, .fm-motion-keybar .fm-select { width: 84px; }
.fm-motion-toolbar .fm-number { width: 86px; }
.fm-motion-toolbar .fm-select { width: auto; }
.fm-motion-error { color: var(--fm-danger); font-size: 11px; }
.fm-motion-warn { color: var(--fm-warn); font-size: 11px; }
.fm-motion-muted { color: var(--fm-muted); font-size: 11px; }
.fm-motion-vars { display: grid; grid-template-columns: 1fr 84px 24px; gap: 4px; align-items: center; }
`;

// ---------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------

function profileOf(project: Project): HardwareProfile | null {
  try {
    return getHardwareProfile(project.hardwareProfileId);
  } catch {
    return null;
  }
}

function geometryOf(profile: HardwareProfile | null): { width: number; height: number } | null {
  if (!profile) return null;
  try {
    return displayGeometry(profile);
  } catch {
    return null;
  }
}

/** One coalesce key per gesture: every value of a scrub shares it; a committed value ends it. */
function useGestureKey(prefix: string): { key: () => string; next: () => void } {
  const seq = useRef(0);
  return { key: () => `${prefix}:${seq.current}`, next: () => { seq.current++; } };
}

interface ScreenFrame {
  pixels: Uint16Array;
  /** True when the screen renderer failed and a labelled synthetic pattern is shown instead. */
  placeholder: boolean;
  error?: string;
}

// ---- image assets: converted in the main process (screen.assetData, the same conversion screen.render
// uses), decoded once here and shared by every thumbnail and preview of this package ----------------
const assetCache = new Map<string, { key: string; img: RasterImage | null; error?: string }>();
const assetPending = new Set<string>();
let assetVersion = 0;
const assetListeners = new Set<() => void>();
const subscribeAssets = (cb: () => void): (() => void) => { assetListeners.add(cb); return () => { assetListeners.delete(cb); }; };
const EMPTY_ASSETS: Project['assets'] = {};

function assetKey(a: Project['assets'][string], options: unknown): string {
  return `${a.id}:${a.sha256 ?? ''}:${a.bytes}:${a.frames ?? 1}:${a.path}:${JSON.stringify((options as Record<string, unknown> | undefined)?.[a.id] ?? null)}`;
}

/**
 * Decoded image assets of the open project by asset id, for the screen renderer. The record keeps its
 * identity until an asset (or its conversion options) changes, so it can be a memo dependency.
 * Until an asset has arrived the renderer draws its missing-image placeholder, as the screen editor does.
 */
function useMotionAssets(): Record<string, RasterImage> {
  const assets = useProjectSelector((p) => p.assets, EMPTY_ASSETS);
  const options = useProjectSelector((p) => p.settings[ASSET_OPTIONS_SETTING], undefined as unknown);
  const version = useSyncExternalStore(subscribeAssets, () => assetVersion, () => assetVersion);
  useEffect(() => {
    for (const a of Object.values(assets)) {
      if (a.kind !== 'image' && a.kind !== 'icon' && a.kind !== 'sprite') continue;
      const key = assetKey(a, options);
      if (assetCache.get(a.id)?.key === key || assetPending.has(key)) continue;
      assetPending.add(key);
      callTool<WireImage>('screen.assetData', { assetId: a.id })
        .then((wire) => { assetCache.set(a.id, { key, img: rasterFromWire(wire) }); })
        .catch((err: unknown) => {
          // keep the failure (no retry loop until the asset changes); the renderer shows its missing-image
          // box and assetIssuesOf makes thumbnails and the preview say so
          assetCache.set(a.id, { key, img: null, error: err instanceof Error ? err.message : String(err) });
          console.warn(`screen.assetData failed for "${a.id}":`, err instanceof Error ? err.message : err);
        })
        .finally(() => { assetPending.delete(key); assetVersion++; for (const l of assetListeners) l(); });
    }
  }, [assets, options]);
  return useMemo(() => {
    const out: Record<string, RasterImage> = {};
    for (const a of Object.values(assets)) {
      const hit = assetCache.get(a.id);
      if (hit && hit.img && hit.key === assetKey(a, options)) out[a.id] = hit.img;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets, options, version]);
}

/**
 * Image assets the given screens use (widget `props.assetId`) that are not drawn for real yet: `loading` while
 * screen.assetData is in flight, `failed` when it failed (with its message). The renderer draws its magenta
 * missing-image box for these, so callers must say so instead of presenting the frame as the real screen.
 * `images` is the record from useMotionAssets (passed so the result is recomputed when an asset arrives).
 */
function assetIssuesOf(project: Project, screenIds: (string | null | undefined)[], images: Record<string, RasterImage>): { loading: string[]; failed: string[]; message: string | null } {
  const loading: string[] = [];
  const failed: string[] = [];
  const errors: string[] = [];
  for (const sid of screenIds) {
    const stack = [...(sid ? project.screens[sid]?.widgets ?? [] : [])];
    while (stack.length) {
      const w = stack.pop()!;
      if (w.children) stack.push(...w.children);
      const id = w.props?.assetId;
      if (typeof id !== 'string' || !id || images[id] || loading.includes(id) || failed.includes(id)) continue;
      const a = project.assets[id];
      if (!a) continue; // a dangling reference is a screen validation finding, not a loading state
      const hit = assetCache.get(id);
      if (hit && hit.img === null) { failed.push(id); errors.push(`${id}: ${hit.error ?? 'failed'}`); } else loading.push(id);
    }
  }
  const parts: string[] = [];
  if (failed.length) parts.push(`image asset(s) failed to load, drawn as magenta boxes: ${errors.join('; ')}`);
  if (loading.length) parts.push(`image asset(s) not loaded yet, drawn as magenta boxes: ${loading.join(', ')}`);
  return { loading, failed, message: parts.length ? parts.join('\n') : null };
}

const frameCache = new Map<string, { screen: unknown; images: unknown; graphs: unknown; frame: ScreenFrame }>();

/**
 * Render a screen with the canvas rasterizer (with the project's decoded image assets, so the pixels equal
 * screen.render); failures yield a clearly synthetic placeholder, never a fake screen.
 */
function renderScreen(project: Project, screenId: string, size: { width: number; height: number }, images: Record<string, RasterImage>, overrides?: WidgetOverrides): ScreenFrame {
  const patched = overrides && Object.keys(overrides).length > 0 ? applyWidgetOverrides(project, screenId, overrides) : project;
  const cacheable = patched === project;
  const key = `${project.id}:${screenId}:${size.width}x${size.height}`;
  if (cacheable) {
    const hit = frameCache.get(key);
    if (hit && hit.screen === project.screens[screenId] && hit.images === images && hit.graphs === project.graphs) return hit.frame;
  }
  let frame: ScreenFrame;
  try {
    const px = renderToBuffer(compileScreen(patched, screenId, { assets: images }));
    if (px.length !== size.width * size.height) throw new Error(`renderer produced ${px.length} pixels, expected ${size.width}x${size.height}`);
    frame = { pixels: px, placeholder: false };
  } catch (err) {
    const seed = [...screenId].reduce((s, c) => (s + c.charCodeAt(0)) % 97, 0);
    frame = { pixels: testPatternFrame(seed, size.width, size.height), placeholder: true, error: (err as Error).message };
  }
  if (cacheable) frameCache.set(key, { screen: project.screens[screenId], images, graphs: project.graphs, frame });
  return frame;
}

function drawFrame(canvas: HTMLCanvasElement | null, pixels: Uint16Array, width: number, height: number): void {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const image = ctx.createImageData(width, height);
  rgb565ToRgba(pixels, image.data);
  ctx.putImageData(image, 0, 0);
}

function costOf(project: Project, motion: Motion, profile: HardwareProfile | null): MotionCost | null {
  if (!profile) return null;
  try {
    return estimateMotionCost(motion, renderTargetFromProfile(profile), { project });
  } catch {
    return null;
  }
}

function CostBadge({ cost }: { cost: MotionCost | null }) {
  if (!cost) return <Badge tone="muted" title="The hardware profile does not establish the display, so no estimate can be made.">cost unknown</Badge>;
  const tone = cost.classification === 'ok' ? 'ok' : cost.classification === 'expensive' ? 'warn' : 'danger';
  const title = `${cost.reason}\nEstimate (inferred, not measured): ${cost.frames} frames at ${cost.redrawHz} fps, ${cost.extraRamBytes} B extra RAM, ${cost.flashBytes} B flash, about ${cost.cpuCostPerFrame.mean}x a full redraw per frame, frame time about ${cost.frameTimeMs.mean} ms (peak ${cost.frameTimeMs.peak} ms, budget ${cost.frameBudgetMs} ms).${cost.alternative ? `\nCheaper: ${cost.alternative.note}` : ''}`;
  return <Badge tone={tone} title={title}>{`${cost.classification} · est.`}</Badge>;
}

function widgetIdsOf(project: Project, screenIds: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const id of screenIds) {
    const stack = [...(id ? project.screens[id]?.widgets ?? [] : [])];
    while (stack.length) {
      const w = stack.shift()!;
      if (!out.includes(w.id)) out.push(w.id);
      if (w.children) stack.push(...w.children);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Flow Editor
// ---------------------------------------------------------------------------------------------

type ScreenFlowNode = Node<{ model: FlowNodeModel; active: boolean; leaving: boolean; width: number; height: number }, 'screen'>;
type FlowViewEdge = Edge<{ model: FlowEdgeModel; active: boolean }, 'flow'>;

function ScreenThumb({ screenId, width, height }: { screenId: string; width: number; height: number }) {
  const project = useProject();
  const images = useMotionAssets();
  const ref = useRef<HTMLCanvasElement>(null);
  const frame = useMemo(
    () => (project && project.screens[screenId] ? renderScreen(project, screenId, { width, height }, images) : null),
    // re-render the thumbnail only when this screen (or shared resources) changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project?.screens[screenId], images, project?.graphs, screenId, width, height],
  );
  const issues = useMemo(
    () => (project ? assetIssuesOf(project, [screenId], images) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project?.screens[screenId], project?.assets, images, screenId],
  );
  useEffect(() => { if (frame) drawFrame(ref.current, frame.pixels, width, height); }, [frame, width, height]);
  return (
    <canvas
      ref={ref} className="fm-motion-thumb" width={width} height={height}
      title={frame?.placeholder ? `Placeholder pattern — the screen renderer failed: ${frame.error}` : issues?.message ?? undefined}
      data-placeholder={frame?.placeholder ? 'true' : undefined}
      data-assets={issues?.failed.length ? 'failed' : issues?.loading.length ? 'loading' : undefined}
    />
  );
}

const ScreenNodeView = memo(function ScreenNodeView({ data, selected }: NodeProps<ScreenFlowNode>) {
  const m = data.model;
  return (
    <div
      className={cx('fm-motion-node', selected && 'is-selected', data.active && 'is-active', data.leaving && 'is-leaving', m.errors > 0 && 'has-error')}
      data-screen={m.id} title={m.messages.join('\n') || undefined}
    >
      <Handle type="target" position={Position.Left} />
      <div className="fm-motion-node-head">
        {m.initial ? <span title="Start screen" aria-label="Start screen"><Flag size={12} /></span> : null}
        <span className="fm-motion-node-name">{m.name}</span>
      </div>
      <ScreenThumb screenId={m.id} width={data.width} height={data.height} />
      <div className="fm-motion-node-foot">
        <Badge tone="muted">{m.kind}</Badge>
        {m.errors > 0 ? <Badge tone="danger" title={m.messages.join('\n')}>{`${m.errors} error${m.errors === 1 ? '' : 's'}`}</Badge> : null}
        {m.warnings > 0 ? <Badge tone="warn" title={m.messages.join('\n')}>{`${m.warnings} warning${m.warnings === 1 ? '' : 's'}`}</Badge> : null}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});

const FlowEdgeView = memo(function FlowEdgeView(props: EdgeProps<FlowViewEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data, selected, source, target } = props;
  const model = data?.model;
  let path: string;
  let labelX: number;
  let labelY: number;
  const detour = flowEdgeDetour({ sourceX, sourceY, targetX, targetY, selfLoop: source === target, parallelIndex: model?.parallelIndex ?? 0 });
  if (detour) {
    ({ path, labelX, labelY } = detour);
  } else {
    [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  }
  // forward edges between the same two screens share a path: stack their labels
  const stack = model && !detour ? (model.parallelIndex - (model.parallelCount - 1) / 2) * 20 : 0;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={18} />
      {model ? (
        <EdgeLabelRenderer>
          <div
            className={cx('fm-motion-edge-label', 'nodrag', 'nopan', selected && 'is-selected', data?.active && 'is-active', model.severity === 'error' && 'is-error', model.severity === 'warning' && 'is-warning')}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY + stack}px)` }}
            title={[model.label, ...model.messages].join('\n')}
            data-edge={model.id}
            onClick={(e) => {
              useSelection.getState().selectFlowEdge(model.id);
              (e.currentTarget.closest('.fm-motion-graph') as HTMLElement | null)?.focus(); // so Delete reaches the graph
            }}
          >
            {model.severity ? <TriangleAlert size={10} /> : null} {model.label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});

const NODE_TYPES = { screen: ScreenNodeView };
const EDGE_TYPES = { flow: FlowEdgeView };

interface SimView {
  state: FlowRuntimeState;
  log: FlowStep[];
  /** Transition taken most recently (stays highlighted after a cut, which has no running motion). */
  lastEdgeId: string | null;
}

/** Screen-flow graph: one node per screen, transitions as edges, with a hardware-driven simulate mode. */
export function FlowEditor() {
  const project = useProject();
  if (!project) return <EmptyState icon={<Zap size={20} />} title="No project open">Open or create a project to design its screen flow.</EmptyState>;
  if (Object.keys(project.screens).length === 0) {
    return <EmptyState icon={<Zap size={20} />} title="No screens yet">Add a screen in the Screens workspace; every screen, menu, dialog and mode becomes a node here.</EmptyState>;
  }
  return (
    <ReactFlowProvider>
      <FlowEditorInner project={project} />
    </ReactFlowProvider>
  );
}

function FlowEditorInner({ project }: { project: Project }) {
  const visible = usePanelVisible();
  const profile = useMemo(() => profileOf(project), [project.hardwareProfileId]); // eslint-disable-line react-hooks/exhaustive-deps
  const geometry = useMemo(() => geometryOf(profile) ?? { width: 240, height: 240 }, [profile]);
  const findings = useMemo(
    () => validateFlow(project, profile ?? undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project.flow, project.screens, project.screenOrder, project.motions, project.controlMap, profile],
  );
  const graph = useMemo(
    () => buildFlowGraph(project, findings, profile),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project.flow, project.screens, project.screenOrder, project.motions, findings, profile],
  );
  const selectedEdge = useSelection((s) => s.flowEdgeId);
  const selectedScreen = useSelection((s) => s.screenId);
  const [showProblems, setShowProblems] = useState(false);

  // ---- simulation -------------------------------------------------------------------------------
  const [simOn, setSimOn] = useState(false);
  const [sim, setSim] = useState<SimView | null>(null);
  const [latched, setLatched] = useState<string[]>([]);
  const runtime = useMemo<FlowRuntime | null>(
    () => (simOn ? createFlowRuntime(project, { profile }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [simOn, project.flow, project.motions, project.controlMap, project.screens, profile],
  );
  useEffect(() => {
    setLatched([]);
    setSim(runtime ? { state: runtime.getState(), log: [], lastEdgeId: null } : null);
  }, [runtime]);
  const record = useCallback((rt: FlowRuntime, steps: FlowStep[]) => {
    setSim((prev) => {
      let lastEdgeId = prev?.lastEdgeId ?? null;
      for (const s of steps) if (s.fired.length > 0) lastEdgeId = s.fired[s.fired.length - 1]!.edgeId;
      return { state: rt.getState(), log: [...(prev?.log ?? []), ...steps].slice(-8), lastEdgeId };
    });
  }, []);
  const send = useCallback((event: FlowEvent) => {
    if (runtime) record(runtime, [runtime.dispatch(event)]);
  }, [runtime, record]);
  useEffect(() => {
    if (!runtime || !visible) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number): void => {
      const dt = Math.min(250, Math.floor(now - last));
      if (dt > 0) {
        last += dt;
        const steps = runtime.tick(dt);
        if (steps.length > 0) record(runtime, steps); // re-render only when something happened
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [runtime, visible, record]);

  // ---- nodes / edges ------------------------------------------------------------------------------
  const activeScreen = sim?.state.screen ?? null;
  const transition = sim?.state.transition ?? null;
  const derivedNodes = useMemo<ScreenFlowNode[]>(() => graph.nodes.map((m) => ({
    id: m.id, type: 'screen', position: { x: m.x, y: m.y }, deletable: false, selected: !simOn && selectedScreen === m.id,
    data: { model: m, active: simOn && activeScreen === m.id, leaving: simOn && transition?.from === m.id && transition.to !== m.id, width: geometry.width, height: geometry.height },
  })), [graph.nodes, simOn, activeScreen, transition, selectedScreen, geometry]);
  const [nodes, setNodes] = useState<ScreenFlowNode[]>(derivedNodes);
  useEffect(() => { setNodes(derivedNodes); }, [derivedNodes]);
  const onNodesChange = useCallback<OnNodesChange<ScreenFlowNode>>((changes) => setNodes((ns) => changes.applyTo(ns)), []);

  const lastEdgeId = sim?.lastEdgeId ?? null;
  const edges = useMemo<FlowViewEdge[]>(() => graph.edges.map((m) => {
    // running: the motion of this transition is playing; active: it is the transition taken most recently
    const running = simOn && transition?.edgeId === m.id;
    const active = running || (simOn && lastEdgeId === m.id);
    return {
      id: m.id, source: m.source, target: m.target, type: 'flow', selected: !simOn && selectedEdge === m.id, animated: running,
      className: active ? 'is-active' : undefined, markerEnd: { type: MarkerType.ArrowClosed }, data: { model: m, active },
    };
  }), [graph.edges, selectedEdge, simOn, transition, lastEdgeId]);

  const onNodeDragStop = useCallback<OnNodeDrag<ScreenFlowNode>>((_event, _node, moved) => {
    // one command for the whole drag (several nodes when a selection is dragged)
    const ops: Op[] = [];
    for (const n of moved) {
      const before = graph.nodes.find((g) => g.id === n.id);
      const pos = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      if (before && (before.autoPlaced || before.x !== pos.x || before.y !== pos.y)) ops.push(...cmd.setFlowLayout(n.id, pos).ops);
    }
    if (ops.length > 0) applyCommand({ label: 'Arrange flow', ops });
  }, [graph.nodes]);

  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || !project.screens[c.source] || !project.screens[c.target]) return;
    const edge: FlowEdge = { id: newId('edge'), from: c.source, to: c.target, trigger: defaultTriggerFor(project, profile, c.source) };
    // A new transition changes the automatic layout (columns follow the distance from the start screen).
    // Pin every node that is still auto-placed where it is drawn now, in the same undo step, so that
    // drawing a connection never makes the other screens jump.
    const pin: Op[] = graph.nodes.filter((n) => n.autoPlaced).flatMap((n) => cmd.setFlowLayout(n.id, { x: n.x, y: n.y }).ops);
    const add = cmd.addFlowEdge(project, edge);
    applyCommand({ label: add.label, ops: [...add.ops, ...pin] });
    useSelection.getState().selectFlowEdge(edge.id);
  }, [project, profile, graph.nodes]);

  const arrange = (): void => applyCommand(buildArrangeCommand(project));
  const removeSelectedEdge = (): void => {
    // read the live selection and project: the command is index-based and must not be built from a stale render
    const id = useSelection.getState().flowEdgeId;
    const current = getProject();
    if (!id || !current || !current.flow.edges.some((e) => e.id === id)) return;
    applyCommand(cmd.removeFlowEdge(current, id));
    useSelection.getState().selectFlowEdge(null);
  };
  const summary = summarizeFindings(findings);
  const errorCount = findings.filter((f) => f.severity === 'error').length;

  return (
    <div className="fm-motion-flow" data-panel="motion.flowEditor">
      <div className="fm-toolbar fm-motion-toolbar">
        <Button icon={<Zap size={13} />} active={simOn} onClick={() => setSimOn((v) => !v)} title="Drive the flow with virtual hardware controls">Simulate</Button>
        <span className="fm-toolbar-sep" />
        <Button
          icon={<Flag size={13} />} disabled={!selectedScreen || project.flow.initial === selectedScreen || !project.screens[selectedScreen]}
          onClick={() => selectedScreen && applyCommand(cmd.setFlowInitial(selectedScreen))} title="Make the selected screen the start screen"
        >Set as start</Button>
        <IconButton label="Auto-arrange" onClick={arrange}><LayoutGrid size={14} /></IconButton>
        <IconButton label="Delete selected transition" disabled={!selectedEdge} onClick={removeSelectedEdge}><Trash2 size={14} /></IconButton>
        <span className="fm-toolbar-sep" />
        <Button active={showProblems} onClick={() => setShowProblems((v) => !v)} disabled={findings.length === 0} title="Show validation findings">
          {summary ? <Badge tone={errorCount > 0 ? 'danger' : 'warn'}>{summary}</Badge> : <Badge tone="ok">flow valid</Badge>}
        </Button>
        {!profile ? <Badge tone="warn" title="Control ids cannot be checked">hardware profile unavailable</Badge> : null}
        <span className="fm-motion-muted">Drag from a screen's right handle to another screen to add a transition.</span>
      </div>
      {showProblems && findings.length > 0 ? <ProblemList findings={findings} /> : null}
      <div className="fm-motion-flow-body">
        <div
          className="fm-motion-graph" tabIndex={-1}
          onKeyDown={(e) => {
            // xyflow's own (document-wide) delete shortcut is disabled: it would also fire while another panel has focus
            if (simOn || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
            const el = e.target as HTMLElement;
            if (el.closest('input, textarea, select, [contenteditable="true"]')) return;
            e.preventDefault();
            removeSelectedEdge();
          }}
        >
          <ReactFlow<ScreenFlowNode, FlowViewEdge>
            nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange} onNodeDragStop={onNodeDragStop} onConnect={onConnect}
            onNodeClick={(_e, n) => useSelection.getState().selectScreen(n.id)}
            onEdgeClick={(_e, e) => useSelection.getState().selectFlowEdge(e.id)}
            onPaneClick={() => { if (useSelection.getState().flowEdgeId) useSelection.getState().selectFlowEdge(null); }}
            nodesConnectable={!simOn} nodesDraggable={!simOn} fitView minZoom={0.2} maxZoom={2} deleteKeyCode={null}
          >
            <Background gap={24} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        {simOn && runtime && sim ? (
          <SimulatorPanel profile={profile} sim={sim} runtime={runtime} project={project} send={send} latched={latched} setLatched={setLatched} onReset={() => { runtime.reset(); setLatched([]); setSim({ state: runtime.getState(), log: [], lastEdgeId: null }); }} />
        ) : null}
      </div>
    </div>
  );
}

function ProblemList({ findings }: { findings: FlowFinding[] }) {
  return (
    <div className="fm-list fm-motion-problems" role="list">
      {findings.map((f, i) => (
        <div
          key={i} role="listitem" className="fm-list-item" title={f.hint}
          onClick={() => {
            if (f.edgeId) useSelection.getState().selectFlowEdge(f.edgeId);
            else if (f.screenId) useSelection.getState().selectScreen(f.screenId);
          }}
        >
          <Badge tone={f.severity === 'error' ? 'danger' : f.severity === 'warning' ? 'warn' : 'muted'}>{f.severity}</Badge>
          <span>{f.message}</span>
        </div>
      ))}
    </div>
  );
}

function SimulatorPanel(props: {
  project: Project; profile: HardwareProfile | null; sim: SimView; runtime: FlowRuntime; send: (e: FlowEvent) => void;
  latched: string[]; setLatched: (v: string[]) => void; onReset: () => void;
}) {
  const { project, profile, sim, runtime, send, latched, setLatched } = props;
  const controls = profile?.controls ?? [];
  const buttons = controls.filter((c) => c.type === 'button' || c.type === 'pad' || c.type === 'switch');
  const keys = controls.filter((c) => c.type === 'key');
  const encoders = controls.filter((c) => c.type === 'encoder');
  const held = sim.state.held;
  // press on pointer down, release on pointer up; Shift+click latches a button so it can act as a modifier
  const hold = (id: string) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (latched.includes(id)) { setLatched(latched.filter((x) => x !== id)); send({ type: 'button', control: id, action: 'release' }); return; }
      if (e.shiftKey) setLatched([...latched, id]);
      else e.currentTarget.setPointerCapture(e.pointerId);
      send({ type: 'button', control: id, action: 'press' });
    },
    onPointerUp: () => { if (!latched.includes(id) && runtime.getState().held.includes(id)) send({ type: 'button', control: id, action: 'release' }); },
    onPointerCancel: () => { if (!latched.includes(id) && runtime.getState().held.includes(id)) send({ type: 'button', control: id, action: 'release' }); },
  });
  const t = sim.state.transition;
  return (
    <div className="fm-motion-sim" data-sim="on">
      <div className="fm-row">
        <Badge tone="ok">{sim.state.screen ? project.screens[sim.state.screen]?.name ?? sim.state.screen : 'no start screen'}</Badge>
        <span className="fm-motion-muted">{sim.state.timeMs} ms</span>
      </div>
      <div className="fm-motion-muted">{t ? `${project.screens[t.from]?.name ?? t.from} → ${project.screens[t.to]?.name ?? t.to} (${t.motionId ?? 'cut'}, ${t.durationMs} ms)` : 'no transition running'}</div>
      <div className="fm-row" style={{ margin: '6px 0' }}>
        <Button icon={<Power size={12} />} onClick={() => send({ type: 'boot' })} title="Send the boot event">Boot</Button>
        <Button icon={<RotateCcw size={12} />} onClick={props.onReset} title="Back to the start screen, time 0">Reset</Button>
      </div>
      {!profile ? <div className="fm-motion-warn">Hardware profile unavailable: no virtual controls.</div> : null}
      {runtime.problems.length > 0 ? <div className="fm-motion-warn" title={runtime.problems.map((p) => p.message).join('\n')}>{runtime.problems.length} transition(s) cannot fire — see validation.</div> : null}
      <div className="fm-section-title">Buttons <span className="fm-motion-muted">(Shift+click = hold)</span></div>
      <div className="fm-motion-sim-grid">
        {buttons.map((c) => (
          <button key={c.id} type="button" className={cx('fm-btn', held.includes(c.id) && 'is-active')} data-control={c.id} title={c.id} {...hold(c.id)}>{c.label}</button>
        ))}
      </div>
      {encoders.length > 0 ? <div className="fm-section-title">Encoders</div> : null}
      {encoders.map((c) => (
        <div key={c.id} className="fm-row" style={{ marginBottom: 3 }}>
          <span style={{ flex: '1 1 auto' }} title={c.id}>{c.label}</span>
          <IconButton label={`${c.label} counter-clockwise`} variant="default" data-control={c.id} onClick={() => send({ type: 'encoder', control: c.id, action: 'ccw' })}>◀</IconButton>
          <IconButton label={`${c.label} press`} variant="default" onClick={() => send({ type: 'encoder', control: c.id, action: 'press' })}>●</IconButton>
          <IconButton label={`${c.label} clockwise`} variant="default" onClick={() => send({ type: 'encoder', control: c.id, action: 'cw' })}>▶</IconButton>
        </div>
      ))}
      {keys.length > 0 ? <div className="fm-section-title">Keys</div> : null}
      <div className="fm-motion-sim-grid">
        {keys.map((c) => (
          <button key={c.id} type="button" className={cx('fm-btn', 'fm-motion-sim-key', held.includes(c.id) && 'is-active')} data-control={c.id} title={`${c.id} (${c.label})`} {...hold(c.id)}>{c.label.replace(/\d+$/, '')}</button>
        ))}
      </div>
      <div className="fm-section-title">MIDI in <span className="fm-motion-muted">(simulated, nothing is sent)</span></div>
      <SimMidi send={send} />
      {project.flow.variables.length > 0 ? <div className="fm-section-title">State</div> : null}
      {project.flow.variables.map((v) => (
        <Field key={v.name} label={v.name}>
          <NumberInput value={sim.state.variables[v.name] ?? 0} step={1} aria-label={`Simulated value of ${v.name}`} title={`Set ${v.name} in the simulation (Enter); fires state triggers. The project is not changed.`} onChange={(value, info) => { if (info.final) send({ type: 'state', name: v.name, value }); }} />
        </Field>
      ))}
      <div className="fm-section-title">Trace</div>
      <ul className="fm-motion-sim-log">
        {sim.log.length === 0 ? <li>press a control…</li> : null}
        {sim.log.map((s, i) => (
          <li key={i} className={s.fired.length ? 'is-nav' : undefined} title={s.notes.join('\n') || undefined}>
            {s.timeMs} ms · {s.event} → {s.fired.length ? s.fired.map((f) => f.to).join(' → ') : s.outcome}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Virtual MIDI input of the simulator: events go to the flow state machine only, never to a MIDI port. */
function SimMidi({ send }: { send: (e: FlowEvent) => void }) {
  const [note, setNote] = useState(60);
  const [cc, setCc] = useState(1);
  const [ccValue, setCcValue] = useState(64);
  const [program, setProgram] = useState(0);
  return (
    <div className="fm-motion-sim-midi" data-sim-midi="">
      <div className="fm-row">
        <span className="fm-motion-sim-midi-label">Note</span>
        <NumberInput value={note} min={0} max={127} step={1} aria-label="Simulated MIDI note" title="MIDI note number for the simulated note on / off" onChange={(v) => setNote(Math.round(v))} />
        <Button data-midi="note-on" title="Simulate a MIDI note-on (nothing is sent to a device)" onClick={() => send({ type: 'midi', kind: 'note', note, on: true })}>On</Button>
        <Button data-midi="note-off" title="Simulate a MIDI note-off (nothing is sent to a device)" onClick={() => send({ type: 'midi', kind: 'note', note, on: false })}>Off</Button>
      </div>
      <div className="fm-row">
        <span className="fm-motion-sim-midi-label">CC</span>
        <NumberInput value={cc} min={0} max={127} step={1} aria-label="Simulated MIDI controller" title="MIDI controller (CC) number" onChange={(v) => setCc(Math.round(v))} />
        <NumberInput value={ccValue} min={0} max={127} step={1} aria-label="Simulated MIDI controller value" title="MIDI controller value 0-127" onChange={(v) => setCcValue(Math.round(v))} />
        <Button data-midi="cc" title="Simulate a MIDI control change (nothing is sent to a device)" onClick={() => send({ type: 'midi', kind: 'cc', controller: cc, value: ccValue })}>Send</Button>
      </div>
      <div className="fm-row">
        <span className="fm-motion-sim-midi-label">Prog</span>
        <NumberInput value={program} min={0} max={127} step={1} aria-label="Simulated MIDI program" title="MIDI program number" onChange={(v) => setProgram(Math.round(v))} />
        <Button data-midi="program" title="Simulate a MIDI program change (nothing is sent to a device)" onClick={() => send({ type: 'midi', kind: 'program', program })}>Send</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Trigger / condition / variable editors (shared by the inspector)
// ---------------------------------------------------------------------------------------------

function defaultTriggerOfType(type: Trigger['type'], project: Project, profile: HardwareProfile | null, keep: Trigger): Trigger {
  const modifier = keep.modifier ? { modifier: keep.modifier } : {};
  switch (type) {
    case 'button': return { type, ref: profile ? controlsForTrigger(profile, 'button')[0]?.id ?? '' : '', event: 'press', ...modifier };
    case 'encoder': return { type, ref: profile ? controlsForTrigger(profile, 'encoder')[0]?.id ?? '' : '', event: 'cw', ...modifier };
    case 'midi': return { type, ref: 'note:60', event: 'on' };
    case 'timer': return { type, ref: '', event: '1000' };
    case 'state': return { type, ref: project.flow.variables[0]?.name ?? '', event: 'change' };
    case 'boot': return { type, ref: '', event: 'press' };
  }
}

function TriggerEditor({ trigger, project, profile, onChange }: { trigger: Trigger; project: Project; profile: HardwareProfile | null; onChange: (t: Trigger, coalesceKey?: string) => void }) {
  const gesture = useGestureKey('flow-trigger');
  const parsed = parseTrigger(trigger);
  const controlOptions = (kind: 'button' | 'encoder'): { value: string; label: string }[] => {
    const list = profile ? controlsForTrigger(profile, kind).map((c) => ({ value: c.id, label: `${c.label} (${c.id})` })) : [];
    return list.some((o) => o.value === trigger.ref) ? list : [{ value: trigger.ref, label: trigger.ref ? `${trigger.ref} (unknown)` : '(none)' }, ...list];
  };
  const modifierOptions = [{ value: '', label: 'none' }, ...(profile ? controlsForTrigger(profile, 'modifier').filter((c) => c.type !== 'key').map((c) => ({ value: c.id, label: c.label })) : [])];
  if (trigger.modifier && !modifierOptions.some((o) => o.value === trigger.modifier)) modifierOptions.push({ value: trigger.modifier, label: `${trigger.modifier} (unknown)` });
  const set = (patch: Partial<Trigger>): void => {
    const next: Trigger = { ...trigger, ...patch };
    if (!next.modifier) delete next.modifier;
    onChange(next);
  };
  const midi = /^(note|cc|program)(?::(\d{1,3}))?$/.exec(trigger.ref);
  const midiKind = (midi?.[1] ?? 'note') as 'note' | 'cc' | 'program';
  const midiNumber = midi?.[2] === undefined ? null : Number(midi[2]);
  return (
    <>
      <Field label="Trigger">
        <Select value={trigger.type} options={TRIGGER_TYPES} aria-label="Trigger type" title="What fires this transition" onChange={(type) => onChange(defaultTriggerOfType(type, project, profile, trigger))} />
      </Field>
      {trigger.type === 'button' || trigger.type === 'encoder' ? (
        <>
          <Field label="Control" hint={!profile ? 'Hardware profile unavailable — controls cannot be listed.' : undefined}>
            <Select value={trigger.ref} options={controlOptions(trigger.type)} aria-label="Hardware control" title="Control of the FM-1 hardware profile" onChange={(ref) => set({ ref })} />
          </Field>
          <Field label="Event">
            <Select value={trigger.event} options={(trigger.type === 'button' ? BUTTON_EVENTS : ENCODER_EVENTS) as readonly string[]} aria-label="Control event" title="Which action of the control fires the transition" onChange={(event) => set({ event })} />
          </Field>
        </>
      ) : null}
      {trigger.type === 'midi' ? (
        <>
          <Field label="Message">
            <Select value={midiKind} options={['note', 'cc', 'program']} aria-label="MIDI message" title="MIDI message type" onChange={(k) => set({ ref: midiNumber === null ? k : `${k}:${midiNumber}`, event: k === 'note' ? 'on' : 'change' })} />
          </Field>
          <Field label="Number" hint={midiNumber === null ? 'any' : undefined}>
            <Checkbox checked={midiNumber !== null} label="specific" title="Match one note / controller / program number instead of any" onChange={(on) => set({ ref: on ? `${midiKind}:60` : midiKind })} />
            {midiNumber !== null ? (
              <NumberInput value={midiNumber} min={0} max={127} step={1} aria-label="MIDI number" title="Note, controller or program number (0-127)" onChange={(v, info) => { onChange({ ...trigger, ref: `${midiKind}:${v}` }, gesture.key()); if (info.final) gesture.next(); }} />
            ) : null}
          </Field>
          {midiKind === 'note' ? (
            <Field label="Event"><Select value={trigger.event === 'off' || trigger.event === 'release' ? 'off' : 'on'} options={['on', 'off']} aria-label="Note event" title="Note on or note off" onChange={(event) => set({ event })} /></Field>
          ) : null}
        </>
      ) : null}
      {trigger.type === 'timer' ? (
        <>
          <Field label="After">
            <NumberInput
              value={/^\d+$/.test(trigger.event) ? Number(trigger.event) : 0} min={0} max={3600000} step={50} unit="ms" aria-label="Timer delay" title="Delay after the screen is shown (or after the last input, when idle)"
              onChange={(v, info) => { onChange({ ...trigger, event: String(Math.round(v)) }, gesture.key()); if (info.final) gesture.next(); }}
            />
          </Field>
          <Field label="Counts"><Checkbox checked={trigger.ref === 'idle'} label="only while idle (restarts on input)" title="Restart the timer on every hardware input" onChange={(idle) => set({ ref: idle ? 'idle' : '' })} /></Field>
        </>
      ) : null}
      {trigger.type === 'state' ? (
        <Field label="Variable" hint={project.flow.variables.length === 0 ? 'Declare a state variable below first.' : 'fires when the value changes'}>
          <Select value={trigger.ref} aria-label="State variable" title="Fires when this variable changes" onChange={(ref) => set({ ref })}
            options={[...(project.flow.variables.some((v) => v.name === trigger.ref) ? [] : [{ value: trigger.ref, label: trigger.ref ? `${trigger.ref} (undeclared)` : '(none)' }]), ...project.flow.variables.map((v) => v.name)]} />
        </Field>
      ) : null}
      {trigger.type !== 'boot' ? (
        <Field label="While held"><Select value={trigger.modifier ?? ''} options={modifierOptions} aria-label="Modifier" title="Button that must be held for the trigger to fire" onChange={(modifier) => set({ modifier: modifier || undefined })} /></Field>
      ) : null}
      {!parsed.ok ? <div className="fm-motion-error" role="alert">{parsed.message}</div> : null}
    </>
  );
}

/** Guard expression field: validates on every keystroke, commits only text that parses. */
function ConditionInput({ value, variables, onCommit, onDeclare }: { value: string; variables: string[]; onCommit: (v: string) => void; onDeclare: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value;
  const parsed = parseGuard(text);
  const unknown = parsed.ok ? parsed.variables.filter((n) => n !== GUARD_EVENT_VALUE && !variables.includes(n)) : [];
  const commit = (): void => {
    if (draft === null) return;
    if (!parseGuard(draft).ok) return; // keep the draft and its error visible
    if (draft.trim() !== value.trim()) onCommit(draft.trim());
    setDraft(null);
  };
  return (
    <Field label="Condition" stacked hint={text.trim() === '' ? 'always (no condition)' : undefined}>
      <input
        type="text" spellCheck={false} className="fm-input" aria-label="Condition" title="Guard expression over state variables; Enter commits, only text that parses is stored" aria-invalid={!parsed.ok} placeholder="e.g. mode == 1 && !shift"
        value={text} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') { setDraft(null); e.stopPropagation(); }
        }}
      />
      {!parsed.ok ? <span className="fm-motion-error" role="alert">Character {parsed.error.pos + 1}: {parsed.error.message}</span> : null}
      {unknown.map((name) => (
        <span key={name} className="fm-motion-warn">
          Unknown variable “{name}” <Button onClick={() => onDeclare(name)} title={`Declare state variable ${name} (initial value 0)`}>Declare</Button>
        </span>
      ))}
    </Field>
  );
}

function VariablesEditor({ project }: { project: Project }) {
  const [name, setName] = useState('');
  const gesture = useGestureKey('flow-var-value');
  const exists = project.flow.variables.some((v) => v.name === name);
  const valid = isValidVariableName(name) && name !== GUARD_EVENT_VALUE && !exists;
  const usedBy = (n: string): string[] => project.flow.edges.filter((e) => {
    const pg = parseGuard(e.condition);
    return (pg.ok && pg.variables.includes(n)) || (e.trigger.type === 'state' && e.trigger.ref === n);
  }).map((e) => e.id);
  return (
    <Section title="State variables" defaultOpen={project.flow.variables.length > 0}>
      {project.flow.variables.length === 0 ? <div className="fm-motion-muted">No variables. Conditions compare 32-bit integer variables, e.g. “mode == 1”.</div> : null}
      <div className="fm-motion-vars">
        {project.flow.variables.map((v) => {
          const users = usedBy(v.name);
          return [
            <span key={`${v.name}:n`} className="fm-selectable" title={users.length ? `Used by ${users.join(', ')}` : 'Not used by any transition'}>{v.name}</span>,
            <NumberInput key={`${v.name}:v`} value={v.initial} step={1} min={-2147483648} max={2147483647} aria-label={`Initial value of ${v.name}`} title={`Value of ${v.name} at boot`}
              onChange={(value, info) => { applyCommand({ ...motionCmd.setFlowVariable(project, v.name, Math.round(value)), coalesceKey: gesture.key() }); if (info.final) gesture.next(); }} />,
            <IconButton key={`${v.name}:d`} label={users.length ? `Used by ${users.length} transition(s)` : `Delete ${v.name}`} disabled={users.length > 0} onClick={() => applyCommand(motionCmd.removeFlowVariable(project, v.name))}><Trash2 size={12} /></IconButton>,
          ];
        })}
      </div>
      <div className="fm-row" style={{ marginTop: 6 }}>
        <TextInput value={name} onChange={setName} placeholder="new variable" aria-label="New variable name" title="Name of a new 32-bit integer state variable" aria-invalid={name !== '' && !valid} />
        <Button icon={<Plus size={12} />} disabled={!valid} title="Declare the variable" onClick={() => { applyCommand(motionCmd.setFlowVariable(project, name, 0)); setName(''); }}>Add</Button>
      </div>
      {name !== '' && !valid ? <div className="fm-motion-error">{exists ? 'Already declared.' : 'Use letters, digits, “_” and “.”; “true”, “false” and “_value” are reserved.'}</div> : null}
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------
// Inspectors
// ---------------------------------------------------------------------------------------------

/** Inspector for the selected transition: endpoints, trigger, condition, motion, state variables. */
export function FlowEdgeInspector(props: { /** Defaults to the shared selection. */ edgeId?: string | null }) {
  const project = useProject();
  const selectedId = useSelection((s) => s.flowEdgeId);
  const edgeId = props.edgeId !== undefined ? props.edgeId : selectedId;
  if (!project) return <EmptyState title="No project open" />;
  const edge = project.flow.edges.find((e) => e.id === edgeId);
  if (!edge) return <EmptyState title="No transition selected">Select a transition in the Flow Editor.</EmptyState>;
  return <FlowEdgeForm project={project} edge={edge} />;
}

function FlowEdgeForm({ project, edge }: { project: Project; edge: FlowEdge }) {
  const profile = useMemo(() => profileOf(project), [project.hardwareProfileId]); // eslint-disable-line react-hooks/exhaustive-deps
  const findings = useMemo(() => validateFlow(project, profile ?? undefined).filter((f) => f.edgeId === edge.id), [project, profile, edge.id]);
  const update = (patch: Partial<Omit<FlowEdge, 'id'>>, coalesceKey?: string): void => applyCommand({ ...cmd.updateFlowEdge(project, edge.id, patch), coalesceKey });
  const screens = [...new Set([...project.screenOrder, ...Object.keys(project.screens)])].filter((id) => project.screens[id]).map((id) => ({ value: id, label: project.screens[id]!.name }));
  const withMissing = (id: string) => (screens.some((s) => s.value === id) ? screens : [{ value: id, label: `${id} (missing)` }, ...screens]);
  const motion = edge.motionId ? project.motions[edge.motionId] : undefined;
  const motionOptions = [{ value: '', label: 'cut (no motion)' }, ...Object.values(project.motions).map((m) => ({ value: m.id, label: m.name }))];
  if (edge.motionId && !motion) motionOptions.push({ value: edge.motionId, label: `${edge.motionId} (missing)` });
  const newMotion = (): void => {
    const m = createPresetMotion(newId('motion'), 'slide', { name: `${project.screens[edge.from]?.name ?? edge.from} → ${project.screens[edge.to]?.name ?? edge.to}` });
    applyCommand(motionCmd.putMotionOnEdge(project, m, edge.id));
  };
  return (
    <div className="fm-col" data-inspector="flowEdge">
      <Section title="Transition" collapsible={false}>
        <div className="fm-motion-muted fm-selectable">{formatTrigger(edge.trigger, profile)} · {edge.id}</div>
        <Field label="From"><Select value={edge.from} options={withMissing(edge.from)} aria-label="From screen" title="Screen the transition leaves" onChange={(from) => update({ from })} /></Field>
        <Field label="To"><Select value={edge.to} options={withMissing(edge.to)} aria-label="To screen" title="Screen the transition goes to" onChange={(to) => update({ to })} /></Field>
      </Section>
      <Section title="Trigger" collapsible={false}>
        <TriggerEditor trigger={edge.trigger} project={project} profile={profile} onChange={(trigger, key) => update({ trigger }, key)} />
        <ConditionInput
          value={edge.condition ?? ''} variables={project.flow.variables.map((v) => v.name)}
          onCommit={(v) => update({ condition: v === '' ? undefined : v })}
          onDeclare={(name) => { if (isValidVariableName(name)) applyCommand(motionCmd.setFlowVariable(project, name, 0)); }}
        />
      </Section>
      <Section title="Motion" collapsible={false}>
        <Field label="Motion"><Select value={edge.motionId ?? ''} options={motionOptions} aria-label="Motion" title="Animation played by this transition (cut = none)" onChange={(id) => update({ motionId: id === '' ? undefined : id })} /></Field>
        <div className="fm-row">
          <Button icon={<Plus size={12} />} onClick={newMotion} title="Create a slide motion and assign it to this transition (one undo step)">New motion</Button>
          {motion ? <Button onClick={() => useSelection.getState().selectMotion(motion.id)} title="Show this motion in the inspector">Edit motion</Button> : null}
          {motion ? <CostBadge cost={costOf(project, motion, profile)} /> : null}
        </div>
      </Section>
      {findings.length > 0 ? (
        <Section title="Problems" collapsible={false}>
          {findings.map((f, i) => <div key={i} className={f.severity === 'error' ? 'fm-motion-error' : 'fm-motion-warn'} title={f.hint}>{f.message}</div>)}
        </Section>
      ) : null}
      <VariablesEditor project={project} />
      <div className="fm-row">
        <Button variant="danger" icon={<Trash2 size={12} />} onClick={() => { applyCommand(cmd.removeFlowEdge(project, edge.id)); useSelection.getState().selectFlowEdge(null); }} title="Remove this transition (undoable)">Delete transition</Button>
      </div>
    </div>
  );
}

function fmtBytes(n: number): string {
  return n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`;
}

/** Inspector for the selected motion: preset, timing, sprite, estimated cost and where it is used. */
export function MotionInspector(props: { /** Defaults to the shared selection. */ motionId?: string | null }) {
  const project = useProject();
  const selectedId = useSelection((s) => s.motionId);
  const motionId = props.motionId !== undefined ? props.motionId : selectedId;
  if (!project) return <EmptyState title="No project open" />;
  const motion = motionId ? project.motions[motionId] : undefined;
  if (!motion) return <EmptyState title="No motion selected">Select a motion in the navigator or a transition with a motion.</EmptyState>;
  return <MotionForm project={project} motion={motion} />;
}

function MotionForm({ project, motion }: { project: Project; motion: Motion }) {
  const profile = useMemo(() => profileOf(project), [project.hardwareProfileId]); // eslint-disable-line react-hooks/exhaustive-deps
  const gesture = useGestureKey(`motion-dur:${motion.id}`);
  const cost = useMemo(() => costOf(project, motion, profile), [project, motion, profile]);
  const geometry = geometryOf(profile);
  const env: MotionEnv | null = geometry ? motionEnvFor(project, motion, geometry) : null;
  const put = (next: Motion, coalesceKey?: string): void => applyCommand(motionCmd.putMotion(next, coalesceKey, 'Edit motion'));
  const users = project.flow.edges.filter((e) => e.motionId === motion.id);
  const sprites = Object.values(project.assets).filter((a) => a.kind === 'sprite');
  const directional = motion.kind === 'slide' || motion.kind === 'wipe' || motion.kind === 'scroll';
  const preset = motion.tracks.length === 0;
  return (
    <div className="fm-col" data-inspector="motion">
      <Section title="Motion" collapsible={false}>
        <Field label="Name"><TextInput value={motion.name} aria-label="Motion name" title="Name shown in edge labels and lists" onCommit={(name) => put({ ...motion, name })} /></Field>
        <Field label="Kind" hint={preset ? undefined : 'explicit tracks — choosing a preset replaces them'}>
          <Select value={motion.kind} options={MOTION_KINDS as readonly string[]} aria-label="Motion kind" title="Preset (choosing one replaces explicit tracks)" onChange={(kind) => put(applyPreset(motion, kind as Motion['kind']))} />
        </Field>
        {directional && preset ? (
          <Field label="Direction"><Select value={motion.direction} options={MOTION_DIRECTIONS as readonly string[]} aria-label="Direction" title="Direction of the preset" onChange={(d) => put({ ...motion, direction: d as Motion['direction'] })} /></Field>
        ) : null}
        <Field label="Duration">
          <NumberInput value={motionDuration(motion)} min={0} max={60000} step={10} unit="ms" aria-label="Duration" title="Duration (explicit keyframes are rescaled)"
            onChange={(v, info) => { put(setMotionDuration(motion, v), gesture.key()); if (info.final) gesture.next(); }} />
        </Field>
        <Field label="Easing" hint={preset ? undefined : 'used by presets; keyframes carry their own easing'}>
          <Select value={motion.easing} options={EASING_IDS as readonly string[]} aria-label="Easing" title="Easing of the preset" onChange={(easing) => put({ ...motion, easing: easing as Easing })} />
        </Field>
        {motion.kind === 'sprite' || motion.spriteAssetId ? (
          <Field label="Sprite" hint={sprites.length === 0 ? 'No sprite assets in this project.' : undefined}>
            <Select value={motion.spriteAssetId ?? ''} aria-label="Sprite asset" title="Sprite sheet drawn by the sprite layer"
              options={[{ value: '', label: 'none' }, ...sprites.map((a) => ({ value: a.id, label: `${a.name} (${a.frames ?? '?'} frames)` }))]}
              onChange={(id) => { const { spriteAssetId: _old, ...rest } = motion; put(id === '' ? rest : { ...rest, spriteAssetId: id }); }} />
          </Field>
        ) : null}
        {preset && env ? <Button icon={<Diamond size={12} />} onClick={() => put(materializeMotion(motion, env))} title="Turn the preset into editable tracks">Convert to keyframes</Button> : null}
      </Section>
      <Section title="Cost on device (estimate)" collapsible={false}>
        {cost ? (
          <>
            <div className="fm-row"><CostBadge cost={cost} /><ConfidenceBadge level="inferred" evidence={cost.assumptions.join('\n')} /></div>
            <div className={cost.classification === 'ok' ? 'fm-motion-muted' : cost.classification === 'expensive' ? 'fm-motion-warn' : 'fm-motion-error'}>{cost.reason}</div>
            <table className="fm-table">
              <tbody>
                <tr><td>Frames</td><td>{cost.frames} at {cost.redrawHz} fps (assumed)</td></tr>
                <tr><td>Extra RAM</td><td>{fmtBytes(cost.extraRamBytes)} (two full frames would be {fmtBytes(cost.twoFullFramesBytes)})</td></tr>
                <tr><td>Flash</td><td>{fmtBytes(cost.flashBytes)}{cost.spriteFlashBytes ? ` (sprite ${fmtBytes(cost.spriteFlashBytes)})` : ''}</td></tr>
                <tr><td>Pixels / frame</td><td>{cost.pixelsPerFrame.mean} mean, {cost.pixelsPerFrame.peak} peak</td></tr>
                <tr><td>Blends / frame</td><td>{cost.blendOpsPerFrame.mean} mean, {cost.blendOpsPerFrame.peak} peak</td></tr>
                <tr><td>CPU / frame</td><td>{cost.cpuCostPerFrame.mean}× a full redraw (peak {cost.cpuCostPerFrame.peak}×)</td></tr>
                <tr data-testid="motion-cost-frametime" title={`Inferred, not measured: push ${cost.frameTimeMs.pushMean} ms (peak ${cost.frameTimeMs.pushPeak}) at a ${cost.timingBasis.displayBusHz / 1e6} MHz display bus + compose ${cost.frameTimeMs.cpuMean} ms (peak ${cost.frameTimeMs.cpuPeak}) at ${cost.timingBasis.cpuHz / 1e6} MHz. Both clocks and the cycles per pixel are assumptions.`}>
                  <td>Frame time</td>
                  <td className={cost.frames > 0 && cost.frameTimeMs.peak > cost.frameBudgetMs ? 'fm-motion-warn' : undefined}>
                    ≈{cost.frameTimeMs.mean} ms mean, {cost.frameTimeMs.peak} ms peak (budget {cost.frameBudgetMs} ms{cost.achievableHz != null ? `; ≤${cost.achievableHz} fps` : ''}) est.
                  </td>
                </tr>
              </tbody>
            </table>
            {cost.alternative ? (
              <div className="fm-row">
                <span className="fm-motion-muted">{cost.alternative.note}</span>
                <Button onClick={() => put(applyPreset(motion, cost.alternative!.kind, cost.alternative!.direction))} title="Replace this motion with the cheaper preset (undoable)">{`Use ${cost.alternative.kind}${cost.alternative.direction ? ` ${cost.alternative.direction}` : ''}`}</Button>
              </div>
            ) : null}
            {cost.findings.map((f, i) => <div key={i} className={f.severity === 'error' ? 'fm-motion-error' : 'fm-motion-warn'}>{f.message}</div>)}
          </>
        ) : <div className="fm-motion-warn">No estimate: the hardware profile does not establish the display.</div>}
      </Section>
      <Section title={`Used by ${users.length} transition${users.length === 1 ? '' : 's'}`} defaultOpen={users.length > 0}>
        <div className="fm-list">
          {users.map((e) => (
            <div key={e.id} className="fm-list-item" onClick={() => useSelection.getState().selectFlowEdge(e.id)}>
              {project.screens[e.from]?.name ?? e.from} → {project.screens[e.to]?.name ?? e.to} · {formatTrigger(e.trigger, profile)}
            </div>
          ))}
        </div>
      </Section>
      <div className="fm-row">
        <Button variant="danger" icon={<Trash2 size={12} />} title={users.length ? 'Also turns the transitions that use it into cuts' : undefined}
          onClick={() => { applyCommand(motionCmd.removeMotionAndDetach(project, motion.id)); useSelection.getState().selectMotion(null); }}>Delete motion</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------------------------

const KEYBAR_HINT = 'Drag the ruler to scrub · drag a keyframe to move it (Alt = no snapping) · double-click a track to add a keyframe · Delete removes it';

interface TimelineColors { text: string; muted: string; border: string; accent: string; panel: string; bg: string; warn: string }

function readColors(el: Element): TimelineColors {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string): string => cs.getPropertyValue(name).trim() || fallback;
  return {
    text: v('--fm-text', '#d8d8d8'), muted: v('--fm-muted', '#8a8a8a'), border: v('--fm-border', '#333'), accent: v('--fm-accent', '#4c9ffe'),
    panel: v('--fm-panel', '#1c1c1c'), bg: v('--fm-bg', '#141414'), warn: v('--fm-warn', '#e0a030'),
  };
}

/** Paint the track grid. Pure with respect to its arguments, so it can be called from pointer handlers. */
function paintTimeline(
  ctx: CanvasRenderingContext2D, tracks: readonly MotionTrack[], layout: TimelineLayout, height: number, playheadMs: number,
  selected: { track: number; key: number } | null, colors: TimelineColors,
): void {
  const W = layout.width;
  ctx.clearRect(0, 0, W, height);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, W, height);
  ctx.fillStyle = colors.panel;
  ctx.fillRect(0, 0, layout.labelWidth, height);
  ctx.fillRect(0, 0, W, layout.rulerHeight);
  ctx.font = '10px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  // ruler
  const step = rulerStep(layout);
  ctx.strokeStyle = colors.border;
  ctx.fillStyle = colors.muted;
  ctx.lineWidth = 1;
  for (let t = 0; t <= layout.durationMs; t += step) {
    const x = Math.round(timeToX(t, layout)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, layout.rulerHeight - 6); ctx.lineTo(x, height); ctx.stroke();
    // labels sit right of their tick; the last one is pulled left so it is never clipped at the edge
    const label = `${t}`;
    ctx.fillText(label, Math.min(x + 3, W - ctx.measureText(label).width - 2), layout.rulerHeight / 2);
  }
  // rows
  tracks.forEach((tr, row) => {
    const y = rowToY(row, layout);
    ctx.strokeStyle = colors.border;
    ctx.beginPath(); ctx.moveTo(0, y + layout.rowHeight + 0.5); ctx.lineTo(W, y + layout.rowHeight + 0.5); ctx.stroke();
    ctx.fillStyle = selected?.track === row ? colors.text : colors.muted;
    ctx.fillText(`${tr.target}.${tr.property}`.slice(0, 22), 6, y + layout.rowHeight / 2);
    const cy = y + layout.rowHeight / 2;
    // segment lines
    ctx.strokeStyle = colors.muted;
    for (let i = 0; i + 1 < tr.keyframes.length; i++) {
      ctx.beginPath(); ctx.moveTo(timeToX(tr.keyframes[i]!.t, layout), cy + 0.5); ctx.lineTo(timeToX(tr.keyframes[i + 1]!.t, layout), cy + 0.5); ctx.stroke();
    }
    tr.keyframes.forEach((k, i) => {
      const x = timeToX(k.t, layout);
      const isSel = selected?.track === row && selected.key === i;
      ctx.fillStyle = isSel ? colors.accent : colors.text;
      ctx.beginPath(); ctx.moveTo(x, cy - 5); ctx.lineTo(x + 5, cy); ctx.lineTo(x, cy + 5); ctx.lineTo(x - 5, cy); ctx.closePath(); ctx.fill();
    });
  });
  if (tracks.length === 0) {
    ctx.fillStyle = colors.muted;
    ctx.fillText('no tracks — this motion is a cut', layout.labelWidth + 8, layout.rulerHeight + layout.rowHeight / 2);
  }
  // playhead
  const px = Math.round(timeToX(playheadMs, layout)) + 0.5;
  ctx.strokeStyle = colors.warn;
  ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, height); ctx.stroke();
  ctx.fillStyle = colors.warn;
  ctx.fillRect(px - 4, 0, 8, 6);
}

/** Which motion the timeline edits, and between which two screens it is previewed. */
function timelineSubject(project: Project, motionId: string | null, edgeId: string | null): { motion: Motion | null; edge: FlowEdge | null; from: string | null; to: string | null } {
  const selEdge = edgeId ? project.flow.edges.find((e) => e.id === edgeId) ?? null : null;
  const motion = (motionId ? project.motions[motionId] : undefined) ?? (selEdge?.motionId ? project.motions[selEdge.motionId] : undefined) ?? null;
  const edge = motion ? (selEdge && selEdge.motionId === motion.id ? selEdge : project.flow.edges.find((e) => e.motionId === motion.id) ?? null) : selEdge;
  const order = [...new Set([...project.screenOrder, ...Object.keys(project.screens)])].filter((id) => project.screens[id]);
  const from = edge && project.screens[edge.from] ? edge.from : order[0] ?? null;
  const to = edge && project.screens[edge.to] ? edge.to : order[1] ?? order[0] ?? null;
  return { motion, edge, from, to };
}

/** Timeline for the selected motion (or the selected transition's motion): tracks, keyframes, scrubbing preview. */
export function TimelinePanel(props: { /** Default to the shared selection. */ motionId?: string | null; edgeId?: string | null }) {
  const project = useProject();
  const selectedMotion = useSelection((s) => s.motionId);
  const selectedEdgeId = useSelection((s) => s.flowEdgeId);
  const motionId = props.motionId !== undefined ? props.motionId : selectedMotion;
  const edgeId = props.edgeId !== undefined ? props.edgeId : selectedEdgeId;
  if (!project) return <EmptyState icon={<Play size={20} />} title="No project open" />;
  const subject = timelineSubject(project, motionId, edgeId);
  if (!subject.motion) {
    const motions = Object.values(project.motions);
    return (
      <EmptyState
        icon={<Play size={20} />} title={subject.edge ? 'This transition is a cut' : 'No motion selected'}
        actions={subject.edge ? (
          <Button variant="primary" icon={<Plus size={12} />} onClick={() => applyCommand(motionCmd.putMotionOnEdge(project, createPresetMotion(newId('motion'), 'slide'), subject.edge!.id))} title="Create a slide motion for this transition">Add a slide motion</Button>
        ) : undefined}
      >
        {subject.edge ? 'Give it a motion to edit it here.' : 'Select a transition in the Flow Editor or a motion in the navigator.'}
        {motions.length > 0 ? (
          <span className="fm-row" style={{ flexWrap: 'wrap', justifyContent: 'center', marginTop: 6 }}>
            {motions.slice(0, 12).map((m) => <Button key={m.id} onClick={() => useSelection.getState().selectMotion(m.id)} title={`Edit motion ${m.name}`}>{m.name}</Button>)}
          </span>
        ) : null}
      </EmptyState>
    );
  }
  return <TimelineEditor key={subject.motion.id} project={project} motion={subject.motion} edge={subject.edge} from={subject.from} to={subject.to} />;
}

function TimelineEditor({ project, motion, edge, from, to }: { project: Project; motion: Motion; edge: FlowEdge | null; from: string | null; to: string | null }) {
  const visible = usePanelVisible();
  const profile = useMemo(() => profileOf(project), [project.hardwareProfileId]); // eslint-disable-line react-hooks/exhaustive-deps
  const geometry = useMemo(() => geometryOf(profile), [profile]);
  const size = geometry ?? { width: 240, height: 240 };
  const images = useMotionAssets();
  const env = useMemo<MotionEnv>(() => motionEnvFor(project, motion, size), [project.assets, motion, size.width, size.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const tracks = useMemo(() => motionToTracks(motion, env), [motion, env]);
  const duration = motionDuration(motion);
  const cost = useMemo(() => costOf(project, motion, profile), [project, motion, profile]);
  const findings = useMemo(() => checkMotion(motion, env), [motion, env]);

  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [selected, setSelected] = useState<{ track: number; key: number } | null>(null);
  const [gridWidth, setGridWidth] = useState(640);
  const [newTarget, setNewTarget] = useState('to');
  const [newProp, setNewProp] = useState<MotionProperty>('x');
  const durGesture = useGestureKey(`motion-dur:${motion.id}`);
  const keyGesture = useGestureKey(`motion-key:${motion.id}`);

  const previewRef = useRef<HTMLCanvasElement>(null);
  const gridRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const timeLabelRef = useRef<HTMLSpanElement>(null);
  const playheadRef = useRef(0);
  const outRef = useRef<Uint16Array | null>(null);
  /** Motion being dragged (not yet committed); drawn instead of the project's motion. */
  const draftRef = useRef<Motion | null>(null);
  const dragRef = useRef<{ kind: 'scrub' } | { kind: 'key'; track: number; key: number; moved: boolean; startX: number; currentKey: number } | null>(null);

  const layout = useMemo<TimelineLayout>(() => ({ ...DEFAULT_TIMELINE_LAYOUT, width: Math.max(320, gridWidth), durationMs: duration }), [gridWidth, duration]);
  const gridHeight = timelineHeight(layout, tracks.length);

  // frames of the two screens (static unless the motion animates widgets)
  const frames = useMemo(() => {
    const widgetTargets = tracks.filter((t) => !isLayerTarget(t.target)).map((t) => t.target);
    const fromFrame = from ? renderScreen(project, from, size, images) : null;
    const toFrame = to ? renderScreen(project, to, size, images) : null;
    const provider = (screenId: string | null, fallback: Uint16Array): FrameInput => (
      widgetTargets.length > 0 && screenId ? (ov: WidgetOverrides) => renderScreen(project, screenId, size, images, ov).pixels : fallback
    );
    const a = fromFrame?.pixels ?? testPatternFrame(1, size.width, size.height);
    const b = toFrame?.pixels ?? testPatternFrame(2, size.width, size.height);
    return {
      from: provider(from, a), to: provider(to, b),
      placeholder: !fromFrame || !toFrame || fromFrame.placeholder || toFrame.placeholder,
      why: fromFrame?.error ?? toFrame?.error ?? (!fromFrame || !toFrame ? 'the project has fewer than two screens' : undefined),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.screens, images, project.graphs, from, to, tracks, size.width, size.height]);
  const assetIssues = useMemo(() => assetIssuesOf(project, [from, to], images), [project, from, to, images]);
  const spriteTracks = tracks.some((t) => t.target === 'sprite');
  // the sprite sheet as the main process converts it (screen.assetData): the same pixels motion.renderFrames uses
  const spriteImage = motion.spriteAssetId ? images[motion.spriteAssetId] : undefined;
  const sprite = useMemo(() => (spriteImage && env.sprite ? spriteSheetFromRaster(spriteImage, env.sprite) : null), [spriteImage, env.sprite]);
  const spriteMissing = spriteTracks && !sprite;

  const draw = useCallback(() => {
    const m = draftRef.current ?? motion;
    const tr = draftRef.current ? motionToTracks(m, env) : tracks;
    const t = Math.min(motionDuration(m), playheadRef.current);
    // preview; while the sprite sheet is not available the sprite layer is left out and flagged in the UI
    try {
      const out = (outRef.current ??= new Uint16Array(size.width * size.height));
      renderTransitionFrame({
        from: frames.from, to: frames.to, motion: m, tMs: t, width: size.width, height: size.height,
        ...(sprite ? { sprite, tracks: tr } : { tracks: tr.filter((x) => x.target !== 'sprite') }),
      }, out);
      drawFrame(previewRef.current, out, size.width, size.height);
    } catch (err) {
      console.warn('motion preview failed', err);
    }
    const canvas = gridRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      const dpr = globalThis.devicePixelRatio || 1;
      const h = timelineHeight(layout, tr.length);
      if (canvas.width !== Math.round(layout.width * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(layout.width * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const drag = dragRef.current;
      const sel = drag?.kind === 'key' ? { track: drag.track, key: drag.currentKey } : selected;
      paintTimeline(ctx, tr, layout, h, t, sel, readColors(canvas));
    }
    if (timeLabelRef.current) timeLabelRef.current.textContent = `${t} / ${motionDuration(m)} ms`;
  }, [motion, env, tracks, frames, sprite, layout, selected, size.width, size.height]);

  useEffect(() => { draw(); }, [draw]);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setGridWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    setGridWidth(Math.floor(el.clientWidth) || 640);
    return () => ro.disconnect();
  }, []);
  // playback: advances the playhead and repaints from requestAnimationFrame — no React state per frame
  useEffect(() => {
    if (!playing || !visible) return;
    let raf = 0;
    const started = performance.now() - (playheadRef.current >= duration ? 0 : playheadRef.current);
    const frame = (now: number): void => {
      const p = playheadAt(now - started, duration, loop);
      playheadRef.current = p.tMs;
      draw();
      if (p.finished) { setPlaying(false); return; }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, loop, duration, draw, visible]);

  const commit = (next: Motion, label: string, coalesceKey?: string): void => applyCommand(motionCmd.putMotion(next, coalesceKey, label));
  const local = (e: ReactPointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    const hit = hitTestTimeline(tracks, x, y, layout);
    e.currentTarget.focus();
    if (hit.kind === 'keyframe') {
      setPlaying(false);
      setSelected({ track: hit.track, key: hit.key });
      dragRef.current = { kind: 'key', track: hit.track, key: hit.key, moved: false, startX: x, currentKey: hit.key };
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (hit.kind === 'ruler' || hit.kind === 'track') {
      setPlaying(false);
      dragRef.current = { kind: 'scrub' };
      playheadRef.current = hit.tMs;
      e.currentTarget.setPointerCapture(e.pointerId);
      draw();
    } else if (hit.kind === 'label') {
      setSelected(tracks[hit.track]!.keyframes.length > 0 ? { track: hit.track, key: 0 } : null);
    }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current;
    if (!drag) return;
    const { x } = local(e);
    if (drag.kind === 'scrub') {
      playheadRef.current = xToTime(x, layout);
      draw();
      return;
    }
    if (!drag.moved && Math.abs(x - drag.startX) < 3) return;
    drag.moved = true;
    const others = tracks.flatMap((t, ti) => t.keyframes.filter((_k, ki) => !(ti === drag.track && ki === drag.key)).map((k) => k.t));
    const msPerPx = duration > 0 ? duration / Math.max(1, layout.width - layout.labelWidth - layout.padRight) : 0;
    const t = e.altKey ? xToTime(x, layout) : snapTime(xToTime(x, layout), { durationMs: duration, stepMs: rulerStep(layout) / 5, keyTimes: [...others, playheadRef.current], thresholdMs: msPerPx * 5 });
    const moved = moveKeyframe(motion, env, drag.track, drag.key, t);
    draftRef.current = moved.motion;
    drag.currentKey = moved.key;
    playheadRef.current = t;
    draw();
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (drag?.kind === 'key' && drag.moved && draftRef.current) {
      // the whole drag is ONE command, hence one undo step
      const next = draftRef.current;
      draftRef.current = null;
      setSelected({ track: drag.track, key: drag.currentKey });
      commit(next, 'Move keyframe');
    } else {
      draftRef.current = null;
      draw();
    }
  };
  const onDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>): void => {
    const r = e.currentTarget.getBoundingClientRect();
    const hit = hitTestTimeline(tracks, e.clientX - r.left, e.clientY - r.top, layout);
    if (hit.kind !== 'track') return;
    const added = addKeyframe(motion, env, hit.track, hit.tMs);
    if (added.key < 0) return;
    setSelected({ track: hit.track, key: added.key });
    commit(added.motion, 'Add keyframe');
  };
  const removeSelected = (): void => {
    if (!selected || !tracks[selected.track]?.keyframes[selected.key]) return;
    commit(deleteKeyframe(motion, env, selected.track, selected.key), 'Delete keyframe');
    setSelected(null);
  };

  const selKey = selected ? tracks[selected.track]?.keyframes[selected.key] : undefined;
  const selTrack = selected ? tracks[selected.track] : undefined;
  const directional = motion.kind === 'slide' || motion.kind === 'wipe' || motion.kind === 'scroll';
  const widgetIds = widgetIdsOf(project, [from, to]);
  const targetOptions = ['from', 'to', ...(env.sprite ? ['sprite'] : []), ...widgetIds];
  const propOptions = (isLayerTarget(newTarget) ? MOTION_PROPERTIES.filter((p) => p !== 'w' && p !== 'h' && (newTarget === 'sprite' || p !== 'frame')) : WIDGET_TRACK_PROPERTIES) as readonly MotionProperty[];
  const propValue = propOptions.includes(newProp) ? newProp : propOptions[0]!;
  const errors = findings.filter((f) => f.severity === 'error');

  return (
    <div className="fm-motion-timeline" data-panel="motion.timeline" data-motion={motion.id}>
      <div className="fm-toolbar fm-motion-toolbar">
        <IconButton label="To start" onClick={() => { setPlaying(false); playheadRef.current = 0; draw(); }}><SkipBack size={14} /></IconButton>
        <IconButton label={playing ? 'Pause' : 'Play'} active={playing} onClick={() => setPlaying((p) => !p)}>{playing ? <Pause size={14} /> : <Play size={14} />}</IconButton>
        <IconButton label="Loop" active={loop} onClick={() => setLoop((l) => !l)}><Repeat size={14} /></IconButton>
        <span ref={timeLabelRef} className="fm-motion-muted" style={{ minWidth: 86 }}>{`0 / ${duration} ms`}</span>
        <span className="fm-toolbar-sep" />
        <strong className="fm-selectable" title={motion.id}>{motion.name}</strong>
        <Select value={motion.kind} options={MOTION_KINDS as readonly string[]} aria-label="Preset" title="Preset (replaces explicit tracks)" onChange={(kind) => { setSelected(null); commit(applyPreset(motion, kind as Motion['kind']), 'Change preset'); }} />
        {directional && motion.tracks.length === 0 ? (
          <Select value={motion.direction} options={MOTION_DIRECTIONS as readonly string[]} aria-label="Direction" title="Direction of the preset" onChange={(d) => commit({ ...motion, direction: d as Motion['direction'] }, 'Change direction')} />
        ) : null}
        <NumberInput value={duration} min={0} max={60000} step={10} unit="ms" aria-label="Duration" title="Duration"
          onChange={(v, info) => { commit(setMotionDuration(motion, v), 'Change duration', durGesture.key()); if (info.final) durGesture.next(); }} />
        <Select value={motion.easing} options={EASING_IDS as readonly string[]} aria-label="Easing" title="Easing of the preset" onChange={(easing) => commit({ ...motion, easing: easing as Easing }, 'Change easing')} />
        <span className="fm-toolbar-sep" />
        <CostBadge cost={cost} />
        {errors.length > 0 ? <Badge tone="danger" title={errors.map((f) => f.message).join('\n')}>{`${errors.length} problem${errors.length === 1 ? '' : 's'}`}</Badge> : null}
        {!geometry ? <Badge tone="warn" title="The hardware profile does not establish the display size; 240×240 is assumed for this preview only.">display size unknown</Badge> : null}
      </div>
      <div className="fm-motion-timeline-body">
        <div className="fm-motion-preview">
          <canvas ref={previewRef} width={size.width} height={size.height} aria-label="Transition preview" title="Preview at the playhead: the same compositor as motion.renderFrames, both screens from the screen renderer" />
          <div className="fm-motion-preview-info">
            {edge ? `${project.screens[edge.from]?.name ?? edge.from} → ${project.screens[edge.to]?.name ?? edge.to} · ${formatTrigger(edge.trigger, profile)}` : 'not used by a transition — previewing the first two screens'}
            {frames.placeholder ? <div className="fm-motion-warn" title={frames.why}>placeholder pattern shown — screen could not be rendered</div> : null}
            {assetIssues.message ? <div className="fm-motion-warn" data-assets-issue={assetIssues.failed.length ? 'failed' : 'loading'} title={assetIssues.message}>{assetIssues.failed.length ? 'image assets failed to load (magenta boxes)' : 'image assets not loaded yet (magenta boxes)'}</div> : null}
            {spriteMissing ? <div className="fm-motion-warn" data-sprite-missing="">{motion.spriteAssetId ? 'sprite layer not shown: the sprite sheet is not loaded or is not an RGB565 sheet of the asset frame size' : 'sprite layer not shown: no sprite asset'}</div> : null}
          </div>
        </div>
        <div className="fm-motion-tracks" ref={wrapRef}>
          <canvas
            ref={gridRef} tabIndex={0} style={{ width: layout.width, height: gridHeight }} aria-label="Timeline tracks and keyframes" title={KEYBAR_HINT}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick}
            onKeyDown={(e) => {
              if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeSelected(); }
              else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); setPlaying((p) => !p); }
            }}
          />
        </div>
      </div>
      <div className="fm-motion-keybar">
        {selKey && selTrack && selected ? (
          <>
            <Diamond size={11} /> <span>{selTrack.target}.{selTrack.property}</span>
            <NumberInput value={selKey.t} min={0} max={duration} step={1} unit="ms" aria-label="Keyframe time" title="Time of the selected keyframe"
              onChange={(v, info) => { const r = moveKeyframe(motion, env, selected.track, selected.key, v); setSelected({ track: selected.track, key: r.key }); commit(r.motion, 'Move keyframe', keyGesture.key()); if (info.final) keyGesture.next(); }} />
            <NumberInput value={selKey.value} min={-32768} max={32767} step={1} aria-label="Keyframe value" title="Value of the selected keyframe (px, or 0-255 for opacity)"
              onChange={(v, info) => { commit(setKeyframe(motion, env, selected.track, selected.key, { value: v }), 'Edit keyframe', keyGesture.key()); if (info.final) keyGesture.next(); }} />
            <Select value={selKey.easing ?? 'linear'} options={EASING_IDS as readonly string[]} aria-label="Keyframe easing" title="Easing towards the next keyframe" onChange={(easing) => commit(setKeyframe(motion, env, selected.track, selected.key, { easing: easing as Easing }), 'Edit keyframe')} />
            <IconButton label="Delete keyframe" onClick={removeSelected}><Trash2 size={12} /></IconButton>
            <IconButton label="Delete track" onClick={() => { commit(removeTrack(motion, env, selected.track), 'Delete track'); setSelected(null); }}><Trash2 size={12} /></IconButton>
          </>
        ) : null}
        <span className="fm-motion-keybar-hint" title={KEYBAR_HINT}>{selKey && selTrack && selected ? '' : `${KEYBAR_HINT}${motion.tracks.length === 0 && motion.kind !== 'custom' ? ' · editing a preset converts it to keyframes' : ''}`}</span>
        <Select value={newTarget} options={targetOptions} aria-label="New track target" title="Layer or widget for a new track" onChange={setNewTarget} />
        <Select value={propValue} options={propOptions} aria-label="New track property" title="Property animated by a new track" onChange={(p) => setNewProp(p)} />
        <Button icon={<Plus size={12} />} onClick={() => { const r = addTrack(motion, env, newTarget, propValue); setSelected({ track: r.track, key: 0 }); commit(r.motion, 'Add track'); }} title="Add a track for the chosen target and property">Track</Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------

/**
 * Register the motion UI with the shell.
 *   motion.flowEditor          center of the Motion workspace
 *   motion.flowEditor.screens  the same editor docked at the bottom of the Screens workspace
 *                              (a PanelDef has one dock location, so the second placement needs its own id)
 *   motion.timeline            bottom of the Motion workspace, front tab (ahead of panels shown in every
 *                              workspace, such as the build log)
 *   motion.timeline.screens    the same timeline at the bottom of the Screens workspace, behind the flow
 *                              (a PanelDef has one order, so the second placement needs its own id)
 * plus the `flowEdge` and `motion` inspectors.
 */
export function registerMotionUi(): void {
  registerPanels([
    // order below the screen editor's 10: in the Motion workspace the flow graph is the front centre tab
    { id: 'motion.flowEditor', title: 'Flow', component: FlowEditor, location: 'center', workspaces: ['motion'], order: 5 },
    { id: 'motion.flowEditor.screens', title: 'Flow', component: FlowEditor, location: 'bottom', workspaces: ['screens'], order: 40 },
    { id: 'motion.timeline', title: 'Timeline', component: TimelinePanel, location: 'bottom', workspaces: ['motion'], order: 5 },
    { id: 'motion.timeline.screens', title: 'Timeline', component: TimelinePanel, location: 'bottom', workspaces: ['screens'], order: 50 },
  ]);
  registerInspector('flowEdge', FlowEdgeInspector);
  registerInspector('motion', MotionInspector);
}

/** Exposed for tests and for hosts that want to build the same command the UI builds. */
export function buildArrangeCommand(project: Project): Command {
  return { label: 'Auto-arrange flow', ops: Object.entries(autoLayoutFlow(project)).flatMap(([id, pos]) => cmd.setFlowLayout(id, pos).ops) };
}
