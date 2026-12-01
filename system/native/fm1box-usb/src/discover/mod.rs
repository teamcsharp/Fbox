#![deny(unsafe_code)]
//! Metadata-only discovery: no device handle is opened and no SCSI command is sent (spec 3.5 `list`, 3.9).

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(windows)]
pub mod windows;

/// Parses `VEN_xxx` / `PROD_yyy` out of a USBSTOR instance id such as
/// `USBSTOR\DISK&VEN_WL82&PROD_UBOOT1.00&REV_1.00\7&2A...&0` (USBSTOR writes spaces as `_`).
pub fn parse_usbstor_id(id: &str) -> (String, String) {
    let field = |key: &str| -> String {
        let up = id.to_ascii_uppercase();
        match up.find(key) {
            Some(i) => {
                let rest = &id[i + key.len()..];
                let end = rest.find(['&', '\\']).unwrap_or(rest.len());
                rest[..end].replace('_', " ").trim().to_string()
            }
            None => String::new(),
        }
    };
    (field("VEN_"), field("PROD_"))
}

/// True when `id` is the USB device 4C4A:8057 (`USB\VID_4C4A&PID_8057...`, case-insensitive).
pub fn is_rom_usb_id(id: &str) -> bool {
    id.to_ascii_uppercase().starts_with("USB\\VID_4C4A&PID_8057")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn usbstor_ids() {
        assert_eq!(
            parse_usbstor_id("USBSTOR\\DISK&VEN_WL82&PROD_UBOOT1.00&REV_1.00\\7&2a1b&0&ABC&0"),
            ("WL82".to_string(), "UBOOT1.00".to_string())
        );
        assert_eq!(parse_usbstor_id("USBSTOR\\Disk&Ven_SanDisk&Prod_Ultra_USB_3.0&Rev_1.00\\x").1, "Ultra USB 3.0");
        assert_eq!(parse_usbstor_id("SCSI\\DISK&VEN_NVME").1, "");
        assert!(is_rom_usb_id("USB\\VID_4C4A&PID_8057\\5&1234"));
        assert!(is_rom_usb_id("usb\\vid_4c4a&pid_8057\\x"));
        assert!(!is_rom_usb_id("USB\\VID_4C4A&PID_C755\\x"));
        assert!(!is_rom_usb_id("USBSTOR\\VID_4C4A&PID_8057"));
    }
}
