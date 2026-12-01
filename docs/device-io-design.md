# OP-8 device I/O design (binding spec)

Status: design, 2026-12-01. Backlog item T-041. Operator directive OP-8: "the app must also be able to interface
with and capture audio and music from attached FM1 devices and be able to extract, examine and upload firmware to
the FM1 devices".

**Nothing in this document is validated on hardware.** No FM-1 is attached (backlog B-1). Every device behaviour
below is either read from third-party source at the cited lines, reported by a third party, or unknown, and is
labelled so. Simulator results show conformance to the third-party mocks the simulator was written from; they are
not evidence of device behaviour (RK-05).

Three implementers work from this document in parallel without contact:

| Implementer | Owns (may create and edit) | Section |
| --- | --- | --- |
| H (helper) | `system/native/fm1box-usb/**` | 3 |
| R (ROM transport) | `system/packages/bridge/src/romhelper/**` | 4, 5 |
| C (capture) | `system/packages/twin/src/hardware/**` | 6 |

Nobody edits another owner's files. Everything outside those three trees that this design needs is listed as a
change request in section 11 and must not be assumed to exist.

Path prefixes used in citations: `V:` = `c:\_tools\Fbox\vendor\upstream\`, `S:` = `c:\_tools\Fbox\system\`.
Confidence words: *verified-source* = read at the cited lines; *observed* = a third party reports it;
*inferred* = a conclusion drawn here; *unknown* = not established.

---

## 1. Decisions

1. **One firmware read path.** The only read-back the sources support is mask-ROM download mode through a
   JieLi RAM loader and vendor SCSI commands. No MIDI read command is sent, ever (section 2).
2. **The shipped helper cannot write flash.** The crate contains no flash erase or write code, no `rom-write`
   feature and no `--allow-write` argument. A write protocol is not part of v1 (appendix A is a note, not a spec).
3. **No parallel extraction tool.** The bridge already registers `device.extract`, `device.examine`,
   `device.backup`, `device.flash` and `device.restore` and takes the transport through
   `BridgeDeps.romTransport` (`S:packages\bridge\src\node.ts:40-42,163,733,745,813-877`). Implementer R delivers a
   `RomTransport` for injection plus four helper-specific tools. Storage stays with the bridge's `createBackup`.
4. **Running the RAM loader needs its own consent.** The bridge tool carries only `['device.read','fs.write']`
   (`node.ts:813`), which runs unprompted for source `user`. The transport therefore refuses to upload the loader
   without a single-use consent ticket issued by `device.rom.prepare` (section 4.6).
5. **All human interaction happens before the unit is in ROM mode.** Loader provisioning, consent and OS
   elevation complete first. From the moment the ROM disk appears to `close` there is no prompt of any kind
   (section 4.7). Reason: the chip leaves download mode after a few idle seconds
   (`V:hugelton__felucca-bsp\tools\fm1_rescue.py:345-346`: "it resets the chip after ~3 s without a command";
   `V:Quixotic7__MvaveFM1Unbricker\fm1_macusb.py:39-43`: 10 s measured on macOS; *observed*).
6. **Entering ROM mode is manual or external in v1.** The bridge has no soft-key action for a real device; the
   only `soft-key-rom` is the simulator's (`node.ts:926-928`). On a stock unit there is therefore no in-app
   route into ROM mode until change request CR-B4 lands.
7. **Capture cannot send SysEx.** `WebHardwareIo.sendMidi` is the only send path of the capture module and it
   passes channel-voice messages only (section 6.4). This is the primary guard; a separate `sysex:false` MIDI
   access is a second, unverified one.
8. **Upload is unchanged.** `device.flash` and `device.restore` (`['flash','device.write']`, `node.ts:733,745`)
   remain the only write paths. This workstream adds no tool with the `flash` permission.
9. **Simulation never ships.** The simulator is a separate binary built with a cargo feature and is used by
   tests only. No developer flag routes a hardware target to a simulator.

### Capability given up for safety

No ROM-mode restore. No macOS ROM backend. No m-bootloader MIDI reader. No loader redistribution or download.
No unknown-flash-part override in the helper. No acceptance of the second loader build. No automatic soft key.
No automatic privilege escalation on Linux. No booting of an extracted dump in the Twin (unproven; open question
Q-14).

---

## 2. Device state to extraction path

Status values: **implementable now** (no native code, no hardware needed to build and test against simulation),
**needs helper** (section 3), **no read path exists**.

| # | Device state | Extraction path | What is read | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Stock firmware running (USB 4C4A:C755, V13-V16) | USB-MIDI SysEx `00 59` frame through the bridge's existing `webmidi.ts` | Identity only (cmd 0x11, 27-byte reply such as `FM-1_015`). No firmware bytes, no build hash. | `V:m-vave__fm1_open\sdk\WebUpdate.js:339-375` (device pulls, host only answers 0x30), `:377-402` ("Stock reads expose the current edit buffer"), `:436-440` (no build hash); `V:AL-255__FM-1-RE\docs\io\11-ota-protocol.md:105-140`; `V:fm1-dev__wiki\docs\Update-Protocol-and-Installers.md:239-241` (0x21 erases a sector unchecked, one bit from 0x23). *verified-source / inferred* | **no read path exists.** Alternative: enter ROM mode (row 7). Whether V16 answers the soft key is *unknown*. |
| 2 | Stock update loader (USB 4D4A:4155, `ota-FM-1_015`) | USB-MIDI SysEx | Identity only; the loader only issues its own 0x30 pulls. | `V:AL-255__FM-1-RE\docs\io\12-v15-reflash-proof.md:34-49`; `analysis\device\ota-loader\finish-gates.md:108-121`. *inferred*; full dispatch table not found | **no read path exists.** Power-cycle back to the app first. |
| 3 | FM1 Open running (`FM-1_8xxxxxx`) | USB-MIDI SysEx: `00 59` frame and the `F0 7D 'F' 'M' 02` project protocol | Identity (0x11) and a 47-byte capability block with a 32-byte build hash (0x31): a fingerprint, not firmware. User data only (project, voices, banks, up to 466,944 B of samples). | `WebUpdate.js:219-223,302-317,417-445`; `V:m-vave__fm1_open\app\transfer.c:9-15,95-233`; `app\samples.c:236-241`; `sdk\include\fm1.h:141-167`. *verified-source* | **no read path exists** for firmware. User-data export is not in this workstream. Soft-key support in FM1 Open is *unknown* (closed `libfm1_engine.a`). |
| 4 | Felucca-family app (Felucca, SLOOP, Dinghy, fm1-base, RemoteFM1; USB 1209:0001) | USB-MIDI SysEx (`00 59`; `F0 7D 46 4C`; `F0 7D 52 46`). A CDC console exists but FM1box cannot reach it (no native serial module; `S:apps\desktop\src\main\security.ts:83-93` refuses device grants). | Identity (0x11; body 01 = full). User objects only. Console `flr` covers 0x93000-0xFFFFF only, 256 B per call; not used. | `V:hugelton__felucca-bsp\chip\ota.c:153-181,231-263`; `V:hugelton__Felucca\firmware\src\editor_backup.c:3-11`; `firmware\src\console.c:109-167`; `V:charlesvestal__fm1-base\device\backup.c:3-24`; `V:Quixotic7__RemoteFM1\docs\PROTOCOL.md:427-472`. *verified-source* | **no read path exists** over MIDI. Alternative: OCT- and OCT+ held 5 s (`V:fm1-dev__wiki\docs\Recovery.md:42-47`, *observed*), then row 7. |
| 5 | Felucca-family update loader (USB 1209:0002, `ota-FM-1_900`) | USB-MIDI SysEx | Identity only. It reads flash internally and exposes nothing. | `V:hugelton__felucca-bsp\loader\ldr_core.c:3-41,553-583,649-686`; `loader\loader.c:133-161`. *verified-source* | **no read path exists.** |
| 6 | m-bootloader MIDI mode or RAM stage (answers 0x12 `MBOOT`) | USB-MIDI SysEx `00 59` commands 0x12 / 0x23 / 0x24 | Whole flash in reads of up to 512 B, as reported by its author. | `V:fm1-dev__wiki\docs\Update-Protocol-and-Installers.md:232-241`; `Recovery.md:26-30`. *inferred*, secondary source only; layouts (SPEC 11.6) are not vendored | **no read path exists in FM1box.** Not implemented and kept in `FORBIDDEN_HOST_COMMANDS`: 0x23 is one bit from stock's 0x21 erase and the checksum does not cover the command byte; on a unit without m-bootloader the RAM stage needs a staging write. |
| 7 | Mask-ROM download mode on Windows (USB 4C4A:8057, mass storage, INQUIRY `WL82` / `UBOOT1.00`) | `fm1box-usb` helper: SCSI pass-through, RAM loader uploaded with 0xFB06 to 0x01C02000 and started with 0xFB08 arg 1, then READ_FLASH 0xFD05 | The whole 1 MiB flash 0x000000-0x0FFFFF in 512-byte CDBs, 2048 per pass, two passes compared. Also flash JEDEC id (0xFC0A) and chip key (0xFC09). | `fm1_rescue.py:45-64,222-263,285-294` (read here: opcodes, `cdb_for`, `write_block`, `start_loader`, `chip`, `read`); `V:Quixotic7__MvaveFM1Unbricker\fm1_unbrick.py:603-622,981-1019,1111-1137,1251-1271`; `tests\test_unbrick.py:1210-1284`. *verified-source*. OS pass-through details are *observed* (summarising fetch of jl-uboot-tool). | **needs helper.** The only supported extraction path. Unavailable until the helper is packaged (CR-D1). |
| 8 | Mask-ROM download mode on Linux x64 / ARM64 | Same helper, `/dev/sgN` with `SG_IO` | Same as row 7. | `fm1_unbrick.py:455,497-526,1162-1164`; README `:164-165` (needs `modprobe sg`, run with sudo). *verified-source* for the reference; the helper backend is **not built** on this host | **needs helper**, and a helper the operator has privileged by hand (section 3.9). Until compiled and tested on a Linux host the backend is reported as not built. |
| 9 | Mask-ROM download mode on macOS | None in v1. The reference detaches the kernel driver and speaks Bulk-Only Transport through libusb as root. | Nothing through FM1box. | `V:Quixotic7__MvaveFM1Unbricker\fm1_macusb.py:6-17,85-95,146-190,226-284`; README `:170-188`. *verified-source* | **no read path exists in FM1box** (`E_UNSUPPORTED_OS`). Alternative: row 11. |
| 10 | Unit shows no USB device (interrupted update, damaged boot head) | None | Nothing. Automatic fallback to ROM mode on a bad boot head is not established: a documented brick showed no USB and needed a USB_KEY dongle. | `V:Quixotic7__MvaveFM1Unbricker\README.md:62-68,385-392`; `Recovery.md:103-104,145-148`. *unknown* (sources conflict) | **no read path exists.** Reported through the bridge recovery guide. |
| 11 | Any state, dump already made by an external tool | File import, no device I/O: `device.backup` then `device.examine` | A 1,048,576-byte raw image, checked by `inspectBackupPayload` (size, flash header, hash). | `S:packages\bridge\src\backup.ts:64-76`; `extract.ts:76-84`; `node.ts:672-686,838-877`. *verified-source* | **implementable now** (already implemented by the bridge). The default route whenever helper, loader, privilege or OS is unavailable. |

Audio and MIDI cannot be captured in rows 2, 5, 7, 8, 9 and 10: the loaders are MIDI-only for the update and ROM
mode is mass storage only (`V:hugelton__felucca-bsp\chip\usb.c:24-25,56-58`;
`V:AL-255__FM-1-RE\docs\io\11-ota-protocol.md:18`).

### 2.1 Identity limit (must appear in the consent text, the tool summary and the risk register)

USB 4C4A:8057 and INQUIRY `WL82` / `UBOOT1.00` identify the **JieLi chip family in download mode, not the FM-1**
(`fm1_unbrick.py:110-112`; `Glossary.md:19`). Any AC79 product in download mode passes every check up to the chip
key. The RAM loader is uploaded and executed on it **before** the only FM-1-specific check (chip key 0x980F,
`fm1_rescue.py:250-256,292`) can run, because the key is readable only through the loader
(`fm1_rescue.py:60-64`). The operator confirms that the single candidate is their FM-1.

---

## 3. Native helper `fm1box-usb` (implementer H)

### 3.1 Crate

Location `S:native\fm1box-usb`. Own empty `[workspace]`, edition 2021, `publish = false`, **no `[dependencies]`**
(std plus direct OS FFI). Release profile as `S:native\fm1box-anatomy\Cargo.toml` (opt-level 3, lto,
codegen-units 1, panic = "abort"). Build only with `--offline` and
`--target-dir c:\_tools\Fbox\system\.cache\fm1box-usb-target`.

```toml
[features]
sim = []            # test-only simulator; never set for the shipped binary

[lib]
path = "src/lib.rs"

[[bin]]
name = "fm1box-usb"          # shipped: real OS backend only
path = "src/bin/real.rs"

