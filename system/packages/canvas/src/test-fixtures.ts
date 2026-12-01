/** Deterministic fixtures shared by the canvas tests (not exported from the package entry points). */
import { createEmptyProject, type Project, type Screen, type Widget, type WidgetType } from '@fm1box/project-model';
import type { RasterImage } from './displaylist';
import { rgb565 } from './color';
import { createWidget, WIDGET_TYPES } from './widgets';

export function seqIdGen(start = 1): (prefix: string) => string {
  let n = start;
  return (prefix) => `${prefix}_${n++}`;
}

/** Small LCG so "random" tests are reproducible. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function fixtureAssets(): Record<string, RasterImage> {
  const data = new Uint16Array(16 * 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) data[y * 16 + x] = ((x >> 2) + (y >> 2)) & 1 ? rgb565(255, 128, 0) : x === y ? 0xf81f : rgb565(0, 64, 255);
  const mono = new Uint8Array(2 * 12);
  for (let y = 0; y < 12; y++) { mono[y * 2] = y % 2 ? 0xaa : 0x55; mono[y * 2 + 1] = 0xf0; }
  return {
    img1: { w: 16, h: 16, format: 'rgb565', data, key: 0xf81f, frames: 1 },
    strip: { w: 16, h: 16, format: 'rgb565', data, key: -1, frames: 4 },
    ico1: { w: 12, h: 12, format: 'mono1', data: mono, key: -1, frames: 1 },
  };
}

export function emptyProject(): Project {
  const p = createEmptyProject('Test', 'prj_test', new Date(0));
  p.graphs.g1 = {
    id: 'g1', name: 'Synth', polyphony: 1, nodes: [], edges: [],
    params: [
      { id: 'cutoff', name: 'Cutoff', type: 'float', min: 20, max: 20000, default: 440, curve: 'log', targets: [] },
      { id: 'res', name: 'Resonance', type: 'float', min: 0, max: 1, default: 0.25, curve: 'linear', targets: [] },
      { id: 'attack', name: 'Attack', type: 'float', min: 0, max: 2, default: 0.5, curve: 'linear', targets: [] },
    ],
  };
  p.flow.variables.push({ name: 'step', initial: 3 });
  p.assets.img1 = { id: 'img1', name: 'checker', kind: 'image', path: 'assets/checker.png', bytes: 100, width: 16, height: 16 };
  p.assets.strip = { id: 'strip', name: 'strip', kind: 'sprite', path: 'assets/strip.png', bytes: 100, width: 16, height: 16, frames: 4 };
  p.assets.ico1 = { id: 'ico1', name: 'icon', kind: 'icon', path: 'assets/icon.png', bytes: 20, width: 12, height: 12 };
  return p;
}

export function addScreen(p: Project, id: string, widgets: Widget[], patch: Partial<Screen> = {}): Screen {
  const s: Screen = { id, name: id, kind: 'screen', background: '#000000', widgets, ...patch };
  p.screens[id] = s;
  p.screenOrder.push(id);
  if (!p.flow.initial) p.flow.initial = id;
  return s;
}

/** One representative widget of a type, positioned so that it crosses band boundaries. */
export function sampleWidget(type: WidgetType, id = `w_${type}`, x = 21, y = 9): Widget {
  const w = createWidget(type, { id, x, y, name: `${type} sample` });
  switch (type) {
    case 'text': w.w = 90; w.h = 30; w.props = { ...w.props, text: 'FM-1 Bass {x}\nwrapped text line that is long', wrap: true, font: '6x8' }; break;
    case 'rect': w.props = { ...w.props, fill: '#204080', stroke: '#FFFFFF', strokeWidth: 2, radius: 6 }; break;
    case 'line': w.w = 60; w.h = 33; break;
    case 'ellipse': w.w = 45; w.h = 30; w.props = { ...w.props, fill: '#800040', stroke: '#FFFF00', strokeWidth: 3 }; break;
    case 'image': w.props = { ...w.props, assetId: 'img1', scale: 2 }; break;
    case 'icon': w.props = { ...w.props, icon: 'note', scale: 3 }; w.w = 30; w.h = 30; break;
    case 'knob': w.props = { ...w.props, value: 0.7, label: 'Cut', showValue: true }; break;
    case 'fader': w.props = { ...w.props, value: 0.35 }; break;
    case 'meter': w.props = { ...w.props, value: 0.8 }; break;
    case 'envelope': w.props = { ...w.props, attack: 0.5, decay: 0.25, sustain: 0.5, release: 0.75 }; break;
    case 'tracker': w.props = { ...w.props, cursorRow: 2 }; break;
    case 'pianoroll': w.props = { ...w.props, showPlayhead: true, playhead: 0.4 }; break;
    case 'sequencer': w.props = { ...w.props, position: 5, rows: 2, pattern: [[1, 0, 0, 1], [0, 1, 1, 0, 0, 0, 1]] }; w.h = 30; break;
    case 'list': w.props = { ...w.props, items: ['Init', 'Bass 1', 'A very long preset name indeed', 'Lead', 'Pad', 'Keys', 'Bell', 'Drum'], selected: 1 }; break;
    case 'group':
      w.w = 80; w.h = 60;
      w.children = [createWidget('rect', { id: id + '_a', x: 0, y: 0, w: 80, h: 60 }), createWidget('knob', { id: id + '_b', x: 20, y: 5, focusIndex: 0 })];
      break;
    default: break;
  }
  return w;
}

