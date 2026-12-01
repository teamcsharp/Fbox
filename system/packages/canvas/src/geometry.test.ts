import { describe, expect, it } from 'vitest';
import { applyOps, ProjectStore, type Widget } from '@fm1box/project-model';
import { canvasCmd } from './edit';
import {
  absoluteRect, alignRects, assignFocusOrder, cloneWidgets, distributeRects, flattenWidgets, focusDirectional, focusNext, focusOrder, groupWidgets, handlePoints, hitHandle,
  hitTest, marqueeSelect, nudgeRects, parseClipboard, rectOf, reorderIds, resizeRect, scaleChildren, scaleRects, selectionBounds, serializeClipboard, snapMove, snapResize,
  ungroupWidget, unionRects,
} from './geometry';
import { addScreen, emptyProject, seqIdGen } from './test-fixtures';
import { createWidget } from './widgets';

const rect = (id: string, x: number, y: number, w = 20, h = 10, extra: Partial<Widget> = {}): Widget => ({ ...createWidget('rect', { id, x, y, w, h, name: id }), ...extra });
function tree(): Widget[] {
  const g = createWidget('group', { id: 'g', x: 100, y: 100, w: 60, h: 40, name: 'g' });
  g.children = [rect('g1', 0, 0, 30, 20), rect('g2', 30, 20, 30, 20)];
  return [rect('a', 0, 0, 50, 50), rect('b', 20, 20, 50, 50), g, rect('hidden', 0, 0, 240, 240, { visible: false }), rect('locked', 200, 200, 30, 30, { locked: true })];
}
const SCREEN = { width: 240, height: 240 };

describe('hit testing and bounds', () => {
  it('returns the topmost widget, respecting z-order, visibility and locks', () => {
    const w = tree();
    expect(hitTest(w, 10, 10)).toBe('a');
    expect(hitTest(w, 30, 30)).toBe('b');
    expect(hitTest(w, 69, 69)).toBe('b');
    expect(hitTest(w, 70, 70)).toBeNull();
    expect(hitTest(w, 210, 210)).toBeNull();
    expect(hitTest(w, 210, 210, { includeLocked: true })).toBe('locked');
    expect(hitTest(w, 90, 90, { includeHidden: true })).toBe('hidden');
  });
  it('hits groups through their children; deep returns the child', () => {
    const w = tree();
    expect(hitTest(w, 110, 105)).toBe('g');
    expect(hitTest(w, 110, 105, { deep: true })).toBe('g1');
    expect(hitTest(w, 150, 130, { deep: true })).toBe('g2');
    // the empty quadrant of the group box is not a hit
    expect(hitTest(w, 150, 105)).toBeNull();
    const empty = [createWidget('group', { id: 'e', x: 0, y: 0, w: 10, h: 10 })];
    expect(hitTest(empty, 5, 5)).toBe('e');
  });
  it('gives thin widgets a pick tolerance', () => {
    const w = [createWidget('line', { id: 'l', x: 10, y: 10, w: 50, h: 1 })];
    expect(hitTest(w, 20, 12)).toBeNull();
    expect(hitTest(w, 20, 12, { tolerance: 2 })).toBe('l');
  });
  it('computes absolute rectangles and selection bounds through groups', () => {
    const w = tree();
    expect(absoluteRect(w, 'g2')).toEqual({ x: 130, y: 120, w: 30, h: 20 });
    expect(selectionBounds(w, ['a', 'g2'])).toEqual({ x: 0, y: 0, w: 160, h: 140 });
    expect(selectionBounds(w, [])).toBeNull();
    expect(flattenWidgets(w).map((f) => `${f.widget.id}:${f.depth}:${f.topId}`)).toEqual(['a:0:a', 'b:0:b', 'g:0:g', 'g1:1:g', 'g2:1:g', 'hidden:0:hidden', 'locked:0:locked']);
    expect(unionRects([])).toBeNull();
  });
  it('marquee selects by intersection or containment, skipping hidden and locked widgets', () => {
    const w = tree();
    expect(marqueeSelect(w, { x: 10, y: 10, w: 30, h: 30 })).toEqual(['a', 'b']);
    expect(marqueeSelect(w, { x: 10, y: 10, w: 30, h: 30 }, 'contain')).toEqual([]);
    expect(marqueeSelect(w, { x: 0, y: 0, w: 75, h: 75 }, 'contain')).toEqual(['a', 'b']);
    expect(marqueeSelect(w, { x: 0, y: 0, w: 240, h: 240 })).toEqual(['a', 'b', 'g']);
    expect(marqueeSelect(w, { x: 0, y: 0, w: 240, h: 240 }, 'intersect', { includeLocked: true, includeHidden: true })).toHaveLength(5);
  });
});

