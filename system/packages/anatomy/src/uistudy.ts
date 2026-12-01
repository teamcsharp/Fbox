/**
 * Widget study (operator directive OP-10): every UI element a firmware draws, as a structured, addressable record
 * that the Composer can copy into a project.
 *
 * Source firmware: the drawing primitives are *learned from the tree itself*: any function defined or declared in it
 * whose name says it draws (`cv_*`, `lcd_*`, `gfx_*`, `draw_*`, `fm1_screen_*`, …) and whose parameter names map to
 * geometric roles (x / y / w / h / colour / font / text / icon id). Every call of a primitive from a routine that is
 * not itself a primitive becomes a UI element: kind, geometry when the arguments are compile-time constants (with the
 * band offset of a `cv_begin` … `cv_blit` pair applied when that is constant too), text, font, colours, the
 * expressions that bind it to state, the controls the routine reacts to, and the source line of the call.
 *
 * Binary-only firmware: name tables become text elements without geometry (the layout lives in code that is not
 * decompiled).
 *
 * Nothing here renders or flattens pixels; `toCanvasPlan` maps elements to editable canvas widget specs.
 * Pure module: no node:, no DOM, no React.
 */
import type { Confidence } from '@fm1box/project-model';
import { evalConstExpr, expandMacros } from './cscan.ts';
import type { CCallSite, CFunction, CScanResult } from './cscan.ts';
import { fnLabel } from './binary.ts';
import type { CodeAnalysis } from './binary.ts';
import { slugify } from './model.ts';
import type { ApiWorld, Entity, EvidenceRef } from './model.ts';
import type { SourceContext } from './source.ts';

/** Version of the widget study's output; part of the analysis content hash, so a change re-runs analyses. */
export const UI_STUDY_VERSION = 2;

/** What a primitive draws. `band` / `place` are the off-screen strip calls (begin a strip, blit it to the LCD). */
export type UiElementKind = 'text' | 'rect' | 'frame' | 'rrect' | 'line' | 'ellipse' | 'ring' | 'icon' | 'keycap' | 'image' | 'meter' | 'pixel' | 'custom';
/** What a learned drawing primitive does, including the strip calls `band` (begin) and `place` (blit). */
export type UiPrimitiveKind = UiElementKind | 'band' | 'place';

/** Role of one primitive parameter, read from its name and type. */
export type ParamRole = 'x' | 'xRight' | 'xCenter' | 'y' | 'yCenter' | 'x2' | 'y2' | 'w' | 'h' | 'size' | 'radius' | 'diameter' | 'text' | 'font' | 'fg' | 'bg' | 'id' | 'data' | 'thickness' | 'other';

/** A drawing primitive learned from the tree: name, kind, parameter roles, where it is defined. */
export interface UiPrimitive {
  name: string;
  kind: UiPrimitiveKind;
  /** Draws straight to the LCD (screen coordinates) rather than into an off-screen strip. */
  direct: boolean;
  params: Array<{ name: string; type: string; role: ParamRole }>;
  file: string;
  line: number;
  endLine: number;
  declaredOnly: boolean;
  /** How the primitive was recognised. */
  how: string;
}

/** Position and size of an element as written in constant arguments. */
export interface UiGeometry {
  x: number; y: number; w: number | null; h: number | null;
  /** screen: LCD pixels · band: relative to an off-screen strip whose position is not a constant. */
  space: 'screen' | 'band';
  align?: 'left' | 'right' | 'center';
  /** A line from (x, y) to (x2, y2); rising: drawn bottom-left to top-right. */
  x2?: number; y2?: number; rising?: boolean;
  /** Corner radius of a rounded rectangle. */
  r?: number;
}

/** An argument that is computed: the state the element is bound to. */
export interface UiBound {
  /** Parameter role the expression feeds. */
  role: ParamRole;
  /** Argument text as written. */
  expr: string;
  /** Identifiers in it that name a global, a parameter table or a struct field path. */
  symbols: string[];
}