[[bin]]
name = "fm1box-usb-sim"      # tests only: simulator only
path = "src/bin/sim.rs"
required-features = ["sim"]
```

Rules that keep simulation out of the shipping path:

- `src/sim/**` is `#[cfg(feature = "sim")]`. `src/os/**`, `src/discover/**` and `src/elevate/**` are
  `#[cfg(not(feature = "sim"))]`. A process therefore contains either the simulator or an OS backend, never both.
- `src/bin/real.rs` built **with** `sim` compiles to a stub that prints
  `{"ev":"fatal","code":"E_SIM_BUILD","message":"..."}` and exits 2. A sim-feature build cannot produce a working
  real helper.
- The synthetic loader hash is added to the allowlist only inside `src/sim/**`.
- Shipped build: `cargo build --release --offline --bin fm1box-usb`. Test build:
  `cargo build --release --offline --features sim --bin fm1box-usb-sim`.
- `build.mjs` in the crate directory (pattern of `S:scripts\build-anatomy.mjs`) runs the shipped build, copies the
  binary to `S:native\fm1box-usb\dist\<platform>-<arch>\fm1box-usb[.exe]` and writes `fm1box-usb.json` beside it:
  `{file, bytes, sha256, crate, crateVersion, proto: 1, features: [], thirdPartyCrates: 0, rustc, target, builtAt,
  backends: {"win32-x64": "built", "linux-x64": "not-built", "linux-arm64": "not-built", "darwin": "unsupported"},
  validatedOnHardware: false}`. The sim binary is never copied to `dist`.

Source files:

| File | Content | `unsafe` |
| --- | --- | --- |
| `src/lib.rs` | module tree, `#![deny(unsafe_code)]` | no |
| `src/bin/real.rs`, `src/bin/sim.rs` | argv, backend construction, call `server::run` | no |
| `src/server.rs` | reader thread, device thread, dispatch, keepalive tick, cancel | no |
| `src/json.rs` | hand-written parser and writer: depth <= 4, rejects duplicate keys, NaN, non-UTF-8, numbers outside u32 where a u32 is expected | no |
| `src/b64.rs`, `src/sha256.rs`, `src/crc16.rs`, `src/jlcipher.rs` | base64, SHA-256, CRC-16/XMODEM, chip-key decode | no |
| `src/gate.rs` | the **only** definition and constructor of `Cdb`; opcode allowlist; argument validators; `VerifiedLoader`, `UploadComplete` | no |
| `src/scsi.rs` | `trait ScsiDevice { fn execute(&mut self, cdb: &Cdb, dir: Dir, data: &mut [u8], timeout_ms: u32) -> Result<Xfer, ScsiError>; }` | no |
| `src/rom.rs` | typestates `Candidate -> IdentifiedRom -> LoaderSession`; `read_flash` exists only on `LoaderSession` | no |
| `src/session.rs` | pass retention, per-4 KiB hashes, verified hash, counters | no |
| `src/layout.rs` | plain `#[repr(C)]` copies of `SCSI_PASS_THROUGH_DIRECT` and `sg_io_hdr`, IOCTL arithmetic; compiled on every OS and feature set | no |
| `src/selftest.rs` | vectors for `selftest` | no |
| `src/protocol.rs` | command names, error codes; equality test against `protocol-v1.json` | no |
| `src/discover/{windows,linux}.rs` | metadata-only discovery | yes |
| `src/os/{windows,linux}.rs` | `ScsiDevice` over pass-through | yes |
| `src/elevate/windows.rs` | `elevate` command, `--connect` worker | yes |
| `src/sim/{mod,device,faults}.rs` | CDB-level simulator behind `ScsiDevice` | no |
| `protocol-v1.json` | checked-in list of commands, error codes and opcodes (contract fixture, section 9) | n/a |
| `tests/protocol.rs`, `tests/tripwire.rs` | integration and source-scan tests | no |
| `README.md` | what it does and does not do; build commands; unvalidated status | n/a |

Every file marked "no" starts with `#![forbid(unsafe_code)]`. The files marked "yes" start with
`#![allow(unsafe_code)]`. `tests/tripwire.rs` scans the sources and fails if the token `unsafe` appears outside
those files.

### 3.2 Process model and argv

| argv | Build | Meaning |
| --- | --- | --- |
| (none) | `fm1box-usb` | real backend, JSON lines on stdin/stdout, role `direct` |
| `--connect <pipe> --token <hex64>` | `fm1box-usb`, Windows only | elevated worker: JSON lines over the named pipe (section 3.8) |
| `--sim` | `fm1box-usb-sim` | simulator; mandatory for this binary |
| anything else, including `--allow-write`, `--sim` on the real binary, `--connect` on the sim binary | any | print one `fatal` line, exit 2 |

No environment variable is read. Exit codes: **0** quit or input EOF (an open session is closed first);
**2** bad argv or wrong build; **3** internal fault (a `fatal` line is printed first); **4** elevated worker
could not connect, present its token or confirm that it is elevated.

Filesystem and network guarantee, stated exactly: the helper never opens a path supplied in a protocol message
other than a device path that passed discovery. Besides device handles it opens only (a) its own executable
image, read-only, during `elevate`, and (b) in worker mode, the named pipe given on its command line. It creates
no file and no socket and never opens a volume, locks, dismounts or formats.

Threads: one reader thread parses input lines into a channel. One **device thread** owns the device handle and
executes every command and every keepalive. Because a single thread issues all CDBs, a keepalive can never
interleave with a command's CDB or data phase. During a long command the device thread polls the channel between
CDBs and handles only `cancel` and `status`; any other request arriving meanwhile is answered `E_BUSY`.

### 3.3 Framing

- UTF-8, one JSON object per LF-terminated line. Maximum request line 65,536 bytes (`E_LINE_TOO_LONG`); the
  helper never emits a longer line either.
- Request: `{"id":<u32>,"cmd":"<name>", ...}`. Unknown fields, wrong types and duplicate keys give `E_BAD_REQUEST`.
- Exactly one terminal reply per id:
  `{"id":n,"ok":true,"result":{...}}` or
  `{"id":n,"ok":false,"error":{"code":"E_...","message":"...","hint":"...","retryable":false,"os_error":5,"scsi_status":2,"sense":"<hex>","details":{...}}}`.
  `os_error`, `scsi_status`, `sense` and `details` appear only when known.
- Events before the terminal reply of a running command:
  `{"id":n,"ev":"progress","phase":"loader-upload|read|verify","done":<bytes>,"total":<bytes>}` at least every
  2,000 ms and at most every 250 ms while the command runs;
  `{"id":n,"ev":"data","offset":<u32>,"len":<u32>,"b64":"..."}` with `len <= 24576`, contiguous and ascending.
- Unsolicited: `{"ev":"hello",...}` once, first line; `{"ev":"log","level":"info|warn","msg":"..."}`;
  `{"ev":"device_lost","session":"s1","reason":"..."}`; `{"ev":"fatal","code":"E_...","message":"..."}`.

### 3.4 Hello

```json
{"ev":"hello","proto":1,"helper":"fm1box-usb","version":"0.1.0","os":"windows|linux|macos",
 "arch":"x86_64|aarch64","backend":"scsi-passthrough|sim|unsupported","role":"direct|elevated-worker",
 "features":[],"elevated":false,"can_elevate":true,"write_compiled":false,
 "expect":{"usb":"4c4a:8057","vendor":"WL82","product":"UBOOT1.00"},
 "opcodes":["00","12","FB06","FB08","FC09","FC0A","FD05"],
 "loader_allow":[{"sha256":"d41da6126760c9d66660bcc0cac8d27d221806c5e369a8036921efe68dca5376","bytes":24064}],
 "flash_ids":["0x856014","0xB36014"],"chip_key":"0x980F","max_chunk":512,"validated_on_hardware":false}
```

`features` is `["sim"]` on the sim binary, whose `loader_allow` also lists the synthetic loader.
`can_elevate` is true only on the Windows real binary in role `direct`. The worker's hello adds
`"token":"<hex64>"`. `write_compiled` is the constant `false`; the supervisor does not rely on it (section 4.4).

### 3.5 Commands

| # | Command | Needs session | Sends to device |
| --- | --- | --- | --- |
| 1 | `ping` | no | nothing |
| 2 | `describe` | no | nothing |
| 3 | `selftest` | no | nothing |
| 4 | `list` | no | nothing (OS metadata only) |
| 5 | `identify` | no | one standard INQUIRY to the single matched candidate |
| 6 | `open` | creates it | INQUIRY, loader upload, jump, chip key, flash id |
| 7 | `read` | yes | READ_FLASH |
| 8 | `verify` | yes | READ_FLASH |
| 9 | `status` | no | nothing |
| 10 | `cancel` | no | nothing |
| 11 | `close` | yes | nothing |
| 12 | `quit` | no | nothing |
| 13 | `elevate` | must be none | nothing (Windows, role `direct` only) |

**1. `ping`** `{"id":1,"cmd":"ping"}` -> `{}`.

**2. `describe`** -> `{"proto":1,"commands":[...],"error_codes":[...],"opcodes":[...]}`, equal to
`protocol-v1.json`.

**3. `selftest`** -> `{"ok":true,"checks":[{"name":"crc16-xmodem","ok":true},...]}`. Checks: CRC-16/XMODEM of
`"123456789"` = 0x31C3; SHA-256 NIST vectors (empty, `abc`, 1,000,000 x `a`); base64 round trip; chip-key cipher
round trip to 0x980F; CDB golden vectors (section 3.6); `size_of` of the two OS structures; IOCTL code 0x4D014.
Any failed check makes the reply `ok:false` with `E_INTERNAL` and `details.failed`.

**4. `list`** `{"id":2,"cmd":"list"}` ->

```json
{"devices":[{"path":"<device interface path | /dev/sgN | sim:0>","instance":"<OS instance id>",
  "usb":{"vid":"4c4a","pid":"8057"},"os_vendor":"WL82","os_product":"UBOOT1.00","source":"setupapi|sysfs|sim"}],
 "other_disks_skipped":4,"scsi_commands_sent":0,"handles_opened":0}
```

OS metadata only (section 3.9). Sends no SCSI command and opens no device handle. Disks whose USB ancestor is not
4C4A:8057 are counted, never named, opened or probed. Errors: `E_UNSUPPORTED_OS`, `E_NO_SG_DRIVER`.

**5. `identify`** `{"id":3,"cmd":"identify"}` ->
`{"path":"...","instance":"...","vendor":"WL82","product":"UBOOT1.00","revision":"1.00","match":true}`.
Runs a fresh internal `list`; exactly one candidate must exist (`E_NO_DEVICE`, `E_AMBIGUOUS_DEVICE`). Opens that
candidate, sends only `12 00 00 00 24 00` (36 bytes in), closes. `match:false` is a normal result. There is no
`path` argument: the helper never opens a path chosen by its caller. Errors: `E_PRIVILEGE`, `E_OPEN_FAILED`,
`E_DEVICE_BUSY`, `E_TIMEOUT`, `E_IO`, `E_SCSI_STATUS`. The v1 TypeScript flow does not call `identify` (section
4.7 goes from `list` straight to `open`); the command exists for diagnosis on hardware.

**6. `open`** `{"id":4,"cmd":"open","loader_b64":"<base64>","expect_instance":"<instance>|null","keepalive":"fc0a|tur"}`
(`keepalive` optional, default `fc0a`) ->

```json
{"session":"s1","path":"...","instance":"...","vendor":"WL82","product":"UBOOT1.00","revision":"1.00",
 "chip_key":"0x980F","flash":{"type":3,"jedec":"0x856014","bytes":1048576},"io_max":512,
 "loader":{"sha256":"d41d...","bytes":24064,"blocks":47},"keepalive":{"opcode":"FC0A","interval_ms":1000}}
```

Order, stopping at the first failure:

1. No session may exist (`E_BUSY`).
2. Decode the loader. Its length and SHA-256 must be in the compiled allowlist (`E_LOADER_REJECTED`). Nothing has
   been opened or sent at this point.
3. Fresh internal `list`: exactly one candidate (`E_NO_DEVICE`, `E_AMBIGUOUS_DEVICE`). If `expect_instance` is a
   string it must equal the candidate's `instance` (`E_PATH_REJECTED`).
4. Open the candidate's device handle. Re-check on **that handle** that it is the USB WL82 disk (section 3.9);
   failure is `E_NOT_USB_FM1`. Every later CDB of the session goes through this one handle. The helper never
   reopens by path or drive number inside a session and never reopens after a loss.
5. Standard INQUIRY. After trimming, vendor must equal `WL82` and product `UBOOT1.00`. Vendor `WL82` with another
   product is `E_IDENTITY_CHANGED` (hint: power-cycle the unit and enter download mode again); anything else is
   `E_IDENTITY_MISMATCH`. There is no "loader already running" relaxation and no override.
6. Upload: for block index 0..n-1, `gate::loader_block(&verified, index)` yields the FB06 CDB and the 512-byte
   slice of the verified blob (CRC-16 little-endian at CDB bytes 9..10). Then `gate::jump(&upload_complete)`
   yields FB08 to 0x01C02000 with arg 0x0001. Any failure is `E_LOADER_START`.
7. FC09 with arg 0x00AC6900 must decode to 0x980F (`E_CHIP_KEY`).
8. FC0A must give type 3 and id 0x856014 or 0xB36014 (`E_FLASH_ID`).

Every 16-byte vendor reply's 2-byte opcode echo is checked (`E_ECHO_MISMATCH`). There is no override for steps 5,
7 or 8. On any failure after step 4 the session is closed and the hint says to power-cycle the unit. After
success the keepalive of section 3.7 runs.

**7. `read`** `{"id":5,"cmd":"read","session":"s1","offset":0,"length":1048576,"chunk":512,"emit":true}` ->

```json
{"offset":0,"length":1048576,"sha256":"...","cdbs":2048,"elapsed_ms":0,"pass":1,
 "matches_previous_pass":null,"mismatch_blocks":[]}
```

Requires `offset >= 0`, `length >= 1`, `offset + length <= 1048576` (`E_RANGE`) and `16 <= chunk <= 512`
(`E_CHUNK`). One FD05 CDB per chunk. A failed or short CDB aborts (`E_SHORT_READ`, `E_IO`, `E_SCSI_STATUS`,
`E_TIMEOUT`, `E_DEVICE_LOST`); there are **no retries**. `emit:false` suppresses `data` events. The helper keeps
the last pass of the full range in RAM together with a SHA-256 per 4,096-byte block. When the same range is read
again, `matches_previous_pass` is true or false and `mismatch_blocks` lists the block-aligned offsets that differ
(at most 256 entries). Two identical full-range passes set `verified_full_sha256` in `status`.

**8. `verify`** `{"id":6,"cmd":"verify","session":"s1","offset":0,"length":1048576,"chunk":512,"sha256":"<hex>"}`
-> `{"match":true,"sha256":"...","diff_bytes":0,"first_diff":null,"mismatch_blocks":[]}`. Re-reads the range
without `data` events and compares with the given hash and the retained pass. A mismatch is the error
`E_VERIFY_MISMATCH` with the same fields in `details`. **The default extraction flow does not call `verify`**: the
two passes come from the bridge's `extractViaRom` (`extract.ts:218-225`), which makes exactly 4,096 FD05 CDBs.
`verify` exists to localise a flaky cable to a sector without sending image bytes again.

**9. `status`** ->
`{"session":null|{"id":"s1","instance":"...","passes":2,"verified_full_sha256":null|"..."},"keepalive":{"opcode":"FC0A","sent":0,"failed":0},"cdb_counts":{"12":1,"FB06":47,"FB08":1,"FC09":1,"FC0A":3,"FD05":4096},"role":"direct"}`.

**10. `cancel`** `{"id":8,"cmd":"cancel","target":5}` -> `{"cancelled":true}`; the target command ends with
`E_CANCELLED`. Cancelling an unknown or finished id returns `{"cancelled":false}`.

**11. `close`** `{"id":9,"cmd":"close","session":"s1"}` ->
`{"closed":true,"note":"power-cycle the FM-1 to leave download mode"}`. Stops the keepalive, closes the handle,
frees the retained pass. RUN_APP (FC0C) is never sent.

**12. `quit`** -> `{}` then exit 0 (closing any session first).

**13. `elevate`** - section 3.8.

Any command whose name starts with `write.` or `erase.` is answered `E_WRITE_NOT_COMPILED`. That is the only
write-related behaviour in the binary.

Simulator commands (`fm1box-usb-sim` only; `E_SIM_ONLY` on the real binary):

| Command | Request fields | Result |
| --- | --- | --- |
| `sim.reset` | `devices`: array of `{"kind":"fm1-rom","jedec":"0x856014","chip_key":"0x980F","seed":1}`, `{"kind":"decoy-disk"}`, `{"kind":"wl82-other-product"}`, `{"kind":"wl82-foreign-chip","chip_key":"0x1234"}` | `{"devices":n}` |
| `sim.load` | `device`, `offset`, `b64` (at most 32,768 raw bytes per line) | `{"loaded":n}` |
| `sim.loader` | none | `{"b64":"...","sha256":"...","bytes":2048}`: the deterministic synthetic loader |
| `sim.fault` | `kind`: `bitflip_once`, `short_read`, `scsi_error`, `wrong_echo`, `drop_after_bytes`, `stall_ms`, `idle_reset_ms`; `at`; for `idle_reset_ms` also `counts`: `any` or `vendor-only` | `{}` |
| `sim.advance` | `ms` (virtual clock; also drives the keepalive tick) | `{"now_ms":n}` |
| `sim.stats` | none | `{"per_device":[{"cdbs":{...},"vendor_cdbs_before_identity":0,"flash_writes":0,"erases":0,"max_idle_gap_ms":0,"handles_opened":0}],"flash_sha256":"..."}` |

The simulator sits behind the same `ScsiDevice` trait at CDB level. It models: ROM state (only FB06, FD07 and
FB08 answer; everything else is CHECK CONDITION, as the mock at `test_unbrick.py:1242-1260`), the loader state
after a correct blob and jump, the CRC-16 check per block, a chip-key reply that decodes to the configured key,
and an idle reset. It was written from the same third-party mocks as the protocol code.

### 3.6 Gate: the CDB table

`Cdb` has private fields and is defined in `gate.rs`, so no other module can construct one;
`ScsiDevice::execute` accepts only `&Cdb`. `tests/tripwire.rs` additionally checks that `src/os/**` contains no
opcode constant and no `[u8; 16]` literal. This is a test of the code as written, not a proof about the OS.

| Op | Constructor | Bytes | Data | Allowed when | Evidence |
| --- | --- | --- | --- | --- | --- |
| TEST UNIT READY | `gate::test_unit_ready()` | `00 00 00 00 00 00` | none | session open, keepalive `tur` | `fm1_macusb.py:125-143` (*verified-source*, macOS path only) |
| INQUIRY | `gate::inquiry()` | `12 00 00 00 24 00` | in 36: vendor 8..15, product 16..31, revision 32..35 | candidate matched | `fm1_rescue.py:231-233`; `fm1_unbrick.py:981-986` |
| WRITE_MEMORY | `gate::loader_block(&VerifiedLoader, index)` | `FB 06`, addr u32 BE = 0x01C02000 + 512*index, len u16 BE, `00`, CRC-16 u16 **LE** at bytes 9..10, `FF` x5 | out `len` | `IdentifiedRom`; data is always the slice of the verified blob | `fm1_rescue.py:241-247` |
| JUMP | `gate::jump(&UploadComplete)` | `FB 08`, `01 C0 20 00`, `00 01`, `FF` x8 | in 16 | every block sent and acknowledged | `fm1_rescue.py:51,248` |
| READ_KEY | `gate::read_key()` | `FC 09`, `00 AC 69 00`, `FF` x10 | in 16; key = cipher(payload[5], payload[4]) as LE u16 | loader started | `fm1_rescue.py:250-254` |
| GET_ONLINE_DEVICE | `gate::online_device()` | `FC 0A`, `FF` x14 | in 16; payload[0] = type, payload[2..6] = id u32 LE | loader started | `fm1_rescue.py:255-256` |
| READ_FLASH | `gate::read_flash(offset, len)` | `FD 05`, addr u32 BE, len u16 BE, `FF` x8 | in `len` | `LoaderSession`; `offset + len <= 0x100000`, `1 <= len <= 512` | `fm1_rescue.py:258-263` |

"payload" is the 14 bytes after the 2-byte opcode echo (`fm1_rescue.py:235-239`). `VerifiedLoader` is created only
by the allowlist check; `UploadComplete` only by the upload routine. Nothing else is constructible: flash erase
and write (FB00, FB01, FB02, FB04), WRITE_KEY (FC12), SET_FLASH_CMD (FC0D), RUN_APP (FC0C), READ_MEMORY (FD07),
GET_USB_BUFF_SIZE (FC14) and every other opcode have no constructor. A request that would need one is a bug and
returns `E_OPCODE_FORBIDDEN`, closing the session. The chunk is capped at 512 whatever the loader could report
(`fm1_rescue.py:58` hardcodes 512).

Chip-key cipher (`fm1_rescue.py:81-90`): `crc = crc16(FF FF, init 0xFFFF)`; for each byte i,
`crc = crc16(MAGIC[i mod 16], crc)`, `buf[i] ^= crc & 0xFF`; MAGIC = `C3 CF C0 E8 CE D2 B0 AE C4 E3 A3 AC D3 F1 C1 D6`.

### 3.7 Keepalive

Sent by the device thread only, when a session is open and 1,000 ms have passed since the last CDB completed.

| State | Keepalive | Evidence | Status |
| --- | --- | --- | --- |
| ROM state, before the loader | none: the helper holds no handle in this state (`identify` closes; `open` goes from INQUIRY straight into the upload) | reference tools rely on the OS disk driver's polling (`fm1_macusb.py:39-43`) | *unknown* on Windows and Linux |
| Loader state, default `fc0a` | GET_ONLINE_DEVICE; the reply must repeat the type and id seen at `open`, otherwise `device_lost` | `fm1_rescue.py:345-358`: FC0A every 1.0 s; loader resets after ~3 s | *verified-source*; not validated on hardware |
| Loader state, `tur` | TEST UNIT READY | `fm1_macusb.py:125-143` | *verified-source* for macOS BOT only; offered for hardware experiments |

A failed keepalive emits `device_lost`, closes the session and increments `keepalive.failed`. The simulator tests
both modes with `idle_reset_ms` and `counts`.

### 3.8 `elevate` (Windows, real binary, role `direct`)

Request:
`{"id":7,"cmd":"elevate","pipe":"\\\\.\\pipe\\fm1box-usb-<32 lowercase hex>","token":"<64 lowercase hex>","self_sha256":"<64 hex>"}`

Result: `{"launched":true,"pid":<u32>}`, or `{"launched":false,"already_elevated":true}` when the process is
already elevated.

Steps in the unelevated helper:

1. No session may exist (`E_BUSY`). `pipe` must match `^\\\\\.\\pipe\\fm1box-usb-[0-9a-f]{32}$` and `token`
   `^[0-9a-f]{64}$` (`E_BAD_REQUEST`). On another OS or role: `E_ELEVATION_UNSUPPORTED`.
2. `GetModuleFileNameW`; open the image with `CreateFileW(GENERIC_READ, FILE_SHARE_READ, OPEN_EXISTING)`, that
   is without write or delete sharing, so the file cannot be replaced or renamed while the handle is open. Hash
   it through that handle; it must equal `self_sha256` (`E_SELF_HASH`).
3. `ShellExecuteExW` with verb `runas`, file = the same path, parameters `--connect <pipe> --token <token>`,
   `SEE_MASK_NOCLOSEPROCESS`, hidden window. Windows shows the UAC prompt. `ERROR_CANCELLED` is
   `E_ELEVATION_DECLINED`; another failure is `E_ELEVATION_FAILED` with `os_error`.
4. Keep the image handle and the process handle until `quit`.

Elevated worker (`--connect`):

1. Verify with `GetTokenInformation(TokenElevation)` that it is elevated; otherwise `fatal` and exit 4.
2. Open the pipe with `SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION`
   (`std::os::windows::fs::OpenOptionsExt::security_qos_flags`), so a server squatting the name cannot
   impersonate it. Failure: exit 4.
3. First line: its hello with `"role":"elevated-worker"` and `"token"`. Then the normal protocol over the pipe.
4. It treats the pipe as untrusted: every gate of section 3.5 and 3.6 runs in this process. It refuses `elevate`
   (`E_BAD_REQUEST`). It is the read-only real binary, so `sim.*` does not exist in it.
5. It exits 0 when the pipe closes, and also after 330,000 ms without any request line, closing any session
   first. An unelevated process cannot terminate it, so these two rules are its lifetime bound.

The pipe server belongs to the TypeScript supervisor (section 4.4). The token is visible on the worker's command
line to processes of the same user; it is single-use and only authenticates the first connection.

Residual risk, stated plainly: a portable single-file app has no location the user cannot write. A process
running as the user can replace the helper before it is started and then ask for UAC itself; the hash checks
limit this to "the operator approves a UAC prompt for an unsigned binary". Code signing is change request CR-D6.

### 3.9 Per-OS implementation notes and privileges

Everything in this subsection is unverified until hardware is attached. The API details are written from recall
of the platform documentation and must be confirmed against the SDK headers on the build machine (`setupapi.h`,
`cfgmgr32.h`, `winioctl.h`, `ntddscsi.h`; `scsi/sg.h`) before the constants are frozen. The values that reached
this project through a summarising web fetch of jl-uboot-tool (`TargetId`, `PathId`, `SG_IO` header fields,
timeouts) must be re-checked against a real checkout at commit `adb3f18889e88ac512ce0a3c4d8cc3d3cb30696a`.

**Windows discovery (`list`, no handle opened).**

1. `SetupDiGetClassDevsW(GUID_DEVINTERFACE_DISK, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE)`, enumerate with
   `SetupDiEnumDeviceInterfaces`, read the interface path with `SetupDiGetDeviceInterfaceDetailW`.
2. For each interface take `SP_DEVINFO_DATA.DevInst` and walk at most three ancestors with `CM_Get_Parent` /
   `CM_Get_Device_IDW`. Keep the disk only if an ancestor's id starts with `USB\VID_4C4A&PID_8057`
   (case-insensitive).
3. `instance` is the disk's own device instance id; `os_vendor` and `os_product` are parsed from it
   (`USBSTOR\DISK&VEN_WL82&PROD_UBOOT1.00...`). `path` is the interface path. No `\\.\PhysicalDriveN` is used, so
   no drive-number lookup is needed and drive renumbering on replug cannot redirect the helper.

**Windows open (`identify`, `open`).**

1. `CreateFileW(path, 0 access, FILE_SHARE_READ | FILE_SHARE_WRITE)` on the matched interface path only;
   `IOCTL_STORAGE_QUERY_PROPERTY` (`StorageDeviceProperty`) must report bus type USB and the WL82 / UBOOT1.00
   strings; close.
2. `CreateFileW(path, GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, OPEN_EXISTING)`.
   `ERROR_ACCESS_DENIED` is `E_PRIVILEGE`; a sharing violation is `E_DEVICE_BUSY`.
3. Repeat `IOCTL_STORAGE_QUERY_PROPERTY` on this handle (`E_NOT_USB_FM1` on mismatch), then INQUIRY.
4. Pass-through: `IOCTL_SCSI_PASS_THROUGH_DIRECT` = `CTL_CODE(0x04, 0x0405, 0, 3)` = 0x4D014 with a structure
   that appends a 32-byte sense buffer; `DataIn` 0 = out, 1 = in, 2 = none; timeout 5 s; a data buffer aligned to
   4,096 bytes. `PathId` 0, `TargetId` 1, `Lun` 0 as the reference tool sets them (*observed*; whether the class
   driver overwrites them is *unknown*). **Unlike the reference tool, `ScsiStatus` and the sense data are checked
   on every command** (`E_SCSI_STATUS`).

Privilege: `list` needs none. Opening the disk for read and write is assumed to need Administrator because the
reference tool requires it (`fm1_unbrick.py:536-563`; README `:163`). Whether an unelevated handle suffices is
*unknown*. The helper never elevates on its own; `elevate` is called by the supervisor during
`device.rom.prepare`, before the unit is in ROM mode.

**Linux discovery and open.** Not compiled on this host (only `x86_64-pc-windows-msvc` and
`wasm32-unknown-unknown` are installed). The backend source may be written, but it is reported as `not-built`
in the provenance file and must not be listed as supported until it is compiled and its tests run on a Linux
host.

- `list`: read `/sys/class/scsi_generic/sgN/device/{vendor,model}` and require a USB ancestor whose `idVendor`
  is `4c4a` and `idProduct` is `8057` (`fm1_unbrick.py:497-526`). `instance` is the resolved sysfs path. No
  device node is opened. Missing `/sys/class/scsi_generic` is `E_NO_SG_DRIVER` (hint: `sudo modprobe sg`).
- `open`: `open(/dev/sgN, O_RDWR | O_NONBLOCK)` (one report says the no-medium disk blocks without
  `O_NONBLOCK`, `Recovery.md:72-80`, *observed*), then re-read the sysfs identity for the opened node's `st_rdev`
  before INQUIRY. `ioctl(SG_IO = 0x2285)` with `interface_id 'S'`, timeout 5,000 ms, a 32-byte sense buffer;
  `status`, `host_status` and `driver_status` are checked.
- Privilege, **unknown and labelled so**: the facts establish only that the reference is run with sudo and needs
  read and write on the node. The kernel's `SG_IO` command filter probably requires `CAP_SYS_RAWIO` for the
  vendor opcodes FBxx / FCxx / FDxx (recollection, unverified). A udev `uaccess` rule is therefore **not** a
  remedy. `EACCES` on open is `E_PRIVILEGE`; `EPERM` from the ioctl is `E_PRIVILEGE_RAWIO`. Both carry exactly
  this message: "Linux extraction requires a helper that the operator has privileged by hand (root, or
  CAP_SYS_RAWIO plus read/write access to the sg node). FM1box never runs sudo or pkexec. Use the external
  unbricker and import the dump with device.backup, or see docs/device-io-design.md section 3.9."
- The app never installs a udev rule, never calls `sudo`, `pkexec` or `setcap`. What an operator may do by hand
  (unverified): grant `cap_sys_rawio` to the helper file and give their user access to the node with a
  `GROUP`/`MODE` rule; a `TAG+="uaccess"` rule must sort before `73-seat-late.rules` and does not apply to SSH or
  headless sessions.

**macOS.** `list`, `identify` and `open` answer `E_UNSUPPORTED_OS` with the hint to use the external unbricker
(`fm1_unbrick.py backup`) and import the file.

### 3.10 Error codes (complete, 40)

| Group | Codes |
| --- | --- |
| Framing | `E_BAD_REQUEST`, `E_UNKNOWN_CMD`, `E_LINE_TOO_LONG`, `E_BUSY`, `E_NO_SESSION`, `E_CANCELLED`, `E_INTERNAL` |
| Platform | `E_UNSUPPORTED_OS`, `E_NO_SG_DRIVER`, `E_PRIVILEGE`, `E_PRIVILEGE_RAWIO`, `E_ELEVATION_DECLINED`, `E_ELEVATION_UNSUPPORTED`, `E_ELEVATION_FAILED`, `E_SELF_HASH` |
| Discovery and identity | `E_NO_DEVICE`, `E_AMBIGUOUS_DEVICE`, `E_PATH_REJECTED`, `E_NOT_USB_FM1`, `E_OPEN_FAILED`, `E_DEVICE_BUSY`, `E_IDENTITY_MISMATCH`, `E_IDENTITY_CHANGED`, `E_LOADER_REJECTED`, `E_LOADER_START`, `E_ECHO_MISMATCH`, `E_CHIP_KEY`, `E_FLASH_ID` |
| I/O | `E_RANGE`, `E_CHUNK`, `E_SHORT_READ`, `E_IO`, `E_SCSI_STATUS`, `E_TIMEOUT`, `E_DEVICE_LOST`, `E_VERIFY_MISMATCH`, `E_OPCODE_FORBIDDEN` |
| Build | `E_SIM_ONLY`, `E_SIM_BUILD`, `E_WRITE_NOT_COMPILED` |

`retryable` is true only for `E_BUSY`, `E_NO_DEVICE`, `E_DEVICE_BUSY` and `E_TIMEOUT`. Every code after a
successful loader start carries the hint "power-cycle the FM-1 before trying again".

### 3.11 Safety invariants of the helper

1. No flash erase or write opcode has a constructor; the crate has no write code and no write feature.
2. Disks that are not the candidate are never opened and never sent a command, which is stricter than "a
   standard INQUIRY at most".
3. Exactly one candidate, re-established by a fresh scan in every `identify` and `open`.
4. One handle per session; the identity is re-checked on that handle; no reopen.
5. Loader bytes are bound to the verified blob; the jump is constructible only after the full upload.
6. Exact INQUIRY match, chip key 0x980F and a known JEDEC id, each without override, before any flash read.
7. No retries; the echo, `ScsiStatus` and sense are checked on every command.
8. No caller-chosen path is opened; no file is created; no network.
9. One thread issues all CDBs.
10. The elevated worker enforces the same gates and bounds its own lifetime.

---

## 4. TypeScript side: `packages/bridge/src/romhelper/` (implementer R)

Imports inside the bridge package use no file extension (`'./extract'`), as the rest of the package does.

### 4.1 The interface being implemented (owned by the bridge, do not change)

```ts
// S:packages\bridge\src\extract.ts:91-106
export interface RomIdentity { vendor: string; product: string; flashId?: number }
export interface RomTransport {
  identify(): Promise<RomIdentity>;
  readFlash(offset: number, length: number, onProgress?: (done: number, total: number) => void): Promise<Uint8Array>;
  writeFlash?(offset: number, data: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void>;
}
export const ROM_EXPECTED = { vendor: 'WL82', product: 'UBOOT1.00' } as const;
```

The extraction engine is the bridge's and is reused unchanged:
`extractViaRom(transport, { flashBytes?, allowUnknownFlashPart?, onProgress? }): Promise<ExtractedImage>`
(`extract.ts:204-228`). It calls `identify()` once, then `readFlash(0, size)` twice, compares, and never calls
`writeFlash`. `device.extract` then stores the image with `createBackup(..., 'rom-extract', label)`
(`node.ts:822-827`) under `host.cacheDir('backups')/devices`, which refuses a location inside the open project
(`node.ts:209-216`), and returns hashes only (`node.ts:828-834`).

### 4.2 Files

| File | Kind | Content |
| --- | --- | --- |
| `protocol.ts` | pure | constants, zod schemas for every helper line, inferred types, `HELPER_ERROR_CODES` |
| `errors.ts` | pure | `RomHelperError`, mapping from helper codes, per-OS guidance text |
| `client.ts` | pure | `LineChannel`, `HelperClient` |
| `consent.ts` | pure | `RomConsent`, `ConsentLedger`, `ROM_CONSENT_TEXT` |
| `transport.ts` | pure | `HelperRomTransport` |
| `dumpmap.ts` | pure | region classification and sector difference map (section 5) |
| `sim-transport.ts` | pure, tests | `SimRomTransport`: in-memory `RomTransport` with fault injection |
| `testkit.ts` | pure, tests | scripted `LineChannel`, fake supervisor |
| `supervisor.ts` | node | binary location and hash check, spawn, hello and selftest, watchdog, elevation pipe |
| `loader-store.ts` | node | operator-supplied loader file store |
| `node.ts` | node | `createRomHelper`, `registerRomHelperTools` |
| `ui.tsx` | React | `RomExtractDialog`, `registerRomHelperUi` |
| `index.ts` | pure | re-exports of the pure files (not `sim-transport`, not `testkit`) |
| `*.test.ts`, `ui.test.tsx` | tests | section 9 |

The pure files import no `node:` module and no DOM type; an import-scan test enforces it.

### 4.3 `protocol.ts`, `errors.ts`, `client.ts`

```ts
export const HELPER_PROTO = 1;
export const HELPER_NAME = 'fm1box-usb';
export const HELPER_LIMITS = {
  maxLine: 65536, maxDataEventBytes: 24576, minChunk: 16, maxChunk: 512,
  flashBytes: 0x100000, blockBytes: 4096, loaderAddr: 0x01c02000,
} as const;
export const REFERENCE_LOADER = {
  sha256: 'd41da6126760c9d66660bcc0cac8d27d221806c5e369a8036921efe68dca5376', bytes: 24064,
} as const;
export const HELPER_OPCODES = ['00', '12', 'FB06', 'FB08', 'FC09', 'FC0A', 'FD05'] as const;
export const HELPER_ERROR_CODES = [/* the 40 codes of section 3.10, same order */] as const;
export type HelperErrorCode = (typeof HELPER_ERROR_CODES)[number];
export const HELPER_COMMANDS = ['ping','describe','selftest','list','identify','open','read','verify','status','cancel','close','quit','elevate'] as const;
export type HelperCommand = (typeof HELPER_COMMANDS)[number];

