import { describe, expect, it } from 'vitest';
import { cmd, ProjectStore, type Widget } from '@fm1box/project-model';
import {
  centerView, fitZoom, hoverCursor, IDLE, keyAction, pointerDown, pointerMove, pointerUp, screenToView, viewToScreen, zoomAt,
  type Effect, type InteractionContext, type InteractionState, type PointerInput,
} from './interaction';
import { addScreen, emptyProject } from './test-fixtures';
import { createWidget } from './widgets';

const rect = (id: string, x: number, y: number, w = 20, h = 20, extra: Partial<Widget> = {}): Widget => ({ ...createWidget('rect', { id, x, y, w, h, name: id }), ...extra });

/** A tiny harness that plays the role of the React layer: applies effects to a real ProjectStore. */
class Harness {
  store: ProjectStore;
  selection: string[] = [];
  state: InteractionState = IDLE;
  log: Effect[] = [];
  gesture = 0;
  snap = { enabled: false, grid: 1 };
  zoom = 2;
  constructor(widgets: Widget[]) {
    const p = emptyProject();
    addScreen(p, 's', widgets);
    this.store = new ProjectStore(p);
  }
  get widgets(): Widget[] { return this.store.project.screens.s!.widgets; }
  ctx(): InteractionContext { return { widgets: this.widgets, selection: this.selection, screen: { width: 240, height: 240 }, zoom: this.zoom, snap: this.snap }; }
  private run(step: { state: InteractionState; effects: Effect[] }): Effect[] {
    this.state = step.state;
    for (const e of step.effects) {
      this.log.push(e);
      if (e.type === 'select') this.selection = e.ids;
      if (e.type === 'rects') this.store.apply(cmd.setWidgetRects(this.store.project, 's', e.rects, e.label, e.coalesceKey));
    }
    return step.effects;
  }
  down(p: PointerInput): Effect[] { return this.run(pointerDown(this.state, this.ctx(), p, `g${++this.gesture}`)); }
  move(p: PointerInput): Effect[] { return this.run(pointerMove(this.state, this.ctx(), p)); }
  up(p: PointerInput): Effect[] { return this.run(pointerUp(this.state, this.ctx(), p)); }
  drag(from: [number, number], to: [number, number], mods: Partial<PointerInput> = {}, steps = 4): void {
    this.down({ x: from[0], y: from[1], button: 0, ...mods });
    for (let i = 1; i <= steps; i++) this.move({ x: from[0] + ((to[0] - from[0]) * i) / steps, y: from[1] + ((to[1] - from[1]) * i) / steps, ...mods });
    this.up({ x: to[0], y: to[1], ...mods });
  }
  w(id: string): Widget { return this.widgets.find((x) => x.id === id)!; }
}

describe('selection by click', () => {
  it('selects the widget under the pointer and clears on empty space', () => {
    const h = new Harness([rect('a', 10, 10), rect('b', 50, 10)]);
    h.down({ x: 15, y: 15, button: 0 }); h.up({ x: 15, y: 15 });
    expect(h.selection).toEqual(['a']);
    expect(h.state).toEqual(IDLE);
    h.down({ x: 55, y: 15, button: 0 }); h.up({ x: 55, y: 15 });
    expect(h.selection).toEqual(['b']);
    h.down({ x: 200, y: 200, button: 0 }); h.up({ x: 200, y: 200 });
    expect(h.selection).toEqual([]);
    expect(h.store.canUndo).toBe(false);
  });
  it('shift/ctrl toggles membership', () => {
    const h = new Harness([rect('a', 10, 10), rect('b', 50, 10)]);
    h.down({ x: 15, y: 15, button: 0 }); h.up({ x: 15, y: 15 });
    h.down({ x: 55, y: 15, button: 0, shift: true }); h.up({ x: 55, y: 15, shift: true });
    expect(h.selection).toEqual(['a', 'b']);
    h.down({ x: 15, y: 15, button: 0, ctrl: true }); h.up({ x: 15, y: 15, ctrl: true });
    expect(h.selection).toEqual(['b']);
  });
  it('a plain click on one member of a multi-selection collapses to it on release, not on press', () => {
    const h = new Harness([rect('a', 10, 10), rect('b', 50, 10)]);
    h.selection = ['a', 'b'];
    h.down({ x: 15, y: 15, button: 0 });
    expect(h.selection).toEqual(['a', 'b']);
    h.up({ x: 15, y: 15 });
    expect(h.selection).toEqual(['a']);
  });
  it('ignores hidden and locked widgets and non-primary buttons', () => {
    const h = new Harness([rect('a', 10, 10, 20, 20, { locked: true }), rect('b', 50, 10, 20, 20, { visible: false })]);
    h.down({ x: 15, y: 15, button: 0 }); h.up({ x: 15, y: 15 });
    expect(h.selection).toEqual([]);
    expect(h.down({ x: 15, y: 15, button: 2 })).toEqual([]);
    expect(h.state).toEqual(IDLE);
  });
});

