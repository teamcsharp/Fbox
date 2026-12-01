/** The extraction dialog (docs/device-io-design.md §9: T-R16). */
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { getDialog } from '@fm1box/editor/ui';
import { ROM_CONSENT_TEXT } from './consent';
import { ROM_EXTRACT_DIALOG, RomExtractDialog, armEnabled, registerRomHelperUi } from './ui';

describe('RomExtractDialog (T-R16)', () => {
  it('starts with all three statements unchecked on every open, and the arm button disabled', () => {
    for (let open = 0; open < 2; open++) {
      const html = renderToString(<RomExtractDialog onClose={() => undefined} />);
      for (const k of ['ramLoader', 'chipFamilyIdentity', 'powerCycle']) {
        const input = html.match(new RegExp(`<input[^>]*data-testid="romx-ack-${k}"[^>]*>`))?.[0] ?? '';
        expect(input, k).not.toBe('');
        expect(input, k).not.toMatch(/checked=""/);
      }
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="romx-arm"|data-testid="romx-arm"[^>]*disabled=""/);
      expect(html).toContain('identifies the JieLi chip family, not the FM-1');
      expect(html).toContain(ROM_CONSENT_TEXT.powerCycle);
      expect(html).not.toMatch(/write the flash|Flash the/i);
    }
  });
  it('arming needs all three acknowledgements and nothing running', () => {
    expect(armEnabled({ ramLoader: true, chipFamilyIdentity: true, powerCycle: true }, false)).toBe(true);
    expect(armEnabled({ ramLoader: true, chipFamilyIdentity: true, powerCycle: false }, false)).toBe(false);
    expect(armEnabled({ ramLoader: true, chipFamilyIdentity: false, powerCycle: true }, false)).toBe(false);
    expect(armEnabled({ ramLoader: false, chipFamilyIdentity: true, powerCycle: true }, false)).toBe(false);
    expect(armEnabled({ ramLoader: true, chipFamilyIdentity: true, powerCycle: true }, true)).toBe(false);
  });
  it('registers as a dialog; every control has a tooltip', () => {
    registerRomHelperUi();
    expect(getDialog(ROM_EXTRACT_DIALOG)?.title).toMatch(/read-only/);
    const html = renderToString(<RomExtractDialog onClose={() => undefined} />);
    for (const tag of html.match(/<(button|input|select)\b[^>]*>/g) ?? []) expect(tag, tag).toMatch(/title="[^"]+"/);
  });
});
