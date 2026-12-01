#![forbid(unsafe_code)]
//! The transport seam: every backend (Windows pass-through, Linux SG_IO, the simulator) implements
//! `ScsiDevice`, which accepts only a gate-built `&Cdb`.

use crate::gate::Cdb;

/// Per-CDB timeout (spec 3.9, 4.11).
pub const CDB_TIMEOUT_MS: u32 = 5000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dir {
    /// Device to host; `data` is filled.
    In,
    /// Host to device; `data` is sent.
    Out,
    /// No data phase; `data` must be empty.
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Xfer {
    /// Bytes actually transferred in the data phase.
    pub transferred: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScsiError {
    Timeout,
    DeviceLost(String),
    /// Non-GOOD SCSI status (CHECK CONDITION etc.) with whatever sense data came back.
    Status { status: u8, sense: Vec<u8> },
    /// Transport failure; `os_error` is GetLastError()/errno when known.
    Io { os_error: Option<i32>, message: String },
    /// Access denied by the OS (Windows ERROR_ACCESS_DENIED, Linux EACCES) or, `rawio`, Linux EPERM from SG_IO.
    Privilege { os_error: Option<i32>, rawio: bool },
}

pub trait ScsiDevice {
    fn execute(&mut self, cdb: &Cdb, dir: Dir, data: &mut [u8], timeout_ms: u32) -> Result<Xfer, ScsiError>;
}