describe('drag to move', () => {
  it('moves the selection and coalesces the whole gesture into one undo step', () => {
    const h = new Harness([rect('a', 10, 10), rect('b', 50, 10)]);
    h.drag([15, 15], [45, 35], {}, 10);
    expect(h.w('a')).toMatchObject({ x: 40, y: 30 });
    expect(h.store.history()).toHaveLength(1);
    const keys = new Set(h.log.filter((e) => e.type === 'rects').map((e) => (e as Extract<Effect, { type: 'rects' }>).coalesceKey));
    expect([...keys]).toEqual(['move:g1']);
    h.store.undo();
    expect(h.w('a')).toMatchObject({ x: 10, y: 10 });
    // a second gesture gets its own key -> its own undo step
    h.drag([15, 15], [20, 20]);
    h.drag([20, 20], [30, 30]);
    expect(h.store.history()).toHaveLength(2);
  });
  it('does not start a drag below the threshold', () => {
    const h = new Harness([rect('a', 10, 10)]);
    h.down({ x: 15, y: 15, button: 0 });
    h.move({ x: 16, y: 15 });
    expect(h.state.mode).toBe('press');
    h.up({ x: 16, y: 15 });
    expect(h.store.canUndo).toBe(false);
    expect(h.w('a').x).toBe(10);
  });
  it('moves every selected widget together and leaves locked ones', () => {
    const h = new Harness([rect('a', 10, 10), rect('b', 50, 10), rect('c', 90, 10, 20, 20, { locked: true })]);
    h.selection = ['a', 'b', 'c'];
    h.drag([15, 15], [25, 45]);
    expect([h.w('a').x, h.w('a').y, h.w('b').x, h.w('b').y, h.w('c').x, h.w('c').y]).toEqual([20, 40, 60, 40, 90, 10]);
    expect(h.selection).toEqual(['a', 'b', 'c']);
  });
  it('shift constrains to the dominant axis', () => {
    const h = new Harness([rect('a', 10, 10)]);
    h.selection = ['a'];
    h.down({ x: 15, y: 15, button: 0 });
    h.move({ x: 55, y: 22, shift: true });
    expect(h.w('a')).toMatchObject({ x: 50, y: 10 });
    h.up({ x: 55, y: 22, shift: true });
  });
  it('snaps to other widgets with guides, clears guides on release, and alt disables snapping', () => {
    const h = new Harness([rect('a', 10, 10), rect('b', 100, 100)]);
    h.snap = { enabled: true, grid: 1 };
    h.down({ x: 15, y: 15, button: 0 });
    const fx = h.move({ x: 15 + 68, y: 15 + 60 }); // a would be at 78,70: right edge 98 -> snaps to b.left 100
    expect(h.w('a')).toMatchObject({ x: 80, y: 70 });
    expect(fx.find((e) => e.type === 'guides')).toMatchObject({ guides: [{ axis: 'x', pos: 100, kind: 'edge' }] });
    h.move({ x: 15 + 68, y: 15 + 60, alt: true });
    expect(h.w('a')).toMatchObject({ x: 78, y: 70 });
    const up = h.up({ x: 83, y: 75 });
    expect(up).toContainEqual({ type: 'guides', guides: [] });
    expect(h.store.history()).toHaveLength(1);
  });
  it('snaps to the grid when no object is near', () => {
    const h = new Harness([rect('a', 8, 8)]);
    h.snap = { enabled: true, grid: 8 };
    h.drag([12, 12], [12 + 13, 12 + 3]);
    expect(h.w('a')).toMatchObject({ x: 24, y: 8 });
  });
});

