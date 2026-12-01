/**
 * FM1box authoritative project model (schema v1).
 *
 * One document type is shared by manual editing, agent tools, the compiler, the emulator and the
 * budget engine. Nothing in here is hardware-specific: device facts come from a HardwareProfile whose
 * every field carries an evidence/confidence label (see docs/hardware-profiles.md).
 */
import { z } from 'zod';

export const PROJECT_SCHEMA_VERSION = 1;

// ---------------------------------------------------------------------------------------------
// Evidence / provenance
// ---------------------------------------------------------------------------------------------

/** How strongly a fact is established. Never present `inferred`/`unknown` data as verified. */
export const Confidence = z.enum(['verified-source', 'measured', 'observed', 'decompiled', 'inferred', 'unknown']);
export type Confidence = z.infer<typeof Confidence>;

export const Provenance = z.object({
  /** e.g. "upstream:m-vave/fm1_open", "hub:<slug>", "user", "fm1box-builtin", "agent" */
  origin: z.string(),
  url: z.string().optional(),
  revision: z.string().optional(),
  path: z.string().optional(),
  sha256: z.string().optional(),
  license: z.string().optional(),
  confidence: Confidence.default('unknown'),
  note: z.string().optional(),
});
export type Provenance = z.infer<typeof Provenance>;

// ---------------------------------------------------------------------------------------------
// Hardware profile
// ---------------------------------------------------------------------------------------------

const Fact = <T extends z.ZodType>(value: T) =>
  z.object({ value: value.nullable(), confidence: Confidence, evidence: z.string().optional() });

export const HardwareControl = z.object({
  id: z.string(),
  type: z.enum(['button', 'encoder', 'key', 'pad', 'pot', 'fader', 'led', 'jack', 'switch', 'other']),
  label: z.string(),
  /** Position on the faceplate drawing in millimetres or arbitrary panel units (for the Twin). */
  panel: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
  /** MIDI note for keys, when applicable. */
  note: z.number().int().optional(),
  evidence: z.string().optional(),
});
export type HardwareControl = z.infer<typeof HardwareControl>;

export const HardwareProfile = z.object({
  id: z.string(),
  name: z.string(),
  revision: z.string().optional(),
  mcu: Fact(z.string()),
  arch: Fact(z.string()),
  display: z.object({
    width: Fact(z.number().int()),
    height: Fact(z.number().int()),
    /** e.g. "mono1", "rgb565", "rgb888", "gray4" */
    colorFormat: Fact(z.string()),
    controller: Fact(z.string()),
    refreshHz: Fact(z.number()),
    touch: Fact(z.boolean()),
  }),
  audio: z.object({
    sampleRate: Fact(z.number()),
    blockSize: Fact(z.number().int()),
    channels: Fact(z.number().int()),
    bitDepth: Fact(z.number().int()),
  }),
  memory: z.object({
    flashPhysicalBytes: Fact(z.number().int()),
    /** Usable application flash — NOT the same as physical flash. */
    flashAppBytes: Fact(z.number().int()),
    ramBytes: Fact(z.number().int()),
    stackBytes: Fact(z.number().int()),
    heapBytes: Fact(z.number().int()),
    storageBytes: Fact(z.number().int()),
    regions: z.array(
      z.object({
        name: z.string(),
        start: z.number().int().nullable(),
        size: z.number().int().nullable(),
        kind: z.enum(['bootloader', 'app', 'storage', 'config', 'ram', 'peripheral', 'reserved', 'unknown']),
        protected: z.boolean(),
        confidence: Confidence,
        evidence: z.string().optional(),
      }),
    ),
  }),
  cpu: z.object({ mhz: Fact(z.number()), fpu: Fact(z.boolean()) }),
  controls: z.array(HardwareControl),
  usb: z.object({
    normal: Fact(z.object({ vid: z.number().int(), pid: z.number().int() })),
    update: Fact(z.object({ vid: z.number().int(), pid: z.number().int() })),
  }),
  midi: z.object({ usb: Fact(z.boolean()), din: Fact(z.boolean()), ble: Fact(z.boolean()) }),
  firmwarePackage: z.object({ extension: Fact(z.string()), format: Fact(z.string()) }),
  notes: z.array(z.string()).default(() => []),
});
export type HardwareProfile = z.infer<typeof HardwareProfile>;

