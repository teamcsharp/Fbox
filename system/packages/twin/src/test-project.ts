/**
 * Test fixture: a real FM1box project built with the sibling packages (one built-in FM instrument, two
 * screens, HOME navigates from the first to the second).
 */
import * as canvas from '@fm1box/canvas';
import * as instruments from '@fm1box/instruments';
import { Project, createEmptyProject } from '@fm1box/project-model';

const C = canvas as unknown as { createWidget?: (type: string, patch: Record<string, unknown>) => unknown };
const I = instruments as unknown as { instantiateInstrument?: (id: string, project: unknown, opts: Record<string, unknown>) => { instrument: { id: string }; graph?: { id: string } } };

/** A real project: one built-in FM instrument, two screens, HOME navigates from the first to the second. */
export function demoProject(): Project {
  const p = createEmptyProject('Twin demo', 'prj_twin', new Date(0));
  const made = I.instantiateInstrument!('fm1box.fmBell', p, { instrumentId: 'ins1', graphId: 'g1' });
  (p.instruments as Record<string, unknown>).ins1 = made.instrument;
  (p.graphs as Record<string, unknown>).g1 = made.graph;
  const text = (id: string, label: string, y: number) => C.createWidget!('text', { id, x: 10, y, w: 200, h: 40, name: id, props: { text: label, color: '#ffffff' } });
  (p.screens as Record<string, unknown>).s1 = { id: 's1', name: 'Home', kind: 'screen', background: '#000000', widgets: [text('w1', 'HOME SCREEN', 20)] };
  (p.screens as Record<string, unknown>).s2 = { id: 's2', name: 'Second', kind: 'screen', background: '#102040', widgets: [text('w2', 'SECOND', 120)] };
  p.screenOrder.push('s1', 's2');
  p.flow.initial = 's1';
  p.flow.edges.push({ id: 'e1', from: 's1', to: 's2', trigger: { type: 'button', ref: 'button.HOME', event: 'press' } });
  return Project.parse(p);
}

/** False while a sibling package does not export what the fixture needs (tests then skip). */
export const depsReady = typeof C.createWidget === 'function' && typeof I.instantiateInstrument === 'function';
