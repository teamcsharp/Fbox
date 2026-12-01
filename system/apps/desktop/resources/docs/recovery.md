# FM-1 recovery procedure

Operator-facing. Read this **before** the first flash. The same decision tree is in the app (Deployment workspace →
Device panel → Recovery tab, and the `device.recoveryGuide` tool), which shows the step for the state it observes.

## Validation status

**Flashing and recovery are NOT validated on hardware by FM1box as of 2026-12-01.** One FM-1 is attached to the
development machine; the operator has authorized device detection and the read-only identity query only. Nothing
has been written to it, nothing has been read from its flash, and no update-mode, erase, write or soft-key command
has been sent to it.

| What | Status |
| --- | --- |
| Device detection and identity (cmd 0x11) on the attached unit | **Real hardware, PASS** (2026-12-01): USB `1209:0001`, MIDI port "Felucca", identity `FM-1_727` (Optimist's own firmware), 3 of 3 further queries identical. Only command-0x11 frames were sent. Evidence: `system/tests/results/bridge-hardware.json` (test `system/tests/e2e/22-bridge-hardware.e2e.mjs`) |
| Update engine, gates, failure classification, recovery decision tree, backups | Validated against FM1box's **simulated device** (`system/packages/bridge`: 208 tests pass; 3 emulator cases run with `FM1BOX_EMU_LOADER=1` and pass) |
| Stage 1 of an update (identity, upgrade command, block pull, staging of the loader, "success") | Validated against **real firmware code running in the emulator** — M-VAVE stock V15 and Felucca 1.8.4 over the emulator's USB host model (re-run 2026-12-01, 3/3). Evidence: `system/packages/bridge/evidence/emu-stage1.json`. Stock V15 staged the loader at flash `0xE6020` and wrote its update record at `0xE7F00`; Felucca staged at `0xE0020`, record at `0xE4F00` — as the references describe |
| Stage 2 (the write), boot of the new firmware | **BLOCKED** — the emulator does not model the boot into the staged loader; needs an authorized flash (see the runbook at the end) |
| Reading the whole flash in mask-ROM mode (read-only ROM helper) | The TypeScript side passes against a scripted helper **and against the helper's own simulator binary** (`fm1box-usb-sim`, written independently from the same spec): a 1 MiB image is read twice and matches; the simulator counts 0 flash writes, 0 erases, 4,096 READ_FLASH commands. The real helper binary was started only for its hello, self-test and command list. **BLOCKED on hardware**: never run against a real unit; needs the operator's approval, a packaged helper and the operator's own RAM loader |
| Writing in mask-ROM mode | **Not done by FM1box at all** — only with the external tool below |
| The external unbricker tool, USB_KEY dongles | Not run by FM1box. Their own authors report hardware tests (cited below) |

Everything below that is not marked as FM1box-validated comes from the cited community and vendor sources.

## What FM1box does and does not do

FM1box talks to the device over **USB-MIDI SysEx only** (Web MIDI in the app window). It can:

- identify the device (identity query; FM1 Open capability block), and tell app / update loader apart;
- run the two-stage update (the device pulls the package; FM1box only answers) — one attempt per approval, never retried;
- re-install a package while the **update loader** (`ota-…`) answers;
- refuse: wrong hardware, invalid package, over-budget build, missing / stale / corrupt backup, protected regions.

FM1box **cannot**:

- **read the flash over MIDI.** The update protocol of stock firmware, FM1 Open and the Felucca family has no
  read-back (`WebUpdate.js:339-375,437-438`; `AL-255 11-ota-protocol.md` command map). A "backup" made in the app is
  a verified package of the firmware, not a copy of your unit. **User patches, projects, samples and settings are
  not in it.** m-bootloader's MIDI mode does offer raw reads (`0x23`), but its command layout is not available to
  FM1box and `0x23` is one bit away from stock firmware's unchecked sector erase `0x21`, so FM1box does not send it;
- **do mask-ROM recovery by itself.** Mask-ROM mode is a USB mass-storage device driven with vendor SCSI commands.
  Chromium's WebUSB refuses mass-storage interfaces, Web MIDI does not see the device, and the app loads no native
  Node modules. FM1box has an optional, **read-only** native ROM helper (`fm1box-usb`): when it is packaged, it can
  READ the whole flash (`device.rom.prepare`, then `device.extract`) — see "Reading the whole flash" below. It has
  no write command by construction, so **restoring in mask-ROM mode is always done by you with the external tool
  below**. Without the helper, `device.extract` answers `rom_transport_unavailable`;
- hear or see the unit. "Verified" in the app means "the device answered with the expected identity", never
  "sound and controls work".

## Prerequisites — prepare these before flashing

1. A **direct USB data cable** to a port on the computer (no hub), and a **charged battery**. An update cut off by a
   flat battery can leave a unit with no USB at all (`MvaveFM1Unbricker` README; fm1-dev wiki
   `Update-Protocol-and-Installers.md:146-148`).
2. A **verified backup** registered in the app (Backups tab): the package of the firmware that is on the device now.
   If you can, also make a full 1 MiB flash image in mask-ROM mode (below) while the unit still works — it is the
   only copy that contains your patches and the unit's own data. Label it; units cannot be told apart over MIDI.
3. M-VAVE's **stock V15 package** `FM-1_015.fwsc`, SHA-256
   `db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a` (kept in M-VAVE's FM1 Open repository under
   `sdk/firmware/`). M-VAVE's download page now serves V16.
4. The external tool **MvaveFM1Unbricker 1.4.0** (MIT, `github.com/Quixotic7/MvaveFM1Unbricker`) set up and tested
   with its `info` command *before* you need it: Python 3.9+, an administrator shell on Windows 10/11 (root on
   Linux with the `sg` driver; root on macOS 11+), internet once for its `setup` (it fetches `jl-uboot-tool` at a
   pinned commit and checks the loader blob's hash). No Zadig / WinUSB driver.
5. Know how **your** firmware enters download mode: stock V15 and Felucca answer the soft key
   `F0 22 24 35 7D F7` (the unbricker's `softkey` command sends it); Felucca-family firmware also has OCT− + OCT+
   held for 5 s; fm1-base firmware has REC held at power-on. Stock firmware has no button combination.

The app's gate "Recovery path is available" stays *unknown* — and flashing stays blocked — until you confirm
items 3–5.

## First: which state is the device in?

Press **Scan** in the Device panel (or run `device.identify`). Then:

| You see | State | Go to |
| --- | --- | --- |
| A firmware identity (`FM-1_015`, `FM-1_8000014`, `FM-1_918` …), as expected | firmware runs | [A](#a-the-firmware-runs) |
| A firmware identity you did not expect, or "unknown" family | wrong / unexpected firmware | [B](#b-a-firmware-answers-but-not-the-expected-one) |
| An identity starting with `ota-` | update loader | [C](#c-the-app-does-not-boot-but-the-update-loader-answers) |
| A MIDI port, but no answer | port silent | [D](#d-a-midi-port-is-there-but-nothing-answers) |
| No MIDI port; the OS shows a USB disk `WL82 UBOOT1.00` (USB `4C4A:8057`) | mask-ROM mode | [E](#e-mask-rom-download-mode-usb-4c4a8057) |
| Nothing on USB at all | nothing on USB | [F](#f-nothing-answers-and-nothing-appears-on-usb) |
| Another product (`SMK-37 …`) | wrong product | [G](#g-another-product-answers) |
| An FM-1 that reports an unknown flash id | different flash part | [H](#h-a-different-flash-part) |

After a failed flash the app names the likely state and the first thing to check; it never tries again by itself.

---

## A. The firmware runs

Nothing to recover. Run **Verify boot**, then check sound, keys, encoders and display on the unit. Register a
backup of what is installed now before the next flash — a backup older than the last successful flash is refused.

## B. A firmware answers, but not the expected one

The unit starts and talks MIDI, so its own updater probably works.

- **FM1 Open is installed.** It only accepts a package it was *armed* for (`WebUpdate.js:419-426`). FM1box arms it
  for FM1 Open builds (needs the build id from the SDK build) and for the hash-pinned stock V15 package. Anything
  else: return to stock V15 first.
- **A community firmware is installed** (Felucca family and others). Installing one custom firmware straight over
  another has bricked units (wiki `Update-Protocol-and-Installers.md:285-290`). FM1box allows an update within the
  same firmware line and a return to stock; for anything else go to stock first — with that firmware's own
  installer if FM1box's gates refuse.
- **Unknown family.** FM1box does not flash: it cannot tell how that updater treats a package. Use the firmware's
  own installer to return to stock.

Back on stock, garbled presets are expected after a community firmware: stock menu *System → Reset Patches*.
Going from V16 back to V15 leaves wrong presets and pitch unless you restore your own flash image
(wiki `Recovery.md:517-525`).

## C. The app does not boot, but the update loader answers

Typical after an interrupted flash: the device answers `ota-FM-1_015` (M-VAVE's loader) or `ota-FM-1_900`
(Felucca-family loaders; also m-bootloader's MIDI mode). The update record is still on the device, so the
bootloader starts the loader instead of the app. **This is the recoverable case and FM1box handles it.**

1. Keep the unit powered and connected. **Do not power-cycle it twice in a row**: with some loaders a second
   arrival in update mode without a normal boot in between drops into the ROM's USB boot (TransitFM1 README).
2. Device panel → Flash: select the **same package** whose installation was interrupted, run the checks. The
   target gate passes when the loader identity belongs to that package.
3. Flash (new approval). The engine starts directly at the write stage; Felucca-family loaders skip sectors that are
   already correct.
4. Verify boot.

If the original package is gone, restore the verified backup package (Backups → Restore) — it must carry the same
loader family. If the loader stops answering go to [D](#d-a-midi-port-is-there-but-nothing-answers); if a
`WL82 UBOOT1.00` disk appears go to [E](#e-mask-rom-download-mode-usb-4c4a8057).

FM1box-validated in simulation: power loss and cable pull during the write stage → loader answers → same package
resumes and completes. Not validated on hardware.

## D. A MIDI port is there, but nothing answers

1. Close other MIDI software and browser tabs using MIDI; unplug other MIDI devices; direct port, data cable.
2. Power-cycle the unit **once**, scan again.
3. Felucca-family firmware enters a safe mode (USB on, no audio) after two failed starts — scan again after it
   restarted.
4. Still silent: Felucca family — hold OCT− and OCT+ for 5 s; fm1-base firmware — hold REC at power-on. Both enter
   mask-ROM download mode → [E](#e-mask-rom-download-mode-usb-4c4a8057).

FM1box never sends SysEx to a port it cannot identify.

## E. Mask-ROM download mode (USB `4C4A:8057`)

The chip's built-in download mode: a USB disk `WL82 UBOOT1.00`. An update cannot erase it. **FM1box cannot write
in this mode; this step is done with the external tool, by you.** (With the read-only ROM helper installed, FM1box
can *read* the flash here — prepare first, see "Reading the whole flash" below.)

1. Do not let the OS format or "repair" the disk. On macOS the disk disappears after a few seconds unless a tool
   claims it; the unbricker's flash work is not supported on macOS.
2. Run the tool right away — a download-mode session lasted about one tool run in a reported case:
   `python fm1_unbrick.py restore FM-1_015.fwsc`
   What it does (`MvaveFM1Unbricker/README.md:78-101`): checks the package, finds exactly one `WL82 UBOOT1.00`
   disk, starts its RAM loader, requires chip key `0x980F` and flash id `0x856014` or `0xB36014`, **reads the whole
   flash twice and saves it**, asks you to type `WRITE`, rewrites only `0x4000–0x92FFF`, reads it back.
3. **Keep the `backups/` folder it wrote.** It is the only copy of this unit's patches and per-unit data. You can
   register that 1 MiB file in FM1box (Backups → Add) and examine it (`device.examine`).
4. `restore` never writes the boot head. If the tool reports a boot head that matches no known bootloader, and
   only then, use `full-restore` (rewrites every differing sector, boot head last). `full-restore --image` writes
   back your own full image. Never write another unit's image: areas above `0x93000` hold per-unit data.
5. Power-cycle; scan in FM1box; continue at [A](#a-the-firmware-runs).

Regions the tool never writes: `0xE9000–0xFBFFF` (Bluetooth data, factory voices) and `0xFF000–0xFFFFF`
(`key_mac`) (`fm1_unbrick.py:82-83,625-637`).

## F. Nothing answers and nothing appears on USB

1. Another cable (data, not charge-only), a direct port, 30 minutes of charging.
2. Look in the OS device list for USB `4C4A:8057` / a disk `WL82 UBOOT1.00` → [E](#e-mask-rom-download-mode-usb-4c4a8057).
3. Without tools (unbricker README): leave the unit on for two minutes (Felucca-family watchdog and boot-loop guard
   enter ROM boot after two failed boots); or hold OCT− and OCT+ at power-on for 10 s; or do three quick restarts
   (on 10 s, off).
4. If nothing ever appears, the mask ROM can still be forced into download mode with the **USB_KEY** signal on the
   USB data lines: an FM-1 Transporter (Seeed XIAO RP2040; three wires D+, D−, GND, **never VBUS**), or a second
   working unit with M-Unbricker (wiki `Recovery.md:426-442,480-492`). This is hardware work outside FM1box; it then
   continues at [E](#e-mask-rom-download-mode-usb-4c4a8057).

FM1box cannot help in this state beyond confirming that no port is visible.

## G. Another product answers

FM1box refuses to flash anything that does not identify as `FM-1` (for example an SMK-37, which uses the same chip
and protocol but another flash layout and per-unit calibration areas). Disconnect it and connect only the FM-1.

## H. A different flash part

Two 1 MiB parts are known: `0x856014` (Puya P25Q80, units up to 2026) and `0xB36014` (UC25HQ80, units since about
autumn 2026). Stock firmware and FM1 Open do not report the part over MIDI; felucca-bsp based firmware does.

- `0xB36014` reported: supported, but use **current** recovery tools — older ones know only `0x856014`. Firmware
  that does not know this part keeps saves in RAM and starts no update at all (installers stop "after 0
  requests"; Felucca ≤ 1.8.1, fm1-base before 2026-11-05). Way out: the firmware's download-mode key, restore
  stock with a current external tool, then install a fixed version (wiki `Recovery.md:465-478`).
- Any other id: FM1box refuses to flash. Do not assume size or layout; report the id.

---

## What a flash overwrites

The package's own update loader decides, not FM1box:

| Loader in the package | Writes | FM1box mode needed |
| --- | --- | --- |
| Felucca-family (marked `FELUCCA-LOADER-1`) | app area from `0x4000` only; never the boot head (`ldr_core.c:20-23`) | app-only |
| M-VAVE vendor loader (every official stock and FM1 Open package) | reported to rewrite the **boot head** too (m-bootloader v3.0 release notes; not verified by FM1box) | **full restore** — operator only, typed phrase `OVERWRITE BOOT HEAD ON <identity>`; the agent can never start it |
| unknown | assumed to write everything | full restore |

A power loss while the boot head is being written leaves only mask-ROM recovery ([E](#e-mask-rom-download-mode-usb-4c4a8057)).
User storage (FM1 Open: `0x7C000–0xFEFFF`; stock: settings and voices above `0x93000`) is not preserved across
firmware families.

## Never

- Never power-cycle repeatedly while the unit is in update mode.
- Never write the boot head (`0x0000–0x3FFF`) except with a tool made for it.
- Never write another unit's flash image.
- Never connect VBUS from a dongle.
- Never send SysEx commands from data: stock firmware's `0x21` erases a flash sector without any check.

## Evidence FM1box keeps

Every flash attempt — also a refused or failed one — writes a JSON file under the app cache,
`flash-evidence/hardware/` (simulated rehearsals: `flash-evidence/simulated/`, marked `"SIMULATION": true`): the
gate table, device identity before and after, package hash, every protocol step, the failure classification and
`automaticRetries: 0`. Backups and extracted images are under `backups/` in the app cache and are never part of a
project or an export.

## Reading the whole flash (mask-ROM, read-only)

The only way to copy *your unit* — boot head, firmware, patches, per-unit data — is to read the 1 MiB flash in
mask-ROM download mode. FM1box can do this with its optional read-only helper; otherwise use the external
unbricker's `backup` command and register the file (Backups → Add). Not validated on hardware.

What it requires of you, in this order (all prompts come **before** the unit is in download mode, because the chip
leaves that mode after a few idle seconds):

1. **The helper must be packaged** with this build (`device.rom.status` says so). Without it: external route.
2. **Your own copy of JieLi's RAM loader** `wl82loader.bin` — exactly 24,064 bytes, SHA-256
   `d41da6126760c9d66660bcc0cac8d27d221806c5e369a8036921efe68dca5376` (the build both reference tools pin). FM1box
   never ships or downloads it. Install it once: Device panel → Backups → *Read full flash (mask-ROM)…*, or
   `device.rom.loader.install`.
3. **Three confirmations, unchecked every time:** FM1box uploads and runs that loader in the device's RAM (flash is
   not written); the check "USB 4C4A:8057, WL82 UBOOT1.00" identifies the JieLi **chip family, not the FM-1** — the
   loader runs before the FM-1 chip key (0x980F) can be checked, so only your FM-1 may be attached; the unit stays
   in download mode until you power-cycle it.
4. **Elevation (Windows):** a UAC prompt for the helper (unsigned) appears when you arm. Linux: the helper must be
   privileged by hand (root, or `CAP_SYS_RAWIO` plus access to the sg node); FM1box never runs sudo. macOS: not
   supported — external route.
5. **Arm** (`device.rom.prepare`): a single-use consent for 30–300 s (default 120 s).
6. **Put the unit into download mode yourself** within that time: stock V15 and Felucca answer the unbricker's
   `softkey`; Felucca-family firmware: OCT− + OCT+ held 5 s; fm1-base: REC at power-on. FM1box sends no soft key.
   If Windows offers to format the disk: **Cancel**.
7. **Read** (`device.extract`): the helper requires exactly one such disk, uploads the loader, requires chip key
   0x980F and flash id 0x856014 or 0xB36014, reads the whole flash twice and compares; the image goes to the
   backups in the app cache (never a project), and results carry hashes only.
8. **Power-cycle the unit.** Then `device.examine` matches the image against known releases (app-area SHA-256,
   else a labelled similarity); per-unit regions (Bluetooth data, `key_mac`) are shown as hashes only.

## Sources

`vendor/upstream/` (read-only references): `m-vave__fm1_open/sdk/WebUpdate.js`;
`AL-255__FM-1-RE/docs/io/11-ota-protocol.md`; `fm1-dev__wiki/docs/` (`Recovery.md`,
`Update-Protocol-and-Installers.md`, `Boot-Chain-and-Bootloaders.md`, `MIDI-and-USB.md`);
`Quixotic7__MvaveFM1Unbricker/` (`README.md`, `fm1_unbrick.py`); `hugelton__felucca-bsp/chip/ota.c`,
`loader/ldr_core.c`; `joakimeriksson__fm1-emu/docs/stock-firmware.md`. Discovery reports:
`docs/discovery/hardware-and-toolchain.md` §1.6–1.7, §3; `docs/discovery/firmware-sources.md` §4.

---

## First real flash — runbook

**Prepared 2026-12-01. Not run.** The operator has approved flashing the attached unit *in principle*, only after the
safety gates have passed adversarial review and the PM has shown the operator the review results. Until then no
update-mode, erase, write or soft-key command is sent to the unit — not by tests, not by hand.

### 0. What the attached unit is (real evidence, 2026-12-01)

| | Operator's statement | Observed by FM1box (`system/tests/results/bridge-hardware.json`) |
| --- | --- | --- |
| USB id | `4C4A:C755` (stock firmware) | `1209:0001`, product "Felucca" (felucca-bsp USB id) |
| MIDI port | "FM-1 Midi" | "Felucca" |
| Identity (cmd 0x11) | — | `FM-1_727` = Optimist's own firmware (wiki `Update-Protocol-and-Installers.md:188`); family **unknown** to FM1box; the full-identity query (body 01) was not answered; the unit streams MIDI clock |

**Resolve this mismatch first** (another unit? firmware changed since?). Consequences for "re-flash official stock
firmware matching the identity", computed with FM1box's own gates and the real `FM-1_015.fwsc`:

1. **The unit as attached cannot be flashed by FM1box.** `FM-1_727` is not a stock identity and no official package
   matches it; for any package the target gate is `unknown` ("not in the reference table … return to stock firmware
   with its own installer first"), and `unknown` refuses.
2. **Re-flashing the same stock version is refused** even on a stock unit: target gate `fail` — M-VAVE firmware
   refuses a package it considers a repeat of the installed one (AL-255 `11-ota-protocol.md`, "Known open items").
3. **Every official M-VAVE package needs FULL-RESTORE mode**: its vendor loader is reported to rewrite the boot head
   (`0x0000–0x3FFF`), so app-only mode refuses with `protected_region`. Full restore is operator-only and needs the
   typed phrase `OVERWRITE BOOT HEAD ON <identity>`. A power loss while the boot head is written leaves only
   mask-ROM recovery (section E).

### 1. Decision for the PM and the operator (FM1box does not choose)

- **A — official stock, as intended.** Return the unit to stock with Optimist's own installer (outside FM1box; FM1box
  has not evaluated it). Then the first FM1box flash is the *other* official stock version over the installed one
  (V15 → V16, `FM-1_016.fwsc`, SHA-256 `d017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5` as published
  by M-Flasher, `fm1_unbrick.py:125`), in full-restore mode. Note: V16 → V15 later leaves wrong presets and pitch
  unless your own flash image is restored (section B).
- **B — lowest risk.** A first flash that never writes the boot head: a Felucca-loader package updating a recognised
  Felucca-family firmware within its own line (app-only mode). Requires the unit to answer a recognised
  Felucca-family identity first.
- **Not an option:** overriding the target gate for Optimist. Its updater's handling of foreign packages is not in
  the vendored sources; adding it needs evidence and a change to the identity table, reviewed like any gate change.

**Strongly recommended before any boot-head-rewriting flash:** a full mask-ROM dump ("Reading the whole flash"),
which needs the operator's separate approval (decision (c)), a packaged helper and the operator's own RAM loader.

### 2. Steps (option A, once the unit answers `FM-1_015`)

| # | Action | Tool | Pass condition / evidence |
| --- | --- | --- | --- |
| 1 | Rehearse the same flow on the simulated device, including a fault (Device → *Rehearse with simulated device*; Flash tab; inject "Unplug in write stage"; follow the recovery step) | `device.simulate.*` | evidence files under `flash-evidence/simulated/`, marked `"SIMULATION": true` |
| 2 | Prerequisites of this document done: direct port, data cable, charged battery, unbricker set up and `info` tested, `FM-1_015.fwsc` (SHA-256 `db1642b2…edb8a`) at hand | — | operator |
| 3 | Scan | `device.identify` | `FM-1_015`, stock, `app`, confidence high; the wire log shows identity queries only |
| 4 | Register the backup | `device.backup` with `FM-1_015.fwsc` | reference package, hash-verified, same identity as the device (it does **not** contain patches or settings) |
| 5 | Pre-flight with `FM-1_016.fwsc`, expected SHA-256 above, origin "Official / community release", mode FULL RESTORE, phrase `OVERWRITE BOOT HEAD ON FM-1_015`, both acknowledgements | `device.preflight` | all 13 blocking gates `pass`: device identified, hardware FM-1, package valid (CRCs), package hash, chip AC791N, target (stock accepts a well-formed FM-1 package), layout fits, protected regions (full restore confirmed — states the boot head WILL be rewritten), budget not applicable, connection stable (5/5 identical), known-good backup (re-read now), recovery path (A and B named), power (confirmed) |
| 6 | Flash | `device.flash` | the approval dialog shows the summary (device identity, package name, identity, size, SHA-256, what is overwritten and not preserved) and requires typing `FLASH`. Every gate is re-run immediately before writing. One attempt; no retry |
| 7 | Read the result | — | `flashedAndReidentified`, stages verify/write, `automaticRetries: 0`, evidence file `flash-evidence/hardware/<time>-device-flash-<callId>.json` (gate table, identity before and after, package hash, every protocol step, failure classification) |
| 8 | Verify boot, then check sound, keys, encoders and display yourself | `device.verifyBoot` | answers `FM-1_016`, `app`, 3/3 stable; FM1box cannot hear or see the unit |
| 9 | On any failure | `device.recoveryGuide` | the result names the likely device state and the next step; section C (loader answers: same package again, new approval) or E (mask-ROM: external tool). Never power-cycle repeatedly |

### 3. Shown to the operator before step 6

The adversarial review of the gates (pending), `system/tests/results/bridge-hardware.json`, the rehearsal evidence
from step 1, `system/packages/bridge/evidence/emu-stage1.json` (stage 1 against real firmware code in the
emulator), the gate table of step 5, and the exact approval text of step 6.

### 4. Stop at once if

The identity differs from the one approved; any blocking gate is not `pass`; a second MIDI device answers the
identity query; the battery or cable is in doubt; the unbricker is not ready. FM1box refuses in each case on its own,
but the operator should not ask again until the cause is fixed.