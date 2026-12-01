#![forbid(unsafe_code)]
//! The gate (spec 3.6): the ONLY definition and constructor of `Cdb`.
//!
//! `Cdb` has private fields, so no other module can build one; `ScsiDevice::execute` accepts only `&Cdb`.
//! Seven CDBs are constructible: TEST UNIT READY, INQUIRY, WRITE_MEMORY (loader upload, bound to the
//! verified blob), JUMP (only with `UploadComplete`), READ_KEY, GET_ONLINE_DEVICE and READ_FLASH
//! (bounds-checked). Flash erase/write (FB00, FB01, FB02, FB04), WRITE_KEY (FC12), SET_FLASH_CMD (FC0D),
//! RUN_APP (FC0C), READ_MEMORY (FD07), GET_USB_BUFF_SIZE (FC14) and every other opcode have no constructor.
//!
//! Evidence: `fm1_rescue.py:45-64` (constants), `:222-263` (`cdb_for`, `write_block`, `start_loader`,
//! `chip`, `read`); `fm1_unbrick.py:981-986` (INQUIRY); `fm1_macusb.py:125-143` (TUR).

use crate::crc16;
use crate::sha256;

pub const FLASH_BYTES: u32 = 0x10_0000;
pub const LOADER_ADDR: u32 = 0x01C0_2000;
pub const LOADER_ARG: u16 = 0x0001;
pub const LOADER_BLOCK: usize = 512;
/// Chunk cap, whatever the loader could report (`fm1_rescue.py:58` hardcodes 512).
pub const MAX_IO: u32 = 512;
pub const READ_KEY_ARG: u32 = 0x00AC_6900;
pub const INQUIRY_LEN: usize = 36;
pub const REPLY_LEN: usize = 16;

pub const EXPECT_USB_VID: u16 = 0x4C4A;
pub const EXPECT_USB_PID: u16 = 0x8057;
pub const EXPECT_VENDOR: &str = "WL82";
pub const EXPECT_PRODUCT: &str = "UBOOT1.00";
pub const CHIP_KEY: u16 = 0x980F;
pub const FLASH_TYPE: u8 = 3;
pub const FLASH_IDS: [u32; 2] = [0x85_6014, 0xB3_6014];

/// The only loader the shipped binary accepts (`fm1_rescue.py:50`, `fm1_unbrick.py:145`).
pub const REFERENCE_LOADER_SHA256: &str = "d41da6126760c9d66660bcc0cac8d27d221806c5e369a8036921efe68dca5376";
pub const REFERENCE_LOADER_BYTES: usize = 24064;

/// Opcode names in the order of `protocol-v1.json`.
pub const OPCODE_NAMES: [&str; 7] = ["00", "12", "FB06", "FB08", "FC09", "FC0A", "FD05"];

const OP_TUR: u8 = 0x00;
const OP_INQUIRY: u8 = 0x12;
const OP_WRITE_MEMORY: u16 = 0xFB06;
const OP_JUMP: u16 = 0xFB08;
const OP_READ_KEY: u16 = 0xFC09;
const OP_ONLINE_DEVICE: u16 = 0xFC0A;
const OP_READ_FLASH: u16 = 0xFD05;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cdb {
    bytes: [u8; 16],
    len: u8,
}

impl Cdb {
    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes[..self.len as usize]
    }
    /// Two-byte vendor opcode, if this is a 16-byte vendor CDB.
    pub fn vendor_opcode(&self) -> Option<u16> {
        if self.len == 16 {
            Some(u16::from_be_bytes([self.bytes[0], self.bytes[1]]))
        } else {
            None
        }
    }
    /// The name used in `cdb_counts` and `opcodes` ("00", "12", "FB06", ...).
    pub fn opcode_name(&self) -> &'static str {
        match self.vendor_opcode() {
            None if self.bytes[0] == OP_TUR => "00",
            None => "12",
            Some(OP_WRITE_MEMORY) => "FB06",
            Some(OP_JUMP) => "FB08",
            Some(OP_READ_KEY) => "FC09",
            Some(OP_ONLINE_DEVICE) => "FC0A",
            Some(OP_READ_FLASH) => "FD05",
            Some(_) => "forbidden", // unreachable: no constructor builds another opcode
        }
    }
    pub fn is_vendor(&self) -> bool {
        self.len == 16
    }
}

