#![forbid(unsafe_code)]
#![allow(dead_code)]
//! Test harness: spawns a helper binary and speaks the JSON-lines protocol with it.

use fm1box_usb::json::{self, Value};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::Duration;

pub struct Proc {
    child: Child,
    stdin: Option<ChildStdin>,
    rx: Receiver<String>,
    next_id: u32,
    pub hello: Value,
}

pub struct Reply {
    pub events: Vec<Value>,
    pub reply: Value,
}

impl Reply {
    pub fn ok(&self) -> bool {
        self.reply.get("ok").and_then(Value::as_bool) == Some(true)
    }
    pub fn result(&self) -> &Value {
        assert!(self.ok(), "expected ok, got {}", self.reply.to_json());
        self.reply.get("result").unwrap()
    }
    pub fn code(&self) -> String {
        assert!(!self.ok(), "expected an error, got {}", self.reply.to_json());
        self.reply.get("error").and_then(|e| e.get("code")).and_then(Value::as_str).unwrap().to_string()
    }
    pub fn error(&self) -> &Value {
        self.reply.get("error").unwrap()
    }
    pub fn data(&self) -> Vec<(u32, Vec<u8>)> {
        self.events
            .iter()
            .filter(|e| e.get("ev").and_then(Value::as_str) == Some("data"))
            .map(|e| {
                let off = e.get("offset").unwrap().as_u32().unwrap();
                let len = e.get("len").unwrap().as_u32().unwrap();
                let b = fm1box_usb::b64::decode(e.get("b64").unwrap().as_str().unwrap()).unwrap();
                assert_eq!(b.len() as u32, len);
                (off, b)
            })
            .collect()
    }
}

impl Proc {
    pub fn spawn(exe: &str, args: &[&str]) -> Proc {
        let mut child = Command::new(exe)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn helper");
        let stdout = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                match line {
                    Ok(l) => {
                        assert!(l.len() <= 65536, "helper emitted a line of {} bytes", l.len());
                        if tx.send(l).is_err() {
                            return;
                        }
                    }
                    Err(_) => return,
                }
            }
        });
        let stdin = child.stdin.take();
        let mut p = Proc { child, stdin, rx, next_id: 0, hello: Value::Null };
        p.hello = p.line().expect("hello line");
        p
    }

    /// Next output line, or None after 30 s / EOF.
    pub fn line(&mut self) -> Option<Value> {
        let l = self.rx.recv_timeout(Duration::from_secs(30)).ok()?;
        Some(json::parse_with_depth(&l, 16).unwrap_or_else(|e| panic!("helper emitted invalid JSON {:?}: {}", e, l)))
    }

    pub fn send_raw(&mut self, text: &str) {
        self.send_bytes(text.as_bytes());
    }

    pub fn send_bytes(&mut self, raw: &[u8]) {
        let s = self.stdin.as_mut().expect("stdin open");
        s.write_all(raw).unwrap();
        s.flush().unwrap();
    }

    /// Inserts `"id":N` into `body` (a JSON object without id) and returns N.
    pub fn send(&mut self, body: &str) -> u32 {
        self.next_id += 1;
        let id = self.next_id;
        let rest = body.trim_start().strip_prefix('{').expect("object body");
        let sep = if rest.trim_start().starts_with('}') { "" } else { "," };
        self.send_raw(&format!("{{\"id\":{}{}{}\n", id, sep, rest));
        id
    }

    /// Collects lines until the terminal reply of `id`.
    pub fn wait_reply(&mut self, id: u32) -> Reply {
        let mut events = Vec::new();
        loop {
            let v = self.line().unwrap_or_else(|| panic!("no reply for id {}", id));
            if v.get("id").and_then(Value::as_u32) == Some(id) && v.get("ok").is_some() {
                return Reply { events, reply: v };
            }
            events.push(v);
        }
    }

    pub fn call(&mut self, body: &str) -> Reply {
        let id = self.send(body);
        self.wait_reply(id)
    }

    pub fn ok(&mut self, body: &str) -> Value {
        self.call(body).result().clone()
    }

    pub fn close_stdin(&mut self) {
        self.stdin = None;
    }

    pub fn wait_exit(&mut self) -> i32 {
        self.stdin = None;
        for _ in 0..300 {
            if let Some(s) = self.child.try_wait().unwrap() {
                return s.code().unwrap_or(-1);
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        panic!("helper did not exit");
    }
}

impl Drop for Proc {
    fn drop(&mut self) {
        self.stdin = None;
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Runs a binary with argv and closed stdin; returns (exit code, stdout lines).
pub fn run_argv(exe: &str, args: &[&str]) -> (i32, Vec<String>) {
    let out = Command::new(exe).args(args).stdin(Stdio::null()).stderr(Stdio::null()).output().expect("run");
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    (out.status.code().unwrap_or(-1), text.lines().map(str::to_string).collect())
}

pub fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or_else(|| panic!("missing string {} in {}", k, v.to_json())).to_string()
}

pub fn n(v: &Value, k: &str) -> i64 {
    v.get(k).and_then(Value::as_i64).unwrap_or_else(|| panic!("missing number {} in {}", k, v.to_json()))
}

/// Deterministic 1 MiB test image.
pub fn image(seed: u32) -> Vec<u8> {
    let mut x = seed | 1;
    (0..0x100000)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            (x >> 7) as u8
        })
        .collect()
}