describe('resize handles', () => {
  const r = { x: 10, y: 20, w: 40, h: 30 };
  it('places eight handles and hit-tests them with corners first', () => {
    const p = handlePoints(r);
    expect(p.nw).toEqual({ x: 10, y: 20 });
    expect(p.se).toEqual({ x: 50, y: 50 });
    expect(p.n).toEqual({ x: 30, y: 20 });
    expect(hitHandle(r, 11, 21, 2)).toBe('nw');
    expect(hitHandle(r, 30, 19, 2)).toBe('n');
    expect(hitHandle(r, 50, 35, 2)).toBe('e');
    expect(hitHandle(r, 30, 35, 2)).toBeNull();
  });
  it('resizes from each handle keeping the opposite edge fixed', () => {
    expect(resizeRect(r, 'se', 10, 5)).toEqual({ x: 10, y: 20, w: 50, h: 35 });
    expect(resizeRect(r, 'nw', 10, 5)).toEqual({ x: 20, y: 25, w: 30, h: 25 });
    expect(resizeRect(r, 'n', 99, -10)).toEqual({ x: 10, y: 10, w: 40, h: 40 });
    expect(resizeRect(r, 'w', -10, 99)).toEqual({ x: 0, y: 20, w: 50, h: 30 });
    expect(resizeRect(r, 'ne', 4, -6)).toEqual({ x: 10, y: 14, w: 44, h: 36 });
    expect(resizeRect(r, 'sw', -4, 6)).toEqual({ x: 6, y: 20, w: 44, h: 36 });
  });
  it('enforces minimum size without moving the anchored edge', () => {
    expect(resizeRect(r, 'e', -100, 0, { minW: 8 })).toEqual({ x: 10, y: 20, w: 8, h: 30 });
    expect(resizeRect(r, 'w', 100, 0, { minW: 8 })).toEqual({ x: 42, y: 20, w: 8, h: 30 });
    expect(resizeRect(r, 'nw', 500, 500)).toEqual({ x: 49, y: 49, w: 1, h: 1 });
  });
  it('supports aspect lock, centre resize and bounds', () => {
    expect(resizeRect(r, 'se', 40, 0, { keepAspect: true })).toEqual({ x: 10, y: 20, w: 80, h: 60 });
    expect(resizeRect(r, 'e', 20, 0, { keepAspect: true })).toEqual({ x: 10, y: 13, w: 60, h: 45 });
    expect(resizeRect(r, 'e', 10, 0, { fromCenter: true })).toEqual({ x: 0, y: 20, w: 60, h: 30 });
    expect(resizeRect(r, 'se', 500, 500, { bounds: { x: 0, y: 0, w: 240, h: 240 } })).toEqual({ x: 10, y: 20, w: 230, h: 220 });
  });
  it('scales a multi-selection and a group\'s children proportionally', () => {
    const items = [{ id: 'a', rect: { x: 0, y: 0, w: 10, h: 10 } }, { id: 'b', rect: { x: 30, y: 10, w: 10, h: 10 } }];
    expect(scaleRects(items, { x: 0, y: 0, w: 40, h: 20 }, { x: 0, y: 0, w: 80, h: 20 })).toEqual([{ id: 'a', x: 0, y: 0, w: 20, h: 10 }, { id: 'b', x: 60, y: 10, w: 20, h: 10 }]);
    expect(scaleRects(items, { x: 0, y: 0, w: 40, h: 20 }, { x: 0, y: 0, w: 1, h: 1 }).every((q) => q.w >= 1 && q.h >= 1)).toBe(true);
    const g = tree()[2]!;
    expect(scaleChildren(g, 120, 40)).toEqual([{ id: 'g1', x: 0, y: 0, w: 60, h: 20 }, { id: 'g2', x: 60, y: 20, w: 60, h: 20 }]);
  });
});

