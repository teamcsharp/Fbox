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
| Device detection and identity (cmd 0x11) on the attached unit | **Real hardware, PASS** (re-run 2026-12-01 18:10 UTC): USB `1209:0001`, MIDI port "Felucca", identity `FM-1_727` = **Skiff 2.7** (a Felucca fork; `FM-1_7XY` = Skiff X.Y, skiff `BUILDING.md:46`; Skiff keeps the USB name "Felucca", skiff `README.md:137`), 3 of 3 further queries identical. Only command-0x11 frames were sent (plain and one-byte full form). Evidence: `system/tests/results/bridge-hardware.json` (test `system/tests/e2e/22-bridge-hardware.e2e.mjs`), which also records the plan below (computed, nothing sent) |
| Cross-firmware path planner (OP-14), update engine, gates, failure classification, recovery decision tree, backups | Validated against FM1box's **simulated device**, which now models stock, FM1 Open, Felucca 1.7+ ("bootable head"), Skiff / Felucca < 1.7 ("equal head") and a firmware with an undocumented updater, and the transitions between them (`system/packages/bridge`: 270 tests pass, 6 emulator cases run with `FM1BOX_EMU_LOADER=1` and pass) |
| Stage 1 of an update (identity, upgrade command, block pull, staging of the loader, "success") | Validated against **real firmware code running in the emulator** (re-run 2026-12-01, 6/6): stock V15 → Felucca 1.8.4, Felucca → SLOOP 2.8.5, Felucca → stock V15, stock V15 → Skiff 2.7.2, Skiff 2.7.2 → Skiff 2.7.2 all completed stage 1 and staged the loader; **real Skiff 2.7.2 code refused stock V16 after 4 requests, inside the boot-head reads, and wrote nothing** — the refusal path of the runbook below (in the emulator the unit's head is the Skiff package's, so neither stock version can match there). Evidence: `system/packages/bridge/evidence/emu-stage1.json`. Stock V15 staged at flash `0xE6020`, record `0xE7F00`; Felucca and Skiff staged at `0xE0020`, record `0xE4F00` — as the references describe |
| Stage 2 (the write), boot of the new firmware | **BLOCKED** — the emulator does not model the boot into the staged loader; needs an authorized flash (see the runbook at the end) |
| Reading the whole flash in mask-ROM mode (read-only ROM helper) | The TypeScript side passes against a scripted helper **and against the helper's own simulator binary** (`fm1box-usb-sim`, written independently from the same spec): a 1 MiB image is read twice and matches; the simulator counts 0 flash writes, 0 erases, 4,096 READ_FLASH commands. The real helper binary was started only for its hello, self-test and command list. **BLOCKED on hardware**: never run against a real unit; needs the operator's approval, a packaged helper and the operator's own RAM loader |
| Writing in mask-ROM mode | **Not done by FM1box at all** — only with the external tool below |
| The external unbricker tool, USB_KEY dongles | Not run by FM1box. Their own authors report hardware tests (cited below) |

Everything below that is not marked as FM1box-validated comes from the cited community and vendor sources.

## What FM1box does and does not do

FM1box talks to the device over **USB-MIDI SysEx only** (Web MIDI in the app window). It can:

- identify the device (identity query; FM1 Open capability block), and tell app / update loader apart;
- **plan a route from whatever firmware runs on the unit to any FM-1 package** (stock ↔ FM1 Open ↔ Felucca family ↔
  other), see [Switching firmware](#switching-firmware--the-transition-matrix): which updater decides, the steps, the risk
  class (app area only / boot-head rewrite), what you do by hand, and the recovery path of that route — or a precise
  reason and the next action when no documented path exists;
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
2. A **verified backup** registered in the app (Backups tab): the package of the firmware that is on the device now —
   or, when you have none, tick "I understand there is no read-back over MIDI" (the gate then passes and says so).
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

The unit starts and talks MIDI, so its own updater works. Pick the firmware you want (Device → Flash → *Any firmware*,
or *Go back to stock*) and read the plan: the [transition matrix](#switching-firmware--the-transition-matrix) says which
route the firmware on the unit accepts. In short: FM1 Open takes only its armed builds and the pinned stock V15 (anything
else goes through V15 first); Felucca-family firmware takes stock if the boot head matches; a firmware whose updater is
not documented gets the hub's generic route only after you acknowledge it.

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

## Switching firmware — the transition matrix

**What decides a route.** No host chooses what a unit accepts. Every FM-1 firmware that installs over USB-MIDI runs
"step 1" itself: after the upgrade command the *running* firmware pulls the package header and its update loader,
checks what it cares about, stages the package's own loader and restarts into it; that loader writes (wiki
`Update-Protocol-and-Installers.md:41-55`). Nothing is committed before the host answers "success" (felucca-bsp
`chip/ota.c:19-20`, skiff `ota.c:12-21`), so **a refusal in step 1 writes nothing**. A route therefore depends on the
updater of the running firmware and on the loader the package carries — not on the package's family. thefirmwarehub.com's
installer works the same way: it sends the upgrade command to any FM-1 and lets the running firmware decide (its page
script is Felucca's `fm1ota.js`, `docs/discovery/firmware-hub.md` §2; the hub asks tools not to read its pages, so the
page was not fetched again for this). FM1box does the same, but plans first and refuses only where no path is documented.

Entry into the loader is always the upgrade SysEx `F0 22 24 35 7F F7` from the running firmware (FM1 Open: after
arming with `0x31`/`0x32`). No button combination is needed for any route below; buttons and the soft key `…7D F7`
lead to **mask-ROM mode**, which is the recovery path, not a flash path.

| Unit runs (updater) | → stock V15 / V16 (M-VAVE loader, writes the boot head) | → FM1 Open (M-VAVE loader) | → Felucca family (Felucca loader, app area only) | → other (unknown loader) |
| --- | --- | --- | --- | --- |
| **stock V8–V16** — takes any well-formed FM-1 package (wiki `:78-82`) | direct, full restore. **A repeat of the installed version is refused** (AL-255 `11-ota-protocol.md`; wiki `:105-107`): FM1box plans two flashes — a Felucca-family firmware, then the stock package again — or the unbricker `restore` in mask-ROM mode. V16 → V15 garbles presets and pitch (wiki `Recovery.md:182-188`) | direct, full restore (FM1 Open's own "force" route, `WebUpdate.js:296-301`) | direct, app area only — the usual hub install | direct, full restore assumed, **route acknowledgement** |
| **FM1 Open** — only armed builds and the pinned V15 (`WebUpdate.js:140,290-317,419-426`) | V15 (SHA-256 `db1642b2…`): direct, armed with that hash, full restore. V16: **via V15** | armed with the build id, full restore; the same build = nothing to do | **via V15** (two flashes) | **via V15** |
| **Felucca ≥ 1.7** (`FM-1_917`–`919`) — own loader, or any writer whose boot area the FM-1 boots (felucca-bsp `ota.c:394-411`) | direct, full restore | direct, full restore (Felucca#296) | same line: direct; another line: direct with **route acknowledgement** (custom over custom has bricked units, wiki `:285-290`; the plan offers "via V15" as the alternative) | direct, full restore assumed, acknowledgement |
| **Skiff** (`FM-1_7XY` on port "Felucca") and **Felucca < 1.7** — M-VAVE's loader only with a boot head **equal** to the unit's own; Skiff also only flash.bin `0x93000` (V15) / `0xA9000` (V16) (skiff `ota.c:446-475`) | direct, full restore — **only the stock version whose bootloader is on the unit** ("ran V16 before Skiff → V16, only ever V15 → V15", skiff `README.md:114-117`); the other one is refused with -5 inside the head reads, nothing written, and FM1box says which to use instead. m-bootloader on the unit: both refused — restore the stock bootloader with M-Flasher first | FM1 Open V14 (`0x73000`): **via V15** (Skiff refuses the size with -15) | Skiff → Skiff: direct; → Felucca or another line with flash.bin `0x93000`: direct + acknowledgement; bigger app areas: via V15 | **via V15** (refused with -7) |
| **other Felucca-family lines** (SLOOP `900`, `92x`–`99x`) — head rule not in the sources | direct, full restore; may refuse if the head differs (then the other version) | direct, may refuse | same line direct; other line + acknowledgement | direct + acknowledgement |
| **firmware with an undocumented updater** (Optimist, Baud Girl, Lunar, rescue builds, `FM-1_7XY` without the "Felucca" port …) | direct with **route acknowledgement**: the hub-style generic route; the documented way back is that firmware's own installer | same | same | same |
| **update loader** (`ota-…`) | only the package whose loader it is (resume, section C) | same | same | same |
| **mask-ROM** / nothing on USB | no MIDI path: external unbricker `restore` (it picks V15 or V16 by the unit's boot head), then plan from stock | — | — | — |

Risk classes the plan shows: **app area only** (Felucca-family loader; the boot head is never written; a cut leaves the
loader reachable) or **boot-head rewrite / full restore** (M-VAVE's loader, every official and FM1 Open package; typed
phrase `OVERWRITE BOOT HEAD ON <identity>`, operator only; a power loss while `0x0000–0x3FFF` is written leaves only
mask-ROM recovery). Every other gate stays as before: package integrity, hash, chip, layout, budget for FM1box builds,
stable connection, verified backup **or** the "no read-back over MIDI" acknowledgement, recovery path, power, the typed
`FLASH` approval per flash, and no automatic retry. Routes "via V15" are two separate flashes with two approvals; the plan
offers the V15 package from the library for the first one.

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
`loader/ldr_core.c`; `joakimeriksson__fm1-emu/docs/stock-firmware.md`; `illuminus5__skiff/` (`README.md`, `BUILDING.md`,
`firmware/src/ota.c`, `web/fm1ota.js`); `Quixotic7__RemoteFM1/web/installer/` (`installer.js`, `fm1ota.js`). Discovery reports:
`docs/discovery/hardware-and-toolchain.md` §1.6–1.7, §3; `docs/discovery/firmware-sources.md` §4.

---

## First real flash — runbook

**Prepared 2026-12-01 (rewritten for OP-14). Not run.** The operator chose to **go back to stock first**. The flash is
run by the PM with the operator present. Until then nothing but the identity query is sent to the unit — not by tests,
not by hand.

### 0. What the attached unit is (real evidence, 2026-12-01)

| | Observed by FM1box (`system/tests/results/bridge-hardware.json`) |
| --- | --- |
| USB id | `1209:0001`, product "Felucca" (felucca-bsp USB id, kept by Skiff) |
| Identity (cmd 0x11) | `FM-1_727` on port "Felucca" = **Skiff 2.7** (Felucca fork; skiff `BUILDING.md:46`, `README.md:137`). The range `FM-1_7XY` is also Optimist's (wiki `Update-Protocol-and-Installers.md:188`); the port name decides. The unit streams MIDI clock |
| Updater | Skiff's: M-VAVE's loader only with a boot head equal to the unit's own; flash.bin `0x93000` (V15) or `0xA9000` (V16) (skiff `firmware/src/ota.c:446-475`) |
| Which stock version it takes | **Unknown over MIDI**: the one the unit ran before Skiff. FM1box cannot read the boot head without mask-ROM mode |

### 1. The plan the app produces: Skiff 2.7 → stock V16 (`FM-1.fwsc`, SHA-256 `d017fb65…b2b61d5`)

Computed from the real identity and the real V16 package (recorded by test 22 as `planToStockV16`; nothing was sent):

- **Route** `felucca-equal-head->stock`, **direct**, engine entry `legacy`, expected loader `ota-FM-1_015` (M-VAVE's
  loader; Skiff writes that identity into the update record, skiff `ota.c:53`).
- **Risk**: boot-head rewrite → **FULL RESTORE**, phrase `OVERWRITE BOOT HEAD ON FM-1_727`. The loader writes
  `0x00000–0xA8FFF`. Skiff has already checked that the head it brings equals the one on the unit, so the bootloader's
  bytes do not change — but they are written, and a power loss in that moment leaves only mask-ROM recovery.
- **Steps**: (1) FM1box identifies `FM-1_727` (0x11, full form) and makes 5 identical round trips; (2) FM1box sends the
  upgrade command; Skiff pulls the header, the loader and the 16 KiB head (32 reads), stages M-VAVE's loader at `0xE0000`,
  asks "success", writes the update record at `0xE4F00`, restarts; (3) the unit comes back as `ota-FM-1_015` (USB
  `4D4A:4155`); (4) FM1box answers the loader's reads, it writes flash.bin; (5) it verifies and clears the record;
  (6) reboot; (7) FM1box requires the identity `FM-1_016`, then Verify boot.
- **May refuse (nothing written)**: the head differs → -5 after 4–35 requests (the real Skiff code did exactly this in
  the emulator, after 4 requests). FM1box then reports "the unit's bootloader is the other stock version's: plan
  `FM-1_015.fwsc` (V15)". If V15 is refused too, m-bootloader is on the unit: M-Flasher first (skiff `README.md:119-122`).
- **Lost**: Skiff's songs, patterns and samples (save them in the Skiff Editor: `Skiff-backup-DATE.json`); back on stock,
  System > Reset Patches if presets look garbled; pair Bluetooth again. On the V15 way, Skiff ≥ 2.7.1 writes V15's USR
  image over its pattern pool **before** "success" (skiff `ota.c:13-17`) — back up first in any case.
- **Recovery on this route**: cut in stage 1 → nothing changed; cut in stage 2 after the head → the unit stays in
  `ota-FM-1_015`: flash the same package again (section C); cut while the head is written or the loader never returns →
  hold **OCT− and OCT+ for 5 s** only works while Skiff still runs; otherwise mask-ROM by itself / USB_KEY → unbricker
  `restore` with V15 or V16 (sections E, F).

### 2. Steps for the PM with the operator present

| # | Who | Action | Pass condition / evidence |
| --- | --- | --- | --- |
| 1 | PM | Rehearse: Device → Rehearse as **Skiff (like the attached unit)** → Flash → *Go back to stock* (simulator's `x-stock-v16`); see the refusal and its interpretation, then `x-stock-v15`; inject "Unplug in write stage" once and follow the recovery step | evidence under `flash-evidence/simulated/`, `"SIMULATION": true` |
| 2 | operator | Save Skiff's music in the Skiff Editor; charge the battery; direct USB port, data cable; close other MIDI programs | — |
| 3 | operator | Prerequisites of this document: unbricker set up and `info` tested; `FM-1.fwsc` (V16, `d017fb65…`) **and** `FM-1_015.fwsc` (V15, `db1642b2…`) in the hub library | both listed in Device → Flash → *Any firmware* |
| 4 | PM | Scan | `FM-1_727`, Skiff 2.7, `app`, confidence high; the wire log shows identity queries only |
| 5 | PM | Backup: register `skiff-2.7.2.fwsc` (SHA-256 `0702ba67…241c6c6e`) for the unit, or tick "no read-back over MIDI" | backup gate `pass` (states it contains no music or settings) |
| 6 | operator | Flash → **Go back to stock** (picks V16) → read the plan → *Use FULL RESTORE mode* → type `OVERWRITE BOOT HEAD ON FM-1_727`; tick power and mask-ROM fallback | the plan shows direct / boot-head rewrite; all 13 blocking gates `pass` (checked with the real packages in `realpackages.test.ts`) |
| 7 | operator | Flash → approval dialog → type `FLASH` | every gate re-run immediately before writing; one attempt |
| 8a | — | Result `flashedAndReidentified`, device answers `FM-1_016` | evidence `flash-evidence/hardware/<time>-device-flash-<callId>.json` with the plan, the gate table, every protocol step, `automaticRetries: 0` |
| 8b | — | Result "stopped in stage 1, nothing written" with "the unit's bootloader is the other stock version's" | Scan (still `FM-1_727`), then repeat 6–7 with `FM-1_015.fwsc` (new approval). V15 on this route also rewrites Skiff's pattern pool |
| 9 | operator | Verify boot, then sound, keys, encoders, display; System > Reset Patches if needed | `FM-1_016` (or `FM-1_015`), `app`, 3/3 stable |
| 10 | PM | On any other failure: `device.recoveryGuide`; never power-cycle twice in a row in update mode | sections C / E / F |

### 3. Shown to the operator before step 7

The plan of step 6 (route, risk, steps, refusals, recovery), the gate table, `system/tests/results/bridge-hardware.json`,
the rehearsal evidence of step 1, `system/packages/bridge/evidence/emu-stage1.json` (real Skiff code refusing V16 with a
foreign head, writing nothing), and the exact approval text.

### 4. Stop at once if

The identity differs from `FM-1_727` (or, for the second attempt, the unit is no longer on Skiff); any blocking gate is
not `pass`; a second MIDI device answers; the battery or cable is in doubt; the unbricker is not ready.
