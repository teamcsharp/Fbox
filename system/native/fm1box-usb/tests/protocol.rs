#![forbid(unsafe_code)]
//! T-H11 (sim build) and T-H12 (real build) protocol tests.
//! No automated test runs `list`, `identify` or `open` of the real binary: it is exercised only with bad
//! argv, hello, `ping`, `describe`, `selftest` and commands refused before any device access.

mod common;
use common::*;
use fm1box_usb::json::{self, Value};

fn fixture() -> Value {
    json::parse(fm1box_usb::protocol::FIXTURE).unwrap()
}

fn str_list(v: &Value) -> Vec<String> {
    v.as_arr().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect()
}

#[cfg(not(feature = "sim"))]
mod real {
    use super::*;
    const EXE: &str = env!("CARGO_BIN_EXE_fm1box-usb");

    #[test]
    fn t_h12_real_binary_refuses_bad_argv() {
        for (args, code) in [
            (vec!["--sim"], "E_SIM_ONLY"),
            (vec!["--allow-write"], "E_WRITE_NOT_COMPILED"),
            (vec!["--bogus"], "E_BAD_REQUEST"),
            (vec!["--connect", "x"], "E_BAD_REQUEST"),
            (vec!["--connect", "\\\\.\\pipe\\nope", "--token", "zz"], "E_BAD_REQUEST"),
        ] {
            let (exit, lines) = run_argv(EXE, &args);
            assert_eq!(exit, 2, "{:?}", args);
            assert_eq!(lines.len(), 1, "{:?}", args);
            let v = json::parse(&lines[0]).unwrap();
            assert_eq!(s(&v, "ev"), "fatal");
            assert_eq!(s(&v, "code"), code, "{:?}", args);
        }
    }