export const HelloSchema: z.ZodType<HelperHello>;          // strict: unknown keys rejected
export const ReplySchema: z.ZodType<HelperReply>;          // { id, ok: true, result } | { id, ok: false, error }
export const ProgressEventSchema: z.ZodType<HelperProgress>;
export const DataEventSchema: z.ZodType<HelperDataEvent>;
export const ListResultSchema, IdentifyResultSchema, OpenResultSchema, ReadResultSchema,
             VerifyResultSchema, StatusResultSchema, ElevateResultSchema, SelftestResultSchema, DescribeResultSchema;

export interface HelperHello {
  ev: 'hello'; proto: number; helper: string; version: string; os: 'windows' | 'linux' | 'macos';
  arch: 'x86_64' | 'aarch64'; backend: 'scsi-passthrough' | 'sim' | 'unsupported'; role: 'direct' | 'elevated-worker';
  features: string[]; elevated: boolean; can_elevate: boolean; write_compiled: boolean;
  expect: { usb: string; vendor: string; product: string }; opcodes: string[];
  loader_allow: Array<{ sha256: string; bytes: number }>; flash_ids: string[]; chip_key: string;
  max_chunk: number; validated_on_hardware: boolean; token?: string;
}
export interface HelperCandidate { path: string; instance: string; usb: { vid: string; pid: string }; os_vendor: string; os_product: string; source: 'setupapi' | 'sysfs' | 'sim' }
export interface HelperProgress { id: number; ev: 'progress'; phase: 'loader-upload' | 'read' | 'verify'; done: number; total: number }
export interface HelperArgs { /* one entry per HelperCommand, fields exactly as section 3.5 */ }
export interface HelperResults { /* one entry per HelperCommand, fields exactly as section 3.5 */ }
```

```ts
// errors.ts
export type RomHelperErrorCode =
  | 'rom_helper_missing' | 'rom_helper_tampered' | 'rom_helper_incompatible' | 'rom_helper_selftest_failed'
  | 'rom_helper_crashed' | 'rom_helper_timeout' | 'rom_protocol'
  | 'rom_loader_missing' | 'rom_loader_rejected'
  | 'rom_consent_required' | 'rom_consent_expired' | 'rom_candidate_changed'
  | 'rom_elevation_declined' | 'rom_elevation_timeout' | 'rom_elevation_unsupported' | 'rom_elevation_failed'
  | 'rom_privilege' | 'rom_unsupported_os'
  | 'rom_no_device' | 'rom_ambiguous_device' | 'rom_identity_mismatch' | 'rom_identity_changed'
  | 'rom_not_fm1_chip' | 'rom_unknown_flash_part' | 'rom_loader_start'
  | 'rom_device_lost' | 'rom_io' | 'rom_busy' | 'rom_cancelled';
