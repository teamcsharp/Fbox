import { describe, expect, it } from 'vitest';
import {
  comboFromEvent, dispatchShortcut, formatKeys, isEditableTarget, listCommands, listShortcuts, normalizeCombo, registerCommand, registerShortcut, runCommand,
} from './actions';

/** Minimal stand-in for a DOM KeyboardEvent (the registry only reads these fields). */
function key(init: { key: string; code?: string; ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean; target?: unknown }) {
  const e = {
    key: init.key, code: init.code ?? '', ctrlKey: !!init.ctrl, shiftKey: !!init.shift, altKey: !!init.alt, metaKey: !!init.meta,
    target: init.target ?? { tagName: 'DIV' }, defaultPrevented: false, isComposing: false, stopped: false,
    preventDefault() { e.defaultPrevented = true; },
    stopPropagation() { e.stopped = true; },
  };
  return e as unknown as KeyboardEvent & { stopped: boolean };
}
const input = { tagName: 'INPUT', type: 'text' };
const target = (o: object) => o as unknown as EventTarget;

describe('key combos', () => {
  it('normalizes modifier order, aliases and case', () => {
    expect(normalizeCombo('shift+mod+z')).toBe('Ctrl+Shift+Z');
    expect(normalizeCombo('Mod+Shift+Z')).toBe('Ctrl+Shift+Z');
    expect(normalizeCombo('del')).toBe('Delete');
    expect(normalizeCombo('Alt+up')).toBe('Alt+ArrowUp');
    expect(normalizeCombo('f2')).toBe('F2');
    expect(normalizeCombo('Mod+,')).toBe('Ctrl+,');
    expect(normalizeCombo('Ctrl++')).toBe('Ctrl++');
    expect(normalizeCombo('?')).toBe('?');
  });
  it('reads the same canonical form from keyboard events', () => {
    expect(comboFromEvent(key({ key: 'z', code: 'KeyZ', ctrl: true }))).toBe('Ctrl+Z');
    expect(comboFromEvent(key({ key: 'Z', code: 'KeyZ', ctrl: true, shift: true }))).toBe('Ctrl+Shift+Z');
    expect(comboFromEvent(key({ key: '!', code: 'Digit1', ctrl: true, shift: true }))).toBe('Ctrl+Shift+1');
    expect(comboFromEvent(key({ key: '3', code: 'Digit3', ctrl: true }))).toBe('Ctrl+3');
    expect(comboFromEvent(key({ key: 'Delete' }))).toBe('Delete');
    expect(comboFromEvent(key({ key: '?', code: 'Slash', shift: true }))).toBe('?');
    expect(comboFromEvent(key({ key: 'Control', ctrl: true }))).toBe('');
  });
  it('formats for display', () => {
    expect(formatKeys('Mod+Shift+Z')).toBe('Ctrl+Shift+Z');
    expect(formatKeys('Alt+ArrowUp')).toBe('Alt+↑');
  });
});

describe('command registry', () => {
  it('lists commands and shortcuts, replaces by id and unregisters', () => {
    const off = registerCommand({ id: 't.plain', title: 'Plain', run: () => undefined });
    registerShortcut({ id: 't.keyed', title: 'Keyed', keys: 'Mod+J', run: () => undefined });
    expect(listCommands().map((c) => c.id)).toEqual(expect.arrayContaining(['t.plain', 't.keyed']));
    expect(listShortcuts().map((c) => c.id)).toContain('t.keyed');
    expect(listShortcuts().map((c) => c.id)).not.toContain('t.plain');
    registerCommand({ id: 't.plain', title: 'Plain v2', run: () => undefined });
    expect(listCommands().filter((c) => c.id === 't.plain').map((c) => c.title)).toEqual(['Plain v2']);
    off(); // stale unregister of the replaced definition must not remove the new one
    expect(listCommands().some((c) => c.id === 't.plain')).toBe(true);
  });
  it('runCommand respects `when` and reports instead of throwing', () => {
    let ran = 0;
    let enabled = false;
    registerCommand({ id: 't.gated', title: 'Gated', when: () => enabled, run: () => { ran++; } });
    expect(runCommand('t.gated')).toBe(false);
    enabled = true;
    expect(runCommand('t.gated')).toBe(true);
    expect(ran).toBe(1);
    expect(runCommand('t.missing')).toBe(false);
  });
});

