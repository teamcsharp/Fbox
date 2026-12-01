#![forbid(unsafe_code)]
//! CDB-level model of an FM-1 in JieLi download mode, written from the same third-party mock the protocol
//! code was written from (`V:Quixotic7__MvaveFM1Unbricker\tests\test_unbrick.py:1210-1284`). Conformance to
//! it is not evidence of device behaviour.
//!
//! ROM state: INQUIRY, TEST UNIT READY, FB06 (CRC-16 checked per block) and FB08 answer; everything else is
//! CHECK CONDITION. FB08 to 0x01C02000 with arg 1 starts the loader only if the uploaded image is an
//! accepted loader. Loader state: FC09 (chip key, ciphered), FC0A (type 3 + JEDEC id), FD05 (flash).
//! Erase/write opcodes are counted (`flash_writes`, `erases`) so tests can prove none ever arrives.

use super::faults::Faults;
use crate::crc16;
use crate::gate::{self, Cdb};
use crate::jlcipher;
use crate::scsi::{Dir, ScsiDevice, ScsiError, Xfer};
use crate::sha256;
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::rc::Rc;

pub const FLASH: usize = gate::FLASH_BYTES as usize;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Fm1Rom,
    DecoyDisk,
    Wl82OtherProduct,
    Wl82ForeignChip,
    /// Helper extension (not in spec 3.5): OS metadata says WL82 UBOOT1.00 but INQUIRY answers another vendor.
    Wl82InquiryForeign,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Fm1Rom => "fm1-rom",
            Kind::DecoyDisk => "decoy-disk",
            Kind::Wl82OtherProduct => "wl82-other-product",
            Kind::Wl82ForeignChip => "wl82-foreign-chip",
            Kind::Wl82InquiryForeign => "wl82-inquiry-foreign",
        }
    }
    pub fn parse(s: &str) -> Option<Kind> {
        [Kind::Fm1Rom, Kind::DecoyDisk, Kind::Wl82OtherProduct, Kind::Wl82ForeignChip, Kind::Wl82InquiryForeign]
            .into_iter()
            .find(|k| k.name() == s)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Rom,
    Loader,
}

#[derive(Default, Debug, Clone)]
pub struct Stats {
    pub cdbs: BTreeMap<&'static str, u64>,
    pub vendor_cdbs_before_identity: u64,
    pub flash_writes: u64,
    pub erases: u64,
    pub max_idle_gap_ms: u64,
    pub handles_opened: u64,
}

pub struct SimDevice {
    pub kind: Kind,
    pub usb_vid: u16,
    pub usb_pid: u16,
    pub os_vendor: String,
    pub os_product: String,
    pub inq_vendor: String,
    pub inq_product: String,
    pub chip_key: u16,
    pub jedec: u32,
    pub flash: Vec<u8>,
    pub state: State,
    pub ram: BTreeMap<u32, Vec<u8>>,
    pub connected: bool,
    pub inquiry_seen: bool,
    pub last_cdb_ms: Option<u64>,
    pub last_counted_ms: u64,
    pub stats: Stats,
}

fn xorshift_fill(seed: u32, n: usize) -> Vec<u8> {
    let mut x = seed.wrapping_mul(0x9E37_79B9) | 1;
    let mut out = Vec::with_capacity(n);
    while out.len() < n {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        out.extend_from_slice(&x.to_le_bytes());
    }
    out.truncate(n);
    out
}

/// The deterministic synthetic loader (2,048 bytes); its hash is allowlisted only inside `src/sim/**`.
pub fn synthetic_loader() -> Vec<u8> {
    let mut v = xorshift_fill(0x464D_314C, 2048);
    v[..16].copy_from_slice(b"FM1BOX-SIM-LDR\0\0");
    v
}

impl SimDevice {
    pub fn new(kind: Kind, jedec: u32, chip_key: u16, seed: u32) -> SimDevice {
        let (vid, pid, ov, op, iv, ip) = match kind {
            Kind::DecoyDisk => (0x0781, 0x5581, "SanDisk", "Ultra", "SanDisk", "Ultra"),
            Kind::Wl82OtherProduct => (gate::EXPECT_USB_VID, gate::EXPECT_USB_PID, "WL82", "UDISK", "WL82", "UDISK"),
            Kind::Wl82InquiryForeign => (gate::EXPECT_USB_VID, gate::EXPECT_USB_PID, "WL82", "UBOOT1.00", "ACME", "DISK"),
            _ => (gate::EXPECT_USB_VID, gate::EXPECT_USB_PID, "WL82", "UBOOT1.00", "WL82", "UBOOT1.00"),
        };
        let has_flash = matches!(kind, Kind::Fm1Rom | Kind::Wl82ForeignChip);
        SimDevice {
            kind,
            usb_vid: vid,
            usb_pid: pid,
            os_vendor: ov.into(),
            os_product: op.into(),
            inq_vendor: iv.into(),
            inq_product: ip.into(),
            chip_key,
            jedec,
            flash: if has_flash { xorshift_fill(seed, FLASH) } else { Vec::new() },
            state: State::Rom,
            ram: BTreeMap::new(),
            connected: true,
            inquiry_seen: false,
            last_cdb_ms: None,
            last_counted_ms: 0,
            stats: Stats::default(),
        }
    }
}

