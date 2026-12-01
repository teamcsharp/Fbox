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
  // deep copy: zod hands out the SAME default objects (flow, layout, ...) to every parsed project, and this fixture mutates
  const p = structuredClone(createEmptyProject('Flow test', 'prj_flow_test', new Date(0)));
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

/** A flow that exercises every table: all trigger types, modifiers, guards, actions, widgets, a sprite. */
export function richProject(): Project {
  return makeProject((p) => {
    p.flow.variables.push({ name: 'ui.page', initial: -3 });
    p.assets.spark = { id: 'spark', name: 'spark', kind: 'sprite', path: 'assets/spark.bin', bytes: 0, width: 32, height: 96, frames: 4 }; // sheet: 4 frames of 32x24 stacked vertically
    p.motions.m_sprite = motion('m_sprite', { kind: 'sprite', spriteAssetId: 'spark', durationMs: 240 });
    p.motions.m_custom = motion('m_custom', {
      kind: 'custom', durationMs: 150,
      tracks: [
        { target: 'to', property: 'y', keyframes: [{ t: 0, value: -240, easing: 'bounce' }, { t: 150, value: 0, easing: 'linear' }] },
        { target: 'w_title', property: 'x', keyframes: [{ t: 0, value: 0, easing: 'easeIn' }, { t: 75, value: 128, easing: 'step' }, { t: 150, value: 255, easing: 'linear' }] },
      ],
    });
    p.motions.m_unused = motion('m_unused', { kind: 'wipe' });
    p.flow.edges.push(
      edge('e_about', 'home', 'about', { type: 'button', ref: 'button.SAVE', event: 'long', modifier: 'button.EDIT' }, { motionId: 'm_sprite' }),
      edge('e_about_home', 'about', 'home', { type: 'timer', ref: 'idle', event: '5000' }, { motionId: 'm_custom' }),
      edge('e_enc', 'home', 'edit', { type: 'encoder', ref: 'encoder.0', event: 'ccw' }, { condition: '_value >= 2 && ui.page != -200000' }),
      edge('e_note', 'home', 'menu', { type: 'midi', ref: 'note', event: 'off' }),
      edge('e_cc', 'home', 'menu', { type: 'midi', ref: 'cc:74' }, { condition: 'mode == 1' }), // same guard bytes as e_menu_edit
      edge('e_state', 'edit', 'menu', { type: 'state', ref: 'shift' }),
      edge('e_boot', 'home', 'menu', { type: 'boot' }, { condition: 'mode == 7' }),
      edge('e_timer', 'edit', 'home', { type: 'timer', event: '90000' }),
    );
    p.controlMap.push(
      { id: 'c1', controlId: 'button.PLAY', event: 'press', scope: '*', action: { type: 'state.set', ref: 'mode', value: -5 } },
      { id: 'c2', controlId: 'encoder.6', event: 'cw', modifier: 'button.REC', scope: 'menu', action: { type: 'navigate', ref: 'about' } },
      { id: 'c3', controlId: 'button.PLAY', event: 'press', scope: '*', action: { type: 'param.set', ref: 'x', value: 1 } },
    );
  });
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
