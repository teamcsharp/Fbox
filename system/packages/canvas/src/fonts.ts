/**
 * Built-in bitmap fonts (data) and text layout. ASCII 32..126; anything else renders as "?".
 *
 * Glyph storage is uniform for every font and is exactly what the C runtime receives: `glyphH` bytes per
 * glyph, one byte per row, bit 7 = leftmost pixel. Proportional fonts add a per-glyph advance table.
 *
 * Sources: the 5x7 table is the ubiquitous public-domain HD44780-style column font; the 8x8 base of the
 * 8x16 font is the public-domain "font8x8_basic" (IBM VGA derived), row-doubled.
 */

export interface BitmapFont {
  id: string;
  name: string;
  /** Bitmap width in pixels (<= 8). */
  glyphW: number;
  glyphH: number;
  /** Horizontal advance of a fixed-width glyph (includes `spacing`). */
  advance: number;
  /** Blank columns included in the advance (excluded from the measured width of the last glyph). */
  spacing: number;
  lineHeight: number;
  first: number;
  count: number;
  rows: Uint8Array;
  /** Per-glyph advance for proportional fonts. */
  widths?: Uint8Array;
}

const FIRST = 32, COUNT = 95;

// 5 column bytes per glyph, bit 0 = top row.
const F5X7 =
  '0000000000' + '00005F0000' + '0007000700' + '147F147F14' + '242A7F2A12' + '2313086462' + '3649552250' + '0005030000' + //  !"#$%&'
  '001C224100' + '0041221C00' + '14083E0814' + '08083E0808' + '0050300000' + '0808080808' + '0060600000' + '2010080402' + // ()*+,-./
  '3E5149453E' + '00427F4000' + '4261514946' + '2141454B31' + '1814127F10' + '2745454539' + '3C4A494930' + '0171090503' + // 01234567
  '3649494936' + '064949291E' + '0036360000' + '0056360000' + '0814224100' + '1414141414' + '0041221408' + '0201510906' + // 89:;<=>?
  '324979413E' + '7E1111117E' + '7F49494936' + '3E41414122' + '7F4141221C' + '7F49494941' + '7F09090901' + '3E4149497A' + // @ABCDEFG
  '7F0808087F' + '00417F4100' + '2040413F01' + '7F08142241' + '7F40404040' + '7F020C027F' + '7F0408107F' + '3E4141413E' + // HIJKLMNO
  '7F09090906' + '3E4151215E' + '7F09192946' + '4649494931' + '01017F0101' + '3F4040403F' + '1F2040201F' + '3F4038403F' + // PQRSTUVW
  '6314081463' + '0708700807' + '6151494543' + '007F414100' + '0204081020' + '0041417F00' + '0402010204' + '4040404040' + // XYZ[\]^_
  '0001020400' + '2054545478' + '7F48444438' + '3844444420' + '384444487F' + '3854545418' + '087E090102' + '0C5252523E' + // `abcdefg
  '7F08040478' + '00447D4000' + '2040443D00' + '7F10284400' + '00417F4000' + '7C04180478' + '7C08040478' + '3844444438' + // hijklmno
  '7C14141408' + '081414187C' + '7C08040408' + '4854545420' + '043F444020' + '3C4040207C' + '1C2040201C' + '3C4030403C' + // pqrstuvw
  '4428102844' + '0C5050503C' + '4464544C44' + '0008364100' + '00007F0000' + '0041360800' + '0804081008'; //                 xyz{|}~

