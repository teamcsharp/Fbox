/**
 * pi32v2 disassembler binding (pure: only the standard WebAssembly API).
 *
 * Wraps `fm1box_anatomy.wasm` (system/native/fm1box-anatomy; built by scripts/build-anatomy.mjs). The module
 * decodes bytes — it never executes firmware code. If a decode traps (a panic inside the upstream decoder),
 * the offset is recorded, the module is re-instantiated and the sweep continues after it.
 */

/** Control-flow class of a decoded pi32v2 instruction (from the WASM module's sweep table). */
export const InsnKind = {
  Invalid: 0, Plain: 1, Call: 2, CallIndirect: 3, Jump: 4, JumpIndirect: 5, Cond: 6, Return: 7, PushRets: 8, Const: 9,
  IfBlock: 10, Rep: 11, Trap: 12, Table: 13, PopPc: 14, Fpu: 15, IrqReturn: 16, Load: 17, Store: 18,
} as const;
/** Names of the {@link InsnKind} values, by index. */
export const INSN_KIND_NAMES = ['invalid', 'plain', 'call', 'call-indirect', 'jump', 'jump-indirect', 'cond-branch', 'return', 'push-rets', 'const', 'if-block', 'rep', 'trap', 'table-branch', 'pop-pc', 'fpu', 'irq-return', 'load', 'store'] as const;

/** Class index the module uses for internal pseudo-instructions. */
export const CLASS_INTERNAL = 0xffff;
/** ABI version of fm1box_anatomy.wasm this binding expects. */
export const ANATOMY_WASM_ABI = 1;

/** One instruction class of the pi32v2 ISA table (fm1-isa). */
export interface IsaClass { index: number; name: string; syntax: string; group: string; len: number; slots: number }

/** One 8-byte record per even offset: len, kind, class (u16), operand (u32). */
export class SweepTable {
  private dv: DataView;
  readonly base: number;
  readonly length: number;
  readonly rec: Uint8Array;
  readonly traps: number[];
  constructor(base: number, length: number, rec: Uint8Array, traps: number[] = []) {
    this.base = base; this.length = length; this.rec = rec; this.traps = traps;
    this.dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  }
  /** Instruction length at byte offset `off` (0 = undecodable or odd / out of range). */
  len(off: number): number { return off & 1 || off < 0 || off >= this.length ? 0 : this.rec[(off >> 1) * 8]!; }
  kind(off: number): number { return this.rec[(off >> 1) * 8 + 1]!; }
  cls(off: number): number { return this.dv.getUint16((off >> 1) * 8 + 2, true); }
  operand(off: number): number { return this.dv.getUint32((off >> 1) * 8 + 4, true); }
  get offsets(): number { return this.rec.length / 8; }
}

/** One line of a disassembly listing. */
export interface ListingLine {
  offset: number;
  address: number;
  /** 0 for an undecodable word (shown as data). */
  length: number;
  /** Operands were filled from solver-verified slots; false = the class template is shown as is. */
  filled: boolean;
  kind: number;
  text: string;
  /** The emulator's micro-op for this word (`T target`, `L r d base off w`, …), when it has one. */
  micro: string;
  bytes: string;
}

interface Exports {
  memory: WebAssembly.Memory;
  anat_abi(): number;
  anat_alloc(n: number): number;
  anat_free(p: number, n: number): void;
  anat_class_count(): number;
  anat_class_name(i: number, out: number, cap: number): number;
  anat_sweep(code: number, len: number, base: number, from: number, to: number, out: number, cap: number): number;
  anat_listing(code: number, len: number, base: number, from: number, max: number, out: number, cap: number): number;
}

/** Raised when the WASM module is missing, has another ABI, or traps. */
export class DisassemblerError extends Error {
  readonly code: 'wasm_invalid' | 'abi_mismatch' | 'no_image';
  constructor(code: 'wasm_invalid' | 'abi_mismatch' | 'no_image', message: string) { super(message); this.code = code; this.name = 'DisassemblerError'; }
}

