/**
 * Inspector host. Renders the inspector a feature package registered for the current selection focus
 * (registerInspector); otherwise a built-in fallback: project-level properties when nothing is selected,
 * and basic property editors for screens, instruments, DSP graphs, motions and assets.
 */
import { useRef, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { cmd, getHardwareProfile, type Asset, type Confidence, type DspGraph, type HardwareProfile, type Instrument, type Motion, type Screen } from '@fm1box/project-model';
import {
  ConfidenceBadge, EmptyState, Field, NumberInput, Section, Select, TextInput, applyCommand, getInspector, useProjectMeta, useProjectSelector,
  useSelection, type SelectionState,
} from '@fm1box/editor/ui';
import { renameEntity } from '../shell/projectActions';

type Fact<T> = { value: T | null; confidence: Confidence; evidence?: string };

const FOCUS_LABEL: Record<NonNullable<SelectionState['focus']>, string> = {
  widget: 'Widget', screen: 'Screen', node: 'DSP node', graph: 'DSP graph', instrument: 'Instrument', flowEdge: 'Transition', motion: 'Motion', asset: 'Asset', file: 'File',
};

function ReadOnly({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className="fm-field" title={title}>
      <span className="fm-label">{label}</span>
      <span className="fm-field-control"><span className="fm-field-value fm-selectable">{children}</span></span>
    </div>
  );
}

/** A hardware fact with its evidence level. Unknown values are shown as unknown, never guessed. */
function FactRow<T>({ label, fact, format }: { label: string; fact: Fact<T>; format?: (v: T) => string }) {
  const known = fact.value !== null && fact.value !== undefined;
  return (
    <div className="fm-field" title={fact.evidence}>
      <span className="fm-label">{label}</span>
      <span className="fm-field-control fm-fact">
        <span className={known ? 'fm-field-value fm-selectable' : 'fm-field-value fm-muted'}>{known ? (format ? format(fact.value as T) : String(fact.value)) : 'unknown'}</span>
        <ConfidenceBadge level={known ? fact.confidence : 'unknown'} evidence={fact.evidence} />
      </span>
    </div>
  );
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n % (1024 * 1024) === 0 ? 0 : 2)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(n % 1024 === 0 ? 0 : 1)} KiB`;
  return `${n} B`;
}

/** One coalesce key per gesture: every value of a scrub shares it (one undo step); a committed value ends it. */
function useGestureKey(prefix: string): { key: () => string; next: () => void } {
  const seq = useRef(0);
  return { key: () => `${prefix}:${seq.current}`, next: () => { seq.current++; } };
}

// ---------------------------------------------------------------------------------------------
// Project (nothing selected)
// ---------------------------------------------------------------------------------------------

function ProjectTimes() {
  const created = useProjectSelector((p) => p.createdAt, '');
  const modified = useProjectSelector((p) => p.modifiedAt, '');
  const { path } = useProjectMeta();
  const fmt = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(); };
  return (
    <>
      <ReadOnly label="Created">{fmt(created)}</ReadOnly>
      <ReadOnly label="Modified">{fmt(modified)}</ReadOnly>
      <ReadOnly label="Folder" title={path ?? undefined}>{path ?? '—'}</ReadOnly>
    </>
  );
}

function ProjectCounts() {
  // Counts are primitives, so this row only re-renders when a count actually changes.
  const screens = useProjectSelector((p) => p.screenOrder.length, 0);
  const instruments = useProjectSelector((p) => Object.keys(p.instruments).length, 0);
  const graphs = useProjectSelector((p) => Object.keys(p.graphs).length, 0);
  const motions = useProjectSelector((p) => Object.keys(p.motions).length, 0);
  const transitions = useProjectSelector((p) => p.flow.edges.length, 0);
  const assets = useProjectSelector((p) => Object.keys(p.assets).length, 0);
  const firmware = useProjectSelector((p) => p.firmware.length, 0);
  const mappings = useProjectSelector((p) => p.controlMap.length, 0);
  const tests = useProjectSelector((p) => p.tests.length, 0);
  const rows: [string, number][] = [['Screens', screens], ['Transitions', transitions], ['Instruments', instruments], ['DSP graphs', graphs], ['Motions', motions], ['Assets', assets], ['Firmware refs', firmware], ['Control mappings', mappings], ['Tests', tests]];
  return <>{rows.map(([label, n]) => <ReadOnly key={label} label={label}>{n}</ReadOnly>)}</>;
}

function HardwareSection() {
  const profileId = useProjectSelector((p) => p.hardwareProfileId, 'fm1');
  let profile: HardwareProfile | null = null;
  try { profile = getHardwareProfile(profileId); } catch { profile = null; }
  if (!profile) {
    return <Section title="Target hardware"><div className="fm-muted">Unknown hardware profile “{profileId}”.</div></Section>;
  }
  const d = profile.display, m = profile.memory, a = profile.audio;
  const count = (type: string) => profile!.controls.filter((c) => c.type === type).length;
  return (
    <Section title="Target hardware">
      <ReadOnly label="Profile">{profile.name}{profile.revision ? ` (${profile.revision})` : ''}</ReadOnly>
      <FactRow label="MCU" fact={profile.mcu} />
      <FactRow label="Architecture" fact={profile.arch} />
      <FactRow label="Display width" fact={d.width} format={(v) => `${v} px`} />
      <FactRow label="Display height" fact={d.height} format={(v) => `${v} px`} />
      <FactRow label="Colour format" fact={d.colorFormat} />
      <FactRow label="Refresh" fact={d.refreshHz} format={(v) => `${v} Hz`} />
      <FactRow label="Sample rate" fact={a.sampleRate} format={(v) => `${v} Hz`} />
      <FactRow label="Audio block" fact={a.blockSize} format={(v) => `${v} frames`} />
      <FactRow label="App flash" fact={m.flashAppBytes} format={formatBytes} />
      <FactRow label="RAM" fact={m.ramBytes} format={formatBytes} />
      <ReadOnly label="Controls" title="Counted from the profile's control list">
        {count('key')} keys · {count('button')} buttons · {count('encoder')} encoders
      </ReadOnly>
    </Section>
  );
}

function ProjectInspector() {
  const name = useProjectSelector((p) => p.name, '');
  const description = useProjectSelector((p) => p.description, '');
  const id = useProjectSelector((p) => p.id, '');
  return (
    <>
      <Section title="Project">
        <Field label="Name">
          <TextInput value={name} aria-label="Project name" data-testid="project-name-input" onCommit={(v) => { if (v.trim()) applyCommand(cmd.renameProject(v.trim())); }} />
        </Field>
        <Field label="Description" stacked>
          <textarea
            key={description}
            className="fm-input"
            rows={3}
            defaultValue={description}
            aria-label="Project description"
            placeholder="What this firmware project is for"
            onBlur={(e) => { if (e.target.value !== description) applyCommand(cmd.setDescription(e.target.value)); }}
          />
        </Field>
        <ReadOnly label="Id">{id}</ReadOnly>
        <ProjectTimes />
      </Section>
      <Section title="Contents"><ProjectCounts /></Section>
      <HardwareSection />
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Fallback entity inspectors (used until the owning package registers a richer one)
// ---------------------------------------------------------------------------------------------

const SCREEN_KINDS: Screen['kind'][] = ['screen', 'menu', 'dialog', 'mode', 'overlay'];

function ScreenInspector() {
  const screenId = useSelection((s) => s.screenId);
  const screen = useProjectSelector((p) => (screenId ? p.screens[screenId] : undefined), undefined);
  const isInitial = useProjectSelector((p) => !!screenId && p.flow.initial === screenId, false);
  if (!screenId || !screen) return <EmptyState title="No screen selected" />;
  const validColor = /^#[0-9a-fA-F]{6}$/.test(screen.background);
  return (
    <Section title="Screen">
      <Field label="Name"><TextInput value={screen.name} aria-label="Screen name" data-testid="screen-name-input" onCommit={(v) => renameEntity({ kind: 'screen', id: screenId }, v)} /></Field>
      <Field label="Kind"><Select value={screen.kind} options={SCREEN_KINDS} aria-label="Screen kind" onChange={(kind) => applyCommand(cmd.updateScreen(screenId, { kind }))} /></Field>
      <Field label="Background">
        <input
          type="color"
          className="fm-color"
          aria-label="Background colour"
          value={validColor ? screen.background : '#000000'}
          onChange={(e) => applyCommand({ ...cmd.updateScreen(screenId, { background: e.target.value }), coalesceKey: `screen-bg:${screenId}` })}
        />
        <TextInput value={screen.background} aria-label="Background colour (hex)" onCommit={(v) => { if (/^#[0-9a-fA-F]{6}$/.test(v.trim())) applyCommand(cmd.updateScreen(screenId, { background: v.trim() })); }} />
      </Field>
      <ReadOnly label="Widgets">{screen.widgets.length}</ReadOnly>
      <ReadOnly label="Start screen">{isInitial ? 'yes' : 'no'}</ReadOnly>
      <Field label="Notes" stacked>
        <textarea
          key={`${screenId}:${screen.notes ?? ''}`}
          className="fm-input"
          rows={2}
          defaultValue={screen.notes ?? ''}
          aria-label="Screen notes"
          onBlur={(e) => { if (e.target.value !== (screen.notes ?? '')) applyCommand(cmd.updateScreen(screenId, { notes: e.target.value || undefined })); }}
        />
      </Field>
    </Section>
  );
}

function InstrumentInspector() {
  const id = useSelection((s) => s.instrumentId);
  const inst: Instrument | undefined = useProjectSelector((p) => (id ? p.instruments[id] : undefined), undefined);
  const graphName = useProjectSelector((p) => (inst?.graphId ? p.graphs[inst.graphId]?.name ?? null : null), null);
  if (!id || !inst) return <EmptyState title="No instrument selected" />;
  return (
    <Section title="Instrument">
      <Field label="Name"><TextInput value={inst.name} aria-label="Instrument name" onCommit={(v) => renameEntity({ kind: 'instrument', id }, v)} /></Field>
      <Field label="Category"><TextInput value={inst.category} aria-label="Instrument category" onCommit={(v) => { if (v.trim()) applyCommand({ ...cmd.addInstrument({ ...inst, category: v.trim() }), label: 'Set instrument category' }); }} /></Field>
      <ReadOnly label="Kind">{inst.kind === 'graph' ? 'FM1box DSP graph' : 'Imported source'}</ReadOnly>
      <ReadOnly label="DSP graph">{inst.graphId ? (graphName ?? <span className="fm-muted">missing ({inst.graphId})</span>) : '—'}</ReadOnly>
      <ReadOnly label="Presets">{inst.presets.length}</ReadOnly>
      <ReadOnly label="Screens">{inst.screenIds.length}</ReadOnly>
      {inst.provenance ? (
        <div className="fm-field">
          <span className="fm-label">Provenance</span>
          <span className="fm-field-control fm-fact"><span className="fm-field-value fm-selectable">{inst.provenance.origin}</span><ConfidenceBadge level={inst.provenance.confidence} evidence={inst.provenance.note} /></span>
        </div>
      ) : null}
    </Section>
  );
}

function GraphInspector() {
  const id = useSelection((s) => s.graphId);
  const graph: DspGraph | undefined = useProjectSelector((p) => (id ? p.graphs[id] : undefined), undefined);
  const gesture = useGestureKey(`graph-poly:${id}`);
  if (!id || !graph) return <EmptyState title="No DSP graph selected" />;
  return (
    <Section title="DSP graph">
      <Field label="Name"><TextInput value={graph.name} aria-label="Graph name" onCommit={(v) => renameEntity({ kind: 'graph', id }, v)} /></Field>
      <Field label="Polyphony">
        <NumberInput
          value={graph.polyphony} min={1} max={32} step={1} unit="voices" aria-label="Polyphony"
          onChange={(v, info) => {
            applyCommand({ ...cmd.addGraph({ ...graph, polyphony: v }), label: 'Set polyphony', coalesceKey: gesture.key() });
            if (info.final) gesture.next();
          }}
        />
      </Field>
      <ReadOnly label="Nodes">{graph.nodes.length}</ReadOnly>
      <ReadOnly label="Connections">{graph.edges.length}</ReadOnly>
      <ReadOnly label="Parameters">{graph.params.length}</ReadOnly>
    </Section>
  );
}

const MOTION_KINDS: Motion['kind'][] = ['none', 'slide', 'fade', 'wipe', 'scroll', 'sprite', 'custom'];
const MOTION_DIRECTIONS: Motion['direction'][] = ['left', 'right', 'up', 'down'];
const EASINGS: Motion['easing'][] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'step', 'bounce'];

function MotionInspector() {
  const id = useSelection((s) => s.motionId);
  const motion: Motion | undefined = useProjectSelector((p) => (id ? p.motions[id] : undefined), undefined);
  const gesture = useGestureKey(`motion-dur:${id}`);
  if (!id || !motion) return <EmptyState title="No motion selected" />;
  const put = (patch: Partial<Motion>, coalesceKey?: string) => applyCommand({ ...cmd.putMotion({ ...motion, ...patch }), label: 'Edit motion', coalesceKey });
  return (
    <Section title="Motion">
      <Field label="Name"><TextInput value={motion.name} aria-label="Motion name" onCommit={(v) => renameEntity({ kind: 'motion', id }, v)} /></Field>
      <Field label="Kind"><Select value={motion.kind} options={MOTION_KINDS} aria-label="Motion kind" onChange={(kind) => put({ kind })} /></Field>
      <Field label="Direction"><Select value={motion.direction} options={MOTION_DIRECTIONS} aria-label="Motion direction" onChange={(direction) => put({ direction })} /></Field>
      <Field label="Duration">
        <NumberInput
          value={motion.durationMs} min={0} max={10000} step={10} unit="ms" aria-label="Duration"
          onChange={(v, info) => { put({ durationMs: v }, gesture.key()); if (info.final) gesture.next(); }}
        />
      </Field>
      <Field label="Easing"><Select value={motion.easing} options={EASINGS} aria-label="Easing" onChange={(easing) => put({ easing })} /></Field>
      <ReadOnly label="Tracks">{motion.tracks.length === 0 ? 'preset (no explicit tracks)' : motion.tracks.length}</ReadOnly>
    </Section>
  );
}

function AssetInspector() {
  const id = useSelection((s) => s.assetId);
  const asset: Asset | undefined = useProjectSelector((p) => (id ? p.assets[id] : undefined), undefined);
  if (!id || !asset) return <EmptyState title="No asset selected" />;
  return (
    <Section title="Asset">
      <Field label="Name"><TextInput value={asset.name} aria-label="Asset name" onCommit={(v) => renameEntity({ kind: 'asset', id }, v)} /></Field>
      <ReadOnly label="Kind">{asset.kind}</ReadOnly>
      <ReadOnly label="Path" title={asset.path}>{asset.path}</ReadOnly>
      <ReadOnly label="Size">{formatBytes(asset.bytes)}</ReadOnly>
      {asset.width && asset.height ? <ReadOnly label="Dimensions">{asset.width} × {asset.height}{asset.frames ? ` · ${asset.frames} frames` : ''}</ReadOnly> : null}
      {asset.sha256 ? <ReadOnly label="SHA-256" title={asset.sha256}>{asset.sha256.slice(0, 16)}…</ReadOnly> : null}
      {asset.provenance ? (
        <div className="fm-field">
          <span className="fm-label">Provenance</span>
          <span className="fm-field-control fm-fact"><span className="fm-field-value fm-selectable">{asset.provenance.origin}</span><ConfidenceBadge level={asset.provenance.confidence} evidence={asset.provenance.note} /></span>
        </div>
      ) : null}
    </Section>
  );
}

function NoInspector({ focus }: { focus: NonNullable<SelectionState['focus']> }) {
  return (
    <EmptyState icon={<SlidersHorizontal size={22} />} title={`No ${FOCUS_LABEL[focus].toLowerCase()} inspector is loaded`}>
      The package that edits {FOCUS_LABEL[focus].toLowerCase()} properties has not registered its inspector.
    </EmptyState>
  );
}

function Fallback({ focus }: { focus: SelectionState['focus'] }) {
  switch (focus) {
    case null: return <ProjectInspector />;
    case 'screen': return <ScreenInspector />;
    case 'instrument': return <InstrumentInspector />;
    case 'graph': return <GraphInspector />;
    case 'motion': return <MotionInspector />;
    case 'asset': return <AssetInspector />;
    default: return <NoInspector focus={focus} />;
  }
}

/**
 * Panel `shell.inspector`: the inspector registered for the current selection focus, or the built-in
 * fallback editors (project, screen, instrument, graph, motion, asset). Every edit is one undoable command.
 * The header's "Project" button returns to the project properties.
 */
export function InspectorPanel() {
  const focus = useSelection((s) => s.focus);
  const Registered = getInspector(focus);
  return (
    <div className="fm-panel fm-inspector" data-testid="inspector" data-focus={focus ?? 'project'}>
      <div className="fm-panel-header">
        <span className="fm-ellipsis">{focus ? FOCUS_LABEL[focus] : 'Project'}</span>
        <span className="fm-spacer" />
        {focus ? (
          <button type="button" className="fm-btn fm-btn-ghost fm-btn-sm" title="Show project properties" onClick={() => useSelection.setState({ focus: null })}>Project</button>
        ) : null}
      </div>
      <div className="fm-panel-body">{Registered ? <Registered /> : <Fallback focus={focus} />}</div>
    </div>
  );
}
