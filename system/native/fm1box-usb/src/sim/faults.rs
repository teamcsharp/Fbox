#![forbid(unsafe_code)]
//! Fault injection for the simulator (`sim.fault`).
//!
//! `at` semantics per kind:
//! - `bitflip_once`: flash byte offset; the next READ_FLASH covering it returns that byte with bit 0 flipped, once.
//! - `short_read`: flash byte offset; the next READ_FLASH covering it transfers only half its length, once.
//! - `scsi_error`: flash byte offset; the next READ_FLASH covering it ends in CHECK CONDITION (MEDIUM ERROR), once.
//! - `wrong_echo`: ordinal of the 16-byte vendor reply, counted from now (0 = the next one); its echo is corrupted, once.
//! - `drop_after_bytes`: the device disconnects at the READ_FLASH that would take the delivered total past `at` bytes.
//! - `stall_ms`: the next CDB of any kind stalls `at` virtual ms; at or above the 5,000 ms CDB timeout it times out.
//! - `idle_reset_ms`: the device resets (disconnects) when more than `at` virtual ms pass between counted CDBs;
//!   `counts`: `any` (every CDB keeps it alive) or `vendor-only` (only 16-byte vendor CDBs do).

#[derive(Default, Debug, Clone)]
pub struct Faults {
    pub bitflip_once: Option<u32>,
    pub short_read: Option<u32>,
    pub scsi_error: Option<u32>,
    pub wrong_echo: Option<u32>,
    pub drop_after_bytes: Option<u64>,
    pub stall_ms: Option<u64>,
    pub idle_reset: Option<IdleReset>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IdleReset {
    pub ms: u64,
    pub vendor_only: bool,
}

pub const KINDS: [&str; 7] =
    ["bitflip_once", "short_read", "scsi_error", "wrong_echo", "drop_after_bytes", "stall_ms", "idle_reset_ms"];

impl Faults {
    pub fn set(&mut self, kind: &str, at: u32, counts: Option<&str>) -> Result<(), String> {
        if counts.is_some() && kind != "idle_reset_ms" {
            return Err("'counts' applies only to idle_reset_ms".into());
        }
        match kind {
            "bitflip_once" => self.bitflip_once = Some(at),
            "short_read" => self.short_read = Some(at),
            "scsi_error" => self.scsi_error = Some(at),
            "wrong_echo" => self.wrong_echo = Some(at),
            "drop_after_bytes" => self.drop_after_bytes = Some(at as u64),
            "stall_ms" => self.stall_ms = Some(at as u64),
            "idle_reset_ms" => {
                let vendor_only = match counts.unwrap_or("any") {
                    "any" => false,
                    "vendor-only" => true,
                    other => return Err(format!("unknown counts '{}'", other)),
                };
                self.idle_reset = Some(IdleReset { ms: at as u64, vendor_only });
            }
            other => return Err(format!("unknown fault kind '{}'", other)),
        }
        Ok(())
    }
}
