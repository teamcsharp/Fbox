//! pi32v2 disassembly helpers for FM1box Firmware Anatomy.
//!
//! Plain `extern "C"` exports and pointers into linear memory (the same convention as fm1-web).
//! The module decodes bytes; it never executes them.
//!
//! * [`anat_sweep`] decodes the instruction that would start at every even offset of a code image
//!   and writes one 8-byte record per offset. Control-flow recovery, function discovery and
//!   cross-references are done by the caller over that table.
//! * [`anat_listing`] renders text for a run of instructions.
//!
//! Where operands come from:
//!   - the class (syntax template, length) is the emulator's own decode path
//!     (`fm1_core::decode_info`), so lengths agree with what the emulator executes;
//!   - operand text is filled from the ISA table's solver-verified slots. One slot stands for each
//!     numeric token of the template, in order: a placeholder (`R`, `#i`, `#h`, `R*n`) or a literal
//!     number (`r15_r14`, `x2`, `sr4`). Classes whose slots are unsolved keep the bare template;
//!   - branch / call targets, constants and memory accesses come from `fm1_core::describe`, the
//!     micro-op the emulator decodes the word into.

use fm1_isa::{IsaEntry, SlotKind, FALLBACK, FPU, ISA};
use std::collections::HashMap;

pub const ABI: u32 = 1;

// ---- record kinds ------------------------------------------------------------------------------
pub const K_INVALID: u8 = 0;
pub const K_PLAIN: u8 = 1;
pub const K_CALL: u8 = 2;
pub const K_CALL_IND: u8 = 3;
pub const K_JUMP: u8 = 4;
pub const K_JUMP_IND: u8 = 5;
pub const K_COND: u8 = 6;
pub const K_RET: u8 = 7;
pub const K_PUSH_RETS: u8 = 8;
pub const K_CONST: u8 = 9;
pub const K_IF_BLOCK: u8 = 10;
pub const K_REP: u8 = 11;
pub const K_TRAP: u8 = 12;
pub const K_TABLE: u8 = 13;
pub const K_POP_PC: u8 = 14;
pub const K_FPU: u8 = 15;
pub const K_IRET: u8 = 16;
pub const K_LOAD: u8 = 17;
pub const K_STORE: u8 = 18;

/// Class index of an instruction the emulator decodes without a table class.
pub const CLASS_INTERNAL: u16 = 0xffff;

thread_local! {
    static NAMES: std::cell::RefCell<Option<HashMap<&'static str, u16>>> = const { std::cell::RefCell::new(None) };
}

fn class_at(i: usize) -> Option<&'static IsaEntry> {
    if i < ISA.len() {
        Some(&ISA[i])
    } else if i < ISA.len() + FPU.len() {
        Some(&FPU[i - ISA.len()])
    } else if i < ISA.len() + FPU.len() + FALLBACK.len() {
        Some(&FALLBACK[i - ISA.len() - FPU.len()])
    } else {
        None
    }
}

fn class_count() -> usize {
    ISA.len() + FPU.len() + FALLBACK.len()
}

fn class_index(name: &'static str) -> u16 {
    NAMES.with(|n| {
        let mut n = n.borrow_mut();
        let map = n.get_or_insert_with(|| {
            let mut m = HashMap::with_capacity(class_count());
            for i in 0..class_count() {
                // first one wins (names are unique in the generated table)
                m.entry(class_at(i).unwrap().name).or_insert(i as u16);
            }
            m
        });
        map.get(name).copied().unwrap_or(CLASS_INTERNAL)
    })
}

fn window(code: &[u8], off: usize) -> u64 {
    let mut win = 0u64;
    for i in 0..6 {
        if let Some(b) = code.get(off + i) {
            win |= (*b as u64) << (8 * i);
        }
    }
    win
}

/// One decoded instruction.
pub struct Decoded {
    pub len: u8,
    pub kind: u8,
    pub class: u16,
    pub operand: u32,
    pub name: &'static str,
    pub micro: Option<String>,
}

fn parse_hex(s: &str) -> Option<u32> {
    u32::from_str_radix(s, 16).ok()
}