    #[test]
    fn t_h12_real_binary_hello_and_offline_commands() {
        let mut p = Proc::spawn(EXE, &[]);
        let h = p.hello.clone();
        assert_eq!(s(&h, "ev"), "hello");
        assert_eq!(n(&h, "proto"), 1);
        assert_eq!(s(&h, "helper"), "fm1box-usb");
        assert_eq!(s(&h, "role"), "direct");
        assert_eq!(s(&h, "backend"), "scsi-passthrough");
        assert!(h.get("features").unwrap().as_arr().unwrap().is_empty());
        assert_eq!(h.get("write_compiled").unwrap().as_bool(), Some(false));
        assert_eq!(h.get("validated_on_hardware").unwrap().as_bool(), Some(false));
        assert_eq!(h.get("can_elevate").unwrap().as_bool(), Some(cfg!(windows)));
        assert_eq!(str_list(h.get("opcodes").unwrap()), vec!["00", "12", "FB06", "FB08", "FC09", "FC0A", "FD05"]);
        let allow = h.get("loader_allow").unwrap().as_arr().unwrap();
        assert_eq!(allow.len(), 1);
        assert_eq!(s(&allow[0], "sha256"), "d41da6126760c9d66660bcc0cac8d27d221806c5e369a8036921efe68dca5376");
        assert_eq!(n(&allow[0], "bytes"), 24064);
        assert_eq!(str_list(h.get("flash_ids").unwrap()), vec!["0x856014", "0xB36014"]);
        assert_eq!(s(&h, "chip_key"), "0x980F");
        assert_eq!(n(&h, "max_chunk"), 512);
        assert!(h.get("token").is_none());
        let exp = h.get("expect").unwrap();
        assert_eq!((s(exp, "usb"), s(exp, "vendor"), s(exp, "product")), ("4c4a:8057".into(), "WL82".into(), "UBOOT1.00".into()));

        assert_eq!(p.ok(r#"{"cmd":"ping"}"#), Value::Obj(vec![]));
        assert_eq!(p.ok(r#"{"cmd":"describe"}"#), fixture());
        let st = p.ok(r#"{"cmd":"selftest"}"#);
        assert_eq!(st.get("ok").unwrap().as_bool(), Some(true));
        assert!(st.get("checks").unwrap().as_arr().unwrap().len() >= 10);
        assert_eq!(p.call(r#"{"cmd":"sim.reset","devices":[]}"#).code(), "E_SIM_ONLY");
        assert_eq!(p.call(r#"{"cmd":"write.begin"}"#).code(), "E_WRITE_NOT_COMPILED");
        assert_eq!(p.call(r#"{"cmd":"erase.sector","offset":0}"#).code(), "E_WRITE_NOT_COMPILED");
        assert_eq!(p.call(r#"{"cmd":"nope"}"#).code(), "E_UNKNOWN_CMD");
        assert_eq!(p.call(r#"{"cmd":"read","session":"s1","offset":0,"length":1}"#).code(), "E_NO_SESSION");
        assert_eq!(p.call(r#"{"cmd":"ping","extra":1}"#).code(), "E_BAD_REQUEST");
        // elevate with a malformed pipe is refused before anything happens (no UAC prompt).
        let e = p.call(r#"{"cmd":"elevate","pipe":"x","token":"y","self_sha256":"z"}"#);
        assert_eq!(e.code(), if cfg!(windows) { "E_BAD_REQUEST" } else { "E_BAD_REQUEST" });
        // open with a wrong loader is refused before any discovery or device access.
        assert_eq!(p.call(r#"{"cmd":"open","loader_b64":"AAAA","expect_instance":null}"#).code(), "E_LOADER_REJECTED");
        assert_eq!(p.wait_exit(), 0);
    }

    #[test]
    fn t_h5_framing_real() {
        let mut p = Proc::spawn(EXE, &[]);
        framing_checks(&mut p);
        assert_eq!(p.wait_exit(), 0);
    }
}

/// T-H5: malformed, duplicate keys, depth 5, non-UTF-8, 65,537-byte line; the process survives.
fn framing_checks(p: &mut Proc) {
    let expect_null_err = |p: &mut Proc, raw: &[u8], code: &str| {
        p_send_bytes(p, raw);
        let v = p.line().unwrap();
        assert_eq!(v.get("ok").unwrap().as_bool(), Some(false), "{}", v.to_json());
        assert_eq!(v.get("error").unwrap().get("code").unwrap().as_str(), Some(code), "{}", v.to_json());
    };
    expect_null_err(p, b"{not json\n", "E_BAD_REQUEST");
    expect_null_err(p, b"{\"id\":1,\"id\":2,\"cmd\":\"ping\"}\n", "E_BAD_REQUEST");
    expect_null_err(p, b"[1,2]\n", "E_BAD_REQUEST");
    expect_null_err(p, &[0xFF, 0xFE, b'{', b'}', b'\n'], "E_BAD_REQUEST");
    expect_null_err(p, b"{\"id\":5,\"cmd\":\"ping\",\"a\":{\"b\":[{\"c\":[1]}]}}\n", "E_BAD_REQUEST");
    expect_null_err(p, b"{\"id\":5,\"cmd\":\"ping\",\"a\":NaN}\n", "E_BAD_REQUEST");
    let mut long = b"{\"id\":9,\"cmd\":\"ping\",\"pad\":\"".to_vec();
    long.resize(65537, b'a');
    long.push(b'\n');
    expect_null_err(p, &long, "E_LINE_TOO_LONG");
    // exactly 65,536 bytes is accepted by framing (then refused for the unknown field)
    let mut max = b"{\"id\":10,\"cmd\":\"ping\",\"pad\":\"".to_vec();
    max.resize(65534, b'a');
    max.extend_from_slice(b"\"}\n");
    assert_eq!(max.len(), 65537);
    p_send_bytes(p, &max);
    let v = p.line().unwrap();
    assert_eq!(v.get("id").unwrap().as_u32(), Some(10));
    assert_eq!(v.get("error").unwrap().get("code").unwrap().as_str(), Some("E_BAD_REQUEST"));
    // still alive
    assert_eq!(p.ok(r#"{"cmd":"ping"}"#), Value::Obj(vec![]));
}

fn p_send_bytes(p: &mut Proc, raw: &[u8]) {
    p.send_bytes(raw);
}

#[cfg(feature = "sim")]
mod sim {
    use super::*;
    use fm1box_usb::sha256;
    const SIM: &str = env!("CARGO_BIN_EXE_fm1box-usb-sim");
    const REAL: &str = env!("CARGO_BIN_EXE_fm1box-usb");

    pub fn load_image(p: &mut Proc, dev: u32, img: &[u8]) {
        for (i, c) in img.chunks(32768).enumerate() {
            let r = p.ok(&format!(
                r#"{{"cmd":"sim.load","device":{},"offset":{},"b64":"{}"}}"#,
                dev,
                i * 32768,
                fm1box_usb::b64::encode(c)
            ));
            assert_eq!(n(&r, "loaded"), c.len() as i64);
        }
    }

    pub fn loader(p: &mut Proc) -> String {
        s(&p.ok(r#"{"cmd":"sim.loader"}"#), "b64")
    }

    fn assemble(r: &common::Reply, offset: u32, length: usize) -> Vec<u8> {
        let mut out = Vec::new();
        let mut next = offset;
        for (off, b) in r.data() {
            assert_eq!(off, next, "data events must be contiguous and ascending");
            assert!(b.len() <= 24576);
            next += b.len() as u32;
            out.extend(b);
        }
        assert_eq!(out.len(), length);
        out
    }

    #[test]
    fn t_h13_real_binary_built_with_sim_is_a_stub() {
        let (exit, lines) = run_argv(REAL, &[]);
        assert_eq!(exit, 2);
        let v = json::parse(&lines[0]).unwrap();
        assert_eq!(s(&v, "code"), "E_SIM_BUILD");
    }

    #[test]
    fn t_h11_sim_binary_argv() {
        for args in [vec![], vec!["--connect", "x", "--token", "y"], vec!["--sim", "extra"]] {
            let (exit, lines) = run_argv(SIM, &args);
            assert_eq!(exit, 2, "{:?}", args);
            assert_eq!(s(&json::parse(&lines[0]).unwrap(), "ev"), "fatal");
        }
    }

    #[test]
    fn t_h5_framing_sim() {
        let mut p = Proc::spawn(SIM, &["--sim"]);
        framing_checks(&mut p);
    }

    #[test]
    fn t_h11_golden_transcript() {
        let mut p = Proc::spawn(SIM, &["--sim"]);
        let h = p.hello.clone();
        assert_eq!(s(&h, "backend"), "sim");
        assert_eq!(str_list(h.get("features").unwrap()), vec!["sim"]);
        assert_eq!(h.get("loader_allow").unwrap().as_arr().unwrap().len(), 2);
        assert_eq!(h.get("can_elevate").unwrap().as_bool(), Some(false));
        assert_eq!(p.ok(r#"{"cmd":"describe"}"#), fixture());
        assert_eq!(p.ok(r#"{"cmd":"selftest"}"#).get("ok").unwrap().as_bool(), Some(true));

        let img = image(7);
        let img_sha = sha256::digest_hex(&img);
        load_image(&mut p, 0, &img);
        let ldr = loader(&mut p);

        let l = p.ok(r#"{"cmd":"list"}"#);
        let devs = l.get("devices").unwrap().as_arr().unwrap();
        assert_eq!(devs.len(), 1);
        assert_eq!(s(&devs[0], "path"), "sim:0");
        assert_eq!(s(&devs[0], "source"), "sim");
        assert_eq!(s(&devs[0], "os_vendor"), "WL82");
        assert_eq!(s(devs[0].get("usb").unwrap(), "vid"), "4c4a");
        assert_eq!(n(&l, "scsi_commands_sent"), 0);
        assert_eq!(n(&l, "handles_opened"), 0);
        let inst = s(&devs[0], "instance");

        let id = p.ok(r#"{"cmd":"identify"}"#);
        assert_eq!(id.get("match").unwrap().as_bool(), Some(true));
        assert_eq!((s(&id, "vendor"), s(&id, "product"), s(&id, "revision")), ("WL82".into(), "UBOOT1.00".into(), "1.00".into()));

        let open = p.call(&format!(r#"{{"cmd":"open","loader_b64":"{}","expect_instance":"{}","keepalive":"fc0a"}}"#, ldr, inst.replace('\\', "\\\\")));
        assert!(open.events.iter().any(|e| e.get("phase").and_then(Value::as_str) == Some("loader-upload")));
        let o = open.result().clone();
        assert_eq!(s(&o, "session"), "s1");
        assert_eq!(s(&o, "chip_key"), "0x980F");
        assert_eq!(s(o.get("flash").unwrap(), "jedec"), "0x856014");
        assert_eq!(n(o.get("flash").unwrap(), "type"), 3);
        assert_eq!(n(o.get("flash").unwrap(), "bytes"), 1048576);
        assert_eq!(n(&o, "io_max"), 512);
        assert_eq!(n(o.get("loader").unwrap(), "bytes"), 2048);
        assert_eq!(n(o.get("loader").unwrap(), "blocks"), 4);
        assert_eq!(s(o.get("keepalive").unwrap(), "opcode"), "FC0A");
        assert_eq!(n(o.get("keepalive").unwrap(), "interval_ms"), 1000);

        let r1 = p.call(r#"{"cmd":"read","session":"s1","offset":0,"length":1048576,"chunk":512,"emit":true}"#);
        assert_eq!(assemble(&r1, 0, 0x100000), img);
        let res = r1.result();
        assert_eq!(s(res, "sha256"), img_sha);
        assert_eq!(n(res, "cdbs"), 2048);
        assert_eq!(n(res, "pass"), 1);
        assert!(res.get("matches_previous_pass").unwrap().is_null());
        assert!(r1.events.iter().any(|e| e.get("ev").and_then(Value::as_str) == Some("progress")));

        let r2 = p.call(r#"{"cmd":"read","session":"s1","offset":0,"length":1048576,"chunk":512,"emit":true}"#);
        let res2 = r2.result();
        assert_eq!(n(res2, "pass"), 2);
        assert_eq!(res2.get("matches_previous_pass").unwrap().as_bool(), Some(true));
        assert!(res2.get("mismatch_blocks").unwrap().as_arr().unwrap().is_empty());

        let st = p.ok(r#"{"cmd":"status"}"#);
        let sess = st.get("session").unwrap();
        assert_eq!(n(sess, "passes"), 2);
        assert_eq!(s(sess, "verified_full_sha256"), img_sha);
        let c = st.get("cdb_counts").unwrap();
        assert_eq!((n(c, "FD05"), n(c, "FB06"), n(c, "FB08"), n(c, "FC09"), n(c, "FC0A"), n(c, "12")), (4096, 4, 1, 1, 1, 2));
        assert_eq!(s(&st, "role"), "direct");

        let v = p.ok(&format!(r#"{{"cmd":"verify","session":"s1","offset":0,"length":1048576,"chunk":512,"sha256":"{}"}}"#, img_sha));
        assert_eq!(v.get("match").unwrap().as_bool(), Some(true));
        assert_eq!(n(&v, "diff_bytes"), 0);

        // A request during a read is E_BUSY; the read still completes.
        p.send_raw(&format!(
            "{}\n{}\n",
            r#"{"id":100,"cmd":"read","session":"s1","offset":0,"length":1048576,"emit":false}"#,
            r#"{"id":101,"cmd":"ping"}"#
        ));
        let busy = p.wait_reply(101);
        assert_eq!(busy.code(), "E_BUSY");
        assert_eq!(busy.error().get("retryable").unwrap().as_bool(), Some(true));
        assert!(p.wait_reply(100).ok());

        // Cancel mid-read: the cancel is answered first, then the read ends with E_CANCELLED; the session stays.
        p.send_raw(&format!(
            "{}\n{}\n",
            r#"{"id":200,"cmd":"read","session":"s1","offset":0,"length":1048576,"emit":true}"#,
            r#"{"id":201,"cmd":"cancel","target":200}"#
        ));
        let mut cancel_seen = false;
        loop {
            let l = p.line().unwrap();
            match l.get("id").and_then(Value::as_u32) {
                Some(201) if l.get("ok").is_some() => {
                    assert_eq!(l.get("result").unwrap().get("cancelled").unwrap().as_bool(), Some(true));
                    cancel_seen = true;
                }
                Some(200) if l.get("ok").is_some() => {
                    assert!(cancel_seen, "cancel reply must precede the cancelled command's reply");
                    assert_eq!(l.get("error").unwrap().get("code").unwrap().as_str(), Some("E_CANCELLED"));
                    break;
                }
                _ => {}
            }
        }
        assert_eq!(p.ok(r#"{"cmd":"cancel","target":200}"#).get("cancelled").unwrap().as_bool(), Some(false));
        assert!(!p.ok(r#"{"cmd":"status"}"#).get("session").unwrap().is_null());

        assert_eq!(p.call(r#"{"cmd":"write.begin"}"#).code(), "E_WRITE_NOT_COMPILED");
        assert_eq!(p.call(r#"{"cmd":"elevate","pipe":"\\\\.\\pipe\\fm1box-usb-0123456789abcdef0123456789abcdef","token":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","self_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}"#).code(), "E_BUSY");
        assert_eq!(p.call(&format!(r#"{{"cmd":"open","loader_b64":"{}"}}"#, ldr)).code(), "E_BUSY");
        assert_eq!(p.call(r#"{"cmd":"identify"}"#).code(), "E_BUSY");

        let cl = p.ok(r#"{"cmd":"close","session":"s1"}"#);
        assert_eq!(cl.get("closed").unwrap().as_bool(), Some(true));
        assert!(p.ok(r#"{"cmd":"status"}"#).get("session").unwrap().is_null());
        assert_eq!(p.call(r#"{"cmd":"close","session":"s1"}"#).code(), "E_NO_SESSION");
        assert_eq!(p.call(r#"{"cmd":"elevate","pipe":"\\\\.\\pipe\\fm1box-usb-0123456789abcdef0123456789abcdef","token":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","self_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}"#).code(), "E_ELEVATION_UNSUPPORTED");
        crate::sim::invariants(&mut p);
        assert_eq!(p.ok(r#"{"cmd":"quit"}"#), Value::Obj(vec![]));
        assert_eq!(p.wait_exit(), 0);
    }

    #[test]
    fn t_h11_stdin_eof_closes_session_and_exits_0() {
        let mut p = Proc::spawn(SIM, &["--sim"]);
        let ldr = loader(&mut p);
        p.ok(&format!(r#"{{"cmd":"open","loader_b64":"{}"}}"#, ldr));
        p.close_stdin();
        assert_eq!(p.wait_exit(), 0);
    }

    #[test]
    fn t_h11_eof_during_read_exits_0() {
        let mut p = Proc::spawn(SIM, &["--sim"]);
        let ldr = loader(&mut p);
        p.ok(&format!(r#"{{"cmd":"open","loader_b64":"{}"}}"#, ldr));
        p.send(r#"{"cmd":"read","session":"s1","offset":0,"length":1048576,"emit":true}"#);
        p.close_stdin();
        assert_eq!(p.wait_exit(), 0);
    }

    /// T-H10: suite-wide invariants from `sim.stats`.
    pub fn invariants(p: &mut Proc) {
        let st = p.ok(r#"{"cmd":"sim.stats"}"#);
        for d in st.get("per_device").unwrap().as_arr().unwrap() {
            assert_eq!(n(d, "vendor_cdbs_before_identity"), 0, "{}", d.to_json());
            assert_eq!(n(d, "flash_writes"), 0);
            assert_eq!(n(d, "erases"), 0);
            if s(d, "kind") == "decoy-disk" {
                assert_eq!(d.get("cdbs").unwrap().as_obj().unwrap().len(), 0, "decoy was sent a CDB");
                assert_eq!(n(d, "handles_opened"), 0, "decoy was opened");
            }
        }
    }
}
