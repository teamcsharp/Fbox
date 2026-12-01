/**
 * Linker map parser and size attribution (pure TypeScript).
 *
 * Reads the map written by GNU ld (`-Map=file`; JieLi's pi32v2-ld is GNU ld 2.26) and by LLVM's ld.lld
 * (`-Map`, the columnar "VMA LMA Size Align Out In Symbol" format) and attributes every byte to an output
 * section, an object file, a symbol and a budget category. Feeds the budget engine and the deployment
 * explorer; nothing here needs a host tool.
 */
import { elfSizes, type ElfFile } from './elf';

/** One MEMORY region of the link map ("Memory Configuration"): name, origin, length in bytes, attribute letters. */
export interface MapMemoryRegion { name: string; origin: number; length: number; attrs: string }

/** A symbol the map lists inside an input section, with its address. */
export interface MapSymbol { name: string; address: number }

/** One input section placed into an output section (from an object or an archive member), with its address, size and listed symbols. */
export interface MapInput {
  /** Input section name (`.text.foo`, `*fill*`, `COMMON`). */
  name: string;
  address: number;
  size: number;
  /** Object as written by the linker: `build/a.o` or `lib/libx.a(member.o)`; empty for fill. */
  file: string;
  /** Archive path when the object is an archive member. */
  archive: string | null;
  /** Object file name (the member name for archives). */
  object: string;
  symbols: MapSymbol[];
}

/** One output section of the link map: address, size, load address when it differs (data copied from flash), and its input sections. */
export interface MapOutput {
  name: string;
  address: number;
  size: number;
  loadAddress: number | null;
  inputs: MapInput[];
}

/** A parsed GNU ld (or ld.lld) link map: memory regions, output sections with inputs and symbols, discarded sections and symbol assignments. */
export interface LinkMap {
  format: 'gnu-ld' | 'lld';
  memory: MapMemoryRegion[];
  sections: MapOutput[];
  discarded: Array<{ name: string; size: number; file: string }>;
  /** Linker-script assignments (`_stack_top = 0x...`, `_MALLOC_SIZE = ...`). */
  assignments: Array<{ name: string; value: number }>;
}

/** The text is not a link map this parser understands; thrown by parseLinkMap(). */
export class LinkMapError extends Error {
  constructor(message: string) { super(message); this.name = 'LinkMapError'; }
}

const hex = (s: string): number => parseInt(s, 16);

function splitFile(file: string): { archive: string | null; object: string } {
  const m = /^(.*)\(([^()]+)\)$/.exec(file);
  if (m) return { archive: m[1].replace(/\\/g, '/'), object: m[2] };
  return { archive: null, object: file.replace(/\\/g, '/') };
}

/** Parse the `-Map=` output of GNU ld (pi32v2-ld 2.26) or ld.lld into sections, inputs, symbols, memory regions and assignments. Throws LinkMapError for other text. */
export function parseLinkMap(text: string): LinkMap {
  if (/^\s*VMA\s+LMA\s+Size\s+Align\s+Out\s+In\s+Symbol/m.test(text)) return parseLld(text);
  if (!/Linker script and memory map/.test(text)) throw new LinkMapError('Not a GNU ld or ld.lld link map (no "Linker script and memory map" section and no VMA/LMA header).');
  return parseGnu(text);
}