describe('shortcut dispatch', () => {
  it('runs the matching shortcut and consumes the event', () => {
    let ran = 0;
    registerShortcut({ id: 't.undo', title: 'Undo', keys: 'Mod+Z', run: () => { ran++; } });
    const e = key({ key: 'z', code: 'KeyZ', ctrl: true });
    expect(dispatchShortcut(e)).toBe(true);
    expect(ran).toBe(1);
    expect(e.defaultPrevented).toBe(true);
    expect(dispatchShortcut(key({ key: 'q', code: 'KeyQ', ctrl: true }))).toBe(false);
  });
  it('does not fire while typing unless allowInInputs is set', () => {
    let plain = 0, allowed = 0;
    registerShortcut({ id: 't.del', title: 'Delete', keys: 'Delete', run: () => { plain++; } });
    registerShortcut({ id: 't.palette', title: 'Palette', keys: 'Mod+K', allowInInputs: true, run: () => { allowed++; } });
    expect(dispatchShortcut(key({ key: 'Delete', target: input }))).toBe(false);
    expect(dispatchShortcut(key({ key: 'Delete', target: { tagName: 'TEXTAREA' } }))).toBe(false);
    expect(dispatchShortcut(key({ key: 'Delete', target: { tagName: 'DIV', isContentEditable: true } }))).toBe(false);
    expect(plain).toBe(0);
    expect(dispatchShortcut(key({ key: 'Delete', target: { tagName: 'INPUT', type: 'checkbox' } }))).toBe(true);
    expect(plain).toBe(1);
    expect(dispatchShortcut(key({ key: 'k', code: 'KeyK', ctrl: true, target: input }))).toBe(true);
    expect(allowed).toBe(1);
  });
  it('prefers enabled shortcuts, then priority, then the latest registration', () => {
    const log: string[] = [];
    registerShortcut({ id: 't.a', title: 'A', keys: 'F9', run: () => { log.push('a'); } });
    registerShortcut({ id: 't.b', title: 'B', keys: 'F9', run: () => { log.push('b'); } });
    dispatchShortcut(key({ key: 'F9' }));
    registerShortcut({ id: 't.c', title: 'C', keys: 'F9', priority: 5, run: () => { log.push('c'); } });
    registerShortcut({ id: 't.d', title: 'D', keys: 'F9', run: () => { log.push('d'); } });
    dispatchShortcut(key({ key: 'F9' }));
    let cEnabled = false;
    registerShortcut({ id: 't.c', title: 'C', keys: 'F9', priority: 5, when: () => cEnabled, run: () => { log.push('c'); } });
    dispatchShortcut(key({ key: 'F9' }));
    cEnabled = true;
    dispatchShortcut(key({ key: 'F9' }));
    expect(log).toEqual(['b', 'c', 'd', 'c']);
  });
  it('ignores events another handler already consumed and IME composition', () => {
    let ran = 0;
    registerShortcut({ id: 't.f8', title: 'F8', keys: 'F8', run: () => { ran++; } });
    const consumed = key({ key: 'F8' });
    consumed.preventDefault();
    expect(dispatchShortcut(consumed)).toBe(false);
    const composing = key({ key: 'F8' });
    (composing as unknown as { isComposing: boolean }).isComposing = true;
    expect(dispatchShortcut(composing)).toBe(false);
    expect(ran).toBe(0);
  });
  it('classifies editable targets', () => {
    expect(isEditableTarget(target(input))).toBe(true);
    expect(isEditableTarget(target({ tagName: 'SELECT' }))).toBe(true);
    expect(isEditableTarget(target({ tagName: 'INPUT', type: 'range' }))).toBe(false);
    expect(isEditableTarget(target({ tagName: 'BUTTON' }))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