// 8 row bytes per glyph, bit 0 = leftmost pixel (font8x8_basic layout).
const F8X8 =
  '0000000000000000' + '183C3C1818001800' + '3636000000000000' + '36367F367F363600' + //  !"#
  '0C3E031E301F0C00' + '006333180C666300' + '1C361C6E3B336E00' + '0606030000000000' + // $%&'
  '180C0606060C1800' + '060C1818180C0600' + '00663CFF3C660000' + '000C0C3F0C0C0000' + // ()*+
  '00000000000C0C06' + '0000003F00000000' + '00000000000C0C00' + '6030180C06030100' + // ,-./
  '3E63737B6F673E00' + '0C0E0C0C0C0C3F00' + '1E33301C06333F00' + '1E33301C30331E00' + // 0123
  '383C36337F307800' + '3F031F3030331E00' + '1C06031F33331E00' + '3F3330180C0C0C00' + // 4567
  '1E33331E33331E00' + '1E33333E30180E00' + '000C0C00000C0C00' + '000C0C00000C0C06' + // 89:;
  '180C0603060C1800' + '00003F00003F0000' + '060C1830180C0600' + '1E3330180C000C00' + // <=>?
  '3E637B7B7B031E00' + '0C1E33333F333300' + '3F66663E66663F00' + '3C66030303663C00' + // @ABC
  '1F36666666361F00' + '7F46161E16467F00' + '7F46161E16060F00' + '3C66030373667C00' + // DEFG
  '3333333F33333300' + '1E0C0C0C0C0C1E00' + '7830303033331E00' + '6766361E36666700' + // HIJK
  '0F06060646667F00' + '63777F7F6B636300' + '63676F7B73636300' + '1C36636363361C00' + // LMNO
  '3F66663E06060F00' + '1E3333333B1E3800' + '3F66663E36666700' + '1E33070E38331E00' + // PQRS
  '3F2D0C0C0C0C1E00' + '3333333333333F00' + '33333333331E0C00' + '6363636B7F776300' + // TUVW
  '6363361C1C366300' + '3333331E0C0C1E00' + '7F6331184C667F00' + '1E06060606061E00' + // XYZ[
  '03060C1830604000' + '1E18181818181E00' + '081C366300000000' + '00000000000000FF' + // \]^_
  '0C0C180000000000' + '00001E303E336E00' + '0706063E66663B00' + '00001E3303331E00' + // `abc
  '3830303E33336E00' + '00001E333F031E00' + '1C36060F06060F00' + '00006E33333E301F' + // defg
  '0706366E66666700' + '0C000E0C0C0C1E00' + '300030303033331E' + '070666361E366700' + // hijk
  '0E0C0C0C0C0C1E00' + '0000337F7F6B6300' + '00001F3333333300' + '00001E3333331E00' + // lmno
  '00003B66663E060F' + '00006E33333E3078' + '00003B6E66060F00' + '00003E031E301F00' + // pqrs
  '080C3E0C0C2C1800' + '0000333333336E00' + '00003333331E0C00' + '0000636B7F7F3600' + // tuvw
  '000063361C366300' + '00003333333E301F' + '00003F190C263F00' + '380C0C070C0C3800' + // xyz{
  '1818180018181800' + '070C0C380C0C0700' + '6E3B000000000000'; //                         |}~

/** 6x8 overrides: the same letterforms as 5x7 but with true descenders using the 8th row. */
const DESCENDERS: Record<string, string[]> = {
  g: ['.....', '.....', '.####', '#...#', '#...#', '.####', '....#', '.###.'],
  j: ['...#.', '.....', '..##.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  p: ['.....', '.....', '####.', '#...#', '#...#', '####.', '#....', '#....'],
  q: ['.....', '.....', '.####', '#...#', '#...#', '.####', '....#', '....#'],
  y: ['.....', '.....', '#...#', '#...#', '#...#', '.####', '....#', '.###.'],
  ',': ['.....', '.....', '.....', '.....', '.....', '.##..', '..#..', '.#...'],
  ';': ['.....', '.##..', '.##..', '.....', '.....', '.##..', '..#..', '.#...'],
};

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}
function artRow(s: string): number {
  let v = 0;
  for (let i = 0; i < s.length && i < 8; i++) if (s[i] !== '.' && s[i] !== ' ') v |= 0x80 >> i;
  return v;
}
function reverse8(v: number): number {
  let r = 0;
  for (let i = 0; i < 8; i++) if (v & (1 << i)) r |= 0x80 >> i;
  return r;
}