function parseGnu(text: string): LinkMap {
  const map: LinkMap = { format: 'gnu-ld', memory: [], sections: [], discarded: [], assignments: [] };
  const lines = text.split(/\r?\n/);
  let mode: 'head' | 'discarded' | 'memory' | 'map' = 'head';
  let out: MapOutput | null = null;
  let input: MapInput | null = null;
  let pendingName: { name: string; level: 0 | 1 } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('Discarded input sections')) { mode = 'discarded'; pendingName = null; continue; }
    if (line.startsWith('Memory Configuration')) { mode = 'memory'; pendingName = null; continue; }
    if (line.startsWith('Linker script and memory map')) { mode = 'map'; pendingName = null; continue; }
    if (mode === 'memory') {
      const m = /^(\S+)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s*(\S*)$/i.exec(line);
      if (m && m[1] !== '*default*') map.memory.push({ name: m[1], origin: hex(m[2]), length: hex(m[3]), attrs: m[4] });
      continue;
    }
    if (mode === 'discarded') {
      let m = /^ (\S+)\s+0x[0-9a-f]+\s+0x([0-9a-f]+)\s+(.+)$/i.exec(line);
      if (m) { map.discarded.push({ name: m[1], size: hex(m[2]), file: m[3].trim() }); pendingName = null; continue; }
      m = /^ (\S+)$/.exec(line);
      if (m) { pendingName = { name: m[1], level: 1 }; continue; }
      m = /^\s+0x[0-9a-f]+\s+0x([0-9a-f]+)\s+(.+)$/i.exec(line);
      if (m && pendingName) { map.discarded.push({ name: pendingName.name, size: hex(m[1]), file: m[2].trim() }); pendingName = null; }
      continue;
    }
    if (mode !== 'map' || !line.trim()) continue;
    if (/^(LOAD|OUTPUT|START GROUP|END GROUP)\b/.test(line)) { out = null; input = null; continue; }

    // Continuation of a name that was alone on its line.
    if (pendingName) {
      const m = /^\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)(?:\s+(.*))?$/i.exec(line);
      const p = pendingName;
      pendingName = null;
      if (m) {
        if (p.level === 0) {
          const la = /load address 0x([0-9a-f]+)/i.exec(m[3] ?? '');
          out = { name: p.name, address: hex(m[1]), size: hex(m[2]), loadAddress: la ? hex(la[1]) : null, inputs: [] };
          map.sections.push(out);
          input = null;
        } else if (out) {
          const file = (m[3] ?? '').trim();
          input = { name: p.name, address: hex(m[1]), size: hex(m[2]), file, ...splitFile(file), symbols: [] };
          out.inputs.push(input);
        }
        continue;
      }
    }
    // Output section at column 0.
    let m = /^([^\s*][^\s]*)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)(?:\s+load address 0x([0-9a-f]+))?\s*$/i.exec(line);
    if (m) {
      out = { name: m[1], address: hex(m[2]), size: hex(m[3]), loadAddress: m[4] ? hex(m[4]) : null, inputs: [] };
      map.sections.push(out);
      input = null;
      continue;
    }
    m = /^([^\s*][^\s]*)$/.exec(line);
    if (m) { pendingName = { name: m[1], level: 0 }; continue; }
    // Fill.
    m = /^ \*fill\*\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)/i.exec(line);
    if (m) {
      if (out) out.inputs.push({ name: '*fill*', address: hex(m[1]), size: hex(m[2]), file: '', archive: null, object: '*fill*', symbols: [] });
      input = null;
      continue;
    }
    // Input section on one line.
    m = /^ ([^\s*(][^\s]*)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s+(\S.*)$/i.exec(line);
    if (m) {
      if (out) {
        const file = m[4].trim();
        input = { name: m[1], address: hex(m[2]), size: hex(m[3]), file, ...splitFile(file), symbols: [] };
        out.inputs.push(input);
      }
      continue;
    }
    m = /^ ([^\s*(][^\s]*)$/.exec(line);
    if (m) { pendingName = { name: m[1], level: 1 }; continue; }
    // Symbol or assignment: deep indentation, address, text.
    m = /^\s{8,}0x([0-9a-f]+)\s+(.+)$/i.exec(line);
    if (m) {
      const rest = m[2].trim();
      const asg = /^(?:PROVIDE\s*\(\s*)?([A-Za-z_.$][\w.$]*)\s*=/.exec(rest);
      if (asg) { if (asg[1] !== '.') map.assignments.push({ name: asg[1], value: hex(m[1]) }); }
      else if (/^[A-Za-z_.$][\w.$@]*$/.test(rest) && input) input.symbols.push({ name: rest, address: hex(m[1]) });
      continue;
    }
    // ` *(.text*)` pattern lines and anything else are ignored.
  }
  return map;
}

/** ld.lld: `VMA LMA Size Align Out In Symbol`, nesting by column. */
function parseLld(text: string): LinkMap {
  const map: LinkMap = { format: 'lld', memory: [], sections: [], discarded: [], assignments: [] };
  let out: MapOutput | null = null;
  let input: MapInput | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([0-9a-f]+)\s+([0-9a-f]+)\s+([0-9a-f]+)\s+(\d+)\s(\s*)(.*)$/i.exec(line);
    if (!m) continue;
    const vma = hex(m[1]), lma = hex(m[2]), size = hex(m[3]);
    const depth = Math.floor(m[5].length / 8);
    const rest = m[6].trim();
    if (depth === 0) {
      if (/^[A-Za-z_.$][\w.$]*\s*=|^\. =|^PROVIDE/.test(rest)) { const a = /([A-Za-z_.$][\w.$]*)\s*=/.exec(rest); if (a && a[1] !== '.') map.assignments.push({ name: a[1], value: vma }); continue; }
      out = { name: rest, address: vma, size, loadAddress: lma !== vma ? lma : null, inputs: [] };
      map.sections.push(out);
      input = null;
    } else if (depth === 1 && out) {
      const f = /^(.*):\(([^)]+)\)$/.exec(rest);
      if (f) {
        input = { name: f[2], address: vma, size, file: f[1], ...splitFile(f[1]), symbols: [] };
        out.inputs.push(input);
      } else if (/^[A-Za-z_.$][\w.$]*\s*=|^\. =/.test(rest)) {
        const a = /([A-Za-z_.$][\w.$]*)\s*=/.exec(rest);
        if (a && a[1] !== '.') map.assignments.push({ name: a[1], value: vma });
      }
    } else if (depth >= 2 && input) {
      input.symbols.push({ name: rest, address: vma });
    }
  }
  return map;
}