/// Decode the instruction starting at `off`; None when nothing decodes or it runs past the end.
pub fn decode_at(code: &[u8], base: u32, off: usize) -> Option<Decoded> {
    if off + 2 > code.len() {
        return None;
    }
    let win = window(code, off);
    let pc = base.wrapping_add(off as u32);
    let (len, name) = fm1_core::decode_info(win, pc)?;
    if len == 0 || len > 6 || off + len > code.len() {
        return None;
    }
    let class = class_index(name);
    let entry = class_at(class as usize);
    let syntax = entry.map_or("", |e| e.syntax);
    let micro = fm1_core::describe(win, pc);
    let next = pc.wrapping_add(len as u32);
    let mut kind = K_PLAIN;
    let mut operand = 0u32;
    let m = micro.as_deref().unwrap_or("");
    let mut it = m.split(' ');
    let tag = it.next().unwrap_or("");
    if tag == "T" {
        operand = it.next().and_then(parse_hex).unwrap_or(0);
        kind = if name.starts_with("call") {
            K_CALL
        } else if name.starts_with("goto") {
            K_JUMP
        } else {
            K_COND
        };
    } else if syntax.starts_with("call") {
        // `call #i` the fast path does not cover, `call R`, `callns R`
        match rel_target(entry, win, next) {
            Some(t) if syntax.contains('#') => {
                kind = K_CALL;
                operand = t;
            }
            _ => kind = K_CALL_IND,
        }
    } else if syntax.starts_with("gotoss") {
        kind = K_JUMP_IND;
    } else if syntax.starts_with("goto") {
        match rel_target(entry, win, next) {
            Some(t) if syntax.contains('#') => {
                kind = K_JUMP;
                operand = t;
            }
            _ => kind = K_JUMP_IND,
        }
    } else if syntax.starts_with("if") && syntax.contains("goto") {
        kind = K_COND;
        operand = rel_target(entry, win, next).unwrap_or(0);
    } else if syntax == "rts" || syntax == "rtss" || syntax == "rtns" {
        kind = K_RET;
    } else if syntax == "rti" || syntax == "rte" || syntax == "rtx" || syntax == "rthw" {
        kind = K_IRET;
    } else if syntax == "pc = [sp++]" || (syntax.starts_with("{pc") && syntax.ends_with("= [sp++]")) || tag == "O" {
        kind = K_POP_PC;
    } else if syntax.starts_with("pc = ") {
        kind = K_JUMP_IND;
    } else if syntax.starts_with("[--sp] = {rets") || tag == "U" {
        kind = K_PUSH_RETS;
    } else if syntax.starts_with("tbb") || syntax.starts_with("tbh") {
        kind = K_TABLE;
    } else if tag == "C" {
        kind = K_IF_BLOCK;
        // then / else unit counts are the last two fields
        let f: Vec<&str> = m.split(' ').collect();
        if f.len() >= 2 {
            let t = f[f.len() - 2].parse::<u32>().unwrap_or(0);
            let e = f[f.len() - 1].parse::<u32>().unwrap_or(0);
            operand = (t & 0xff) | ((e & 0xff) << 8);
        }
    } else if syntax.starts_with("rep") {
        kind = K_REP;
    } else if matches!(syntax, "syscall" | "bkpt" | "hbkpt" | "idle" | "wfe") || syntax.starts_with("swi") || syntax.starts_with("trigger") {
        kind = K_TRAP;
    } else if tag == "I" {
        kind = K_CONST;
        // `I r<d> <value>` (decimal u32)
        operand = m.rsplit(' ').next().and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
    } else if entry.is_some_and(|e| e.group == "fpu") {
        kind = K_FPU;
    } else if tag == "L" || tag == "X" {
        kind = K_LOAD;
    } else if tag == "S" || tag == "Y" || tag == "M" {
        kind = K_STORE;
    }
    Some(Decoded { len: len as u8, kind, class, operand, name, micro })
}

/// `next_pc + last slot` for the relative forms, when the class has solved slots.
fn rel_target(entry: Option<&'static IsaEntry>, raw: u64, next: u32) -> Option<u32> {
    let e = entry?;
    let s = e.slots.last()?;
    if s.kind != SlotKind::Rel && s.kind != SlotKind::Scaled && s.kind != SlotKind::Imm {
        return None;
    }
    Some((next as i64 + s.value(raw)) as u32)
}

fn is_block(syn: &[u8], i: usize) -> bool {
    syn.get(i + 1) == Some(&b'*') && syn.get(i + 2).is_some_and(|d| d.is_ascii_digit())
}