function build5x7(): BitmapFont {
  const cols = hexBytes(F5X7);
  const rows = new Uint8Array(COUNT * 7);
  for (let g = 0; g < COUNT; g++) {
    for (let r = 0; r < 7; r++) {
      let v = 0;
      for (let c = 0; c < 5; c++) if ((cols[g * 5 + c]! >> r) & 1) v |= 0x80 >> c;
      rows[g * 7 + r] = v;
    }
  }
  return { id: '5x7', name: '5x7 fixed', glyphW: 5, glyphH: 7, advance: 6, spacing: 1, lineHeight: 8, first: FIRST, count: COUNT, rows };
}

function build6x8(base: BitmapFont): BitmapFont {
  const rows = new Uint8Array(COUNT * 8);
  for (let g = 0; g < COUNT; g++) for (let r = 0; r < 7; r++) rows[g * 8 + r] = base.rows[g * 7 + r]!;
  for (const [ch, art] of Object.entries(DESCENDERS)) {
    const g = ch.charCodeAt(0) - FIRST;
    for (let r = 0; r < 8; r++) rows[g * 8 + r] = artRow(art[r]!);
  }
  return { id: '6x8', name: '6x8 fixed (descenders)', glyphW: 6, glyphH: 8, advance: 6, spacing: 1, lineHeight: 9, first: FIRST, count: COUNT, rows };
}

function build8x16(): BitmapFont {
  const src = hexBytes(F8X8);
  const rows = new Uint8Array(COUNT * 16);
  for (let g = 0; g < COUNT; g++) {
    for (let r = 0; r < 8; r++) {
      const v = reverse8(src[g * 8 + r]!);
      rows[g * 16 + r * 2] = v;
      rows[g * 16 + r * 2 + 1] = v;
    }
  }
  return { id: '8x16', name: '8x16 fixed', glyphW: 8, glyphH: 16, advance: 8, spacing: 0, lineHeight: 16, first: FIRST, count: COUNT, rows };
}

/** Proportional variant of 5x7: glyphs are left-packed; digits keep a fixed advance for stable readouts. */
function buildProp(base: BitmapFont): BitmapFont {
  const rows = new Uint8Array(base.rows.length);
  const widths = new Uint8Array(COUNT);
  for (let g = 0; g < COUNT; g++) {
    let used = 0;
    for (let r = 0; r < 7; r++) used |= base.rows[g * 7 + r]!;
    const code = g + FIRST;
    if (used === 0) { widths[g] = 3; continue; }
    if (code >= 48 && code <= 57) {
      for (let r = 0; r < 7; r++) rows[g * 7 + r] = base.rows[g * 7 + r]!;
      widths[g] = 6;
      continue;
    }
    let left = 0, right = 7;
    while (!(used & (0x80 >> left))) left++;
    while (!(used & (0x80 >> right))) right--;
    for (let r = 0; r < 7; r++) rows[g * 7 + r] = (base.rows[g * 7 + r]! << left) & 0xff;
    widths[g] = right - left + 2;
  }
  return { id: '5x7p', name: '5x7 proportional', glyphW: 5, glyphH: 7, advance: 6, spacing: 1, lineHeight: 8, first: FIRST, count: COUNT, rows, widths };
}

const f5x7 = build5x7();
/** Order is the font index used in display lists and in the emitted C tables — append only. */
export const FONTS: readonly BitmapFont[] = [f5x7, build6x8(f5x7), build8x16(), buildProp(f5x7)];
export const FONT_IDS = FONTS.map((f) => f.id) as readonly string[];
export const DEFAULT_FONT = '6x8';