/** One UI element: a call of a drawing primitive (source) or a name-table entry (binary), with everything needed to copy it. */
export interface UiElement {
  /** Stable within one analysis: `<screen id>#<n>`. */
  id: string;
  screenId: string;
  kind: UiElementKind;
  /** The primitive called (source) or `string-table` (binary). */
  primitive: string;
  /** The routine that draws it, with its line range (source) or address range (binary). */
  routine: { name: string; file: string | null; line: number | null; endLine: number | null; address?: number };
  /** The call as written. */
  call: { line: number | null; args: string[] };
  geometry: UiGeometry | null;
  /** Why the geometry is missing or partial. */
  geometryNote: string | null;
  text: string | null;
  /** Text that is computed: the expression. */
  textExpr: string | null;
  font: string | null;
  colors: { fg: string | null; bg: string | null; fgExpr: string | null; bgExpr: string | null };
  /** Constant style arguments (corner radius, line thickness, icon size), when written as constants. */
  style: { radius?: number; thickness?: number; size?: number };
  /** Icon ids, image tables, font symbols the element uses (with where they are defined, when found). */
  assets: Array<{ symbol: string; role: ParamRole; file: string | null; line: number | null }>;
  bound: UiBound[];
  /** Called inside a loop: the element repeats (count not evaluated). */
  repeated: boolean;
  /** Control constants the drawing routine tests (its input handling, as written). */
  inputs: string[];
  /** The call and its arguments are quoted from the source: verified-source. Binary labels: inferred. */
  confidence: Confidence;
  /** Geometry as written in constants: verified-source; partly computed: unknown. */
  geometryConfidence: Confidence;
  /** Which canvas widget it maps to, and how sure that mapping is (always a heuristic: inferred). */
  mapping: { widget: 'text' | 'rect' | 'line' | 'ellipse' | 'icon' | 'image' | 'meter' | 'custom' | null; confidence: Confidence; note: string };
  evidence: EvidenceRef[];
}

/** A drawing routine (source) or name table (binary) and the elements it draws. */
export interface UiScreen {
  id: string;
  name: string;
  /** Screen / page entity of the semantic model this drawing routine belongs to, when one names it. */
  entityId: string | null;
  routine: UiElement['routine'];
  inputs: string[];
  /** Off-screen strips the routine fills: size and where it is blitted (null when computed). */
  bands: Array<{ line: number; w: number | null; h: number | null; at: { x: number; y: number } | null }>;
  elements: number;
  withGeometry: number;
  convertible: number;
  evidence: EvidenceRef[];
}

/** The widget study of one analysis (persisted as ui.json). */
export interface UiStudy {
  version: number;
  /** Studied from a source tree (drawing primitives) or from a binary (name tables). */
  from: 'source' | 'binary';
  world: ApiWorld;
  primitives: UiPrimitive[];
  screens: UiScreen[];
  elements: UiElement[];
  totals: { primitives: number; screens: number; elements: number; withGeometry: number; convertible: number; byKind: Record<string, number> };
  notes: string[];
}

// ---------------------------------------------------------------------------------------------
// Primitive recognition
// ---------------------------------------------------------------------------------------------

const DRAW_PREFIX = /^(cv|gfx|lcd|draw|fb|disp|display|fm1_screen|rfm_draw|oled|st7789|paint|ui_draw|scr|canvas|tft)_|^(text|txt|font)_(draw|print|put)/i;
const NOT_PRIMITIVE = /(_init|_cmd|_data|_sync|_spin|_window|_reset|_wait|_pending|_idle|_valid|_finish|_swap|_command|_mirror|_work|_dim_rows|_on_off|_power|_bl|_backlight|_hook)$/i;

function roleOf(name: string, type: string): ParamRole {
  const n = name.toLowerCase(), t = type.toLowerCase();
  if (/\bchar\b/.test(t) && t.includes('*')) return 'text';
  if (/font/.test(t) || n === 'f' && t.includes('*') || n === 'font') return 'font';
  if (/^(x|x0|xl|left|px|xs|xpos|x_pos)$/.test(n)) return 'x';
  if (/^(xr|xright|right)$/.test(n)) return 'xRight';
  if (/^(xc|cx|xmid|centre_x|center_x)$/.test(n)) return 'xCenter';
  if (/^(y|y0|top|py|ys|ypos|y_pos)$/.test(n)) return 'y';
  if (/^(cy|yc|ymid)$/.test(n)) return 'yCenter';
  if (/^(x1|xe|x_end)$/.test(n)) return 'x2';
  if (/^(y1|ye|y_end)$/.test(n)) return 'y2';
  if (/^(w|width|wd|maxw|max_w)$/.test(n)) return 'w';
  if (/^(h|height|ht)$/.test(n)) return 'h';
  if (/^(size|sz|scale)$/.test(n)) return 'size';
  if (/^(r|rad|radius)$/.test(n)) return 'radius';
  if (/^(d|diam|diameter)$/.test(n)) return 'diameter';
  if (/^(thick|thickness|width_px|lw)$/.test(n)) return 'thickness';
  if (/^(bg|under|back|background|paper|bgc)$/.test(n)) return 'bg';
  if (/^(c|col|color|colour|fg|ink|fill|on|fgc|rgb)$/.test(n)) return 'fg';
  if (/^(id|icon|glyph|sym|k|key)$/.test(n)) return 'id';
  if (t.includes('*') || /^(px|pix|pixels|data|buf|img|bmp|d|src|rv|bits)$/.test(n)) return 'data';
  return 'other';
}

