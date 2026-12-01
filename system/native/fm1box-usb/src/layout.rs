#![forbid(unsafe_code)]
//! Plain `#[repr(C)]` copies of the two OS pass-through structures and the IOCTL arithmetic.
//! Compiled on every OS and feature set so `selftest` and T-H4 can check them anywhere.
//! Pointer fields are `usize` (same size and alignment as a pointer), so this file needs no raw-pointer code.
//!
//! Written from `ntddscsi.h` (SCSI_PASS_THROUGH_DIRECT) and `scsi/sg.h` (sg_io_hdr) as recalled;
//! the sizes asserted (56 and 88 on 64-bit targets) are the documented x64 / LP64 sizes.

/// `ntddscsi.h` SCSI_PASS_THROUGH_DIRECT.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct ScsiPassThroughDirect {
    pub length: u16,
    pub scsi_status: u8,
    pub path_id: u8,
    pub target_id: u8,
    pub lun: u8,
    pub cdb_length: u8,
    pub sense_info_length: u8,
    pub data_in: u8,
    pub data_transfer_length: u32,
    pub time_out_value: u32,
    pub data_buffer: usize,
    pub sense_info_offset: u32,
    pub cdb: [u8; 16],
}

pub const SENSE_LEN: usize = 32;

/// The structure handed to DeviceIoControl: SPTD followed by a 32-byte sense buffer.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct SptdWithSense {
    pub sptd: ScsiPassThroughDirect,
    pub filler: u32,
    pub sense: [u8; SENSE_LEN],
}

pub const SCSI_IOCTL_DATA_OUT: u8 = 0;
pub const SCSI_IOCTL_DATA_IN: u8 = 1;
pub const SCSI_IOCTL_DATA_UNSPECIFIED: u8 = 2;

pub const fn ctl_code(device_type: u32, function: u32, method: u32, access: u32) -> u32 {
    (device_type << 16) | (access << 14) | (function << 2) | method
}

/// IOCTL_SCSI_PASS_THROUGH_DIRECT = CTL_CODE(IOCTL_SCSI_BASE 0x04, 0x0405, METHOD_BUFFERED, FILE_READ_ACCESS | FILE_WRITE_ACCESS).
pub const IOCTL_SCSI_PASS_THROUGH_DIRECT: u32 = ctl_code(0x04, 0x0405, 0, 3);
/// IOCTL_STORAGE_QUERY_PROPERTY = CTL_CODE(IOCTL_STORAGE_BASE 0x2D, 0x0500, METHOD_BUFFERED, FILE_ANY_ACCESS).
pub const IOCTL_STORAGE_QUERY_PROPERTY: u32 = ctl_code(0x2D, 0x0500, 0, 0);

/// `scsi/sg.h` sg_io_hdr (sg_io_hdr_t).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct SgIoHdr {
    pub interface_id: i32,
    pub dxfer_direction: i32,
    pub cmd_len: u8,
    pub mx_sb_len: u8,
    pub iovec_count: u16,
    pub dxfer_len: u32,
    pub dxferp: usize,
    pub cmdp: usize,
    pub sbp: usize,
    pub timeout: u32,
    pub flags: u32,
    pub pack_id: i32,
    pub usr_ptr: usize,
    pub status: u8,
    pub masked_status: u8,
    pub msg_status: u8,
    pub sb_len_wr: u8,
    pub host_status: u16,
    pub driver_status: u16,
    pub resid: i32,
    pub duration: u32,
    pub info: u32,
}

pub const SG_IO: u32 = 0x2285;
pub const SG_DXFER_NONE: i32 = -1;
pub const SG_DXFER_TO_DEV: i32 = -2;
pub const SG_DXFER_FROM_DEV: i32 = -3;

/// The selftest / T-H4 checks: (name, ok).
pub fn checks() -> [(&'static str, bool); 4] {
    let wide = std::mem::size_of::<usize>() == 8;
    [
        ("layout-sptd-56", !wide || std::mem::size_of::<ScsiPassThroughDirect>() == 56),
        ("layout-sg-io-hdr-88", !wide || std::mem::size_of::<SgIoHdr>() == 88),
        ("ioctl-0x4D014", IOCTL_SCSI_PASS_THROUGH_DIRECT == 0x4D014),
        ("ioctl-query-property-0x2D1400", IOCTL_STORAGE_QUERY_PROPERTY == 0x2D1400),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn t_h4_layout() {
        assert_eq!(std::mem::size_of::<ScsiPassThroughDirect>(), 56);
        assert_eq!(std::mem::size_of::<SgIoHdr>(), 88);
        assert_eq!(std::mem::offset_of!(ScsiPassThroughDirect, data_buffer), 24);
        assert_eq!(std::mem::offset_of!(ScsiPassThroughDirect, sense_info_offset), 32);
        assert_eq!(std::mem::offset_of!(ScsiPassThroughDirect, cdb), 36);
        assert_eq!(std::mem::offset_of!(SgIoHdr, dxferp), 16);
        assert_eq!(std::mem::offset_of!(SgIoHdr, status), 64);
        assert_eq!(std::mem::offset_of!(SgIoHdr, resid), 72);
        assert_eq!(IOCTL_SCSI_PASS_THROUGH_DIRECT, 0x4D014);
        for (n, ok) in checks() {
            assert!(ok, "{}", n);
        }
    }
}
