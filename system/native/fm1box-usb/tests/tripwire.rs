#![forbid(unsafe_code)]
//! T-H13: source-scan tripwires. These test the code as written, not the OS.

use std::fs;
use std::path::{Path, PathBuf};

const UNSAFE_ALLOWED: [&str; 5] =
    ["discover/windows.rs", "discover/linux.rs", "os/windows.rs", "os/linux.rs", "elevate/windows.rs"];
const DENY_ROOTS: [&str; 4] = ["lib.rs", "os/mod.rs", "discover/mod.rs", "elevate/mod.rs"];

fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in fs::read_dir(dir).unwrap() {
        let p = e.unwrap().path();
        if p.is_dir() {
            rs_files(&p, out);
        } else if p.extension().map_or(false, |x| x == "rs") {
            out.push(p);
        }
    }
}

fn rel(p: &Path, base: &Path) -> String {
    p.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/")
}

/// Whole-word occurrences of `unsafe` (so `unsafe_code` does not count).
fn has_unsafe_token(text: &str) -> bool {
    let b = text.as_bytes();
    let w = b"unsafe";
    let ident = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    (0..b.len().saturating_sub(w.len() - 1)).any(|i| {
        &b[i..i + w.len()] == w && (i == 0 || !ident(b[i - 1])) && (i + w.len() >= b.len() || !ident(b[i + w.len()]))
    })
}

#[test]
fn t_h13_unsafe_only_in_the_listed_files_and_headers_match() {
    let src = crate_dir().join("src");
    let mut files = Vec::new();
    rs_files(&src, &mut files);
    assert!(files.len() >= 25, "expected the full source tree, found {}", files.len());
    for f in &files {
        let r = rel(f, &src);
        let text = fs::read_to_string(f).unwrap();
        let first = text.lines().next().unwrap_or("");
        if UNSAFE_ALLOWED.contains(&r.as_str()) {
            assert_eq!(first, "#![allow(unsafe_code)]", "{}", r);
        } else if DENY_ROOTS.contains(&r.as_str()) {
            assert_eq!(first, "#![deny(unsafe_code)]", "{}", r);
            assert!(!has_unsafe_token(&text), "`unsafe` in {}", r);
        } else {
            assert_eq!(first, "#![forbid(unsafe_code)]", "{}", r);
            assert!(!has_unsafe_token(&text), "`unsafe` in {}", r);
        }
    }
    let mut tests = Vec::new();
    rs_files(&crate_dir().join("tests"), &mut tests);
    for f in &tests {
        if f.file_name().map_or(false, |n| n == "tripwire.rs") {
            continue; // this file names the token it searches for
        }
        let text = fs::read_to_string(f).unwrap();
        assert!(text.starts_with("#![forbid(unsafe_code)]"), "{}", f.display());
        assert!(!has_unsafe_token(&text), "`unsafe` in {}", f.display());
    }
}

#[test]
fn t_h13_os_backends_contain_no_opcode_constant_and_no_cdb_literal() {
    let dir = crate_dir().join("src/os");
    let mut files = Vec::new();
    rs_files(&dir, &mut files);
    for f in &files {
        let text = fs::read_to_string(f).unwrap();
        let code: String = text.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
        assert!(!code.contains("; 16]"), "{}: array literal of 16", f.display());
        let b = code.as_bytes();
        let mut i = 0;
        while i + 2 < b.len() {
            if b[i] == b'0' && (b[i + 1] == b'x' || b[i + 1] == b'X') && (i == 0 || !b[i - 1].is_ascii_alphanumeric()) {
                let mut j = i + 2;
                let mut hex = String::new();
                while j < b.len() && (b[j].is_ascii_hexdigit() || b[j] == b'_') {
                    if b[j] != b'_' {
                        hex.push((b[j] as char).to_ascii_uppercase());
                    }
                    j += 1;
                }
                let vendor = hex.len() == 4 && (hex.starts_with("FB") || hex.starts_with("FC") || hex.starts_with("FD"));
                assert!(!vendor && hex != "12", "{}: opcode-like constant 0x{}", f.display(), hex);
                i = j;
            } else {
                i += 1;
            }
        }
    }
}

#[test]
fn t_h13_protocol_fixture_equals_compiled_tables() {
    let on_disk = fs::read_to_string(crate_dir().join("protocol-v1.json")).unwrap();
    let v = fm1box_usb::json::parse(&on_disk).unwrap();
    assert_eq!(v, fm1box_usb::protocol::describe());
    let cmds: Vec<&str> = v.get("commands").unwrap().as_arr().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
    assert_eq!(cmds, fm1box_usb::protocol::COMMANDS.to_vec());
    assert_eq!(v.get("error_codes").unwrap().as_arr().unwrap().len(), 40);
}

#[test]
fn t_h13_real_binary_under_sim_is_a_stub_and_sim_is_feature_gated() {
    let real = fs::read_to_string(crate_dir().join("src/bin/real.rs")).unwrap();
    let stub_at = real.find("#[cfg(feature = \"sim\")]").expect("sim stub");
    let stub = &real[stub_at..real.find("#[cfg(not(feature = \"sim\"))]").expect("real main")];
    assert!(stub.contains("E_SIM_BUILD") && stub.contains("exit(2)"));
    assert!(!stub.contains("run_sim") && !stub.contains("main_real"));
    let lib = fs::read_to_string(crate_dir().join("src/lib.rs")).unwrap();
    assert!(lib.contains("#[cfg(feature = \"sim\")]\npub mod sim;"));
    for m in ["pub mod discover;", "pub mod os;"] {
        let at = lib.find(m).unwrap();
        assert!(lib[..at].trim_end().ends_with("#[cfg(not(feature = \"sim\"))]"), "{} must be cfg(not(sim))", m);
    }
    assert!(lib.contains("#[cfg(all(windows, not(feature = \"sim\")))]\npub mod elevate;"));
    let cargo = fs::read_to_string(crate_dir().join("Cargo.toml")).unwrap();
    let deps = cargo.split("[dependencies]").nth(1).unwrap();
    let deps_body = deps.split("\n[").next().unwrap();
    assert!(deps_body.lines().all(|l| l.trim().is_empty() || l.trim().starts_with('#')), "no third-party crates");
    assert!(cargo.contains("required-features = [\"sim\"]"));
}

#[test]
fn t_h13_synthetic_loader_and_sim_hooks_stay_in_src_sim() {
    let src = crate_dir().join("src");
    let mut files = Vec::new();
    rs_files(&src, &mut files);
    for f in &files {
        let r = rel(f, &src);
        if r.starts_with("sim/") || r == "lib.rs" {
            continue;
        }
        let text = fs::read_to_string(f).unwrap();
        assert!(!text.contains("synthetic_loader"), "{} references the synthetic loader", r);
        assert!(!text.contains("SimBackend"), "{} references the simulator", r);
    }
}

#[test]
fn t_h13_no_write_or_erase_opcode_is_constructible_by_text() {
    let gate = fs::read_to_string(crate_dir().join("src/gate.rs")).unwrap();
    for op in ["0xFB00", "0xFB01", "0xFB02", "0xFB04", "0xFC0C", "0xFC0D", "0xFC12", "0xFD07", "0xFC14"] {
        assert!(!gate.contains(&format!("= {};", op)), "gate.rs defines {}", op);
    }
}