/// Fill a syntax template from the class's slots. Returns (text, filled).
pub fn render(entry: &'static IsaEntry, raw: u64, target: Option<u32>) -> (String, bool) {
    let syn = entry.syntax.as_bytes();
    // count the numeric tokens first: a template only fills when every one has its slot
    let mut tokens = 0usize;
    let mut i = 0usize;
    while i < syn.len() {
        let c = syn[i];
        if c == b'R' {
            tokens += 1;
            if is_block(syn, i) {
                i += 2;
                while i < syn.len() && syn[i].is_ascii_digit() {
                    i += 1;
                }
                continue;
            }
            i += 1;
        } else if c == b'#' && matches!(syn.get(i + 1), Some(b'i') | Some(b'h')) {
            tokens += 1;
            i += 2;
        } else if c.is_ascii_digit() {
            tokens += 1;
            while i < syn.len() && syn[i].is_ascii_digit() {
                i += 1;
            }
        } else {
            i += 1;
        }
    }
    let slots = entry.slots;
    let bare = || entry.syntax.trim_end_matches(" #").trim_end().to_string();
    if tokens == 0 {
        return (bare(), true);
    }
    if slots.len() != tokens {
        return (bare(), false);
    }
    let is_flow = entry.syntax.contains("goto") || entry.syntax.starts_with("call");
    let mut out = String::with_capacity(entry.syntax.len() + 16);
    let mut slot = 0usize;
    let mut i = 0usize;
    while i < syn.len() {
        let c = syn[i];
        if c == b'R' {
            let s = &slots[slot];
            slot += 1;
            if is_block(syn, i) {
                i += 2;
                while i < syn.len() && syn[i].is_ascii_digit() {
                    i += 1;
                }
                let regs = s.block_regs(raw);
                let names: Vec<String> = regs.iter().map(|r| format!("r{}", r)).collect();
                out.push_str(&names.join(", "));
                continue;
            }
            out.push_str(&format!("r{}", s.value(raw) & 0xf));
            i += 1;
        } else if c == b'#' && matches!(syn.get(i + 1), Some(b'i') | Some(b'h')) {
            let s = &slots[slot];
            slot += 1;
            let hex = syn[i + 1] == b'h';
            let v = s.value(raw);
            // the template's own minus sign only says the corpus printed a negative number
            if out.ends_with('-') {
                out.pop();
            }
            let last = slot == slots.len();
            if is_flow && last && target.is_some() {
                out.push_str(&format!("0x{:08x}", target.unwrap()));
            } else if hex || !(-4096..=4096).contains(&v) {
                out.push_str(&format!("0x{:x}", v as u32));
            } else {
                out.push_str(&format!("{}", v));
            }
            i += 2;
        } else if c.is_ascii_digit() {
            slot += 1;
            while i < syn.len() && syn[i].is_ascii_digit() {
                out.push(syn[i] as char);
                i += 1;
            }
        } else {
            out.push(c as char);
            i += 1;
        }
    }
    (out.trim_end_matches(" #").trim_end().to_string(), true)
}

/// Text of the instruction at `off`: `(len, kind, text, micro-op, operands filled)`.
pub fn text_at(code: &[u8], base: u32, off: usize) -> Option<(u8, u8, String, String, bool)> {
    let d = decode_at(code, base, off)?;
    let win = window(code, off);
    let target = if matches!(d.kind, K_CALL | K_JUMP | K_COND) && d.operand != 0 { Some(d.operand) } else { None };
    let (text, filled) = match class_at(d.class as usize) {
        Some(e) => {
            let (mut t, filled) = render(e, win, target);
            if !filled {
                if let Some(tg) = target {
                    t.push_str(&format!("   -> 0x{:08x}", tg));
                }
            }
            (t, filled)
        }
        None => (format!("<{}>", d.name), false),
    };
    Some((d.len, d.kind, text, d.micro.unwrap_or_default(), filled))
}

// ---- C ABI -------------------------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn anat_abi() -> u32 {
    ABI
}

#[no_mangle]
pub extern "C" fn anat_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `ptr` / `len` must come from `anat_alloc(len)`.
#[no_mangle]
pub unsafe extern "C" fn anat_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }
}

#[no_mangle]
pub extern "C" fn anat_class_count() -> u32 {
    class_count() as u32
}

fn put(out: *mut u8, cap: u32, s: &[u8]) -> u32 {
    let n = s.len().min(cap as usize);
    unsafe { std::ptr::copy_nonoverlapping(s.as_ptr(), out, n) };
    n as u32
}

/// `name\tsyntax\tgroup\tlen\tslots` of class `idx` (UTF-8, not NUL-terminated); returns the byte count, 0 when out of range.
#[no_mangle]
pub extern "C" fn anat_class_name(idx: u32, out: *mut u8, cap: u32) -> u32 {
    match class_at(idx as usize) {
        Some(e) => put(out, cap, format!("{}\t{}\t{}\t{}\t{}", e.name, e.syntax, e.group, e.len, e.slots.len()).as_bytes()),
        None => 0,
    }
}