// ---------------------------------------------------------------------------------------------
// Parameters, instruments and DSP graphs
// ---------------------------------------------------------------------------------------------

export const ParamDef = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['float', 'int', 'bool', 'enum']).default('float'),
  min: z.number().default(0),
  max: z.number().default(1),
  default: z.number().default(0),
  step: z.number().optional(),
  unit: z.string().optional(),
  curve: z.enum(['linear', 'log', 'exp']).default('linear'),
  options: z.array(z.string()).optional(),
  /** MIDI CC assigned to this parameter, if any. */
  cc: z.number().int().min(0).max(127).optional(),
});
export type ParamDef = z.infer<typeof ParamDef>;

export const PortKind = z.enum(['audio', 'control', 'event']);
export type PortKind = z.infer<typeof PortKind>;

export const DspNode = z.object({
  id: z.string(),
  /** Component manifest type id, e.g. "osc.sine", "fm.operator", "filter.svf", "out.stereo". */
  type: z.string(),
  name: z.string().optional(),
  params: z.record(z.string(), z.number()).default(() => ({})),
  pos: z.object({ x: z.number(), y: z.number() }).default(() => ({ x: 0, y: 0 })),
});
export type DspNode = z.infer<typeof DspNode>;

export const DspEdge = z.object({
  id: z.string(),
  from: z.object({ node: z.string(), port: z.string() }),
  to: z.object({ node: z.string(), port: z.string() }),
  kind: PortKind,
  /** Modulation depth for control edges into a parameter port. */
  amount: z.number().default(1),
});
export type DspEdge = z.infer<typeof DspEdge>;

export const DspGraph = z.object({
  id: z.string(),
  name: z.string(),
  polyphony: z.number().int().min(1).max(32).default(1),
  nodes: z.array(DspNode).default(() => []),
  edges: z.array(DspEdge).default(() => []),
  /** Graph-level parameters exposed to screens / MIDI; map to node params via `targets`. */
  params: z
    .array(ParamDef.extend({ targets: z.array(z.object({ node: z.string(), param: z.string() })).default(() => []) }))
    .default(() => []),
});
export type DspGraph = z.infer<typeof DspGraph>;

export const Preset = z.object({ id: z.string(), name: z.string(), values: z.record(z.string(), z.number()) });
export type Preset = z.infer<typeof Preset>;

export const Instrument = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string().default('custom'),
  /** `graph`: FM1box DSP graph. `source`: imported firmware/SDK code referenced by `sourceRef`. */
  kind: z.enum(['graph', 'source']).default('graph'),
  graphId: z.string().optional(),
  sourceRef: z.object({ firmwareId: z.string(), symbol: z.string().optional(), files: z.array(z.string()) }).optional(),
  presets: z.array(Preset).default(() => []),
  screenIds: z.array(z.string()).default(() => []),
  provenance: Provenance.optional(),
});
export type Instrument = z.infer<typeof Instrument>;

// ---------------------------------------------------------------------------------------------
// Screens, widgets, bindings
// ---------------------------------------------------------------------------------------------

export const Binding = z.object({
  source: z.enum(['param', 'audio', 'midi', 'device', 'storage', 'state', 'const']),
  /** param: "<graphId>.<paramId>"; audio: "<graphId>.<tap>"; midi: "cc:74" / "note"; device: "battery" ...; state: variable name. */
  ref: z.string(),
  /** Optional linear mapping from source range to property range. */
  map: z.object({ inMin: z.number(), inMax: z.number(), outMin: z.number(), outMax: z.number() }).optional(),
  format: z.string().optional(),
});
export type Binding = z.infer<typeof Binding>;

