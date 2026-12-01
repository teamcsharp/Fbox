#![forbid(unsafe_code)]
//! Simulator backend (`fm1box-usb-sim --sim`, feature `sim`, tests only; never packaged).
//! It sits behind the same `ScsiDevice` trait at CDB level, with a virtual clock that moves only on
//! `sim.advance` (which also drives the keepalive tick) and on an injected stall.
//!
//! Default world (before any `sim.reset`): one `fm1-rom` device, JEDEC 0x856014, chip key 0x980F, seed 1.

pub mod device;
pub mod faults;

use crate::b64;
use crate::gate::{self, AllowEntry};
use crate::json::{obj, Value};
use crate::protocol::HelperError;
use crate::rom::Candidate;
use crate::scsi::ScsiDevice;
use crate::server::{os_name, Backend, Discovery, HelloInfo, Request, Role};
use crate::session::Clock;
use crate::sha256;
use device::{synthetic_loader, Kind, SimDevice, SimHandle, World, FLASH};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

pub struct SimClock(Rc<Cell<u64>>);

impl Clock for SimClock {
    fn now_ms(&self) -> u64 {
        self.0.get()
    }
    fn is_virtual(&self) -> bool {
        true
    }
    fn set_ms(&self, ms: u64) {
        self.0.set(ms)
    }
}

pub struct SimBackend {
    world: Rc<RefCell<World>>,
    now: Rc<Cell<u64>>,
}

fn bad(m: impl Into<String>) -> HelperError {
    HelperError::new("E_BAD_REQUEST", m)
}

fn parse_hex(s: &str, max: u32) -> Option<u32> {
    let h = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X"))?;
    if h.is_empty() || h.len() > 8 {
        return None;
    }
    let v = u32::from_str_radix(h, 16).ok()?;
    if v <= max {
        Some(v)
    } else {
        None
    }
}

impl SimBackend {
    pub fn new() -> SimBackend {
        let now = Rc::new(Cell::new(0u64));
        let accepted = vec![sha256::digest_hex(&synthetic_loader()), gate::REFERENCE_LOADER_SHA256.to_string()];
        let world = World {
            devices: vec![SimDevice::new(Kind::Fm1Rom, 0x85_6014, gate::CHIP_KEY, 1)],
            faults: Default::default(),
            now: now.clone(),
            accepted_loaders: accepted,
            drop_delivered: 0,
        };
        SimBackend { world: Rc::new(RefCell::new(world)), now }
    }

    fn reset(&mut self, req: &Request) -> Result<Value, HelperError> {
        req.only(&["devices"])?;
        let list = req.get("devices").and_then(Value::as_arr).ok_or_else(|| bad("'devices' must be an array"))?;
        let mut devs = Vec::new();
        for d in list {
            let kv = d.as_obj().ok_or_else(|| bad("each device must be an object"))?;
            for (k, _) in kv {
                if !["kind", "jedec", "chip_key", "seed"].contains(&k.as_str()) {
                    return Err(bad(format!("unknown device field '{}'", k)));
                }
            }
            let kind = d.get("kind").and_then(Value::as_str).and_then(Kind::parse).ok_or_else(|| bad("unknown device kind"))?;
            let jedec = match d.get("jedec") {
                None => 0x85_6014,
                Some(v) => v.as_str().and_then(|s| parse_hex(s, 0xFF_FFFF)).ok_or_else(|| bad("'jedec' must be a hex string"))?,
            };
            let default_key = if kind == Kind::Wl82ForeignChip { 0x1234 } else { gate::CHIP_KEY as u32 };
            let chip_key = match d.get("chip_key") {
                None => default_key,
                Some(v) => v.as_str().and_then(|s| parse_hex(s, 0xFFFF)).ok_or_else(|| bad("'chip_key' must be a hex string"))?,
            } as u16;
            let seed = match d.get("seed") {
                None => 1,
                Some(v) => v.as_u32().ok_or_else(|| bad("'seed' must be a u32"))?,
            };
            devs.push(SimDevice::new(kind, jedec, chip_key, seed));
        }
        let mut w = self.world.borrow_mut();
        w.devices = devs;
        w.faults = Default::default();
        w.drop_delivered = 0;
        Ok(obj(vec![("devices", w.devices.len().into())]))
    }

    fn load(&mut self, req: &Request) -> Result<Value, HelperError> {
        req.only(&["device", "offset", "b64"])?;
        let idx = req.req_u32("device")? as usize;
        let offset = req.req_u32("offset")? as usize;
        let raw = b64::decode(req.req_str("b64")?).ok_or_else(|| bad("'b64' is not canonical base64"))?;
        if raw.len() > 32768 {
            return Err(bad("at most 32,768 raw bytes per sim.load"));
        }
        let mut w = self.world.borrow_mut();
        let d = w.devices.get_mut(idx).ok_or_else(|| bad("no such device"))?;
        if d.flash.is_empty() {
            return Err(bad("this device kind has no flash"));
        }
        if offset + raw.len() > FLASH {
            return Err(HelperError::new("E_RANGE", "sim.load past the 1 MiB flash"));
        }
        d.flash[offset..offset + raw.len()].copy_from_slice(&raw);
        Ok(obj(vec![("loaded", raw.len().into())]))
    }

