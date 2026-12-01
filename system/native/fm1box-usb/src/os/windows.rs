#![allow(unsafe_code)]
//! Windows backend (spec 3.9): open the matched disk interface path, re-check identity on the handle with
//! IOCTL_STORAGE_QUERY_PROPERTY, then IOCTL_SCSI_PASS_THROUGH_DIRECT with a 32-byte sense buffer. ScsiStatus
//! and sense are checked on every command. No `\\.\PhysicalDriveN`, no volume, no lock, no dismount.
//!
//! Written from `winioctl.h` / `ntddscsi.h` as recalled; NOT validated against a real WL82 disk.

use crate::discover;
use crate::gate::{self, AllowEntry, Cdb};
use crate::json::{obj, Value};
use crate::layout::{
    ScsiPassThroughDirect, SptdWithSense, IOCTL_SCSI_PASS_THROUGH_DIRECT, IOCTL_STORAGE_QUERY_PROPERTY, SCSI_IOCTL_DATA_IN,
    SCSI_IOCTL_DATA_OUT, SCSI_IOCTL_DATA_UNSPECIFIED, SENSE_LEN,
};
use crate::protocol::HelperError;
use crate::rom::Candidate;
use crate::scsi::{Dir, ScsiDevice, ScsiError, Xfer};
use crate::server::{os_name, Backend, Discovery, ElevateRequest, HelloInfo, Role};
use crate::session::{Clock, MonotonicClock};
use std::ffi::c_void;
use std::fs::{File, OpenOptions};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::AsRawHandle;
use std::rc::Rc;

const FILE_SHARE_READ: u32 = 0x1;
const FILE_SHARE_WRITE: u32 = 0x2;
const ERROR_FILE_NOT_FOUND: i32 = 2;
const ERROR_PATH_NOT_FOUND: i32 = 3;
const ERROR_ACCESS_DENIED: i32 = 5;
const ERROR_INVALID_HANDLE: i32 = 6;
const ERROR_SHARING_VIOLATION: i32 = 32;
const ERROR_SEM_TIMEOUT: i32 = 121;
const ERROR_NO_SUCH_DEVICE: i32 = 433;
const ERROR_DEVICE_NOT_CONNECTED: i32 = 1167;
const ERROR_TIMEOUT: i32 = 1460;
const ERROR_DEVICE_REMOVED: i32 = 1617;
/// STORAGE_BUS_TYPE BusTypeUsb.
const BUS_TYPE_USB: u32 = 7;
const PATH_ID: u8 = 0;
const TARGET_ID: u8 = 1;
const LUN: u8 = 0;
const ALIGN: usize = 4096;

#[link(name = "kernel32")]
extern "system" {
    fn DeviceIoControl(
        device: *mut c_void,
        code: u32,
        in_buf: *mut c_void,
        in_size: u32,
        out_buf: *mut c_void,
        out_size: u32,
        returned: *mut u32,
        overlapped: *mut c_void,
    ) -> i32;
}

fn open_error(e: std::io::Error, step: &str) -> HelperError {
    let code = e.raw_os_error();
    match code {
        Some(ERROR_ACCESS_DENIED) => HelperError::new("E_PRIVILEGE", format!("{}: access denied", step))
            .hint("prepare again with elevation (UAC) before entering download mode")
            .os(code),
        Some(ERROR_SHARING_VIOLATION) => {
            HelperError::new("E_DEVICE_BUSY", format!("{}: the disk is in use by another program", step)).os(code)
        }
        _ => HelperError::new("E_OPEN_FAILED", format!("{}: {}", step, e)).os(code),
    }
}