export const WidgetType = z.enum([
  'text', 'rect', 'line', 'ellipse', 'image', 'icon', 'knob', 'fader', 'meter', 'waveform', 'scope',
  'envelope', 'tracker', 'pianoroll', 'sequencer', 'list', 'group', 'custom',
]);
export type WidgetType = z.infer<typeof WidgetType>;

export interface Widget {
  id: string;
  type: WidgetType;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  locked: boolean;
  /** Type-specific properties (text, font, color, fill, value, min, max, assetId, ...). */
  props: Record<string, unknown>;
  /** property name -> data binding */
  bindings: Record<string, Binding>;
  /** Focus order for hardware navigation (no touchscreen is assumed). */
  focusIndex?: number;
  /** Reusable component this widget was instantiated from. */
  componentId?: string;
  children?: Widget[];
}

export const Widget: z.ZodType<Widget> = z.lazy(() =>
  z.object({
    id: z.string(),
    type: WidgetType,
    name: z.string(),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    visible: z.boolean().default(true),
    locked: z.boolean().default(false),
    props: z.record(z.string(), z.unknown()).default(() => ({})),
    bindings: z.record(z.string(), Binding).default(() => ({})),
    focusIndex: z.number().int().optional(),
    componentId: z.string().optional(),
    children: z.array(Widget).optional(),
  }),
) as z.ZodType<Widget>;

export const Screen = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['screen', 'menu', 'dialog', 'mode', 'overlay']).default('screen'),
  background: z.string().default('#000000'),
  /** Ordered back-to-front; index is the layer order. */
  widgets: z.array(Widget).default(() => []),
  instrumentId: z.string().optional(),
  notes: z.string().optional(),
});
export type Screen = z.infer<typeof Screen>;

export const Component = z.object({
  id: z.string(),
  name: z.string(),
  root: Widget,
  provenance: Provenance.optional(),
});
export type Component = z.infer<typeof Component>;

// ---------------------------------------------------------------------------------------------
// Screen flow, triggers, motion
// ---------------------------------------------------------------------------------------------

export const Trigger = z.object({
  type: z.enum(['button', 'encoder', 'midi', 'timer', 'state', 'boot']),
  /** button/encoder: hardware control id. midi: "note:60" / "cc:1" / "program". state: variable. */
  ref: z.string().default(''),
  /** button: press|release|long|double; encoder: cw|ccw|press; timer: milliseconds as string. */
  event: z.string().default('press'),
  modifier: z.string().optional(),
});
export type Trigger = z.infer<typeof Trigger>;

export const FlowEdge = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  trigger: Trigger,
  /** Optional guard expression over state variables, e.g. "mode == 1 && shift". */
  condition: z.string().optional(),
  motionId: z.string().optional(),
});
export type FlowEdge = z.infer<typeof FlowEdge>;

export const Easing = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'step', 'bounce']);
export type Easing = z.infer<typeof Easing>;

export const Keyframe = z.object({ t: z.number(), value: z.number(), easing: Easing.default('linear') });
export const MotionTrack = z.object({
  /** "from" | "to" (the outgoing / incoming screen) or a widget id. */
  target: z.string(),
  property: z.enum(['x', 'y', 'w', 'h', 'opacity', 'clipX', 'clipY', 'clipW', 'clipH', 'frame', 'scrollX', 'scrollY']),
  keyframes: z.array(Keyframe),
});
export type MotionTrack = z.infer<typeof MotionTrack>;

export const Motion = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['none', 'slide', 'fade', 'wipe', 'scroll', 'sprite', 'custom']).default('slide'),
  direction: z.enum(['left', 'right', 'up', 'down']).default('left'),
  durationMs: z.number().min(0).default(200),
  easing: Easing.default('easeInOut'),
  /** Explicit tracks; when empty the kind/direction preset is used. */
  tracks: z.array(MotionTrack).default(() => []),
  spriteAssetId: z.string().optional(),
});
export type Motion = z.infer<typeof Motion>;

