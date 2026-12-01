# fm1box-usb (native)

FM1box's read-only helper for reading an M-VAVE FM-1's flash in the JieLi mask-ROM download mode
(USB 4C4A:8057, a mass-storage device that answers INQUIRY `WL82` / `UBOOT1.00`). Chromium/Electron
cannot issue the vendor SCSI commands this needs; this small executable can. Binding spec:
`docs/device-io-design.md` section 3 (also 1, 2, 8, 9).

> **Not validated on hardware.** This helper has never opened an FM-1 in download mode. Every
> device-facing constant comes from third-party source (`vendor/upstream/hugelton__felucca-bsp/tools/fm1_rescue.py`,
> `vendor/upstream/Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py` and its tests), read, never executed. The
> simulator was written from the same third-party mock, so passing simulator tests shows conformance to that
> mock, not device behaviour.

## What it does and does not do

- Finds the single disk whose USB ancestor is 4C4A:8057 from OS metadata only (`list`).
- Opens that one disk, sends one standard INQUIRY, requires `WL82` / `UBOOT1.00` exactly, uploads the
  operator-supplied JieLi RAM loader (only SHA-256 `d41da612...5376`, 24,064 bytes) to 0x01C02000, jumps to it,
  requires chip key 0x980F and flash JEDEC id 0x856014 or 0xB36014, then reads flash with READ_FLASH (FD05),
  at most 512 bytes per CDB, inside 0x000000-0x0FFFFF.
- **Cannot write or erase flash.** No write/erase opcode has a constructor; there is no write feature and no
  `--allow-write`. Any `write.*` / `erase.*` command is answered `E_WRITE_NOT_COMPILED`.
- Never sends RUN_APP: after a session the operator power-cycles the unit.
- Creates no file and no socket; opens no path supplied by a caller (only the discovered device path, its own
  image during `elevate`, and in worker mode the pipe named on its command line).

## Protocol (JSON lines, proto 1)

UTF-8, one JSON object per LF-terminated line, request lines at most 65,536 bytes. First line is `hello`.
Requests `{"id":<u32>,"cmd":"<name>",...}`; exactly one terminal reply per id:
`{"id":n,"ok":true,"result":{...}}` or `{"id":n,"ok":false,"error":{"code","message","hint"?,"retryable","os_error"?,"scsi_status"?,"sense"?,"details"?}}`.
Events: `progress` (`loader-upload|read|verify`), `data` (`offset`, `len <= 24576`, `b64`; contiguous, ascending),
`device_lost`, `fatal`. Commands: `ping describe selftest list identify open read verify status cancel close quit elevate`
(`protocol-v1.json` is the contract fixture; `describe` returns it). Request shapes, results and the 40 error codes
are exactly spec 3.3-3.10. Implementation notes the TypeScript client must know:

- A line whose id cannot be recovered (malformed JSON, non-UTF-8, over 65,536 bytes) is answered with `"id":null`.
- `read.chunk` defaults to 512 and `read.emit` to true; `open.expect_instance` (string|null) and `open.keepalive`
  (`fc0a`|`tur`, default `fc0a`) are optional. Unknown fields are `E_BAD_REQUEST`; negative numbers are
  `E_BAD_REQUEST` (not u32), out-of-flash ranges `E_RANGE`, chunk outside 16..512 `E_CHUNK`.
- `data` events are multiples of the chunk (at most `floor(24576/chunk)*chunk` bytes) except the last.
- The first `progress` of a long command has `done: 0`; later ones at most every 250 ms. "At least every 2,000 ms"
  cannot be guaranteed while one CDB may block up to its 5,000 ms timeout.
- `status.cdb_counts` lists only opcodes sent; the TUR keepalive opcode is reported as `"00"`.
- `cancel` of the running read/verify/open ends it with `E_CANCELLED` (the cancel reply comes first); the
  session stays open after a cancelled read/verify. Transport failures (`E_SHORT_READ`, `E_IO`, `E_SCSI_STATUS`,
  `E_TIMEOUT`, `E_DEVICE_LOST`, `E_ECHO_MISMATCH`) close the session; `E_VERIFY_MISMATCH` does not.
- Every error raised after the loader may have started carries the hint "power-cycle the FM-1 before trying again"
  (`E_IDENTITY_CHANGED` carries its own power-cycle hint).
- `identify` while a session is open is `E_BUSY`. `matches_previous_pass` compares with the most recent pass when
  the same `(offset, length)` is read again; two identical full passes set `status.session.verified_full_sha256`.

## Safety invariants and their tests