export function fontIndex(id: unknown): number {
  const i = FONT_IDS.indexOf(String(id));
  return i >= 0 ? i : FONT_IDS.indexOf(DEFAULT_FONT);
}
export function getFont(idOrIndex: string | number): BitmapFont {
  return typeof idOrIndex === 'number' ? (FONTS[idOrIndex] ?? FONTS[1]!) : FONTS[fontIndex(idOrIndex)]!;
}
export function listFonts(): { id: string; name: string; glyphW: number; glyphH: number; proportional: boolean; romBytes: number }[] {
  return FONTS.map((f) => ({ id: f.id, name: f.name, glyphW: f.glyphW, glyphH: f.glyphH, proportional: !!f.widths, romBytes: fontRomBytes(f) }));
}
/** Flash cost of linking a font into the firmware (glyph rows + width table + descriptor). */
export function fontRomBytes(f: BitmapFont): number {
  return f.rows.length + (f.widths ? f.widths.length : 0) + 16;
}

/** Glyph index for a UTF-16 code unit; out-of-range characters map to "?". */
export function glyphIndex(font: BitmapFont, code: number): number {
  const g = code - font.first;
  return g >= 0 && g < font.count ? g : 63 - font.first;
}
export function glyphAdvance(font: BitmapFont, code: number): number {
  return font.widths ? font.widths[glyphIndex(font, code)]! : font.advance;
}

/** Pixel width of a single line of text (no trailing spacing). */
export function measureText(text: string, font: BitmapFont, scale = 1): number {
  if (text.length === 0) return 0;
  let w = 0;
  if (font.widths) for (let i = 0; i < text.length; i++) w += font.widths[glyphIndex(font, text.charCodeAt(i))]!;
  else w = text.length * font.advance;
  return (w - font.spacing) * scale;
}

export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';

export interface TextLayoutOptions {
  scale?: number;
  /** Box width; required for wrapping, ellipsis and non-left alignment. */
  maxWidth?: number;
  maxHeight?: number;
  wrap?: boolean;
  ellipsis?: boolean;
  align?: HAlign;
  valign?: VAlign;
}
export interface TextLine { text: string; x: number; y: number; w: number }
export interface TextLayout { lines: TextLine[]; width: number; height: number; truncated: boolean }

const ELLIPSIS = '...';

/** Longest prefix of `text` that fits in `maxWidth` (optionally leaving room for an ellipsis). */
export function fitText(text: string, font: BitmapFont, scale: number, maxWidth: number, ellipsis: boolean): string {
  if (measureText(text, font, scale) <= maxWidth) return text;
  const tail = ellipsis ? ELLIPSIS : '';
  for (let n = text.length - 1; n > 0; n--) {
    const candidate = text.slice(0, n).replace(/\s+$/, '') + tail;
    if (measureText(candidate, font, scale) <= maxWidth) return candidate;
  }
  return ellipsis && measureText(tail, font, scale) <= maxWidth ? tail : '';
}

/** Always end in "..." (used when following lines were dropped), shortening the text until it fits. */
function forceEllipsis(text: string, font: BitmapFont, scale: number, maxWidth: number): string {
  for (let n = text.length; n >= 0; n--) {
    const candidate = text.slice(0, n).replace(/\s+$/, '') + ELLIPSIS;
    if (measureText(candidate, font, scale) <= maxWidth) return candidate;
  }
  return '';
}

