import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FONT, FONT_IDS, FONTS, fitText, fontIndex, fontRomBytes, formatScaledInt, getFont, glyphIndex, layoutText, listFonts, measureText, parseNumberFormat,
} from './fonts';

function glyph(fontId: string, ch: string): string[] {
  const f = getFont(fontId);
  const g = glyphIndex(f, ch.charCodeAt(0));
  const out: string[] = [];
  for (let r = 0; r < f.glyphH; r++) {
    let s = '';
    for (let c = 0; c < f.glyphW; c++) s += f.rows[g * f.glyphH + r]! & (0x80 >> c) ? '#' : '.';
    out.push(s);
  }
  return out;
}

describe('font data', () => {
  it('ships at least 5x7, 6x8 and 8x16 with complete ASCII coverage', () => {
    expect(FONT_IDS).toEqual(expect.arrayContaining(['5x7', '6x8', '8x16']));
    expect(FONT_IDS).toContain(DEFAULT_FONT);
    for (const f of FONTS) {
      expect(f.first).toBe(32);
      expect(f.count).toBe(95);
      expect(f.rows.length).toBe(95 * f.glyphH);
      expect(f.glyphW).toBeLessThanOrEqual(8);
      // every printable character except space has ink
      for (let g = 1; g < 95; g++) expect(f.rows.slice(g * f.glyphH, (g + 1) * f.glyphH).some((v) => v !== 0), `${f.id} glyph ${String.fromCharCode(32 + g)}`).toBe(true);
      expect(f.rows.slice(0, f.glyphH).every((v) => v === 0)).toBe(true);
    }
    expect(listFonts().map((f) => f.id)).toEqual([...FONT_IDS]);
    expect(fontRomBytes(getFont('5x7'))).toBe(95 * 7 + 16);
  });
  it('has the expected letterforms', () => {
    expect(glyph('5x7', 'A')).toEqual(['.###.', '#...#', '#...#', '#...#', '#####', '#...#', '#...#']);
    expect(glyph('5x7', '1')).toEqual(['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.']);
    expect(glyph('6x8', 'g')).toEqual(['......', '......', '.####.', '#...#.', '#...#.', '.####.', '....#.', '.###..']);
    expect(glyph('8x16', 'T').slice(0, 4)).toEqual(['######..', '######..', '#.##.#..', '#.##.#..']);
    // 8x16 is the 8x8 face with doubled rows
    const t = glyph('8x16', 'k');
    for (let r = 0; r < 16; r += 2) expect(t[r]).toBe(t[r + 1]);
  });
  it('proportional font packs glyphs but keeps digits fixed-width', () => {
    const p = getFont('5x7p');
    expect(p.widths).toBeDefined();
    expect(p.widths!['i'.charCodeAt(0) - 32]).toBeLessThan(p.widths!['M'.charCodeAt(0) - 32]!);
    for (const d of '0123456789') expect(p.widths![d.charCodeAt(0) - 32]).toBe(6);
    expect(measureText('ill', p)).toBeLessThan(measureText('ill', getFont('5x7')));
  });
  it('maps unknown characters to "?" and unknown fonts to the default', () => {
    const f = getFont('5x7');
    expect(glyphIndex(f, 0xe9)).toBe('?'.charCodeAt(0) - 32);
    expect(glyphIndex(f, 10)).toBe('?'.charCodeAt(0) - 32);
    expect(fontIndex('nope')).toBe(FONT_IDS.indexOf(DEFAULT_FONT));
    expect(getFont('nope').id).toBe(DEFAULT_FONT);
  });
});

