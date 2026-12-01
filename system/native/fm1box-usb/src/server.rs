#![forbid(unsafe_code)]
//! Reader thread, device thread, dispatch, keepalive tick, cancel (spec 3.2-3.5, 3.7).
//!
//! One reader thread turns input lines into messages. The calling thread is the **device thread**: it owns
//! the backend and the session's one handle and issues every CDB, including keepalives, so a keepalive can
//! never interleave with a command's CDBs. During a long command (`open`, `read`, `verify`) it polls the
//! channel between CDBs and handles only `cancel` and `status`; anything else is answered `E_BUSY`.

use crate::b64;
use crate::gate::{self, AllowEntry, UploadProgress, VerifiedLoader, FLASH_BYTES};
use crate::json::{self, obj, Value};
use crate::protocol::{self, HelperError, MAX_DATA_EVENT, MAX_LINE};
use crate::rom::{self, Candidate, IdentifiedRom, Link, LoaderSession};
use crate::scsi::ScsiDevice;
use crate::selftest;
use crate::session::{self, Clock, Counters, KeepaliveMode, Pass, KEEPALIVE_INTERVAL_MS};
use crate::sha256;
use std::cell::RefCell;
use std::io::{Read, Write};
use std::rc::Rc;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::time::{Duration, Instant};

/// The elevated worker exits after this long without a request line (spec 3.8).
pub const WORKER_IDLE_MS: u64 = 330_000;
const PROGRESS_MIN_MS: u128 = 250;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Role {
    Direct,
    ElevatedWorker { token: String },
}

impl Role {
    pub fn name(&self) -> &'static str {
        match self {
            Role::Direct => "direct",
            Role::ElevatedWorker { .. } => "elevated-worker",
        }
    }
}

pub struct HelloInfo {
    pub os: &'static str,
    pub backend: &'static str,
    pub features: Vec<&'static str>,
    pub elevated: bool,
    pub can_elevate: bool,
}

pub fn os_name() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

pub fn arch_name() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else {
        "x86_64"
    }
}

pub struct Discovery {
    pub candidates: Vec<Candidate>,
    /// Disks whose USB ancestor is not 4C4A:8057: counted, never named, opened or probed.
    pub other_disks_skipped: u32,
}

pub struct ElevateRequest {
    pub pipe: String,
    pub token: String,
    pub self_sha256: String,
}

/// What differs between the real OS backends and the simulator.
pub trait Backend {
    fn hello(&self, role: &Role) -> HelloInfo;
    fn loader_allow(&self) -> Vec<AllowEntry>;
    fn clock(&self) -> Rc<dyn Clock>;
    /// OS metadata only: no handle opened, no command sent.
    fn list(&mut self) -> Result<Discovery, HelperError>;
    /// Opens the candidate's device handle and re-checks on that handle that it is the USB WL82 disk.
    fn open(&mut self, c: &Candidate) -> Result<Box<dyn ScsiDevice>, HelperError>;
    fn elevate(&mut self, _r: &ElevateRequest) -> Result<Value, HelperError> {
        Err(HelperError::new("E_ELEVATION_UNSUPPORTED", "elevate exists only on the Windows helper in role direct"))
    }
    /// `sim.*` commands other than `sim.advance`; `None` on real backends.
    fn sim(&mut self, _req: &Request) -> Option<Result<Value, HelperError>> {
        None
    }
}

pub struct Request {
    pub id: u32,
    pub cmd: String,
    pub fields: Vec<(String, Value)>,
}

fn bad(m: impl Into<String>) -> HelperError {
    HelperError::new("E_BAD_REQUEST", m)
}

impl Request {
    pub fn only(&self, allowed: &[&str]) -> Result<(), HelperError> {
        for (k, _) in &self.fields {
            if !allowed.contains(&k.as_str()) {
                return Err(bad(format!("unknown field '{}' for {}", k, self.cmd)));
            }
        }
        Ok(())
    }
    pub fn get(&self, k: &str) -> Option<&Value> {
        self.fields.iter().find(|(n, _)| n == k).map(|(_, v)| v)
    }
    pub fn req_str(&self, k: &str) -> Result<&str, HelperError> {
        self.get(k).and_then(Value::as_str).ok_or_else(|| bad(format!("'{}' must be a string", k)))
    }
    pub fn req_u32(&self, k: &str) -> Result<u32, HelperError> {
        self.get(k).and_then(Value::as_u32).ok_or_else(|| bad(format!("'{}' must be an integer in 0..=4294967295", k)))
    }
    pub fn opt_u32(&self, k: &str) -> Result<Option<u32>, HelperError> {
        match self.get(k) {
            None => Ok(None),
            Some(_) => self.req_u32(k).map(Some),
        }
    }
    pub fn opt_bool(&self, k: &str) -> Result<Option<bool>, HelperError> {
        match self.get(k) {
            None => Ok(None),
            Some(v) => v.as_bool().map(Some).ok_or_else(|| bad(format!("'{}' must be a boolean", k))),
        }
    }
}