| Invariant | Test(s) |
| --- | --- |
| Only TUR, INQUIRY, FB06, FB08, FC09, FC0A, FD05 are constructible; `Cdb` has private fields in `gate.rs` | `gate::t_h3_only_read_path_opcodes_have_constructors`, `tripwire::t_h13_no_write_or_erase_opcode_is_constructible_by_text`, `tripwire::t_h13_os_backends_contain_no_opcode_constant_and_no_cdb_literal` |
| Read-only build: no write code/feature; `write.*`/`erase.*` refused; `--allow-write` refused | `protocol::real::t_h12_real_binary_refuses_bad_argv`, `..._hello_and_offline_commands`, `sim::t_h11_golden_transcript`, `sim_matrix::invariants` (`flash_writes == 0`, `erases == 0`) |
| Standard INQUIRY before any vendor command, on the one handle | `sim_matrix::invariants` (`vendor_cdbs_before_identity == 0`, every sim test), `t_h6_other_product_gets_one_inquiry_then_identity_changed`, `t_h6_foreign_inquiry_vendor_is_identity_mismatch` |
| Vendor commands only to the single USB 4C4A:8057 candidate with exact WL82/UBOOT1.00; others never opened or sent anything | `t_h6_decoy_disk_is_counted_never_touched`, `t_h6_zero_or_two_candidates_refuse_without_opening`, `t_h6_expect_instance_mismatch_is_path_rejected` |
| Loader bound to the allowlisted blob; jump only after the full upload; wrong loader sends nothing | `gate::t_h3_loader_bound_to_blob_and_jump_needs_complete_upload`, `t_h6_wrong_loader_refused_with_no_cdb_at_all` |
| Chip key 0x980F and known JEDEC before any flash read, no override | `t_h6_foreign_chip_key_refused_after_loader_with_zero_reads`, `t_h6_unknown_jedec_refused_with_zero_reads` |
| Bounds: offset+length <= 1 MiB, 1..=512 per CDB, chunk 16..512 | `gate::t_h3_read_flash_bounds`, `t_h7_reads_partial_ranges_bounds_and_locates_a_flipped_sector` |
| No retries; echo, ScsiStatus, sense, transfer length checked | `t_h8_short_read`, `t_h8_scsi_error`, `t_h8_drop_after_bytes_is_device_lost`, `t_h8_stall_beyond_cdb_timeout_is_timeout`, `t_h8_wrong_echo` |
| One thread issues all CDBs; no keepalive inside a read; idle gap <= 1,000 ms | `t_h9_idle_session_gap_never_exceeds_1000ms`, `t_h9_no_keepalive_while_a_read_runs`, `t_h9_vendor_only_idle_reset_loses_tur_keeps_fc0a` |
| Simulation never in the shipped binary; sim build of the real binary is a stub | `tripwire::t_h13_real_binary_under_sim_is_a_stub_and_sim_is_feature_gated`, `protocol::sim::t_h13_real_binary_built_with_sim_is_a_stub`, `tripwire::t_h13_synthetic_loader_and_sim_hooks_stay_in_src_sim` |
| `unsafe` only in the five FFI files | `tripwire::t_h13_unsafe_only_in_the_listed_files_and_headers_match` |
| Framing robustness (malformed, duplicate keys, depth 5, non-UTF-8, 65,537 bytes) | `server::t_h5_request_parsing`, `protocol::real::t_h5_framing_real`, `protocol::sim::t_h5_framing_sim` |

## Simulator (tests only)

`fm1box-usb-sim --sim` (feature `sim`, never packaged; the shipped build has no simulator code). It speaks the
same protocol; simulation is visible in `hello` (`backend: "sim"`, `features: ["sim"]`, two `loader_allow`
entries), in `list` (`source: "sim"`, paths `sim:N`). Commands `sim.reset`, `sim.load`, `sim.loader`,
`sim.fault`, `sim.advance`, `sim.stats` as spec 3.5. Default world: one `fm1-rom` (JEDEC 0x856014, key 0x980F,
seed 1). Device kinds: `fm1-rom`, `decoy-disk`, `wl82-other-product`, `wl82-foreign-chip`, and the extension
`wl82-inquiry-foreign` (OS metadata says WL82 but INQUIRY does not: exercises `E_IDENTITY_MISMATCH`). Fault `at`
meanings are documented in `src/sim/faults.rs`.

## Privileges per OS

