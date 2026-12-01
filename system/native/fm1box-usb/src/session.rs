#![forbid(unsafe_code)]
//! Pass retention, per-4 KiB hashes, the verified full-image hash, CDB counters and the clock.

use crate::gate::FLASH_BYTES;
use crate::sha256;
use std::collections::BTreeMap;

pub const BLOCK: u32 = 4096;
pub const MAX_MISMATCH_BLOCKS: usize = 256;
pub const KEEPALIVE_INTERVAL_MS: u64 = 1000;

/// Milliseconds clock. Real backends use a monotonic clock; the simulator uses a virtual clock that only
/// moves on `sim.advance` (and on an injected stall).
pub trait Clock {
    fn now_ms(&self) -> u64;
    fn is_virtual(&self) -> bool {
        false
    }
    fn set_ms(&self, _ms: u64) {}
}

pub struct MonotonicClock(std::time::Instant);

impl MonotonicClock {
    pub fn new() -> Self {
        MonotonicClock(std::time::Instant::now())
    }
}

impl Default for MonotonicClock {
    fn default() -> Self {
        Self::new()
    }
}

impl Clock for MonotonicClock {
    fn now_ms(&self) -> u64 {
        self.0.elapsed().as_millis() as u64
    }
}

/// Process-wide counters (`status.cdb_counts`, `status.keepalive`).
#[derive(Default, Debug, Clone)]
pub struct Counters {
    pub cdb: BTreeMap<&'static str, u64>,
    pub keepalive_sent: u64,
    pub keepalive_failed: u64,
    /// Clock time at which the last CDB completed (success or failure).
    pub last_cdb_done_ms: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeepaliveMode {
    Fc0a,
    Tur,
}

impl KeepaliveMode {
    pub fn opcode(self) -> &'static str {
        match self {
            KeepaliveMode::Fc0a => "FC0A",
            KeepaliveMode::Tur => "00",
        }
    }
}

/// One completed read pass, kept in RAM.
pub struct Pass {
    pub offset: u32,
    pub data: Vec<u8>,
    pub sha256: String,
    pub block_hashes: Vec<[u8; 32]>,
}

impl Pass {
    pub fn new(offset: u32, data: Vec<u8>) -> Pass {
        let sha256 = sha256::digest_hex(&data);
        let mut block_hashes = Vec::new();
        // Hash per 4,096-byte flash block (aligned to the flash, clipped to the range).
        let end = offset as usize + data.len();
        let mut b = (offset / BLOCK * BLOCK) as usize;
        while b < end {
            let s = b.max(offset as usize) - offset as usize;
            let e = (b + BLOCK as usize).min(end) - offset as usize;
            block_hashes.push(sha256::digest(&data[s..e]));
            b += BLOCK as usize;
        }
        Pass { offset, data, sha256, block_hashes }
    }
    pub fn length(&self) -> u32 {
        self.data.len() as u32
    }
    pub fn is_full(&self) -> bool {
        self.offset == 0 && self.length() == FLASH_BYTES
    }
    pub fn same_range(&self, offset: u32, length: u32) -> bool {
        self.offset == offset && self.length() == length
    }
}

/// Byte-level comparison of two equal-range passes.
pub struct Diff {
    pub diff_bytes: u64,
    pub first_diff: Option<u32>,
    /// Absolute, 4 KiB-aligned flash offsets of blocks that differ (at most 256 entries).
    pub mismatch_blocks: Vec<u32>,
}

pub fn diff(offset: u32, a: &[u8], b: &[u8]) -> Diff {
    let mut d = Diff { diff_bytes: 0, first_diff: None, mismatch_blocks: Vec::new() };
    for (i, (x, y)) in a.iter().zip(b.iter()).enumerate() {
        if x != y {
            let abs = offset + i as u32;
            d.diff_bytes += 1;
            if d.first_diff.is_none() {
                d.first_diff = Some(abs);
            }
            let blk = abs / BLOCK * BLOCK;
            if d.mismatch_blocks.last() != Some(&blk) && d.mismatch_blocks.len() < MAX_MISMATCH_BLOCKS {
                d.mismatch_blocks.push(blk);
            }
        }
    }
    d
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diff_locates_blocks() {
        let a = vec![0u8; 3 * 4096];
        let mut b = a.clone();
        b[5000] = 1;
        b[5001] = 1;
        b[9000] = 1;
        let d = diff(0x1000, &a, &b);
        assert_eq!(d.diff_bytes, 3);
        assert_eq!(d.first_diff, Some(0x1000 + 5000));
        assert_eq!(d.mismatch_blocks, vec![0x2000, 0x3000]);
        let p = Pass::new(0x800, vec![0u8; 4096]);
        assert_eq!(p.block_hashes.len(), 2);
    }
}