/// Parses one request line. On failure returns the id when it could be recovered.
pub fn parse_request(bytes: &[u8]) -> Result<Request, (Option<u32>, HelperError)> {
    let text = std::str::from_utf8(bytes).map_err(|_| (None, bad("request line is not UTF-8")))?;
    let v = json::parse(text).map_err(|e| (None, bad(format!("malformed JSON: {}", e.0))))?;
    let kv = match v {
        Value::Obj(kv) => kv,
        _ => return Err((None, bad("request must be a JSON object"))),
    };
    let id = match kv.iter().find(|(k, _)| k == "id").map(|(_, v)| v.as_u32()) {
        Some(Some(id)) => id,
        _ => return Err((None, bad("'id' must be an integer in 0..=4294967295"))),
    };
    let cmd = match kv.iter().find(|(k, _)| k == "cmd").and_then(|(_, v)| v.as_str()) {
        Some(c) => c.to_string(),
        None => return Err((Some(id), bad("'cmd' must be a string"))),
    };
    let fields = kv.into_iter().filter(|(k, _)| k != "id" && k != "cmd").collect();
    Ok(Request { id, cmd, fields })
}

enum Input {
    Line(Vec<u8>),
    TooLong,
    Eof,
}

fn reader(mut r: Box<dyn Read + Send>, tx: Sender<Input>) {
    let mut buf = [0u8; 16384];
    let mut line: Vec<u8> = Vec::new();
    let mut too_long = false;
    loop {
        let n = match r.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        };
        for &b in &buf[..n] {
            if b == b'\n' {
                let msg = if too_long { Input::TooLong } else { Input::Line(std::mem::take(&mut line)) };
                line.clear();
                too_long = false;
                if tx.send(msg).is_err() {
                    return;
                }
            } else if !too_long {
                if line.len() >= MAX_LINE {
                    too_long = true;
                    line = Vec::new();
                } else {
                    line.push(b);
                }
            }
        }
    }
    if too_long {
        let _ = tx.send(Input::TooLong);
    } else if !line.is_empty() {
        let _ = tx.send(Input::Line(line));
    }
    let _ = tx.send(Input::Eof);
}

struct Active {
    id: String,
    dev: LoaderSession,
    mode: KeepaliveMode,
    passes: u32,
    range_passes: u32,
    retained: Option<Pass>,
    verified_full: Option<String>,
}

impl Active {
    fn snapshot(&self) -> Value {
        obj(vec![
            ("id", self.id.clone().into()),
            ("instance", self.dev.candidate.instance.clone().into()),
            ("passes", self.passes.into()),
            ("verified_full_sha256", self.verified_full.clone().into()),
        ])
    }
}

struct Server {
    backend: Box<dyn Backend>,
    out: Box<dyn Write>,
    rx: Receiver<Input>,
    role: Role,
    clock: Rc<dyn Clock>,
    counters: Rc<RefCell<Counters>>,
    session: Option<Active>,
    snapshot: Option<Value>,
    last_mode: KeepaliveMode,
    next_session: u32,
    eof: bool,
    quit: bool,
    out_failed: bool,
    cancel_requested: bool,
    last_request: Instant,
    last_progress: Instant,
    sim_build: bool,
}

/// Runs the protocol until quit or EOF; returns the process exit code.
pub fn run(backend: Box<dyn Backend>, input: Box<dyn Read + Send>, output: Box<dyn Write>, role: Role) -> i32 {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || reader(input, tx));
    let clock = backend.clock();
    let sim_build = backend.hello(&role).backend == "sim";
    let mut s = Server {
        backend,
        out: output,
        rx,
        role,
        clock,
        counters: Rc::new(RefCell::new(Counters::default())),
        session: None,
        snapshot: None,
        last_mode: KeepaliveMode::Fc0a,
        next_session: 0,
        eof: false,
        quit: false,
        out_failed: false,
        cancel_requested: false,
        last_request: Instant::now(),
        last_progress: Instant::now(),
        sim_build,
    };
    let hello = s.hello_value();
    s.write(&hello);
    s.main_loop()
}

impl Server {
    fn write(&mut self, v: &Value) {
        if self.out_failed {
            return;
        }
        let mut line = v.to_json();
        line.push('\n');
        if self.out.write_all(line.as_bytes()).and_then(|_| self.out.flush()).is_err() {
            self.out_failed = true;
        }
    }

    fn reply_ok(&mut self, id: u32, result: Value) {
        self.write(&obj(vec![("id", id.into()), ("ok", true.into()), ("result", result)]));
    }

    fn reply_err(&mut self, id: Option<u32>, e: HelperError) {
        self.write(&obj(vec![("id", id.into()), ("ok", false.into()), ("error", e.to_value())]));
    }

