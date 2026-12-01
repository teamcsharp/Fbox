#![allow(unsafe_code)]
//! Linux discovery (spec 3.9), UNTESTED: never compiled on the development host (Windows only).
//! Reads `/sys/class/scsi_generic/sgN/device/{vendor,model}` and requires a USB ancestor with
//! `idVendor` 4c4a and `idProduct` 8057 (`fm1_unbrick.py:497-526`). No device node is opened.
//! (No `unsafe` is used here; the header matches the spec's file table.)

use crate::gate;
use crate::protocol::HelperError;
use crate::rom::Candidate;
use crate::server::Discovery;
use std::fs;
use std::path::{Path, PathBuf};

pub const SG_CLASS: &str = "/sys/class/scsi_generic";

pub fn read_attr(p: &Path) -> String {
    fs::read_to_string(p).map(|s| s.trim().to_string()).unwrap_or_default()
}

/// The closest ancestor of `dev` that has `idVendor`/`idProduct` (the USB device), as (vid, pid).
pub fn usb_ancestor(dev: &Path) -> Option<(u16, u16)> {
    for a in dev.ancestors() {
        let v = a.join("idVendor");
        let p = a.join("idProduct");
        if v.is_file() && p.is_file() {
            let vid = u16::from_str_radix(&read_attr(&v), 16).ok()?;
            let pid = u16::from_str_radix(&read_attr(&p), 16).ok()?;
            return Some((vid, pid));
        }
    }
    None
}

pub fn sg_names() -> Result<Vec<String>, HelperError> {
    let base = Path::new(SG_CLASS);
    if !base.is_dir() {
        return Err(HelperError::new("E_NO_SG_DRIVER", "/sys/class/scsi_generic is missing").hint("sudo modprobe sg"));
    }
    let mut names: Vec<String> = fs::read_dir(base)
        .map_err(|e| HelperError::new("E_IO", format!("cannot read {}: {}", SG_CLASS, e)).os(e.raw_os_error()))?
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.len() > 2 && n.starts_with("sg") && n[2..].bytes().all(|c| c.is_ascii_digit()))
        .collect();
    names.sort_by_key(|n| (n.len(), n.clone()));
    Ok(names)
}

pub fn device_dir(name: &str) -> Option<PathBuf> {
    fs::canonicalize(Path::new(SG_CLASS).join(name).join("device")).ok()
}

pub fn list() -> Result<Discovery, HelperError> {
    let mut out = Discovery { candidates: Vec::new(), other_disks_skipped: 0 };
    for name in sg_names()? {
        let real = match device_dir(&name) {
            Some(r) => r,
            None => {
                out.other_disks_skipped += 1;
                continue;
            }
        };
        if usb_ancestor(&real) != Some((gate::EXPECT_USB_VID, gate::EXPECT_USB_PID)) {
            out.other_disks_skipped += 1;
            continue;
        }
        out.candidates.push(Candidate {
            path: format!("/dev/{}", name),
            instance: real.to_string_lossy().into_owned(),
            vid: gate::EXPECT_USB_VID,
            pid: gate::EXPECT_USB_PID,
            os_vendor: read_attr(&real.join("vendor")),
            os_product: read_attr(&real.join("model")),
            source: "sysfs",
        });
    }
    Ok(out)
}