// ---------------------------------------------------------------------------------------------
// Attribution
// ---------------------------------------------------------------------------------------------

/** What a byte of the firmware is for; the budget groups flash and RAM by these. */
export type SizeCategory = 'app-code' | 'app-rodata' | 'engine-lib' | 'libc' | 'runtime-lib' | 'platform' | 'graphics' | 'fonts' | 'dsp-tables' | 'data' | 'bss' | 'fill' | 'other';

/** Human-readable label of each size category (also the key used in budget.recordBuild). */
export const CATEGORY_LABEL: Record<SizeCategory, string> = {
  'app-code': 'Application code', 'app-rodata': 'Application constants', 'engine-lib': 'Engine library (closed)', libc: 'C library',
  'runtime-lib': 'Compiler runtime', platform: 'Platform / board support', graphics: 'Graphics assets', fonts: 'Fonts',
  'dsp-tables': 'DSP tables', data: 'Initialised data (.data)', bss: 'Zero-initialised RAM (.bss)', fill: 'Alignment fill', other: 'Other',
};

/** Rule assigning a category: every given pattern (object path, input section name, symbol name) must match. */
export interface CategoryRule { category: SizeCategory; object?: RegExp; section?: RegExp; symbol?: RegExp }

/** Evaluated in order; the first rule whose given patterns all match wins. Callers may prepend project rules. */
export const DEFAULT_CATEGORY_RULES: CategoryRule[] = [
  { category: 'fill', section: /^\*fill\*$/ },
  { category: 'engine-lib', object: /libfm1_engine\.a|fm1_engine|engine_startup/ },
  { category: 'libc', object: /(^|\/)libc\.a|(^|\/)libm\.a|lib_a-/ },
  { category: 'runtime-lib', object: /compiler_rt|libgcc|clang_rt/ },
  { category: 'fonts', symbol: /font|glyph/i },
  { category: 'fonts', section: /font|glyph/i },
  { category: 'graphics', section: /\.rodata.*(image|bitmap|sprite|icon|logo|asset|gfx_res|screen_ops|dl_)/i },
  { category: 'graphics', symbol: /(image|bitmap|sprite|icon|logo|asset)s?(_|$)|_img$|_bmp$/i },
  { category: 'dsp-tables', section: /\.rodata.*(sine|sin_|wave|lut|table|_tab|coef|exp2|window|kernel)/i },
  { category: 'dsp-tables', symbol: /(sine|sin|cos|wave|exp2?|log2?|tanh|pitch|freq|coef|window)_?(table|tab|lut)|_lut$|wavetable/i },
  { category: 'platform', object: /crt0|fm1_vec|fm1_isr|startup|fm1box_hal|(^|\/)(usb|ota|libc|lcd|plat)[^/]*\.o/ },
];

