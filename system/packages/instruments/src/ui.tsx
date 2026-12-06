/**
 * @fm1box/instruments/ui — instrument library, node-based DSP graph editor and the instrument / node /
 * graph inspectors.
 *
 * Rules followed here:
 *   - every edit is a Command through applyCommand() (optimistic, undoable); nothing waits for IPC or AI;
 *   - slider / scrub gestures use a coalesce key, so one drag is one undo step;
 *   - validation and cost run locally on every change (pure compiler) and are shown where they apply;
 *   - cost figures are estimates and carry an "inferred" badge; official / community engines are badged
 *     with their tier, licence and provenance and are never presented as fBox DSP;
 *   - live audio belongs to the Twin: audition buttons call the `twin.audition` tool and are hidden when
 *     that tool is not registered.
 */
import '@xyflow/react/dist/style.css';
import {ImportInstrumentPackage,InstrumentPackageActions} from './PackageActions';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import {
  Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Connection, type Edge, type Node, type NodeProps, type OnNodeDrag, type OnNodesChange,
} from '@xyflow/react';
import { AudioLines, Cpu, FileCode2, LayoutGrid, Music2, Play, Plus, Save, SlidersHorizontal, Trash2, TriangleAlert, Waypoints } from 'lucide-react';
import {
  Badge, Button, Checkbox, ConfidenceBadge, EmptyState, Field, IconButton, NumberInput, ProgressBar, Section, Select, Slider, TextInput,
  applyCommand, cx, getBridge, getProject, invokeTool, registerInspector, registerPanels, toast, useProject, useSelection,
} from '@fm1box/editor/ui';
import { cmd, newId, type Command, type DspGraph, type Instrument, type Project } from '@fm1box/project-model';
import { allComponents, getComponent, searchCatalog } from './catalog';
import { currentValues, customKernelsOf, dspCmd } from './commands';
import type { Finding } from './compiler';
import { manifestFromKernel, type ComponentManifest } from './manifest';
import { autoLayout } from './patches';
import { KernelSet } from './registry';
import {
  DSP_NODE_MIME, INSTRUMENT_MIME, NODE_PARAM_ROWS, PORT_COLORS, addCatalogEntryCommand, addNodeCommand, analyzeGraph, buildGraphView, connectCommand,
  deleteSelectionCommand, exposeNodeParamCommand, formatBytes, formatParamValue, handleKind, newInstrumentCommand, normToParam, paramStep, paramToNorm,
  type GraphView, type NodeView, type ParamView,
} from './ui-model';

export { DSP_NODE_MIME, INSTRUMENT_MIME } from './ui-model';

// ---------------------------------------------------------------------------------------------
// Styles (the shell injects this string; xyflow's stylesheet is imported above and bundled as a file)
// ---------------------------------------------------------------------------------------------

/** Stylesheet of the instrument library, DSP graph editor and inspectors (`.fm-dsp*`, `.fm-inst*`); the shell injects it once. */
export const instrumentsCss = `
.fm-dsp { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--fm-bg); color: var(--fm-text); }
.fm-dsp-graph { position: relative; flex: 1 1 auto; min-height: 120px; outline: none; }
.fm-dsp-graph .react-flow { background: var(--fm-bg); }
.fm-dsp-graph .react-flow__controls button { background: var(--fm-panel); color: var(--fm-text); border-bottom: 1px solid var(--fm-border); }
.fm-dsp-graph .react-flow__controls button svg { fill: currentColor; }
.fm-dsp-graph .react-flow__attribution { background: transparent; color: var(--fm-muted); }
.fm-dsp-graph .react-flow__edge-text { fill: var(--fm-text); font-size: 10px; }
.fm-dsp-graph .react-flow__edge-textbg { fill: var(--fm-panel); }
.fm-dsp-node { width: 190px; border: 1px solid var(--fm-border-strong); border-radius: 6px; background: var(--fm-panel); color: var(--fm-text); font-size: 11px; }
.fm-dsp-node.is-selected { border-color: var(--fm-accent); box-shadow: var(--fm-focus); }
.fm-dsp-node.has-error { border-color: var(--fm-danger); }
.fm-dsp-node.is-unknown { border-style: dashed; }
.fm-dsp-node-head { display: flex; align-items: center; gap: 4px; padding: 3px 6px; border-bottom: 1px solid var(--fm-border); border-radius: 5px 5px 0 0; background: var(--fm-panel-2); }
.fm-dsp-node-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--fm-text-strong); }
.fm-dsp-node-type { color: var(--fm-muted); font-family: var(--fm-mono); font-size: 10px; }
.fm-dsp-ports { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
.fm-dsp-ports > div { display: flex; flex-direction: column; min-width: 0; }
.fm-dsp-port { position: relative; height: 20px; line-height: 20px; padding: 0 9px; white-space: nowrap; }
.fm-dsp-port.is-out { text-align: right; }
.fm-dsp-port.is-required:not(.is-connected) { color: var(--fm-danger); }
.fm-dsp-node .react-flow__handle { width: 9px; height: 9px; border: 1px solid var(--fm-bg); background: var(--fm-port, var(--fm-muted)); }
.fm-dsp-node .react-flow__handle.connectingto:not(.valid) { background: var(--fm-danger); }
.fm-dsp-param { position: relative; display: grid; grid-template-columns: 58px 1fr 52px; align-items: center; gap: 4px; height: 20px; padding: 0 9px; }
.fm-dsp-param-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fm-muted); }
.fm-dsp-param.is-modulated .fm-dsp-param-name { color: ${PORT_COLORS.control}; }
.fm-dsp-param input[type="range"] { width: 100%; min-width: 0; height: 12px; margin: 0; }
.fm-dsp-param-value { overflow: hidden; text-align: right; white-space: nowrap; font-family: var(--fm-mono); font-size: 10px; }
.fm-dsp-node-foot { display: flex; align-items: center; gap: 4px; padding: 2px 6px; border-top: 1px solid var(--fm-border); color: var(--fm-muted); font-size: 10px; }
.fm-dsp-problems { max-height: 132px; overflow: auto; border-bottom: 1px solid var(--fm-border); background: var(--fm-panel); }
.fm-dsp-problem { display: flex; gap: 6px; padding: 3px 8px; cursor: pointer; }
.fm-dsp-problem:hover { background: rgba(255, 255, 255, 0.045); }
.fm-dsp-hint { color: var(--fm-muted); }
.fm-dsp-legend { display: inline-flex; align-items: center; gap: 4px; color: var(--fm-muted); }
.fm-dsp-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; }
.fm-inst-lib { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.fm-inst-lib-body { flex: 1 1 0; min-height: 0; overflow: auto; }
.fm-inst-item { display: grid; grid-template-columns: 1fr auto; gap: 2px 6px; padding: 4px 8px; border-bottom: 1px solid var(--fm-border); cursor: grab; }
.fm-inst-item:hover { background: rgba(255, 255, 255, 0.045); }
.fm-inst-item.is-selected { background: var(--fm-accent-soft); box-shadow: inset 2px 0 0 var(--fm-accent); }
.fm-inst-item-name { font-weight: 600; color: var(--fm-text-strong); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fm-inst-item-meta { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--fm-muted); font-size: var(--fm-font-size-sm); }
.fm-inst-item-desc { grid-column: 1 / -1; color: var(--fm-muted); font-size: var(--fm-font-size-sm); }
.fm-inst-evidence { margin: 0; padding-left: 16px; color: var(--fm-muted); font-size: var(--fm-font-size-sm); }
.fm-inst-evidence code { font-family: var(--fm-mono); color: var(--fm-text); }
.fm-inst-param-row { display: grid; grid-template-columns: 1fr 76px; gap: 6px; align-items: center; }
.fm-inst-preset { display: flex; align-items: center; gap: 4px; padding: 2px 0; }
.fm-inst-preset > .fm-input { flex: 1 1 auto; min-width: 0; }
`;