describe('resize', () => {
  it('resizes from a handle in one undo step and respects the widget minimum size', () => {
    const h = new Harness([createWidget('knob', { id: 'k', x: 50, y: 50, w: 40, h: 50 })]);
    h.selection = ['k'];
    h.drag([90, 100], [110, 120]);
    expect(h.w('k')).toMatchObject({ x: 50, y: 50, w: 60, h: 70 });
    expect(h.store.history()).toHaveLength(1);
    h.drag([110, 120], [0, 0]);
    expect(h.w('k')).toMatchObject({ x: 50, y: 50, w: 9, h: 9 });
    h.store.undo(); h.store.undo();
    expect(h.w('k')).toMatchObject({ w: 40, h: 50 });
  });
  it('scales a multi-selection and the children of a resized group', () => {
    const g = createWidget('group', { id: 'g', x: 100, y: 100, w: 40, h: 40 });
    g.children = [rect('c1', 0, 0, 20, 20), rect('c2', 20, 20, 20, 20)];
    const h = new Harness([rect('a', 0, 0, 20, 20), rect('b', 20, 0, 20, 20), g]);
    h.selection = ['a', 'b'];
    h.drag([40, 10], [80, 10]);
    expect([h.w('a').x, h.w('a').w, h.w('b').x, h.w('b').w]).toEqual([0, 40, 40, 40]);
    h.selection = ['g'];
    h.drag([140, 140], [180, 140]);
    const grp = h.w('g');
    expect(grp).toMatchObject({ w: 80, h: 40 });
    expect(grp.children!.map((c) => [c.x, c.y, c.w, c.h])).toEqual([[0, 0, 40, 20], [40, 20, 40, 20]]);
  });
  it('shows the right cursor over handles, widgets and empty space', () => {
    const h = new Harness([rect('a', 10, 10, 40, 40)]);
    expect(hoverCursor(h.ctx(), { x: 20, y: 20 })).toBe('move');
    expect(hoverCursor(h.ctx(), { x: 200, y: 200 })).toBe('default');
    h.selection = ['a'];
    expect(hoverCursor(h.ctx(), { x: 50, y: 50 })).toBe('nwse-resize');
    expect(hoverCursor(h.ctx(), { x: 30, y: 10 })).toBe('ns-resize');
    expect(hoverCursor(h.ctx(), { x: 30, y: 30, space: true })).toBe('grab');
    expect(h.move({ x: 50, y: 30 })).toEqual([{ type: 'cursor', cursor: 'ew-resize' }]);
  });
});

