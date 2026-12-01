/**
 * ELF32 little-endian reader (pure TypeScript). Written for pi32v2 objects and executables
 * (`e_machine` 241, as produced by JieLi's clang 4.0.1 / pi32v2-ld) but it reads any ELF32 LE file.
 *
 * Only the standard ELF32 structures are interpreted (header, section headers, program headers, symbol
 * tables). Nothing vendor-specific is assumed; unknown section types are reported with their numeric type.
 */

/** `e_machine` value of JieLi pi32v2 objects and executables. */
export const EM_PI32V2 = 241;

/**
 * Thrown by `parseElf32` when the input cannot be read. `code` is `not_elf` (bad magic / too short),
 * `unsupported` (not ELF32, big-endian, or wrong machine), `truncated` (a table or section lies outside the file)
 * or `bad_table` (malformed header table or string-table link).
 */
export class ElfError extends Error {
  constructor(readonly code: 'not_elf' | 'unsupported' | 'truncated' | 'bad_table', message: string) {
    super(message);
    this.name = 'ElfError';
  }
}

/** Standard ELF section header types (`sh_type`) used by this reader. */
export const SHT = { NULL: 0, PROGBITS: 1, SYMTAB: 2, STRTAB: 3, RELA: 4, NOBITS: 8, REL: 9 } as const;
/** Standard ELF section header flag bits (`sh_flags`). */
export const SHF = { WRITE: 1, ALLOC: 2, EXECINSTR: 4 } as const;

/**
 * One section header, with its name resolved from the section name table and the common `sh_flags` /
 * `sh_type` bits decoded into booleans. Addresses, offsets and sizes are in bytes as stored in the file.
 */
export interface ElfSection {
  index: number;
  name: string;
  type: number;
  flags: number;
  addr: number;
  /** File offset of the section's bytes (meaningless for NOBITS). */
  offset: number;
  size: number;
  link: number;
  info: number;
  addralign: number;
  entsize: number;
  alloc: boolean;
  write: boolean;
  exec: boolean;
  /** SHT_NOBITS: occupies memory but no bytes in the file (.bss). */
  nobits: boolean;
}

/** Symbol type decoded from the low nibble of `st_info`; values beyond STT_TLS map to `other`. */
export type ElfSymbolType = 'notype' | 'object' | 'func' | 'section' | 'file' | 'common' | 'tls' | 'other';
/** Symbol binding decoded from the high nibble of `st_info`; values beyond STB_WEAK map to `other`. */
export type ElfSymbolBind = 'local' | 'global' | 'weak' | 'other';

/** One entry of a SYMTAB section (the leading null symbol is skipped), with its name resolved. */
export interface ElfSymbol {
  name: string;
  value: number;
  size: number;
  bind: ElfSymbolBind;
  type: ElfSymbolType;
  /** Section header index; 0 = undefined, 0xFFF1 = absolute, 0xFFF2 = common. */
  shndx: number;
  /** Name of the defining section, `*ABS*`, `*COM*` or `*UND*`. */
  section: string;
}

/** One program header (segment) entry, fields as stored in the file (`p_type`, `p_offset`, `p_vaddr`, ...). */
export interface ElfSegment {
  type: number;
  offset: number;
  vaddr: number;
  paddr: number;
  filesz: number;
  memsz: number;
  flags: number;
  align: number;
}

/** A parsed ELF32 little-endian file: header fields plus all sections, segments and symbols. */
export interface ElfFile {
  /** 1 = relocatable, 2 = executable, 3 = shared. */
  type: number;
  machine: number;
  entry: number;
  flags: number;
  sections: ElfSection[];
  segments: ElfSegment[];
  symbols: ElfSymbol[];
  /** The file's bytes (not copied). */
  bytes: Uint8Array;
}

const TYPES: ElfSymbolType[] = ['notype', 'object', 'func', 'section', 'file', 'common', 'tls'];
const BINDS: ElfSymbolBind[] = ['local', 'global', 'weak'];

/** True when `bytes` starts with the `\x7fELF` magic and is at least as long as an ELF32 header (52 bytes). */
export function isElf(bytes: Uint8Array): boolean {
  return bytes.length >= 52 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46;
}

