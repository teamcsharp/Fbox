/**
 * Source-tree analysis (pure TypeScript): file inventory with language and role, include graph, declaration index,
 * name-based call graph, build-system facts, licence headers and vendored components.
 *
 * Incremental by construction: everything read from one file's text is a `FileFacts` record keyed by the file's
 * content hash (`FactStore`). A re-analysis scans only files whose hash is not in the store; graphs and indexes
 * are rebuilt from the per-file facts, which is cheap.
 */
import { CSCAN_VERSION, evalConstExpr, scanC, sizeofFields, sizeofType } from './cscan.ts';
import type { CFunction, CGlobal, CMacro, CScanResult, CType, ConstEnv } from './cscan.ts';
import type { SourceStats } from './model.ts';

/** Version of the per-file source facts; part of the fact-cache key. */
export const SOURCE_FACTS_VERSION = `s3.c${CSCAN_VERSION}`;

// ---------------------------------------------------------------------------------------------
// Hashing (pure; used for cache keys, not for integrity)
// ---------------------------------------------------------------------------------------------

/** 64-bit FNV-1a over UTF-16 code units, as 16 hex digits. */
export function hashText(...parts: string[]): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++) {
      const c = p.charCodeAt(i);
      h1 = Math.imul(h1 ^ (c & 0xff), 0x01000193);
      h1 = Math.imul(h1 ^ (c >>> 8), 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995);
      h2 ^= h2 >>> 13;
    }
    h1 = Math.imul(h1 ^ 0x1f, 0x01000193);
    h2 = Math.imul(h2 ^ 0x2f, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------------
// Inventory: language and role
// ---------------------------------------------------------------------------------------------

/** Language of a file, by extension. */
export type Language = 'c' | 'c-header' | 'cpp' | 'cpp-header' | 'c-include' | 'asm' | 'linker-script' | 'python' | 'javascript' | 'typescript' | 'shell' | 'powershell' | 'batch' | 'csharp' | 'rust'
  | 'make' | 'cmake' | 'json' | 'toml' | 'yaml' | 'markdown' | 'text' | 'html' | 'css' | 'firmware-package' | 'binary' | 'image' | 'audio' | 'font' | 'archive' | 'other';

/** Role of a file in the tree (app, engine, ui, driver, test, …). */
export type FileRole = 'app' | 'engine' | 'ui' | 'driver' | 'platform' | 'loader' | 'third-party' | 'host-sim' | 'web' | 'test' | 'tool' | 'build' | 'doc' | 'licence' | 'asset' | 'firmware-image' | 'generated' | 'config' | 'other';

const EXT_LANG: Record<string, Language> = {
  c: 'c', h: 'c-header', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp-header', hh: 'cpp-header', hxx: 'cpp-header', inc: 'c-include', inl: 'c-include',
  s: 'asm', asm: 'asm', ld: 'linker-script', lds: 'linker-script', in: 'other', py: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript',
  sh: 'shell', bash: 'shell', ps1: 'powershell', bat: 'batch', cmd: 'batch', cs: 'csharp', rs: 'rust', mk: 'make', cmake: 'cmake', json: 'json', toml: 'toml', yml: 'yaml', yaml: 'yaml',
  md: 'markdown', markdown: 'markdown', txt: 'text', rst: 'text', html: 'html', htm: 'html', css: 'css', fwsc: 'firmware-package', ufw: 'firmware-package',
  bin: 'binary', boot: 'binary', a: 'binary', o: 'binary', elf: 'binary', wasm: 'binary', exe: 'binary', dll: 'binary', so: 'binary', syx: 'binary', dat: 'binary', img: 'binary', lib: 'binary',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', bmp: 'image', svg: 'image', ico: 'image', webp: 'image', ppm: 'image',
  wav: 'audio', mp3: 'audio', ogg: 'audio', flac: 'audio', aif: 'audio', aiff: 'audio', ttf: 'font', otf: 'font', woff: 'font', woff2: 'font', bdf: 'font', pcf: 'font',
  zip: 'archive', gz: 'archive', tgz: 'archive', '7z': 'archive', xz: 'archive', pdf: 'binary',
};
const TEXT_LANGS = new Set<Language>(['c', 'c-header', 'cpp', 'cpp-header', 'c-include', 'asm', 'linker-script', 'python', 'javascript', 'typescript', 'shell', 'powershell', 'batch', 'csharp', 'rust', 'make', 'cmake', 'json', 'toml', 'yaml', 'markdown', 'text', 'html', 'css', 'other']);
/** Languages the C scanner reads. */
export const C_FAMILY = new Set<Language>(['c', 'c-header', 'cpp', 'cpp-header', 'c-include']);

/** Language of a path, by extension. */
export function languageOf(path: string): Language {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const lower = base.toLowerCase();
  if (lower === 'makefile' || lower === 'gnumakefile' || lower.endsWith('.mk')) return 'make';
  if (lower === 'cmakelists.txt') return 'cmake';
  if (lower.endsWith('.ld.in') || lower.endsWith('.ld.s')) return 'linker-script';
  if (/^(license|licence|copying|notice|credits|authors)(\.|$)/.test(lower)) return 'text';
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return 'other';
  const ext = lower.slice(dot + 1);
  if (ext === 's' || ext === 'S') return 'asm';
  return EXT_LANG[ext] ?? 'other';
}
/** True for languages whose files are read as text. */
export const isTextLanguage = (l: Language): boolean => TEXT_LANGS.has(l);

/** Role of a file, from its path and language. */
export function roleOf(path: string, lang: Language): FileRole {
  const p = '/' + path.toLowerCase();
  const base = p.slice(p.lastIndexOf('/') + 1);
  if (/^(license|licence|copying|notice)(\.|$|-)/.test(base) || p.includes('/licenses/') || base === 'licensing.md' || base === 'third_party.md' || base === 'credits.md') return 'licence';
  if (lang === 'firmware-package') return 'firmware-image';
  if (/\/(third_party|third-party|thirdparty|vendor|external|extern|deps|contrib)\//.test(p)) return 'third-party';
  if (/\/(tests?|testing|spec|unittest)\//.test(p) || /(^|[_\-.])tests?[_\-.]/.test(base) || /_test\.[a-z]+$/.test(base)) return 'test';
  if (lang === 'markdown' || /\/(docs?|documentation|wiki|notes)\//.test(p)) return 'doc';
  if (lang === 'make' || lang === 'cmake' || lang === 'linker-script' || /^(build|compile|configure|flash|pack(age)?|release)[\w.-]*\.(sh|bat|ps1|py|mjs|js|cs)$/.test(base) || base === 'fm1.toml' || base === 'manifest.json') return 'build';
  if (/\/(tools?|scripts?|utils?|ci|\.github)\//.test(p)) return 'tool';
  if (/\/(web|site|www|editor|installer|pages)\//.test(p)) return 'web';
  if (/\/(host|sim|simulator|emu|emulator|desktop)\//.test(p) || /(^|[_\-])(host|sim)[_\-.]/.test(base)) return 'host-sim';
  if (lang === 'image' || lang === 'audio' || lang === 'font' || /\/(assets?|resources?|res|fonts?|images?|samples?|media)\//.test(p)) return 'asset';
  if (/\/(gen|generated|autogen)\//.test(p)) return 'generated';
  if (/\/(loader|boot|bootloader|uboot|m-bootloader|ota)\//.test(p) || /^(ota|boot|loader|recovery|bootguard)[\w-]*\.[chs]$/.test(base)) return 'loader';
  if (/\/(hal|bsp|board|boards|chip|device|drivers?|cpu|soc|periph|platform)\//.test(p)) return 'driver';
  if (lang === 'binary' || lang === 'archive') return 'other';
  if (lang === 'json' || lang === 'toml' || lang === 'yaml') return 'config';
  if (!C_FAMILY.has(lang) && lang !== 'asm') return lang === 'python' || lang === 'javascript' || lang === 'shell' || lang === 'powershell' ? 'tool' : 'other';
  if (/\/(engines?|synth|dsp|voices?|audio)\//.test(p) || /^(eng_|dsp_|osc|synth|voice|fx|filter|reverb|delay|chorus|drum|fm[0-9]?_|dx7|sound|mixer|master|audio)/.test(base)) return 'engine';
  if (/^(ui|screen|gfx|lcd|draw|menu|page|view|display|font|icons?|panel|editor)([_\-.]|$)/.test(base) || /\/(ui|gui|screens?)\//.test(p)) return /^(lcd|panel)/.test(base) ? 'driver' : 'ui';
  if (/^(platform|plat|usb|midi_uart|timer|flash|storage_hw|uart|spi|i2s|gpio|adc)/.test(base)) return 'platform';
  return 'app';
}

// ---------------------------------------------------------------------------------------------
// Per-file facts
// ---------------------------------------------------------------------------------------------

/** Facts from a build file (Makefile, CMake, linker script, fm1.toml). */
export interface BuildFacts {
  kind: 'make' | 'cmake' | 'script' | 'linker-script' | 'manifest';
  flags: string[];
  defines: string[];
  toolchains: string[];
  linkerScripts: string[];
  sources: string[];
  outputs: string[];
  memory: Array<{ name: string; origin: string; length: string; originValue: number | null; lengthValue: number | null; line: number }>;
  entry: string | null;
  sections: string[];
}

/** Cached facts of one file (scan result, licence header, build facts). */
export interface FileFacts {
  v: string;
  lines: number;
  spdx: string | null;
  licenseHint: string | null;
  copyright: string | null;
  scan: CScanResult | null;
  build: BuildFacts | null;
}

/** Storage of per-file facts keyed by content hash. */
export interface FactStore {
  get(hash: string): FileFacts | undefined;
  set(hash: string, facts: FileFacts): void;
}
/** In-memory fact store. */
export class MemoryFactStore implements FactStore {
  readonly map = new Map<string, FileFacts>();
  get(hash: string): FileFacts | undefined { const f = this.map.get(hash); return f && f.v === SOURCE_FACTS_VERSION ? f : undefined; }
  set(hash: string, facts: FileFacts): void { this.map.set(hash, facts); }
}

const SPDX_RE = /SPDX-License-Identifier:\s*([^\n\r*]+?)\s*(?:\*\/)?\s*$/m;
const LICENCE_HINTS: Array<[RegExp, string]> = [
  [/GNU (Lesser|Library) General Public License|LGPL/i, 'LGPL (text)'],
  [/GNU Affero General Public License/i, 'AGPL (text)'],
  [/GNU General Public License|GPLv?[23]|\bGPL\b/i, 'GPL (text)'],
  [/Mozilla Public License|MPL-?2/i, 'MPL-2.0 (text)'],
  [/Apache License|Apache-2\.0/i, 'Apache-2.0 (text)'],
  [/Permission is hereby granted, free of charge|MIT License/i, 'MIT (text)'],
  [/Redistribution and use in source and binary forms/i, 'BSD-style (text)'],
  [/SIL Open Font License|OFL-1\.1/i, 'OFL-1.1 (text)'],
  [/public domain|Unlicense|CC0/i, 'public-domain-style (text)'],
  [/all rights reserved/i, 'all rights reserved (text)'],
];

/** SPDX tag, licence hint and copyright line from the head of a file. */
export function licenceHeader(text: string): { spdx: string | null; licenseHint: string | null; copyright: string | null } {
  const head = text.slice(0, 3000);
  const m = SPDX_RE.exec(head);
  const spdx = m ? m[1]!.trim().replace(/\s+/g, ' ') : null;
  let licenseHint: string | null = null;
  if (!spdx) for (const [re, label] of LICENCE_HINTS) if (re.test(head.slice(0, 1800))) { licenseHint = label; break; }
  const c = /(?:Copyright|\(c\)|©)\s*(?:\(c\)|©)?\s*([^\n\r]{3,100})/i.exec(head);
  return { spdx, licenseHint, copyright: c ? c[1]!.replace(/\*\/\s*$/, '').trim() : null };
}

const FLAG_RE = /(?<![\w-])-(?:target[ =][\w.-]+|m(?:cpu|arch|fpu|float-abi|tune)=[\w.+-]+|m[a-z][\w-]*|O[0-3sgz]|f[a-z][\w-]*(?:=[\w.-]+)?|std=[\w+:]+|W[a-z][\w=-]*|nostdlib|nostdinc|nostartfiles|static|g[0-3]?|cl-[\w-]+)(?![\w])/g;
const DEFINE_RE = /(?<![\w-])-D\s?([A-Za-z_][A-Za-z0-9_]*(?:=[^\s"',)\]]+)?)/g;
const TOOLCHAIN_RE = /\b(pi32v2[\w-]*|clang(?:\+\+)?|gcc|g\+\+|emcc|em\+\+|zig|arm-none-eabi-[a-z+]+|llvm-objcopy|objcopy|lto-wrapper|ld\.lld|wasm-ld|wasi-sdk|cc)\b/g;

/** Build facts of one build file, or null when it is not one. */
export function buildFacts(path: string, text: string, lang: Language): BuildFacts | null {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const kind: BuildFacts['kind'] | null = lang === 'make' ? 'make' : lang === 'cmake' ? 'cmake' : lang === 'linker-script' ? 'linker-script'
    : (base === 'fm1.toml' || base === 'manifest.json') ? 'manifest'
    : (/^(build|compile|configure|pack(age)?|release|flash)[\w.-]*\.(sh|bat|ps1|py|mjs|js|cs)$/.test(base) ? 'script' : null);
  if (!kind) return null;
  const uniq = (xs: Iterable<string>, cap = 80): string[] => [...new Set(xs)].slice(0, cap);
  const b: BuildFacts = { kind, flags: [], defines: [], toolchains: [], linkerScripts: [], sources: [], outputs: [], memory: [], entry: null, sections: [] };
  if (kind === 'linker-script') {
    const lines = text.split('\n');
    const env = new Map<string, number>();
    for (const l of lines) { const m = /^\s*([A-Za-z_][\w]*)\s*=\s*([^;]+);/.exec(l); if (m) { const v = evalConstExpr(m[2]!.replace(/\b(\d+)[kK]\b/g, '($1*1024)').replace(/\b(\d+)[mM]\b/g, '($1*1048576)'), (n) => env.get(n) ?? null); if (v !== null) env.set(m[1]!, v); } }
    const num = (s: string): number | null => evalConstExpr(s.replace(/\b(\d+)[kK]\b/g, '($1*1024)').replace(/\b(\d+)[mM]\b/g, '($1*1048576)'), (n) => env.get(n) ?? null);
    lines.forEach((l, i) => {
      const m = /^\s*([\w.]+)\s*(?:\([^)]*\))?\s*:\s*(?:ORIGIN|org|o)\s*=\s*([^,]+),\s*(?:LENGTH|len|l)\s*=\s*(.+?)\s*$/i.exec(l);
      if (m) b.memory.push({ name: m[1]!, origin: m[2]!.trim(), length: m[3]!.trim(), originValue: num(m[2]!), lengthValue: num(m[3]!), line: i + 1 });
      const e = /^\s*ENTRY\s*\(\s*([\w.]+)\s*\)/.exec(l);
      if (e) b.entry = e[1]!;
      const s = /^\s*(\.[A-Za-z_][\w.]*)\s*(?:\([^)]*\))?\s*(?:0x[0-9a-fA-F]+\s*)?:/.exec(l);
      if (s) b.sections.push(s[1]!);
    });
    b.sections = uniq(b.sections, 60);
    return b;
  }
  b.flags = uniq(text.match(FLAG_RE) ?? [], 60);
  b.defines = uniq([...text.matchAll(DEFINE_RE)].map((m) => m[1]!), 80);
  b.toolchains = uniq(text.match(TOOLCHAIN_RE) ?? [], 20);
  b.linkerScripts = uniq([...text.matchAll(/[\w./${}()\\-]+\.ld(?:\.in)?\b/g)].map((m) => m[0]), 12);
  b.sources = uniq([...text.matchAll(/[\w./${}()*\\-]+\.(?:c|cc|cpp|S|s)\b(?!\w)/g)].map((m) => m[0]).filter((s) => !s.startsWith('.')), 400);
  b.outputs = uniq([...text.matchAll(/[\w./${}()\\-]+\.(?:fwsc|elf|bin|wasm|ufw|map|hex)\b/g)].map((m) => m[0]), 30);
  return b;
}

/** All facts of one file. */
export function fileFacts(path: string, text: string, lang: Language): FileFacts {
  const lic = licenceHeader(text);
  let lines = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++;
  return {
    v: SOURCE_FACTS_VERSION, lines, ...lic,
    scan: C_FAMILY.has(lang) ? scanC(text) : null,
    build: buildFacts(path, text, lang),
  };
}

// ---------------------------------------------------------------------------------------------
// Tree model
// ---------------------------------------------------------------------------------------------

/** One file of a tree to analyse. */
export interface SourceFileInput {
  /** Path relative to the tree root, forward slashes. */
  path: string;
  bytes: number;
  /** Content hash (any stable digest). */
  hash: string;
  /** Lazily read text; only called for text files whose facts are not cached. */
  read(): string;
}

/** Inventory record of one file. */
export interface FileRecord {
  path: string;
  bytes: number;
  hash: string;
  lines: number;
  language: Language;
  role: FileRole;
  spdx: string | null;
  licenseHint: string | null;
  copyright: string | null;
  /** Vendored third-party component this file belongs to, when recognised. */
  component: string | null;
  /** Indices of files this one includes (resolved inside the tree). */
  includes: number[];
  /** Include targets that are not in the tree (system / SDK / absent submodule). */
  externalIncludes: string[];
  /** Quoted (local) include targets that did not resolve: usually an absent submodule or generated file. */
  missingLocalIncludes: string[];
  functions: number;
  scanned: boolean;
}

/** A function definition in the tree-level model, with resolved callees. */
export interface FnRecord {
  id: number;
  name: string;
  file: number;
  line: number;
  endLine: number;
  signature: string;
  isStatic: boolean;
  /** Head or body needed guessing (macro-wrapped, K&R, conditional alternative). */
  approximate: boolean;
  /** Resolved callee function ids (deduplicated, in first-call order). */
  callees: number[];
  /** Callee names that resolve to several definitions: every candidate is linked, the edge is approximate. */
  ambiguous: string[];
  /** Function-like macros invoked (the macro body may call further functions the graph does not see). */
  macros: string[];
  /** Names called that have no definition in the tree (libc, closed libraries, absent submodules). */
  external: string[];
  indirectCalls: number;
  /** Named somewhere as a value (table entry, argument): a possible indirect-call target. */
  addressTaken: boolean;
  attrs: string[];
}

/** A symbol of the tree (function, prototype, macro, type, global, enum constant). */
export interface SymbolRecord { name: string; kind: 'function' | 'prototype' | 'macro' | 'struct' | 'union' | 'enum' | 'typedef' | 'class' | 'global' | 'enum-const'; file: number; line: number; endLine: number; detail?: string }

/** A global variable with its computed size when the scanner can compute it. */
export interface GlobalRecord { name: string; file: number; line: number; endLine: number; type: string; dims: string[]; sizeBytes: number | null; isConst: boolean; isStatic: boolean; section: string | null; initCount: number | null; numericTable: boolean }

/** A vendored third-party component recognised in the tree. */
export interface ComponentRecord { name: string; licence: string | null; files: number; paths: string[]; evidence: string }

/** Build facts of the whole tree. */
export interface BuildSummary {
  files: Array<{ path: string; kind: BuildFacts['kind'] }>;
  flags: string[];
  defines: string[];
  toolchains: string[];
  linkerScripts: string[];
  memory: Array<BuildFacts['memory'][number] & { file: string }>;
  entry: string | null;
  sections: string[];
  /** Source paths named by build files (verbatim, may contain variables). */
  sourceList: string[];
  outputs: string[];
}

/** The persisted source model of an analysis. */
export interface SourceModel {
  files: FileRecord[];
  functions: FnRecord[];
  symbols: SymbolRecord[];
  globals: GlobalRecord[];
  components: ComponentRecord[];
  licenceFiles: string[];
  build: BuildSummary;
  stats: SourceStats;
  /** Dominant SPDX expression across source files, or null. */
  dominantLicence: string | null;
  /** Files scanned in this run (cache misses), by path. */
  scannedPaths: string[];
}

/** Everything the semantic extractors need in memory (not persisted as such). */
export interface SourceContext {
  model: SourceModel;
  facts: Array<FileFacts | null>;
  fnByName: Map<string, number[]>;
  consts: Map<string, number>;
  macrosByName: Map<string, Array<{ file: number; macro: CMacro }>>;
  typesByName: Map<string, Array<{ file: number; type: CType }>>;
  fileIndex: Map<string, number>;
  /** Transitive include closure per file (file indices, excluding itself). */
  closure(file: number): number[];
  readText(file: number): string;
}

const KNOWN_COMPONENTS: Array<{ re: RegExp; name: string; licence: string | null }> = [
  { re: /(^|\/)(ff|ffconf|diskio|ffsystem|ffunicode)\.[ch]$/, name: 'FatFs', licence: 'BSD-1-Clause-style (FatFs)' },
  { re: /(^|\/)(lzma|Lzma|LzmaDec|Lz[A-Z])[\w]*\.[ch]$/, name: 'LZMA SDK', licence: 'public domain (LZMA SDK)' },
  { re: /(^|\/)uECC[\w]*\.[ch]$/i, name: 'micro-ecc', licence: 'BSD-2-Clause' },
  { re: /(^|\/)(sbc|oi_)[\w]*\.[ch]$/, name: 'SBC codec', licence: 'Apache-2.0 (AOSP SBC)' },
  { re: /(^|\/)emu2149\.[ch]$/, name: 'emu2149', licence: 'MIT' },
  { re: /(^|\/)(dx7|fm6)[\w]*\.[ch]$/, name: 'MSFA / Dexed-derived FM core', licence: 'Apache-2.0 origin' },
  { re: /(^|\/)(tusb|tinyusb)[\w]*\.[ch]$/, name: 'TinyUSB', licence: 'MIT' },
  { re: /(^|\/)(snes_spc|SPC_DSP|adpcm_dsp)[\w]*\.[ch]$/, name: 'snes_spc-derived DSP', licence: 'LGPL-2.1-or-later' },
  { re: /(^|\/)(terminus|ter-)[\w-]*\.(bdf|h|c)$/i, name: 'Terminus font', licence: 'OFL-1.1' },
];

function componentOf(path: string): { name: string; licence: string | null; evidence: string } | null {
  const m = /(^|\/)(third_party|third-party|thirdparty|vendor|external|deps)\/([^/]+)/.exec(path);
  if (m) return { name: m[3]!, licence: null, evidence: `path under ${m[2]}/` };
  for (const k of KNOWN_COMPONENTS) if (k.re.test(path)) return { name: k.name, licence: k.licence, evidence: `file name matches ${k.name}` };
  return null;
}

/** Options of {@link analyzeSourceTree}. */
export interface AnalyzeSourceOptions {
  store?: FactStore;
  onProgress?: (done: number, total: number, path: string) => void;
  /** Checked between files; return true to stop (throws `cancelled`). */
  cancelled?: () => boolean;
  /** Text files larger than this are inventoried but not scanned. Default 3 MiB. */
  maxScanBytes?: number;
}

/** Inventory, scan (incremental by content hash), include graph and name-based call graph of a source tree. */
export function analyzeSourceTree(inputs: readonly SourceFileInput[], opts: AnalyzeSourceOptions = {}): SourceContext {
  const store = opts.store ?? new MemoryFactStore();
  const maxScan = opts.maxScanBytes ?? 3 * 1024 * 1024;
  const sorted = [...inputs].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const files: FileRecord[] = [];
  const facts: Array<FileFacts | null> = [];
  const fileIndex = new Map<string, number>();
  const scannedPaths: string[] = [];
  let reused = 0;

  sorted.forEach((inp, idx) => {
    if (opts.cancelled?.()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    const language = languageOf(inp.path);
    const role = roleOf(inp.path, language);
    let f: FileFacts | null = null;
    let scanned = false;
    if (isTextLanguage(language) && inp.bytes <= maxScan) {
      f = store.get(inp.hash) ?? null;
      // facts are content-addressed; build facts also depend on the file name, so re-derive them when the cached record came from another name
      if (f && !!f.build !== !!buildKindOf(inp.path, language)) f = null;
      if (!f) {
        let txt = '';
        try { txt = inp.read(); } catch { txt = ''; }
        f = fileFacts(inp.path, txt, language);
        store.set(inp.hash, f);
        scanned = true;
        scannedPaths.push(inp.path);
      } else reused++;
    }
    const comp = role === 'third-party' || C_FAMILY.has(language) || language === 'font' ? componentOf(inp.path) : null;
    files.push({
      path: inp.path, bytes: inp.bytes, hash: inp.hash, lines: f?.lines ?? 0, language, role: comp && role !== 'licence' ? (role === 'test' ? role : 'third-party') : role,
      spdx: f?.spdx ?? null, licenseHint: f?.licenseHint ?? null, copyright: f?.copyright ?? null, component: comp?.name ?? null,
      includes: [], externalIncludes: [], missingLocalIncludes: [], functions: f?.scan?.functions.length ?? 0, scanned,
    });
    facts.push(f);
    fileIndex.set(inp.path, idx);
    opts.onProgress?.(idx + 1, sorted.length, inp.path);
  });

  // ---- include graph ------------------------------------------------------------------------
  const byBase = new Map<string, number[]>();
  files.forEach((f, i) => { const b = f.path.slice(f.path.lastIndexOf('/') + 1); (byBase.get(b) ?? byBase.set(b, []).get(b)!).push(i); });
  const norm = (p: string): string => {
    const out: string[] = [];
    for (const seg of p.split('/')) { if (seg === '..') out.pop(); else if (seg !== '.' && seg !== '') out.push(seg); }
    return out.join('/');
  };
  let includeEdges = 0;
  files.forEach((f, i) => {
    const sc = facts[i]?.scan;
    if (!sc) return;
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
    const seen = new Set<number>();
    for (const inc of sc.includes) {
      let hit = -1;
      if (!inc.system) { const rel = fileIndex.get(norm((dir ? dir + '/' : '') + inc.target)); if (rel !== undefined) hit = rel; }
      if (hit < 0) {
        const tail = norm(inc.target);
        const cands = (byBase.get(tail.slice(tail.lastIndexOf('/') + 1)) ?? []).filter((k) => files[k]!.path === tail || files[k]!.path.endsWith('/' + tail));
        if (cands.length === 1) hit = cands[0]!;
        else if (cands.length > 1) {
          // nearest by shared directory prefix
          let best = -1, bestLen = -1;
          for (const k of cands) { let n = 0; const a = files[k]!.path, b = f.path; while (n < a.length && n < b.length && a[n] === b[n]) n++; if (n > bestLen) { bestLen = n; best = k; } }
          hit = best;
        }
      }
      if (hit >= 0 && hit !== i) { if (!seen.has(hit)) { seen.add(hit); f.includes.push(hit); includeEdges++; } }
      else if (hit < 0 && !f.externalIncludes.includes(inc.target)) { f.externalIncludes.push(inc.target); if (!inc.system) f.missingLocalIncludes.push(inc.target); }
    }
  });
  const closureMemo = new Map<number, number[]>();
  const closure = (file: number): number[] => {
    const hit = closureMemo.get(file);
    if (hit) return hit;
    const seen = new Set<number>([file]);
    const stack = [...files[file]!.includes];
    while (stack.length) { const k = stack.pop()!; if (seen.has(k)) continue; seen.add(k); for (const n of files[k]!.includes) if (!seen.has(n)) stack.push(n); }
    seen.delete(file);
    const out = [...seen].sort((a, b) => a - b);
    closureMemo.set(file, out);
    return out;
  };

  // ---- declarations -------------------------------------------------------------------------
  const functions: FnRecord[] = [];
  const fnFacts: CFunction[] = [];
  const fnByName = new Map<string, number[]>();
  const symbols: SymbolRecord[] = [];
  const macrosByName = new Map<string, Array<{ file: number; macro: CMacro }>>();
  const typesByName = new Map<string, Array<{ file: number; type: CType }>>();
  const consts = new Map<string, number>();
  const conflicting = new Set<string>();
  const setConst = (name: string, v: number | null): void => {
    if (v === null || conflicting.has(name)) return;
    const old = consts.get(name);
    if (old !== undefined && old !== v) { consts.delete(name); conflicting.add(name); return; }
    consts.set(name, v);
  };
  const globalsRaw: Array<{ file: number; g: CGlobal }> = [];
  let prototypes = 0, typeCount = 0, macroCount = 0, approximateFunctions = 0;
  files.forEach((f, i) => {
    const sc = facts[i]?.scan;
    if (!sc) return;
    for (const fn of sc.functions) {
      const id = functions.length;
      functions.push({ id, name: fn.name, file: i, line: fn.line, endLine: fn.endLine, signature: fn.signature, isStatic: fn.isStatic, approximate: fn.approximate, callees: [], ambiguous: [], macros: [], external: [], indirectCalls: fn.indirectCalls, addressTaken: false, attrs: fn.attrs });
      fnFacts.push(fn);
      (fnByName.get(fn.name) ?? fnByName.set(fn.name, []).get(fn.name)!).push(id);
      symbols.push({ name: fn.name, kind: 'function', file: i, line: fn.line, endLine: fn.endLine, detail: fn.signature });
      if (fn.approximate) approximateFunctions++;
    }
    for (const p of sc.prototypes) { prototypes++; symbols.push({ name: p.name, kind: 'prototype', file: i, line: p.line, endLine: p.line, detail: p.signature }); }
    for (const m of sc.macros) {
      macroCount++;
      (macrosByName.get(m.name) ?? macrosByName.set(m.name, []).get(m.name)!).push({ file: i, macro: m });
      symbols.push({ name: m.name, kind: 'macro', file: i, line: m.line, endLine: m.line, detail: (m.params ? `(${m.params.join(', ')}) ` : '') + m.body.slice(0, 80) });
      if (!m.params) setConst(m.name, m.value);
    }
    for (const t of sc.types) {
      typeCount++;
      (typesByName.get(t.name) ?? typesByName.set(t.name, []).get(t.name)!).push({ file: i, type: t });
      symbols.push({ name: t.name, kind: t.kind, file: i, line: t.line, endLine: t.endLine, detail: t.alias ?? (t.fields ? `${t.fields.length} fields` : t.members ? `${t.members.length} members` : undefined) });
      if (t.members) for (const m of t.members) { setConst(m.name, m.value); symbols.push({ name: m.name, kind: 'enum-const', file: i, line: m.line, endLine: m.line, detail: m.value === null ? t.name : `${t.name} = ${m.value}` }); }
    }
    for (const g of sc.globals) globalsRaw.push({ file: i, g });
  });
  // second chance for macros whose value needs constants from other files
  const env: ConstEnv = (n) => consts.get(n) ?? null;
  for (const [name, defs] of macrosByName) {
    if (consts.has(name) || conflicting.has(name)) continue;
    for (const d of defs) if (!d.macro.params && d.macro.body && d.macro.value === null) { const v = evalConstExpr(d.macro.body, env, 1); if (v !== null) { setConst(name, v); break; } }
  }

  // ---- sizes --------------------------------------------------------------------------------
  const sizeMemo = new Map<string, number | null>();
  const structSize = (name: string): number | null => {
    if (sizeMemo.has(name)) return sizeMemo.get(name)!;
    sizeMemo.set(name, null);
    let out: number | null = null;
    for (const d of typesByName.get(name) ?? []) {
      const t = d.type;
      if (t.kind === 'enum') { out = 4; break; }
      if (t.kind === 'typedef' && t.alias) {
        const al = t.alias.replace(/\(fn ptr\)/, '*');
        const dm = /^(.*?)((?:\[[^\]]*\])+)$/.exec(al);
        let s = sizeofType(dm ? dm[1]! : al, structSize);
        if (s !== null && dm) for (const x of dm[2]!.matchAll(/\[([^\]]*)\]/g)) { const v = evalConstExpr(x[1]!, env); s = v === null || s === null ? null : s * v; }
        if (s !== null) { out = s; break; }
        continue;
      }
      if (t.fields) { const s = sizeofFields(t.kind === 'union' ? 'union' : 'struct', t.fields, env, structSize); if (s !== null) { out = s; break; } }
    }
    sizeMemo.set(name, out);
    return out;
  };
  const globals: GlobalRecord[] = globalsRaw.map(({ file, g }) => {
    let size: number | null = null;
    if (!g.isExtern) {
      const anon = /^(struct|union) \{…\}/.test(g.type);
      const base = anon ? structSize(`<anonymous ${g.type.split(' ')[0]} of ${g.name}>`) : sizeofType(g.type, structSize);
      if (base !== null) {
        size = base;
        for (const d of g.dims) {
          const v = d === '' ? g.init?.count ?? null : evalConstExpr(d, env);
          if (v === null) { size = null; break; }
          size *= v;
        }
      }
    }
    symbols.push({ name: g.name, kind: 'global', file, line: g.line, endLine: g.endLine, detail: `${g.type}${g.dims.map((d) => `[${d}]`).join('')}${size !== null ? ` — ${size} bytes` : ''}` });
    return { name: g.name, file, line: g.line, endLine: g.endLine, type: g.type, dims: g.dims, sizeBytes: size, isConst: g.isConst, isStatic: g.isStatic, section: g.section, initCount: g.init?.count ?? null, numericTable: !!g.init?.numeric && (g.init.count ?? 0) >= 4 };
  });

  // ---- call graph (by name) -----------------------------------------------------------------
  let callEdges = 0, unresolvedCalls = 0;
  const taken = new Set<string>();
  for (const { g } of globalsRaw) if (g.init) for (const r of g.init.refs) if (fnByName.has(r)) taken.add(r);
  functions.forEach((fr, id) => {
    const fn = fnFacts[id]!;
    for (const r of fn.refs) if (fnByName.has(r)) taken.add(r);
    const seen = new Set<number>(), seenName = new Set<string>();
    const reach = new Set<number>([fr.file, ...closure(fr.file)]);
    for (const c of fn.calls) {
      if (seenName.has(c.name)) continue;
      seenName.add(c.name);
      const defs = fnByName.get(c.name);
      if (defs && defs.length) {
        let cands = defs.filter((d) => functions[d]!.file === fr.file);
        if (!cands.length) cands = defs.filter((d) => !functions[d]!.isStatic || reach.has(functions[d]!.file));
        if (!cands.length) cands = defs;
        if (cands.length > 1) { const near = cands.filter((d) => reach.has(functions[d]!.file)); if (near.length) cands = near; }
        if (cands.length > 1) fr.ambiguous.push(c.name);
        for (const d of cands.slice(0, 6)) if (!seen.has(d) && d !== id) { seen.add(d); fr.callees.push(d); callEdges++; }
        continue;
      }
      const mac = macrosByName.get(c.name);
      if (mac && mac.some((m) => m.macro.params)) { if (fr.macros.length < 40) fr.macros.push(c.name); continue; }
      unresolvedCalls++;
      if (fr.external.length < 60) fr.external.push(c.name);
    }
  });
  for (const fr of functions) if (taken.has(fr.name)) fr.addressTaken = true;

  // ---- licences, components, build ----------------------------------------------------------
  const spdxCount: Record<string, number> = {};
  let withoutHeader = 0, sourceFiles = 0, bytes = 0, lines = 0;
  const byRole: Record<string, number> = {}, byLanguage: Record<string, number> = {};
  const comps = new Map<string, ComponentRecord>();
  const licenceFiles: string[] = [];
  for (const f of files) {
    bytes += f.bytes; lines += f.lines;
    byRole[f.role] = (byRole[f.role] ?? 0) + 1;
    byLanguage[f.language] = (byLanguage[f.language] ?? 0) + 1;
    if (f.role === 'licence') licenceFiles.push(f.path);
    if (C_FAMILY.has(f.language) || f.language === 'asm') {
      sourceFiles++;
      if (f.spdx) spdxCount[f.spdx] = (spdxCount[f.spdx] ?? 0) + 1;
      else if (!f.licenseHint) withoutHeader++;
    }
    if (f.component) {
      const info = componentOf(f.path)!;
      const c = comps.get(f.component) ?? { name: f.component, licence: info.licence, files: 0, paths: [], evidence: info.evidence };
      c.files++;
      if (c.paths.length < 8) c.paths.push(f.path);
      if (f.spdx && (!c.licence || !c.licence.includes(f.spdx))) c.licence = c.licence ? `${c.licence}; file header: ${f.spdx}` : f.spdx;
      comps.set(f.component, c);
    }
  }
  const dominant = Object.entries(spdxCount).sort((a, b) => b[1] - a[1])[0];
  const build: BuildSummary = { files: [], flags: [], defines: [], toolchains: [], linkerScripts: [], memory: [], entry: null, sections: [], sourceList: [], outputs: [] };
  const push = (dst: string[], src: string[], cap: number): void => { for (const s of src) if (dst.length < cap && !dst.includes(s)) dst.push(s); };
  files.forEach((f, i) => {
    const b = facts[i]?.build;
    if (!b) return;
    build.files.push({ path: f.path, kind: b.kind });
    push(build.flags, b.flags, 80); push(build.defines, b.defines, 120); push(build.toolchains, b.toolchains, 20);
    push(build.linkerScripts, b.linkerScripts, 12); push(build.sourceList, b.sources, 600); push(build.outputs, b.outputs, 40); push(build.sections, b.sections, 80);
    for (const m of b.memory) build.memory.push({ ...m, file: f.path });
    if (b.entry && !build.entry) build.entry = b.entry;
  });

  const stats: SourceStats = {
    files: files.length, sourceFiles, bytes, lines, functions: functions.length, prototypes, types: typeCount, macros: macroCount, globals: globals.length,
    includeEdges, callEdges, unresolvedCalls, approximateFunctions, scanned: scannedPaths.length, reused, byRole, byLanguage, spdx: spdxCount, filesWithoutLicenceHeader: withoutHeader,
  };
  const model: SourceModel = {
    files, functions, symbols, globals, components: [...comps.values()].sort((a, b) => b.files - a.files), licenceFiles, build, stats,
    dominantLicence: dominant ? dominant[0] : null, scannedPaths,
  };
  const textCache = new Map<number, string>();
  return {
    model, facts, fnByName, consts, macrosByName, typesByName, fileIndex, closure,
    readText: (file: number): string => {
      let t = textCache.get(file);
      if (t === undefined) { try { t = sorted[file]!.read(); } catch { t = ''; } if (textCache.size > 40) textCache.clear(); textCache.set(file, t); }
      return t;
    },
  };
}

function buildKindOf(path: string, lang: Language): boolean {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return lang === 'make' || lang === 'cmake' || lang === 'linker-script' || base === 'fm1.toml' || base === 'manifest.json' || /^(build|compile|configure|pack(age)?|release|flash)[\w.-]*\.(sh|bat|ps1|py|mjs|js|cs)$/.test(base);
}

// ---------------------------------------------------------------------------------------------
// Queries over a (persisted) model
// ---------------------------------------------------------------------------------------------

/** Functions that call function `fnId` (name-based edges). */
export function callersOf(model: SourceModel, fnId: number): number[] {
  const out: number[] = [];
  for (const f of model.functions) if (f.callees.includes(fnId)) out.push(f.id);
  return out;
}

/** Function definitions with a given name. */
export function findFunctions(model: SourceModel, name: string): FnRecord[] {
  return model.functions.filter((f) => f.name === name);
}

/** Why a call list may be incomplete or over-inclusive, as short reasons (empty = nothing known to defeat it). */
export function callGraphCaveats(fn: FnRecord): string[] {
  const out: string[] = [];
  if (fn.indirectCalls) out.push(`${fn.indirectCalls} call(s) through pointers or struct members are not resolved`);
  if (fn.macros.length) out.push(`invokes function-like macros (${fn.macros.slice(0, 5).join(', ')}) whose bodies are not expanded`);
  if (fn.ambiguous.length) out.push(`${fn.ambiguous.length} callee name(s) have several definitions (${fn.ambiguous.slice(0, 4).join(', ')})`);
  if (fn.approximate) out.push('the definition itself was recognised approximately');
  if (fn.addressTaken) out.push('its address is taken: it may also be called indirectly');
  return out;
}
