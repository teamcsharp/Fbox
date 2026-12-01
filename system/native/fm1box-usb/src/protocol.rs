#![forbid(unsafe_code)]
//! Command names, error codes and opcodes (spec 3.5, 3.10), and the helper's error type.
//! `protocol-v1.json` is the checked-in contract fixture; a test asserts equality with these tables.

use crate::gate;
use crate::json::{obj, Value};

pub const PROTO: u32 = 1;
pub const HELPER: &str = "fm1box-usb";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const MAX_LINE: usize = 65536;
pub const MAX_DATA_EVENT: usize = 24576;
pub const POWER_CYCLE_HINT: &str = "power-cycle the FM-1 before trying again";

pub const COMMANDS: [&str; 13] = [
    "ping", "describe", "selftest", "list", "identify", "open", "read", "verify", "status", "cancel", "close", "quit",
    "elevate",
];

pub const SIM_COMMANDS: [&str; 6] = ["sim.reset", "sim.load", "sim.loader", "sim.fault", "sim.advance", "sim.stats"];

pub const ERROR_CODES: [&str; 40] = [
    "E_BAD_REQUEST",
    "E_UNKNOWN_CMD",
    "E_LINE_TOO_LONG",
    "E_BUSY",
    "E_NO_SESSION",
    "E_CANCELLED",
    "E_INTERNAL",
    "E_UNSUPPORTED_OS",
    "E_NO_SG_DRIVER",
    "E_PRIVILEGE",
    "E_PRIVILEGE_RAWIO",
    "E_ELEVATION_DECLINED",
    "E_ELEVATION_UNSUPPORTED",
    "E_ELEVATION_FAILED",
    "E_SELF_HASH",
    "E_NO_DEVICE",
    "E_AMBIGUOUS_DEVICE",
    "E_PATH_REJECTED",
    "E_NOT_USB_FM1",
    "E_OPEN_FAILED",
    "E_DEVICE_BUSY",
    "E_IDENTITY_MISMATCH",
    "E_IDENTITY_CHANGED",
    "E_LOADER_REJECTED",
    "E_LOADER_START",
    "E_ECHO_MISMATCH",
    "E_CHIP_KEY",
    "E_FLASH_ID",
    "E_RANGE",
    "E_CHUNK",
    "E_SHORT_READ",
    "E_IO",
    "E_SCSI_STATUS",
    "E_TIMEOUT",
    "E_DEVICE_LOST",
    "E_VERIFY_MISMATCH",
    "E_OPCODE_FORBIDDEN",
    "E_SIM_ONLY",
    "E_SIM_BUILD",
    "E_WRITE_NOT_COMPILED",
];

/// `retryable` is true only for these (spec 3.10).
pub fn retryable(code: &str) -> bool {
    matches!(code, "E_BUSY" | "E_NO_DEVICE" | "E_DEVICE_BUSY" | "E_TIMEOUT")
}

pub const LINUX_PRIVILEGE_MESSAGE: &str = "Linux extraction requires a helper that the operator has privileged by hand (root, or CAP_SYS_RAWIO plus read/write access to the sg node). FM1box never runs sudo or pkexec. Use the external unbricker and import the dump with device.backup, or see docs/device-io-design.md section 3.9.";

#[derive(Debug, Clone, PartialEq)]
pub struct HelperError {
    pub code: &'static str,
    pub message: String,
    pub hint: Option<String>,
    pub os_error: Option<i32>,
    pub scsi_status: Option<u8>,
    pub sense: Option<Vec<u8>>,
    pub details: Option<Value>,
}

impl HelperError {
    pub fn new(code: &'static str, message: impl Into<String>) -> HelperError {
        debug_assert!(ERROR_CODES.contains(&code), "unknown code {}", code);
        HelperError { code, message: message.into(), hint: None, os_error: None, scsi_status: None, sense: None, details: None }
    }
    pub fn hint(mut self, h: impl Into<String>) -> Self {
        self.hint = Some(h.into());
        self
    }
    pub fn os(mut self, e: Option<i32>) -> Self {
        self.os_error = e;
        self
    }
    pub fn details(mut self, d: Value) -> Self {
        self.details = Some(d);
        self
    }
    /// Sets the power-cycle hint unless a more specific hint is already present.
    pub fn power_cycle(mut self) -> Self {
        if self.hint.is_none() {
            self.hint = Some(POWER_CYCLE_HINT.to_string());
        }
        self
    }

    pub fn to_value(&self) -> Value {
        let mut kv: Vec<(String, Value)> = vec![
            ("code".into(), self.code.into()),
            ("message".into(), self.message.clone().into()),
        ];
        if let Some(h) = &self.hint {
            kv.push(("hint".into(), h.clone().into()));
        }
        kv.push(("retryable".into(), retryable(self.code).into()));
        if let Some(e) = self.os_error {
            kv.push(("os_error".into(), e.into()));
        }
        if let Some(s) = self.scsi_status {
            kv.push(("scsi_status".into(), s.into()));
        }
        if let Some(s) = &self.sense {
            kv.push(("sense".into(), crate::sha256::hex(s).into()));
        }
        if let Some(d) = &self.details {
            kv.push(("details".into(), d.clone()));
        }
        Value::Obj(kv)
    }
}

pub fn describe() -> Value {
    obj(vec![
        ("proto", PROTO.into()),
        ("commands", COMMANDS.iter().map(|s| Value::from(*s)).collect::<Vec<_>>().into()),
        ("error_codes", ERROR_CODES.iter().map(|s| Value::from(*s)).collect::<Vec<_>>().into()),
        ("opcodes", gate::OPCODE_NAMES.iter().map(|s| Value::from(*s)).collect::<Vec<_>>().into()),
    ])
}

pub const FIXTURE: &str = include_str!("../protocol-v1.json");

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn describe_equals_fixture() {
        let fixture = crate::json::parse(FIXTURE).unwrap();
        assert_eq!(describe(), fixture);
        assert_eq!(ERROR_CODES.len(), 40);
        let mut sorted = ERROR_CODES.to_vec();
        sorted.sort();
        sorted.dedup();
        assert_eq!(sorted.len(), 40);
    }
}