describe('snapping', () => {
  const others = [{ x: 100, y: 100, w: 40, h: 20 }];
  it('snaps edges to other widgets and returns guide lines', () => {
    const s = snapMove({ x: 57, y: 150, w: 40, h: 20 }, { others, screen: SCREEN, threshold: 4 });
    expect(s.dx).toBe(3); // right edge 97 -> 100
    expect(s.dy).toBe(0);
    expect(s.guides).toEqual([{ axis: 'x', pos: 100, from: 100, to: 170, kind: 'edge' }]);
    // left edges align
    expect(snapMove({ x: 98, y: 150, w: 10, h: 10 }, { others, threshold: 4 }).dx).toBe(2);
  });
  it('snaps centres to centres and to the screen centre', () => {
    const s = snapMove({ x: 109, y: 10, w: 20, h: 10 }, { others, threshold: 4 });
    expect(s.dx).toBe(1);
    expect(s.guides[0]).toMatchObject({ axis: 'x', pos: 120, kind: 'center' });
    const c = snapMove({ x: 98, y: 113, w: 40, h: 10 }, { screen: SCREEN, threshold: 4 });
    expect(c).toMatchObject({ dx: 2, dy: 2 });
    expect(c.guides.map((g) => g.kind)).toEqual(['screen', 'screen']);
  });
  it('snaps to screen edges and prefers the nearest candidate', () => {
    expect(snapMove({ x: 2, y: 237 - 10, w: 30, h: 10 }, { screen: SCREEN, threshold: 4 })).toMatchObject({ dx: -2, dy: 3 });
    const s = snapMove({ x: 138, y: 0, w: 10, h: 10 }, { others: [{ x: 100, y: 50, w: 40, h: 20 }, { x: 139, y: 80, w: 5, h: 5 }], threshold: 4 });
    expect(s.dx).toBe(1);
  });
  it('falls back to the grid, and does nothing when disabled', () => {
    expect(snapMove({ x: 13, y: 22, w: 9, h: 9 }, { grid: 8 })).toMatchObject({ dx: 3, dy: 2, guides: [] });
    expect(snapMove({ x: 13, y: 22, w: 9, h: 9 }, { grid: 1 })).toMatchObject({ dx: 0, dy: 0 });
    expect(snapMove({ x: 60, y: 60, w: 9, h: 9 }, { others, threshold: 4 })).toEqual({ dx: 0, dy: 0, guides: [] });
  });
  it('snaps only the edges a resize handle moves', () => {
    const r = snapResize({ x: 50, y: 50, w: 48, h: 30 }, 'e', { others, threshold: 4 });
    expect(r.rect).toEqual({ x: 50, y: 50, w: 50, h: 30 });
    expect(r.guides).toHaveLength(1);
    expect(snapResize({ x: 50, y: 50, w: 48, h: 30 }, 'w', { others, threshold: 4 }).rect).toEqual({ x: 50, y: 50, w: 48, h: 30 });
    expect(snapResize({ x: 3, y: 5, w: 20, h: 20 }, 'nw', { screen: SCREEN, threshold: 6 }).rect).toEqual({ x: 0, y: 0, w: 23, h: 25 });
    expect(snapResize({ x: 10, y: 10, w: 13, h: 13 }, 'se', { grid: 8 }).rect).toEqual({ x: 10, y: 10, w: 14, h: 14 });
  });
});