- **Windows**: `list` needs no privilege (observed below). Whether the read/write handle for
  `IOCTL_SCSI_PASS_THROUGH_DIRECT` needs Administrator is **unknown** (Q-5): the reference tool requires it.
  `ERROR_ACCESS_DENIED` becomes `E_PRIVILEGE`. The helper never elevates on its own; `elevate` (role `direct`
  only) re-hashes its own image through a handle without write/delete sharing, then `ShellExecuteExW runas`
  with `--connect <pipe> --token <hex64>`. The worker checks `TokenElevation`, opens the pipe with
  `SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION`, sends its hello with the token, enforces every gate itself,
  refuses `elevate`, and exits on pipe EOF or after 330,000 ms without a request. The binary is unsigned (CR-D6).
- **Linux**: unknown and labelled so. The reference runs under sudo; `SG_IO` with vendor opcodes probably needs
  `CAP_SYS_RAWIO`. `EACCES` -> `E_PRIVILEGE`, `EPERM` from the ioctl -> `E_PRIVILEGE_RAWIO`, both with the
  fixed message of spec 3.9. FM1box never runs sudo, pkexec or setcap, and installs no udev rule.
- **macOS**: no backend in v1; `list`/`identify`/`open` answer `E_UNSUPPORTED_OS` with the external-unbricker hint.

## Building

- Windows x64 (this host): `node system/scripts/build-usb-helper.mjs` runs
  `cargo build --release --offline --bin fm1box-usb --target-dir system/.cache/fm1box-usb-target`, runs the built
  binary's `hello` + `selftest` (nothing is sent to any device), copies it to
  `system/packages/bridge/assets/bin/win32-x64/fm1box-usb.exe` and writes `fm1box-usb.json` (file, bytes,
  sha256, crate, crateVersion, proto, features `[]`, thirdPartyCrates 0, sourceSha256, rustc, target, builtAt,
  backends, validatedOnHardware false). The supervisor expects `<resourcesDir>/native/<platformKey>/`; packaging
  (CR-D1) must map `assets/bin/<platformKey>` there.
- Linux x64 / ARM64: run the same script **on a Linux host of that architecture** (it derives the platform key
  from the host and writes `assets/bin/linux-x64` or `linux-arm64`). The Linux backend (`src/os/linux.rs`,
  `src/discover/linux.rs`) has **never been compiled or tested**: this host has only the Windows and wasm targets.
  Until it is compiled and its tests pass on Linux, provenance from this host reports it `not-built`.
- macOS: unsupported (the script refuses).
- Tests (from this directory):
  `cargo test --offline --target-dir ../../.cache/fm1box-usb-target` and
  `cargo test --offline --features sim --target-dir ../../.cache/fm1box-usb-target`.
  No automated test runs `list`, `identify` or `open` of the real binary.

## Recorded observation (not device evidence)

2026-12-01, development machine, Windows 11, unelevated, an FM-1 attached in its normal mode (4C4A:C755, not
ROM mode): the real helper's `list` returned `{"devices":[],"other_disks_skipped":5,"scsi_commands_sent":0,"handles_opened":0}`
and hello reported `"elevated":false`. Zero ROM-mode candidates was the expected result.

## Deviations from the spec

1. Build output: spec 3.1 names a crate-local `build.mjs` writing to `native/fm1box-usb/dist/`; this crate is
   built by `system/scripts/build-usb-helper.mjs` into `packages/bridge/assets/bin/<platformKey>/` (as assigned),
   with the spec's provenance fields plus `sourceSha256`, `sourceFiles`, `platformKey`, `selftest`, `note`.
2. Handle identity check (3.9 open steps 1 and 3): requires bus type USB and vendor `WL82` on the handle; the
   product is judged by the INQUIRY. Requiring `UBOOT1.00` there would make T-H6 ("`wl82-other-product`
   receives one INQUIRY then `E_IDENTITY_CHANGED`") impossible.
3. Worker pipe: opened with `FILE_FLAG_OVERLAPPED` in addition to the spec's QoS flags, with overlapped
   ReadFile/WriteFile, because a synchronous handle would serialise the reader's blocking read with the device
   thread's writes and deadlock.
4. Unattributable request lines are answered with `"id":null`; the spec does not say.
5. Simulator: default world, the extra kind `wl82-inquiry-foreign`, the fault `at` semantics, and extra
   `sim.stats` fields (`kind`, `connected`, `flash_sha256` per device) are this crate's choices.
6. Bad argv `fatal` codes: `E_SIM_ONLY` for `--sim`, `E_WRITE_NOT_COMPILED` for write-like flags,
   `E_BAD_REQUEST` otherwise (the spec lists no argv code).
