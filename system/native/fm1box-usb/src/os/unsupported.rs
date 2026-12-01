#![forbid(unsafe_code)]
//! macOS (and any other OS): no ROM backend in v1 (spec 2 row 9, 3.9). `list`, `identify` and `open`
//! answer `E_UNSUPPORTED_OS` with the external-unbricker hint.

use crate::gate::{self, AllowEntry};
use crate::protocol::HelperError;
use crate::rom::Candidate;
use crate::scsi::ScsiDevice;
use crate::server::{os_name, Backend, Discovery, HelloInfo, Role};
use crate::session::{Clock, MonotonicClock};
use std::rc::Rc;

pub struct UnsupportedBackend {
    clock: Rc<MonotonicClock>,
}

impl UnsupportedBackend {
    pub fn new() -> Self {
        UnsupportedBackend { clock: Rc::new(MonotonicClock::new()) }
    }
}

impl Default for UnsupportedBackend {
    fn default() -> Self {
        Self::new()
    }
}

fn unsupported() -> HelperError {
    HelperError::new("E_UNSUPPORTED_OS", "FM1box has no mask-ROM backend on this OS")
        .hint("use the external unbricker (python fm1_unbrick.py backup <dir>) and import the 1 MiB file with device.backup")
}

impl Backend for UnsupportedBackend {
    fn hello(&self, _role: &Role) -> HelloInfo {
        HelloInfo { os: os_name(), backend: "unsupported", features: vec![], elevated: false, can_elevate: false }
    }
    fn loader_allow(&self) -> Vec<AllowEntry> {
        gate::reference_allow()
    }
    fn clock(&self) -> Rc<dyn Clock> {
        self.clock.clone()
    }
    fn list(&mut self) -> Result<Discovery, HelperError> {
        Err(unsupported())
    }
    fn open(&mut self, _c: &Candidate) -> Result<Box<dyn ScsiDevice>, HelperError> {
        Err(unsupported())
    }
}