pub struct World {
    pub devices: Vec<SimDevice>,
    pub faults: Faults,
    pub now: Rc<Cell<u64>>,
    /// Loader images the simulated ROM will start (synthetic + reference hash).
    pub accepted_loaders: Vec<String>,
    pub drop_delivered: u64,
}

fn check_condition(sense_key: u8, asc: u8) -> ScsiError {
    let mut sense = vec![0u8; 18];
    sense[0] = 0x70;
    sense[2] = sense_key;
    sense[7] = 10;
    sense[12] = asc;
    ScsiError::Status { status: 2, sense }
}

fn illegal() -> ScsiError {
    check_condition(0x05, 0x20) // ILLEGAL REQUEST, invalid command operation code
}

fn opname(op: u16) -> &'static str {
    match op {
        0xFB06 => "FB06",
        0xFB08 => "FB08",
        0xFC09 => "FC09",
        0xFC0A => "FC0A",
        0xFD05 => "FD05",
        0xFD07 => "FD07",
        0xFB00 => "FB00",
        0xFB01 => "FB01",
        0xFB02 => "FB02",
        0xFB04 => "FB04",
        0xFC0C => "FC0C",
        0xFC12 => "FC12",
        0xFC14 => "FC14",
        _ => "other",
    }
}

pub struct SimHandle {
    pub world: Rc<RefCell<World>>,
    pub index: usize,
}

impl ScsiDevice for SimHandle {
    fn execute(&mut self, cdb: &Cdb, dir: Dir, data: &mut [u8], timeout_ms: u32) -> Result<Xfer, ScsiError> {
        let mut w = self.world.borrow_mut();
        let w = &mut *w;
        let idx = self.index;
        if idx >= w.devices.len() || !w.devices[idx].connected {
            return Err(ScsiError::DeviceLost("the simulated device is gone".into()));
        }
        // Stall fault: the next CDB of any kind.
        if let Some(st) = w.faults.stall_ms.take() {
            w.now.set(w.now.get() + st);
            if st >= timeout_ms as u64 {
                return Err(ScsiError::Timeout);
            }
        }
        let now = w.now.get();
        let b = cdb.as_bytes().to_vec();
        let vendor_op = cdb.vendor_opcode();
        let d = &mut w.devices[idx];
        // Idle reset.
        if let Some(ir) = w.faults.idle_reset {
            if now.saturating_sub(d.last_counted_ms) > ir.ms {
                d.connected = false;
                return Err(ScsiError::DeviceLost("idle reset: the chip left download mode".into()));
            }
            if !ir.vendor_only || vendor_op.is_some() {
                d.last_counted_ms = now;
            }
        } else {
            d.last_counted_ms = now;
        }
        // Statistics.
        if let Some(last) = d.last_cdb_ms {
            if d.state == State::Loader {
                d.stats.max_idle_gap_ms = d.stats.max_idle_gap_ms.max(now - last);
            }
        }
        d.last_cdb_ms = Some(now);
        let name: &'static str = match vendor_op {
            Some(op) => opname(op),
            None if b[0] == 0x12 => "12",
            None if b[0] == 0x00 => "00",
            None => "other",
        };
        *d.stats.cdbs.entry(name).or_insert(0) += 1;
        if vendor_op.is_some() && !d.inquiry_seen {
            d.stats.vendor_cdbs_before_identity += 1;
        }