export class RomHelperError extends Error {
  constructor(readonly code: RomHelperErrorCode, message: string,
              readonly hint?: string, readonly retryable = false, readonly helperCode?: HelperErrorCode,
              readonly details?: Record<string, unknown>);
}
export function fromHelperError(e: { code: string; message: string; hint?: string; retryable?: boolean; details?: unknown }): RomHelperError;
export function guidanceFor(code: RomHelperErrorCode, os: 'win32' | 'linux' | 'darwin'): string;
export const EXTERNAL_DUMP_ROUTE: string;   // "python fm1_unbrick.py backup <dir>, then device.backup with the 1 MiB file"
```

Mapping (`fromHelperError`): `E_NO_DEVICE` -> `rom_no_device`; `E_AMBIGUOUS_DEVICE` -> `rom_ambiguous_device`;
`E_PATH_REJECTED` -> `rom_candidate_changed`; `E_NOT_USB_FM1`, `E_IDENTITY_MISMATCH` -> `rom_identity_mismatch`;
`E_IDENTITY_CHANGED` -> `rom_identity_changed`; `E_CHIP_KEY` -> `rom_not_fm1_chip`; `E_FLASH_ID` ->
`rom_unknown_flash_part`; `E_LOADER_REJECTED` -> `rom_loader_rejected`; `E_LOADER_START`, `E_ECHO_MISMATCH` ->
`rom_loader_start`; `E_PRIVILEGE`, `E_PRIVILEGE_RAWIO` -> `rom_privilege`; `E_UNSUPPORTED_OS`, `E_NO_SG_DRIVER` ->
`rom_unsupported_os`; `E_ELEVATION_DECLINED` -> `rom_elevation_declined`; `E_ELEVATION_UNSUPPORTED` ->
`rom_elevation_unsupported`; `E_ELEVATION_FAILED`, `E_SELF_HASH` -> `rom_elevation_failed`; `E_DEVICE_LOST` ->
`rom_device_lost`; `E_BUSY`, `E_DEVICE_BUSY` -> `rom_busy`; `E_CANCELLED` -> `rom_cancelled`; `E_OPEN_FAILED`,
`E_SHORT_READ`, `E_IO`, `E_SCSI_STATUS`, `E_TIMEOUT`, `E_RANGE`, `E_CHUNK`, `E_VERIFY_MISMATCH` -> `rom_io`;
everything else -> `rom_protocol`. `guidanceFor` always ends with `EXTERNAL_DUMP_ROUTE` for
`rom_helper_missing`, `rom_loader_missing`, `rom_privilege`, `rom_unsupported_os` and `rom_elevation_*`; a test
covers every (code, OS) pair.

```ts
// client.ts
export interface LineChannel {
  send(line: string): void;
  onLine(listener: (line: string) => void): () => void;
  onClose(listener: (info: { code: number | null; reason: string }) => void): () => void;
  close(): void;
}
export interface TimersLike { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void }
export interface AbortLike { readonly aborted: boolean; addEventListener(type: 'abort', listener: () => void): void }
export interface RequestOptions {
  timeoutMs?: number; signal?: AbortLike;
  onProgress?: (p: HelperProgress) => void;
  onData?: (offset: number, bytes: Uint8Array) => void;
}
export class HelperClient {
  constructor(channel: LineChannel, opts?: { timers?: TimersLike; onLog?: (level: 'info' | 'warn', msg: string) => void; onDeviceLost?: (reason: string) => void });
  hello(timeoutMs?: number): Promise<HelperHello>;                    // default 5000
  request<C extends HelperCommand>(cmd: C, args: HelperArgs[C], opts?: RequestOptions): Promise<HelperResults[C]>;
  readonly closed: boolean;
  close(): void;
}
```

Client rules: helper output is untrusted. Every line is size-checked (<= 65,536) and schema-validated; a line that
fails is `rom_protocol` and closes the channel. Requests are queued and sent one at a time, except `cancel` and
`status`. `data` events must be contiguous, ascending, within the requested range and never exceed it. An
aborted `signal` sends `cancel` for the running id. Default timeouts: `ping` 2 s, `describe` 2 s, `selftest`
10 s, `list` 5 s, `identify` 10 s, `open` 30 s, `read` 300 s, `verify` 300 s, `status` 2 s, `close` 5 s,
`elevate` 90 s.

### 4.4 `supervisor.ts`

```ts
export interface HelperLocation { path: string; provenancePath: string; expectedSha256: string; platformKey: string }
export interface HelperConnection { client: HelperClient; hello: HelperHello; elevated: boolean; dispose(): Promise<void> }
export interface SupervisorOptions {
  resourcesDir: string;                       // host.resourcesDir
  platform?: NodeJS.Platform; arch?: string;
  spawn?: typeof import('node:child_process').spawn;   // injectable for tests
  timers?: TimersLike; now?: () => number;
}
export class HelperSupervisor {
  constructor(opts: SupervisorOptions);
  locate(): HelperLocation;                                 // throws rom_helper_missing
  verifyBinary(): Promise<{ sha256: string }>;              // throws rom_helper_tampered
  start(): Promise<HelperConnection>;                       // unelevated: verify, spawn, hello, selftest
  startElevated(): Promise<HelperConnection>;               // Windows only; section 3.8
  readonly running: number;
  disposeAll(): Promise<void>;
}
```

Rules:

- Location: `<resourcesDir>/native/<platformKey>/fm1box-usb[.exe]` with `fm1box-usb.json` beside it;
  `platformKey` is `win32-x64`, `linux-x64` or `linux-arm64`. Nothing else is searched. A missing binary or a
  provenance entry other than `"built"` for this platform is `rom_helper_missing`.
- The binary's SHA-256 must equal the provenance value immediately before **every** start and again immediately
  before `elevate` (`rom_helper_tampered`). The provenance `features` array must be empty. The supervisor pins the
  hash; it does not rely on the self-reported `write_compiled`, but still refuses a hello with
  `write_compiled: true`, `features` not empty, `proto !== 1`, `helper !== 'fm1box-usb'`, an opcode list other
  than `HELPER_OPCODES`, or a `loader_allow` other than exactly `REFERENCE_LOADER` (`rom_helper_incompatible`).
- Spawn: `spawn(path, [], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })`. The argv is the
  literal empty array. The supervisor has no code path that passes `--sim`; tests that use the sim binary inject
  their own `spawn`.
- After hello: `selftest` must return `ok: true` (`rom_helper_selftest_failed`) before any device command.
- One helper process at a time. Watchdog: while a command runs, no line for 15,000 ms is `rom_helper_timeout`.
- Clean close used by every timeout, abort and error: `cancel` (wait 2 s), `close` (wait 2 s), `quit` (wait 1 s),
  then kill the process tree (`taskkill /T /F` on Windows, as `S:packages\runtime\src\node\supervisor.ts`). The
  resulting error carries the power-cycle hint.
- `startElevated()`: create a `net.Server` on `\\.\pipe\fm1box-usb-<32 hex>` **before** sending `elevate`
  (listen failure aborts), `maxConnections = 1`, close the server after the first connection; generate a 256-bit
  token; send `elevate` to the unelevated helper with `self_sha256` from the provenance; wait up to 60,000 ms for
  a connection whose first line is a valid hello with `role: 'elevated-worker'`, `elevated: true` and the same
  token (constant-time compare), otherwise `rom_elevation_timeout`; run `selftest` on the worker; send `quit` to
  the unelevated helper. `dispose()` destroys the pipe; the worker exits on EOF.

### 4.5 `loader-store.ts`

```ts
export interface LoaderRecord { path: string; sha256: string; bytes: number; installedAt: string; source: string }
export class LoaderStore {
  constructor(dir: string);                                  // host.cacheDir('rom-loader')
  status(): { installed: boolean; record: LoaderRecord | null; expected: typeof REFERENCE_LOADER };
  install(sourcePath: string): LoaderRecord;                 // throws rom_loader_rejected
  read(): { bytes: Uint8Array; sha256: string };             // re-hashes; throws rom_loader_missing / rom_loader_rejected
}
```

The operator supplies `wl82loader.bin` themselves. `install` refuses a file larger than 65,536 bytes, then
requires exactly 24,064 bytes and the reference SHA-256, and copies it to
`<cacheDir>/wl82loader-d41da6126760c9d6.bin` with `loader.json`. `read` re-hashes on every use. The loader is
never downloaded, bundled, committed, written into a project, returned in a tool result or logged. It is
identified by its SHA-256, not by a commit: `fm1_rescue.py:48-50` pins commit `c32b28e7` and
`fm1_unbrick.py:141-145` pins `adb3f188` for the same hash. The second build (30,720 bytes, sha256 `d9de9f1c...`)
is not accepted. The licence decision is open (Q-1).

### 4.6 `consent.ts`

```ts
export interface RomConsent {
  id: string; issuedAt: number; expiresAt: number;
  boundInstance: string | null;       // candidate instance if one was already present at prepare time
  loaderSha256: string;
  elevated: boolean;
  source: 'user' | 'agent' | 'extension' | 'system';
  acknowledged: { ramLoader: true; chipFamilyIdentity: true; powerCycle: true };
}
export class ConsentLedger {
  constructor(now: () => number);
  issue(input: Omit<RomConsent, 'id' | 'issuedAt' | 'expiresAt'> & { ttlMs: number }): RomConsent;   // replaces any earlier ticket
  peek(): RomConsent | null;                                  // null when none or expired
  consume(candidateInstance: string): RomConsent;             // single use
  revoke(reason: string): void;
  onChange(listener: (c: RomConsent | null) => void): () => void;
}
export const ROM_CONSENT_TEXT: { summary: string; ramLoader: string; chipFamilyIdentity: string; powerCycle: string };
```

`consume` throws `rom_consent_required` (none), `rom_consent_expired`, or `rom_candidate_changed` (bound instance
differs). `ttlMs` is 30,000 to 300,000, default 120,000. `ROM_CONSENT_TEXT` is fixed:

- `ramLoader`: "FM1box will upload a JieLi program (wl82loader.bin, SHA-256 d41da612...) into the device's RAM
  and run it. Flash is not written. This has not been validated on hardware by FM1box."
- `chipFamilyIdentity`: "The check 'USB 4C4A:8057, WL82 UBOOT1.00' identifies the JieLi chip family, not the
  FM-1. The loader runs before the FM-1 chip key can be checked. I confirm the only such device attached is my
  FM-1."
- `powerCycle`: "Afterwards the unit stays in download mode until I power-cycle it."

### 4.7 `transport.ts`

```ts
export type RomTransportState = 'idle' | 'waiting-for-device' | 'opening' | 'open' | 'reading' | 'closing' | 'closed' | 'failed';
export type RomTransportEvent =
  | { type: 'state'; state: RomTransportState }
  | { type: 'candidate'; path: string; instance: string }
  | { type: 'opened'; chipKey: string; jedec: string; loaderSha256: string }
  | { type: 'pass'; pass: number; sha256: string; matchesPrevious: boolean | null; mismatchBlocks: number[]; elapsedMs: number }
  | { type: 'closed'; reason: string };