/// IOCTL_STORAGE_QUERY_PROPERTY (StorageDeviceProperty, PropertyStandardQuery): (bus type, vendor, product).
fn query_identity(f: &File) -> Result<(u32, String, String), HelperError> {
    // STORAGE_PROPERTY_QUERY { PropertyId = 0, QueryType = 0, AdditionalParameters[1] } = 12 bytes.
    let mut query = [0u32; 3];
    let mut out = vec![0u8; 1024];
    let mut returned = 0u32;
    // SAFETY: the handle is open; both buffers are valid for the sizes passed.
    let ok = unsafe {
        DeviceIoControl(
            f.as_raw_handle() as *mut c_void,
            IOCTL_STORAGE_QUERY_PROPERTY,
            query.as_mut_ptr() as *mut c_void,
            12,
            out.as_mut_ptr() as *mut c_void,
            out.len() as u32,
            &mut returned,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        let e = std::io::Error::last_os_error();
        return Err(HelperError::new("E_NOT_USB_FM1", format!("storage property query failed: {}", e)).os(e.raw_os_error()));
    }
    let n = (returned as usize).min(out.len());
    let u32_at = |o: usize| if o + 4 <= n { u32::from_le_bytes([out[o], out[o + 1], out[o + 2], out[o + 3]]) } else { 0 };
    let cstr = |o: u32| -> String {
        let o = o as usize;
        if o == 0 || o >= n {
            return String::new();
        }
        let end = out[o..n].iter().position(|&c| c == 0).map_or(n, |p| o + p);
        String::from_utf8_lossy(&out[o..end]).trim().to_string()
    };
    // STORAGE_DEVICE_DESCRIPTOR: VendorIdOffset @12, ProductIdOffset @16, BusType @28.
    Ok((u32_at(28), cstr(u32_at(12)), cstr(u32_at(16))))
}

/// Requires bus type USB and vendor WL82. The product is judged by the INQUIRY that follows, so that a WL82
/// disk with another product gets `E_IDENTITY_CHANGED` as the spec's identity matrix requires.
fn check_identity(f: &File) -> Result<(), HelperError> {
    let (bus, vendor, product) = query_identity(f)?;
    if bus != BUS_TYPE_USB || vendor != gate::EXPECT_VENDOR {
        return Err(HelperError::new(
            "E_NOT_USB_FM1",
            format!("the opened disk reports bus type {} vendor '{}' product '{}', not the USB WL82 disk", bus, vendor, product),
        ));
    }
    Ok(())
}

pub fn open(c: &Candidate) -> Result<Box<dyn ScsiDevice>, HelperError> {
    // 1. Zero-access handle: identity check only.
    let probe = OpenOptions::new()
        .access_mode(0)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .open(&c.path)
        .map_err(|e| open_error(e, "opening the disk for a property query"))?;
    check_identity(&probe)?;
    drop(probe);
    // 2. The session's one read/write handle.
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .open(&c.path)
        .map_err(|e| open_error(e, "opening the disk for pass-through"))?;
    // 3. Re-check on this handle.
    check_identity(&file)?;
    Ok(Box::new(WinDisk { file }))
}

pub struct WinDisk {
    file: File,
}

fn map_ioctl_error(e: std::io::Error) -> ScsiError {
    let code = e.raw_os_error();
    match code {
        Some(ERROR_ACCESS_DENIED) => ScsiError::Privilege { os_error: code, rawio: false },
        Some(ERROR_SEM_TIMEOUT) | Some(ERROR_TIMEOUT) => ScsiError::Timeout,
        Some(ERROR_FILE_NOT_FOUND) | Some(ERROR_PATH_NOT_FOUND) | Some(ERROR_INVALID_HANDLE) | Some(ERROR_NO_SUCH_DEVICE)
        | Some(ERROR_DEVICE_NOT_CONNECTED) | Some(ERROR_DEVICE_REMOVED) => ScsiError::DeviceLost(format!("{}", e)),
        _ => ScsiError::Io { os_error: code, message: format!("pass-through failed: {}", e) },
    }
}

impl ScsiDevice for WinDisk {
    fn execute(&mut self, cdb: &Cdb, dir: Dir, data: &mut [u8], timeout_ms: u32) -> Result<Xfer, ScsiError> {
        let len = data.len();
        if dir == Dir::None && len != 0 {
            return Err(ScsiError::Io { os_error: None, message: "data buffer given for a no-data command".into() });
        }
        // Data buffer aligned to 4,096 bytes.
        let mut backing = vec![0u8; len + ALIGN];
        let off = (ALIGN - (backing.as_ptr() as usize % ALIGN)) % ALIGN;
        let buf = &mut backing[off..off + len];
        if dir == Dir::Out {
            buf.copy_from_slice(data);
        }
        let bytes = cdb.as_bytes();
        let mut s = SptdWithSense::default();
        s.sptd = ScsiPassThroughDirect {
            length: std::mem::size_of::<ScsiPassThroughDirect>() as u16,
            scsi_status: 0,
            path_id: PATH_ID,
            target_id: TARGET_ID,
            lun: LUN,
            cdb_length: bytes.len() as u8,
            sense_info_length: SENSE_LEN as u8,
            data_in: match dir {
                Dir::In => SCSI_IOCTL_DATA_IN,
                Dir::Out => SCSI_IOCTL_DATA_OUT,
                Dir::None => SCSI_IOCTL_DATA_UNSPECIFIED,
            },
            data_transfer_length: len as u32,
            time_out_value: (timeout_ms + 999) / 1000,
            data_buffer: if len > 0 { buf.as_mut_ptr() as usize } else { 0 },
            sense_info_offset: std::mem::offset_of!(SptdWithSense, sense) as u32,
            cdb: Default::default(),
        };
        s.sptd.cdb[..bytes.len()].copy_from_slice(bytes);
        let size = std::mem::size_of::<SptdWithSense>() as u32;
        let mut returned = 0u32;
        let sp = &mut s as *mut SptdWithSense as *mut c_void;
        // SAFETY: `s` and the aligned data buffer outlive this synchronous call; sizes match the structure.
        let ok = unsafe {
            DeviceIoControl(self.file.as_raw_handle() as *mut c_void, IOCTL_SCSI_PASS_THROUGH_DIRECT, sp, size, sp, size, &mut returned, std::ptr::null_mut())
        };
        if ok == 0 {
            return Err(map_ioctl_error(std::io::Error::last_os_error()));
        }
        if s.sptd.scsi_status != 0 {
            let n = (s.sptd.sense_info_length as usize).min(SENSE_LEN);
            return Err(ScsiError::Status { status: s.sptd.scsi_status, sense: s.sense[..n].to_vec() });
        }
        let transferred = (s.sptd.data_transfer_length as usize).min(len);
        if dir == Dir::In {
            data[..transferred].copy_from_slice(&buf[..transferred]);
        }
        Ok(Xfer { transferred })
    }
}

pub struct WindowsBackend {
    clock: Rc<MonotonicClock>,
    elevation: Option<crate::elevate::windows::Launched>,
}

impl WindowsBackend {
    pub fn new() -> Self {
        WindowsBackend { clock: Rc::new(MonotonicClock::new()), elevation: None }
    }
}

impl Default for WindowsBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl Backend for WindowsBackend {
    fn hello(&self, role: &Role) -> HelloInfo {
        HelloInfo {
            os: os_name(),
            backend: "scsi-passthrough",
            features: vec![],
            elevated: crate::elevate::windows::is_elevated(),
            can_elevate: *role == Role::Direct,
        }
    }
    fn loader_allow(&self) -> Vec<AllowEntry> {
        gate::reference_allow()
    }
    fn clock(&self) -> Rc<dyn Clock> {
        self.clock.clone()
    }
    fn list(&mut self) -> Result<Discovery, HelperError> {
        discover::windows::list()
    }
    fn open(&mut self, c: &Candidate) -> Result<Box<dyn ScsiDevice>, HelperError> {
        open(c)
    }
    fn elevate(&mut self, r: &ElevateRequest) -> Result<Value, HelperError> {
        if crate::elevate::windows::is_elevated() {
            return Ok(obj(vec![("launched", false.into()), ("already_elevated", true.into())]));
        }
        if self.elevation.is_some() {
            return Err(HelperError::new("E_BUSY", "an elevated worker was already launched by this process"));
        }
        let l = crate::elevate::windows::launch(r)?;
        let pid = l.pid;
        self.elevation = Some(l);
        Ok(obj(vec![("launched", true.into()), ("pid", pid.into())]))
    }
}