// ---------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------

const TIER_BADGE: Record<ComponentManifest['tier'], { label: string; tone: 'accent' | 'ok' | 'warn' | 'muted'; title: string }> = {
  'fm1box-builtin': { label: 'fBox', tone: 'accent', title: 'fBox original: built from fBox DSP kernels. Not an engine of the official firmware.' },
  official: { label: 'official', tone: 'ok', title: 'Engine of the official M-VAVE firmware (catalogue entry and parameter schema; fBox cannot render it).' },
  community: { label: 'community', tone: 'warn', title: 'Engine of a community firmware (catalogue entry and parameter schema; fBox cannot render it).' },
  custom: { label: 'custom', tone: 'muted', title: 'Custom node defined in this project (runs through the interpreter on the host).' },
};

/** Whether a tool is registered in the main process (false until known, and during server rendering). */
export function useToolAvailable(name: string): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let alive = true;
    try {
      void getBridge().listTools().then((tools) => { if (alive) setAvailable(tools.some((t) => t.name === name)); }).catch(() => undefined);
    } catch { /* no bridge (tests, storybook) */ }
    return () => { alive = false; };
  }, [name]);
  return available;
}

/** A fresh coalesce key per pointer gesture, so each drag of a control is exactly one undo step. */
function useGestureKey(prefix: string): { key: () => string; begin: () => void } {
  const seq = useRef(0);
  return { key: () => `${prefix}:${seq.current}`, begin: () => { seq.current++; } };
}

function audition(target: { graphId?: string; instrumentId?: string }, note = 60): void {
  void invokeTool('twin.audition', { ...target, note, velocity: 100, ms: 600 }).then((r) => {
    if (!r.ok) toast(`Audition failed: ${r.error.message}`, { kind: 'error', detail: r.error.hint });
  });
}

function findingTone(f: Finding): 'danger' | 'warn' | 'muted' {
  return f.severity === 'error' ? 'danger' : f.severity === 'warning' ? 'warn' : 'muted';
}