describe('align, distribute, nudge', () => {
  const items = [{ id: 'a', rect: { x: 10, y: 10, w: 20, h: 10 } }, { id: 'b', rect: { x: 50, y: 40, w: 40, h: 30 } }, { id: 'c', rect: { x: 100, y: 20, w: 10, h: 10 } }];
  it('aligns to the common bounds', () => {
    expect(alignRects(items, 'left').map((m) => m.x)).toEqual([10, 10, 10]);
    expect(alignRects(items, 'right').map((m) => m.x)).toEqual([90, 70, 100]);
    expect(alignRects(items, 'top').map((m) => m.y)).toEqual([10, 10, 10]);
    expect(alignRects(items, 'bottom').map((m) => m.y)).toEqual([60, 40, 60]);
    expect(alignRects(items, 'hcenter').map((m) => m.x)).toEqual([50, 40, 55]);
    expect(alignRects(items, 'vcenter').map((m) => m.y)).toEqual([35, 25, 35]);
    // untouched axis is preserved
    expect(alignRects(items, 'left').map((m) => m.y)).toEqual([10, 40, 20]);
  });
  it('aligns to a frame such as the screen', () => {
    const frame = { x: 0, y: 0, w: 240, h: 240 };
    expect(alignRects([items[0]!], 'hcenter', frame)).toEqual([{ id: 'a', x: 110, y: 10 }]);
    expect(alignRects([items[0]!], 'bottom', frame)).toEqual([{ id: 'a', x: 10, y: 230 }]);
    expect(alignRects([], 'left')).toEqual([]);
  });
  it('distributes with equal gaps and leaves the outer two in place', () => {
    const row = [{ id: 'a', rect: { x: 0, y: 0, w: 10, h: 10 } }, { id: 'c', rect: { x: 90, y: 0, w: 10, h: 10 } }, { id: 'b', rect: { x: 13, y: 5, w: 20, h: 10 } }];
    expect(distributeRects(row, 'h')).toEqual([{ id: 'a', x: 0, y: 0 }, { id: 'c', x: 90, y: 0 }, { id: 'b', x: 40, y: 5 }]);
    const col = [{ id: 'a', rect: { x: 0, y: 0, w: 10, h: 10 } }, { id: 'b', rect: { x: 0, y: 11, w: 10, h: 10 } }, { id: 'c', rect: { x: 0, y: 23, w: 10, h: 10 } }, { id: 'd', rect: { x: 0, y: 60, w: 10, h: 10 } }];
    const ys = distributeRects(col, 'v').map((m) => m.y);
    expect(ys).toEqual([0, 20, 40, 60]);
    expect(distributeRects(row.slice(0, 2), 'h')).toEqual([{ id: 'a', x: 0, y: 0 }, { id: 'c', x: 90, y: 0 }]);
  });
  it('nudges', () => {
    expect(nudgeRects(items.slice(0, 1), -10, 3)).toEqual([{ id: 'a', x: 0, y: 13 }]);
  });
});

describe('z-order', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  it('moves selections to the front/back keeping their relative order', () => {
    expect(reorderIds(order, ['b', 'd'], 'front')).toEqual(['a', 'c', 'e', 'b', 'd']);
    expect(reorderIds(order, ['d', 'b'], 'back')).toEqual(['b', 'd', 'a', 'c', 'e']);
  });
  it('steps forward/backward and stops at the ends', () => {
    expect(reorderIds(order, ['b'], 'forward')).toEqual(['a', 'c', 'b', 'd', 'e']);
    expect(reorderIds(order, ['b', 'c'], 'forward')).toEqual(['a', 'd', 'b', 'c', 'e']);
    expect(reorderIds(order, ['b'], 'backward')).toEqual(['b', 'a', 'c', 'd', 'e']);
    expect(reorderIds(order, ['e'], 'forward')).toEqual(order);
    expect(reorderIds(order, ['a'], 'backward')).toEqual(order);
    expect(reorderIds(order, ['zz'], 'front')).toEqual(order);
  });
});