function wrapParagraph(text: string, font: BitmapFont, scale: number, maxWidth: number): string[] {
  const out: string[] = [];
  let line = '';
  const pushWord = (word: string) => {
    // break a word that is wider than the box
    let rest = word;
    while (measureText(rest, font, scale) > maxWidth && rest.length > 1) {
      let n = rest.length - 1;
      while (n > 1 && measureText(rest.slice(0, n), font, scale) > maxWidth) n--;
      out.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  };
  for (const word of text.split(' ')) {
    if (line === '') {
      if (measureText(word, font, scale) <= maxWidth) line = word; else pushWord(word);
      continue;
    }
    const candidate = line + ' ' + word;
    if (measureText(candidate, font, scale) <= maxWidth) line = candidate;
    else { out.push(line); line = ''; if (measureText(word, font, scale) <= maxWidth) line = word; else pushWord(word); }
  }
  out.push(line);
  return out;
}

/**
 * Lay text out in a box. Line positions are relative to the box origin; all values are integers.
 * Explicit "\n" always breaks. With `wrap` words wrap at spaces (over-long words break by character);
 * with `ellipsis` an over-long line (or the last visible line when lines were dropped) ends in "...".
 */
export function layoutText(text: string, font: BitmapFont, opts: TextLayoutOptions = {}): TextLayout {
  const scale = Math.max(1, opts.scale ?? 1);
  const maxW = opts.maxWidth;
  const lh = font.lineHeight * scale;
  let truncated = false;
  let lines: string[] = [];
  for (const para of String(text).split('\n')) {
    if (opts.wrap && maxW != null && maxW > 0) lines.push(...wrapParagraph(para, font, scale, maxW));
    else lines.push(para);
  }
  if (opts.maxHeight != null) {
    const fit = Math.max(1, Math.floor((opts.maxHeight + (font.lineHeight - font.glyphH) * scale) / lh));
    if (lines.length > fit) {
      lines = lines.slice(0, fit);
      truncated = true;
      if (opts.ellipsis && maxW != null) lines[fit - 1] = forceEllipsis(lines[fit - 1]!, font, scale, maxW);
    }
  }
  if (maxW != null) {
    lines = lines.map((l) => {
      if (measureText(l, font, scale) <= maxW) return l;
      truncated = true;
      return fitText(l, font, scale, maxW, !!opts.ellipsis);
    });
  }
  const height = lines.length === 0 ? 0 : (lines.length - 1) * lh + font.glyphH * scale;
  let y0 = 0;
  if (opts.maxHeight != null) {
    if (opts.valign === 'middle') y0 = Math.floor((opts.maxHeight - height) / 2);
    else if (opts.valign === 'bottom') y0 = opts.maxHeight - height;
  }
  let width = 0;
  const out: TextLine[] = lines.map((l, i) => {
    const w = measureText(l, font, scale);
    if (w > width) width = w;
    let x = 0;
    if (maxW != null) {
      if (opts.align === 'center') x = Math.floor((maxW - w) / 2);
      else if (opts.align === 'right') x = maxW - w;
    }
    return { text: l, x, y: y0 + i * lh, w };
  });
  return { lines: out, width, height, truncated };
}

/** Parse a printf-like numeric format: "%d", "%.1f Hz", "Vol %+d" ... Unknown formats fall back to "%d". */
export interface NumberFormat { prefix: string; suffix: string; decimals: number; sign: boolean }
export function parseNumberFormat(format: string | undefined, defaultDecimals = 0): NumberFormat {
  const fallback: NumberFormat = { prefix: '', suffix: '', decimals: defaultDecimals, sign: false };
  if (!format) return fallback;
  const m = /^(.*?)%(\+?)(?:\.(\d))?([dif])(.*)$/s.exec(format);
  if (!m) return format.includes('%') ? fallback : { ...fallback, suffix: format };
  const decimals = m[4] === 'f' ? (m[3] != null ? Number(m[3]) : 2) : 0;
  return { prefix: m[1]!.slice(0, 12), suffix: m[5]!.replace(/%%/g, '%').slice(0, 12), decimals: Math.min(decimals, 4), sign: m[2] === '+' };
}

/** Format a scaled integer (value * 10^decimals) exactly as the C runtime does. */
export function formatScaledInt(value: number, decimals: number, sign: boolean): string {
  const neg = value < 0;
  const digits = String(Math.abs(Math.trunc(value))).padStart(decimals + 1, '0');
  const body = decimals > 0 ? digits.slice(0, digits.length - decimals) + '.' + digits.slice(digits.length - decimals) : digits;
  return (neg ? '-' : sign ? '+' : '') + body;
}
