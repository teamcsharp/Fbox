#![forbid(unsafe_code)]
//! Typestates `Candidate -> IdentifiedRom -> LoaderStarted -> LoaderSession` (spec 3.1, 3.5 `open`).
//! `read_flash` exists only on `LoaderSession`; the loader can be started only from an `IdentifiedRom`
//! (exact INQUIRY match) with an `UploadComplete` proof; a session exists only after chip key 0x980F and a
//! known JEDEC id. Every vendor CDB goes through `Link::exec`, which counts it, checks ScsiStatus/sense
//! (backend) and transfer length, and never retries.

use crate::gate::{self, Cdb, UploadComplete, UploadProgress, VerifiedLoader};
use crate::jlcipher;
use crate::protocol::HelperError;
use crate::scsi::{Dir, ScsiDevice, ScsiError, CDB_TIMEOUT_MS};
use crate::session::{Clock, Counters, KeepaliveMode};
use std::cell::RefCell;
use std::rc::Rc;

/// A disk whose USB ancestor is 4C4A:8057, found from OS metadata only.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Candidate {
    pub path: String,
    pub instance: String,
    pub vid: u16,
    pub pid: u16,
    pub os_vendor: String,
    pub os_product: String,
    pub source: &'static str,
}

/// The single handle of a session plus the shared counters.
pub struct Link {
    dev: Box<dyn ScsiDevice>,
    counters: Rc<RefCell<Counters>>,
    clock: Rc<dyn Clock>,
}

pub fn map_scsi_error(e: ScsiError) -> HelperError {
    match e {
        ScsiError::Timeout => HelperError::new("E_TIMEOUT", "the device did not answer within 5,000 ms"),
        ScsiError::DeviceLost(r) => HelperError::new("E_DEVICE_LOST", format!("device lost: {}", r)),
        ScsiError::Status { status, sense } => {
            let mut h = HelperError::new("E_SCSI_STATUS", format!("SCSI status 0x{:02X}", status));
            h.scsi_status = Some(status);
            if !sense.is_empty() {
                h.sense = Some(sense);
            }
            h
        }
        ScsiError::Io { os_error, message } => HelperError::new("E_IO", message).os(os_error),
        ScsiError::Privilege { os_error, rawio } => {
            if rawio {
                HelperError::new("E_PRIVILEGE_RAWIO", crate::protocol::LINUX_PRIVILEGE_MESSAGE).os(os_error)
            } else {
                HelperError::new("E_PRIVILEGE", "the OS refused the pass-through command (access denied)").os(os_error)
            }
        }
    }
}

impl Link {
    pub fn new(dev: Box<dyn ScsiDevice>, counters: Rc<RefCell<Counters>>, clock: Rc<dyn Clock>) -> Link {
        Link { dev, counters, clock }
    }

    /// Executes one CDB. Returns the number of bytes transferred. Exactly one attempt.
    pub fn exec(&mut self, cdb: &Cdb, dir: Dir, data: &mut [u8]) -> Result<usize, HelperError> {
        *self.counters.borrow_mut().cdb.entry(cdb.opcode_name()).or_insert(0) += 1;
        let r = self.dev.execute(cdb, dir, data, CDB_TIMEOUT_MS);
        self.counters.borrow_mut().last_cdb_done_ms = self.clock.now_ms();
        match r {
            Ok(x) => Ok(x.transferred),
            Err(e) => Err(map_scsi_error(e)),
        }
    }

    /// A data-in CDB that must return exactly `data.len()` bytes.
    fn exec_in_exact(&mut self, cdb: &Cdb, data: &mut [u8]) -> Result<(), HelperError> {
        let n = self.exec(cdb, Dir::In, data)?;
        if n != data.len() {
            return Err(HelperError::new(
                "E_SHORT_READ",
                format!("{} returned {} of {} bytes", cdb.opcode_name(), n, data.len()),
            ));
        }
        Ok(())
    }