function kindOfPrimitive(name: string, roles: Set<ParamRole>): UiPrimitiveKind | null {
  const n = name.toLowerCase().replace(DRAW_PREFIX, '');
  const has = (r: ParamRole): boolean => roles.has(r);
  const pos = (has('x') || has('xRight') || has('xCenter')) && (has('y') || has('yCenter'));
  if (/begin|band/.test(n) && has('w') && has('h') && !pos) return 'band';
  if (/blit/.test(n) && pos && !has('w') && !has('data')) return 'place';
  if (/pset|pixel|plot|^px$/.test(n)) return 'pixel';
  if (/keycap|key_hint|key_row/.test(n)) return 'keycap';
  if (/icon|trk|sym/.test(n)) return 'icon';
  if (/column|meter|level|vu|gauge|bar_?graph/.test(n)) return 'meter';
  if (/text|str|print|label|say|hint|char|glyph|num/.test(n) || has('text')) return pos || has('text') ? 'text' : null;
  if (/rrect|round/.test(n)) return 'rrect';
  if (/frame|outline|border|stroke/.test(n)) return 'frame';
  if (/disc|circle|ellipse|dot/.test(n)) return 'ellipse';
  if (/ring|arc/.test(n)) return 'ring';
  if (/line|rule|hline|vline/.test(n)) return 'line';
  if (/rect|fill|box|clear|span|bar/.test(n)) return pos || has('w') ? 'rect' : null;
  if (/blit|image|img|bitmap|bmp|sprite|alpha|pix/.test(n) && pos) return 'image';
  return pos ? 'custom' : null;
}

function parseParams(signature: string, name: string): Array<{ name: string; type: string }> | null {
  const at = signature.indexOf(name + '(') >= 0 ? signature.indexOf(name + '(') + name.length : signature.indexOf(name) >= 0 ? signature.indexOf('(', signature.indexOf(name)) : -1;
  if (at < 0 || signature[at] !== '(') return null;
  let d = 0, end = -1;
  for (let i = at; i < signature.length; i++) { const ch = signature[i]; if (ch === '(') d++; else if (ch === ')') { d--; if (d === 0) { end = i; break; } } }
  if (end < 0) return null;
  const inner = signature.slice(at + 1, end).trim();
  if (!inner || inner === 'void') return [];
  const parts: string[] = [];
  let depth = 0, s0 = 0;
  for (let i = 0; i <= inner.length; i++) {
    const ch = inner[i];
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if ((ch === ',' && depth === 0) || i === inner.length) { parts.push(inner.slice(s0, i).trim()); s0 = i + 1; }
  }
  return parts.map((p) => {
    const m = /([A-Za-z_]\w*)\s*(\[[^\]]*\])?\s*$/.exec(p);
    if (!m || /^(int|char|void|float|double|unsigned|signed|long|short|const)$/.test(m[1]!) && !/\s/.test(p.trim())) return { name: '', type: p };
    return { name: m[1]!, type: p.slice(0, m.index).trim() + (m[2] ? '*' : '') };
  });
}