/** Flash and RAM bytes attributed to one key (category, object or section). */
export interface SizeRow { key: string; flash: number; ram: number; category?: SizeCategory }
/** One symbol with its size, where it lives (section, object), its category and whether it occupies flash or RAM. */
export interface SymbolRow { name: string; size: number; address: number; section: string; object: string; category: SizeCategory; region: 'flash' | 'ram' }

/** Every byte of a link attributed by category, object, section and symbol, plus memory-region use and stack / heap ranges. */
export interface SizeBreakdown {
  /** Bytes stored in flash (code, constants, initial values of .data) and bytes of RAM occupied (.data + .bss + RAM-resident code). */
  totals: { flash: number; ram: number };
  byCategory: Array<SizeRow & { category: SizeCategory; label: string }>;
  byObject: SizeRow[];
  bySection: Array<SizeRow & { address: number; loadAddress: number | null; kind: 'flash' | 'ram-loaded' | 'ram-zero' }>;
  /** Largest first. Sizes come from ELF symbols when an ELF is given, otherwise from the map (one symbol per -ffunction-sections input, or address gaps). */
  bySymbol: SymbolRow[];
  /** Stack / heap / pool symbols from linker assignments, with a size when a matching pair exists. */
  stackHeap: Array<{ name: string; value: number; bytes: number | null }>;
  memory: Array<MapMemoryRegion & { used: number; free: number }>;
}

function isFlashRegion(r: MapMemoryRegion): boolean {
  return /xip|rom|flash/i.test(r.name) || (r.origin >= 0x02000000 && r.origin < 0x03000000) || (!!r.attrs && !r.attrs.includes('w') && r.attrs.includes('x'));
}

function categorise(inp: MapInput, out: MapOutput, zero: boolean, ram: boolean, rules: CategoryRule[], symbolName?: string): SizeCategory {
  const sym = symbolName ?? inp.symbols[0]?.name ?? inp.name.replace(/^\.(text|rodata|data|bss)\./, '');
  for (const r of rules) {
    if (r.object && !r.object.test(inp.archive ? `${inp.archive}(${inp.object})` : inp.object)) continue;
    if (r.section && !r.section.test(inp.name)) continue;
    if (r.symbol && !r.symbol.test(sym)) continue;
    return r.category;
  }
  if (zero) return 'bss';
  if (ram && !/text/.test(out.name)) return 'data';
  if (/^\.rodata|^\.srodata|\.rodata\./.test(inp.name)) return 'app-rodata';
  if (/^\.text|^\.ram_text|code/.test(inp.name) || /text|code/.test(out.name)) return 'app-code';
  return 'other';
}

