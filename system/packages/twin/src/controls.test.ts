import { describe, expect, it } from 'vitest';
import { getHardwareProfile } from '@fm1box/project-model';
import { COMPUTER_KEY_CONTROLS, CORE_LED_COUNT, FM1_CONTROL_BINDINGS, PANEL, buildControlMap, computerKeyToControl, ledBrightness, panelLayout } from './controls.ts';

describe('control mapping', () => {
  const profile = getHardwareProfile('fm1');

  it('maps every control of the hardware profile (49) onto a core id, and equals the built-in table', () => {
    const map = buildControlMap(profile.controls);
    expect(map).toHaveLength(49);
    expect(map.map((b) => b.id)).toEqual(profile.controls.map((c) => c.id));
    // the static table bundled into the worklet is exactly what the profile derives
    expect(map).toEqual([...FM1_CONTROL_BINDINGS]);
  });

  it('uses the matrix ids of the vendored panel source', () => {
    const by = new Map(FM1_CONTROL_BINDINGS.map((b) => [b.id, b]));
    expect(by.get('button.OCT_DOWN')).toMatchObject({ kind: 'button', coreId: 0, led: 0 });
    expect(by.get('button.HOME')).toMatchObject({ coreId: 8 });
    expect(by.get('button.REC')).toMatchObject({ coreId: 13 });
    expect(by.get('key.00')).toMatchObject({ kind: 'key', coreId: 14, note: 53 });
    expect(by.get('key.26')).toMatchObject({ coreId: 40, note: 79 });
    expect(by.get('encoder.0')).toMatchObject({ kind: 'encoder', coreId: 0, label: 'SELECT' });
    expect(by.get('encoder.6')).toMatchObject({ coreId: 6, label: 'PRESETS' });
    expect(by.get('pot.MASTER')).toMatchObject({ kind: 'pot', coreId: 4 });
    // core ids are unique per kind and LED slots stay inside the 41 levels
    for (const kind of ['button', 'encoder'] as const) {
      const ids = FM1_CONTROL_BINDINGS.filter((b) => b.kind === kind).map((b) => b.coreId);
      expect(new Set(ids).size).toBe(ids.length);
    }
    const keyIds = FM1_CONTROL_BINDINGS.filter((b) => b.kind === 'button' || b.kind === 'key').map((b) => b.coreId);
    expect(new Set(keyIds).size).toBe(41);
    expect(Math.max(...FM1_CONTROL_BINDINGS.map((b) => b.led ?? 0))).toBe(CORE_LED_COUNT - 1);
  });

  it('refuses a control the core has no id for', () => {
    expect(() => buildControlMap([{ id: 'button.TURBO', type: 'button', label: 'TURBO' }])).toThrow(/No emulator matrix id/);
    expect(() => buildControlMap([{ id: 'key.40', type: 'key', label: 'x' }])).toThrow(/key\.40/);
    expect(buildControlMap([{ id: 'jack.usb', type: 'jack', label: 'USB' }])).toEqual([]);
  });

  it('lays out all 49 controls inside the faceplate without covering the LCD', () => {
    const shapes = panelLayout();
    expect(shapes).toHaveLength(49);
    for (const s of shapes) {
      expect(s.x).toBeGreaterThanOrEqual(0); expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.x + s.w).toBeLessThanOrEqual(PANEL.width); expect(s.y + s.h).toBeLessThanOrEqual(PANEL.height);
      const overlapsLcd = s.x < PANEL.lcd.x + PANEL.lcd.w && s.x + s.w > PANEL.lcd.x && s.y < PANEL.lcd.y + PANEL.lcd.h && s.y + s.h > PANEL.lcd.y;
      expect(overlapsLcd, s.id).toBe(false);
    }
    expect(shapes.filter((s) => s.black)).toHaveLength(11);
    expect(panelLayout(FM1_CONTROL_BINDINGS, { 'button.HOME': { x: 1, y: 2, w: 3, h: 4 } }).find((s) => s.id === 'button.HOME')).toMatchObject({ x: 1, y: 2, w: 3, h: 4 });
  });

  it('maps the computer keyboard onto existing controls', () => {
    const ids = new Set(FM1_CONTROL_BINDINGS.map((b) => b.id));
    expect(computerKeyToControl('KeyZ')).toBe('key.00');
    expect(computerKeyToControl('Slash')).toBe('key.16');
    expect(computerKeyToControl('KeyA')).toBe('key.01');
    expect(computerKeyToControl('Quote')).toBe('key.25');
    for (const code of ['KeyQ','KeyW',...Array.from({length:10},(_,i)=>`Digit${i}`)]) expect(computerKeyToControl(code)).toBeNull();
    expect(computerKeyToControl('KeyP')).toBeNull();
    for (const a of Object.values(COMPUTER_KEY_CONTROLS)) expect(ids.has(a.control), a.control).toBe(true);
    expect(ledBrightness(0)).toBe(0);
    expect(ledBrightness(1 / 11)).toBeCloseTo(1);
    expect(ledBrightness(0.5)).toBe(1);
  });

  it('plays only white notes on Z–/ and black notes on A–quote, with no duplicate controls', () => {
    const rows=[['KeyZ','KeyX','KeyC','KeyV','KeyB','KeyN','KeyM','Comma','Period','Slash'],['KeyA','KeyS','KeyD','KeyF','KeyG','KeyH','KeyJ','KeyK','KeyL','Semicolon','Quote']];
    const blackPitchClasses=new Set([1,3,6,8,10]);
    const ids=rows.flatMap((row,index)=>row.map(code=>{const id=computerKeyToControl(code);const binding=FM1_CONTROL_BINDINGS.find(b=>b.id===id);expect(binding?.kind).toBe('key');expect(blackPitchClasses.has(binding!.note!%12)).toBe(index===1);return id;}));
    expect(new Set(ids).size).toBe(21);
  });
});