/**
 * Parses an ELF32 little-endian file: header, program headers, section headers and every SYMTAB.
 * Pass `requireMachine` (e.g. `EM_PI32V2`) to reject other architectures. Every table is bounds-checked;
 * failures throw `ElfError` (`not_elf`, `unsupported`, `truncated` or `bad_table`). The result references `bytes`.
 */
export function parseElf32(bytes: Uint8Array, opts: { requireMachine?: number } = {}): ElfFile {
  if (!(bytes instanceof Uint8Array) || !isElf(bytes)) throw new ElfError('not_elf', 'Not an ELF file (bad magic or shorter than an ELF32 header).');
  if (bytes[4] !== 1) throw new ElfError('unsupported', `ELF class ${bytes[4]} is not ELF32.`);
  if (bytes[5] !== 1) throw new ElfError('unsupported', 'Big-endian ELF files are not supported.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number): number => v.getUint16(o, true);
  const u32 = (o: number): number => v.getUint32(o, true);
  const need = (o: number, n: number, what: string): void => {
    if (o < 0 || n < 0 || o + n > bytes.length) throw new ElfError('truncated', `${what} (offset ${o}, ${n} bytes) lies outside the ${bytes.length}-byte file.`);
  };
  const machine = u16(18);
  if (opts.requireMachine !== undefined && machine !== opts.requireMachine) {
    throw new ElfError('unsupported', `ELF machine is ${machine}, expected ${opts.requireMachine}.`);
  }
  const phoff = u32(28), shoff = u32(32), phentsize = u16(42), phnum = u16(44), shentsize = u16(46), shnum = u16(48), shstrndx = u16(50);

  const segments: ElfSegment[] = [];
  if (phnum) {
    if (phentsize < 32) throw new ElfError('bad_table', `Program header entry size ${phentsize} is too small.`);
    need(phoff, phnum * phentsize, 'Program header table');
    for (let i = 0; i < phnum; i++) {
      const o = phoff + i * phentsize;
      segments.push({ type: u32(o), offset: u32(o + 4), vaddr: u32(o + 8), paddr: u32(o + 12), filesz: u32(o + 16), memsz: u32(o + 20), flags: u32(o + 24), align: u32(o + 28) });
    }
  }

  const sections: ElfSection[] = [];
  if (shnum) {
    if (shentsize < 40) throw new ElfError('bad_table', `Section header entry size ${shentsize} is too small.`);
    need(shoff, shnum * shentsize, 'Section header table');
    if (shstrndx >= shnum) throw new ElfError('bad_table', `Section name table index ${shstrndx} is out of range.`);
    const raw: Array<{ nameOff: number } & Omit<ElfSection, 'name' | 'index' | 'alloc' | 'write' | 'exec' | 'nobits'>> = [];
    for (let i = 0; i < shnum; i++) {
      const o = shoff + i * shentsize;
      raw.push({ nameOff: u32(o), type: u32(o + 4), flags: u32(o + 8), addr: u32(o + 12), offset: u32(o + 16), size: u32(o + 20), link: u32(o + 24), info: u32(o + 28), addralign: u32(o + 32), entsize: u32(o + 36) });
    }
    const str = raw[shstrndx];
    need(str.offset, str.size, 'Section name table');
    for (let i = 0; i < shnum; i++) {
      const r = raw[i];
      if (r.type !== SHT.NOBITS && r.type !== SHT.NULL) need(r.offset, r.size, `Section ${i}`);
      const { nameOff, ...rest } = r;
      sections.push({
        index: i, name: cstring(bytes, str.offset + nameOff, str.offset + str.size), ...rest,
        alloc: (r.flags & SHF.ALLOC) !== 0, write: (r.flags & SHF.WRITE) !== 0, exec: (r.flags & SHF.EXECINSTR) !== 0, nobits: r.type === SHT.NOBITS,
      });
    }
  }

  const symbols: ElfSymbol[] = [];
  for (const s of sections) {
    if (s.type !== SHT.SYMTAB) continue;
    const strtab = sections[s.link];
    if (!strtab) throw new ElfError('bad_table', `Symbol table ${s.name} links to a missing string table.`);
    const ent = s.entsize || 16;
    for (let o = s.offset + ent; o + 16 <= s.offset + s.size; o += ent) { // entry 0 is the null symbol
      const info = bytes[o + 12];
      const shndx = u16(o + 14);
      symbols.push({
        name: cstring(bytes, strtab.offset + u32(o), strtab.offset + strtab.size),
        value: u32(o + 4), size: u32(o + 8),
        bind: BINDS[info >> 4] ?? 'other', type: TYPES[info & 15] ?? 'other', shndx,
        section: shndx === 0 ? '*UND*' : shndx === 0xfff1 ? '*ABS*' : shndx === 0xfff2 ? '*COM*' : sections[shndx]?.name ?? `#${shndx}`,
      });
    }
  }
  return { type: u16(16), machine, entry: u32(24), flags: u32(36), sections, segments, symbols, bytes };
}

function cstring(b: Uint8Array, from: number, limit: number): string {
  let s = '';
  for (let i = from; i < limit && i < b.length && b[i] !== 0; i++) s += String.fromCharCode(b[i]);
  return s;
}

/** First section with this exact name, or `undefined`. */
export function elfSection(elf: ElfFile, name: string): ElfSection | undefined {
  return elf.sections.find((s) => s.name === name);
}

/** Bytes of a section as stored in the file (empty for NOBITS or a missing section). */
export function elfSectionData(elf: ElfFile, name: string): Uint8Array {
  const s = elfSection(elf, name);
  if (!s || s.nobits || s.type === SHT.NULL) return new Uint8Array(0);
  return elf.bytes.subarray(s.offset, s.offset + s.size);
}

/** First defined symbol with this name (globals before locals). */
export function elfSymbol(elf: ElfFile, name: string): ElfSymbol | undefined {
  let local: ElfSymbol | undefined;
  for (const s of elf.symbols) {
    if (s.name !== name || s.shndx === 0) continue;
    if (s.bind !== 'local') return s;
    local ??= s;
  }
  return local;
}

/** One allocated section in an `elfSizes` report: name, load address, size in bytes and its classification. */
export interface ElfSizeRow { name: string; addr: number; size: number; kind: 'code' | 'rodata' | 'data' | 'bss' | 'other'; nobits: boolean }
/** Size breakdown of an ELF's allocated sections, as returned by `elfSizes`. All values are in bytes. */
export interface ElfSizes {
  sections: ElfSizeRow[];
  /** Allocated bytes present in the file (what must be stored in flash, before any packing). */
  loadBytes: number;
  /** Allocated NOBITS bytes (zero-initialised RAM). */
  bssBytes: number;
  /** Allocated writable bytes with file content (initialised RAM, also stored in flash). */
  dataBytes: number;
  /** Allocated read-only bytes (code + constants). */
  textBytes: number;
}

/** Sizes of every allocated section, the same quantities `size -A` prints. */
export function elfSizes(elf: ElfFile): ElfSizes {
  const out: ElfSizes = { sections: [], loadBytes: 0, bssBytes: 0, dataBytes: 0, textBytes: 0 };
  for (const s of elf.sections) {
    if (!s.alloc || s.size === 0) continue;
    const kind: ElfSizeRow['kind'] = s.nobits ? 'bss' : s.exec ? 'code' : s.write ? 'data' : 'rodata';
    out.sections.push({ name: s.name, addr: s.addr, size: s.size, kind, nobits: s.nobits });
    if (s.nobits) out.bssBytes += s.size;
    else {
      out.loadBytes += s.size;
      if (s.write && !s.exec) out.dataBytes += s.size; else out.textBytes += s.size;
    }
  }
  return out;
}

/** Symbols with a size, largest first (functions and objects only). */
export function elfLargestSymbols(elf: ElfFile, limit = 50): ElfSymbol[] {
  return elf.symbols.filter((s) => s.size > 0 && (s.type === 'func' || s.type === 'object') && s.shndx !== 0)
    .sort((a, b) => b.size - a.size || a.name.localeCompare(b.name)).slice(0, limit);
}