export function allTypesScreen(p: Project, id = 'all'): Screen {
  const widgets = WIDGET_TYPES.map((t, i) => sampleWidget(t, `w_${t}`, 4 + (i % 4) * 58, 4 + Math.floor(i / 4) * 47));
  return addScreen(p, id, widgets);
}

/** A screen of `n` pseudo-random widgets (all types, some off-screen, some bound). */
export function randomWidgets(seed: number, n: number, width = 240, height = 240): Widget[] {
  const r = rng(seed);
  const types = WIDGET_TYPES.filter((t) => t !== 'group');
  const out: Widget[] = [];
  for (let i = 0; i < n; i++) {
    const type = types[Math.floor(r() * types.length)]!;
    const w = sampleWidget(type, `r${seed}_${i}`, Math.floor(r() * (width + 40)) - 30, Math.floor(r() * (height + 40)) - 30);
    w.w = Math.max(w.w > 0 ? 2 : 1, Math.round(w.w * (0.4 + r() * 1.4)));
    w.h = Math.max(1, Math.round(w.h * (0.4 + r() * 1.4)));
    if (type === 'knob' || type === 'fader' || type === 'meter') {
      w.props.value = r();
      if (r() < 0.5) w.bindings.value = { source: 'param', ref: 'g1.res' };
    }
    out.push(w);
  }
  return out;
}

/** The 40-widget screen used by the performance benchmark: a realistic synth page. */
export function benchWidgets(): Widget[] {
  const out: Widget[] = [];
  out.push(createWidget('rect', { id: 'b_bg', x: 0, y: 0, w: 240, h: 14, props: { fill: '#212021' } }));
  out.push(createWidget('text', { id: 'b_title', x: 4, y: 3, w: 150, h: 8, props: { text: 'FM BASS 01 - ALGO 4' } }));
  out.push(createWidget('icon', { id: 'b_bat', x: 222, y: 0, w: 16, h: 14, props: { icon: 'battery', scale: 1 } }));
  for (let i = 0; i < 8; i++) {
    const k = createWidget('knob', { id: `b_k${i}`, x: 4 + (i % 4) * 59, y: 20 + Math.floor(i / 4) * 54, props: { value: (i + 1) / 9, label: `P${i + 1}`, showValue: i % 2 === 0 }, focusIndex: i });
    k.bindings.value = { source: 'param', ref: i % 2 ? 'g1.res' : 'g1.cutoff' };
    out.push(k);
  }
  for (let i = 0; i < 6; i++) out.push(createWidget('fader', { id: `b_f${i}`, x: 6 + i * 20, y: 130, w: 14, h: 50, props: { value: i / 6 } }));
  for (let i = 0; i < 4; i++) out.push(createWidget('meter', { id: `b_m${i}`, x: 130 + i * 12, y: 130, w: 9, h: 50, props: { value: 0.3 + i * 0.2 } }));
  out.push(createWidget('envelope', { id: 'b_env', x: 182, y: 130, w: 54, h: 50 }));
  out.push(createWidget('scope', { id: 'b_scope', x: 4, y: 184, w: 80, h: 34 }));
  out.push(createWidget('waveform', { id: 'b_wave', x: 88, y: 184, w: 70, h: 34, props: { shape: 'saw', cycles: 3 } }));
  out.push(createWidget('list', { id: 'b_list', x: 162, y: 184, w: 74, h: 34, props: { items: ['Bass', 'Lead', 'Pad', 'Keys', 'FX'] } }));
  out.push(createWidget('sequencer', { id: 'b_seq', x: 4, y: 222, w: 232, h: 14 }));
  for (let i = 0; i < 8; i++) out.push(createWidget('text', { id: `b_l${i}`, x: 4 + (i % 4) * 59, y: 122 - (i < 4 ? 54 : 0) + 0, w: 50, h: 8, props: { text: `Label ${i + 1}`, font: '5x7', color: '#848284' } }));
  for (let i = 0; i < 5; i++) out.push(createWidget('line', { id: `b_d${i}`, x: 0, y: 16 + i * 2, w: 240 - i * 10, h: 1, props: { color: '#424142' } }));
  out.push(createWidget('ellipse', { id: 'b_led', x: 160, y: 3, w: 8, h: 8, props: { fill: '#00FF00' } }));
  return out;
}