export interface HelperRomTransportOptions {
  connect(consent: RomConsent): Promise<HelperConnection>;    // returns the connection prepared by device.rom.prepare
  consent: ConsentLedger;
  loader(): { bytes: Uint8Array; sha256: string };
  timers?: TimersLike; now?: () => number;
  waitForDeviceMs?: number;      // default 15000; poll `list` every 250 ms
  sessionIdleMs?: number;        // default 5000
  maxSessionMs?: number;         // default 900000 (bridge tool timeout is 20 min)
  closeAfterFullReads?: number;  // default 2
  chunk?: number;                // default 512
  keepalive?: 'fc0a' | 'tur';    // default 'fc0a'
  onEvent?: (e: RomTransportEvent) => void;
}
export class HelperRomTransport implements RomTransport {
  declare readonly writeFlash?: never;
  constructor(opts: HelperRomTransportOptions);
  identify(): Promise<RomIdentity>;
  readFlash(offset: number, length: number, onProgress?: (done: number, total: number) => void): Promise<Uint8Array>;
  close(reason?: string): Promise<void>;
  state(): RomTransportState;
}
```

Behaviour, exact:

1. `identify()`:
   - `consent.peek()` must be non-null, else `rom_consent_required` with the hint "run device.rom.prepare first".
     **Without a ticket nothing is spawned and nothing is sent.**
   - `loader()`; hash must equal `consent.loaderSha256` (`rom_loader_rejected`).
   - `connect(consent)` returns the helper connection that `device.rom.prepare` already started (and elevated).
   - Poll `list` every 250 ms for up to `waitForDeviceMs` until exactly one candidate is present
     (`rom_no_device`, `rom_ambiguous_device`).
   - `consent.consume(candidate.instance)`.
   - `open` with `loader_b64`, `expect_instance: candidate.instance`, `keepalive`.
   - Return `{ vendor, product, flashId: Number(jedec) }` from the `open` result.
   - `identify()` is therefore the full open including the loader start. There is no separate INQUIRY-only step,
     because a gap before the reads would let the unit idle out.
2. `readFlash(offset, length)`: requires an open session (`rom_consent_required` otherwise: the session is never
   reopened implicitly). Sends `read` with `emit: true`, assembles `data` events into one buffer, checks that the
   buffer length equals `length` and that its SHA-256 (bridge `sha256Hex`) equals the helper-reported `sha256`
   (`rom_io` otherwise). Emits a `pass` event. A `matches_previous_pass: false` is **not** thrown here; the bytes
   are returned so that the bridge's own comparison raises `read_mismatch` (`extract.ts:222-225`), and the
   `mismatch_blocks` are reported through `onEvent`.
3. Passes: `extractViaRom` reads twice. The transport adds no third read and does not call `verify`.
4. Who ends the session (the bridge interface has no `close()`; CR-B3 asks for one):
   - after `closeAfterFullReads` full-range reads have completed;
   - when no transport call has been in flight for `sessionIdleMs` after `identify()` or a read;
   - on any error from the helper, on `device_lost`, on helper exit;
   - when `maxSessionMs` elapses since `identify()` started;
   - on `close()` (called by `device.rom.cancel`, by `dispose`, and by the bridge once CR-B3 lands).
   Every end runs the clean close of section 4.4 and disposes the connection, which also ends the elevated
   worker.
5. Errors thrown are `RomHelperError`. `node.ts` wraps the transport so that they leave as `ToolFailure`
   (`S:packages\tools\src\registry.ts:39-48`) with the same `code`, `message`, `hint` and `retryable`; the bridge
   handler rethrows non-`ExtractError` exceptions (`node.ts:825`).

### 4.8 `node.ts`: wiring and tools

```ts
export interface RomHelperOptions {
  supervisor?: HelperSupervisor; loaderStore?: LoaderStore; now?: () => number; timers?: TimersLike;
}
export interface RomHelper {
  /** Pass as BridgeDeps.romTransport. null when no helper binary is packaged for this platform. */
  transport: RomTransport | null;
  available(): { available: boolean; reason: string | null };
  tools: ToolDef[];
  dispose(): Promise<void>;
}
export function createRomHelper(host: HostServices, options?: RomHelperOptions): RomHelper;
export function registerRomHelperTools(registry: ToolRegistry, host: HostServices, options?: RomHelperOptions): RomHelper;
```

`transport` is `null` when `supervisor.locate()` fails, so that the bridge keeps answering
`rom_transport_unavailable` with its external-tool hint (`extract.ts:205-208`) and `romTransportAvailable` stays
false (`node.ts:371,575,666`). The capability must not be shown as available until CR-D1 ships a binary.

Tools (origin `'bridge.romhelper'`, family `device`). None carries the `flash` permission. Every result contains
`simulated: false` and `validatedOnHardware: false`.

| Tool | Permissions | Input | Does |
| --- | --- | --- | --- |
| `device.rom.status` | `['device.read']`, readOnly | `{}` | Reports helper `{present, path, sha256Ok, version, proto, os, arch, backend, features, elevated, canElevate, selftest}`, loader `{installed, sha256, bytes}`, consent `{armed, expiresInMs, boundInstance}`, session state, per-OS guidance, and the next step. Starts the helper only for hello and `selftest`; sends nothing to any device. |
| `device.rom.scan` | `['device.read']`, readOnly | `{}` | Helper `list`: candidate count and paths, `otherDisksSkipped`, `scsiCommandsSent: 0`. Metadata only. |
| `device.rom.loader.install` | `['fs.read','fs.write']` | `{ path: string }` | `LoaderStore.install`. |
| `device.rom.prepare` | `['device.read','device.write']`, timeout 150 s | `{ acknowledgeRamLoader: z.literal(true), acknowledgeChipFamilyIdentity: z.literal(true), acknowledgePowerCycle: z.literal(true), elevation: z.enum(['required','try-unelevated']).default('required'), armSeconds: z.number().int().min(30).max(300).default(120) }` | Section 4.9, steps 3 to 7. |
| `device.rom.cancel` | `['device.read']` | `{}` | Revokes the ticket, closes any session, disposes the helper. |

`device.rom.prepare` has no defaults for the three literals. Its `summarize()` returns: "Arm a one-time
mask-ROM read: upload and RUN JieLi's RAM loader (sha256 d41da612...) on the single USB 4C4A:8057 device that
appears within N s. That identity is the chip family, not the FM-1. Flash is not written. Power-cycle the unit
afterwards. Not validated on hardware." For sources `agent` and `extension` the registry always prompts
(`device.write`, `S:packages\tools\src\policy.ts:18-60`). For source `user` the registry does not prompt, so the
dialog of section 4.10 is the gate.

### 4.9 Operator flow and ordering against the idle reset

| Step | Where | Unit state | Human interaction |
| --- | --- | --- | --- |
| 1 | `device.rom.status` | any | none |
| 2 | `device.rom.loader.install` (once) | any | file chooser |
| 3 | `device.rom.prepare`: verify helper hash, start it, hello, `selftest` | running firmware, or already in ROM mode | consent dialog (three boxes) |
| 4 | prepare: verify the loader file | same | none |
| 5 | prepare, Windows with `elevation: 'required'` and hello `elevated: false`: `startElevated()` | same | **UAC prompt, now** |
| 6 | prepare: `list`; if one candidate is already present, bind the ticket to its instance and show its path | same | none |
| 7 | prepare: issue the ticket (TTL `armSeconds`); result tells the operator to enter ROM mode now | same | none |
| 8 | Operator puts the unit into ROM mode (manual or external in v1, section 1.6) | ROM mode | on the device only |
| 9 | `device.extract` (bridge): `identify()` waits for the disk, opens, starts the loader | ROM mode, then loader | **none** |
| 10 | two passes, compare, close; bridge stores the backup | loader | **none** |
| 11 | Operator power-cycles the unit | | on the device only |

With `elevation: 'try-unelevated'` step 5 is skipped; an `E_PRIVILEGE` at step 9 then ends the attempt with the
hint to power-cycle and prepare again with elevation. That option exists to answer open question Q-5 on
hardware. On Linux and macOS step 5 never happens. The UI must warn before step 8 that Windows may offer to
format the disk and that the offer must be cancelled (`V:Quixotic7__MvaveFM1Unbricker\README.md:400-406`,
*observed*).

### 4.10 `ui.tsx`

```ts
export function RomExtractDialog(props: { onClose(): void }): JSX.Element;
export function registerRomHelperUi(): void;     // registerDialog('bridge.romExtract', ...)
export const romHelperCss: string;
```

The dialog shows `device.rom.status`, the loader hash, the candidate path when one is present, and the three
texts of `ROM_CONSENT_TEXT`, each with a checkbox that starts **unchecked** on every open; the arm button stays
disabled until all three are checked. It then calls `device.rom.prepare`, shows the countdown, and after the
operator's go-ahead calls `device.extract`. No state of the checkboxes is persisted.

### 4.11 Time budgets

| Budget | Value | When it fires |
| --- | --- | --- |
| per CDB (helper) | 5,000 ms | `E_TIMEOUT`, session closed |
| `open` (client) | 30,000 ms | clean close |
| one full pass (client) | 300,000 ms | clean close; the real duration is *unknown* |
| supervisor watchdog | 15,000 ms without a line during a command | clean close, `rom_helper_timeout` |
| session idle | 5,000 ms without a transport call | clean close |
| whole session | 900,000 ms | clean close |
| consent ticket | 30 to 300 s, default 120 s | ticket and helper dropped |
| elevation wait | 60,000 ms | `rom_elevation_timeout` |
| bridge tool `device.extract` | 20 min (`node.ts:813`) | registry timeout; the transport's own budgets fire first |

---

## 5. Raw flash image interpretation and release matching

A dump is a raw 1,048,576-byte chip image, **not** a `.fwsc`. `FWSC.FLASH_MAX` is 0xFF000 and both `parseFwsc`
and `buildFwsc` reject a larger flash (`S:packages\hub\src\fwsc.ts:45,747-749,832-836`;
`fwsc.test.ts:116`), so a dump cannot be wrapped into a package.

Reused, owned by others, unchanged:

| Function | Source | Use |
| --- | --- | --- |
| `decodeFlashImage(raw)` | `S:packages\hub\src\fwsc.ts:391-404` | deciphers a raw image of any size, returns layout and warnings |
| `analyzeImage(image, bootHeadEnd = 0x4000): ImageAnalysis` | `extract.ts:159-198` | layout validity, chip key, app area end, region hashes; never throws |
| `examineImage(image, candidates, bootHeadEnd)` | `extract.ts:265-301` | hash-table matches, then 4 KiB sector comparison of `[bootHeadEnd, n)` against each candidate's `flashRaw` |
| `releaseCandidate(name, pkg, flashRaw)` | `extract.ts:304-306` | builds a candidate from a parsed package |
| `inspectBackupPayload`, `verifyBackup` | `backup.ts:64-91` | size, header and hash checks |
| tool `device.examine` | `node.ts:838-877` | examines a backup id or a file |

Matching rules as implemented by the bridge: `exact-firmware` when every firmware sector equals a candidate;
`similar` at 50% or more; `exact-boot-head` when only the head equals; `hash-table` when a region hash equals a
published value. A 0x100000 dump is compared with a shorter `flashRaw` over the common length only, so the tail
of the dump (settings, per-unit areas) never affects the match.

`KNOWN_RELEASE_HASHES` (`extract.ts:235-242`) was compared by reading with
`fm1_unbrick.py:116-128` on 2026-12-01: the V15 head, V15 firmware region, V16 head, V16 firmware and V16 file
hashes are textually equal, and `STOCK_V15_SHA256` (`package.ts:88`) equals `V15_FILE_SHA256`; the two file
hashes also appear at `fm1_rescue.py:46-47`. These are third-party values: FM1box has not derived them from a
device. A hash-table match is reported as "equals a value published by a third party"; the byte comparison
against a library package is the authoritative match. Test T-R14 pins the equality.

Added by implementer R in `dumpmap.ts` (pure; for `device.examine` through CR-B8 and for the tests):

```ts
export interface DumpRegion {
  name: string; start: number; end: number;
  kind: 'boot-head' | 'firmware' | 'settings-or-user-store' | 'staged-loader' | 'per-unit' | 'factory-resources' | 'globals' | 'unknown';
  perUnit: boolean; shareable: boolean; source: 'hardware-profile' | 'third-party-layout'; evidence: string;
}
export const THIRD_PARTY_STOCK_LAYOUT: readonly DumpRegion[];
export function classifyDump(image: Uint8Array, hw: BridgeHardwareFacts, analysis: ImageAnalysis):
  Array<DumpRegion & { sha256: string; erased: number }>;
