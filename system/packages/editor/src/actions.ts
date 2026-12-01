/**
 * Command + keyboard-shortcut registry shared by the shell and every UI package.
 *
 *   registerCommand({ id: 'canvas.alignLeft', title: 'Align left', group: 'Canvas', run })
 *   registerShortcut({ id: 'canvas.delete', title: 'Delete widgets', keys: 'Delete', when: canvasHasFocus, run })
 *
 * Commands appear in the command palette (and in the shell menus when `group` is File/Edit/View/Help).
 * A command with `keys` is also a shortcut and is listed in the shortcut cheat sheet. The shell installs
 * one keydown listener (installShortcutListener); packages never add their own global key handlers.
 *
 * Key syntax: "Mod+Shift+Z", "Delete", "F2", "Alt+ArrowUp", "Mod+1". "Mod" is Ctrl (Cmd on macOS).
 * Shortcuts do NOT fire while the operator types in an input/textarea/select/contenteditable unless
 * `allowInInputs` is set.
 */

/** A palette command, optionally bound to keys (then it is also a shortcut). `run` errors are logged, never thrown to the caller. */
export interface CommandDef {
  /** Stable id, "<package>.<verb>". Registering the same id again replaces the previous definition. */
  id: string;
  /** Label in the palette, menus and the shortcut cheat sheet. */
  title: string;
  /** Palette / cheat-sheet grouping. "File", "Edit", "View" and "Help" also appear in the shell menu bar. */
  group?: string;
  /** One key combination or several alternatives. */
  keys?: string | string[];
  run: () => void | Promise<void>;
  /** Enabled predicate, evaluated when the command is listed or a key is pressed (e.g. "my panel has focus"). */
  when?: () => boolean;
  /** Fire even while a text field has focus (palette, save). Default false. */
  allowInInputs?: boolean;
  /** Higher wins when several enabled shortcuts share a key. Default 0; later registration wins ties. */
  priority?: number;
  /** Keep out of the command palette (still a shortcut). */
  hidden?: boolean;
  /** Draw a separator above this entry in menus. */
  separator?: boolean;
}

/** A {@link CommandDef} whose `keys` are required (key syntax in the module overview). */
export type ShortcutDef = CommandDef & { keys: string | string[] };

interface Entry { def: CommandDef; combos: string[]; seq: number }

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0;
let seq = 0;

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || '');

function notify(): void {
  version++;
  for (const l of listeners) l();
}

const KEY_ALIASES: Record<string, string> = {
  esc: 'Escape', escape: 'Escape', del: 'Delete', delete: 'Delete', backspace: 'Backspace', enter: 'Enter', return: 'Enter',
  space: 'Space', ' ': 'Space', tab: 'Tab', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', home: 'Home', end: 'End',
  pageup: 'PageUp', pagedown: 'PageDown', plus: '+', comma: ',', period: '.', slash: '/',
};

function normalizeKeyName(key: string): string {
  const alias = KEY_ALIASES[key.toLowerCase()];
  if (alias) return alias;
  if (/^f\d{1,2}$/i.test(key)) return key.toUpperCase();
  return key.length === 1 ? key.toUpperCase() : key;
}

/** Canonical form: modifiers in fixed order, then the key, e.g. "Ctrl+Shift+Z". */
export function normalizeCombo(combo: string): string {
  const parts = combo.split('+').map((p) => p.trim()).filter(Boolean);
  // "Ctrl++" style: a trailing empty segment means the plus key itself
  if (combo.trim().endsWith('++') || combo.trim() === '+') parts.push('+');
  let ctrl = false, alt = false, shift = false, meta = false, key = '';
  for (const part of parts) {
    const p = part.toLowerCase();
    if (p === 'mod') { if (isMac) meta = true; else ctrl = true; }
    else if (p === 'ctrl' || p === 'control') ctrl = true;
    else if (p === 'alt' || p === 'option') alt = true;
    else if (p === 'shift') shift = true;
    else if (p === 'meta' || p === 'cmd' || p === 'command' || p === 'win') meta = true;
    else key = normalizeKeyName(part);
  }
  return `${ctrl ? 'Ctrl+' : ''}${alt ? 'Alt+' : ''}${shift ? 'Shift+' : ''}${meta ? 'Meta+' : ''}${key}`;
}