/** Learn the drawing primitives of a source tree from its own definitions and declarations. */
export function learnPrimitives(ctx: SourceContext): UiPrimitive[] {
  const out = new Map<string, UiPrimitive>();
  const consider = (name: string, signature: string, file: number, line: number, endLine: number, declaredOnly: boolean): void => {
    if (!DRAW_PREFIX.test(name) || NOT_PRIMITIVE.test(name)) return;
    const role = ctx.model.files[file]!.role;
    if (role === 'test' || role === 'tool' || role === 'web' || role === 'doc') return;
    const ps = parseParams(signature, name);
    if (!ps) return;
    const params = ps.map((p) => ({ ...p, role: roleOf(p.name, p.type) }));
    const roles = new Set(params.map((p) => p.role));
    const kind = kindOfPrimitive(name, roles);
    if (!kind) return;
    const prev = out.get(name);
    if (prev && !prev.declaredOnly) return;
    const direct = /^(lcd|fm1_screen|disp|display|st7789|tft|oled)_/i.test(name);
    out.set(name, { name, kind, direct, params, file: ctx.model.files[file]!.path, line, endLine, declaredOnly, how: `name "${name}" + parameters (${params.map((p) => `${p.name || '?'}:${p.role}`).join(', ')})` });
  };
  const bodies = new Map<string, CCallSite[]>();
  ctx.facts.forEach((f, i) => {
    const sc = f?.scan as CScanResult | null | undefined;
    if (!sc) return;
    for (const fn of sc.functions) { consider(fn.name, fn.signature, i, fn.line, fn.endLine, false); if (out.has(fn.name) && !bodies.has(fn.name)) bodies.set(fn.name, fn.calls); }
    for (const p of sc.prototypes) consider(p.name, p.signature, i, p.line, p.line, true);
  });
  // a composite primitive that places its own strip (calls a blit) or draws straight to the LCD takes screen coordinates
  for (let pass = 0; pass < 3; pass++) {
    for (const p of out.values()) {
      if (p.direct || p.kind === 'band' || p.kind === 'place') continue;
      const calls = bodies.get(p.name) ?? [];
      const viaBlit = calls.some((c) => out.get(c.name)?.kind === 'place');
      const viaLcd = !calls.some((c) => { const q = out.get(c.name); return q && !q.direct && q.kind !== 'band' && q.kind !== 'place' && q.name !== p.name; }) && calls.some((c) => out.get(c.name)?.direct);
      if (viaBlit || viaLcd) { p.direct = true; p.how += viaBlit ? '; blits its own strip, so x / y are screen coordinates' : '; draws straight to the LCD'; }
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------
// Element extraction
// ---------------------------------------------------------------------------------------------

/** RGB565 → `#RRGGBB` (the panel's native format; 24-bit literals above 0xFFFF are taken as RGB888). */
export function rgb565ToHex(v: number): string {
  if (v > 0xffff) return '#' + (v & 0xffffff).toString(16).padStart(6, '0').toUpperCase();
  const r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31;
  const h = (n: number): string => n.toString(16).padStart(2, '0');
  return ('#' + h((r << 3) | (r >> 2)) + h((g << 2) | (g >> 4)) + h((b << 3) | (b >> 2))).toUpperCase();
}

const IDENT = /[A-Za-z_]\w*/g;
const C_WORDS = new Set(['sizeof', 'const', 'int', 'char', 'void', 'unsigned', 'uint8_t', 'uint16_t', 'uint32_t', 'int32_t', 'int16_t', 'int8_t', 'NULL', 'true', 'false']);

/** Input of {@link studySourceUi}. */
export interface StudyInput { ctx: SourceContext; world: ApiWorld; entities: readonly Entity[]; maxElements?: number }

/** Widget study of a source tree: learn the primitives, then extract every element drawn by every drawing routine. */
export function studySourceUi(input: StudyInput): UiStudy {
  const { ctx, world } = input;
  const m = ctx.model;
  const maxElements = input.maxElements ?? 6000;
  const primitives = learnPrimitives(ctx);
  const prim = new Map(primitives.map((p) => [p.name, p]));
  const globals = new Map(m.globals.map((g) => [g.name, g]));
  const macroCache = new Map<string, { params: string[] | null; body: string }>();
  for (const [name, defs] of ctx.macrosByName) { const d = defs[0]!.macro; if (d.body && d.body.length < 300) macroCache.set(name, { params: d.params, body: d.body }); }
  const env = (n: string): number | null => ctx.consts.get(n) ?? null;
  const evalArg = (a: string): number | null => {
    let v = evalConstExpr(a, env);
    if (v === null && /[A-Za-z_]/.test(a)) { try { v = evalConstExpr(expandMacros(a, macroCache, 400), env); } catch { v = null; } }
    return v === null || !Number.isFinite(v) ? null : Math.trunc(v);
  };
  const screenEntityBySymbol = new Map<string, string>();
  for (const e of input.entities) if (e.kind === 'screen') for (const s of e.symbols ?? []) if (!screenEntityBySymbol.has(s)) screenEntityBySymbol.set(s, e.id);

  const screens: UiScreen[] = [];
  const elements: UiElement[] = [];
  const notes: string[] = [];
  let truncated = false;

  ctx.facts.forEach((f, fileIdx) => {
    const sc = f?.scan as CScanResult | null | undefined;
    if (!sc || truncated) return;
    const rec = m.files[fileIdx]!;
    if (rec.role === 'test' || rec.role === 'tool' || rec.role === 'web' || rec.role === 'doc' || rec.role === 'host-sim') return;
    for (const fn of sc.functions) {
      if (prim.has(fn.name)) continue; // primitives' own bodies are implementation, not screen content
      const drawCalls = fn.calls.filter((c) => prim.has(c.name));
      if (!drawCalls.some((c) => { const k = prim.get(c.name)!.kind; return k !== 'band' && k !== 'place'; })) continue;
      if (elements.length >= maxElements) { truncated = true; return; }
      const screenId = `ui:${slugify(`${rec.path.replace(/\.[^.]+$/, '')}-${fn.name}`, 80)}`;
      const routine = { name: fn.name, file: rec.path, line: fn.line, endLine: fn.endLine };
      const inputs = [...new Set(fn.controls.map((c) => c.control))].slice(0, 24);
      const bands = studyRoutine(fn, drawCalls, screenId, routine, inputs);
      const mine = elements.filter((e) => e.screenId === screenId);
      screens.push({
        id: screenId, name: fn.name, entityId: screenEntityBySymbol.get(fn.name) ?? null, routine, inputs, bands,
        elements: mine.length, withGeometry: mine.filter((e) => e.geometry).length, convertible: mine.filter((e) => e.mapping.widget).length,
        evidence: [{ type: 'source', file: rec.path, line: fn.line, endLine: fn.endLine, note: 'drawing routine' }],
      });
    }

    function studyRoutine(fn: CFunction, calls: CCallSite[], screenId: string, routine: UiElement['routine'], inputs: string[]): UiScreen['bands'] {
      const bands: UiScreen['bands'] = [];
      let open: UiElement[] = [];
      let n = 0;
      for (const c of calls) {
        const p = prim.get(c.name)!;
        const args = c.args ?? [];
        const byRole = new Map<ParamRole, string>();
        p.params.forEach((pp, i) => { if (args[i] !== undefined && !byRole.has(pp.role)) byRole.set(pp.role, args[i]!); });
        if (p.kind === 'band') { bands.push({ line: c.line, w: byRole.has('w') ? evalArg(byRole.get('w')!) : null, h: byRole.has('h') ? evalArg(byRole.get('h')!) : null, at: null }); open = []; continue; }
        if (p.kind === 'place') {
          const x = byRole.has('x') ? evalArg(byRole.get('x')!) : null, y = byRole.has('y') ? evalArg(byRole.get('y')!) : null;
          const b = bands[bands.length - 1];
          if (b && !b.at && x !== null && y !== null) b.at = { x, y };
          for (const e of open) {
            if (!e.geometry || e.geometry.space !== 'band') continue;
            if (x !== null && y !== null) { e.geometry.x += x; e.geometry.y += y; if (e.geometry.x2 !== undefined) e.geometry.x2 += x; if (e.geometry.y2 !== undefined) e.geometry.y2 += y; e.geometry.space = 'screen'; e.geometryNote = `strip offset (${x}, ${y}) from the blit at line ${c.line} applied`; }
            else e.geometryNote = `relative to an off-screen strip blitted at a computed position (line ${c.line}: ${args.join(', ')})`;
          }
          open = [];
          continue;
        }
        const kind = p.kind as UiElementKind;
        const num = (r: ParamRole): number | null => (byRole.has(r) ? evalArg(byRole.get(r)!) : null);
        let geometry: UiGeometry | null = null;
        let geometryNote: string | null = null;
        const space: UiGeometry['space'] = p.direct ? 'screen' : 'band';
        const xL = num('x'), xR = num('xRight'), xC = num('xCenter'), y = num('y'), yC = num('yCenter');
        const w = num('w'), h = num('h'), size = num('size'), rad = num('radius'), dia = num('diameter');
        const x = xL ?? xR ?? xC;
        if (!args.length) geometryNote = 'argument list not kept by the scanner (too long or unbalanced)';
        else if (kind === 'line') {
          const x2 = num('x2'), y2 = num('y2');
          if (x !== null && y !== null && x2 !== null && y2 !== null) geometry = { x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x2 - x) + 1, h: Math.abs(y2 - y) + 1, x2, y2, rising: (x2 - x) * (y2 - y) < 0, space };
          else if (x !== null && y !== null && (w !== null || h !== null)) geometry = { x, y, w: w ?? 1, h: h ?? 1, space };
        } else if (kind === 'ellipse' || kind === 'ring') {
          const d = dia ?? (rad !== null ? rad * 2 : size);
          const cx = xC ?? xL, cy = yC ?? y;
          if (cx !== null && cy !== null && d !== null) geometry = xC !== null || yC !== null || p.params.some((q) => q.name === 'cx') ? { x: cx - (d >> 1), y: cy - (d >> 1), w: d, h: d, space } : { x: cx, y: cy, w: d, h: d, space };
        } else if (x !== null && (y !== null || yC !== null)) {
          const gw = w ?? (size !== null && (kind === 'icon' || kind === 'keycap') ? size : null), gh = h ?? (size !== null && (kind === 'icon' || kind === 'keycap') ? size : null);
          geometry = { x, y: (y ?? yC)!, w: gw, h: gh, space, ...(kind === 'text' ? { align: xR !== null ? 'right' as const : xC !== null ? 'center' as const : 'left' as const } : {}) };
          if (yC !== null && y === null && gh !== null) geometry.y = yC - (gh >> 1);
          if (rad !== null && (kind === 'rrect' || kind === 'rect' || kind === 'frame')) geometry.r = rad;
        }
        if (!geometry && !geometryNote) geometryNote = `position computed at run time (${[...byRole.entries()].filter(([r]) => /^(x|xRight|xCenter|y|yCenter|w|h)$/.test(r)).map(([r, a]) => `${r} = ${a}`).join(', ') || 'no position parameters'})`;
        // text, font, colours
        const textArg = byRole.get('text') ?? null;
        const lit = textArg ? /^"((?:[^"\\]|\\.)*)"$/.exec(textArg) : null;
        const colour = (r: ParamRole): { hex: string | null; expr: string | null } => { const a = byRole.get(r); if (!a) return { hex: null, expr: null }; const v = evalArg(a); return v === null ? { hex: null, expr: a } : { hex: rgb565ToHex(v), expr: /^[A-Za-z_]/.test(a) ? a : null }; };
        const fg = colour('fg'), bg = colour('bg');
        const fontArg = byRole.get('font') ?? null;
        const assets: UiElement['assets'] = [];
        const assetOf = (role: ParamRole, a: string | undefined): void => {
          if (!a) return;
          const sym = (a.replace(/^&/, '').match(IDENT) ?? []).find((s) => !C_WORDS.has(s));
          if (!sym) return;
          const g = globals.get(sym);
          assets.push({ symbol: role === 'id' && evalArg(a) !== null ? `${sym} = ${evalArg(a)}` : sym, role, file: g ? m.files[g.file]!.path : null, line: g ? g.line : null });
        };
        assetOf('font', fontArg ?? undefined);
        if (kind === 'icon' || kind === 'keycap') assetOf('id', byRole.get('id'));
        if (kind === 'image') assetOf('data', byRole.get('data'));
        // bound state: arguments that are not constants and not literals
        const bound: UiBound[] = [];
        p.params.forEach((pp, i) => {
          const a = args[i];
          if (a === undefined || pp.role === 'font' || pp.role === 'other' && /^-?\d/.test(a)) return;
          if (/^"/.test(a) || evalArg(a) !== null) return;
          const ids = (a.match(IDENT) ?? []).filter((s) => !C_WORDS.has(s));
          if (!ids.length) return;
          const symbols = ids.filter((s) => globals.has(s) || /->|\./.test(a)).slice(0, 6);
          bound.push({ role: pp.role, expr: a, symbols: symbols.length ? symbols : ids.slice(0, 4) });
        });
        const widget = WIDGET_OF[kind];
        const el: UiElement = {
          id: `${screenId}#${++n}`, screenId, kind, primitive: p.name, routine, call: { line: c.line, args },
          geometry, geometryNote, text: lit ? lit[1]! : null, textExpr: textArg && !lit ? textArg : null, font: fontArg, colors: { fg: fg.hex, bg: bg.hex, fgExpr: fg.expr, bgExpr: bg.expr },
          style: { ...(rad !== null ? { radius: rad } : {}), ...(num('thickness') !== null ? { thickness: num('thickness')! } : {}), ...(size !== null ? { size } : {}) },
          assets, bound, repeated: !!c.loop, inputs,
          confidence: 'verified-source', geometryConfidence: geometry && !bound.some((b) => /^(x|xRight|xCenter|y|yCenter|w|h|x2|y2|size|radius|diameter)$/.test(b.role)) ? 'verified-source' : geometry ? 'inferred' : 'unknown',
          mapping: { widget, confidence: 'inferred', note: widget ? `primitive ${p.name} (${p.kind}) → canvas "${widget}" by the primitive's name and parameters` : `${p.kind} has no editable canvas equivalent` },
          evidence: [{ type: 'source', file: rec.path, line: c.line, endLine: c.line, note: `${p.name}(${args.join(', ').slice(0, 80)})` }, { type: 'source', file: p.file, line: p.line, endLine: p.endLine, note: `primitive ${p.name}` }],
        };
        if (c.loop) el.geometryNote = (el.geometryNote ? el.geometryNote + '; ' : '') + 'drawn inside a loop: repeats (the count is not evaluated)';
        elements.push(el);
        if (space === 'band' && geometry) open.push(el);
      }
      for (const e of open) if (e.geometry?.space === 'band' && !e.geometryNote) e.geometryNote = 'relative to an off-screen strip that this routine does not blit (the caller places it)';
      return bands;
    }
  });
  if (truncated) notes.push(`Stopped at ${maxElements} elements; later drawing routines are not studied.`);
  if (!primitives.length) notes.push('No drawing primitives were recognised in this tree (no cv_/lcd_/gfx_/draw_/fm1_screen_ functions with geometric parameters).');
  const declared = primitives.filter((p) => p.declaredOnly).length;
  if (declared) notes.push(`${declared} primitive(s) are declared only (their implementation is outside the tree): ${primitives.filter((p) => p.declaredOnly).slice(0, 6).map((p) => p.name).join(', ')}.`);
  notes.push('Geometry is what the call arguments say when they are compile-time constants; computed positions, loops and conditions were not evaluated. Fonts and icons of the original are referenced by symbol, not imported.');
  return finish('source', world, primitives, screens, elements, notes);
}