export const Flow = z.object({
  initial: z.string().optional(),
  edges: z.array(FlowEdge).default(() => []),
  variables: z.array(z.object({ name: z.string(), initial: z.number().default(0) })).default(() => []),
  /** Node positions in the flow editor. */
  layout: z.record(z.string(), z.object({ x: z.number(), y: z.number() })).default(() => ({})),
});
export type Flow = z.infer<typeof Flow>;

// ---------------------------------------------------------------------------------------------
// Assets, control map, firmware references, tests
// ---------------------------------------------------------------------------------------------

export const Asset = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['image', 'icon', 'font', 'sample', 'sprite', 'midi', 'data']),
  /** Path relative to the project directory (always inside it). */
  path: z.string(),
  bytes: z.number().int().default(0),
  sha256: z.string().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  frames: z.number().int().optional(),
  provenance: Provenance.optional(),
});
export type Asset = z.infer<typeof Asset>;

export const ControlMapping = z.object({
  id: z.string(),
  controlId: z.string(),
  event: z.string().default('press'),
  modifier: z.string().optional(),
  /** Scope: a screen id, or "*" for global. */
  scope: z.string().default('*'),
  action: z.object({
    type: z.enum(['param.set', 'param.inc', 'note', 'navigate', 'transport', 'preset', 'state.set', 'custom']),
    ref: z.string().default(''),
    value: z.number().optional(),
  }),
});
export type ControlMapping = z.infer<typeof ControlMapping>;

/** A firmware this project is based on or borrows components from. */
export const FirmwareRef = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string().optional(),
  role: z.enum(['base', 'donor']),
  capability: z.enum(['full-source', 'partial-source', 'binary-only', 'docs-only']),
  provenance: Provenance,
});
export type FirmwareRef = z.infer<typeof FirmwareRef>;

export const ProjectTest = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['ui', 'midi', 'dsp', 'audio', 'storage', 'timing', 'resource', 'build']),
  spec: z.record(z.string(), z.unknown()).default(() => ({})),
});
export type ProjectTest = z.infer<typeof ProjectTest>;

// ---------------------------------------------------------------------------------------------
// Project root
// ---------------------------------------------------------------------------------------------

export const Project = z.object({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  id: z.string(),
  name: z.string(),
  description: z.string().default(''),
  createdAt: z.string(),
  modifiedAt: z.string(),
  hardwareProfileId: z.string().default('fm1'),
  firmware: z.array(FirmwareRef).default(() => []),
  instruments: z.record(z.string(), Instrument).default(() => ({})),
  graphs: z.record(z.string(), DspGraph).default(() => ({})),
  screens: z.record(z.string(), Screen).default(() => ({})),
  /** Display order of screens in navigators. */
  screenOrder: z.array(z.string()).default(() => []),
  components: z.record(z.string(), Component).default(() => ({})),
  flow: Flow.default(() => ({ edges: [], variables: [], layout: {} })),
  motions: z.record(z.string(), Motion).default(() => ({})),
  assets: z.record(z.string(), Asset).default(() => ({})),
  controlMap: z.array(ControlMapping).default(() => []),
  tests: z.array(ProjectTest).default(() => []),
  provenance: z.array(Provenance).default(() => []),
  licenses: z.array(z.object({ spdx: z.string(), scope: z.string(), text: z.string().optional() })).default(() => []),
  settings: z.record(z.string(), z.unknown()).default(() => ({})),
});
export type Project = z.infer<typeof Project>;

export function createEmptyProject(name: string, id: string = newId('prj'), now: Date = new Date()): Project {
  const iso = now.toISOString();
  return Project.parse({ schemaVersion: PROJECT_SCHEMA_VERSION, id, name, createdAt: iso, modifiedAt: iso });
}

let idCounter = 0;
/** Short, collision-resistant, sortable-enough id. Deterministic ids can be passed explicitly in tests. */
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 1679616;
  const rand = Math.floor(Math.random() * 0xffffff).toString(36).padStart(4, '0');
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${rand}`;
}