        let op = match vendor_op {
            None => {
                return match b[0] {
                    0x12 => {
                        let mut inq = [b' '; 36];
                        inq[0..8].copy_from_slice(&[0x00, 0x80, 0x02, 0x02, 0x1F, 0, 0, 0]);
                        let v = d.inq_vendor.as_bytes();
                        inq[8..8 + v.len().min(8)].copy_from_slice(&v[..v.len().min(8)]);
                        let p = d.inq_product.as_bytes();
                        inq[16..16 + p.len().min(16)].copy_from_slice(&p[..p.len().min(16)]);
                        inq[32..36].copy_from_slice(b"1.00");
                        let n = data.len().min(36);
                        data[..n].copy_from_slice(&inq[..n]);
                        d.inquiry_seen = true;
                        Ok(Xfer { transferred: n })
                    }
                    0x00 => Ok(Xfer { transferred: 0 }),
                    _ => Err(illegal()),
                };
            }
            Some(op) => op,
        };
        let addr = u32::from_be_bytes([b[2], b[3], b[4], b[5]]);
        let ln = u16::from_be_bytes([b[6], b[7]]) as usize;

        // Erase/write opcodes: counted so tests can prove none arrives (no constructor exists for them).
        match op {
            0xFB04 => d.stats.flash_writes += 1,
            0xFB00 | 0xFB01 | 0xFB02 => d.stats.erases += 1,
            _ => {}
        }

        let mut reply16 = |payload: &[u8], data: &mut [u8], faults: &mut Faults| -> Result<Xfer, ScsiError> {
            if dir != Dir::In || data.len() < 16 {
                return Err(illegal());
            }
            let mut r = [0u8; 16];
            r[0..2].copy_from_slice(&op.to_be_bytes());
            r[2..2 + payload.len()].copy_from_slice(payload);
            match faults.wrong_echo {
                Some(0) => {
                    r[0] ^= 0xFF;
                    faults.wrong_echo = None;
                }
                Some(k) => faults.wrong_echo = Some(k - 1),
                None => {}
            }
            data[..16].copy_from_slice(&r);
            Ok(Xfer { transferred: 16 })
        };

        match (d.state, op) {
            (State::Rom, 0xFB06) => {
                if dir != Dir::Out || ln != data.len() {
                    return Err(illegal());
                }
                let crc = u16::from_le_bytes([b[9], b[10]]);
                if crc16::xmodem(data) != crc {
                    return Err(check_condition(0x0B, 0x47)); // ABORTED COMMAND, CRC error
                }
                d.ram.insert(addr, data.to_vec());
                Ok(Xfer { transferred: data.len() })
            }
            (State::Rom, 0xFB08) => {
                let mut image = Vec::new();
                let mut next = gate::LOADER_ADDR;
                for (a, blk) in &d.ram {
                    if *a != next {
                        return Err(illegal());
                    }
                    image.extend_from_slice(blk);
                    next += blk.len() as u32;
                }
                let sha = sha256::digest_hex(&image);
                if addr != gate::LOADER_ADDR || ln != gate::LOADER_ARG as usize || !w.accepted_loaders.contains(&sha) {
                    return Err(illegal());
                }
                d.state = State::Loader;
                reply16(&[], data, &mut w.faults)
            }
            (State::Loader, 0xFC09) => {
                let (p4, p5) = jlcipher::encode_chip_key(d.chip_key);
                reply16(&[0, 0, 0, 0, p4, p5], data, &mut w.faults)
            }
            (State::Loader, 0xFC0A) => {
                let id = d.jedec.to_le_bytes();
                reply16(&[3, 0, id[0], id[1], id[2], id[3]], data, &mut w.faults)
            }
            (State::Loader, 0xFD05) => {
                if dir != Dir::In || ln != data.len() || ln == 0 || addr as usize + ln > d.flash.len() {
                    return Err(illegal());
                }
                let covers = |at: u32| at >= addr && (at as usize) < addr as usize + ln;
                if let Some(at) = w.faults.scsi_error {
                    if covers(at) {
                        w.faults.scsi_error = None;
                        return Err(check_condition(0x03, 0x11)); // MEDIUM ERROR, unrecovered read error
                    }
                }
                if let Some(limit) = w.faults.drop_after_bytes {
                    if w.drop_delivered + ln as u64 > limit {
                        d.connected = false;
                        w.faults.drop_after_bytes = None;
                        return Err(ScsiError::DeviceLost("the simulated device disconnected mid-read".into()));
                    }
                    w.drop_delivered += ln as u64;
                }
                data.copy_from_slice(&d.flash[addr as usize..addr as usize + ln]);
                if let Some(at) = w.faults.bitflip_once {
                    if covers(at) {
                        data[(at - addr) as usize] ^= 0x01;
                        w.faults.bitflip_once = None;
                    }
                }
                if let Some(at) = w.faults.short_read {
                    if covers(at) {
                        w.faults.short_read = None;
                        return Ok(Xfer { transferred: ln / 2 });
                    }
                }
                Ok(Xfer { transferred: ln })
            }
            _ => Err(illegal()),
        }
    }
}