describe('measuring and layout', () => {
  const f = getFont('5x7');
  it('measures without trailing spacing and scales', () => {
    expect(measureText('', f)).toBe(0);
    expect(measureText('A', f)).toBe(5);
    expect(measureText('AB', f)).toBe(11);
    expect(measureText('AB', f, 2)).toBe(22);
    expect(measureText('AB', getFont('8x16'))).toBe(16);
  });
  it('aligns horizontally and vertically inside a box', () => {
    const left = layoutText('AB', f, { maxWidth: 31, maxHeight: 21 });
    expect(left.lines).toEqual([{ text: 'AB', x: 0, y: 0, w: 11 }]);
    expect(layoutText('AB', f, { maxWidth: 31, align: 'center' }).lines[0]!.x).toBe(10);
    expect(layoutText('AB', f, { maxWidth: 31, align: 'right' }).lines[0]!.x).toBe(20);
    expect(layoutText('AB', f, { maxWidth: 31, maxHeight: 21, valign: 'middle' }).lines[0]!.y).toBe(7);
    expect(layoutText('AB', f, { maxWidth: 31, maxHeight: 21, valign: 'bottom' }).lines[0]!.y).toBe(14);
  });
  it('wraps at spaces, breaks over-long words and honours explicit newlines', () => {
    const lay = layoutText('one two three', f, { maxWidth: 6 * 7 - 1, wrap: true });
    expect(lay.lines.map((l) => l.text)).toEqual(['one two', 'three']);
    expect(lay.lines[1]!.y).toBe(8);
    expect(lay.height).toBe(8 + 7);
    expect(layoutText('abcdefghij', f, { maxWidth: 6 * 4 - 1, wrap: true }).lines.map((l) => l.text)).toEqual(['abcd', 'efgh', 'ij']);
    expect(layoutText('a\nb', f).lines.map((l) => l.text)).toEqual(['a', 'b']);
    for (const l of layoutText('the quick brown fox jumps', f, { maxWidth: 40, wrap: true }).lines) expect(l.w).toBeLessThanOrEqual(40);
  });
  it('adds an ellipsis when a line or the box overflows', () => {
    expect(fitText('Hello world', f, 1, 6 * 8 - 1, true)).toBe('Hello...');
    expect(fitText('Hello world', f, 1, 6 * 8 - 1, false)).toBe('Hello wo');
    expect(fitText('Hi', f, 1, 100, true)).toBe('Hi');
    expect(fitText('Hello', f, 1, 3, true)).toBe('');
    const lay = layoutText('one two three four five six', f, { maxWidth: 6 * 9 - 1, maxHeight: 16, wrap: true, ellipsis: true });
    expect(lay.truncated).toBe(true);
    expect(lay.lines).toHaveLength(2);
    expect(lay.lines[1]!.text.endsWith('...')).toBe(true);
    for (const l of lay.lines) expect(l.w).toBeLessThanOrEqual(6 * 9 - 1);
    const single = layoutText('a very long single line', f, { maxWidth: 40, ellipsis: true });
    expect(single.truncated).toBe(true);
    expect(single.lines[0]!.w).toBeLessThanOrEqual(40);
  });
});

describe('number formats', () => {
  it('parses printf-like formats', () => {
    expect(parseNumberFormat(undefined)).toEqual({ prefix: '', suffix: '', decimals: 0, sign: false });
    expect(parseNumberFormat('%d')).toEqual({ prefix: '', suffix: '', decimals: 0, sign: false });
    expect(parseNumberFormat('%.1f Hz')).toEqual({ prefix: '', suffix: ' Hz', decimals: 1, sign: false });
    expect(parseNumberFormat('Vol %+d dB')).toEqual({ prefix: 'Vol ', suffix: ' dB', decimals: 0, sign: true });
    expect(parseNumberFormat('%f').decimals).toBe(2);
    expect(parseNumberFormat('%d%%').suffix).toBe('%');
    expect(parseNumberFormat('ms')).toEqual({ prefix: '', suffix: 'ms', decimals: 0, sign: false });
  });
  it('formats scaled integers like the C runtime', () => {
    expect(formatScaledInt(0, 0, false)).toBe('0');
    expect(formatScaledInt(125, 1, false)).toBe('12.5');
    expect(formatScaledInt(-5, 2, false)).toBe('-0.05');
    expect(formatScaledInt(5, 2, true)).toBe('+0.05');
    expect(formatScaledInt(-2147483648, 0, false)).toBe('-2147483648');
    expect(formatScaledInt(1000, 3, false)).toBe('1.000');
  });
});
