/**
 * Control mapping between fBox hardware-profile control ids (`button.HOME`, `key.07`, `encoder.2`,
 * `pot.MASTER`) and the ids the vendored fm1-emu core understands.
 *
 * Derivation (all from the vendored, unmodified upstream sources — never guessed):
 *   - buttons  matrix id 0..13   native/fm1-emu/crates/fm1-live/src/panel.rs `buttons()`
 *   - keys     matrix id 14..40  panel.rs `keys()` (14 + semitone above F3; 27 keys F3..G5)
 *   - encoders matrix encoder    panel.rs `ENCS` (label, matrix encoder)
 *   - pot      SARADC channel 4  fm1-web/src/lib.rs `fm1_pot` (0..1023)
 *   - LEDs     41 levels indexed by matrix key id (fm1-soc `Periph::led_shown`)
 * `controls.test.ts` checks the table against `getHardwareProfile('fm1')` and against a running firmware.
 *
 * Pure: no DOM, no node:, no cross-package imports (this file is bundled into the AudioWorklet).
 */

export type ControlKind = 'button' | 'key' | 'encoder' | 'pot';

export interface ControlBinding {
  /** Hardware-profile control id. */
  id: string;
  kind: ControlKind;
  label: string;
  /** button/key: matrix key id (0..40); encoder: matrix encoder (0..6); pot: SARADC channel. */
  coreId: number;
  /** Index into the 41 LED levels, when the control has an LED slot in the core (buttons and keys). */
  led?: number;
  /** MIDI note of a key (from the hardware profile). */
  note?: number;
}

/** panel.rs `buttons()`: silk label -> matrix key id. */
export const CORE_BUTTON_IDS: Readonly<Record<string, number>> = {
  'OCT-': 0, 'OCT+': 1, FX: 2, SCL: 3, ENV: 4, LFO: 5, EDIT: 6, GLO: 7, HOME: 8, SAVE: 9, ARP: 10, SEQ: 11, PLAY: 12, REC: 13,
};
/** panel.rs `ENCS`: silk label -> matrix encoder. */
export const CORE_ENCODER_IDS: Readonly<Record<string, number>> = {
  SELECT: 0, ALGORITHM: 1, KNOB1: 2, KNOB2: 3, KNOB3: 4, KNOB4: 5, PRESETS: 6,
};
export const CORE_FIRST_KEY = 14;
export const CORE_KEY_COUNT = 27;
export const CORE_POT_CHANNEL = 4;
export const CORE_POT_MAX = 1023;
export const CORE_LED_COUNT = 41;

export interface ProfileControlLike { id: string; type: string; label: string; note?: number }

/**
 * Map hardware-profile controls onto core ids. Throws for a button/key/encoder/pot the core has no id for
 * (an unmapped control must be an error, not a silently dead button). Other control types are skipped.
 */