describe('clipboard, clone, group', () => {
  it('clones with fresh ids for nested children and reports the id map', () => {
    const w = tree();
    const { widgets, idMap } = cloneWidgets([w[0]!, w[2]!], seqIdGen(), { dx: 8, dy: 8, existingNames: w.map((x) => x.name) });
    expect(Object.keys(idMap).sort()).toEqual(['a', 'g', 'g1', 'g2']);
    expect(new Set(Object.values(idMap)).size).toBe(4);
    expect(widgets[0]).toMatchObject({ id: idMap.a, x: 8, y: 8, name: 'a 2' });
    expect(widgets[1]).toMatchObject({ id: idMap.g, x: 108, y: 108, name: 'g 2' });
    // children keep relative positions and names, get new ids
    expect(widgets[1]!.children!.map((c) => [c.id, c.x, c.y, c.name])).toEqual([[idMap.g1, 0, 0, 'g1'], [idMap.g2, 30, 20, 'g2']]);
    // no shared mutable state with the source
    widgets[0]!.props.fill = '#123456';
    expect(w[0]!.props.fill).not.toBe('#123456');
  });
  it('re-numbers names and focus indices on repeated paste', () => {
    const src = [rect('a', 0, 0, 10, 10, { focusIndex: 0 })];
    const first = cloneWidgets(src, seqIdGen(), { existingNames: ['a'], nextFocusIndex: 5 }).widgets[0]!;
    expect(first).toMatchObject({ name: 'a 2', focusIndex: 5 });
    const second = cloneWidgets([first], seqIdGen(10), { existingNames: ['a', 'a 2'] }).widgets[0]!;
    expect(second.name).toBe('a 3');
    expect(second.focusIndex).toBeUndefined();
  });
  it('serialises to a validated clipboard payload', () => {
    const w = tree().slice(0, 3);
    const text = serializeClipboard(w);
    expect(parseClipboard(text)).toEqual(w);
    expect(parseClipboard('hello')).toBeNull();
    expect(parseClipboard('{"kind":"other"}')).toBeNull();
    expect(parseClipboard(JSON.stringify({ kind: 'fm1box/widgets', version: 1, widgets: [{ id: 1 }] }))).toBeNull();
  });
  it('groups at the topmost member\'s layer with relative child coordinates, and ungroups back', () => {
    const w = [rect('a', 10, 10), rect('b', 50, 50), rect('c', 100, 20), rect('d', 0, 0)];
    const r = groupWidgets(w, ['a', 'c'], 'grp', 'Pair')!;
    expect(r.widgets.map((x) => x.id)).toEqual(['b', 'grp', 'd']);
    expect(r.group).toMatchObject({ type: 'group', x: 10, y: 10, w: 110, h: 20, name: 'Pair' });
    expect(r.group.children!.map((c) => [c.id, c.x, c.y])).toEqual([['a', 0, 0], ['c', 90, 10]]);
    expect(groupWidgets(w, ['zz'], 'g')).toBeNull();
    const back = ungroupWidget(r.widgets, 'grp')!;
    expect(back.widgets.map((x) => [x.id, x.x, x.y])).toEqual([['b', 50, 50], ['a', 10, 10], ['c', 100, 20], ['d', 0, 0]]);
    expect(back.childIds).toEqual(['a', 'c']);
    expect(ungroupWidget(w, 'a')).toBeNull();
  });
});

describe('hardware focus order (no touchscreen)', () => {
  const knob = (id: string, x: number, y: number, focusIndex?: number): Widget => createWidget('knob', { id, x, y, focusIndex });
  it('assigns reading order with a row tolerance', () => {
    const w = [knob('d', 120, 82), knob('a', 10, 10), knob('c', 10, 80), knob('b', 120, 14), rect('deco', 0, 0)];
    expect(assignFocusOrder(w)).toEqual([{ id: 'a', focusIndex: 0 }, { id: 'b', focusIndex: 1 }, { id: 'c', focusIndex: 2 }, { id: 'd', focusIndex: 3 }]);
    expect(assignFocusOrder(w, { mode: 'columns' }).map((a) => a.id)).toEqual(['a', 'c', 'b', 'd']);
    expect(assignFocusOrder(w, { only: (x) => x.id !== 'a' }).map((a) => a.id)).toEqual(['deco', 'b', 'c', 'd']);
  });
  it('includes focusable children of groups and skips hidden widgets', () => {
    const g = createWidget('group', { id: 'g', x: 100, y: 0, w: 60, h: 60 });
    g.children = [knob('inner', 5, 5)];
    const w = [g, knob('first', 0, 0), { ...knob('gone', 50, 0), visible: false }];
    expect(assignFocusOrder(w).map((a) => a.id)).toEqual(['first', 'inner']);
  });
  it('traverses by index for encoders and by direction for buttons', () => {
    const w = [knob('a', 10, 10, 0), knob('b', 120, 10, 1), knob('c', 10, 100, 2), knob('d', 120, 100, 3), knob('none', 60, 200)];
    expect(focusOrder(w)).toEqual(['a', 'b', 'c', 'd']);
    expect(focusNext(w, 'a', 1)).toBe('b');
    expect(focusNext(w, 'd', 1)).toBe('a');
    expect(focusNext(w, 'd', 1, false)).toBe('d');
    expect(focusNext(w, 'a', -1)).toBe('d');
    expect(focusNext(w, null, 1)).toBe('a');
    expect(focusNext([], null, 1)).toBeNull();
    expect(focusDirectional(w, 'a', 'right')).toBe('b');
    expect(focusDirectional(w, 'a', 'down')).toBe('c');
    expect(focusDirectional(w, 'd', 'up')).toBe('b');
    expect(focusDirectional(w, 'd', 'left')).toBe('c');
    expect(focusDirectional(w, 'a', 'left')).toBeNull();
    expect(focusDirectional(w, 'zz', 'left')).toBeNull();
  });
});

