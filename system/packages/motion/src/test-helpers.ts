/** Deterministic fixtures shared by this package's tests (not exported from the package entry). */
import { testPatternFrame } from './motion';
import { Project, createEmptyProject, type FlowEdge, type Motion, type Screen, type Trigger } from '@fm1box/project-model';

export function screen(id: string, name = id, kind: Screen['kind'] = 'screen'): Screen {
  return { id, name, kind, background: '#000000', widgets: [] };
}

export function edge(
  id: string, from: string, to: string, trigger: Partial<Trigger> & Pick<Trigger, 'type'>,
  extra: { condition?: string; motionId?: string } = {},
): FlowEdge {
  return { id, from, to, trigger: { ref: '', event: 'press', ...trigger }, ...extra };
}

export function motion(id: string, patch: Partial<Motion> = {}): Motion {
  return { id, name: id, kind: 'slide', direction: 'left', durationMs: 200, easing: 'linear', tracks: [], ...patch };
}

/**
 * home ──HOME──▶ menu ──EDIT [mode == 1]──▶ edit ──HOME──▶ home, menu ──HOME──▶ home, plus `about`
 * (unreachable by default). Variables: mode = 0, shift = 0. Motions: m_slide (200 ms), m_fade (300 ms).
 */
export function makeProject(mutate?: (p: Project) => void): Project {
  const p = createEmptyProject('Flow test', 'prj_flow_test', new Date(0));
  for (const s of [screen('home', 'Home'), screen('menu', 'Menu', 'menu'), screen('edit', 'Edit'), screen('about', 'About', 'dialog')]) {
    p.screens[s.id] = s;
    p.screenOrder.push(s.id);
  }
  p.flow.initial = 'home';
  p.flow.variables = [{ name: 'mode', initial: 0 }, { name: 'shift', initial: 0 }];
  p.motions.m_slide = motion('m_slide');
  p.motions.m_fade = motion('m_fade', { kind: 'fade', durationMs: 300 });
  p.flow.edges = [
    edge('e_home_menu', 'home', 'menu', { type: 'button', ref: 'button.HOME' }, { motionId: 'm_slide' }),
    edge('e_menu_edit', 'menu', 'edit', { type: 'button', ref: 'button.EDIT' }, { condition: 'mode == 1', motionId: 'm_fade' }),
    edge('e_menu_home', 'menu', 'home', { type: 'button', ref: 'button.HOME' }),
    edge('e_edit_home', 'edit', 'home', { type: 'button', ref: 'button.HOME' }),
  ];
  mutate?.(p);
  return Project.parse(p);
}

/** Deterministic RGB565 test image (see testPatternFrame). */
export function testFrame(seed: number, width: number, height: number): Uint16Array {
  return testPatternFrame(seed, width, height);
}

/** Small deterministic PRNG (LCG) for property-style tests. */
export function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}
