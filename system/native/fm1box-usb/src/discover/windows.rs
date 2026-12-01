#![allow(unsafe_code)]
//! Windows discovery (spec 3.9): SetupAPI enumeration of GUID_DEVINTERFACE_DISK, then at most three
//! `CM_Get_Parent` steps per disk looking for `USB\VID_4C4A&PID_8057`. Only device ids are read; no device
//! handle is opened and nothing is sent. Disks without that ancestor are only counted.
//!
//! Declarations written from `setupapi.h` / `cfgmgr32.h` (x64 layouts); unverified on a real WL82 disk.

use super::{is_rom_usb_id, parse_usbstor_id};
use crate::gate;
use crate::protocol::HelperError;
use crate::rom::Candidate;
use crate::server::Discovery;
use std::ffi::c_void;

#[repr(C)]
#[derive(Clone, Copy)]
struct Guid {
    d1: u32,
    d2: u16,
    d3: u16,
    d4: [u8; 8],
}

/// {53F56307-B6BF-11D0-94F2-00A0C91EFB8B}
const GUID_DEVINTERFACE_DISK: Guid =
    Guid { d1: 0x53F5_6307, d2: 0xB6BF, d3: 0x11D0, d4: [0x94, 0xF2, 0x00, 0xA0, 0xC9, 0x1E, 0xFB, 0x8B] };

const DIGCF_PRESENT: u32 = 0x2;
const DIGCF_DEVICEINTERFACE: u32 = 0x10;
const ERROR_NO_MORE_ITEMS: i32 = 259;
const CR_SUCCESS: u32 = 0;
const MAX_DEVICE_ID_LEN: usize = 200;
const ANCESTOR_STEPS: usize = 3;

#[repr(C)]
struct SpDeviceInterfaceData {
    cb_size: u32,
    interface_class_guid: Guid,
    flags: u32,
    reserved: usize,
}

#[repr(C)]
struct SpDevinfoData {
    cb_size: u32,
    class_guid: Guid,
    dev_inst: u32,
    reserved: usize,
}

#[link(name = "setupapi")]
extern "system" {
    fn SetupDiGetClassDevsW(class_guid: *const Guid, enumerator: *const u16, parent: *mut c_void, flags: u32) -> *mut c_void;
    fn SetupDiEnumDeviceInterfaces(
        set: *mut c_void,
        devinfo: *mut SpDevinfoData,
        guid: *const Guid,
        index: u32,
        data: *mut SpDeviceInterfaceData,
    ) -> i32;
    fn SetupDiGetDeviceInterfaceDetailW(
        set: *mut c_void,
        data: *mut SpDeviceInterfaceData,
        detail: *mut c_void,
        detail_size: u32,
        required: *mut u32,
        devinfo: *mut SpDevinfoData,
    ) -> i32;
    fn SetupDiDestroyDeviceInfoList(set: *mut c_void) -> i32;
}

#[link(name = "cfgmgr32")]
extern "system" {
    fn CM_Get_Parent(parent: *mut u32, devinst: u32, flags: u32) -> u32;
    fn CM_Get_Device_IDW(devinst: u32, buffer: *mut u16, len: u32, flags: u32) -> u32;
}

struct InfoSet(*mut c_void);

impl Drop for InfoSet {
    fn drop(&mut self) {
        // SAFETY: the set came from SetupDiGetClassDevsW and is destroyed exactly once.
        unsafe {
            SetupDiDestroyDeviceInfoList(self.0);
        }
    }
}

fn device_id(devinst: u32) -> Option<String> {
    let mut buf = [0u16; MAX_DEVICE_ID_LEN + 1];
    // SAFETY: the buffer is valid for MAX_DEVICE_ID_LEN + 1 UTF-16 units.
    let cr = unsafe { CM_Get_Device_IDW(devinst, buf.as_mut_ptr(), buf.len() as u32, 0) };
    if cr != CR_SUCCESS {
        return None;
    }
    let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..n]))
}

fn rom_ancestor(devinst: u32) -> Option<String> {
    let mut cur = devinst;
    for _ in 0..ANCESTOR_STEPS {
        let mut parent = 0u32;
        // SAFETY: `parent` is a valid out pointer.
        if unsafe { CM_Get_Parent(&mut parent, cur, 0) } != CR_SUCCESS {
            return None;
        }
        let id = device_id(parent)?;
        if is_rom_usb_id(&id) {
            return Some(id);
        }
        cur = parent;
    }
    None
}