export interface SectorDiff { sectors: number; equal: number; different: number[]; comparedBytes: number }
export function sectorDiffMap(image: Uint8Array, flashRaw: Uint8Array, sectorBytes?: number): SectorDiff;
export function redactForReport<T extends { perUnit: boolean; sha256: string }>(regions: T[]): T[];
```

`THIRD_PARTY_STOCK_LAYOUT` is the layout of a factory-fresh stock dump as the unbricker describes it
(`fm1_unbrick.py:63-94`, read here; *verified-source*, third party):

| Range | Content | perUnit | shareable |
| --- | --- | --- | --- |
| 0x00000-0x03FFF | boot head | no | yes |
| 0x04000-0x92FFF | firmware region (V15; V16 runs to 0xA8FFF) | no | yes |
| 0x93000-0xE8FFF | stock settings store; in Felucca-family layouts 0x97000-0xDFFFF is the main user store and 0xE0000-0xE4FFF the staged update loader | no | no (user data) |
| 0xE9000-0xE9FFF | Bluetooth data | yes | no |
| 0xEA000-0xFBFFF | factory voices and preset resources | no | yes |
| 0xFC000-0xFEFFF | globals (Felucca family) | no | no |
| 0xFF000-0xFFFFF | key_mac | yes | no |

`classifyDump` takes protected regions from `hardwareFacts(profile).protectedRegions` first
(`package.ts:49-58`) and uses the table only for ranges the profile does not cover, labelling each row with its
source. The firmware end comes from `analysis.appAreaEnd` when the layout is recognised. Other firmware families
lay the upper area out differently; the classification is a description, not a guarantee. `redactForReport`
keeps only name, range and hash for `perUnit` regions. `sectorDiffMap` returns at most 256 sector indices. No
function returns image bytes.

Rules for every consumer: dump bytes go only to the bridge backup store; never into a project directory, a tool
result, the agent context, a log or an upload. Filing a dump in the firmware library is an explicit operator
step through `hub.importLocal` with `authorizedBackup: true` (`S:packages\hub\src\node.ts:1199-1209`;
`node.ts:865`).

---

## 6. Capture: `packages/twin/src/hardware/` (implementer C)

Imports inside the twin package carry the `.ts` extension (`'../audio.ts'`), as the rest of the package does.

### 6.1 The seam being implemented (owned by the twin, do not change)

`HardwareIo`, `HardwareIoDevice`, `HardwareOpenOptions`, `HardwareStreamInfo`, `setHardwareIo`, `getHardwareIo`,
`HardwareSession`, `openHardwareSession`, `captureFromDevice`, `DeviceCaptureResult`
(`S:packages\twin\src\device.ts:24-76,81-252,255-310`). The on-screen engine already calls `getHardwareIo()`
(`engine.ts:694-736`), and `twin.hardware.devices` / `twin.hardware.capture` fall back to renderer services of
the same names when no main-process `HardwareIo` exists (`node.ts:783-822`).

### 6.2 Reuse versus write

| Need | Reuse (do not duplicate) | Source |
| --- | --- | --- |
| WAV encode and decode | `encodeWav`, `decodeWav` | `audio.ts:10,39` |
| Growable recording | `AudioCapture` | `audio.ts:236-264` |
| Level, clipping, DC, spectrum peak, silence | `analyzeAudio`, `AudioAnalysis`, `CLIP_THRESHOLD`, `LevelMeter` | `audio.ts:73-94,172,203` |
| Time-domain comparison with lag and gain | `compareAudio`, `compareStereo`, `AudioComparison` | `audio.ts:270-337` |
| Spectral comparison | `averageSpectrumDb`, `compareSpectra`, `fft` | `audio.ts:101,342-367` |
| MIDI recording and SMF | `MidiRecorder`, `writeSmf`, `readSmf`, `smfTimeline`, `describeMidi`, `midiDataLength` | `midi.ts:34-45,171-295` |
| Session, 4 s ring, record start/stop | `HardwareSession`, `captureFromDevice` | `device.ts:81-310` |
| Script format | `ScriptEvent` | `scheduler.ts:167-178` |
| Worklet bundling | the `?worker&url` pattern | `assets.ts:1-22` |
| SharedArrayBuffer check | `sharedArrayBufferAvailable` | `shared.ts:100` |
| Chunked file save | tool `twin.file.write` with `append` | `node.ts:747-765` |

Written new: everything in the next table.

### 6.3 Files

| File | Kind | Content |
| --- | --- | --- |
| `platform.ts` | pure | structural types for the DOM objects used (`MediaDevicesLike`, `AudioContextLike`, `MidiAccessLike`, ...), so the renderer part is testable with fakes |
| `ring.ts` | pure | single-producer single-consumer capture ring |
| `state.ts` | pure | capture state machine |
| `midifilter.ts` | pure | outgoing MIDI allowlist |
| `health.ts` | pure | capture health indicators |
| `drift.ts` | pure | three labelled drift estimators |
| `timeline.ts` | pure | MIDI time to capture frame fit |
| `align.ts` | pure | capture versus reference alignment |
| `hil.ts` | pure | hardware-in-loop comparison |
| `pairing.ts` | pure | audio input to MIDI port pairing score |
| `recorder.ts` | pure | recording lifecycle, loss and stall notes |
| `manifest.ts` | pure | `CaptureManifest` |
| `sim-io.ts` | pure, tests | `SimulatedHardwareIo` cable model |
| `index.ts` | pure | re-exports of the pure files except `sim-io.ts` |
| `capture.worklet.ts` | renderer | `registerProcessor('fm1box-capture', ...)` |
| `assets.ts` | renderer | `CAPTURE_WORKLET_URL` via `./capture.worklet.ts?worker&url` |
| `web-io.ts` | renderer | `WebHardwareIo implements HardwareIo` |
| `services.ts` | renderer | `registerHardwareCapture()` |
| `*.test.ts` | tests | section 9 |

Pure files import no DOM type and no `node:` module (import-scan test).

### 6.4 Pure core API

```ts
// ring.ts
export const RING = { WRITE: 0, READ: 1, OVERRUN: 2, CHANNELS: 3, CAPACITY: 4, QUANTA: 5, SAMPLE_RATE: 6, FLAGS: 7, WORDS: 8 } as const;
export interface CaptureRing { header: Int32Array; data: Float32Array; channels: number; capacityFrames: number; shared: boolean }
export function ringBytes(capacityFrames: number, channels: number): number;
export function createCaptureRing(capacityFrames: number, channels: number, forceShared?: boolean): CaptureRing;
export function attachCaptureRing(buffer: ArrayBufferLike): CaptureRing;
/** Producer (audio thread). Allocation-free. When full the NEW frames are dropped and counted in OVERRUN. */
export function ringWrite(ring: CaptureRing, inputs: readonly Float32Array[], frames: number): number;
/** Consumer. Copies interleaved frames into `target`. */
export function ringDrain(ring: CaptureRing, target: Float32Array): { frames: number; overrunFrames: number; totalWritten: number };
```

Counters are free-running unsigned 32-bit values published with `Atomics.store`; arithmetic uses `>>> 0`.

```ts
// state.ts
export type CaptureState = 'idle' | 'enumerating' | 'pairing' | 'opening' | 'armed' | 'recording' | 'stopping' | 'done' | 'failed' | 'lost';
export type CaptureFailureCode = 'no_input' | 'device_not_found' | 'permission_denied' | 'device_busy'
  | 'midi_unavailable' | 'context_failed' | 'worklet_failed' | 'device_lost';
export type CaptureWarningCode = 'no_usb_audio_expected' | 'labels_hidden' | 'format_mismatch' | 'pairing_unconfirmed'
  | 'overrun' | 'stalled' | 'device_lost_during_recording' | 'midi_refused' | 'limit_reached' | 'sysex_access_granted';
export interface CaptureWarning { code: CaptureWarningCode; message: string; atFrame: number | null }
export type CaptureEvent =
  | { type: 'enumerate' } | { type: 'enumerated'; audioInputs: number; midiPorts: number }
  | { type: 'pair' } | { type: 'open' } | { type: 'opened' } | { type: 'record' }
  | { type: 'frames'; frames: number; overrunFrames: number; nowMs: number }
  | { type: 'tick'; nowMs: number }
  | { type: 'warn'; warning: CaptureWarning }
  | { type: 'stop' } | { type: 'stopped' }
  | { type: 'lost'; reason: string } | { type: 'fail'; code: CaptureFailureCode; message: string; hint?: string }
  | { type: 'reset' };
export interface CaptureSnapshot {
  state: CaptureState; failure: { code: CaptureFailureCode; message: string; hint?: string } | null;
  warnings: CaptureWarning[]; framesCaptured: number; overrunFrames: number;
  lastAudioAtMs: number | null; lostAtFrame: number | null;
}
export const STALL_MS = 500;
export function initialCapture(): CaptureSnapshot;
export function reduceCapture(s: CaptureSnapshot, e: CaptureEvent): CaptureSnapshot;
```

`no_usb_audio_expected` is a warning shown beside the list of inputs. It never hides an input and never blocks
`open`: the claim that stock has no USB audio input rests on static analysis of V13 that is internally
inconsistent, and V15/V16 were never examined (`V:AL-255__FM-1-RE\docs\io\06-usb.md:61,65-69,283,406-412,431`;
*unknown*). A `tick` more than `STALL_MS` after the last `frames` event while recording adds `stalled`. `lost`
while recording moves to `stopping` with `device_lost_during_recording` and `lostAtFrame`, so the recording is
finalised with a note instead of being truncated silently.

```ts
// midifilter.ts
export interface MidiFilterOptions { realtime?: boolean }     // default false: F8/FA/FB/FC refused too
export type MidiVerdict = { ok: true } | { ok: false; reason: 'empty' | 'sysex' | 'system-common' | 'realtime' | 'too-long' | 'bad-status' | 'bad-data' };
export function checkOutgoingMidi(bytes: ArrayLike<number>, opts?: MidiFilterOptions): MidiVerdict;
export class OutgoingMidiGuard {
  constructor(opts?: MidiFilterOptions);
  allow(bytes: ArrayLike<number>): boolean;
  readonly sent: number; readonly refused: number;
  readonly refusals: ReadonlyArray<{ reason: string; firstBytes: number[] }>;   // first 8 only
}
```

Allowed: exactly one complete channel-voice message, status 0x80-0xEF, with the data length of
`midiDataLength(status)` and every data byte below 0x80; optionally the single-byte realtime messages F8, FA, FB,
FC when `realtime` is true. Refused and counted: anything starting with F0 or F7, any other F-status, anything
longer than 3 bytes, running status, several messages in one array. Consequently `F0 22 24 35 7F F7` (update
trigger), `F0 22 24 35 7D F7` (soft key) and every `00 59` frame, including stock cmd 0x21, are unrepresentable
on the capture path.

```ts
// health.ts
export interface CaptureHealth {
  analysis: AudioAnalysis;                        // from analyzeAudio
  dcOffset: [number, number]; peak: [number, number]; rms: [number, number];
  clipRuns: number;                               // runs of >= 3 samples at CLIP_THRESHOLD
  digitalSilence: boolean;                        // every sample exactly 0: stream open but mute
  dropouts: Array<{ atFrame: number; frames: number }>;   // zero runs >= 64 frames inside signal, first 32
  channelsIdentical: boolean;
  sixteenBitGrid: boolean;                        // every sample * 32768 is integral
  notes: string[];
}
export function analyzeHealth(l: Float32Array, r: Float32Array | null, sampleRate: number): CaptureHealth;
```

`sixteenBitGrid: true` is an **indicator** that the path may be an untouched 16-bit stream; false indicates that
the OS or Chromium resampled or processed it. It is never reported as proof either way.

```ts
// drift.ts
export type DriftKind = 'context-vs-wall' | 'device-vs-reference' | 'midi-vs-audio';
export interface DriftEstimate {
  kind: DriftKind; ppm: number | null; effectiveRate: number | null; windowSeconds: number;
  confidence: 'none' | 'low' | 'usable'; discontinuities: Array<{ atSeconds: number; jumpFrames: number }>; meaning: string;
}
export class ClockDriftEstimator {                         // kind 'context-vs-wall'
  constructor(nominalRate: number);
  push(nowMs: number, totalFrames: number): void;
  estimate(): DriftEstimate;
}
export function driftFromLags(lags: ReadonlyArray<{ atSeconds: number; lagFrames: number }>, sampleRate: number, kind: Exclude<DriftKind, 'context-vs-wall'>): DriftEstimate;
```

`context-vs-wall` compares frames delivered by the AudioContext with `performance.now()`. It measures the host's
audio clock against the system clock and is **not** the device clock; its `meaning` string says so. Only
`device-vs-reference` can reflect the FM-1's crystal (about 44,117.6 Hz against a nominal 44,100, +400 ppm:
`V:m-vave__fm1_open\app\board\fm1_audio.h:19`; `V:fm1-dev__wiki\docs\Audio-Output.md:104-113,127-135`,
*observed*), and only as seen after any host resampling. A usable figure needs at least 30 s. A step between
adjacent window lags larger than 8 frames is listed as a discontinuity (dropped or inserted samples), as opposed
to a smooth slope.

```ts
// timeline.ts
export interface TimelineFit { framesPerMs: number; offsetFrames: number; residualMsRms: number; residualMsMax: number; points: number }
export function fitTimeline(anchors: ReadonlyArray<{ timeMs: number; frame: number }>): TimelineFit | null;
export function frameAt(fit: TimelineFit, timeMs: number): number;

// align.ts
export interface AlignResult {
  lagFrames: number; gainDb: number; driftPpm: number | null; correlation: number | null;
  windowLags: Array<{ atSeconds: number; lagFrames: number }>; discontinuities: Array<{ atSeconds: number; jumpFrames: number }>;
  alignedReference: Float32Array; comparison: AudioComparison; spectrum: SpectrumComparison;
}
export function resampleWindowedSinc(input: Float32Array, ratio: number, taps?: number): Float32Array;
export function alignCapture(device: Float32Array, reference: Float32Array, sampleRate: number, opts?: { maxLagMs?: number; windowSeconds?: number }): AlignResult;

// hil.ts
export interface HilTolerances { minCorrelation: number; maxResidualDb: number; maxSpectralDeltaDb: number; maxDiscontinuities: number; provisional: true }
export const PROVISIONAL_HIL_TOLERANCES: HilTolerances;
export interface HilResult {
  hil: 'simulated' | 'device-unvalidated'; pass: boolean; reasons: string[];
  align: Omit<AlignResult, 'alignedReference'>; health: CaptureHealth; tolerances: HilTolerances;
  pairingConfidence: PairingConfidence; validatedOnHardware: false;
}
export function runHil(input: {
  capture: { l: Float32Array; r: Float32Array | null; sampleRate: number };
  reference: { l: Float32Array; r: Float32Array | null; sampleRate: number };
  simulated: boolean; pairingConfidence: PairingConfidence; tolerances?: HilTolerances;
}): HilResult;
```

`runHil` takes a finished capture and a reference render; producing the reference (a binary-emu offline render
of the same `ScriptEvent[]`) is the caller's job, so this file has no dependency on the emulator. HIL on a real
device refuses to report `pass: true` when `pairingConfidence` is below `'probed'`. Tolerances are provisional
and uncalibrated.

```ts
// pairing.ts
export type PairingConfidence = 'unknown' | 'named' | 'co-arrived' | 'probed';
export interface PairingInput {
  audioInputs: ReadonlyArray<{ deviceId: string; label: string; groupId?: string }>;
  midiPorts: ReadonlyArray<{ id: string; name: string; manufacturer?: string; type: 'input' | 'output' }>;
  identity?: { family: string; product: string | null; identityText: string | null } | null;
  hotplug?: ReadonlyArray<{ kind: 'audio' | 'midi'; id: string; atMs: number; event: 'added' | 'removed' }>;
  probe?: { audioDeviceId: string; onsetDetected: boolean; latencyMs: number | null } | null;
}
export interface PairingCandidate { audioDeviceId: string; label: string; score: number; confidence: PairingConfidence; isFm1: boolean | null; evidence: string[] }
export interface PairingResult { candidates: PairingCandidate[]; best: PairingCandidate | null; expectation: 'audio-input-expected' | 'no-audio-input-expected' | 'unknown'; note: string }
export const HOTPLUG_WINDOW_MS = 3000;
export function isAliasDevice(deviceId: string): boolean;     // 'default', 'communications'
export function scorePairing(input: PairingInput): PairingResult;
export function detectOnset(mono: Float32Array, sampleRate: number, opts?: { thresholdDb?: number; minMs?: number }): { atFrame: number } | null;
```

Web MIDI ports and audio inputs share no identifier
(`S:node_modules\.pnpm\@typescript+typescript-win32-x64@7.0.2\...\lib.dom.d.ts:1434-1436,23676-23740`), so
pairing is heuristic and every result says so. Evidence in rising strength: the bridge identity family sets the
expectation (it is advice, never a filter); the label contains the product string or a `(vvvv:pppp)` suffix;
arrival within `HOTPLUG_WINDOW_MS`; an operator-triggered probe (one note, then `detectOnset`). `isFm1` is true
only for a known VID:PID in the label (4c4a:c755, 1209:0001) or a successful probe; otherwise null. 1209:0001 is
a shared test id (`V:hugelton__felucca-bsp\chip\usb.c:13-15`), so a label match alone gives `named`, not proof.
Alias devices are skipped.

```ts
// recorder.ts
export const MAX_RECORD_MS = 600_000;
export const INLINE_REPLY_MAX_MS = 60_000;
export interface RecordingResult {
  wav: Uint8Array; smf: Uint8Array; frames: number; sampleRate: number; midiEvents: number;
  notes: string[];                                 // e.g. "device lost at frame 123456", "stalled 620 ms at frame ..."
  lostAtFrame: number | null; overrunFrames: number; stalls: number; limitReached: boolean;
}
export function finaliseRecording(rec: { wav: Uint8Array; smf: Uint8Array; frames: number; midiEvents: number }, sampleRate: number, snapshot: CaptureSnapshot): RecordingResult;
export function chunkBytes(bytes: Uint8Array, chunkBytes?: number): Uint8Array[];   // default 4 MiB, for twin.file.write

// manifest.ts
export interface CaptureManifest {
  schema: 1; createdAt: string;
  source: 'usb-audio' | 'external-analogue' | 'simulated';
  simulated: boolean; validatedOnHardware: false;
  device: { audioLabel: string | null; midiInName: string | null; midiOutName: string | null; firmwareIdentity: string | null; family: string | null };
  stream: { contextSampleRate: number; trackSampleRate: number | null; trackChannelCount: number | null; channels: number; processingDisabled: boolean };
  pairing: { confidence: PairingConfidence; evidence: string[] };
  frames: number; seconds: number; overrunFrames: number; lostAtFrame: number | null;
  health: Omit<CaptureHealth, 'analysis'>; drift: DriftEstimate[]; timeline: TimelineFit | null;
  midi: { sent: number; refused: number; received: number; sysexRecorded: false };
  files: { wav: { sha256: string; bytes: number }; smf: { sha256: string; bytes: number } };
  warnings: CaptureWarning[]; notes: string[];
}
export function buildManifest(input: Omit<CaptureManifest, 'schema' | 'validatedOnHardware'>): CaptureManifest;

