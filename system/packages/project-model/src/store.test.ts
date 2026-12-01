import { describe, expect, it } from 'vitest';
import { cmd, createEmptyProject, ProjectStore, Screen, type Widget } from './index';

const widget = (id: string, x = 0): Widget => ({ id, type: 'rect', name: id, x, y: 0, w: 10, h: 10, visible: true, locked: false, props: {}, bindings: {} });

describe('ProjectStore', () => {
  it('applies, undoes and redoes commands with structural sharing', () => {
    const store = new ProjectStore(createEmptyProject('t', 'prj_test'));
    const s1 = Screen.parse({ id: 's1', name: 'Main' });
    const s2 = Screen.parse({ id: 's2', name: 'Menu' });
    store.apply(cmd.addScreen(store.project, s1));
    store.apply(cmd.addScreen(store.project, s2));
    expect(store.project.flow.initial).toBe('s1');
    const before = store.project.screens.s2;
    store.apply(cmd.addWidget(store.project, 's1', widget('w1')));
    expect(store.project.screens.s2).toBe(before); // untouched subtree keeps identity
    expect(store.project.screens.s1!.widgets).toHaveLength(1);
    store.undo();
    expect(store.project.screens.s1!.widgets).toHaveLength(0);
    store.redo();
    expect(store.project.screens.s1!.widgets[0]!.id).toBe('w1');
    expect(store.revision).toBe(5);
  });

  it('coalesces drag gestures into one undo step', () => {
    const store = new ProjectStore(createEmptyProject('t', 'prj_test'));
    store.apply(cmd.addScreen(store.project, Screen.parse({ id: 's1', name: 'Main' })));
    store.apply(cmd.addWidget(store.project, 's1', widget('w1')));
    for (let x = 1; x <= 20; x++) store.apply(cmd.setWidgetRects(store.project, 's1', [{ id: 'w1', x }], 'Move', 'drag:1'));
    expect(store.project.screens.s1!.widgets[0]!.x).toBe(20);
    store.undo();
    expect(store.project.screens.s1!.widgets[0]!.x).toBe(0);
  });

  it('rejects changes that would make the project invalid and leaves state untouched', () => {
    const store = new ProjectStore(createEmptyProject('t', 'prj_test'));
    const rev = store.revision;
    expect(() => store.apply({ label: 'bad', ops: [{ op: 'set', path: ['name'], value: 42 }] })).toThrow(/invalid/);
    expect(store.revision).toBe(rev);
    expect(store.project.name).toBe('t');
  });

  it('removing a screen also removes its transitions and can be undone', () => {
    const store = new ProjectStore(createEmptyProject('t', 'prj_test'));
    store.apply(cmd.addScreen(store.project, Screen.parse({ id: 's1', name: 'A' })));
    store.apply(cmd.addScreen(store.project, Screen.parse({ id: 's2', name: 'B' })));
    store.apply(cmd.addFlowEdge(store.project, { id: 'e1', from: 's1', to: 's2', trigger: { type: 'button', ref: 'b1', event: 'press' } }));
    store.apply(cmd.removeScreen(store.project, 's2'));
    expect(store.project.flow.edges).toHaveLength(0);
    expect(store.project.screens.s2).toBeUndefined();
    store.undo();
    expect(store.project.flow.edges).toHaveLength(1);
    expect(store.project.screens.s2!.name).toBe('B');
  });

  it('mirror stores stay in sync through applyRemote', () => {
    const main = new ProjectStore(createEmptyProject('t', 'prj_test'));
    const mirror = new ProjectStore(main.project);
    main.subscribe((ev) => expect(mirror.applyRemote(ev)).toBe(true));
    main.apply(cmd.addScreen(main.project, Screen.parse({ id: 's1', name: 'A' })));
    main.apply(cmd.addWidget(main.project, 's1', widget('w1', 5)));
    main.undo();
    expect(mirror.project.screens).toEqual(main.project.screens);
    expect(mirror.revision).toBe(main.revision);
  });
});
