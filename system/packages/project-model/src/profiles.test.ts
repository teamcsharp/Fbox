import { describe, expect, it } from 'vitest';
import { displayGeometry, getHardwareProfile } from './index';

describe('FM-1 hardware profile', () => {
  it('parses and carries evidence-labelled facts from discovery', () => {
    const p = getHardwareProfile('fm1');
    expect(displayGeometry(p)).toEqual({ width: 240, height: 240, colorFormat: 'rgb565' });
    expect(p.controls.filter((c) => c.type === 'key')).toHaveLength(27);
    expect(p.controls.filter((c) => c.type === 'encoder')).toHaveLength(7);
    expect(p.controls.filter((c) => c.type === 'button')).toHaveLength(14);
    expect(p.memory.flashPhysicalBytes.value).toBe(1048576);
    // usable application flash is not the physical flash size
    expect(p.memory.flashAppBytes.value).toBeLessThan(p.memory.flashPhysicalBytes.value!);
    expect(p.memory.stackBytes).toMatchObject({ value: null, confidence: 'unknown' });
    expect(p.display.touch.value).toBe(false);
    expect(p.memory.regions.some((r) => r.protected && r.kind === 'bootloader')).toBe(true);
  });
});