// sim-io.ts (tests and nothing else)
export interface CableModel { ppm: number; bits: 16 | 24; latencyMs: number; jitterMs: number; gainDb: number; dc?: number; dropoutAtMs?: number; dropoutMs?: number; clipAbove?: number; hostRate: number }
export class SimulatedHardwareIo implements HardwareIo {
  constructor(render: (midi: ReadonlyArray<{ atMs: number; bytes: number[] }>, durationMs: number, sampleRate: number) => { l: Float32Array; r: Float32Array }, cable: CableModel, clock: { now(): number; setTimeout(fn: () => void, ms: number): unknown });
  readonly simulated: true;
  /* HardwareIo members */
}
```

`SimulatedHardwareIo` is constructed only by tests. There is no "Simulated device" entry in the shipped UI in v1
(decision 9): a simulated capture written to the project evidence folder by the real `twin.hardware.capture` tool
would not be labelled simulated by that tool.

### 6.5 Renderer part

```ts
// capture.worklet.ts
// registerProcessor('fm1box-capture', class extends AudioWorkletProcessor { ... })
// processorOptions: { ring: SharedArrayBuffer }. process(inputs): ringWrite(ring, inputs[0], inputs[0][0].length); return true.
// No postMessage, no allocation, no closure creation inside process().

// web-io.ts
export interface WebHardwareIoDeps {
  mediaDevices: MediaDevicesLike;
  requestMidiAccess: (options: { sysex: false }) => Promise<MidiAccessLike>;
  createAudioContext: (options: { sampleRate: number; latencyHint: 'interactive' }) => AudioContextLike;
  workletUrl: string;
  now: () => number;                               // performance.now
  timers: { setInterval(fn: () => void, ms: number): unknown; clearInterval(h: unknown): void };
  identity?: () => Promise<PairingInput['identity']>;   // optional: bridge identify result
  onState?: (s: CaptureSnapshot) => void;
}
export class WebHardwareIo implements HardwareIo {
  constructor(deps: WebHardwareIoDeps);
  listInputs(): Promise<HardwareIoDevice[]>;
  open(options: HardwareOpenOptions): Promise<HardwareStreamInfo>;
  onAudio(listener: (interleaved: Float32Array, frames: number) => void): () => void;
  sendMidi(bytes: ArrayLike<number>): void;
  onMidi(listener: (bytes: Uint8Array, timeMs: number) => void): () => void;
  close(): Promise<void>;
  // beyond HardwareIo:
  snapshot(): CaptureSnapshot;
  stats(): { sent: number; refused: number; received: number; overrunFrames: number; drift: DriftEstimate; anchors: Array<{ timeMs: number; frame: number }>; track: { sampleRate: number | null; channelCount: number | null } };
  pairing(): Promise<PairingResult>;
  probe(audioInputId: string, midiOutId: string): Promise<PairingCandidate>;    // operator click only
  releaseMidi(reason: string): Promise<void>;
  reacquireMidi(): Promise<void>;
}

