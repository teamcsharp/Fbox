#![forbid(unsafe_code)]
#![cfg(feature = "sim")]
//! T-H6..T-H10 against `fm1box-usb-sim --sim`. Passing shows conformance to the third-party mocks the
//! simulator was written from (test_unbrick.py MockScsi); it is not evidence of device behaviour.

mod common;
use common::*;
use fm1box_usb::json::Value;
use fm1box_usb::{b64, sha256};

const SIM: &str = env!("CARGO_BIN_EXE_fm1box-usb-sim");

fn sim() -> Proc {
    Proc::spawn(SIM, &["--sim"])
}

fn reset(p: &mut Proc, devices: &str) {
    p.ok(&format!(r#"{{"cmd":"sim.reset","devices":{}}}"#, devices));
}

fn loader(p: &mut Proc) -> String {
    s(&p.ok(r#"{"cmd":"sim.loader"}"#), "b64")
}

fn open(p: &mut Proc, extra: &str) -> Reply {
    let l = loader(p);
    p.call(&format!(r#"{{"cmd":"open","loader_b64":"{}"{}}}"#, l, extra))
}

fn stats(p: &mut Proc) -> Vec<Value> {
    p.ok(r#"{"cmd":"sim.stats"}"#).get("per_device").unwrap().as_arr().unwrap().to_vec()
}

fn cdb(d: &Value, op: &str) -> i64 {
    d.get("cdbs").unwrap().get(op).and_then(Value::as_i64).unwrap_or(0)
}

fn counts(p: &mut Proc, op: &str) -> i64 {
    p.ok(r#"{"cmd":"status"}"#).get("cdb_counts").unwrap().get(op).and_then(Value::as_i64).unwrap_or(0)
}

fn session_open(p: &mut Proc) -> bool {
    !p.ok(r#"{"cmd":"status"}"#).get("session").unwrap().is_null()
}

/// T-H10: suite-wide invariants, checked at the end of every test here.
fn invariants(p: &mut Proc) {
    for d in stats(p) {
        assert_eq!(n(&d, "vendor_cdbs_before_identity"), 0, "vendor CDB before INQUIRY: {}", d.to_json());
        assert_eq!(n(&d, "flash_writes"), 0, "flash write reached a device");
        assert_eq!(n(&d, "erases"), 0, "erase reached a device");
        if s(&d, "kind") == "decoy-disk" {
            assert!(d.get("cdbs").unwrap().as_obj().unwrap().is_empty(), "decoy disk was sent a CDB");
            assert_eq!(n(&d, "handles_opened"), 0, "decoy disk was opened");
        }
    }
}

// ---------------------------------------------------------------- T-H6 identity matrix

#[test]
fn t_h6_decoy_disk_is_counted_never_touched() {
    let mut p = sim();
    reset(&mut p, r#"[{"kind":"decoy-disk"},{"kind":"fm1-rom","seed":3},{"kind":"decoy-disk"}]"#);
    let l = p.ok(r#"{"cmd":"list"}"#);
    assert_eq!(l.get("devices").unwrap().as_arr().unwrap().len(), 1);
    assert_eq!(n(&l, "other_disks_skipped"), 2);
    let o = open(&mut p, "");
    assert_eq!(s(o.result(), "path"), "sim:1");
    p.ok(r#"{"cmd":"read","session":"s1","offset":0,"length":4096,"emit":false}"#);
    p.ok(r#"{"cmd":"sim.advance","ms":5000}"#);
    let st = stats(&mut p);
    for i in [0usize, 2] {
        assert!(st[i].get("cdbs").unwrap().as_obj().unwrap().is_empty());
        assert_eq!(n(&st[i], "handles_opened"), 0);
    }
    invariants(&mut p);
}

#[test]
fn t_h6_other_product_gets_one_inquiry_then_identity_changed() {
    let mut p = sim();
    reset(&mut p, r#"[{"kind":"wl82-other-product"}]"#);
    let r = open(&mut p, "");
    assert_eq!(r.code(), "E_IDENTITY_CHANGED");
    assert!(s(r.error(), "hint").contains("download mode"));
    let d = &stats(&mut p)[0];
    assert_eq!(d.get("cdbs").unwrap().to_json(), r#"{"12":1}"#);
    assert_eq!(n(d, "handles_opened"), 1);
    // identify reports match:false as a normal result, with one INQUIRY.
    let id = p.ok(r#"{"cmd":"identify"}"#);
    assert_eq!(id.get("match").unwrap().as_bool(), Some(false));
    assert_eq!(cdb(&stats(&mut p)[0], "12"), 2);
    invariants(&mut p);
}

#[test]
fn t_h6_foreign_inquiry_vendor_is_identity_mismatch() {
    let mut p = sim();
    reset(&mut p, r#"[{"kind":"wl82-inquiry-foreign"}]"#);
    assert_eq!(open(&mut p, "").code(), "E_IDENTITY_MISMATCH");
    assert_eq!(stats(&mut p)[0].get("cdbs").unwrap().to_json(), r#"{"12":1}"#);
    invariants(&mut p);
}

#[test]
fn t_h6_zero_or_two_candidates_refuse_without_opening() {
    let mut p = sim();
    reset(&mut p, r#"[{"kind":"decoy-disk"}]"#);
    let r = open(&mut p, "");
    assert_eq!(r.code(), "E_NO_DEVICE");
    assert_eq!(r.error().get("retryable").unwrap().as_bool(), Some(true));
    assert_eq!(p.call(r#"{"cmd":"identify"}"#).code(), "E_NO_DEVICE");
    reset(&mut p, r#"[{"kind":"fm1-rom"},{"kind":"fm1-rom","seed":2}]"#);
    assert_eq!(open(&mut p, "").code(), "E_AMBIGUOUS_DEVICE");
    assert_eq!(p.call(r#"{"cmd":"identify"}"#).code(), "E_AMBIGUOUS_DEVICE");
    for d in stats(&mut p) {
        assert_eq!(n(&d, "handles_opened"), 0);
        assert!(d.get("cdbs").unwrap().as_obj().unwrap().is_empty());
    }
    invariants(&mut p);
}

#[test]
fn t_h6_wrong_loader_refused_with_no_cdb_at_all() {
    let mut p = sim();
    let mut l = b64::decode(&loader(&mut p)).unwrap();
    l[100] ^= 0x40;
    let r = p.call(&format!(r#"{{"cmd":"open","loader_b64":"{}"}}"#, b64::encode(&l)));
    assert_eq!(r.code(), "E_LOADER_REJECTED");
    let bogus = vec![0u8; 24064];
    assert_eq!(p.call(&format!(r#"{{"cmd":"open","loader_b64":"{}"}}"#, b64::encode(&bogus))).code(), "E_LOADER_REJECTED");
    let d = &stats(&mut p)[0];
    assert_eq!(n(d, "handles_opened"), 0);
    assert!(d.get("cdbs").unwrap().as_obj().unwrap().is_empty());
    invariants(&mut p);
}

#[test]
fn t_h6_expect_instance_mismatch_is_path_rejected() {
    let mut p = sim();
    let r = open(&mut p, r#","expect_instance":"SIM\\OTHER\\9""#);
    assert_eq!(r.code(), "E_PATH_REJECTED");
    assert_eq!(n(&stats(&mut p)[0], "handles_opened"), 0);
    invariants(&mut p);
}

#[test]
fn t_h6_foreign_chip_key_refused_after_loader_with_zero_reads() {
    let mut p = sim();
    reset(&mut p, r#"[{"kind":"wl82-foreign-chip","chip_key":"0x1234"}]"#);
    let r = open(&mut p, "");
    assert_eq!(r.code(), "E_CHIP_KEY");
    assert!(s(r.error(), "hint").contains("power-cycle"));
    let d = &stats(&mut p)[0];
    assert_eq!((cdb(d, "FB06"), cdb(d, "FB08"), cdb(d, "FC09"), cdb(d, "FC0A"), cdb(d, "FD05")), (4, 1, 1, 0, 0));
    assert!(!session_open(&mut p));
    invariants(&mut p);
}

#[test]
fn t_h6_unknown_jedec_refused_with_zero_reads() {
    let mut p = sim();
    reset(&mut p, r#"[{"kind":"fm1-rom","jedec":"0x123456"}]"#);
    assert_eq!(open(&mut p, "").code(), "E_FLASH_ID");
    let d = &stats(&mut p)[0];
    assert_eq!((cdb(d, "FC0A"), cdb(d, "FD05")), (1, 0));
    // The second known part (0xB36014) is accepted.
    reset(&mut p, r#"[{"kind":"fm1-rom","jedec":"0xB36014"}]"#);
    assert_eq!(s(open(&mut p, "").result().get("flash").unwrap(), "jedec"), "0xB36014");
    invariants(&mut p);
}

// ---------------------------------------------------------------- T-H7 read path

#[test]
fn t_h7_reads_partial_ranges_bounds_and_locates_a_flipped_sector() {
    let mut p = sim();
    let img = image(11);
    for (i, c) in img.chunks(32768).enumerate() {
        p.ok(&format!(r#"{{"cmd":"sim.load","device":0,"offset":{},"b64":"{}"}}"#, i * 32768, b64::encode(c)));
    }
    assert_eq!(p.call(r#"{"cmd":"sim.load","device":0,"offset":1048575,"b64":"AAA="}"#).code(), "E_RANGE");
    open(&mut p, "").result();
    for (off, len, chunk) in [(0x1234u32, 5000usize, 16u32), (0xFFF00, 256, 500), (0xFFFFF, 1, 512), (0x400, 4096, 333)] {
        let r = p.call(&format!(r#"{{"cmd":"read","session":"s1","offset":{},"length":{},"chunk":{}}}"#, off, len, chunk));
        let mut got = Vec::new();
        for (o, b) in r.data() {
            assert_eq!(o as usize, off as usize + got.len());
            got.extend(b);
        }
        assert_eq!(got, &img[off as usize..off as usize + len]);
        assert_eq!(n(r.result(), "cdbs") as usize, (len + chunk as usize - 1) / chunk as usize);
        assert_eq!(s(r.result(), "sha256"), sha256::digest_hex(&img[off as usize..off as usize + len]));
    }
    for (body, code) in [
        (r#"{"cmd":"read","session":"s1","offset":1048575,"length":2}"#, "E_RANGE"),
        (r#"{"cmd":"read","session":"s1","offset":0,"length":0}"#, "E_RANGE"),
        (r#"{"cmd":"read","session":"s1","offset":4294967295,"length":1}"#, "E_RANGE"),
        (r#"{"cmd":"read","session":"s1","offset":-1,"length":1}"#, "E_BAD_REQUEST"),
        (r#"{"cmd":"read","session":"s1","offset":0,"length":16,"chunk":15}"#, "E_CHUNK"),
        (r#"{"cmd":"read","session":"s1","offset":0,"length":16,"chunk":513}"#, "E_CHUNK"),
        (r#"{"cmd":"read","session":"s2","offset":0,"length":16}"#, "E_NO_SESSION"),
    ] {
        assert_eq!(p.call(body).code(), code, "{}", body);
    }
    assert!(session_open(&mut p), "argument errors do not close the session");
    let fd05_before = counts(&mut p, "FD05");
    // full pass 1, then pass 2 with one flipped bit at 0x23456
    let full = r#"{"cmd":"read","session":"s1","offset":0,"length":1048576,"emit":false}"#;
    assert_eq!(n(&p.ok(full), "cdbs"), 2048);
    p.ok(r#"{"cmd":"sim.fault","kind":"bitflip_once","at":144470}"#);
    let r2 = p.ok(full);
    assert_eq!(r2.get("matches_previous_pass").unwrap().as_bool(), Some(false));
    assert_eq!(r2.get("mismatch_blocks").unwrap().to_json(), "[143360]");
    let st = p.ok(r#"{"cmd":"status"}"#);
    assert!(st.get("session").unwrap().get("verified_full_sha256").unwrap().is_null());
    // verify re-reads (clean now): the hash matches the image but the retained pass (with the flip) differs.
    let v = p.call(&format!(r#"{{"cmd":"verify","session":"s1","offset":0,"length":1048576,"sha256":"{}"}}"#, sha256::digest_hex(&img)));
    assert_eq!(v.code(), "E_VERIFY_MISMATCH");
    let d = v.error().get("details").unwrap();
    assert_eq!(n(d, "diff_bytes"), 1);
    assert_eq!(n(d, "first_diff"), 0x23456);
    assert_eq!(d.get("mismatch_blocks").unwrap().to_json(), "[143360]");
    assert!(v.events.iter().all(|e| e.get("ev").and_then(Value::as_str) != Some("data")), "verify emits no data");
    assert_eq!(counts(&mut p, "FD05") - fd05_before, 3 * 2048);
    // two clean full passes in a row set verified_full_sha256
    p.ok(full);
    p.ok(full);
    let st = p.ok(r#"{"cmd":"status"}"#);
    assert_eq!(s(st.get("session").unwrap(), "verified_full_sha256"), sha256::digest_hex(&img));
    invariants(&mut p);
}

// ---------------------------------------------------------------- T-H8 faults

fn fault_case(kind: &str, at: u32) -> (Proc, Reply) {
    let mut p = sim();
    open(&mut p, "").result();
    p.ok(&format!(r#"{{"cmd":"sim.fault","kind":"{}","at":{}}}"#, kind, at));
    let r = p.call(r#"{"cmd":"read","session":"s1","offset":0,"length":1048576,"emit":true}"#);
    (p, r)
}

#[test]
fn t_h8_short_read() {
    let (mut p, r) = fault_case("short_read", 0x800);
    assert_eq!(r.code(), "E_SHORT_READ");
    assert!(s(r.error(), "hint").contains("power-cycle"));
    assert_eq!(counts(&mut p, "FD05"), 5, "no retry");
    assert!(!session_open(&mut p));
    invariants(&mut p);
}

#[test]
fn t_h8_scsi_error() {
    let (mut p, r) = fault_case("scsi_error", 0x800);
    assert_eq!(r.code(), "E_SCSI_STATUS");
    assert_eq!(n(r.error(), "scsi_status"), 2);
    assert!(s(r.error(), "sense").starts_with("70000300"));
    assert_eq!(counts(&mut p, "FD05"), 5, "no retry");
    assert!(!session_open(&mut p));
    invariants(&mut p);
}

#[test]
fn t_h8_drop_after_bytes_is_device_lost() {
    let (mut p, r) = fault_case("drop_after_bytes", 10000);
    assert_eq!(r.code(), "E_DEVICE_LOST");
    assert_eq!(counts(&mut p, "FD05"), 20, "no retry");
    assert!(!session_open(&mut p));
    // 19 full chunks were delivered before the loss.
    assert_eq!(r.data().iter().map(|(_, b)| b.len()).sum::<usize>(), 0, "no partial data event below 24 KiB");
    assert!(p.ok(r#"{"cmd":"list"}"#).get("devices").unwrap().as_arr().unwrap().is_empty());
    invariants(&mut p);
}

#[test]
fn t_h8_stall_beyond_cdb_timeout_is_timeout() {
    let (mut p, r) = fault_case("stall_ms", 6000);
    assert_eq!(r.code(), "E_TIMEOUT");
    assert_eq!(counts(&mut p, "FD05"), 1, "no retry");
    assert!(!session_open(&mut p));
    let (mut p2, r2) = fault_case("stall_ms", 100);
    assert!(r2.ok(), "a short stall is not an error");
    invariants(&mut p);
    invariants(&mut p2);
}

#[test]
fn t_h8_wrong_echo() {
    // ordinal 0 = the JUMP reply during open
    let mut p = sim();
    p.ok(r#"{"cmd":"sim.fault","kind":"wrong_echo","at":0}"#);
    let r = open(&mut p, "");
    assert_eq!(r.code(), "E_ECHO_MISMATCH");
    let d = &stats(&mut p)[0];
    assert_eq!((cdb(d, "FB08"), cdb(d, "FC09"), cdb(d, "FD05")), (1, 0, 0));
    assert!(!session_open(&mut p));
    // ordinal 1 = READ_KEY
    let mut p = sim();
    p.ok(r#"{"cmd":"sim.fault","kind":"wrong_echo","at":1}"#);
    assert_eq!(open(&mut p, "").code(), "E_ECHO_MISMATCH");
    // on a keepalive: device_lost event, session closed
    let mut p = sim();
    open(&mut p, "").result();
    p.ok(r#"{"cmd":"sim.fault","kind":"wrong_echo","at":0}"#);
    let a = p.call(r#"{"cmd":"sim.advance","ms":1500}"#);
    assert!(a.events.iter().any(|e| e.get("ev").and_then(Value::as_str) == Some("device_lost")));
    assert!(!session_open(&mut p));
    let st = p.ok(r#"{"cmd":"status"}"#);
    assert_eq!(n(st.get("keepalive").unwrap(), "failed"), 1);
    invariants(&mut p);
}

// ---------------------------------------------------------------- T-H9 keepalive

fn keepalive_run(mode: &str, idle: Option<(u32, &str)>, ms: u32) -> (Proc, Reply) {
    let mut p = sim();
    if let Some((at, c)) = idle {
        p.ok(&format!(r#"{{"cmd":"sim.fault","kind":"idle_reset_ms","at":{},"counts":"{}"}}"#, at, c));
    }
    let o = open(&mut p, &format!(r#","keepalive":"{}""#, mode));
    assert_eq!(s(o.result().get("keepalive").unwrap(), "opcode"), if mode == "tur" { "00" } else { "FC0A" });
    let r = p.call(&format!(r#"{{"cmd":"sim.advance","ms":{}}}"#, ms));
    (p, r)
}

#[test]
fn t_h9_idle_session_gap_never_exceeds_1000ms() {
    for (mode, op, base) in [("fc0a", "FC0A", 1), ("tur", "00", 0)] {
        let (mut p, r) = keepalive_run(mode, None, 10_000);
        assert_eq!(n(r.result(), "now_ms"), 10_000);
        let st = p.ok(r#"{"cmd":"status"}"#);
        assert_eq!(n(st.get("keepalive").unwrap(), "sent"), 10, "{}", mode);
        assert_eq!(n(st.get("keepalive").unwrap(), "failed"), 0);
        assert_eq!(n(st.get("cdb_counts").unwrap(), op), base + 10);
        let d = &stats(&mut p)[0];
        assert!(n(d, "max_idle_gap_ms") <= 1000, "{}", d.to_json());
        assert!(session_open(&mut p));
        invariants(&mut p);
    }
}

#[test]
fn t_h9_vendor_only_idle_reset_loses_tur_keeps_fc0a() {
    let (mut p, r) = keepalive_run("tur", Some((3000, "vendor-only")), 5000);
    assert!(r.events.iter().any(|e| e.get("ev").and_then(Value::as_str) == Some("device_lost")));
    assert!(!session_open(&mut p));
    invariants(&mut p);
    let (mut p, r) = keepalive_run("fc0a", Some((3000, "vendor-only")), 5000);
    assert!(r.events.is_empty());
    assert!(session_open(&mut p));
    invariants(&mut p);
    let (mut p, _) = keepalive_run("tur", Some((3000, "any")), 5000);
    assert!(session_open(&mut p));
    invariants(&mut p);
}

#[test]
fn t_h9_no_keepalive_while_a_read_runs() {
    let mut p = sim();
    open(&mut p, "").result();
    p.ok(r#"{"cmd":"sim.advance","ms":2500}"#);
    assert_eq!(counts(&mut p, "FC0A"), 3);
    // Virtual time passes inside the read (its first CDB stalls 900 ms, so the keepalive deadline is crossed
    // mid-read) but no keepalive is interleaved: the device thread issues only the read's CDBs.
    p.ok(r#"{"cmd":"sim.fault","kind":"stall_ms","at":900}"#);
    p.ok(r#"{"cmd":"read","session":"s1","offset":0,"length":1048576,"emit":false}"#);
    assert_eq!(counts(&mut p, "FC0A"), 3);
    assert_eq!(counts(&mut p, "FD05"), 2048);
    // The keepalive is due 1,000 ms after the last CDB of the read, not before.
    p.ok(r#"{"cmd":"sim.advance","ms":999}"#);
    assert_eq!(counts(&mut p, "FC0A"), 3);
    p.ok(r#"{"cmd":"sim.advance","ms":1}"#);
    assert_eq!(counts(&mut p, "FC0A"), 4);
    invariants(&mut p);
}

#[test]
fn t_h10_sim_commands_validate_their_input() {
    let mut p = sim();
    assert_eq!(p.call(r#"{"cmd":"sim.fault","kind":"melt","at":1}"#).code(), "E_BAD_REQUEST");
    assert_eq!(p.call(r#"{"cmd":"sim.fault","kind":"short_read","at":1,"counts":"any"}"#).code(), "E_BAD_REQUEST");
    assert_eq!(p.call(r#"{"cmd":"sim.reset","devices":[{"kind":"toaster"}]}"#).code(), "E_BAD_REQUEST");
    assert_eq!(p.call(r#"{"cmd":"sim.nope"}"#).code(), "E_UNKNOWN_CMD");
    let big = b64::encode(&vec![0u8; 32769]);
    assert_eq!(p.call(&format!(r#"{{"cmd":"sim.load","device":0,"offset":0,"b64":"{}"}}"#, big)).code(), "E_BAD_REQUEST");
    invariants(&mut p);
}