/** Binding of fm1box_anatomy.wasm: load an image, sweep it, list instructions. */
export class Disassembler {
  private x!: Exports;
  private codePtr = 0;
  private codeLen = 0;
  private code: Uint8Array | null = null;
  private base = 0;
  private classes: IsaClass[] | null = null;
  private readonly module: WebAssembly.Module;
  /** Number of times the module trapped and was re-instantiated. */
  traps = 0;

  constructor(wasm: Uint8Array | WebAssembly.Module) {
    try {
      this.module = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm as unknown as BufferSource);
    } catch (err) {
      throw new DisassemblerError('wasm_invalid', `fm1box_anatomy.wasm could not be compiled: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.instantiate();
    const abi = this.x.anat_abi();
    if (abi !== ANATOMY_WASM_ABI) throw new DisassemblerError('abi_mismatch', `fm1box_anatomy.wasm has ABI ${abi}; this build expects ${ANATOMY_WASM_ABI}. Rebuild it with scripts/build-anatomy.mjs.`);
  }

  private instantiate(): void {
    const imports: Record<string, Record<string, unknown>> = {};
    for (const imp of WebAssembly.Module.imports(this.module)) {
      // the vendored core declares a host hook for its JIT; nothing here ever calls it
      if (imp.kind === 'function') (imports[imp.module] ??= {})[imp.name] = () => 0;
    }
    this.x = new WebAssembly.Instance(this.module, imports as WebAssembly.Imports).exports as unknown as Exports;
    this.codePtr = 0;
    if (this.code) this.put(this.code);
  }

  private put(code: Uint8Array): void {
    this.codePtr = this.x.anat_alloc(code.length);
    new Uint8Array(this.x.memory.buffer, this.codePtr, code.length).set(code);
    this.codeLen = code.length;
  }

  /** Load a code image; `base` is the CPU address of its first byte. */
  load(code: Uint8Array, base: number): void {
    if (this.codePtr) this.x.anat_free(this.codePtr, this.codeLen);
    this.code = code;
    this.base = base >>> 0;
    this.put(code);
  }

  /** Change the CPU address of the loaded image's first byte (e.g. to list a block at its RAM run address). */
  rebase(base: number): void { this.base = base >>> 0; }

  get imageLength(): number { return this.codeLen; }
  get imageBase(): number { return this.base; }

  isaClasses(): IsaClass[] {
    if (this.classes) return this.classes;
    const n = this.x.anat_class_count();
    const cap = 512, p = this.x.anat_alloc(cap);
    const dec = new TextDecoder();
    const out: IsaClass[] = [];
    for (let i = 0; i < n; i++) {
      const len = this.x.anat_class_name(i, p, cap);
      const [name, syntax, group, l, slots] = dec.decode(new Uint8Array(this.x.memory.buffer, p, len)).split('\t');
      out.push({ index: i, name: name ?? '', syntax: syntax ?? '', group: group ?? '', len: Number(l) || 0, slots: Number(slots) || 0 });
    }
    this.x.anat_free(p, cap);
    this.classes = out;
    return out;
  }

  /** Decode the instruction that would start at every even offset of the loaded image. */
  sweep(onProgress?: (fraction: number) => void): SweepTable {
    if (!this.code) throw new DisassemblerError('no_image', 'No code image is loaded.');
    const len = this.codeLen;
    const total = Math.ceil(len / 2);
    const rec = new Uint8Array(total * 8);
    const traps: number[] = [];
    const CHUNK = 1 << 16;
    let from = 0;
    while (from < len) {
      const to = Math.min(len, from + CHUNK);
      const n = Math.ceil((to - from) / 2);
      const cap = 8 + n * 8;
      let out = this.x.anat_alloc(cap);
      try {
        const written = this.x.anat_sweep(this.codePtr, len, this.base, from, to, out, cap);
        if (written === 0xffffffff) throw new Error('sweep buffer too small');
        rec.set(new Uint8Array(this.x.memory.buffer, out + 8, written * 8), (from >> 1) * 8);
        this.x.anat_free(out, cap);
        from = to;
      } catch (err) {
        if (!(err instanceof WebAssembly.RuntimeError)) throw err;
        // the linear memory survives the trap: the header says which offset was being decoded
        const head = new DataView(this.x.memory.buffer, out, 8);
        const at = head.getUint32(0, true), done = head.getUint32(4, true);
        rec.set(new Uint8Array(this.x.memory.buffer, out + 8, done * 8), (from >> 1) * 8);
        const bad = at >= from && at < to ? at : from + done * 2;
        traps.push(bad);
        this.traps++;
        this.instantiate();
        out = 0;
        from = bad + 2; // its record stays zero: undecodable
        if (this.traps > 4096) throw new Error('The disassembler module trapped more than 4096 times; giving up.');
      }
      onProgress?.(Math.min(1, from / len));
    }
    return new SweepTable(this.base, len, rec, traps);
  }

  /** Text for up to `max` consecutive instructions starting at byte offset `from`. */
  listing(from: number, max: number): ListingLine[] {
    if (!this.code) throw new DisassemblerError('no_image', 'No code image is loaded.');
    const cap = Math.min(4 << 20, Math.max(4096, max * 160));
    const out = this.x.anat_alloc(cap);
    let textOut: string;
    try {
      const n = this.x.anat_listing(this.codePtr, this.codeLen, this.base, from, max, out, cap);
      textOut = new TextDecoder().decode(new Uint8Array(this.x.memory.buffer, out, n));
      this.x.anat_free(out, cap);
    } catch (err) {
      if (!(err instanceof WebAssembly.RuntimeError)) throw err;
      this.traps++;
      this.instantiate();
      return max > 1 ? [...this.listing(from, 1), ...this.listing(from + 2, max - 1)].slice(0, max) : [{ offset: from, address: (this.base + from) >>> 0, length: 0, filled: false, kind: 0, text: '', micro: 'decoder trapped', bytes: hexBytes(this.code, from, 2) }];
    }
    const lines: ListingLine[] = [];
    for (const l of textOut.split('\n')) {
      if (!l) continue;
      const [off, len, filled, kind, text, micro] = l.split('\t');
      const offset = Number.parseInt(off!, 16), length = Number(len);
      let shown = text ?? '', isFilled = filled === '1';
      const uop = micro ?? '';
      if (!isFilled) {
        // register lists of pushes / pops: the class has no solved slot, the emulator's micro-op names the registers
        const push = /^U rets((?: r\d+)*)$/.exec(uop), pop = /^O pc((?: r\d+)*)$/.exec(uop);
        const regs = (s: string): string => s.trim().split(' ').filter(Boolean).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1))).map((r) => `, ${r}`).join('');
        if (push && /^\[--sp\] = \{rets/.test(shown)) { shown = `[--sp] = {rets${regs(push[1]!)}}`; isFilled = true; }
        else if (pop && /^\{pc/.test(shown)) { shown = `{pc${regs(pop[1]!)}} = [sp++]`; isFilled = true; }
      }
      lines.push({ offset, address: (this.base + offset) >>> 0, length, filled: isFilled, kind: Number(kind), text: shown, micro: uop, bytes: hexBytes(this.code, offset, length || 2) });
    }
    return lines;
  }
}

function hexBytes(code: Uint8Array, off: number, n: number): string {
  let s = '';
  for (let i = 0; i < n && off + i < code.length; i++) s += code[off + i]!.toString(16).padStart(2, '0');
  return s;
}

/** Format one listing line as fixed-width text. */
export function formatListingLine(l: ListingLine, label?: string, comment?: string): string {
  const head = `${(l.address >>> 0).toString(16).padStart(8, '0')}  ${l.bytes.padEnd(12)}  `;
  const body = l.length === 0 ? `.word 0x${l.bytes.slice(2, 4)}${l.bytes.slice(0, 2)}` : l.text;
  const notes = [comment, l.length !== 0 && !l.filled ? 'operands not solved for this class' : '', l.micro && (!l.filled || /^[LSXYMQPI]/.test(l.micro)) ? `uop: ${l.micro}` : ''].filter(Boolean).join('; ');
  return (label ? `${label}:\n` : '') + head + (notes ? `${body.padEnd(44)} ; ${notes}` : body);
}