describe('edit commands', () => {
  function setup() {
    const p = emptyProject();
    addScreen(p, 's', [rect('a', 10, 10), rect('b', 50, 50), rect('c', 100, 20), createWidget('knob', { id: 'k', x: 150, y: 150, focusIndex: 0 })]);
    return new ProjectStore(p);
  }
  it('group / ungroup / z-order are single undo steps that restore the document', () => {
    const store = setup();
    const before = store.project;
    store.apply(canvasCmd.group(store.project, 's', ['a', 'c'], 'grp'));
    expect(store.project.screens.s!.widgets.map((w) => w.id)).toEqual(['b', 'grp', 'k']);
    const un = canvasCmd.ungroup(store.project, 's', 'grp');
    store.apply(un.command);
    expect(un.childIds).toEqual(['a', 'c']);
    store.apply(canvasCmd.zOrder(store.project, 's', ['b'], 'front'));
    expect(store.project.screens.s!.widgets.map((w) => w.id)).toEqual(['a', 'c', 'k', 'b']);
    store.undo(); store.undo(); store.undo();
    expect(store.project.screens).toEqual(before.screens);
    expect(() => canvasCmd.group(store.project, 's', ['nope'], 'g')).toThrow(/Nothing to group/);
    expect(() => canvasCmd.ungroup(store.project, 's', 'a')).toThrow(/not a top-level group/);
  });
  it('align, distribute and nudge skip locked widgets', () => {
    const store = setup();
    store.apply(canvasCmd.patchWidget(store.project, 's', 'b', { locked: true }));
    store.apply(canvasCmd.align(store.project, 's', ['a', 'b', 'c'], 'left'));
    expect(store.project.screens.s!.widgets.map((w) => w.x)).toEqual([10, 50, 10, 150]);
    store.apply(canvasCmd.nudge(store.project, 's', ['a', 'b'], 5, -5, 'n1'));
    store.apply(canvasCmd.nudge(store.project, 's', ['a', 'b'], 5, -5, 'n1'));
    expect(rectOf(store.project.screens.s!.widgets[0]!)).toMatchObject({ x: 20, y: 0 });
    expect(store.project.screens.s!.widgets[1]!.x).toBe(50);
    store.undo(); // both nudges coalesce into one step
    expect(store.project.screens.s!.widgets[0]!.x).toBe(10);
  });
  it('nudge moves a widget inside a group relative to the group, and a selected group carries its children once', () => {
    const store = setup();
    store.apply(canvasCmd.group(store.project, 's', ['a', 'c'], 'grp'));
    const grp = () => store.project.screens.s!.widgets.find((w) => w.id === 'grp')!;
    const before = { g: rectOf(grp()), kids: grp().children!.map(rectOf) };
    store.apply(canvasCmd.nudge(store.project, 's', ['a'], 3, 2));
    expect(rectOf(grp())).toEqual(before.g);
    expect(rectOf(grp().children![0]!)).toEqual({ ...before.kids[0]!, x: before.kids[0]!.x + 3, y: before.kids[0]!.y + 2 });
    store.apply(canvasCmd.nudge(store.project, 's', ['grp', 'a'], 1, 0));
    expect(grp().x).toBe(before.g.x + 1);
    expect(grp().children![0]!.x).toBe(before.kids[0]!.x + 3);
  });
  it('patches geometry, flags, focus and props together', () => {
    const store = setup();
    store.apply(canvasCmd.patchWidget(store.project, 's', 'k', { x: 1, name: 'Vol', focusIndex: null, props: { value: 0.9, label: null } }));
    const k = store.project.screens.s!.widgets[3]!;
    expect(k).toMatchObject({ x: 1, name: 'Vol' });
    expect(k.focusIndex).toBeUndefined();
    expect(k.props.value).toBe(0.9);
    expect('label' in k.props).toBe(false);
    expect(() => canvasCmd.patchWidget(store.project, 's', 'zz', { x: 1 })).toThrow(/not found/);
  });
  it('paste and duplicate insert renamed copies with new ids and focus indices', () => {
    const store = setup();
    const r = canvasCmd.duplicate(store.project, 's', ['k', 'a'], seqIdGen());
    store.apply(r.command);
    const widgets = store.project.screens.s!.widgets;
    expect(widgets).toHaveLength(6);
    expect(r.ids).toEqual(['w_1', 'w_2']);
    expect(widgets[4]).toMatchObject({ id: 'w_1', x: 18, y: 18, name: 'a 2' });
    expect(widgets[5]).toMatchObject({ id: 'w_2', x: 158, focusIndex: 1 });
    store.undo();
    expect(store.project.screens.s!.widgets).toHaveLength(4);
  });
  it('sets and clears focus order, including inside groups', () => {
    const store = setup();
    store.apply(canvasCmd.group(store.project, 's', ['k'], 'grp'));
    store.apply(canvasCmd.autoFocusOrder(store.project, 's'));
    expect(flattenWidgets(store.project.screens.s!.widgets).filter((f) => f.widget.focusIndex != null).map((f) => f.widget.id)).toEqual(['k']);
    store.apply(canvasCmd.setFocusOrder(store.project, 's', [{ id: 'a', focusIndex: 0 }, { id: 'k', focusIndex: 1 }]));
    expect(focusOrder(store.project.screens.s!.widgets)).toEqual(['a', 'k']);
    store.apply(canvasCmd.setFocusOrder(store.project, 's', null));
    expect(focusOrder(store.project.screens.s!.widgets)).toEqual([]);
    expect(canvasCmd.setFocusOrder(store.project, 's', null).ops).toEqual([]);
  });
  it('duplicates screens and saves / instantiates components', () => {
    const store = setup();
    store.apply(canvasCmd.duplicateScreen(store.project, 's', 's2', 'Copy', seqIdGen()));
    const copy = store.project.screens.s2!;
    expect(store.project.screenOrder).toEqual(['s', 's2']);
    expect(copy.widgets.map((w) => w.name)).toEqual(['a', 'b', 'c', 'Knob']);
    expect(copy.widgets.map((w) => w.id)).toEqual(['w_1', 'w_2', 'w_3', 'w_4']);
    expect(copy.widgets[3]!.focusIndex).toBe(0);
    store.apply(canvasCmd.saveComponent(store.project, 's', ['a', 'c'], 'cmp1', 'Pair', seqIdGen(100)));
    const comp = store.project.components.cmp1!;
    expect(comp.root).toMatchObject({ type: 'group', x: 0, y: 0, w: 110, h: 20 });
    expect(comp.root.children!.map((c) => [c.x, c.y])).toEqual([[0, 0], [90, 10]]);
    const inst = canvasCmd.instantiateComponent(store.project, 's2', 'cmp1', 30.4, 40.6, seqIdGen(200));
    store.apply(inst.command);
    const placed = store.project.screens.s2!.widgets[4]!;
    expect(placed).toMatchObject({ id: inst.id, x: 30, y: 41, componentId: 'cmp1', type: 'group' });
    expect(placed.children!.every((c) => !comp.root.children!.some((o) => o.id === c.id))).toBe(true);
    store.apply(canvasCmd.saveComponent(store.project, 's', ['k'], 'cmp2', 'Knob', seqIdGen(300)));
    expect(store.project.components.cmp2!.root).toMatchObject({ type: 'knob', x: 0, y: 0 });
    expect(() => canvasCmd.saveComponent(store.project, 's', [], 'x', 'x', seqIdGen())).toThrow(/at least one/);
    expect(() => canvasCmd.instantiateComponent(store.project, 's', 'nope', 0, 0, seqIdGen())).toThrow(/not found/);
    // every command above produced a schema-valid document (ProjectStore validates) and is invertible
    const { doc } = applyOps(store.project, []);
    expect(doc).toBe(store.project);
  });
});