    fn hello_value(&self) -> Value {
        let h = self.backend.hello(&self.role);
        let allow: Vec<Value> = self
            .backend
            .loader_allow()
            .iter()
            .map(|a| obj(vec![("sha256", a.sha256.clone().into()), ("bytes", a.bytes.into())]))
            .collect();
        let mut kv = vec![
            ("ev", "hello".into()),
            ("proto", protocol::PROTO.into()),
            ("helper", protocol::HELPER.into()),
            ("version", protocol::VERSION.into()),
            ("os", h.os.into()),
            ("arch", arch_name().into()),
            ("backend", h.backend.into()),
            ("role", self.role.name().into()),
            ("features", h.features.iter().map(|f| Value::from(*f)).collect::<Vec<_>>().into()),
            ("elevated", h.elevated.into()),
            ("can_elevate", h.can_elevate.into()),
            ("write_compiled", false.into()),
            (
                "expect",
                obj(vec![
                    ("usb", format!("{:04x}:{:04x}", gate::EXPECT_USB_VID, gate::EXPECT_USB_PID).into()),
                    ("vendor", gate::EXPECT_VENDOR.into()),
                    ("product", gate::EXPECT_PRODUCT.into()),
                ]),
            ),
            ("opcodes", gate::OPCODE_NAMES.iter().map(|o| Value::from(*o)).collect::<Vec<_>>().into()),
            ("loader_allow", Value::Arr(allow)),
            ("flash_ids", gate::FLASH_IDS.iter().map(|i| Value::from(format!("0x{:06X}", i))).collect::<Vec<_>>().into()),
            ("chip_key", format!("0x{:04X}", gate::CHIP_KEY).into()),
            ("max_chunk", gate::MAX_IO.into()),
            ("validated_on_hardware", false.into()),
        ];
        if let Role::ElevatedWorker { token } = &self.role {
            kv.push(("token", token.clone().into()));
        }
        obj(kv)
    }