// services.ts
export interface HardwareCaptureDeps extends Partial<WebHardwareIoDeps> {
  callTool?: <T>(name: string, input?: unknown) => Promise<T>;     // @fm1box/editor/ui callTool
  sha256?: (bytes: Uint8Array) => Promise<string>;                 // crypto.subtle.digest
  onBridgeEvent?: (handler: (payload: unknown) => void) => () => void;   // 'device:event'
}
export function registerHardwareCapture(deps?: HardwareCaptureDeps): { io: WebHardwareIo; dispose(): void };
```

`WebHardwareIo` rules:

- `listInputs()`: `enumerateDevices()` filtered to `audioinput` without alias devices, plus the inputs and
  outputs of the capture path's own MIDI access. Every real input is listed whatever the firmware expectation is.
  Empty labels add the `labels_hidden` warning.
- MIDI access: `requestMidiAccess({ sysex: false })`, a request separate from the bridge's and the Twin engine's
  `sysex: true` requests (`S:packages\bridge\src\ui.tsx:490`; `S:packages\twin\src\engine.ts:541`). Whether a
  second request on the same origin really yields a SysEx-less access in Electron 45 is *unknown*; if
  `sysexEnabled` is true the warning `sysex_access_granted` is added. **The guard in `sendMidi` is the control
  that counts.**
- `sendMidi(bytes)`: `if (!guard.allow(bytes)) return;` then `output.send(...)`. It is the only place in
  `hardware/**` that calls `send`; a source-scan test enforces this. Refused messages are counted and reported
  (`midi_refused`); they are never sent. `HardwareSession.midi` forwards script bytes unfiltered
  (`device.ts:199-204`) and `twin.hardware.capture` carries only `device.write`, which runs unprompted for source
  `user` (`node.ts:794`), so this guard is what prevents a script from sending the update trigger, the soft key or
  stock cmd 0x21.
- Incoming MIDI: messages starting with F0 are dropped and counted; consequently incoming SysEx is not recorded
  (`manifest.midi.sysexRecorded: false`). Other messages are stamped with `event.timeStamp`.
- `open()`: `getUserMedia({ audio: { deviceId: { exact }, echoCancellation: false, noiseSuppression: false,
  autoGainControl: false, channelCount: { ideal: 2 }, sampleRate: { ideal: 44100 } }, video: false })`;
  `createAudioContext({ sampleRate: 44100, latencyHint: 'interactive' })`; `audioWorklet.addModule(workletUrl)`;
  source node -> worklet node -> gain node with gain 0 -> destination. The zero gain keeps the graph pulled and
  means **no monitoring**: FM1 Open mixes host playback into its capture stream
  (`V:m-vave__fm1_open\app\audio_output.c:27-47`), so FM1box does not play to the FM-1 while capturing.
  `track.getSettings()` is recorded; a channel count other than 2 or a rate other than 44,100 adds
  `format_mismatch`. Error mapping: `NotAllowedError` -> `permission_denied`; `NotFoundError`,
  `OverconstrainedError` -> `device_not_found`; `NotReadableError` -> `device_busy`. Each rejection is an `Error`
  with `.code`, as `HardwareIo.open` requires.
- A 20 ms timer drains the ring into the `onAudio` listeners and pushes `(now, totalWritten)` anchors for
  `fitTimeline` and `ClockDriftEstimator`. `track.onended` and `devicechange` without the device lead to `lost`.
- Port sharing with the update engine: on the first `device:event` of type `flash-progress`
  (`S:packages\bridge\src\services.ts:63-68`) call `releaseMidi('flash')`: close the capture ports and refuse
  sends; reacquire after `flash-finished`. A clean "flash is about to start" event does not exist yet (CR-B7).

`registerHardwareCapture()` calls `setHardwareIo(io)` and registers two renderer services with
`registerRendererService` (`S:packages\editor\src\renderer-services.ts:9-42`):

| Service | Payload | Result |
| --- | --- | --- |
| `twin.hardware.devices` | `{}` | `{ available: true, via: 'window', devices: HardwareIoDevice[], pairing: PairingResult, warnings: CaptureWarning[], simulated: false, validatedOnHardware: false }` |
| `twin.hardware.capture` | the tool input (`audioInputId?`, `midiInId?`, `midiOutId?`, `script`, `durationMs`, `name?`; `node.ts:796-799`) | `{ wavBase64, smfBase64, sampleRate, frames, midiEvents, sent, delivered, refused, undeliverable, analysis, health, drift, timeline, pairing, device, notes, manifest, simulated: false, validatedOnHardware: false }` |

`twin.hardware.capture` runs `openHardwareSession(io, ...)` and `captureFromDevice(session, script, durationMs)`
in the renderer, then `finaliseRecording`. The main-process tool decodes one base64 reply
(`node.ts:813-815`), and a 300 s stereo 16-bit WAV is about 53 MB (about 71 MB as base64). Therefore: for
`durationMs > INLINE_REPLY_MAX_MS` the service fails with code `capture_too_long_for_inline` and the hint to
record from the Twin panel, whose save path already goes through the engine's chunked `saveBytes`
(`engine.ts:726-736`). Lifting this needs CR-T3. Recordings stop at `MAX_RECORD_MS` with `limit_reached`.

### 6.6 What each firmware offers (from sources, unmeasured)

| Firmware | USB audio input | MIDI it sends | Evidence |
| --- | --- | --- | --- |
| Stock V13 | none documented (playback only: 24-bit stereo 44.1 kHz EP2 OUT). V15/V16 never examined. | notes from keys, arp and sequencer; no encoder CC or clock shown | `06-usb.md:65-69,406-412`; `V:fm1-dev__wiki\docs\Audio-Output.md:190-193`; `V:AL-255__FM-1-RE\docs\io\05-midi.md:37-46,98,450-467`. *inferred / unknown* |
| FM1 Open V14 | linked in (final mix, Q23 internally); wire format, VID:PID and names are in the closed library | nothing performance-related until KEY OUT / CLK OUT are enabled on the panel | `V:m-vave__fm1_open\sdk\include\fm1_audio_io.h:6-21`; `sdk\Build.ps1:80-81,219`; `app\midi_router.c:45-51,123-127,291`. *verified-source / unknown* |
| Felucca family | UAC1 input, 16-bit stereo 44.1 kHz on EP4 IN, VID:PID 1209:0001, default name "Felucca"; a truncated copy of the 24-bit master | key notes, channel pressure, CC1 (Felucca); keys always, optional clock (SLOOP) | `V:hugelton__felucca-bsp\chip\usb.c:20-25,885,934-940,1022-1036`; `V:hugelton__Felucca\firmware\src\seq.c:760-791,883-891`. *verified-source* |
| Loaders, ROM mode | none | update protocol only / none | `usb.c:24-25,56-58`. *verified-source* |

When no USB audio input exists the operator may record the analogue output through another interface; the
manifest then carries `source: 'external-analogue'` and pairing can only be established by the probe.

---

## 7. What stays on the existing flash tool

| Function | Tool | Owner | Gate |
| --- | --- | --- | --- |
| Install a `.fwsc` over USB-MIDI SysEx | `device.flash` (`node.ts:733`) | bridge | static `flash` permission: approval on every call for every source, typed `FLASH` in the approval UI (`S:apps\desktop\src\renderer\src\shell\ApprovalHost.tsx:15,40-47`), preflight gates (`gates.ts`), verified backup |
| Re-install a reference package | `device.restore` (`node.ts:745`) | bridge | same |
| Update engine, Web MIDI driver | `engine.ts`, `webmidi.ts`, `renderer.ts` | bridge | single use, no automatic retry |
| Backups, verification | `device.backup`, `device.listBackups`, `device.verifyBackup` | bridge | |
| Extraction orchestration and storage | `device.extract`, `createBackup` | bridge | transport consent (section 4.6) |
| Examination | `device.examine` | bridge | read-only |

This workstream registers no tool with the `flash` permission, sends no SysEx, and adds no ROM-mode write.
`gates.ts` refuses a device in ROM mode for SysEx flashing and has no gate table for a ROM-mode write
(`gates.ts:284-297`), so none is reachable. OP-8 "upload" therefore rests entirely on `device.flash` /
`device.restore`, which are as unevidenced on hardware as everything here.

---

## 8. Safety summary

1. Read and write are separated by construction: the helper crate has no write code (3.1, 3.6); the transport
   type has `writeFlash?: never` (4.7); the supervisor's argv is the literal empty array and it pins the binary
   hash to a provenance file with an empty feature list (4.4).
2. No disk other than the single 4C4A:8057 candidate is opened or sent anything (3.5, 3.9).
3. One handle per session, identity re-checked on that handle, no reopen (3.5 step 4).
4. The loader is bound to one SHA-256, supplied by the operator, never redistributed (4.5).
5. The chip-family identity limit is disclosed in the consent text and the tool summary (2.1, 4.6, 4.8).
6. Running the loader requires a single-use ticket; without it the transport spawns nothing (4.7).
7. Every prompt, including UAC, happens before ROM mode (4.9).
8. No retries; two full passes compared in the helper and again in the bridge; SHA-256 of received bytes checked
   against the helper's (4.7).
9. Dumps live only in the bridge backup store outside any project; results carry hashes only (4.1, 5).
10. The capture path cannot send SysEx (6.4, 6.5); it releases its MIDI ports during a flash.
11. The Electron app is never elevated; only the read-only helper is, after an operator click, through UAC; on
    Linux nothing is elevated by the app (3.8, 3.9).
12. Simulation is a separate binary that is never packaged; every result is stamped `simulated` and
    `validatedOnHardware: false` (3.1, 4.8, 6.5).
13. A missing capability fails loudly with the external-dump route as the hint (4.3).

---

## 9. Test matrix (runnable without hardware)

Commands. Rust, from `S:native\fm1box-usb`:
`cargo test --offline --features sim --target-dir c:\_tools\Fbox\system\.cache\fm1box-usb-target` and
`cargo test --offline --target-dir c:\_tools\Fbox\system\.cache\fm1box-usb-target`. TypeScript, from `S:`:
`pnpm exec vitest run packages/bridge/src/romhelper`, `pnpm exec vitest run packages/twin/src/hardware`,
`pnpm exec tsc --noEmit -p tsconfig.json`.

**No automated test runs `list`, `identify` or `open` of the real binary.** The real binary is exercised only
with bad argv, hello, `ping`, `describe` and `selftest`. Passing simulator tests show conformance to the
third-party mocks; reports must say so.

Helper (implementer H):

| Id | Test | Feature set |
| --- | --- | --- |
| T-H1 | CDB golden vectors for all seven constructors (READ_FLASH 0x012345 len 512 = `FD 05 00 01 23 45 02 00 FF...`; WRITE_MEMORY with CRC LE at bytes 9..10) | both |
| T-H2 | CRC-16/XMODEM `123456789` = 0x31C3; SHA-256 NIST vectors; base64 round trip; chip-key cipher round trip to 0x980F | both |
| T-H3 | Gate: iterate all 65,536 two-byte opcodes and assert that only FB06, FB08, FC09, FC0A, FD05 have a constructor; validators reject FB06 beyond the blob, FD05 past 0x100000 or longer than 512; `jump` needs `UploadComplete` (compile-fail is documented, runtime path tested) | both |
| T-H4 | Layout: `size_of::<ScsiPassThroughDirect>() == 56`, `size_of::<SgIoHdr>() == 88`, IOCTL recomputed = 0x4D014 | both |
| T-H5 | JSON: malformed, duplicate keys, depth 5, non-UTF-8, 65,537-byte line -> `E_BAD_REQUEST` / `E_LINE_TOO_LONG`, no crash | both |
| T-H6 | Identity matrix: decoy disk receives zero CDBs and zero handles; `wl82-other-product` receives one INQUIRY then `E_IDENTITY_CHANGED`; zero or two candidates refuse; wrong loader hash refuses with no CDB at all; foreign chip key refuses after the loader with zero FD05; unknown JEDEC refuses with zero FD05 | sim |
| T-H7 | Read path: full pass = 2,048 FD05, SHA-256 equals the loaded image; partial ranges with chunk 16..512; second pass sets `verified_full_sha256`; `verify` and `mismatch_blocks` locate a flipped sector | sim |
| T-H8 | Faults: `bitflip_once`, `short_read`, `scsi_error`, `wrong_echo`, `drop_after_bytes`, `stall_ms` each give their specific error, no retry, session closed | sim |
| T-H9 | Keepalive: with the virtual clock, no gap above 1,000 ms while a session is idle, in `fc0a` and in `tur` mode; with `counts: vendor-only`, `tur` loses the session and `fc0a` keeps it; a keepalive is never issued while a read runs | sim |
| T-H10 | Suite-wide `sim.stats` invariants: `vendor_cdbs_before_identity == 0`, `flash_writes == 0`, `erases == 0`, decoys untouched | sim |
| T-H11 | `tests/protocol.rs`: spawn `fm1box-usb-sim --sim`; hello, describe, selftest, list, identify, open, read x2, verify, cancel mid-read, status, close, quit against a golden transcript; stdin EOF closes the session and exits 0; `write.begin` -> `E_WRITE_NOT_COMPILED`; request during a read -> `E_BUSY` | sim |
| T-H12 | Real binary: `--sim`, `--allow-write`, unknown argv -> exit 2; hello has `features: []`, `write_compiled: false`, the seven opcodes and exactly one loader hash; `sim.reset` -> `E_SIM_ONLY`; `selftest` ok | none |
| T-H13 | `tests/tripwire.rs`: `unsafe` only in the listed files; no opcode constant in `src/os/**`; `protocol-v1.json` equals the compiled command and error tables; `src/bin/real.rs` under `sim` is the stub | both |

Transport (implementer R):

| Id | Test |
| --- | --- |
| T-R1 | `client`: correlation, serial queue, timeouts, abort -> `cancel`; rejects oversize lines, schema violations, non-contiguous or out-of-range `data`, wrong `proto` |
| T-R2 | `protocol`: `HELPER_ERROR_CODES`, `HELPER_COMMANDS`, `HELPER_OPCODES` equal `S:native\fm1box-usb\protocol-v1.json` (read as a file; skipped with a stated reason only if the file is absent) |
| T-R3 | `supervisor` with an injected `spawn`: missing binary -> `rom_helper_missing` with the external route; hash mismatch -> `rom_helper_tampered`; hello with `write_compiled: true`, a feature, an extra opcode or a second loader hash -> `rom_helper_incompatible`; failed selftest; watchdog kill; clean-close order; spawn argv is exactly `[]` |
| T-R4 | Elevation with a fake pipe: server created before `elevate`; wrong token, wrong role, second connection and timeout are refused; binary re-hashed immediately before `elevate` |
| T-R5 | `consent`: single use, expiry, bound-instance mismatch, revoke |
| T-R6 | `transport`: `identify()` without a ticket spawns nothing (spawn spy count 0) and throws `rom_consent_required`; with a ticket the order is list, open, read, read, close; auto-close after two full reads, on idle, on error, on `maxSessionMs`; no third pass and no `verify`; received-bytes hash checked |
| T-R7 | `'writeFlash' in transport === false`; type test that `HelperRomTransport` is assignable to `RomTransport` |
| T-R8 | Tripwire: no source under `romhelper/` contains `allow-write` or `--sim` outside test files; no `permissions` array contains the literal `'flash'` (regex on the quoted literal inside `permissions:` arrays, not on the word); pure files import no `node:` module |
| T-R9 | Tools through `ToolRegistry` + `DefaultPolicy`: `device.rom.prepare` from source `agent` asks and without an approver gives `not_approved` with spawn spy count 0; a missing literal fails validation; `summarize()` contains "chip family", the loader hash prefix and "power-cycle" |
| T-R10 | With the bridge: `extractViaRom(new SimRomTransport(image))` happy path; flipped byte on pass 2 -> `read_mismatch`, nothing stored; short read; wrong identity; unknown flash part; images from `buildSyntheticFlash` and `SimulatedFm1.flashCopy()` |
| T-R11 | End to end with `fm1box-usb-sim` (injected spawn with `--sim`): `sim.load` a synthetic 1 MiB image, `HelperRomTransport` + `extractViaRom`; SHA-256 equals the source; uses `describe.skipIf(!built)` and one always-running test that **fails** when `FM1BOX_REQUIRE_HELPER=1` and the binary is absent. A skipped run is reported as skipped and is not evidence |
| T-R12 | `loader-store`: wrong size, wrong hash, oversize refused; `read` re-hashes; nothing written outside `cacheDir('rom-loader')` |
| T-R13 | `dumpmap`: classification from a profile and from the fallback table; per-unit regions redacted to hashes; `sectorDiffMap` on one flipped sector; a 0x100000 dump against a 0xFF000 `flashRaw` |
| T-R14 | `KNOWN_RELEASE_HASHES` and `STOCK_V15_SHA256` equal the text of `V:Quixotic7__MvaveFM1Unbricker\fm1_unbrick.py:116-128` when `vendor/` is present; explicit skip reason otherwise |
| T-R15 | `guidanceFor` covers every (code, OS) pair and names the external route where required |
| T-R16 | `ui.test.tsx`: the three checkboxes start unchecked on every open; the arm button is disabled until all are checked |

Capture (implementer C):

| Id | Test |
| --- | --- |
| T-C1 | `ring`: wrap, drop-new on full with overrun count, counter wrap past 2^32, non-shared fallback |
| T-C2 | `state`: full transition table; `stalled` after 500 ms; `lost` while recording finalises with `lostAtFrame`; `no_usb_audio_expected` never blocks `open` |
| T-C3 | `midifilter`: accepts every channel-voice status with correct lengths; refuses `F0 22 24 35 7F F7`, `F0 22 24 35 7D F7`, an encoded `00 59` cmd 0x21 frame, F1-F7, running status, two messages in one array, data bytes >= 0x80; realtime only with the option |
| T-C4 | `health`: DC 0.1, clip run, digital silence, dropout, identical channels, 16-bit grid true and false |
| T-C5 | `drift`, `timeline`: recover +400 ppm within tolerance from jittered anchors; a 32-frame step is reported as a discontinuity, not as drift; `context-vs-wall` carries the "not the device clock" meaning |
| T-C6 | `align`, `hil` with `SimulatedHardwareIo` (deterministic synth reference; binary-emu when `fm1_web.wasm` is present): recover lag, gain and ppm; injected dropout or clipping fails; result stamped `hil: 'simulated'`; real-device mode below `probed` cannot pass |
| T-C7 | `pairing`: label table per OS (marked unmeasured); stock identity gives `no-audio-input-expected` yet lists every input; `isFm1` null without VID:PID or probe; alias devices skipped; `detectOnset` |
| T-C8 | `web-io` with structural fakes: exact `getUserMedia` constraints; `requestMidiAccess` called with `{ sysex: false }`; `sysexEnabled: true` adds the warning; error mapping; `format_mismatch`; track end -> `lost`; incoming SysEx dropped and counted; a script containing the soft key reaches `output.send` zero times |
| T-C9 | Source scan: `.send(` appears only in `web-io.ts` inside `sendMidi`; pure files import no DOM or `node:` |
| T-C10 | `services`: `captureFromDevice` through `HardwareSession` yields a WAV and SMF that decode; SMF times align with audio onsets within the timeline residual; `durationMs` 60,001 -> `capture_too_long_for_inline`; results carry `simulated` and `validatedOnHardware: false`; ports released on `flash-progress` and reacquired on `flash-finished` |
| T-C11 | `capture.worklet` imported with a shimmed `AudioWorkletProcessor`: `process()` writes the ring and allocates nothing (allocation counted through a proxy on `Float32Array`) |

---

## 10. Blocked until hardware is attached

1. Any statement that extraction works. The helper has never opened a real FM-1; every result stays
   "not validated on hardware" until a dump from a real unit is read twice and matched.
2. Whether Windows needs elevation for the pass-through handle; whether `PathId`/`TargetId` matter; the UAC
   worker path end to end; the SetupAPI ancestor walk and the storage-property check on a real WL82 disk.
3. Linux: sg binding for the no-medium disk, `O_NONBLOCK`, the privilege actually required (`CAP_SYS_RAWIO` or
   not), and all of it on ARM64. The backend is not even compiled on this host.
4. macOS: any ROM backend.
5. Idle timeout in ROM state and loader state on Windows and Linux; whether the FC0A keepalive is needed,
   sufficient or harmful; whether the OS polling keeps the ROM state alive while the helper waits.
6. The INQUIRY product string once the loader runs; the real `GET_USB_BUFF_SIZE`; whether the loader implements
   `FLASH_CRC16`; the duration of a full double read.
7. Protocol equivalence of the two loader builds and behaviour on 0xB36014 units, before widening an allowlist.
8. Whether stock V15/V16 answers the soft key; whether a damaged boot head falls back to ROM mode at all.
9. Any ROM-mode write and any flashing evidence. Nothing may be reported as flashed.
10. Whether stock V15/V16 exposes a USB audio input; FM1 Open's descriptors and labels; real labels and VID:PID
    suffixes per OS in Electron 45.
11. Whether labels appear before `getUserMedia` on `fm1box://app`; what `track.getSettings()` reports;
    bit-transparency of the 16-bit stream.
12. How Chromium handles the +400 ppm device clock; real drift; HIL tolerances.
13. MIDI-to-audio round-trip latency per firmware and OS; what each firmware really sends by default.
14. Port sharing: whether a second `sysex:false` access is SysEx-less; whether holding the MIDI port blocks the
    audio input on macOS or other applications on Windows; telling two units apart.
15. Hardware-in-loop validation of emulator renders.
16. Shipping the helper: packaging, signing, Linux and ARM64 builds.

Observation to record once by hand (not device evidence, not an automated test): on the development machine,
whether the real helper's `list` runs unelevated and returns zero candidates and how many disks it skips.
Nothing of the kind has been run yet.

---

## 11. Change requests to other owners

Until each lands, the stated fallback applies and nothing here assumes it.

| Id | Owner | Request | Until then |
| --- | --- | --- | --- |
| CR-B1 | bridge | Export `./romhelper`, `./romhelper/node`, `./romhelper/ui` in `packages/bridge/package.json` (or re-export from `node.ts` / `ui.tsx`) | the desktop cannot import the helper wiring |
| CR-B2 | bridge | `device.extract`: add `device.write` through `permissionsFor` when `method === 'rom'` on a real target; replace "(read-only)" in the summary (`node.ts:816`) with the RAM-loader and chip-family wording; mention `device.rom.prepare` | the transport's consent ticket is the gate |
| CR-B3 | bridge | `RomTransport` gains optional `close?(): Promise<void>` and an optional abort signal; `device.extract` calls `close()` in `finally` | auto-close rules of section 4.7 |
| CR-B4 | bridge | An explicit, operator-only soft-key action for a real device: never automatic, only after an `FM-1_<digits>` identity reply, only while a consent ticket is armed, sent as one message | ROM entry is manual or external; stock units have no in-app route |
| CR-B5 | bridge | `createBackup` (`node.ts:265-285`): write to a temp file, rename, re-read and re-hash before recording | the dump is hashed in memory only |
| CR-B6 | bridge | Confirm that a `ToolFailure` thrown by the transport passes through `node.ts:825` with its code | codes may surface as a generic failure |
| CR-B7 | bridge | A "flash about to start" signal (a `device:event` before the port is opened, or the existing `onFlashState`) | capture releases its ports on the first `flash-progress` |
| CR-B8 | bridge | `device.examine` uses `classifyDump`, `redactForReport` and `sectorDiffMap` | the functions exist and are tested but unused by the tool |
| CR-T1 | twin | `export * from './hardware/index.ts'` in `index.ts`; call `registerHardwareCapture()` from the twin UI entry | no `HardwareIo` is installed; the tier stays unavailable |
| CR-T2 | twin | `twin.hardware.*` results always carry `simulated` and `validatedOnHardware: false` | the renderer service adds them |
| CR-T3 | twin | `twin.hardware.capture` accepts `{ wavPath, smfPath }` written through `twin.file.write` chunks | captures above 60 s fail with `capture_too_long_for_inline` |
| CR-D1 | desktop / PM | Ship `native/<platform>-<arch>/fm1box-usb[.exe]` + provenance through `extraResources` (outside the asar; `electron-builder.yml` has none today) | `transport` is null; `rom_transport_unavailable` |
| CR-D2 | desktop / PM | In `services.ts`: `createRomHelper(host)`, pass `transport` as `BridgeDeps.romTransport`, register its tools, dispose on quit; add the UI entries to `FEATURE_UI` | nothing is wired |
| CR-D3 | desktop / PM | Narrow the `media` grant to audio using `details.mediaTypes` / `mediaType` (`security.ts:88-92`) | camera is granted along with the microphone |
| CR-D4 | desktop / PM | macOS: `NSMicrophoneUsageDescription` and `askForMediaAccess('microphone')` | no capture on macOS |
| CR-D5 | docs owner | Correct `docs/discovery/hardware-and-toolchain.md:437` (the opcodes are in the vendor tree: `fm1_rescue.py:60-64,222-278`; `test_unbrick.py:1210-1284`) and `docs/discovery/hardware-profile.json:1111-1113,1251-1266` (USB recording is FM1 Open only; stock direction unknown) | this document supersedes those statements |
| CR-D6 | PM | Code-sign the helper | UAC shows an unknown publisher |
| CR-D7 | PM | Risk register: add "RAM loader runs on a chip-family identity before the FM-1 check" and "elevated unsigned helper in a user-writable location"; licence audit: the loader decision (Q-1) | recorded here only |
| CR-H1 | hub | Confirm that items tagged `hardware-backup` are excluded from every export | v1 never imports a dump into the library implicitly |

---

## 12. Open questions

| Id | Question |
| --- | --- |
| Q-1 | Loader licence: may FM1box ever redistribute or download `wl82loader.bin`? Three upstream projects deliberately do not (`V:Quixotic7__MvaveFM1Unbricker\README.md:451-453,462-464`; `V:hugelton__felucca-bsp\LICENSING.md:57-64`). v1 requires the operator's own file. **Blocker for usability, not for the build.** |
| Q-2 | Are the two loader builds protocol-identical for FD05 / FC0A / FC09? |
| Q-3 | Does a damaged boot head enter ROM USB mode automatically? Sources conflict; bears on RK-01. |
| Q-4 | Does stock V16 (and FM1 Open) answer the soft key? |
| Q-5 | Does Windows need elevation for `IOCTL_SCSI_PASS_THROUGH_DIRECT` on this disk? `elevation: 'try-unelevated'` exists to find out. |
| Q-6 | Linux: is `CAP_SYS_RAWIO` required for the vendor opcodes through `SG_IO`? Is a `pkexec` launch with piped stdio an acceptable later route? |
| Q-7 | Exact idle timeout and the right keepalive opcode per state on Windows and Linux. |
| Q-8 | What INQUIRY product string does the unit report once the loader runs (the unbricker has a branch for a changed product, `fm1_unbrick.py:1111-1128`)? v1 answers `E_IDENTITY_CHANGED`. |
| Q-9 | `PathId` / `TargetId` / `Lun` and the `SG_IO` header values came through a summarising fetch; re-check against a real jl-uboot-tool checkout and the OS headers. |
| Q-10 | Can flash be read through the ROM alone (READ_MEMORY at the XIP address) without a loader? No tool attempts it; not pursued. |
| Q-11 | Does the loader implement `FLASH_CRC16`, which could replace the second pass? |
| Q-12 | Will the bridge keep the `RomTransport`, `BackupRecord` and `DeviceEvent` shapes read on 2026-12-01 (the package was changing during discovery)? |
| Q-13 | Should the hardware profile schema carry the ROM USB id and INQUIRY strings instead of constants in the bridge and the helper? |
| Q-14 | Booting a matched dump in the Twin (`bootPackage(fwsc, { flashImage })`) is unproven and is not in v1. |
| Q-15 | Does stock V15/V16 expose a USB audio input, and what does it send over MIDI? |
| Q-16 | Does a second `requestMIDIAccess({ sysex: false })` on an origin that already holds SysEx access yield a SysEx-less access in Electron 45? |
| Q-17 | How does Chromium treat the +400 ppm device clock over a long recording? |
| Q-18 | Is the default DACL of a Node named-pipe server acceptable for the elevation handshake, including elevation with a different administrator account? |
| Q-19 | USB_KEY line roles conflict between sources; relevant only if a dongle route is ever documented. |

---

## Appendix A. ROM-mode write (not specified, not to be implemented)

No write protocol is specified in v1 and no write source may be added to `fm1box-usb`. Before one is ever
designed, the writable range must be re-derived and reviewed against RK-01: the two references disagree.
`fm1_rescue.py:55-56,265-267` writes sectors in `[0x4000, 0xE0000)`, which includes the stock settings store and
the Felucca-family user store at 0x93000-0xDFFFF (`fm1_unbrick.py:72-92`); the unbricker's `restore` writes only
0x4000-0x92FFF and refuses anything in 0xE9000-0xFBFFF and 0xFF000-0xFFFFF (`fm1_unbrick.py:63-69,81-83`).
Preconditions for any future work: a gate table in `gates.ts` for ROM-mode writes, a hardware validation plan, a
separate binary with its own provenance, and the `flash` permission on the only tool that can reach it.