/** Canonical combo for a keyboard event ('' for a bare modifier press). */
export function comboFromEvent(e: KeyboardEvent): string {
  let key = e.key;
  if (key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta' || key === 'Dead' || key === 'Unidentified') return '';
  // Digits and letters: use the physical key so Shift/AltGr layouts still match "Mod+1", "Mod+Shift+Z".
  if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^Key[A-Z]$/.test(e.code) && (e.ctrlKey || e.metaKey || e.altKey)) key = e.code.slice(3);
  key = normalizeKeyName(key);
  // A shifted symbol ("?") already encodes Shift; keep Shift only for named keys, letters and digits.
  const shiftMatters = key.length > 1 || /^[A-Z0-9]$/.test(key);
  return `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey && shiftMatters ? 'Shift+' : ''}${e.metaKey ? 'Meta+' : ''}${key}`;
}

/** Human-readable form for menus and the cheat sheet ("Ctrl+Shift+Z" / "⇧⌘Z"). */
export function formatKeys(combo: string): string {
  const c = normalizeCombo(combo);
  if (!isMac) return c.replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ArrowLeft', '←').replace('ArrowRight', '→');
  return c.replace('Ctrl+', '⌃').replace('Alt+', '⌥').replace('Shift+', '⇧').replace('Meta+', '⌘')
    .replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ArrowLeft', '←').replace('ArrowRight', '→');
}

/** Register (or replace) a command. Returns an unregister function. */
export function registerCommand(def: CommandDef): () => void {
  const keys = def.keys === undefined ? [] : Array.isArray(def.keys) ? def.keys : [def.keys];
  const entry: Entry = { def, combos: keys.map(normalizeCombo), seq: ++seq };
  entries.set(def.id, entry);
  notify();
  return () => {
    if (entries.get(def.id) === entry) { entries.delete(def.id); notify(); }
  };
}

/** Register a keyboard shortcut (a command with keys). Returns an unregister function. */
export function registerShortcut(def: ShortcutDef): () => void {
  return registerCommand(def);
}

/** The current definition registered under `id`, or undefined. */
export function getCommand(id: string): CommandDef | undefined {
  return entries.get(id)?.def;
}

/** All commands in registration order. */
export function listCommands(): CommandDef[] {
  return [...entries.values()].sort((a, b) => a.seq - b.seq).map((e) => e.def);
}

/** Commands that have at least one key combination. */
export function listShortcuts(): ShortcutDef[] {
  return listCommands().filter((d): d is ShortcutDef => d.keys !== undefined && (Array.isArray(d.keys) ? d.keys.length > 0 : true));
}

/** Evaluate the command's `when` predicate (true when absent). A throwing predicate counts as disabled. */
export function isCommandEnabled(def: CommandDef): boolean {
  try { return def.when ? !!def.when() : true; } catch { return false; }
}

/** Run a command by id. Returns false when it is unknown or disabled. Errors are reported, never thrown. */
export function runCommand(id: string): boolean {
  const def = entries.get(id)?.def;
  if (!def || !isCommandEnabled(def)) return false;
  invoke(def);
  return true;
}

function invoke(def: CommandDef): void {
  try {
    const r = def.run();
    if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch((err) => console.error(`Command ${def.id} failed`, err));
  } catch (err) {
    console.error(`Command ${def.id} failed`, err);
  }
}

/** True when keystrokes belong to the focused element (typing), so plain shortcuts must stay out of the way. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(type);
  }
  return false;
}

/** Find and run the shortcut for a keydown event. Returns true when one ran (the event is then consumed). */
export function dispatchShortcut(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  const combo = comboFromEvent(e);
  if (!combo) return false;
  const typing = isEditableTarget(e.target);
  let best: Entry | null = null;
  for (const entry of entries.values()) {
    if (!entry.combos.includes(combo)) continue;
    if (typing && !entry.def.allowInInputs) continue;
    if (!isCommandEnabled(entry.def)) continue;
    const p = entry.def.priority ?? 0, bp = best?.def.priority ?? 0;
    if (!best || p > bp || (p === bp && entry.seq > best.seq)) best = entry;
  }
  if (!best) return false;
  e.preventDefault();
  e.stopPropagation();
  invoke(best.def);
  return true;
}

/** Installed once by the application shell. */
export function installShortcutListener(target: Window | HTMLElement = window): () => void {
  const handler = (e: Event) => { dispatchShortcut(e as KeyboardEvent); };
  target.addEventListener('keydown', handler);
  return () => target.removeEventListener('keydown', handler);
}

/** Listen for command (un)registrations; returns the unsubscribe function. Pair with {@link getCommandsVersion} in `useSyncExternalStore`. */
export function subscribeCommands(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
/** Counter that increments on every registry change (a cheap snapshot for `useSyncExternalStore`). */
export function getCommandsVersion(): number {
  return version;
}