/// Decode the instruction that would start at every even offset in `[from, to)` of `code[..len]`.
///
/// `out` receives one 8-byte record per even offset, at `out + 8 + (off - from) / 2 * 8`:
///   `u8 len` (0: undecodable) · `u8 kind` · `u16 class` (little-endian; 0xffff: no table class) ·
///   `u32 operand` (little-endian: absolute target for call / jump / conditional, the value for a
///   constant load, `then | else << 8` instruction-unit counts for a predicated block).
/// The first 8 bytes of `out` are a header: `u32 current offset` (updated before each decode, so a
/// caller that sees the module trap knows which offset did it) and `u32 records written`.
/// Returns the number of records, or 0xffff_ffff when `out_cap` is too small.
///
/// # Safety
/// `code` must point at `len` readable bytes and `out` at `out_cap` writable bytes.
#[no_mangle]
pub unsafe extern "C" fn anat_sweep(code: *const u8, len: u32, base: u32, from: u32, to: u32, out: *mut u8, out_cap: u32) -> u32 {
    let code = std::slice::from_raw_parts(code, len as usize);
    let from = from & !1;
    let to = to.min(len);
    if to <= from {
        return 0;
    }
    let n = (to - from).div_ceil(2);
    if (out_cap as u64) < 8 + n as u64 * 8 {
        return u32::MAX;
    }
    let out = std::slice::from_raw_parts_mut(out, out_cap as usize);
    let mut written = 0u32;
    let mut off = from;
    while off < to {
        out[0..4].copy_from_slice(&off.to_le_bytes());
        let at = 8 + ((off - from) / 2 * 8) as usize;
        match decode_at(code, base, off as usize) {
            Some(d) => {
                out[at] = d.len;
                out[at + 1] = d.kind;
                out[at + 2..at + 4].copy_from_slice(&d.class.to_le_bytes());
                out[at + 4..at + 8].copy_from_slice(&d.operand.to_le_bytes());
            }
            None => out[at..at + 8].fill(0),
        }
        written += 1;
        out[4..8].copy_from_slice(&written.to_le_bytes());
        off += 2;
    }
    out[0..4].copy_from_slice(&u32::MAX.to_le_bytes());
    written
}

/// Text for up to `max` consecutive instructions from offset `from`, one per line:
/// `offset-hex \t length \t filled(0|1) \t kind \t text \t micro-op \n`. An undecodable word is one
/// line with length 0 (the caller shows it as data) and the listing continues 2 bytes on.
/// Returns the bytes written.
///
/// # Safety
/// `code` must point at `len` readable bytes and `out` at `cap` writable bytes.
#[no_mangle]
pub unsafe extern "C" fn anat_listing(code: *const u8, len: u32, base: u32, from: u32, max: u32, out: *mut u8, cap: u32) -> u32 {
    let code = std::slice::from_raw_parts(code, len as usize);
    let mut text = String::new();
    let mut off = (from & !1) as usize;
    let mut n = 0u32;
    while n < max && off + 2 <= code.len() {
        let line = match text_at(code, base, off) {
            Some((l, kind, t, m, filled)) => {
                let s = format!("{:x}\t{}\t{}\t{}\t{}\t{}\n", off, l, filled as u8, kind, t, m);
                off += l as usize;
                s
            }
            None => {
                let s = format!("{:x}\t0\t0\t0\t\t\n", off);
                off += 2;
                s
            }
        };
        if text.len() + line.len() > cap as usize {
            break;
        }
        text.push_str(&line);
        n += 1;
    }
    put(out, cap, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nop_and_prologue() {
        let code = [0x00u8, 0x00, 0x75, 0x04];
        let d = decode_at(&code, 0x0200_0120, 0).unwrap();
        assert_eq!((d.len, d.kind), (2, K_PLAIN));
        let p = decode_at(&code, 0x0200_0120, 2).unwrap();
        assert_eq!(p.kind, K_PUSH_RETS);
        // the register-block push has no solved slot in the table: the template stays, the micro-op names the registers
        let (_, _, t, micro, _) = text_at(&code, 0x0200_0120, 2).unwrap();
        assert!(t.starts_with("[--sp] = {rets"), "{t}");
        assert_eq!(micro, "U rets r4 r5");
    }

    #[test]
    fn random_words_never_panic() {
        let mut x = 0x1234_5678_9abc_def0u64;
        let mut code = vec![0u8; 6];
        let mut ok = 0u32;
        for _ in 0..20_000 {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            code.copy_from_slice(&x.to_le_bytes()[..6]);
            if text_at(&code, 0x0200_0000, 0).is_some() {
                ok += 1;
            }
        }
        assert!(ok > 0);
    }
}