export function buildControlMap(controls: readonly ProfileControlLike[]): ControlBinding[] {
  const out: ControlBinding[] = [];
  for (const c of controls) {
    if (c.type === 'button') {
      const id = CORE_BUTTON_IDS[c.label];
      if (id === undefined) throw new Error(`No emulator matrix id for button "${c.id}" (label "${c.label}")`);
      out.push({ id: c.id, kind: 'button', label: c.label, coreId: id, led: id });
    } else if (c.type === 'key') {
      const m = /^key\.(\d+)$/.exec(c.id);
      const n = m ? Number(m[1]) : NaN;
      if (!(n >= 0 && n < CORE_KEY_COUNT)) throw new Error(`No emulator matrix id for key "${c.id}"`);
      out.push({ id: c.id, kind: 'key', label: c.label, coreId: CORE_FIRST_KEY + n, led: CORE_FIRST_KEY + n, note: c.note });
    } else if (c.type === 'encoder') {
      const id = CORE_ENCODER_IDS[c.label];
      if (id === undefined) throw new Error(`No emulator encoder for "${c.id}" (label "${c.label}")`);
      out.push({ id: c.id, kind: 'encoder', label: c.label, coreId: id });
    } else if (c.type === 'pot') {
      if (c.label !== 'MASTER') throw new Error(`No emulator ADC channel for pot "${c.id}"`);
      out.push({ id: c.id, kind: 'pot', label: c.label, coreId: CORE_POT_CHANNEL });
    }
  }
  return out;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(note: number): string {
  return `${NOTE_NAMES[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
}

/** The FM-1's 49 controls as the hardware profile names them (ids/labels verified by controls.test.ts). */
function defaultProfileControls(): ProfileControlLike[] {
  const list: ProfileControlLike[] = [];
  const buttonIds: Record<string, string> = { 'OCT-': 'OCT_DOWN', 'OCT+': 'OCT_UP' };
  for (const label of Object.keys(CORE_BUTTON_IDS)) list.push({ id: `button.${buttonIds[label] ?? label}`, type: 'button', label });
  for (let i = 0; i < CORE_KEY_COUNT; i++) list.push({ id: `key.${String(i).padStart(2, '0')}`, type: 'key', label: noteName(53 + i), note: 53 + i });
  for (const [label, n] of Object.entries(CORE_ENCODER_IDS).sort((a, b) => a[1] - b[1])) list.push({ id: `encoder.${n}`, type: 'encoder', label });
  list.push({ id: 'pot.MASTER', type: 'pot', label: 'MASTER' });
  return list;
}

export const FM1_CONTROL_BINDINGS: readonly ControlBinding[] = buildControlMap(defaultProfileControls());

export function indexBindings(bindings: readonly ControlBinding[]): Map<string, ControlBinding> {
  return new Map(bindings.map((b) => [b.id, b]));
}

// ---------------------------------------------------------------------------------------------
// Faceplate geometry (panel units of upstream's panel.rs drawing: 1280 x 820, LCD at 2x)
// ---------------------------------------------------------------------------------------------

export const PANEL = { width: 1280, height: 820, lcd: { x: 370, y: 42, w: 480, h: 480 }, bezel: { x: 352, y: 24, w: 516, h: 516 } } as const;

export interface PanelShape {
  id: string;
  kind: ControlKind;
  label: string;
  shape: 'rect' | 'circle';
  x: number; y: number; w: number; h: number;
  /** Black note key (drawn above the white row). */
  black?: boolean;
}

/** Where each control sits on the faceplate drawing. `overrides` are `panel` rects from a hardware profile. */
export function panelLayout(bindings: readonly ControlBinding[] = FM1_CONTROL_BINDINGS, overrides: Record<string, { x: number; y: number; w: number; h: number }> = {}): PanelShape[] {
  const encPos: Record<number, [number, number, number]> = {
    0: [250, 135, 44], 6: [110, 295, 44], 1: [250, 295, 44], 2: [935, 120, 36], 3: [1027, 120, 36], 4: [1119, 120, 36], 5: [1211, 120, 36],
  };
  const whites = [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 18, 19, 21, 23, 24, 26];
  const blacks: [number, number][] = [[1, 0], [3, 1], [5, 2], [8, 4], [10, 5], [13, 7], [15, 8], [17, 9], [20, 11], [22, 12], [25, 14]];
  const kw = 62, gap = 11, x0 = 61;
  const out: PanelShape[] = [];
  for (const b of bindings) {
    let s: PanelShape | null = null;
    if (b.kind === 'button') {
      if (b.coreId < 2) s = { id: b.id, kind: b.kind, label: b.label, shape: 'rect', x: 62 + b.coreId * 124, y: 398, w: 112, h: 44 };
      else {
        const i = (b.coreId - 2) % 6, r = Math.floor((b.coreId - 2) / 6);
        s = { id: b.id, kind: b.kind, label: b.label, shape: 'rect', x: 906 + i * 58, y: 232 + r * 76, w: 50, h: 64 };
      }
    } else if (b.kind === 'key') {
      const n = b.coreId - CORE_FIRST_KEY;
      const wi = whites.indexOf(n);
      if (wi >= 0) s = { id: b.id, kind: b.kind, label: b.label, shape: 'rect', x: x0 + wi * (kw + gap), y: 680, w: kw, h: 106 };
      else {
        const after = blacks.find((k) => k[0] === n)?.[1] ?? 0;
        const cx = x0 + (after + 1) * (kw + gap) - Math.floor(gap / 2);
        s = { id: b.id, kind: b.kind, label: b.label, shape: 'rect', x: cx - kw / 2, y: 574, w: kw, h: 94, black: true };
      }
    } else if (b.kind === 'encoder') {
      const p = encPos[b.coreId];
      if (p) s = { id: b.id, kind: b.kind, label: b.label, shape: 'circle', x: p[0] - p[2], y: p[1] - p[2], w: p[2] * 2, h: p[2] * 2 };
    } else {
      s = { id: b.id, kind: b.kind, label: b.label, shape: 'circle', x: 110 - 44, y: 135 - 44, w: 88, h: 88 };
    }
    if (!s) continue;
    const o = overrides[b.id];
    out.push(o ? { ...s, ...o } : s);
  }
  return out;
}

/** LED level (fraction of time lit) -> brightness 0..1. panel.rs: "a fully lit LED is on ~1 tick in 11". */
export function ledBrightness(level: number): number {
  const v = level * 11;
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

// ---------------------------------------------------------------------------------------------
// Computer-keyboard mapping
// ---------------------------------------------------------------------------------------------

/**
 * Physical keyboard codes to semitones above the FM-1's lowest key, F3.
 * Z through Slash play ten ascending white keys (F3–A4); A through Quote play
 * eleven ascending black keys (F#3–F#5). The longer black-key row spans more octaves.
 * Q/W and number keys are excluded so octave and wheel controls cannot also play notes.
 */
export const COMPUTER_KEY_NOTES: Readonly<Record<string, number>> = (() => {
  const lower = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'];
  const upper = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'];
  const white = [0, 2, 4, 6, 7, 9, 11, 12, 14, 16];
  const black = [1, 3, 5, 8, 10, 13, 15, 17, 20, 22, 25];
  const map: Record<string, number> = {};
  lower.forEach((code, i) => { map[code] = white[i]!; });
  upper.forEach((code, i) => { map[code] = black[i]!; });
  return map;
})();

export interface ShortcutAction { control: string; action: 'hold' | 'turn'; value?: number }

/** `KeyboardEvent.code` -> control action for the non-note controls. */
export const COMPUTER_KEY_CONTROLS: Readonly<Record<string, ShortcutAction>> = {
  F1: { control: 'button.FX', action: 'hold' }, F2: { control: 'button.SCL', action: 'hold' }, F3: { control: 'button.ENV', action: 'hold' },
  F4: { control: 'button.LFO', action: 'hold' }, F5: { control: 'button.EDIT', action: 'hold' }, F6: { control: 'button.GLO', action: 'hold' },
  F7: { control: 'button.HOME', action: 'hold' }, F8: { control: 'button.SAVE', action: 'hold' }, F9: { control: 'button.ARP', action: 'hold' },
  F10: { control: 'button.SEQ', action: 'hold' }, F11: { control: 'button.PLAY', action: 'hold' }, F12: { control: 'button.REC', action: 'hold' },
  PageDown: { control: 'button.OCT_DOWN', action: 'hold' }, PageUp: { control: 'button.OCT_UP', action: 'hold' },
  ArrowLeft: { control: 'encoder.0', action: 'turn', value: -1 }, ArrowRight: { control: 'encoder.0', action: 'turn', value: 1 },
  ArrowDown: { control: 'encoder.1', action: 'turn', value: -1 }, ArrowUp: { control: 'encoder.1', action: 'turn', value: 1 },
  BracketLeft: { control: 'encoder.6', action: 'turn', value: -1 }, BracketRight: { control: 'encoder.6', action: 'turn', value: 1 },
  Minus: { control: 'pot.MASTER', action: 'turn', value: -32 }, Equal: { control: 'pot.MASTER', action: 'turn', value: 32 },
};

/** Resolve a keyboard code to a note-key control id (`key.NN`) or null. */
export function computerKeyToControl(code: string): string | null {
  const n = COMPUTER_KEY_NOTES[code];
  return n === undefined || n >= CORE_KEY_COUNT ? null : `key.${String(n).padStart(2, '0')}`;
}