const WIDGET_OF: Record<UiElementKind, UiElement['mapping']['widget']> = {
  text: 'text', rect: 'rect', frame: 'rect', rrect: 'rect', line: 'line', ellipse: 'ellipse', ring: 'ellipse', icon: 'icon', keycap: 'rect', image: 'image', meter: 'meter', pixel: null, custom: 'custom',
};

function finish(from: UiStudy['from'], world: ApiWorld, primitives: UiPrimitive[], screens: UiScreen[], elements: UiElement[], notes: string[]): UiStudy {
  const byKind: Record<string, number> = {};
  for (const e of elements) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
  return {
    version: UI_STUDY_VERSION, from, world, primitives, screens, elements,
    totals: { primitives: primitives.length, screens: screens.length, elements: elements.length, withGeometry: elements.filter((e) => e.geometry).length, convertible: elements.filter((e) => e.mapping.widget).length, byKind },
    notes,
  };
}

/** Binary-only firmware: menu / page name tables become text elements (no geometry: the layout is in code). */
export function studyBinaryUi(code: CodeAnalysis | null, world: ApiWorld, entities: readonly Entity[]): UiStudy {
  const screens: UiScreen[] = [], elements: UiElement[] = [];
  if (!code) return finish('binary', world, [], [], [], ['No disassembly: nothing to study.']);
  const users = new Map<number, number[]>();
  code.functions.forEach((f, i) => { for (const s of f.strings) (users.get(s) ?? users.set(s, []).get(s)!).push(i); });
  const tableEntity = new Map<number, string>();
  for (const e of entities) if (e.extractor === 'binary.string-pointer-table') { const ev = e.evidence[0]; if (ev?.type === 'binary') tableEntity.set(ev.address, e.id); }
  for (const t of code.stringTables) {
    const texts = t.strings.map((s) => code.strings[s]!);
    if (texts.length < 2 || !texts.some((s) => /[A-Za-z]{3}/.test(s.text))) continue;
    const screenId = `ui:strtab-${t.addr.toString(16)}`;
    const fnIdx = [...new Set(texts.flatMap((s) => users.get(code.strings.indexOf(s)) ?? []))];
    const f0 = fnIdx.length ? code.functions[fnIdx[0]!]! : null;
    const routine = f0 ? { name: fnLabel(f0), file: null, line: null, endLine: null, address: f0.addr } : { name: `table @ 0x${t.addr.toString(16)}`, file: null, line: null, endLine: null, address: t.addr };
    texts.forEach((s, i) => {
      elements.push({
        id: `${screenId}#${i + 1}`, screenId, kind: 'text', primitive: 'string-table', routine, call: { line: null, args: [] }, geometry: null,
        geometryNote: 'binary only: the position is computed by code that is not decompiled (Ghidra: blocked, B-3); entries are stacked when converted',
        text: s.text, textExpr: null, font: null, colors: { fg: null, bg: null, fgExpr: null, bgExpr: null }, style: {}, assets: [], bound: [], repeated: false, inputs: [],
        confidence: 'inferred', geometryConfidence: 'unknown', mapping: { widget: 'text', confidence: 'inferred', note: 'entry of a name table, taken as a menu / page label' },
        evidence: [{ type: 'binary', address: s.addr, endAddress: s.addr + s.length, note: `"${s.text.slice(0, 32)}"` }, { type: 'binary', address: t.addr + i * 4, endAddress: t.addr + i * 4 + 4, note: 'pointer table entry' }],
      });
    });
    screens.push({ id: screenId, name: `Name table @ 0x${t.addr.toString(16)}: ${texts.slice(0, 3).map((s) => s.text).join(' / ')}`, entityId: tableEntity.get(t.addr) ?? null, routine, inputs: [], bands: [], elements: texts.length, withGeometry: 0, convertible: texts.length, evidence: [{ type: 'binary', address: t.addr, endAddress: t.addr + t.count * 4, note: 'pointer table' }] });
  }
  return finish('binary', world, [], screens, elements, [`${elements.length ? '' : 'No name tables were found. '}Binary only: elements are the entries of name tables (menu / page labels), without geometry, font or colour.`]);
}