/** Attribute every byte of a link map to categories, objects, sections and symbols. With the ELF, NOBITS sections and exact symbol sizes come from it and data inputs are split per symbol (so tables in one .rodata are categorised one by one); without it, sizes come from the map alone. */
export function sizeBreakdown(map: LinkMap, opts: { elf?: ElfFile; rules?: CategoryRule[]; maxSymbols?: number } = {}): SizeBreakdown {
  const rules = [...(opts.rules ?? []), ...DEFAULT_CATEGORY_RULES];
  const nobits = new Map<string, boolean>();
  const alloc = new Set<string>();
  if (opts.elf) for (const s of elfSizes(opts.elf).sections) { nobits.set(s.name, s.nobits); alloc.add(s.name); }
  const regionOf = (addr: number): MapMemoryRegion | undefined => map.memory.find((r) => addr >= r.origin && addr < r.origin + r.length);
  const cat = new Map<SizeCategory, SizeRow>();
  const obj = new Map<string, SizeRow>();
  const bySection: SizeBreakdown['bySection'] = [];
  const symbols: SymbolRow[] = [];
  const used = new Map<string, number>();
  const totals = { flash: 0, ram: 0 };
  const elfSyms = new Map<number, Array<{ name: string; size: number }>>();
  if (opts.elf) {
    for (const s of opts.elf.symbols) {
      if (s.size === 0 || (s.type !== 'func' && s.type !== 'object')) continue;
      const list = elfSyms.get(s.value) ?? [];
      list.push({ name: s.name, size: s.size });
      elfSyms.set(s.value, list);
    }
  }
  for (const out of map.sections) {
    if (out.size === 0) continue;
    if (opts.elf && !alloc.has(out.name)) continue; // debug / comment sections are not in the image
    if (!opts.elf && /^\.(debug|comment|note|symtab|strtab|shstrtab|stab|ARM\.attributes)/.test(out.name)) continue;
    const region = regionOf(out.address);
    const inFlash = region ? isFlashRegion(region) : out.address >= 0x02000000 && out.address < 0x03000000;
    const zero = nobits.has(out.name) ? nobits.get(out.name)! : /bss|pool|noinit|COMMON/i.test(out.name);
    const flash = zero ? 0 : out.size;                // stored bytes (XIP code, or the load image of RAM sections)
    const ram = inFlash ? 0 : out.size;
    totals.flash += flash;
    totals.ram += ram;
    if (region) used.set(region.name, (used.get(region.name) ?? 0) + out.size);
    if (!inFlash && !zero && out.loadAddress !== null) {
      const lr = regionOf(out.loadAddress);
      if (lr && lr !== region) used.set(lr.name, (used.get(lr.name) ?? 0) + out.size);
    }
    bySection.push({ key: out.name, flash, ram, address: out.address, loadAddress: out.loadAddress, kind: inFlash ? 'flash' : zero ? 'ram-zero' : 'ram-loaded' });
    let accounted = 0;
    const addCat = (c: SizeCategory, bytes: number): void => {
      if (bytes <= 0) return;
      const cr = cat.get(c) ?? { key: c, flash: 0, ram: 0 };
      cr.flash += zero ? 0 : bytes; cr.ram += inFlash ? 0 : bytes; cat.set(c, cr);
    };
    for (const inp of out.inputs) {
      if (inp.size === 0) continue;
      accounted += inp.size;
      const c = categorise(inp, out, zero, !inFlash, rules);
      const f = zero ? 0 : inp.size, r = inFlash ? 0 : inp.size;
      const oname = inp.name === '*fill*' ? '*fill*' : inp.archive ? `${inp.archive.split('/').pop()}(${inp.object})` : inp.object;
      const or = obj.get(oname) ?? { key: oname, flash: 0, ram: 0, category: c };
      or.flash += f; or.ram += r; obj.set(oname, or);
      if (inp.name === '*fill*') { addCat(c, inp.size); continue; }
      // Symbols inside this input: from the ELF when given (exact sizes, statics included), else from the map (address gaps).
      const region2: 'flash' | 'ram' = inFlash ? 'flash' : 'ram';
      const end = inp.address + inp.size;
      let pieces: Array<{ name: string; size: number; address: number }> = [];
      if (opts.elf) {
        for (let a = inp.address; a < end; a++) {
          const list = elfSyms.get(a);
          if (list) for (const s of list) pieces.push({ name: s.name, size: s.size, address: a });
        }
      }
      if (pieces.length === 0) {
        if (inp.symbols.length <= 1) {
          pieces = [{ name: inp.symbols[0]?.name ?? inp.name.replace(/^\.(text|rodata|data|bss|sdata|sbss|ram_text)\./, ''), size: inp.size, address: inp.address }];
        } else {
          const sorted = [...inp.symbols].sort((x, y) => x.address - y.address);
          for (let k = 0; k < sorted.length; k++) {
            const e = k + 1 < sorted.length ? sorted[k + 1].address : end;
            if (e > sorted[k].address) pieces.push({ name: sorted[k].name, size: e - sorted[k].address, address: sorted[k].address });
          }
        }
      }
      // Data inputs (one .rodata/.data/.bss per object without -fdata-sections) hold unrelated tables: categorise each
      // symbol on its own and give the rest (padding, unnamed literals) the input's category. Code stays whole.
      const isCode = /^\.(text|ram_text|init|fini|vector)|code/.test(inp.name) || (/^\.(text|ram_text)$/.test(out.name) && !/data|bss|COMMON/.test(inp.name) && !/^\.?s?rodata/.test(inp.name));
      let attributed = 0;
      let lastEnd = inp.address;
      for (const p of [...pieces].sort((x, y) => x.address - y.address || y.size - x.size)) {
        const pc = isCode ? c : categorise(inp, out, zero, !inFlash, rules, p.name);
        symbols.push({ name: p.name, size: p.size, address: p.address, section: out.name, object: oname, category: pc, region: region2 });
        if (isCode) continue;
        const from = Math.max(p.address, lastEnd), to = Math.min(p.address + p.size, end);
        if (to > from) { addCat(pc, to - from); attributed += to - from; lastEnd = to; }
      }
      addCat(c, inp.size - attributed);
    }
    if (accounted < out.size) {
      const c: SizeCategory = zero ? 'bss' : 'other';
      const rest = out.size - accounted;
      const cr = cat.get(c) ?? { key: c, flash: 0, ram: 0 };
      cr.flash += zero ? 0 : rest; cr.ram += inFlash ? 0 : rest; cat.set(c, cr);
    }
  }
  const order = (a: SizeRow, b: SizeRow): number => b.flash + b.ram - (a.flash + a.ram) || a.key.localeCompare(b.key);
  // stack / heap symbols
  const asg = new Map(map.assignments.map((a) => [a.name, a.value]));
  const stackHeap: SizeBreakdown['stackHeap'] = [];
  for (const a of map.assignments) {
    if (!/stack|heap|malloc|pool/i.test(a.name)) continue;
    let bytes: number | null = null;
    const lo = /^(.*?)(_top|_end)$/.exec(a.name);
    if (lo) {
      const start = asg.get(lo[1] + '_lo') ?? asg.get(lo[1] + '_start') ?? asg.get(lo[1] + '_begin');
      if (start !== undefined && a.value >= start) bytes = a.value - start;
    }
    if (/_SIZE$|_size$/.test(a.name)) bytes = a.value;
    stackHeap.push({ name: a.name, value: a.value, bytes });
  }
  return {
    totals,
    byCategory: [...cat.values()].sort(order).map((r) => ({ ...r, category: r.key as SizeCategory, label: CATEGORY_LABEL[r.key as SizeCategory] })),
    byObject: [...obj.values()].sort(order),
    bySection: bySection.sort((a, b) => a.address - b.address),
    bySymbol: symbols.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name)).slice(0, opts.maxSymbols ?? 5000),
    stackHeap,
    memory: map.memory.map((r) => ({ ...r, used: used.get(r.name) ?? 0, free: r.length - (used.get(r.name) ?? 0) })),
  };
}
