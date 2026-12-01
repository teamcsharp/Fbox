#![allow(unsafe_code)]
//! Linux backend (spec 3.9): `/dev/sgN` with `SG_IO`. UNTESTED: never compiled on the development host;
//! reported as `not-built` in the provenance file until compiled and tested on a Linux host.
//! FM1box never runs sudo, pkexec or setcap; privilege is the operator's manual decision.

use crate::discover::linux as disc;
use crate::gate::{self, AllowEntry, Cdb};
use crate::layout::{SgIoHdr, SENSE_LEN, SG_DXFER_FROM_DEV, SG_DXFER_NONE, SG_DXFER_TO_DEV, SG_IO};
use crate::protocol::{HelperError, LINUX_PRIVILEGE_MESSAGE};
use crate::rom::Candidate;
use crate::scsi::{Dir, ScsiDevice, ScsiError, Xfer};
use crate::server::{os_name, Backend, Discovery, HelloInfo, Role};
use crate::session::{Clock, MonotonicClock};
use std::fs::{File, OpenOptions};
use std::os::raw::{c_int, c_ulong};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::os::unix::io::AsRawFd;
use std::path::Path;
use std::rc::Rc;

const O_NONBLOCK: i32 = 0o4000;
const EPERM: i32 = 1;
const ENXIO: i32 = 6;
const EACCES: i32 = 13;
const EBUSY: i32 = 16;
const ENODEV: i32 = 19;
const ETIMEDOUT: i32 = 110;
const DID_NO_CONNECT: u16 = 0x01;
const DID_TIME_OUT: u16 = 0x03;
const DID_BAD_TARGET: u16 = 0x04;
const DRIVER_TIMEOUT: u16 = 0x06;
const DRIVER_SENSE: u16 = 0x08;

extern "C" {
    fn ioctl(fd: c_int, request: c_ulong, ...) -> c_int;
    fn geteuid() -> u32;
}

fn privilege(code: Option<i32>) -> HelperError {
    HelperError::new("E_PRIVILEGE", LINUX_PRIVILEGE_MESSAGE).os(code)
}

/// glibc `major()` / `minor()` of a dev_t.
fn major_minor(rdev: u64) -> (u64, u64) {
    (((rdev >> 8) & 0xfff) | ((rdev >> 32) & !0xfff), (rdev & 0xff) | ((rdev >> 12) & !0xff))
}

pub fn open(c: &Candidate) -> Result<Box<dyn ScsiDevice>, HelperError> {
    let name = Path::new(&c.path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| n.starts_with("sg"))
        .ok_or_else(|| HelperError::new("E_OPEN_FAILED", "not an sg node"))?;
    let file = OpenOptions::new().read(true).write(true).custom_flags(O_NONBLOCK).open(&c.path).map_err(|e| {
        let code = e.raw_os_error();
        match code {
            Some(EACCES) | Some(EPERM) => privilege(code),
            Some(EBUSY) => HelperError::new("E_DEVICE_BUSY", format!("{} is busy", c.path)).os(code),
            _ => HelperError::new("E_OPEN_FAILED", format!("cannot open {}: {}", c.path, e)).os(code),
        }
    })?;
    // Re-check on this handle: the opened node's st_rdev must be sgN's dev, and sgN must still be the USB WL82 disk.
    let rdev = file.metadata().map(|m| m.rdev()).unwrap_or(0);
    let want = disc::read_attr(&Path::new(disc::SG_CLASS).join(&name).join("dev"));
    let (ma, mi) = major_minor(rdev);
    let real = disc::device_dir(&name);
    let ok = want == format!("{}:{}", ma, mi)
        && real.as_ref().map(|r| real_matches(r, &c.instance)).unwrap_or(false);
    if !ok {
        return Err(HelperError::new("E_NOT_USB_FM1", "the opened sg node is not the USB WL82 disk found by the scan"));
    }
    Ok(Box::new(SgDisk { file }))
}

fn real_matches(real: &Path, instance: &str) -> bool {
    real.to_string_lossy() == instance
        && disc::usb_ancestor(real) == Some((gate::EXPECT_USB_VID, gate::EXPECT_USB_PID))
        && disc::read_attr(&real.join("vendor")) == gate::EXPECT_VENDOR
}