// ---------------------------------------------------------------------------------------------
// Canvas mapping (pure plan; @fm1box/canvas builds the widgets in the main process)
// ---------------------------------------------------------------------------------------------

/** One planned canvas widget for an element (built into a real widget by @fm1box/canvas in the main process). */
export interface CanvasItemPlan {
  elementId: string;
  type: 'text' | 'rect' | 'line' | 'ellipse' | 'icon' | 'image' | 'meter' | 'custom';
  name: string;
  x: number; y: number; w: number | null; h: number | null;
  /** Position stacked because the original computes it. */
  placed: boolean;
  props: Record<string, unknown>;
  binding: { prop: string; source: 'state'; ref: string } | null;
  notes: string[];
}

/**
 * Map elements to canvas widget specs: positions from the study (stacked when unknown), colours as `#RRGGBB`,
 * text literal or a state binding for computed text. Elements without an editable equivalent are reported.
 */
export function toCanvasPlan(elements: readonly UiElement[], screen: { width: number; height: number } = { width: 240, height: 240 }): { items: CanvasItemPlan[]; unmapped: Array<{ elementId: string; why: string }> } {
  const items: CanvasItemPlan[] = [];
  const unmapped: Array<{ elementId: string; why: string }> = [];
  let stackY = 4;
  for (const e of elements) {
    const type = e.mapping.widget;
    if (!type) { unmapped.push({ elementId: e.id, why: e.mapping.note }); continue; }
    const notes: string[] = [];
    let x: number, y: number, w = e.geometry?.w ?? null, h = e.geometry?.h ?? null, placed = false;
    if (e.geometry) {
      x = e.geometry.x; y = e.geometry.y;
      if (e.geometry.space === 'band') notes.push('position relative to an off-screen strip (offset not constant)');
    } else {
      x = 4; y = stackY; placed = true;
      notes.push(`position not recovered (${e.geometryNote ?? 'computed'}): stacked`);
    }
    if (placed) stackY = Math.min(screen.height - 12, stackY + (h ?? 12) + 2);
    x = Math.max(0, Math.min(screen.width - 1, x)); y = Math.max(0, Math.min(screen.height - 1, y));
    const props: Record<string, unknown> = {};
    let binding: CanvasItemPlan['binding'] = null;
    const fg = e.colors.fg, bg = e.colors.bg;
    if (type === 'text') {
      props.text = e.text ?? (e.textExpr ? `{${e.textExpr}}` : '…');
      if (fg) props.color = fg;
      if (bg) props.bg = bg;
      if (e.geometry?.align && e.geometry.align !== 'left') props.align = e.geometry.align;
      if (e.textExpr) binding = { prop: 'text', source: 'state', ref: e.textExpr };
      if (e.font) notes.push(`original font ${e.font} is not imported: the canvas default font is used`);
    } else if (type === 'rect') {
      if (e.kind === 'frame') { props.fill = ''; props.stroke = fg ?? '#FFFFFF'; }
      else { if (fg) props.fill = fg; }
      const r = e.style?.radius ?? e.geometry?.r;
      if (e.kind === 'rrect' || r) props.radius = Math.max(0, Math.min(64, r ?? 3));
      if (e.kind === 'keycap') { props.radius = 2; notes.push('keycap glyph of the original is drawn as a rounded rectangle'); }
    } else if (type === 'line') {
      if (fg) props.color = fg;
      if (e.geometry?.rising) props.flip = true;
    } else if (type === 'ellipse') {
      if (e.kind === 'ring') { props.fill = ''; props.stroke = fg ?? '#FFFFFF'; } else if (fg) props.fill = fg;
    } else if (type === 'icon') {
      if (fg) props.color = fg;
      notes.push(`icon ${e.assets.find((a) => a.role === 'id')?.symbol ?? e.call.args.join(', ')} of the original is not imported: a built-in icon stands in`);
    } else if (type === 'image') {
      notes.push(`image data ${e.assets.find((a) => a.role === 'data')?.symbol ?? '(computed)'} is not converted: assign an asset`);
    } else if (type === 'meter') {
      const v = e.bound.find((b) => b.role === 'h' || b.role === 'w' || b.role === 'other');
      if (v) binding = { prop: 'value', source: 'state', ref: v.expr };
    }
    if (!binding && e.bound.length && type !== 'text') notes.push(`computed arguments: ${e.bound.map((b) => `${b.role} = ${b.expr}`).slice(0, 4).join('; ')}`);
    if (e.repeated) notes.push('repeated in a loop in the original: one instance shown');
    items.push({ elementId: e.id, type, name: `${e.primitive}${e.text ? ` "${e.text.slice(0, 20)}"` : ''} @${e.call.line ?? e.routine.name}`, x, y, w, h, placed, props, binding, notes });
  }
  return { items, unmapped };
}
