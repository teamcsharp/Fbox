//! Test-only binding: boot a firmware package in the vendored fm1-emu core with the USB cable
//! plugged in, and pass complete MIDI messages between a test and the emulated USB host.
//! Plain C ABI, no bindings generator; single-threaded (one WebAssembly instance = one machine).

use fm1_soc::machine::{Machine, Options};

static mut M: Option<Machine> = None;
static mut OUT: Vec<u8> = Vec::new();

#[allow(static_mut_refs)]
fn machine() -> Option<&'static mut Machine> {
    unsafe { M.as_mut() }
}

#[no_mangle]
pub extern "C" fn eu_alloc(len: u32) -> *mut u8 {
    let mut v = vec![0u8; len as usize];
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// Boot the package at `ptr` (from eu_alloc) with the USB cable plugged in. 0 = ok, 1 = not a package.
///
/// # Safety
/// `ptr`/`len` come from `eu_alloc(len)` and are handed over once.
#[no_mangle]
pub unsafe extern "C" fn eu_boot(ptr: *mut u8, len: u32, mhz: u32) -> u32 {
    let pkg = unsafe { Vec::from_raw_parts(ptr, len as usize, len as usize) };
    let o = Options { mhz: mhz as u64, ..Default::default() };
    match Machine::from_package(&pkg, None, &o) {
        Ok(mut m) => {
            m.soc.usb_plug();
            unsafe { M = Some(m) };
            0
        }
        Err(_) => 1,
    }
}

/// Run `n` instructions of cpu0. Returns 0, or 1 when the machine has halted.
#[no_mangle]
pub extern "C" fn eu_run(n: u32) -> u32 {
    match machine() {
        Some(m) => m.run(n).is_err() as u32,
        None => 1,
    }
}

/// Emulated milliseconds since boot.
#[no_mangle]
pub extern "C" fn eu_ms() -> u32 {
    machine().map_or(0, |m| m.soc.periph.ms() as u32)
}

/// Chip resets so far.
#[no_mangle]
pub extern "C" fn eu_resets() -> u32 {
    machine().map_or(0, |m| m.soc.resets)
}

/// 1 once the emulated host has configured a USB device.
#[no_mangle]
pub extern "C" fn eu_configured() -> u32 {
    machine().is_some_and(|m| m.soc.usb.product().is_some()) as u32
}

/// The configured device's product string into `buf` (at most `cap` bytes); its length.
///
/// # Safety
/// `buf` is valid for `cap` bytes.
#[no_mangle]
pub unsafe extern "C" fn eu_product(buf: *mut u8, cap: u32) -> u32 {
    let Some(m) = machine() else { return 0 };
    let Some(p) = m.soc.usb.product() else { return 0 };
    let b = p.as_bytes();
    let n = b.len().min(cap as usize);
    unsafe { std::ptr::copy_nonoverlapping(b.as_ptr(), buf, n) };
    n as u32
}

/// One complete MIDI message (SysEx included) from the host to the device.
///
/// # Safety
/// `ptr` is valid for `len` bytes.
#[no_mangle]
pub unsafe extern "C" fn eu_midi_send(ptr: *const u8, len: u32) {
    if let Some(m) = machine() {
        let msg = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
        m.soc.usb.midi_send(msg);
    }
}

/// USB-MIDI packets still waiting to go to the device.
#[no_mangle]
pub extern "C" fn eu_midi_pending() -> u32 {
    machine().map_or(0, |m| m.soc.usb.midi_pending() as u32)
}

/// What the device sent: messages as [len:u16 LE][bytes]… in a buffer that stays valid until the
/// next call. Returns its length; `eu_midi_buf` is where it is.
#[allow(static_mut_refs)]
#[no_mangle]
pub extern "C" fn eu_midi_take() -> u32 {
    let Some(m) = machine() else { return 0 };
    unsafe {
        OUT.clear();
        for msg in m.soc.usb.midi_take() {
            OUT.extend_from_slice(&(msg.len() as u16).to_le_bytes());
            OUT.extend_from_slice(&msg);
        }
        OUT.len() as u32
    }
}

#[allow(static_mut_refs)]
#[no_mangle]
pub extern "C" fn eu_midi_buf() -> *const u8 {
    unsafe { OUT.as_ptr() }
}

/// The flash chip (1 MiB), borrowed.
#[no_mangle]
pub extern "C" fn eu_flash() -> *const u8 {
    machine().map_or(std::ptr::null(), |m| m.soc.flash.mem.as_ptr())
}
#[no_mangle]
pub extern "C" fn eu_flash_len() -> u32 {
    fm1_soc::FLASH_SIZE as u32
}