fn interface_path(set: *mut c_void, ifd: &mut SpDeviceInterfaceData, dev: &mut SpDevinfoData) -> Option<String> {
    let mut required = 0u32;
    // SAFETY: size query with a null buffer; `required` is a valid out pointer.
    unsafe {
        SetupDiGetDeviceInterfaceDetailW(set, ifd, std::ptr::null_mut(), 0, &mut required, std::ptr::null_mut());
    }
    if !(8..=65536).contains(&required) {
        return None;
    }
    // u64 backing gives the 8-byte alignment SP_DEVICE_INTERFACE_DETAIL_DATA_W needs.
    let words = (required as usize + 7) / 8 + 1;
    let mut buf = vec![0u64; words];
    let bytes = words * 8;
    // SAFETY: the first field is a DWORD cbSize; 8 is its documented value on 64-bit Windows.
    unsafe {
        *(buf.as_mut_ptr() as *mut u32) = if std::mem::size_of::<usize>() == 8 { 8 } else { 6 };
    }
    // SAFETY: buffer of `bytes` bytes, valid for the call; out pointers valid.
    let ok = unsafe {
        SetupDiGetDeviceInterfaceDetailW(set, ifd, buf.as_mut_ptr() as *mut c_void, bytes as u32, std::ptr::null_mut(), dev)
    };
    if ok == 0 {
        return None;
    }
    // DevicePath starts at byte offset 4 and is NUL-terminated UTF-16.
    let max_units = (bytes - 4) / 2;
    // SAFETY: reading `max_units` u16 values inside the buffer; offset 4 is 2-byte aligned.
    let units = unsafe { std::slice::from_raw_parts((buf.as_ptr() as *const u8).add(4) as *const u16, max_units) };
    let n = units.iter().position(|&c| c == 0).unwrap_or(max_units);
    Some(String::from_utf16_lossy(&units[..n]))
}

pub fn list() -> Result<Discovery, HelperError> {
    // SAFETY: valid GUID pointer, null enumerator and parent window.
    let set = unsafe {
        SetupDiGetClassDevsW(&GUID_DEVINTERFACE_DISK, std::ptr::null(), std::ptr::null_mut(), DIGCF_PRESENT | DIGCF_DEVICEINTERFACE)
    };
    if set as isize == -1 || set.is_null() {
        let e = std::io::Error::last_os_error();
        return Err(HelperError::new("E_IO", format!("SetupDiGetClassDevsW failed: {}", e)).os(e.raw_os_error()));
    }
    let set = InfoSet(set);
    let mut out = Discovery { candidates: Vec::new(), other_disks_skipped: 0 };
    let mut index = 0u32;
    loop {
        let mut ifd = SpDeviceInterfaceData {
            cb_size: std::mem::size_of::<SpDeviceInterfaceData>() as u32,
            interface_class_guid: GUID_DEVINTERFACE_DISK,
            flags: 0,
            reserved: 0,
        };
        // SAFETY: valid set, GUID and out structure with cbSize set.
        let ok = unsafe { SetupDiEnumDeviceInterfaces(set.0, std::ptr::null_mut(), &GUID_DEVINTERFACE_DISK, index, &mut ifd) };
        if ok == 0 {
            let e = std::io::Error::last_os_error();
            if e.raw_os_error() == Some(ERROR_NO_MORE_ITEMS) {
                break;
            }
            return Err(HelperError::new("E_IO", format!("SetupDiEnumDeviceInterfaces failed: {}", e)).os(e.raw_os_error()));
        }
        index += 1;
        let mut dev = SpDevinfoData {
            cb_size: std::mem::size_of::<SpDevinfoData>() as u32,
            class_guid: GUID_DEVINTERFACE_DISK,
            dev_inst: 0,
            reserved: 0,
        };
        let path = match interface_path(set.0, &mut ifd, &mut dev) {
            Some(p) => p,
            None => {
                out.other_disks_skipped += 1;
                continue;
            }
        };
        if rom_ancestor(dev.dev_inst).is_none() {
            out.other_disks_skipped += 1;
            continue;
        }
        let instance = device_id(dev.dev_inst).unwrap_or_default();
        let (os_vendor, os_product) = parse_usbstor_id(&instance);
        out.candidates.push(Candidate {
            path,
            instance,
            vid: gate::EXPECT_USB_VID,
            pid: gate::EXPECT_USB_PID,
            os_vendor,
            os_product,
            source: "setupapi",
        });
    }
    Ok(out)
}
