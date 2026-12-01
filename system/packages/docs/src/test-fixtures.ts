/** Deterministic fixture project for the docs generator tests (no clocks, no random ids). */
import { Project, getHardwareProfile, type HardwareProfile } from '@fm1box/project-model';
import type { HistoryEntry } from './project';

/** A small synth: Home → Filter (EDIT) → Envelope (encoder 3 clockwise), a graph with CC-mapped params, mappings. */
export function fixtureProject(): Project {
  const widget = (id: string, type: string, name: string, extra: Record<string, unknown> = {}) => ({ id, type, name, x: 10, y: 10, w: 100, h: 20, props: {}, bindings: {}, ...extra });
  return Project.parse({
    schemaVersion: 1, id: 'prj_fixture', name: 'Fixture Synth', description: 'A two-operator FM voice with a filter page. Built as a docs fixture.',
    createdAt: '2026-11-30T10:00:00.000Z', modifiedAt: '2026-12-01T08:30:00.000Z', hardwareProfileId: 'fm1',
    screens: {
      home: { id: 'home', name: 'Home', widgets: [widget('w1', 'text', 'Title'), widget('w2', 'knob', 'Cutoff knob', { bindings: { value: { source: 'param', ref: 'g1.cutoff' } } })] },
      filter: { id: 'filter', name: 'Filter', widgets: [widget('w3', 'fader', 'Resonance')] },
      env: { id: 'env', name: 'Envelope', widgets: [widget('w4', 'envelope', 'ADSR')] },
      orphan: { id: 'orphan', name: 'Orphan', widgets: [] },
    },
    screenOrder: ['home', 'filter', 'env', 'orphan'],
    flow: {
      initial: 'home',
      edges: [
        { id: 'e1', from: 'home', to: 'filter', trigger: { type: 'button', ref: 'button.EDIT', event: 'press' } },
        { id: 'e2', from: 'filter', to: 'env', trigger: { type: 'encoder', ref: 'encoder.2', event: 'cw' } },
        { id: 'e3', from: 'env', to: 'home', trigger: { type: 'button', ref: 'button.HOME', event: 'press' } },
        { id: 'e4', from: 'filter', to: 'home', trigger: { type: 'button', ref: 'button.HOME', event: 'long' }, condition: 'mode == 1' },
      ],
    },
    graphs: {
      g1: { id: 'g1', name: 'FM voice', polyphony: 4, nodes: [{ id: 'n1', type: 'fm.operator' }], params: [
        { id: 'cutoff', name: 'Cutoff', min: 20, max: 20000, default: 1000, unit: 'Hz', cc: 74, targets: [] },
        { id: 'res', name: 'Resonance', min: 0, max: 1, default: 0.2, cc: 71, targets: [] },
        { id: 'algo', name: 'Algorithm', type: 'enum', min: 0, max: 3, default: 0, options: ['A', 'B', 'C', 'D'], targets: [] },
      ] },
    },
    instruments: { i1: { id: 'i1', name: 'Glass Bell', category: 'fm', graphId: 'g1', presets: [{ id: 'p1', name: 'Init', values: {} }] } },
    motions: { m1: { id: 'm1', name: 'Slide left' } },
    controlMap: [
      { id: 'c1', controlId: 'encoder.3', event: 'turn', scope: 'filter', action: { type: 'param.inc', ref: 'g1.cutoff' } },
      { id: 'c2', controlId: 'button.PLAY', event: 'press', scope: '*', action: { type: 'transport', ref: 'start' } },
    ],
    licenses: [{ spdx: 'MIT', scope: 'project' }],
  });
}

/** The FM-1 hardware profile. */
export const fixtureProfile = (): HardwareProfile => getHardwareProfile('fm1');

/** Two editing sessions (gap > 30 min), one assistant edit, one undo. */
export function fixtureHistory(): HistoryEntry[] {
  return [
    { at: '2026-11-30T10:00:05.000Z', revision: 1, kind: 'apply', source: 'user', label: 'Add screen "Home"' },
    { at: '2026-11-30T10:01:00.000Z', revision: 2, kind: 'apply', source: 'user', label: 'Edit widget' },
    { at: '2026-11-30T10:01:30.000Z', revision: 3, kind: 'apply', source: 'user', label: 'Edit widget' },
    { at: '2026-11-30T10:02:00.000Z', revision: 4, kind: 'undo', source: 'user', label: 'Edit widget' },
    { at: '2026-12-01T08:00:00.000Z', revision: 5, kind: 'apply', source: 'agent', label: 'Add DSP graph "FM voice"' },
    { at: '2026-12-01T08:10:00.000Z', revision: 6, kind: 'apply', source: 'user', label: 'Add transition' },
  ];
}