function FindingList({ findings, onPick }: { findings: Finding[]; onPick?: (f: Finding) => void }) {
  if (!findings.length) return <div className="fm-muted">No findings.</div>;
  return (
    <div>
      {findings.map((f, i) => (
        <div key={`${f.code}:${i}`} className="fm-dsp-problem" data-code={f.code} onClick={() => onPick?.(f)}>
          <Badge tone={findingTone(f)}>{f.severity}</Badge>
          <span>{f.message}{f.hint ? <span className="fm-dsp-hint"> — {f.hint}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

/** One parameter editor: slider + numeric field (enum: select, bool: checkbox). */
function ParamControl({ def, value, onChange, disabled }: { def: ParamView['def'] | (ParamView['def'] & { cc?: number }); value: number; onChange: (value: number, key: string) => void; disabled?: boolean }) {
  const gesture = useGestureKey(`param:${def.id}`);
  if (def.options) {
    return <Select value={String(Math.round(value))} disabled={disabled} aria-label={def.name} title={`${def.name}: choose an option`} options={def.options.map((label, i) => ({ value: String(i), label }))} onChange={(v) => { gesture.begin(); onChange(Number(v), gesture.key()); }} />;
  }
  if (def.type === 'bool') return <Checkbox checked={value >= 0.5} disabled={disabled} aria-label={def.name} title={`${def.name}: on / off`} onChange={(on) => { gesture.begin(); onChange(on ? 1 : 0, gesture.key()); }} />;
  return (
    <div className="fm-inst-param-row">
      <Slider
        min={0} max={1} step={0.001} value={paramToNorm(def, value)} disabled={disabled} aria-label={def.name}
        title={`${def.name}: ${def.min}..${def.max}${def.unit ? ' ' + def.unit : ''} (drag; one drag is one undo step)`}
        onPointerDown={gesture.begin} onChange={(t) => onChange(normToParam(def, t), gesture.key())}
      />
      <NumberInput
        value={value} min={def.min} max={def.max} step={paramStep(def)} unit={def.unit} disabled={disabled} aria-label={`${def.name} value`}
        title={`${def.name}: drag sideways to scrub (Shift fine, Ctrl coarse), click to type, Up/Down to step`}
        onScrubStart={gesture.begin} onChange={(v, info) => { if (!info.scrubbing) gesture.begin(); onChange(v, gesture.key()); }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// DSP graph editor
// ---------------------------------------------------------------------------------------------

type DspFlowNode = Node<{ view: NodeView; graphId: string }, 'dsp'>;
type DspFlowEdge = Edge;

const DspNodeView = memo(function DspNodeView({ data, selected }: NodeProps<DspFlowNode>) {
  const { view, graphId } = data;
  const gesture = useGestureKey(`node-param:${view.id}`);
  const shown = view.params.filter((p) => !p.def.static).slice(0, NODE_PARAM_ROWS);
  const hidden = view.params.length - shown.length;
  const setParam = (param: string, value: number): void => {
    const project = getProject();
    if (project?.graphs[graphId]) applyCommand(cmd.setNodeParam(project, graphId, view.id, param, value, `${gesture.key()}:${param}`));
  };
  const problems = [...view.errors, ...view.warnings];
  return (
    <div
      className={cx('fm-dsp-node', selected && 'is-selected', view.errors.length > 0 && 'has-error', !view.known && 'is-unknown')}
      data-node={view.id} data-type={view.type} title={problems.map((f) => f.message).join('\n') || undefined}
    >
      <div className="fm-dsp-node-head">
        <span className="fm-dsp-node-title">{view.title}</span>
        <span className="fm-dsp-node-type">{view.type}</span>
        {view.errors.length > 0 ? <Badge tone="danger" title={view.errors.map((f) => f.message).join('\n')}>{String(view.errors.length)}</Badge> : null}
        {view.warnings.length > 0 ? <Badge tone="warn" title={view.warnings.map((f) => f.message).join('\n')}>{String(view.warnings.length)}</Badge> : null}
      </div>
      <div className="fm-dsp-ports">
        <div>
          {view.inputs.map((p) => (
            <div key={p.id} className={cx('fm-dsp-port', p.required && 'is-required', p.connected && 'is-connected')} title={`${p.name} (${p.kind}${p.required ? ', required' : ''})`}>
              <Handle type="target" position={Position.Left} id={`in:${p.id}`} style={{ ['--fm-port' as string]: PORT_COLORS[p.kind] }} data-kind={p.kind} />
              {p.id}
            </div>
          ))}
        </div>
        <div>
          {view.outputs.map((p) => (
            <div key={p.id} className="fm-dsp-port is-out" title={`${p.name} (${p.kind})`}>
              {p.id}
              <Handle type="source" position={Position.Right} id={`out:${p.id}`} style={{ ['--fm-port' as string]: PORT_COLORS[p.kind] }} data-kind={p.kind} />
            </div>
          ))}
        </div>
      </div>
      {shown.map((p) => (
        <div key={p.def.id} className={cx('fm-dsp-param', p.modulated && 'is-modulated')} title={`${p.def.name}: ${p.def.min}..${p.def.max}${p.def.unit ? ' ' + p.def.unit : ''}${p.modulated ? ' — modulated (this is the base value)' : ''}${p.exposedAs ? ` — exposed as "${p.exposedAs}"` : ''}`}>
          <Handle type="target" position={Position.Left} id={`in:${p.def.id}`} style={{ ['--fm-port' as string]: PORT_COLORS.control }} data-kind="control" />
          <span className="fm-dsp-param-name">{p.def.id}</span>
          <input
            type="range" className="fm-slider nodrag nowheel" min={0} max={1} step={0.001} value={paramToNorm(p.def, p.value)} aria-label={`${view.id} ${p.def.name}`}
            title={`${p.def.name}: drag to set the base value`}
            onPointerDown={gesture.begin} onChange={(e) => setParam(p.def.id, normToParam(p.def, Number(e.target.value)))}
          />
          <span className="fm-dsp-param-value">{formatParamValue(p.def, p.value)}</span>
        </div>
      ))}
      <div className="fm-dsp-node-foot">
        {view.scope ? <Badge tone="muted" title={view.scope === 'voice' ? 'Runs once per voice' : 'Runs once (shared by all voices)'}>{view.scope}</Badge> : null}
        {view.cost ? <span title="Estimated from the kernel IR; not measured on hardware">{`${Math.round(view.cost.opsPerSample)} ops · ${formatBytes(view.cost.ramBytes)}`}</span> : <span>unknown node type</span>}
        {view.cost ? <ConfidenceBadge level="inferred" compact evidence="Counted from the kernel IR; not measured on an FM-1." /> : null}
        {hidden > 0 ? <span title="More parameters in the inspector">{`+${hidden}`}</span> : null}
      </div>
    </div>
  );
});

const NODE_TYPES = { dsp: DspNodeView };

/** Props of `DspGraphEditor`. */
export interface DspGraphEditorProps {
  /** Graph to show; defaults to the selected graph, then the selected instrument's graph, then the first graph. */
  graphId?: string;
  /** Fixed canvas size. Only needed where the container cannot be measured (server rendering, snapshots). */
  fixedSize?: { width: number; height: number };
}

/** The graph the editor and inspectors act on. */
function useActiveGraphId(project: Project | null, explicit?: string): string | null {
  const selectedGraph = useSelection((s) => s.graphId);
  const selectedInstrument = useSelection((s) => s.instrumentId);
  if (!project) return null;
  if (explicit && project.graphs[explicit]) return explicit;
  if (selectedGraph && project.graphs[selectedGraph]) return selectedGraph;
  const viaInstrument = selectedInstrument ? project.instruments[selectedInstrument]?.graphId : undefined;
  if (viaInstrument && project.graphs[viaInstrument]) return viaInstrument;
  return Object.keys(project.graphs)[0] ?? null;
}

/** Node-based DSP editor: typed ports, drag-and-drop from the library, live validation and cost. */
export function DspGraphEditor({ graphId, fixedSize }: DspGraphEditorProps) {
  const project = useProject();
  const active = useActiveGraphId(project, graphId);
  if (!project) return <EmptyState icon={<Waypoints size={20} />} title="No project open">Open or create a project to design instruments.</EmptyState>;
  const graph = active ? project.graphs[active] : undefined;
  if (!graph) {
    return (
      <EmptyState
        icon={<Waypoints size={20} />} title="No DSP graph yet"
        actions={<Button variant="primary" icon={<Plus size={13} />} onClick={() => createBlankInstrument()} title="Create an empty graph instrument (just an output node) and open its graph">New instrument</Button>}
      >Add an instrument from the library, or start an empty one. Its DSP graph opens here.</EmptyState>
    );
  }
  // With a fixed size (server rendering) the nodes must be in the flow store before the first render.
  const initialNodes = fixedSize ? toFlowNodes(buildGraphView(project, graph), graph.id, []) : undefined;
  return (
    <ReactFlowProvider initialNodes={initialNodes} initialWidth={fixedSize?.width} initialHeight={fixedSize?.height}>
      <GraphEditorInner project={project} graph={graph} fixedSize={fixedSize} />
    </ReactFlowProvider>
  );
}

function toFlowNodes(view: GraphView, graphId: string, selected: string[]): DspFlowNode[] {
  return view.nodes.map((n) => ({
    id: n.id, type: 'dsp', position: { x: n.x, y: n.y }, selected: selected.includes(n.id), deletable: false,
    initialWidth: 190, initialHeight: n.height, data: { view: n, graphId },
  }));
}

function createBlankInstrument(): void {
  const project = getProject();
  if (!project) return;
  const made = newInstrumentCommand(project);
  applyCommand(made.command);
  useSelection.getState().selectInstrument(made.instrumentId);
  useSelection.getState().selectGraph(made.graphId);
}

function GraphEditorInner({ project, graph, fixedSize }: { project: Project; graph: DspGraph; fixedSize?: { width: number; height: number } }) {
  const flow = useReactFlow<DspFlowNode, DspFlowEdge>();
  const selectedNodes = useSelection((s) => s.nodeIds);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const canAudition = useToolAvailable('twin.audition');
  const amountGesture = useGestureKey(`edge-amount:${graph.id}`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const view: GraphView = useMemo(() => buildGraphView(project, graph), [graph, project.hardwareProfileId, project.settings]);
  const edgeView = selectedEdge ? view.edges.find((e) => e.id === selectedEdge) : undefined;

  const derivedNodes = useMemo<DspFlowNode[]>(() => toFlowNodes(view, graph.id, selectedNodes), [view, selectedNodes, graph.id]);
  const [nodes, setNodes] = useState<DspFlowNode[]>(derivedNodes);
  useEffect(() => { setNodes(derivedNodes); }, [derivedNodes]);
  const onNodesChange = useCallback<OnNodesChange<DspFlowNode>>((changes) => setNodes((ns) => changes.applyTo(ns)), []);

  const edges = useMemo<DspFlowEdge[]>(() => view.edges.map((e) => ({
    id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, selected: selectedEdge === e.id,
    label: e.label ?? undefined, animated: e.kind === 'event', markerEnd: { type: MarkerType.ArrowClosed, color: e.broken ? '#e5534b' : PORT_COLORS[e.kind] },
    style: { stroke: e.broken ? '#e5534b' : PORT_COLORS[e.kind], strokeWidth: selectedEdge === e.id ? 2.5 : 1.5, strokeDasharray: e.kind === 'control' ? '5 3' : undefined },
  })), [view.edges, selectedEdge]);

  const onNodeDragStop = useCallback<OnNodeDrag<DspFlowNode>>((_event, _node, moved) => {
    const current = getProject();
    const g = current?.graphs[graph.id];
    if (!current || !g) return;
    const ops: Command['ops'] = [];
    for (const n of moved) {
      const before = g.nodes.find((x) => x.id === n.id);
      const pos = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      if (before && (before.pos.x !== pos.x || before.pos.y !== pos.y)) ops.push(...cmd.moveNode(current, graph.id, n.id, pos).ops);
    }
    if (ops.length) applyCommand({ label: moved.length === 1 ? 'Move node' : 'Move nodes', ops });
  }, [graph.id]);

  /** Same rule the compiler applies; shown while dragging so mismatching ports light up red. */
  const isValidConnection = useCallback((c: Edge | Connection): boolean => {
    const current = getProject();
    const g = current?.graphs[graph.id];
    if (!current || !g || !c.source || !c.target) return false;
    const a = handleKind(current, g, c.source, c.sourceHandle), b = handleKind(current, g, c.target, c.targetHandle);
    return a !== null && a === b;
  }, [graph.id]);

  const tryConnect = useCallback((c: { source: string | null; target: string | null; sourceHandle?: string | null; targetHandle?: string | null }): void => {
    const current = getProject();
    const g = current?.graphs[graph.id];
    if (!current || !g || !c.source || !c.target) return;
    const r = connectCommand(current, g, { source: c.source, sourceHandle: c.sourceHandle, target: c.target, targetHandle: c.targetHandle });
    if ('problem' in r) { toast(r.problem.message, { kind: 'error', detail: r.problem.hint }); return; }
    applyCommand(r.command);
    setSelectedEdge(r.edge.id);
  }, [graph.id]);

  const removeSelection = useCallback((): void => {
    const current = getProject();
    const g = current?.graphs[graph.id];
    if (!current || !g) return;
    const command = deleteSelectionCommand(current, g, useSelection.getState().nodeIds, selectedEdge ? [selectedEdge] : []);
    if (!command) return;
    applyCommand(command);
    setSelectedEdge(null);
    useSelection.getState().selectNodes([]);
  }, [graph.id, selectedEdge]);

  const onDrop = (e: ReactDragEvent<HTMLDivElement>): void => {
    const nodeType = e.dataTransfer.getData(DSP_NODE_MIME), catalogId = e.dataTransfer.getData(INSTRUMENT_MIME);
    if (!nodeType && !catalogId) return;
    e.preventDefault();
    const current = getProject();
    const g = current?.graphs[graph.id];
    if (!current || !g) return;
    if (nodeType) {
      const r = addNodeCommand(current, g, nodeType, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      if ('problem' in r) { toast(r.problem, { kind: 'error' }); return; }
      applyCommand(r.command);
      useSelection.getState().selectNodes([r.nodeId]);
    } else {
      addToProject(catalogId);
    }
  };

  const arrange = (): void => {
    const nodesCopy = graph.nodes.map((n) => ({ ...n }));
    autoLayout(nodesCopy, graph.edges);
    const current = getProject();
    if (!current) return;
    applyCommand({ label: 'Auto-arrange graph', ops: nodesCopy.flatMap((n) => cmd.moveNode(current, graph.id, n.id, n.pos).ops) });
    requestAnimationFrame(() => { void flow.fitView({ duration: 200 }); });
  };

  const res = view.compiled.resources;
  const graphs = Object.values(project.graphs);
  return (
    <div className="fm-dsp" data-panel="instruments.graphEditor" data-graph={graph.id}>
      <div className="fm-toolbar">
        <Select value={graph.id} aria-label="Graph" title="Graph shown in the editor" options={graphs.map((g) => ({ value: g.id, label: g.name }))} onChange={(id) => useSelection.getState().selectGraph(id)} />
        <Field label="Voices" title="Polyphony. Voice mode (poly / mono / legato) and stealing are parameters of the midi.note node.">
          <NumberInput value={graph.polyphony} min={1} max={32} step={1} aria-label="Polyphony" title="Polyphony: voices played at once (1..32)" onChange={(v) => applyCommand(dspCmd.setPolyphony(graph.id, Math.round(v)))} />
        </Field>
        <span className="fm-toolbar-sep" />
        <Button active={showProblems} onClick={() => setShowProblems((v) => !v)} title="Show / hide the validation findings (click one to select its node)" data-testid="dsp-validation">
          {view.errors > 0 ? <Badge tone="danger">{`${view.errors} error${view.errors === 1 ? '' : 's'}`}</Badge> : view.warnings > 0 ? <Badge tone="warn">{`${view.warnings} warning${view.warnings === 1 ? '' : 's'}`}</Badge> : <Badge tone="ok">graph valid</Badge>}
        </Button>
        {res ? (
          <span className="fm-dsp-legend" title={res.basis} data-testid="dsp-cost">
            <Cpu size={12} />{`${Math.round(res.opsPerSample)} ops/frame · ${formatBytes(res.ramBytes)} RAM${res.usage.ram !== null ? ` (${Math.round(res.usage.ram * 100)} %)` : ''}`}
            <ConfidenceBadge level="inferred" compact evidence={res.basis} />
          </span>
        ) : null}
        <span className="fm-toolbar-sep" />
        {edgeView ? (
          <Field label="Amount" title="Scale of this connection. Into a parameter: modulation depth in the parameter's units.">
            <NumberInput
              value={edgeView.amount} min={-1000} max={1000} step={0.01} aria-label="Edge amount" title="Connection amount (-1000..1000): drag to scrub, click to type" onScrubStart={amountGesture.begin}
              onChange={(v, info) => { if (!info.scrubbing) amountGesture.begin(); const p = getProject(); if (p) applyCommand(dspCmd.setEdgeAmount(p, graph.id, edgeView.id, v, amountGesture.key())); }}
            />
          </Field>
        ) : null}
        <IconButton label="Delete selection" title="Delete the selected nodes or connection (Delete / Backspace)" disabled={!selectedEdge && selectedNodes.length === 0} onClick={removeSelection}><Trash2 size={14} /></IconButton>
        <IconButton label="Auto-arrange" title="Auto-arrange: lay the nodes out left to right by signal flow (one undo step)" onClick={arrange}><LayoutGrid size={14} /></IconButton>
        {canAudition ? <Button icon={<Play size={13} />} disabled={view.errors > 0 && !view.compiled.plan} onClick={() => audition({ graphId: graph.id })} title="Play a note through the Twin (host simulation)">Audition</Button> : null}
        <span className="fm-dsp-legend">
          {(['audio', 'control', 'event'] as const).map((k) => <span key={k} className="fm-dsp-legend"><span className="fm-dsp-dot" style={{ background: PORT_COLORS[k] }} />{k}</span>)}
        </span>
      </div>
      {showProblems ? (
        <div className="fm-dsp-problems">
          <FindingList findings={view.compiled.findings} onPick={(f) => { if (f.node) useSelection.getState().selectNodes([f.node]); if (f.edge) setSelectedEdge(f.edge); }} />
        </div>
      ) : null}
      <div
        className="fm-dsp-graph" tabIndex={-1}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DSP_NODE_MIME) || e.dataTransfer.types.includes(INSTRUMENT_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
        onDrop={onDrop}
        onKeyDown={(e) => {
          if (e.key !== 'Delete' && e.key !== 'Backspace') return;
          if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
          e.preventDefault();
          removeSelection();
        }}
      >
        <ReactFlow<DspFlowNode, DspFlowEdge>
          nodes={nodes} edges={edges} nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange} onNodeDragStop={onNodeDragStop} onConnect={tryConnect} isValidConnection={isValidConnection}
          onConnectEnd={(_event, state) => {
            // released on a handle of the wrong kind: say why instead of silently doing nothing
            if (state.isValid === false && state.fromNode && state.toNode && state.fromHandle && state.toHandle) {
              const out = state.fromHandle.type === 'source';
              tryConnect({
                source: out ? state.fromNode.id : state.toNode.id, sourceHandle: out ? state.fromHandle.id : state.toHandle.id,
                target: out ? state.toNode.id : state.fromNode.id, targetHandle: out ? state.toHandle.id : state.fromHandle.id,
              });
            }
          }}
          onNodeClick={(e, n) => {
            setSelectedEdge(null);
            const prev = useSelection.getState().nodeIds;
            useSelection.getState().selectGraph(graph.id);
            useSelection.getState().selectNodes(e.shiftKey ? (prev.includes(n.id) ? prev.filter((x) => x !== n.id) : [...prev, n.id]) : [n.id]);
          }}
          onEdgeClick={(_e, edge) => { setSelectedEdge(edge.id); useSelection.getState().selectNodes([]); }}
          onPaneClick={() => { setSelectedEdge(null); useSelection.getState().selectGraph(graph.id); }}
          fitView minZoom={0.15} maxZoom={2} deleteKeyCode={null} width={fixedSize?.width} height={fixedSize?.height}
        >
          <Background gap={24} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Instrument library
// ---------------------------------------------------------------------------------------------

function addToProject(catalogId: string): void {
  const project = getProject();
  if (!project) { toast('Open a project first.', { kind: 'warn' }); return; }
  try {
    const made = addCatalogEntryCommand(project, catalogId);
    applyCommand(made.command);
    useSelection.getState().selectInstrument(made.instrumentId);
    if (made.graphId) useSelection.getState().selectGraph(made.graphId);
    const entry = getComponent(catalogId);
    if (entry?.kind === 'engine') toast(`Added "${entry.name}" as a firmware engine reference`, { kind: 'info', detail: 'Catalogue entry and parameter schema only: fBox does not render this engine.' });
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), { kind: 'error' });
  }
}

type LibraryFilter = 'all' | 'instrument' | 'engine' | 'node';

function LibraryItem({ entry, onAdd, addLabel }: { entry: ComponentManifest; onAdd: () => void; addLabel: string }) {
  const tier = TIER_BADGE[entry.tier];
  const mime = entry.kind === 'node' ? DSP_NODE_MIME : INSTRUMENT_MIME;
  return (
    <div
      className="fm-inst-item" draggable data-entry={entry.id} data-tier={entry.tier} title={entry.description}
      onDragStart={(e) => { e.dataTransfer.setData(mime, entry.id); e.dataTransfer.setData('text/plain', entry.name); e.dataTransfer.effectAllowed = 'copy'; }}
      onDoubleClick={onAdd}
    >
      <span className="fm-inst-item-name">{entry.name}</span>
      <IconButton label={addLabel} title={`${addLabel}: ${entry.name} (or double-click / drag the entry)`} onClick={onAdd}><Plus size={13} /></IconButton>
      <span className="fm-inst-item-meta">
        <Badge tone={tier.tone} title={tier.title}>{tier.label}</Badge>
        {entry.engine ? <Badge tone="muted" title="How this engine exists on the FM-1 itself">{entry.engine.device === 'proprietary-on-device' ? 'proprietary on device' : entry.engine.device === 'not-on-official-firmware' ? 'community firmware' : 'open source'}</Badge> : null}
        <span title={`Licence: ${entry.license}\nOrigin: ${entry.provenance.origin}${entry.provenance.note ? `\n${entry.provenance.note}` : ''}`}>{entry.license}</span>
        {entry.kind === 'node' ? <code>{entry.id}</code> : null}
      </span>
    </div>
  );
}

/** Left panel: catalogue of fBox instruments, firmware engines and node types, plus the project's own instruments. */
export function InstrumentLibrary({ initialFilter = 'all' }: { initialFilter?: LibraryFilter }) {
  const project = useProject();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>(initialFilter);
  const selectedInstrument = useSelection((s) => s.instrumentId);
  const selectedGraph = useSelection((s) => s.graphId);
  const custom = useMemo(() => (project ? new KernelSet(customKernelsOf(project)).all().filter((k) => k.def.category === 'custom').map((k) => manifestFromKernel(k, 'custom')) : []), [project?.settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => {
    const source = [...allComponents(), ...custom];
    const hits = new Set(searchCatalog({ query, kind: filter === 'all' ? undefined : filter, limit: 500 }, source).entries.map((e) => e.id));
    const byCategory = new Map<string, ComponentManifest[]>();
    for (const c of source) {
      if (!hits.has(c.id)) continue;
      const key = c.kind === 'node' ? `Nodes · ${c.category}` : c.kind === 'engine' ? (c.tier === 'official' ? 'Official firmware engines' : 'Community firmware engines') : 'fBox instruments';
      (byCategory.get(key) ?? byCategory.set(key, []).get(key)!).push(c);
    }
    return [...byCategory.entries()];
  }, [query, filter, custom]);
  const graphId = project ? (selectedGraph && project.graphs[selectedGraph] ? selectedGraph : Object.keys(project.graphs)[0]) : undefined;

  const addNode = (type: string): void => {
    const current = getProject();
    const g = graphId ? current?.graphs[graphId] : undefined;
    if (!current || !g) { toast('Select or create an instrument graph first.', { kind: 'warn' }); return; }
    const r = addNodeCommand(current, g, type, { x: 60 + (g.nodes.length % 4) * 220, y: 60 + Math.floor(g.nodes.length / 4) * 170 });
    if ('problem' in r) { toast(r.problem, { kind: 'error' }); return; }
    applyCommand(r.command);
    useSelection.getState().selectGraph(g.id);
    useSelection.getState().selectNodes([r.nodeId]);
  };

  const instruments = project ? Object.values(project.instruments) : [];
  return (
    <div className="fm-panel fm-inst-lib" data-panel="instruments.library">
      <div className="fm-toolbar">
        <TextInput value={query} onChange={setQuery} placeholder="Search instruments and nodes" aria-label="Search library" title="Search by name, id, category, tier, tag or description (all words must match)" />
        <Select<LibraryFilter> value={filter} aria-label="Kind" title="Show all entries, or only instruments, firmware engines or DSP node types" onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'instrument', label: 'Instruments' }, { value: 'engine', label: 'Engines' }, { value: 'node', label: 'Nodes' }]} />
      </div>
      <div className="fm-inst-lib-body">
        {project&&<ImportInstrumentPackage/>}
        {project ? (
          <Section title={`In this project (${instruments.length})`} actions={<IconButton label="New empty instrument" title="New empty instrument: a graph with just an output node" onClick={createBlankInstrument}><Plus size={13} /></IconButton>}>
            {instruments.length === 0 ? <div className="fm-muted">No instruments yet. Double-click or drag an entry below.</div> : instruments.map((inst) => (
              <div
                key={inst.id} className={cx('fm-inst-item', selectedInstrument === inst.id && 'is-selected')} data-instrument={inst.id}
                onClick={() => { useSelection.getState().selectInstrument(inst.id); if (inst.graphId) useSelection.getState().selectGraph(inst.graphId); useSelection.getState().selectInstrument(inst.id); }}
              >
                <span className="fm-inst-item-name">{inst.name}</span>
                <Badge tone={inst.kind === 'graph' ? 'accent' : 'muted'} title={inst.kind === 'graph' ? 'fBox DSP graph' : 'Reference to firmware / SDK engine code'}>{inst.kind === 'graph' ? 'graph' : 'source'}</Badge>
              </div>
            ))}
          </Section>
        ) : null}
        {groups.length === 0 ? <EmptyState icon={<Music2 size={18} />} title="Nothing matches">Try another search word, or switch the kind filter to All.</EmptyState> : null}
        {groups.map(([title, entries]) => (
          <Section key={title} title={`${title} (${entries.length})`} defaultOpen={!title.startsWith('Nodes') || query.length > 0 || filter === 'node'}>
            {entries.map((entry) => (
              <LibraryItem
                key={entry.id} entry={entry} addLabel={entry.kind === 'node' ? 'Add to the current graph' : 'Add to project'}
                onAdd={() => (entry.kind === 'node' ? addNode(entry.id) : addToProject(entry.id))}
              />
            ))}
          </Section>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Inspectors
// ---------------------------------------------------------------------------------------------

function EngineFacts({ entry }: { entry: ComponentManifest }) {
  const engine = entry.engine;
  if (!engine) return null;
  return (
    <>
      <Section title="Engine (firmware reference)">
        <div className="fm-inst-item-meta">
          <Badge tone={TIER_BADGE[entry.tier].tone} title={TIER_BADGE[entry.tier].title}>{TIER_BADGE[entry.tier].label}</Badge>
          <Badge tone="muted">{engine.device}</Badge>
          <Badge tone="muted">{engine.source}</Badge>
          <span>{engine.sourceLicense}</span>
        </div>
        <div className="fm-muted">{entry.description}</div>
        <div className="fm-muted">fBox has no DSP graph for this engine and does not render it; these are its catalogue facts.</div>
        <Field label="Symbol"><code>{engine.symbol}</code></Field>
        <Field label="Voices"><span>{engine.voices ?? 'unknown'}</span></Field>
      </Section>
      <Section title={`Parameters (${(engine.parts.length ? engine.parts : [{ id: 'all', name: 'Engine', params: entry.params }]).reduce((s, p) => s + p.params.length, 0)})`} defaultOpen={false}>
        {(engine.parts.length ? engine.parts : [{ id: 'all', name: 'Engine', params: entry.params }]).map((part) => (
          <div key={part.id}>
            <div className="fm-label">{part.name}</div>
            <div className="fm-muted">{part.params.map((p) => `${p.name} ${p.min}..${p.max}${p.options ? ` (${p.options.join('/')})` : ''}`).join(' · ')}</div>
          </div>
        ))}
      </Section>
      <Section title="Evidence" defaultOpen={false}>
        <ul className="fm-inst-evidence">
          {engine.evidence.map((e) => <li key={e.cite + e.claim}>{e.claim} <code>{e.cite}</code> <ConfidenceBadge level={e.confidence} compact /></li>)}
        </ul>
        {engine.unknowns.length ? <ul className="fm-inst-evidence">{engine.unknowns.map((u) => <li key={u}><Badge tone="danger">unknown</Badge> {u}</li>)}</ul> : null}
      </Section>
    </>
  );
}

function PresetList({ project, instrument, graph }: { project: Project; instrument: Instrument; graph: DspGraph | undefined }) {
  const [name, setName] = useState('');
  const save = (): void => {
    if (!graph) return;
    const label = name.trim() || `Preset ${instrument.presets.length + 1}`;
    applyCommand(dspCmd.savePreset(project, instrument.id, { id: newId('ps'), name: label, values: currentValues(graph) }));
    setName('');
  };
  return (
    <Section title={`Presets (${instrument.presets.length})`}>
      {instrument.presets.map((preset) => (
        <div key={preset.id} className="fm-inst-preset" data-preset={preset.id}>
          <TextInput value={preset.name} aria-label="Preset name" title="Preset name (Enter to rename, Escape to cancel)" onCommit={(v) => v.trim() && applyCommand(dspCmd.renamePreset(project, instrument.id, preset.id, v.trim()))} />
          {graph ? <Button onClick={() => applyCommand(dspCmd.applyValues(project, graph.id, preset.values, `Load preset "${preset.name}"`))} title="Apply these values to the graph">Load</Button> : null}
          {graph ? <IconButton label="Overwrite with the current values" title="Overwrite this preset with the graph's current parameter values" onClick={() => applyCommand(dspCmd.savePreset(project, instrument.id, { ...preset, values: currentValues(graph) }))}><Save size={13} /></IconButton> : null}
          <IconButton label="Delete preset" title="Delete this preset (undoable)" onClick={() => applyCommand(dspCmd.removePreset(project, instrument.id, preset.id))}><Trash2 size={13} /></IconButton>
        </div>
      ))}
      {graph ? (
        <div className="fm-inst-preset">
          <TextInput value={name} onChange={setName} placeholder="New preset name" aria-label="New preset name" title="Name of the new preset (Enter saves)" onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
          <Button icon={<Save size={13} />} disabled={graph.params.length === 0} onClick={save} title={graph.params.length === 0 ? 'Expose parameters first (node inspector)' : 'Save the current parameter values'}>Save</Button>
        </div>
      ) : <div className="fm-muted">Presets of a firmware engine are stored as published values; they are not played by fBox.</div>}
    </Section>
  );
}

/** Exposed parameters of a graph: value, range, MIDI CC, remove. Shared by the instrument and graph inspectors. */
function GraphParamList({ project, graph, manage }: { project: Project; graph: DspGraph; manage: boolean }) {
  const ccUse = new Map<number, number>();
  for (const p of graph.params) if (p.cc !== undefined) ccUse.set(p.cc, (ccUse.get(p.cc) ?? 0) + 1);
  if (graph.params.length === 0) return <div className="fm-muted">No exposed parameters. Select a node and use "Expose" on a parameter.</div>;
  return (
    <>
      {graph.params.map((p) => (
        <div key={p.id} data-graph-param={p.id}>
          <Field label={p.name} stacked title={`${p.id} → ${p.targets.map((t) => `${t.node}.${t.param}`).join(', ') || 'no targets'}`}>
            <ParamControl def={p} value={p.default} onChange={(v, key) => applyCommand(dspCmd.setGraphParam(project, graph.id, p.id, v, key))} />
          </Field>
          <div className="fm-inst-preset">
            <Field label="CC" title="MIDI controller that drives this parameter (empty = none)">
              <NumberInput
                value={p.cc ?? -1} min={-1} max={127} step={1} aria-label={`${p.name} MIDI CC`} title="MIDI CC number 0..127 that drives this parameter; -1 = none"
                onChange={(v, info) => { if (!info.scrubbing) applyCommand(dspCmd.updateGraphParam(project, graph.id, p.id, { cc: v < 0 ? undefined : Math.round(v) })); }}
              />
            </Field>
            {p.cc === undefined ? <span className="fm-muted">no CC</span> : ccUse.get(p.cc)! > 1 ? <Badge tone="warn" title="Another parameter uses the same controller; both will move">shared CC</Badge> : null}
            {p.targets.length === 0 ? <Badge tone="warn">no targets</Badge> : null}
            {manage ? <TextInput value={p.name} aria-label="Parameter name" title="Display name of this exposed parameter (Enter to rename)" onCommit={(v) => v.trim() && applyCommand(dspCmd.updateGraphParam(project, graph.id, p.id, { name: v.trim() }))} /> : null}
            {manage ? <IconButton label="Remove exposed parameter" title="Stop exposing this parameter (the node parameters keep their values)" onClick={() => applyCommand(dspCmd.removeGraphParam(project, graph.id, p.id))}><Trash2 size={13} /></IconButton> : null}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * Inspector for an instrument (the given id, else the selected one): name, tier / licence / provenance,
 * exposed parameters, presets, source confidence and package export/integration actions. Source candidates
 * are labeled separately from confirmed engines. Property edits are undoable; exported/copied files persist.
 */
export function InstrumentInspector({ instrumentId }: { instrumentId?: string }) {
  const project = useProject();
  const selected = useSelection((s) => s.instrumentId);
  const canAudition = useToolAvailable('twin.audition');
  const id = instrumentId ?? selected;
  const instrument = project && id ? project.instruments[id] : undefined;
  if (!project || !instrument) return <EmptyState icon={<Music2 size={18} />} title="No instrument selected">Pick an instrument in the library.</EmptyState>;
  const graph = instrument.graphId ? project.graphs[instrument.graphId] : undefined;
  const catalog = instrument.provenance?.path ? getComponent(instrument.provenance.path) : undefined;
  const engineEntry = instrument.kind === 'source' ? allComponents().find((c) => c.engine?.symbol === instrument.sourceRef?.symbol && c.provenance.origin === instrument.provenance?.origin) : undefined;
  const tier = TIER_BADGE[(engineEntry ?? catalog)?.tier ?? (instrument.kind === 'graph' ? 'fm1box-builtin' : 'community')];
  return (
    <div className="fm-inspector" data-inspector="instrument" data-instrument={instrument.id}>
      <Section title="Instrument" collapsible={false}>
        <Field label="Name"><TextInput value={instrument.name} aria-label="Instrument name" title="Instrument name (Enter to rename, Escape to cancel)" onCommit={(v) => v.trim() && applyCommand(dspCmd.renameInstrument(instrument.id, v.trim()))} /></Field>
        <div className="fm-inst-item-meta">
          <Badge tone={tier.tone} title={tier.title}>{tier.label}</Badge>
          <Badge tone="muted">{instrument.kind === 'graph' ? 'DSP graph' : instrument.category === 'unverified' ? 'source candidate' : 'firmware engine'}</Badge>
          <span>{instrument.provenance?.license ?? 'no licence recorded'}</span>
          <ConfidenceBadge level={instrument.provenance?.confidence ?? 'unknown'} evidence={instrument.provenance ? `${instrument.provenance.origin}${instrument.provenance.note ? ` — ${instrument.provenance.note}` : ''}` : 'No provenance recorded'} />
        </div>
        <div className="fm-row">
          {graph ? <Button icon={<Waypoints size={13} />} onClick={() => useSelection.getState().selectGraph(graph.id)} title="Open this instrument's DSP graph in the graph editor">Edit graph</Button> : null}
          {graph && canAudition ? <Button icon={<Play size={13} />} onClick={() => audition({ instrumentId: instrument.id })} title="Play a note through the Twin (host simulation)">Audition</Button> : null}
          <Button variant="danger" icon={<Trash2 size={13} />} onClick={() => { applyCommand(dspCmd.removeInstrument(project, instrument.id)); useSelection.getState().selectInstrument(null); }} title="Delete this instrument (and its graph when no other instrument uses it); undoable">Delete</Button>
        </div>
      </Section>
      {graph ? (
        <Section title={`Parameters (${graph.params.length})`}>
          <GraphParamList project={project} graph={graph} manage={false} />
        </Section>
      ) : null}
      {engineEntry ? <EngineFacts entry={engineEntry} /> : null}
      <PresetList project={project} instrument={instrument} graph={graph} />
      <InstrumentPackageActions key={instrument.id} instrument={instrument}/>
    </div>
  );
}

/**
 * Inspector for a DSP node (the given id, else the first selected node of the active graph): name,
 * findings, parameters (with Expose), connections and estimated cost.
 */
export function NodeInspector({ graphId, nodeId }: { graphId?: string; nodeId?: string }) {
  const project = useProject();
  const active = useActiveGraphId(project, graphId);
  const selected = useSelection((s) => s.nodeIds);
  const graph = project && active ? project.graphs[active] : undefined;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const view = useMemo(() => (project && graph ? buildGraphView(project, graph) : null), [graph, project?.hardwareProfileId, project?.settings]);
  const id = nodeId ?? selected[0];
  const node = view?.nodes.find((n) => n.id === id);
  if (!project || !graph || !view || !node) return <EmptyState icon={<SlidersHorizontal size={18} />} title="No node selected">Click a node in the graph editor.</EmptyState>;
  const kernel = new KernelSet(customKernelsOf(project)).get(node.type);
  const manifest = kernel ? manifestFromKernel(kernel, kernel.def.category === 'custom' ? 'custom' : 'fm1box-builtin') : null;
  const links = graph.edges.filter((e) => e.from.node === node.id || e.to.node === node.id);
  return (
    <div className="fm-inspector" data-inspector="node" data-node={node.id}>
      <Section title="Node" collapsible={false}>
        <Field label="Name"><TextInput value={graph.nodes.find((n) => n.id === node.id)?.name ?? ''} placeholder={node.id} aria-label="Node name" title="Display name of this node (empty = its id; Enter to rename)" onCommit={(v) => applyCommand(dspCmd.renameNode(project, graph.id, node.id, v.trim()))} /></Field>
        <div className="fm-inst-item-meta">
          <code>{node.type}</code>
          {manifest ? <Badge tone={TIER_BADGE[manifest.tier].tone} title={TIER_BADGE[manifest.tier].title}>{TIER_BADGE[manifest.tier].label}</Badge> : <Badge tone="danger">unknown type</Badge>}
          {node.scope ? <Badge tone="muted">{node.scope === 'voice' ? 'per voice' : 'global'}</Badge> : null}
        </div>
        {manifest ? <div className="fm-muted">{manifest.description}</div> : null}
        {node.errors.length + node.warnings.length > 0 ? <FindingList findings={[...node.errors, ...node.warnings]} /> : null}
      </Section>
      <Section title={`Parameters (${node.params.length})`}>
        {node.params.length === 0 ? <div className="fm-muted">This node has no parameters.</div> : node.params.map((p) => (
          <div key={p.def.id} data-param={p.def.id}>
            <Field label={p.def.name} stacked title={`${p.def.id}: ${p.def.min}..${p.def.max}${p.def.unit ? ' ' + p.def.unit : ''}`}>
              <ParamControl def={p.def} value={p.value} onChange={(v, key) => applyCommand(cmd.setNodeParam(project, graph.id, node.id, p.def.id, v, `${node.id}:${key}`))} />
            </Field>
            <div className="fm-inst-item-meta">
              {p.def.static ? <Badge tone="muted" title="Changing it re-allocates memory, so it applies when the graph is recompiled and cannot be modulated">compile-time</Badge> : null}
              {p.modulated ? <Badge tone="warn" title="A control edge adds to this base value">modulated</Badge> : null}
              {p.exposedAs ? <Badge tone="accent" title="Driven by a graph parameter">{`exposed: ${p.exposedAs}`}</Badge> : !p.def.static ? (
                <Button onClick={() => { const r = exposeNodeParamCommand(project, graph, node.id, p.def.id); if ('problem' in r) toast(r.problem, { kind: 'error' }); else applyCommand(r.command); }} title="Make this a graph parameter (for screens, MIDI CC and presets)">Expose</Button>
              ) : null}
            </div>
          </div>
        ))}
      </Section>
      <Section title={`Connections (${links.length})`} defaultOpen={false}>
        {links.length === 0 ? <div className="fm-muted">Not connected.</div> : links.map((e) => (
          <div key={e.id} className="fm-inst-preset">
            <span className="fm-dsp-dot" style={{ background: PORT_COLORS[e.kind] }} />
            <span>{`${e.from.node}.${e.from.port} → ${e.to.node}.${e.to.port}`}{e.amount !== 1 ? ` ×${e.amount}` : ''}</span>
            <IconButton label="Disconnect" title="Remove this connection (undoable)" onClick={() => applyCommand(cmd.disconnect(project, graph.id, e.id))}><Trash2 size={13} /></IconButton>
          </div>
        ))}
      </Section>
      {manifest?.cost ? (
        <Section title="Estimated cost" defaultOpen={false}>
          <Field label="Operations / frame"><span>{node.cost ? `${node.cost.opsPerSample} (${node.cost.instances} instance${node.cost.instances === 1 ? '' : 's'})` : manifest.cost.opsPerSample}</span></Field>
          <Field label="RAM"><span>{node.cost ? formatBytes(node.cost.ramBytes) : formatBytes(manifest.cost.stateBytes + manifest.cost.bufferBytes)}</span></Field>
          <Field label="Code"><span>{formatBytes(manifest.cost.codeBytes)}</span></Field>
          <ConfidenceBadge level="inferred" evidence={manifest.cost.basis} />
        </Section>
      ) : null}
      <Button variant="danger" icon={<Trash2 size={13} />} onClick={() => { const c = deleteSelectionCommand(project, graph, [node.id], []); if (c) applyCommand(c); useSelection.getState().selectNodes([]); }} title="Delete this node and its connections (undoable)">Delete node</Button>
    </div>
  );
}

/**
 * Inspector for a DSP graph (the given id, else the active graph): name, polyphony and voice plan, actions
 * (audition / offline render / generate C, shown only when those tools are registered), validation
 * findings, estimated target resources against the hardware profile, and exposed parameters.
 */
export function GraphInspector({ graphId }: { graphId?: string }) {
  const project = useProject();
  const active = useActiveGraphId(project, graphId);
  const graph = project && active ? project.graphs[active] : undefined;
  const canRender = useToolAvailable('dsp.render'), canEmit = useToolAvailable('dsp.emitC'), canAudition = useToolAvailable('twin.audition');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const compiled = useMemo(() => (project && graph ? analyzeGraph(project, graph) : null), [graph, project?.hardwareProfileId, project?.settings]);
  if (!project || !graph || !compiled) return <EmptyState icon={<Waypoints size={18} />} title="No graph selected">Select an instrument or click the background of the graph editor.</EmptyState>;
  const res = compiled.resources, plan = compiled.voicePlan;
  const run = (tool: string, input: Record<string, unknown>, done: (data: any) => string): void => {
    void invokeTool<any>(tool, input).then((r) => (r.ok ? toast(done(r.data), { kind: 'ok' }) : toast(r.error.message, { kind: 'error', detail: r.error.hint })));
  };
  const usage = (label: string, used: number | null, text: string, confidence: string) => (
    <Field label={label} stacked>
      <ProgressBar value={used ?? undefined} tone={used === null ? undefined : used > 1 ? 'danger' : used > 0.5 ? 'warn' : 'ok'} label={used === null ? `${text} — limit unknown` : `${text} · ${Math.round(used * 100)} %`} />
      <ConfidenceBadge level={confidence as never} compact evidence={`Limit from the hardware profile (${confidence}). The estimate itself is inferred.`} />
    </Field>
  );
  return (
    <div className="fm-inspector" data-inspector="graph" data-graph={graph.id}>
      <Section title="Graph" collapsible={false}>
        <Field label="Name"><TextInput value={graph.name} aria-label="Graph name" title="Graph name (Enter to rename, Escape to cancel)" onCommit={(v) => v.trim() && applyCommand(dspCmd.renameGraph(graph.id, v.trim()))} /></Field>
        <Field label="Polyphony"><NumberInput value={graph.polyphony} min={1} max={32} step={1} aria-label="Polyphony" title="Polyphony: voices played at once (1..32; mono / legato modes use one)" onChange={(v) => applyCommand(dspCmd.setPolyphony(graph.id, Math.round(v)))} /></Field>
        {plan ? (
          <div className="fm-inst-item-meta">
            <Badge tone="muted">{plan.voices === 0 ? 'no voices (no midi.note)' : `${plan.voices} voice${plan.voices === 1 ? '' : 's'} · ${plan.mode}`}</Badge>
            {plan.voices > 0 ? <Badge tone="muted">{`steal: ${plan.steal}`}</Badge> : null}
            <Badge tone="muted">{`${plan.voiceNodes.length} per voice / ${plan.globalNodes.length} global`}</Badge>
          </div>
        ) : null}
        <div className="fm-row">
          {canAudition ? <Button icon={<Play size={13} />} onClick={() => audition({ graphId: graph.id })} title="Play a note through the Twin (host simulation)">Audition</Button> : null}
          {canRender ? <Button icon={<AudioLines size={13} />} onClick={() => run('dsp.render', { graphId: graph.id }, (d) => `Rendered ${d.path} (peak ${d.analysis.peakDb} dB)`)} title="Offline render to reports/audio/">Render</Button> : null}
          {canEmit ? <Button icon={<FileCode2 size={13} />} onClick={() => run('dsp.emitC', { graphId: graph.id }, (d) => `Generated C in ${d.dir} — unverified on the device`)} title="Generate target C (unverified until built with the vendor toolchain)">Generate C</Button> : null}
        </div>
      </Section>
      <Section title="Validation" actions={compiled.ok ? <Badge tone="ok">valid</Badge> : <Badge tone="danger"><TriangleAlert size={11} /> {`${compiled.findings.filter((f) => f.severity === 'error').length} error(s)`}</Badge>}>
        <FindingList findings={compiled.findings} onPick={(f) => { if (f.node) useSelection.getState().selectNodes([f.node]); }} />
      </Section>
      {res ? (
        <Section title="Estimated target resources">
          {usage('RAM', res.usage.ram, formatBytes(res.ramBytes), res.limits.ramConfidence)}
          {usage('Flash (code, tables, samples)', res.usage.flash, formatBytes(res.flashBytes), res.limits.flashConfidence)}
          {usage('CPU', res.usage.cpu, `${Math.round(res.opsPerSample)} operations / frame`, res.limits.cpuConfidence)}
          <div className="fm-muted">{res.basis}</div>
        </Section>
      ) : null}
      <Section title={`Exposed parameters (${graph.params.length})`}>
        <GraphParamList project={project} graph={graph} manage />
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------

/**
 * Panels:
 *   instruments.graphEditor  center of the DSP and Instruments workspaces
 *   instruments.library      left of the Instruments, DSP and Screens workspaces
 * plus the `instrument`, `node` and `graph` inspectors.
 */
export function registerInstrumentsUi(): void {
  registerPanels([
    { id: 'instruments.graphEditor', title: 'DSP Graph', component: DspGraphEditor, location: 'center', workspaces: ['dsp', 'instruments'], order: 10 },
    { id: 'instruments.library', title: 'Instruments', component: InstrumentLibrary, location: 'left', workspaces: ['instruments', 'dsp', 'screens'], order: 20 },
  ]);
  registerInspector('instrument', InstrumentInspector);
  registerInspector('node', NodeInspector);
  registerInspector('graph', GraphInspector);
}
