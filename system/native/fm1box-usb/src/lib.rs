#![deny(unsafe_code)]
//! fm1box-usb: FM1box's read-only helper for the JieLi mask-ROM download mode of the M-VAVE FM-1
//! (USB 4C4A:8057, INQUIRY "WL82" / "UBOOT1.00"). Spec: `docs/device-io-design.md` section 3.
//!
//! The crate contains no flash write or erase code and has no write feature. A process contains either the
//! simulator (feature `sim`, test-only binary `fm1box-usb-sim`) or an OS backend, never both.
//! NOT validated against a physical device.
//!
//! `unsafe` is confined to `src/discover/{windows,linux}.rs`, `src/os/{windows,linux}.rs` and
//! `src/elevate/windows.rs` (each starts with `#![allow(unsafe_code)]`); every other file starts with
//! `#![forbid(unsafe_code)]`, and `tests/tripwire.rs` enforces both.

pub mod b64;
pub mod crc16;
pub mod gate;
pub mod jlcipher;
pub mod json;
pub mod layout;
pub mod protocol;
pub mod rom;
pub mod scsi;
pub mod selftest;
pub mod server;
pub mod session;
pub mod sha256;

#[cfg(feature = "sim")]
pub mod sim;

#[cfg(not(feature = "sim"))]
pub mod discover;
#[cfg(all(windows, not(feature = "sim")))]
pub mod elevate;
#[cfg(not(feature = "sim"))]
pub mod os;

/// Entry of `fm1box-usb-sim --sim`: the simulator on stdin/stdout.
#[cfg(feature = "sim")]
pub fn run_sim() -> i32 {
    server::run(
        Box::new(sim::SimBackend::new()),
        Box::new(std::io::stdin()),
        Box::new(std::io::stdout()),
        server::Role::Direct,
    )
}