pub struct SgDisk {
    file: File,
}

impl ScsiDevice for SgDisk {
    fn execute(&mut self, cdb: &Cdb, dir: Dir, data: &mut [u8], timeout_ms: u32) -> Result<Xfer, ScsiError> {
        let mut cmd = cdb.as_bytes().to_vec();
        let mut sense = vec![0u8; SENSE_LEN];
        let mut h = SgIoHdr {
            interface_id: b'S' as i32,
            dxfer_direction: match dir {
                Dir::In => SG_DXFER_FROM_DEV,
                Dir::Out => SG_DXFER_TO_DEV,
                Dir::None => SG_DXFER_NONE,
            },
            cmd_len: cmd.len() as u8,
            mx_sb_len: SENSE_LEN as u8,
            dxfer_len: data.len() as u32,
            dxferp: if data.is_empty() { 0 } else { data.as_mut_ptr() as usize },
            cmdp: cmd.as_mut_ptr() as usize,
            sbp: sense.as_mut_ptr() as usize,
            timeout: timeout_ms,
            ..Default::default()
        };
        // SAFETY: `h`, `cmd`, `sense` and `data` outlive this synchronous ioctl.
        let r = unsafe { ioctl(self.file.as_raw_fd(), SG_IO as c_ulong, &mut h as *mut SgIoHdr) };
        if r < 0 {
            let e = std::io::Error::last_os_error();
            let code = e.raw_os_error();
            return Err(match code {
                Some(EPERM) => ScsiError::Privilege { os_error: code, rawio: true },
                Some(EACCES) => ScsiError::Privilege { os_error: code, rawio: false },
                Some(ENODEV) | Some(ENXIO) => ScsiError::DeviceLost(format!("{}", e)),
                Some(ETIMEDOUT) => ScsiError::Timeout,
                _ => ScsiError::Io { os_error: code, message: format!("SG_IO failed: {}", e) },
            });
        }
        if h.host_status == DID_TIME_OUT || (h.driver_status & 0x0F) == DRIVER_TIMEOUT {
            return Err(ScsiError::Timeout);
        }
        if h.host_status == DID_NO_CONNECT || h.host_status == DID_BAD_TARGET {
            return Err(ScsiError::DeviceLost(format!("host status 0x{:02X}", h.host_status)));
        }
        if h.status != 0 || h.masked_status != 0 {
            let n = (h.sb_len_wr as usize).min(SENSE_LEN);
            return Err(ScsiError::Status { status: h.status, sense: sense[..n].to_vec() });
        }
        if h.host_status != 0 || (h.driver_status & !DRIVER_SENSE) != 0 {
            return Err(ScsiError::Io {
                os_error: None,
                message: format!("host status 0x{:02X} driver status 0x{:02X}", h.host_status, h.driver_status),
            });
        }
        let resid = h.resid.max(0) as usize;
        Ok(Xfer { transferred: data.len().saturating_sub(resid) })
    }
}

pub struct LinuxBackend {
    clock: Rc<MonotonicClock>,
}

impl LinuxBackend {
    pub fn new() -> Self {
        LinuxBackend { clock: Rc::new(MonotonicClock::new()) }
    }
}

impl Default for LinuxBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl Backend for LinuxBackend {
    fn hello(&self, _role: &Role) -> HelloInfo {
        // SAFETY: geteuid has no preconditions.
        let root = unsafe { geteuid() } == 0;
        HelloInfo { os: os_name(), backend: "scsi-passthrough", features: vec![], elevated: root, can_elevate: false }
    }
    fn loader_allow(&self) -> Vec<AllowEntry> {
        gate::reference_allow()
    }
    fn clock(&self) -> Rc<dyn Clock> {
        self.clock.clone()
    }
    fn list(&mut self) -> Result<Discovery, HelperError> {
        disc::list()
    }
    fn open(&mut self, c: &Candidate) -> Result<Box<dyn ScsiDevice>, HelperError> {
        open(c)
    }
}