describe('marquee and pan', () => {
  it('selects widgets touched by the marquee and adds to the selection with shift', () => {
    const h = new Harness([rect('a', 10, 10), rect('b', 50, 10), rect('c', 150, 150)]);
    h.down({ x: 5, y: 5, button: 0 });
    const fx = h.move({ x: 60, y: 40 });
    expect(fx[0]).toEqual({ type: 'marquee', rect: { x: 5, y: 5, w: 55, h: 35 } });
    expect(h.selection).toEqual(['a', 'b']);
    h.move({ x: 20, y: 40 });
    expect(h.selection).toEqual(['a']);
    expect(h.up({ x: 20, y: 40 })).toContainEqual({ type: 'marquee', rect: null });
    h.drag([140, 140], [200, 200], { shift: true });
    expect(h.selection).toEqual(['a', 'c']);
    expect(h.store.canUndo).toBe(false);
  });
  it('pans with the middle button or space, in client pixels', () => {
    const h = new Harness([rect('a', 10, 10)]);
    h.down({ x: 15, y: 15, button: 1, clientX: 100, clientY: 100 });
    expect(h.state.mode).toBe('pan');
    expect(h.move({ x: 0, y: 0, clientX: 130, clientY: 90 })).toEqual([{ type: 'pan', dx: 30, dy: -10 }]);
    expect(h.move({ x: 0, y: 0, clientX: 131, clientY: 90 })).toEqual([{ type: 'pan', dx: 1, dy: 0 }]);
    h.up({ x: 0, y: 0 });
    expect(h.state).toEqual(IDLE);
    expect(h.selection).toEqual([]);
    h.down({ x: 15, y: 15, button: 0, space: true, clientX: 0, clientY: 0 });
    expect(h.state.mode).toBe('pan');
  });
});

describe('keyboard', () => {
  it('maps editing keys', () => {
    expect(keyAction({ key: 'ArrowLeft' })).toEqual({ type: 'nudge', dx: -1, dy: 0 });
    expect(keyAction({ key: 'ArrowDown', shift: true })).toEqual({ type: 'nudge', dx: 0, dy: 10 });
    expect(keyAction({ key: 'Delete' })).toEqual({ type: 'delete' });
    expect(keyAction({ key: 'Backspace' })).toEqual({ type: 'delete' });
    expect(keyAction({ key: 'c', ctrl: true })).toEqual({ type: 'copy' });
    expect(keyAction({ key: 'V', ctrl: true })).toEqual({ type: 'paste' });
    expect(keyAction({ key: 'd', ctrl: true })).toEqual({ type: 'duplicate' });
    expect(keyAction({ key: 'a', ctrl: true })).toEqual({ type: 'selectAll' });
    expect(keyAction({ key: 'g', ctrl: true })).toEqual({ type: 'group' });
    expect(keyAction({ key: 'G', ctrl: true, shift: true })).toEqual({ type: 'ungroup' });
    expect(keyAction({ key: ']' })).toEqual({ type: 'zorder', op: 'forward' });
    expect(keyAction({ key: '[' })).toEqual({ type: 'zorder', op: 'backward' });
    expect(keyAction({ key: ']', ctrl: true })).toEqual({ type: 'zorder', op: 'front' });
    expect(keyAction({ key: 'Escape' })).toEqual({ type: 'deselect' });
    expect(keyAction({ key: 'z', ctrl: true })).toEqual({ type: 'undo' });
    expect(keyAction({ key: 'q' })).toBeNull();
    expect(keyAction({ key: 'c' })).toBeNull();
  });
});

describe('view transform', () => {
  it('fits and centres the screen', () => {
    expect(fitZoom(800, 600, 240, 240)).toBe(2);
    expect(fitZoom(100, 100, 240, 240)).toBe(1);
    expect(fitZoom(9000, 9000, 240, 240)).toBe(8);
    expect(centerView(800, 600, 240, 240, 2)).toEqual({ zoom: 2, panX: 160, panY: 60 });
  });
  it('zooms around the cursor and converts coordinates both ways', () => {
    const v = { zoom: 2, panX: 100, panY: 50 };
    const under = viewToScreen(v, 300, 250);
    expect(under).toEqual({ x: 100, y: 100 });
    const z = zoomAt(v, 1, 300, 250);
    expect(z.zoom).toBe(3);
    expect(viewToScreen(z, 300, 250)).toEqual(under);
    expect(screenToView(z, 100, 100)).toEqual({ x: 300, y: 250 });
    expect(zoomAt({ zoom: 8, panX: 0, panY: 0 }, 1, 0, 0).zoom).toBe(8);
    expect(zoomAt({ zoom: 1, panX: 0, panY: 0 }, -1, 0, 0).zoom).toBe(1);
    expect(zoomAt({ zoom: 6, panX: 0, panY: 0 }, 1, 0, 0).zoom).toBe(8);
  });
});