    fn main_loop(&mut self) -> i32 {
        loop {
            if self.eof || self.quit || self.out_failed {
                self.session = None;
                return 0;
            }
            let virtual_clock = self.clock.is_virtual();
            let mut wait: Option<Duration> = None;
            if !virtual_clock {
                if let Some(due) = self.keepalive_due() {
                    let now = self.clock.now_ms();
                    if now >= due {
                        self.keepalive_tick();
                        continue;
                    }
                    wait = Some(Duration::from_millis(due - now));
                }
            }
            if matches!(self.role, Role::ElevatedWorker { .. }) {
                let idle = self.last_request.elapsed().as_millis() as u64;
                if idle >= WORKER_IDLE_MS {
                    self.session = None;
                    return 0;
                }
                let left = Duration::from_millis(WORKER_IDLE_MS - idle);
                wait = Some(wait.map_or(left, |w| w.min(left)));
            }
            let msg = match wait {
                None => self.rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
                Some(d) => self.rx.recv_timeout(d),
            };
            match msg {
                Ok(Input::Line(b)) => self.handle_line(&b),
                Ok(Input::TooLong) => {
                    self.last_request = Instant::now();
                    self.reply_err(None, HelperError::new("E_LINE_TOO_LONG", "request line longer than 65,536 bytes"));
                }
                Ok(Input::Eof) | Err(RecvTimeoutError::Disconnected) => self.eof = true,
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
    }

    fn keepalive_due(&self) -> Option<u64> {
        self.session.as_ref().map(|_| self.counters.borrow().last_cdb_done_ms + KEEPALIVE_INTERVAL_MS)
    }

    fn keepalive_tick(&mut self) {
        let mut act = match self.session.take() {
            Some(a) => a,
            None => return,
        };
        let r = act.dev.keepalive(act.mode);
        self.counters.borrow_mut().keepalive_sent += 1;
        match r {
            Ok(()) => self.session = Some(act),
            Err(e) => {
                self.counters.borrow_mut().keepalive_failed += 1;
                let ev = obj(vec![
                    ("ev", "device_lost".into()),
                    ("session", act.id.clone().into()),
                    ("reason", format!("keepalive failed ({}): {}", e.code, e.message).into()),
                ]);
                drop(act);
                self.write(&ev);
            }
        }
    }

    fn handle_line(&mut self, bytes: &[u8]) {
        self.last_request = Instant::now();
        let req = match parse_request(bytes) {
            Ok(r) => r,
            Err((id, e)) => return self.reply_err(id, e),
        };
        let id = req.id;
        match self.dispatch(&req) {
            Ok(v) => self.reply_ok(id, v),
            Err(e) => self.reply_err(Some(id), e),
        }
    }

    fn dispatch(&mut self, req: &Request) -> Result<Value, HelperError> {
        let c = req.cmd.as_str();
        if c.starts_with("write.") || c.starts_with("erase.") {
            return Err(HelperError::new(
                "E_WRITE_NOT_COMPILED",
                "this helper is read-only: it contains no flash write or erase code",
            ));
        }
        if c.starts_with("sim.") {
            if !self.sim_build {
                return Err(HelperError::new("E_SIM_ONLY", format!("{} exists only in fm1box-usb-sim", c)));
            }
            if !protocol::SIM_COMMANDS.contains(&c) {
                return Err(HelperError::new("E_UNKNOWN_CMD", format!("unknown command '{}'", c)));
            }
            if c == "sim.advance" {
                return self.sim_advance(req);
            }
            if c == "sim.reset" {
                // The simulated devices are replaced; a session on the old ones cannot continue.
                self.session = None;
            }
            return self
                .backend
                .sim(req)
                .unwrap_or_else(|| Err(HelperError::new("E_SIM_ONLY", "simulator command on a real backend")));
        }
        match c {
            "ping" => {
                req.only(&[])?;
                Ok(obj(vec![]))
            }
            "describe" => {
                req.only(&[])?;
                Ok(protocol::describe())
            }
            "selftest" => {
                req.only(&[])?;
                selftest::run()
            }
            "list" => {
                req.only(&[])?;
                let d = self.backend.list()?;
                Ok(list_value(&d))
            }
            "identify" => self.cmd_identify(req),
            "open" => self.cmd_open(req),
            "read" => self.cmd_read(req),
            "verify" => self.cmd_verify(req),
            "status" => {
                req.only(&[])?;
                Ok(self.status_value())
            }
            "cancel" => {
                req.only(&["target"])?;
                req.req_u32("target")?;
                Ok(obj(vec![("cancelled", false.into())]))
            }
            "close" => {
                req.only(&["session"])?;
                self.check_session(req.req_str("session")?)?;
                self.session = None;
                Ok(obj(vec![("closed", true.into()), ("note", "power-cycle the FM-1 to leave download mode".into())]))
            }
            "quit" => {
                req.only(&[])?;
                self.session = None;
                self.quit = true;
                Ok(obj(vec![]))
            }
            "elevate" => self.cmd_elevate(req),
            _ => Err(HelperError::new("E_UNKNOWN_CMD", format!("unknown command '{}'", c))),
        }
    }

    fn status_value(&self) -> Value {
        let sess = match (&self.session, &self.snapshot) {
            (Some(a), _) => a.snapshot(),
            (None, Some(s)) => s.clone(),
            (None, None) => Value::Null,
        };
        let mode = self.session.as_ref().map(|a| a.mode).unwrap_or(self.last_mode);
        let c = self.counters.borrow();
        let counts = Value::Obj(c.cdb.iter().map(|(k, v)| (k.to_string(), Value::from(*v))).collect());
        obj(vec![
            ("session", sess),
            (
                "keepalive",
                obj(vec![
                    ("opcode", mode.opcode().into()),
                    ("sent", c.keepalive_sent.into()),
                    ("failed", c.keepalive_failed.into()),
                ]),
            ),
            ("cdb_counts", counts),
            ("role", self.role.name().into()),
        ])
    }

    fn check_session(&self, sid: &str) -> Result<(), HelperError> {
        match &self.session {
            Some(a) if a.id == sid => Ok(()),
            _ => Err(HelperError::new("E_NO_SESSION", format!("no open session '{}'", sid))),
        }
    }

    fn single_candidate(&mut self) -> Result<Candidate, HelperError> {
        let d = self.backend.list()?;
        match d.candidates.len() {
            0 => Err(HelperError::new("E_NO_DEVICE", "no USB 4C4A:8057 disk is attached")
                .hint("put the FM-1 into download mode and connect it directly")),
            1 => Ok(d.candidates.into_iter().next().unwrap_or_else(|| unreachable_candidate())),
            n => Err(HelperError::new("E_AMBIGUOUS_DEVICE", format!("{} USB 4C4A:8057 disks are attached; refusing to guess", n))
                .hint("unplug every other JieLi device in download mode")
                .details(obj(vec![("count", n.into())]))),
        }
    }

    fn cmd_identify(&mut self, req: &Request) -> Result<Value, HelperError> {
        req.only(&[])?;
        if self.session.is_some() {
            return Err(HelperError::new("E_BUSY", "a session is open; close it first"));
        }
        let c = self.single_candidate()?;
        let dev = self.backend.open(&c)?;
        let mut link = Link::new(dev, self.counters.clone(), self.clock.clone());
        let id = rom::inquiry(&mut link)?;
        drop(link);
        let m = rom::judge(&id) == rom::Verdict::Match;
        Ok(obj(vec![
            ("path", c.path.into()),
            ("instance", c.instance.into()),
            ("vendor", id.vendor.into()),
            ("product", id.product.into()),
            ("revision", id.revision.into()),
            ("match", m.into()),
        ]))
    }

    fn cmd_open(&mut self, req: &Request) -> Result<Value, HelperError> {
        req.only(&["loader_b64", "expect_instance", "keepalive"])?;
        let loader_b64 = req.req_str("loader_b64")?;
        let expect = match req.get("expect_instance") {
            None | Some(Value::Null) => None,
            Some(Value::Str(s)) => Some(s.clone()),
            Some(_) => return Err(bad("'expect_instance' must be a string or null")),
        };
        let mode = match req.get("keepalive") {
            None => KeepaliveMode::Fc0a,
            Some(Value::Str(s)) if s == "fc0a" => KeepaliveMode::Fc0a,
            Some(Value::Str(s)) if s == "tur" => KeepaliveMode::Tur,
            Some(_) => return Err(bad("'keepalive' must be \"fc0a\" or \"tur\"")),
        };
        // 1. No session may exist.
        if self.session.is_some() {
            return Err(HelperError::new("E_BUSY", "a session is already open"));
        }
        // 2. Loader: length and SHA-256 must be in the compiled allowlist. Nothing opened or sent yet.
        let blob = b64::decode(loader_b64).ok_or_else(|| bad("'loader_b64' is not canonical base64"))?;
        let verified = VerifiedLoader::check(blob, &self.backend.loader_allow()).map_err(|e| match e {
            gate::GateError::LoaderRejected(m) => HelperError::new("E_LOADER_REJECTED", m),
            other => HelperError::new("E_INTERNAL", format!("{:?}", other)),
        })?;
        // 3. Fresh scan, exactly one candidate, optionally the expected instance.
        let cand = self.single_candidate()?;
        if let Some(e) = expect {
            if e != cand.instance {
                return Err(HelperError::new("E_PATH_REJECTED", "the attached candidate is not the one bound at prepare time")
                    .details(obj(vec![("expected", e.into()), ("found", cand.instance.clone().into())])));
            }
        }
        // 4. Open the handle; the backend re-checks the USB WL82 identity on that handle.
        let dev = self.backend.open(&cand)?;
        let link = Link::new(dev, self.counters.clone(), self.clock.clone());
        self.last_mode = mode;
        let sess = self.open_steps(req.id, link, cand, &verified).map_err(|e| e.power_cycle())?;
        self.next_session += 1;
        let sid = format!("s{}", self.next_session);
        let result = obj(vec![
            ("session", sid.clone().into()),
            ("path", sess.candidate.path.clone().into()),
            ("instance", sess.candidate.instance.clone().into()),
            ("vendor", sess.identity.vendor.clone().into()),
            ("product", sess.identity.product.clone().into()),
            ("revision", sess.identity.revision.clone().into()),
            ("chip_key", format!("0x{:04X}", sess.chip_key).into()),
            (
                "flash",
                obj(vec![
                    ("type", sess.flash_type.into()),
                    ("jedec", format!("0x{:06X}", sess.jedec).into()),
                    ("bytes", FLASH_BYTES.into()),
                ]),
            ),
            ("io_max", gate::MAX_IO.into()),
            (
                "loader",
                obj(vec![
                    ("sha256", verified.sha256().into()),
                    ("bytes", verified.bytes().into()),
                    ("blocks", verified.blocks().into()),
                ]),
            ),
            ("keepalive", obj(vec![("opcode", mode.opcode().into()), ("interval_ms", KEEPALIVE_INTERVAL_MS.into())])),
        ]);
        self.session = Some(Active { id: sid, dev: sess, mode, passes: 0, range_passes: 0, retained: None, verified_full: None });
        Ok(result)
    }

    /// Steps 5-8 of `open` on the one handle.
    fn open_steps(&mut self, id: u32, link: Link, cand: Candidate, v: &VerifiedLoader) -> Result<LoaderSession, HelperError> {
        // 5. Standard INQUIRY, exact match, before any vendor command.
        let mut rom = IdentifiedRom::establish(link, cand)?;
        // 6. Upload the verified blob block by block, then jump.
        let loader_start = |e: HelperError| -> HelperError {
            if e.code == "E_ECHO_MISMATCH" || e.code == "E_INTERNAL" {
                return e;
            }
            let mut n = HelperError::new("E_LOADER_START", format!("starting the RAM loader failed: {}", e.message));
            n.os_error = e.os_error;
            n.scsi_status = e.scsi_status;
            n.sense = e.sense;
            n.details = Some(obj(vec![("cause", e.code.into())]));
            n
        };
        let total = v.bytes() as u64;
        let mut done = 0u64;
        self.start_progress(id, "loader-upload", total);
        let mut up = UploadProgress::new(v);
        while let Some(i) = up.next_index() {
            self.poll(id)?;
            done += rom.send_block(v, &mut up, i).map_err(loader_start)? as u64;
            self.progress(id, "loader-upload", done, total);
        }
        let proof = up.finish().map_err(|e| HelperError::new("E_INTERNAL", format!("{:?}", e)))?;
        self.poll(id)?;
        let started = rom.start_loader(&proof).map_err(loader_start)?;
        // 7, 8. Chip key 0x980F and a known flash id, without override.
        started.check_chip()
    }

    fn range_args(&self, req: &Request) -> Result<(u32, u32, u32), HelperError> {
        let offset = req.req_u32("offset")?;
        let length = req.req_u32("length")?;
        let chunk = req.opt_u32("chunk")?.unwrap_or(gate::MAX_IO);
        if length == 0 || offset.checked_add(length).map_or(true, |e| e > FLASH_BYTES) {
            return Err(HelperError::new("E_RANGE", format!("range 0x{:X}+{} is outside the 1 MiB flash", offset, length)));
        }
        if !(16..=gate::MAX_IO).contains(&chunk) {
            return Err(HelperError::new("E_CHUNK", format!("chunk {} outside 16..=512", chunk)));
        }
        Ok((offset, length, chunk))
    }

    fn cmd_read(&mut self, req: &Request) -> Result<Value, HelperError> {
        req.only(&["session", "offset", "length", "chunk", "emit"])?;
        let sid = req.req_str("session")?.to_string();
        let emit = req.opt_bool("emit")?.unwrap_or(true);
        self.check_session(&sid)?;
        let (offset, length, chunk) = self.range_args(req).map_err(|e| e.power_cycle())?;
        let mut act = match self.session.take() {
            Some(a) => a,
            None => return Err(HelperError::new("E_NO_SESSION", "no session")),
        };
        self.snapshot = Some(act.snapshot());
        let t0 = Instant::now();
        let r = self.read_range(&mut act, req.id, offset, length, chunk, emit, "read");
        self.snapshot = None;
        let (data, cdbs) = match r {
            Ok(x) => x,
            Err(e) => {
                if e.code == "E_CANCELLED" && !self.eof {
                    self.session = Some(act);
                }
                return Err(e.power_cycle());
            }
        };
        let pass = Pass::new(offset, data);
        let (pass_no, matches, blocks) = match &act.retained {
            Some(p) if p.same_range(offset, length) => {
                let d = session::diff(offset, &p.data, &pass.data);
                (act.range_passes + 1, Some(d.diff_bytes == 0), d.mismatch_blocks)
            }
            _ => (1, None, Vec::new()),
        };
        if pass.is_full() {
            match matches {
                Some(true) => act.verified_full = Some(pass.sha256.clone()),
                Some(false) => act.verified_full = None,
                None => {}
            }
        }
        let result = obj(vec![
            ("offset", offset.into()),
            ("length", length.into()),
            ("sha256", pass.sha256.clone().into()),
            ("cdbs", cdbs.into()),
            ("elapsed_ms", (t0.elapsed().as_millis() as u64).into()),
            ("pass", pass_no.into()),
            ("matches_previous_pass", matches.into()),
            ("mismatch_blocks", blocks.into()),
        ]);
        act.range_passes = pass_no;
        act.passes += 1;
        act.retained = Some(pass);
        self.session = Some(act);
        Ok(result)
    }

    fn cmd_verify(&mut self, req: &Request) -> Result<Value, HelperError> {
        req.only(&["session", "offset", "length", "chunk", "sha256"])?;
        let sid = req.req_str("session")?.to_string();
        let want = req.req_str("sha256")?.to_ascii_lowercase();
        if !sha256::is_hex64(&want) {
            return Err(bad("'sha256' must be 64 hex digits"));
        }
        self.check_session(&sid)?;
        let (offset, length, chunk) = self.range_args(req).map_err(|e| e.power_cycle())?;
        let mut act = match self.session.take() {
            Some(a) => a,
            None => return Err(HelperError::new("E_NO_SESSION", "no session")),
        };
        self.snapshot = Some(act.snapshot());
        let r = self.read_range(&mut act, req.id, offset, length, chunk, false, "verify");
        self.snapshot = None;
        let (data, _) = match r {
            Ok(x) => x,
            Err(e) => {
                if e.code == "E_CANCELLED" && !self.eof {
                    self.session = Some(act);
                }
                return Err(e.power_cycle());
            }
        };
        let got = sha256::digest_hex(&data);
        let d = match &act.retained {
            Some(p) if p.same_range(offset, length) => Some(session::diff(offset, &p.data, &data)),
            _ => None,
        };
        let retained_ok = d.as_ref().map_or(true, |d| d.diff_bytes == 0);
        let m = got == want && retained_ok;
        let (diff_bytes, first_diff, blocks) = match d {
            Some(d) => (d.diff_bytes, d.first_diff, d.mismatch_blocks),
            None => (0, None, Vec::new()),
        };
        let fields = obj(vec![
            ("match", m.into()),
            ("sha256", got.into()),
            ("diff_bytes", diff_bytes.into()),
            ("first_diff", first_diff.into()),
            ("mismatch_blocks", blocks.into()),
        ]);
        self.session = Some(act);
        if m {
            Ok(fields)
        } else {
            Err(HelperError::new("E_VERIFY_MISMATCH", "the re-read range differs from the expected hash or the retained pass")
                .power_cycle()
                .details(fields))
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn read_range(
        &mut self,
        act: &mut Active,
        id: u32,
        offset: u32,
        length: u32,
        chunk: u32,
        emit: bool,
        phase: &'static str,
    ) -> Result<(Vec<u8>, u32), HelperError> {
        let len = length as usize;
        let chunk = chunk as usize;
        let max_event = (MAX_DATA_EVENT / chunk) * chunk;
        let mut buf = vec![0u8; len];
        self.start_progress(id, phase, len as u64);
        let (mut pos, mut sent, mut cdbs) = (0usize, 0usize, 0u32);
        while pos < len {
            self.poll(id)?;
            let n = chunk.min(len - pos);
            act.dev.read_flash(offset + pos as u32, &mut buf[pos..pos + n])?;
            cdbs += 1;
            pos += n;
            if emit && (pos - sent >= max_event || pos == len) {
                let ev = obj(vec![
                    ("id", id.into()),
                    ("ev", "data".into()),
                    ("offset", (offset + sent as u32).into()),
                    ("len", (pos - sent).into()),
                    ("b64", b64::encode(&buf[sent..pos]).into()),
                ]);
                self.write(&ev);
                sent = pos;
            }
            self.progress(id, phase, pos as u64, len as u64);
        }
        Ok((buf, cdbs))
    }

    fn progress_event(&mut self, id: u32, phase: &str, done: u64, total: u64) {
        let ev = obj(vec![
            ("id", id.into()),
            ("ev", "progress".into()),
            ("phase", phase.into()),
            ("done", done.into()),
            ("total", total.into()),
        ]);
        self.write(&ev);
        self.last_progress = Instant::now();
    }

    fn start_progress(&mut self, id: u32, phase: &str, total: u64) {
        self.progress_event(id, phase, 0, total);
    }

    fn progress(&mut self, id: u32, phase: &str, done: u64, total: u64) {
        if done < total && self.last_progress.elapsed().as_millis() >= PROGRESS_MIN_MS {
            self.progress_event(id, phase, done, total);
        }
    }

    /// Between CDBs of a long command: answer `cancel` and `status`, refuse everything else with `E_BUSY`.
    fn poll(&mut self, current: u32) -> Result<(), HelperError> {
        loop {
            match self.rx.try_recv() {
                Ok(Input::Line(b)) => self.busy_line(current, &b),
                Ok(Input::TooLong) => {
                    self.reply_err(None, HelperError::new("E_LINE_TOO_LONG", "request line longer than 65,536 bytes"))
                }
                Ok(Input::Eof) | Err(TryRecvError::Disconnected) => {
                    self.eof = true;
                    break;
                }
                Err(TryRecvError::Empty) => break,
            }
        }
        if self.eof || self.out_failed || self.cancel_requested {
            self.cancel_requested = false;
            return Err(HelperError::new("E_CANCELLED", "cancelled"));
        }
        Ok(())
    }

    fn busy_line(&mut self, current: u32, bytes: &[u8]) {
        self.last_request = Instant::now();
        let req = match parse_request(bytes) {
            Ok(r) => r,
            Err((id, e)) => return self.reply_err(id, e),
        };
        match req.cmd.as_str() {
            "cancel" => {
                let target = req.only(&["target"]).and_then(|_| req.req_u32("target"));
                match target {
                    Ok(t) if t == current => {
                        self.cancel_requested = true;
                        self.reply_ok(req.id, obj(vec![("cancelled", true.into())]));
                    }
                    Ok(_) => self.reply_ok(req.id, obj(vec![("cancelled", false.into())])),
                    Err(e) => self.reply_err(Some(req.id), e),
                }
            }
            "status" => match req.only(&[]) {
                Ok(()) => {
                    let v = self.status_value();
                    self.reply_ok(req.id, v);
                }
                Err(e) => self.reply_err(Some(req.id), e),
            },
            _ => self.reply_err(Some(req.id), HelperError::new("E_BUSY", format!("command {} is running", current))),
        }
    }

    fn cmd_elevate(&mut self, req: &Request) -> Result<Value, HelperError> {
        req.only(&["pipe", "token", "self_sha256"])?;
        if matches!(self.role, Role::ElevatedWorker { .. }) {
            return Err(bad("the elevated worker refuses elevate"));
        }
        if self.session.is_some() {
            return Err(HelperError::new("E_BUSY", "close the session before elevating"));
        }
        let pipe = req.req_str("pipe")?.to_string();
        let token = req.req_str("token")?.to_string();
        let self_sha256 = req.req_str("self_sha256")?.to_ascii_lowercase();
        if !valid_pipe_name(&pipe) {
            return Err(bad("'pipe' must be \\\\.\\pipe\\fm1box-usb-<32 lowercase hex>"));
        }
        if !sha256::is_hex64(&token) {
            return Err(bad("'token' must be 64 lowercase hex digits"));
        }
        if !sha256::is_hex64(&self_sha256) {
            return Err(bad("'self_sha256' must be 64 hex digits"));
        }
        self.backend.elevate(&ElevateRequest { pipe, token, self_sha256 })
    }

    fn sim_advance(&mut self, req: &Request) -> Result<Value, HelperError> {
        req.only(&["ms"])?;
        let ms = req.req_u32("ms")? as u64;
        let target = self.clock.now_ms() + ms;
        while let Some(due) = self.keepalive_due() {
            if due > target {
                break;
            }
            if self.clock.now_ms() < due {
                self.clock.set_ms(due);
            }
            self.keepalive_tick();
        }
        if self.clock.now_ms() < target {
            self.clock.set_ms(target);
        }
        Ok(obj(vec![("now_ms", self.clock.now_ms().into())]))
    }
}

fn unreachable_candidate() -> Candidate {
    Candidate {
        path: String::new(),
        instance: String::new(),
        vid: 0,
        pid: 0,
        os_vendor: String::new(),
        os_product: String::new(),
        source: "none",
    }
}

/// `^\\\\\.\\pipe\\fm1box-usb-[0-9a-f]{32}$` (the decoded string is `\\.\pipe\fm1box-usb-<hex>`).
pub fn valid_pipe_name(p: &str) -> bool {
    const PREFIX: &str = "\\\\.\\pipe\\fm1box-usb-";
    match p.strip_prefix(PREFIX) {
        Some(rest) => rest.len() == 32 && rest.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)),
        None => false,
    }
}

/// 64 lowercase hex (worker `--token`).
pub fn valid_token(t: &str) -> bool {
    sha256::is_hex64(t)
}

pub fn list_value(d: &Discovery) -> Value {
    let devices: Vec<Value> = d
        .candidates
        .iter()
        .map(|c| {
            obj(vec![
                ("path", c.path.clone().into()),
                ("instance", c.instance.clone().into()),
                ("usb", obj(vec![("vid", format!("{:04x}", c.vid).into()), ("pid", format!("{:04x}", c.pid).into())])),
                ("os_vendor", c.os_vendor.clone().into()),
                ("os_product", c.os_product.clone().into()),
                ("source", c.source.into()),
            ])
        })
        .collect();
    obj(vec![
        ("devices", Value::Arr(devices)),
        ("other_disks_skipped", d.other_disks_skipped.into()),
        ("scsi_commands_sent", 0u32.into()),
        ("handles_opened", 0u32.into()),
    ])
}

/// One `fatal` line (printed by the binaries before exiting 2, 3 or 4).
pub fn fatal_line(code: &'static str, message: &str) -> String {
    obj(vec![("ev", "fatal".into()), ("code", code.into()), ("message", message.into())]).to_json()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pipe_and_token_validation() {
        assert!(valid_pipe_name("\\\\.\\pipe\\fm1box-usb-0123456789abcdef0123456789abcdef"));
        assert!(!valid_pipe_name("\\\\.\\pipe\\fm1box-usb-0123456789ABCDEF0123456789abcdef"));
        assert!(!valid_pipe_name("\\\\.\\pipe\\other-0123456789abcdef0123456789abcdef"));
        assert!(!valid_pipe_name("\\\\.\\pipe\\fm1box-usb-0123456789abcdef0123456789abcde"));
        assert!(valid_token(&"ab".repeat(32)));
        assert!(!valid_token(&"AB".repeat(32)));
    }
    #[test]
    fn t_h5_request_parsing() {
        assert!(parse_request(b"{\"id\":1,\"cmd\":\"ping\"}").is_ok());
        let e = parse_request(b"{\"id\":1,\"cmd\":\"ping\",\"id\":2}").err().unwrap();
        assert_eq!(e.1.code, "E_BAD_REQUEST");
        assert_eq!(parse_request(&[0xFF, 0xFE]).err().unwrap().1.code, "E_BAD_REQUEST");
        assert_eq!(parse_request(b"{\"id\":-1,\"cmd\":\"ping\"}").err().unwrap().1.code, "E_BAD_REQUEST");
        assert_eq!(parse_request(b"{\"id\":7,\"cmd\":3}").err().unwrap().0, Some(7));
        assert!(parse_request(b"{\"id\":1,\"cmd\":\"x\",\"a\":[[[[1]]]]}").is_err());
    }
}