    fn stats(&self) -> Value {
        let w = self.world.borrow();
        let per: Vec<Value> = w
            .devices
            .iter()
            .map(|d| {
                obj(vec![
                    ("kind", d.kind.name().into()),
                    ("cdbs", Value::Obj(d.stats.cdbs.iter().map(|(k, v)| (k.to_string(), Value::from(*v))).collect())),
                    ("vendor_cdbs_before_identity", d.stats.vendor_cdbs_before_identity.into()),
                    ("flash_writes", d.stats.flash_writes.into()),
                    ("erases", d.stats.erases.into()),
                    ("max_idle_gap_ms", d.stats.max_idle_gap_ms.into()),
                    ("handles_opened", d.stats.handles_opened.into()),
                    ("connected", d.connected.into()),
                    (
                        "flash_sha256",
                        if d.flash.is_empty() { Value::Null } else { sha256::digest_hex(&d.flash).into() },
                    ),
                ])
            })
            .collect();
        let first = w.devices.iter().find(|d| !d.flash.is_empty()).map(|d| sha256::digest_hex(&d.flash));
        obj(vec![("per_device", Value::Arr(per)), ("flash_sha256", first.into())])
    }
}

impl Default for SimBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl Backend for SimBackend {
    fn hello(&self, _role: &Role) -> HelloInfo {
        HelloInfo { os: os_name(), backend: "sim", features: vec!["sim"], elevated: false, can_elevate: false }
    }

    fn loader_allow(&self) -> Vec<AllowEntry> {
        let mut a = gate::reference_allow();
        let syn = synthetic_loader();
        a.push(AllowEntry { sha256: sha256::digest_hex(&syn), bytes: syn.len() });
        a
    }

    fn clock(&self) -> Rc<dyn Clock> {
        Rc::new(SimClock(self.now.clone()))
    }

    fn list(&mut self) -> Result<Discovery, HelperError> {
        let w = self.world.borrow();
        let mut d = Discovery { candidates: Vec::new(), other_disks_skipped: 0 };
        for (i, dev) in w.devices.iter().enumerate() {
            if !dev.connected {
                continue;
            }
            if dev.usb_vid == gate::EXPECT_USB_VID && dev.usb_pid == gate::EXPECT_USB_PID {
                d.candidates.push(Candidate {
                    path: format!("sim:{}", i),
                    instance: format!("SIM\\VID_4C4A&PID_8057\\{}", i),
                    vid: dev.usb_vid,
                    pid: dev.usb_pid,
                    os_vendor: dev.os_vendor.clone(),
                    os_product: dev.os_product.clone(),
                    source: "sim",
                });
            } else {
                d.other_disks_skipped += 1;
            }
        }
        Ok(d)
    }

    fn open(&mut self, c: &Candidate) -> Result<Box<dyn ScsiDevice>, HelperError> {
        let idx: usize = c
            .path
            .strip_prefix("sim:")
            .and_then(|s| s.parse().ok())
            .ok_or_else(|| HelperError::new("E_OPEN_FAILED", "not a simulator path"))?;
        let now = self.now.get();
        let mut w = self.world.borrow_mut();
        let d = w.devices.get_mut(idx).filter(|d| d.connected).ok_or_else(|| HelperError::new("E_OPEN_FAILED", "device vanished"))?;
        d.stats.handles_opened += 1;
        d.last_counted_ms = now;
        // Re-check on the handle that it is the USB WL82 disk.
        if d.usb_vid != gate::EXPECT_USB_VID || d.usb_pid != gate::EXPECT_USB_PID || d.os_vendor != gate::EXPECT_VENDOR {
            return Err(HelperError::new("E_NOT_USB_FM1", "the opened handle is not the USB WL82 disk"));
        }
        drop(w);
        Ok(Box::new(SimHandle { world: self.world.clone(), index: idx }))
    }

    fn sim(&mut self, req: &Request) -> Option<Result<Value, HelperError>> {
        Some(match req.cmd.as_str() {
            "sim.reset" => self.reset(req),
            "sim.load" => self.load(req),
            "sim.loader" => req.only(&[]).map(|_| {
                let l = synthetic_loader();
                obj(vec![
                    ("b64", b64::encode(&l).into()),
                    ("sha256", sha256::digest_hex(&l).into()),
                    ("bytes", l.len().into()),
                ])
            }),
            "sim.fault" => (|| {
                req.only(&["kind", "at", "counts"])?;
                let kind = req.req_str("kind")?;
                let at = req.req_u32("at")?;
                let counts = match req.get("counts") {
                    None => None,
                    Some(v) => Some(v.as_str().ok_or_else(|| bad("'counts' must be a string"))?),
                };
                self.world.borrow_mut().faults.set(kind, at, counts).map_err(bad)?;
                if kind == "drop_after_bytes" {
                    self.world.borrow_mut().drop_delivered = 0;
                }
                Ok(obj(vec![]))
            })(),
            "sim.stats" => req.only(&[]).map(|_| self.stats()),
            other => Err(HelperError::new("E_UNKNOWN_CMD", format!("unknown command '{}'", other))),
        })
    }
}