    /// A 16-byte vendor reply; checks the 2-byte opcode echo; returns the 14-byte payload.
    fn vendor16(&mut self, cdb: &Cdb) -> Result<[u8; 14], HelperError> {
        let mut r = [0u8; gate::REPLY_LEN];
        self.exec_in_exact(cdb, &mut r)?;
        let want = cdb.vendor_opcode().unwrap_or(0);
        let got = u16::from_be_bytes([r[0], r[1]]);
        if got != want {
            return Err(HelperError::new(
                "E_ECHO_MISMATCH",
                format!("command {:04X} answered as {:04X}", want, got),
            ));
        }
        let mut p = [0u8; 14];
        p.copy_from_slice(&r[2..]);
        Ok(p)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Identity {
    pub vendor: String,
    pub product: String,
    pub revision: String,
}

fn trim_field(b: &[u8]) -> String {
    let s: String = b.iter().map(|&c| if (0x20..0x7F).contains(&c) { c as char } else { ' ' }).collect();
    s.trim().to_string()
}

pub fn parse_inquiry(buf: &[u8; gate::INQUIRY_LEN]) -> Identity {
    Identity { vendor: trim_field(&buf[8..16]), product: trim_field(&buf[16..32]), revision: trim_field(&buf[32..36]) }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Match,
    /// WL82 with another product: `E_IDENTITY_CHANGED`.
    Changed,
    /// Anything else: `E_IDENTITY_MISMATCH`.
    Mismatch,
}

pub fn judge(id: &Identity) -> Verdict {
    if id.vendor == gate::EXPECT_VENDOR && id.product == gate::EXPECT_PRODUCT {
        Verdict::Match
    } else if id.vendor == gate::EXPECT_VENDOR {
        Verdict::Changed
    } else {
        Verdict::Mismatch
    }
}

/// One standard INQUIRY (`12 00 00 00 24 00`, 36 bytes in).
pub fn inquiry(link: &mut Link) -> Result<Identity, HelperError> {
    let mut buf = [0u8; gate::INQUIRY_LEN];
    link.exec_in_exact(&gate::inquiry(), &mut buf)?;
    Ok(parse_inquiry(&buf))
}

pub fn identity_error(v: Verdict, id: &Identity) -> HelperError {
    match v {
        Verdict::Changed => HelperError::new(
            "E_IDENTITY_CHANGED",
            format!("device answers WL82 '{}', not UBOOT1.00", id.product),
        )
        .hint("power-cycle the unit and enter download mode again"),
        _ => HelperError::new(
            "E_IDENTITY_MISMATCH",
            format!("device answers '{}' '{}', not WL82 UBOOT1.00; not touching it", id.vendor, id.product),
        ),
    }
}

/// A candidate whose INQUIRY matched WL82 / UBOOT1.00 exactly, on the session's one handle.
pub struct IdentifiedRom {
    link: Link,
    pub candidate: Candidate,
    pub identity: Identity,
}

impl IdentifiedRom {
    /// Sends the standard INQUIRY on `link` (nothing else before it) and requires an exact match.
    pub fn establish(mut link: Link, candidate: Candidate) -> Result<IdentifiedRom, HelperError> {
        let identity = inquiry(&mut link)?;
        match judge(&identity) {
            Verdict::Match => Ok(IdentifiedRom { link, candidate, identity }),
            v => Err(identity_error(v, &identity)),
        }
    }

    /// WRITE_MEMORY of block `index` of the verified loader; acknowledges it in `progress` on success.
    pub fn send_block(&mut self, v: &VerifiedLoader, progress: &mut UploadProgress, index: usize) -> Result<usize, HelperError> {
        let (cdb, data) = gate::loader_block(v, index).map_err(|e| HelperError::new("E_INTERNAL", format!("{:?}", e)))?;
        let mut buf = data.to_vec();
        let n = self.link.exec(&cdb, Dir::Out, &mut buf)?;
        if n != buf.len() {
            return Err(HelperError::new("E_LOADER_START", format!("loader block {} sent {} of {} bytes", index, n, buf.len())));
        }
        progress.acknowledge(v, index).map_err(|e| HelperError::new("E_INTERNAL", format!("{:?}", e)))?;
        Ok(buf.len())
    }

    /// JUMP to 0x01C02000 with arg 1. Needs the proof that the whole verified blob was uploaded.
    pub fn start_loader(mut self, proof: &UploadComplete) -> Result<LoaderStarted, HelperError> {
        self.link.vendor16(&gate::jump(proof))?;
        Ok(LoaderStarted { link: self.link, candidate: self.candidate, identity: self.identity })
    }
}

/// The RAM loader was started; not yet proven to be an FM-1.
pub struct LoaderStarted {
    link: Link,
    candidate: Candidate,
    identity: Identity,
}

impl LoaderStarted {
    /// READ_KEY must decode to 0x980F (`E_CHIP_KEY`); GET_ONLINE_DEVICE must give type 3 and a known
    /// JEDEC id (`E_FLASH_ID`). No override.
    pub fn check_chip(mut self) -> Result<LoaderSession, HelperError> {
        let p = self.link.vendor16(&gate::read_key())?;
        let key = jlcipher::decode_chip_key(&p);
        if key != gate::CHIP_KEY {
            return Err(HelperError::new(
                "E_CHIP_KEY",
                format!("chip key 0x{:04X} is not the FM-1's 0x980F; flash is not read", key),
            ));
        }
        let (flash_type, jedec) = online_device(&mut self.link)?;
        if flash_type != gate::FLASH_TYPE || !gate::FLASH_IDS.contains(&jedec) {
            return Err(HelperError::new(
                "E_FLASH_ID",
                format!("flash type {} id 0x{:06X} is not a known FM-1 flash (type 3, 0x856014 or 0xB36014)", flash_type, jedec),
            ));
        }
        Ok(LoaderSession {
            link: self.link,
            candidate: self.candidate,
            identity: self.identity,
            chip_key: key,
            flash_type,
            jedec,
        })
    }
}

fn online_device(link: &mut Link) -> Result<(u8, u32), HelperError> {
    let p = link.vendor16(&gate::online_device())?;
    Ok((p[0], u32::from_le_bytes([p[2], p[3], p[4], p[5]])))
}

/// An FM-1 (chip key 0x980F, known flash) with the loader running, on the session's one handle.
pub struct LoaderSession {
    link: Link,
    pub candidate: Candidate,
    pub identity: Identity,
    pub chip_key: u16,
    pub flash_type: u8,
    pub jedec: u32,
}

impl LoaderSession {
    /// One READ_FLASH CDB (bounds-checked by the gate) into `buf` (`1..=512` bytes).
    pub fn read_flash(&mut self, offset: u32, buf: &mut [u8]) -> Result<(), HelperError> {
        let cdb = gate::read_flash(offset, buf.len() as u32).map_err(|e| HelperError::new("E_RANGE", format!("{:?}", e)))?;
        self.link.exec_in_exact(&cdb, buf)
    }

    /// One keepalive: GET_ONLINE_DEVICE must repeat the type and id seen at `open`; TUR must succeed.
    pub fn keepalive(&mut self, mode: KeepaliveMode) -> Result<(), HelperError> {
        match mode {
            KeepaliveMode::Fc0a => {
                let (t, id) = online_device(&mut self.link)?;
                if t != self.flash_type || id != self.jedec {
                    return Err(HelperError::new(
                        "E_DEVICE_LOST",
                        format!("keepalive answered type {} id 0x{:06X}, expected {} 0x{:06X}", t, id, self.flash_type, self.jedec),
                    ));
                }
                Ok(())
            }
            KeepaliveMode::Tur => {
                self.link.exec(&gate::test_unit_ready(), Dir::None, &mut [])?;
                Ok(())
            }
        }
    }
}