fn vendor(op: u16, args: &[u8]) -> Cdb {
    let mut bytes = [0xFFu8; 16];
    bytes[0..2].copy_from_slice(&op.to_be_bytes());
    bytes[2..2 + args.len()].copy_from_slice(args);
    Cdb { bytes, len: 16 }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GateError {
    /// Offset/length outside the flash or the per-CDB cap: `E_RANGE`.
    Range(String),
    /// Loader not in the allowlist: `E_LOADER_REJECTED`.
    LoaderRejected(String),
    /// Upload sequence violated (out of order, incomplete): `E_INTERNAL`.
    Sequence(String),
}

pub fn test_unit_ready() -> Cdb {
    Cdb { bytes: [OP_TUR, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], len: 6 }
}

pub fn inquiry() -> Cdb {
    Cdb { bytes: [OP_INQUIRY, 0, 0, 0, INQUIRY_LEN as u8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], len: 6 }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AllowEntry {
    pub sha256: String,
    pub bytes: usize,
}

pub fn reference_allow() -> Vec<AllowEntry> {
    vec![AllowEntry { sha256: REFERENCE_LOADER_SHA256.to_string(), bytes: REFERENCE_LOADER_BYTES }]
}

/// A loader blob whose length and SHA-256 are in the allowlist. Created only by `VerifiedLoader::check`.
pub struct VerifiedLoader {
    blob: Vec<u8>,
    sha256: String,
}

impl VerifiedLoader {
    pub fn check(blob: Vec<u8>, allow: &[AllowEntry]) -> Result<VerifiedLoader, GateError> {
        if blob.is_empty() || blob.len() > 65536 {
            return Err(GateError::LoaderRejected(format!("loader of {} bytes is not allowed", blob.len())));
        }
        let sha = sha256::digest_hex(&blob);
        if allow.iter().any(|a| a.bytes == blob.len() && a.sha256 == sha) {
            Ok(VerifiedLoader { blob, sha256: sha })
        } else {
            Err(GateError::LoaderRejected(format!(
                "loader {} bytes sha256 {} is not in the compiled allowlist",
                blob.len(),
                sha
            )))
        }
    }
    pub fn bytes(&self) -> usize {
        self.blob.len()
    }
    pub fn sha256(&self) -> &str {
        &self.sha256
    }
    pub fn blocks(&self) -> usize {
        (self.blob.len() + LOADER_BLOCK - 1) / LOADER_BLOCK
    }
}

/// WRITE_MEMORY for block `index` of the verified blob: `FB 06`, addr u32 BE = 0x01C02000 + 512*index,
/// len u16 BE, `00`, CRC-16/XMODEM of the data u16 LE at bytes 9..10, `FF` x5. The data slice returned is
/// always the corresponding slice of the verified blob (the caller cannot substitute other bytes).
pub fn loader_block(v: &VerifiedLoader, index: usize) -> Result<(Cdb, &[u8]), GateError> {
    let start = index.checked_mul(LOADER_BLOCK).ok_or_else(|| GateError::Range("block index".into()))?;
    if start >= v.blob.len() {
        return Err(GateError::Range(format!("loader block {} is beyond the {}-byte blob", index, v.blob.len())));
    }
    let end = (start + LOADER_BLOCK).min(v.blob.len());
    let data = &v.blob[start..end];
    let mut args = [0u8; 9];
    args[0..4].copy_from_slice(&(LOADER_ADDR + start as u32).to_be_bytes());
    args[4..6].copy_from_slice(&(data.len() as u16).to_be_bytes());
    args[6] = 0;
    args[7..9].copy_from_slice(&crc16::xmodem(data).to_le_bytes());
    Ok((vendor(OP_WRITE_MEMORY, &args), data))
}

/// Upload sequencing: blocks must be acknowledged in order 0..n-1; only then `finish` yields `UploadComplete`.
pub struct UploadProgress {
    next: usize,
    total: usize,
    sha256: String,
}

impl UploadProgress {
    pub fn new(v: &VerifiedLoader) -> UploadProgress {
        UploadProgress { next: 0, total: v.blocks(), sha256: v.sha256.clone() }
    }
    pub fn next_index(&self) -> Option<usize> {
        if self.next < self.total {
            Some(self.next)
        } else {
            None
        }
    }
    /// Called by the upload routine after the device accepted block `index`.
    pub fn acknowledge(&mut self, v: &VerifiedLoader, index: usize) -> Result<(), GateError> {
        if v.sha256 != self.sha256 || index != self.next {
            return Err(GateError::Sequence(format!("block {} acknowledged out of order", index)));
        }
        self.next += 1;
        Ok(())
    }
    pub fn finish(self) -> Result<UploadComplete, GateError> {
        if self.next == self.total && self.total > 0 {
            Ok(UploadComplete { _sealed: () })
        } else {
            Err(GateError::Sequence(format!("{} of {} blocks uploaded", self.next, self.total)))
        }
    }
}

/// Proof that every block of a verified loader was sent and acknowledged. Created only by `UploadProgress::finish`.
pub struct UploadComplete {
    _sealed: (),
}

/// JUMP: `FB 08`, `01 C0 20 00`, `00 01`, `FF` x8. 16 bytes in.
pub fn jump(_proof: &UploadComplete) -> Cdb {
    let mut args = [0u8; 6];
    args[0..4].copy_from_slice(&LOADER_ADDR.to_be_bytes());
    args[4..6].copy_from_slice(&LOADER_ARG.to_be_bytes());
    vendor(OP_JUMP, &args)
}

/// READ_KEY: `FC 09`, `00 AC 69 00`, `FF` x10. 16 bytes in.
pub fn read_key() -> Cdb {
    vendor(OP_READ_KEY, &READ_KEY_ARG.to_be_bytes())
}

/// GET_ONLINE_DEVICE: `FC 0A`, `FF` x14. 16 bytes in.
pub fn online_device() -> Cdb {
    vendor(OP_ONLINE_DEVICE, &[])
}

/// READ_FLASH: `FD 05`, addr u32 BE, len u16 BE, `FF` x8; `offset + len <= 0x100000`, `1 <= len <= 512`.
pub fn read_flash(offset: u32, len: u32) -> Result<Cdb, GateError> {
    if len == 0 || len > MAX_IO {
        return Err(GateError::Range(format!("READ_FLASH length {} outside 1..=512", len)));
    }
    match offset.checked_add(len) {
        Some(end) if end <= FLASH_BYTES => {}
        _ => return Err(GateError::Range(format!("READ_FLASH 0x{:X}+{} past 0x100000", offset, len))),
    }
    let mut args = [0u8; 6];
    args[0..4].copy_from_slice(&offset.to_be_bytes());
    args[4..6].copy_from_slice(&(len as u16).to_be_bytes());
    Ok(vendor(OP_READ_FLASH, &args))
}

/// The vendor constructors that exist, by two-byte opcode.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VendorConstructor {
    WriteMemory,
    Jump,
    ReadKey,
    OnlineDevice,
    ReadFlash,
}

/// Lookup used by T-H3 and by any request that would need an opcode: `None` means `E_OPCODE_FORBIDDEN`.
pub fn vendor_constructor(op: u16) -> Option<VendorConstructor> {
    match op {
        OP_WRITE_MEMORY => Some(VendorConstructor::WriteMemory),
        OP_JUMP => Some(VendorConstructor::Jump),
        OP_READ_KEY => Some(VendorConstructor::ReadKey),
        OP_ONLINE_DEVICE => Some(VendorConstructor::OnlineDevice),
        OP_READ_FLASH => Some(VendorConstructor::ReadFlash),
        _ => None,
    }
}

/// Golden vectors (T-H1; also run by `selftest`). Returns the names of failed vectors.
pub fn golden_failures() -> Vec<&'static str> {
    let mut failed = Vec::new();
    let ff = |n: usize| vec![0xFFu8; n];
    let cat = |a: &[u8], b: Vec<u8>| {
        let mut v = a.to_vec();
        v.extend(b);
        v
    };
    if test_unit_ready().as_bytes() != [0, 0, 0, 0, 0, 0] {
        failed.push("cdb-tur");
    }
    if inquiry().as_bytes() != [0x12, 0, 0, 0, 0x24, 0] {
        failed.push("cdb-inquiry");
    }
    match read_flash(0x012345, 512) {
        Ok(c) if c.as_bytes() == cat(&[0xFD, 0x05, 0x00, 0x01, 0x23, 0x45, 0x02, 0x00], ff(8)).as_slice() => {}
        _ => failed.push("cdb-read-flash"),
    }
    if read_key().as_bytes() != cat(&[0xFC, 0x09, 0x00, 0xAC, 0x69, 0x00], ff(10)).as_slice() {
        failed.push("cdb-read-key");
    }
    if online_device().as_bytes() != cat(&[0xFC, 0x0A], ff(14)).as_slice() {
        failed.push("cdb-online-device");
    }
    if jump(&UploadComplete { _sealed: () }).as_bytes()
        != cat(&[0xFB, 0x08, 0x01, 0xC0, 0x20, 0x00, 0x00, 0x01], ff(8)).as_slice()
    {
        failed.push("cdb-jump");
    }
    // WRITE_MEMORY over a 600-byte blob: block 1 is 88 bytes at 0x01C02200, CRC LE at bytes 9..10.
    let blob: Vec<u8> = (0..600u32).map(|i| (i * 7 + 3) as u8).collect();
    let crc = crc16::xmodem(&blob[512..]);
    let v = VerifiedLoader { sha256: sha256::digest_hex(&blob), blob };
    match loader_block(&v, 1) {
        Ok((c, d))
            if d.len() == 88
                && c.as_bytes()
                    == cat(
                        &[0xFB, 0x06, 0x01, 0xC0, 0x22, 0x00, 0x00, 0x58, 0x00, (crc & 0xFF) as u8, (crc >> 8) as u8],
                        ff(5),
                    )
                    .as_slice() => {}
        _ => failed.push("cdb-write-memory"),
    }
    failed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic(n: usize) -> (Vec<u8>, Vec<AllowEntry>) {
        let blob: Vec<u8> = (0..n).map(|i| (i * 31 + 5) as u8).collect();
        let allow = vec![AllowEntry { sha256: sha256::digest_hex(&blob), bytes: n }];
        (blob, allow)
    }

    #[test]
    fn t_h1_cdb_golden_vectors() {
        assert!(golden_failures().is_empty(), "{:?}", golden_failures());
    }

    #[test]
    fn t_h3_only_read_path_opcodes_have_constructors() {
        let mut have = Vec::new();
        for op in 0..=0xFFFFu32 {
            if vendor_constructor(op as u16).is_some() {
                have.push(op as u16);
            }
        }
        assert_eq!(have, vec![0xFB06, 0xFB08, 0xFC09, 0xFC0A, 0xFD05]);
        for forbidden in [0xFB00u16, 0xFB01, 0xFB02, 0xFB04, 0xFC12, 0xFC0D, 0xFC0C, 0xFD07, 0xFC14] {
            assert!(vendor_constructor(forbidden).is_none(), "{:04X}", forbidden);
        }
        // Every CDB that can be built names an allowlisted opcode.
        let (blob, allow) = synthetic(1500);
        let v = VerifiedLoader::check(blob, &allow).unwrap();
        let mut built = vec![test_unit_ready(), inquiry(), read_key(), online_device(), read_flash(0, 512).unwrap()];
        built.push(loader_block(&v, 0).unwrap().0);
        for c in &built {
            assert!(OPCODE_NAMES.contains(&c.opcode_name()));
            if let Some(op) = c.vendor_opcode() {
                assert!(vendor_constructor(op).is_some());
            }
        }
    }

    #[test]
    fn t_h3_read_flash_bounds() {
        assert!(read_flash(0, 0).is_err());
        assert!(read_flash(0, 513).is_err());
        assert!(read_flash(0x100000 - 512, 512).is_ok());
        assert!(read_flash(0x100000 - 511, 512).is_err());
        assert!(read_flash(0x100000, 1).is_err());
        assert!(read_flash(u32::MAX, 1).is_err());
        assert!(read_flash(0xFFFFF, 1).is_ok());
    }

    #[test]
    fn t_h3_loader_bound_to_blob_and_jump_needs_complete_upload() {
        let (blob, allow) = synthetic(1500);
        assert!(VerifiedLoader::check(blob.clone(), &reference_allow()).is_err());
        let mut tampered = blob.clone();
        tampered[0] ^= 1;
        assert!(VerifiedLoader::check(tampered, &allow).is_err());
        let v = VerifiedLoader::check(blob.clone(), &allow).unwrap();
        assert_eq!(v.blocks(), 3);
        assert!(loader_block(&v, 3).is_err());
        let (_, last) = loader_block(&v, 2).unwrap();
        assert_eq!(last, &blob[1024..]);
        let mut up = UploadProgress::new(&v);
        assert!(up.acknowledge(&v, 1).is_err(), "out of order");
        up.acknowledge(&v, 0).unwrap();
        up.acknowledge(&v, 1).unwrap();
        assert!(UploadProgress { next: 2, total: 3, sha256: v.sha256.clone() }.finish().is_err());
        up.acknowledge(&v, 2).unwrap();
        assert_eq!(up.next_index(), None);
        let done = up.finish().unwrap();
        assert_eq!(jump(&done).vendor_opcode(), Some(0xFB08));
        // `jump` cannot be called without an `UploadComplete`; that type has a private field and its only
        // constructor outside this module is `UploadProgress::finish` (compile-time property, documented).
    }
}
