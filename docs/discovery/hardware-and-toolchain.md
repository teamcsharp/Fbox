# M-VAVE FM-1: hardware profile and build / emulation feasibility

Discovery report for FM1box. Date of evidence: 2026-12-01.

## How to read this report

**Method.** Everything under `vendor/upstream/` was treated as untrusted data and only read. Nothing from those
repositories was executed, built or modified. No firmware was built and no hardware was touched. Three things were
measured directly for this report, all read-only:

- SHA-256 hashes and byte-level parsing of files in `m-vave__fm1_open/sdk/` with a parser written for this report
  (the `.fwsc` container, the boot and app directories of the bundled stock V15 image, the ELF headers of the three
  `.a` archives, and a byte search for USB descriptors).
- HTTP `HEAD` requests to the toolchain download URLs (size and availability only; nothing was downloaded).
- The GitHub API and project pages for the open toolchain, the Ghidra module and the emulators.

**Citations** are `repo-relative-path:line` from `c:\_tools\Fbox\vendor\upstream\`, or a URL.

**Confidence labels** (the same four values are used in `hardware-profile.json`):

| Label | Meaning |
| --- | --- |
| `verified-source` | Read in source code or build scripts at the cited line. Official M-VAVE source unless the row names another repository. |
| `observed` | Measured: by me (parsing a shipped binary, an HTTP header), or reported as measured on a unit by a community source (a USB capture, a JEDEC ID read, a teardown photo). The row says which. |
| `inferred` | Follows from verified or observed facts, or is asserted by a community source without a measurement. |
| `unknown` | Not established by any source read. |

Repository revisions read: `m-vave__fm1_open` `4c7496d` (2026-10-21), `sbegueria__fm1-dev-wiki` `2b8de04`
(2026-12-01), `AL-255__FM-1-RE` `ec832f2` (2026-09-08), `Quixotic7__MvaveFM1Unbricker` `331f848` (2026-11-12),
`charlesvestal__fm1-base` `0a31f39`, `maxfridbe__mvave-fm1` `5607a60`, `Quixotic7__FM1VST` `c6f8de7`,
`Quixotic7__RemoteFM1` `59cdd25`, `sabliran__sloop-web-emu` `bbfd8e5`, `hugelton__Felucca` `a099e11`.

## Summary

- The chip is a **JieLi AC791N (WL82 family, "AC79" SDK)**, so the mandate's JieLi guess is confirmed. The exact
  catalogue part and package are not established.
- The CPU is JieLi's proprietary **pi32v2**: 32-bit, little-endian, ELF machine 241, compiled with
  `-target pi32v2 -mcpu=r3 -mfprev1`.
- Firmware uses **512 KiB of internal SRAM** at `0x01C00000` and a **1 MiB SPI NOR flash** executed in place at
  `0x02000000`. The "1 MiB flash" observation is **confirmed** by five independent pieces of evidence (section 1.4).
- The panel is a **240×240 ST7789 RGB565** display on SPI, with **14 buttons, 27 note keys, 7 encoders and 1 pot**,
  and 41 key/button LEDs. There is no touchscreen and no card slot.
- Audio is **stereo, 24-bit, 128-frame blocks, nominally 44,100 Hz** (the hardware runs at about 44,118 Hz).
- Firmware packages are **`.fwsc`** files: a JieLi UFW container with CRC-16/XMODEM checks and an LFSR cipher. They
  are installed over **USB-MIDI SysEx**. M-VAVE's packer is open C# source, not a proprietary binary.
- The **official SDK builds only on Windows x64**, with JieLi's Windows toolchain 2.5.3 (a 50 MiB download, pinned by
  hash). Its engine, RTOS, USB and Bluetooth are one closed binary object.
- A **Linux ARM64 build of the official SDK is not feasible as shipped**. Community firmware bases can be built on
  Linux ARM64 with an open LLVM port, which its own users call experimental.
- **No QEMU or Unicorn target exists** for pi32v2. A community instruction-level emulator, `fm1-emu` (Rust, MIT),
  runs unmodified `.fwsc` packages. Most "emulators" in `vendor/upstream` recompile C source for the host instead.

---

## 1. MCU, memory and boot

### 1.1 SoC and CPU

| Fact | Value | Evidence | Confidence |
| --- | --- | --- | --- |
| SoC family | JieLi AC791N / WL82 | `m-vave__fm1_open/app/board/fm1_gpio.h:3` ("AC791N/WL82 port addresses"); `m-vave__fm1_open/app/board/fm1_lcd_hw.h:3`; `m-vave__fm1_open/sdk/Package.cs:84,126`; `m-vave__fm1_open/sdk/WebUpdate.js:72` | verified-source |
| Chip name inside the stock package | Header chip name `AC791N`; flash header product string `AC791N_STORY` | My parse of `m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc` (sha256 `db1642b2…dedb8a`); matches `AL-255__FM-1-RE/TODO_aug2.md:19` | observed (by me) |
| Exact catalogue part | **UNKNOWN.** Community readings disagree: "AC79118B", "AC7911B", markings `C156211-11B8` and `C188612-11B8`. No part name is printed on the chip. | `sbegueria__fm1-dev-wiki/docs/Hardware-Overview.md:15`; `sbegueria__fm1-dev-wiki/docs/Open-Questions.md:73-80` | unknown |
| Package | **UNKNOWN.** 48 contacts; LQFP-48 versus QFN-48 is disputed. | `sbegueria__fm1-dev-wiki/docs/Teardown.md:45`; `AL-255__FM-1-RE/docs/01-firmware-analysis.md:37-38` | unknown |
| CPU architecture | JieLi pi32v2, 32-bit | `m-vave__fm1_open/sdk/Build.ps1:358` (`-target pi32v2 … -mcpu=r3 -mfprev1`); `m-vave__fm1_open/sdk/manifest.json:4-5` | verified-source |
| Object format | ELF32, little-endian, `e_machine` 241 (`0xF1`) | `m-vave__fm1_open/sdk/Build.ps1:176` ("Expected ELF32 little endian"); my read of the ELF headers of all three archives in `sdk/lib/` (class 1, data 1, machine 241) | verified-source and observed (by me) |
| Instruction encoding | 16-bit little-endian instruction words; Blackfin-style algebraic assembly | `AL-255__FM-1-RE/docs/01-firmware-analysis.md:40-42`; `AL-255__FM-1-RE/docs/04-toolchain-and-vendoring.md:23-26` | observed (community) |
| FPU | The official build compiles with `-mfprev1` and `-cl-single-precision-constant`. The wiki reads this as a single-precision hardware FPU with doubles in software. The SLOOP and Dinghy documents say the chip has "no FPU". | `m-vave__fm1_open/sdk/Build.ps1:358-362`; `sbegueria__fm1-dev-wiki/docs/Hardware-Overview.md:18`; `sbegueria__fm1-dev-wiki/docs/Programming-Guide.md:42-45` | Flag: verified-source. Hardware single-precision FPU: inferred (disputed) |
| Cores | Two pi32v2 cores, per the JieLi SDK's `CPU_CORE_NUM 2`. Not stated anywhere in M-VAVE's open source. | `sbegueria__fm1-dev-wiki/docs/Hardware-Overview.md:17` | inferred |
| Crystal | 24.000 MHz. The official code calls TIMER4 a "24 MHz timebase". | `sbegueria__fm1-dev-wiki/docs/Teardown.md:46`; `m-vave__fm1_open/app/board/device.c:12` | observed (community) |
| System clock | Set by the bootloader, not fixed: 360 MHz measured under the V15 boot area and 320 MHz under V16, on one unit. Static analysis of stock V13 read 240 MHz. The official SDK reads it at run time with `fm1_device_clock()`. | `sbegueria__fm1-dev-wiki/docs/Clocks-and-Power.md:16-17`; `AL-255__FM-1-RE/docs/io/01-boot.md:208-209`; `m-vave__fm1_open/sdk/include/fm1_device.h:19` | observed (community, conflicting) |

### 1.2 RAM

| Fact | Value | Evidence | Confidence |
| --- | --- | --- | --- |
| RAM base | `0x01C00000` | `m-vave__fm1_open/sdk/config/linker.ld.in:26` | verified-source |
| RAM window used by firmware | `0x01C00000`–`0x01C80000` = 524,288 bytes (512 KiB). The build fails if audio or panel code lands outside this range. | `m-vave__fm1_open/sdk/Build.ps1:162,165` | verified-source |
| Linkable main RAM in the official SDK | `RAM0_SIZE` = `0x1C7FE00 − 0x1C00000 − 52 − 128` = 523,596 bytes | `m-vave__fm1_open/sdk/config/linker.ld.in:13-17,26` | verified-source |
| Reserved top of RAM | 52-byte boot info block ending at `0x01C7FD80`; update mailbox from `0x01C7FD80`; interrupt vector table at `0x01C7FE00` | `m-vave__fm1_open/sdk/config/linker.ld.in:13,16-17,27`; `sbegueria__fm1-dev-wiki/docs/Memory-Map.md:28` | verified-source (sizes), observed (vector table) |
| Extra RAM from the data cache | 7 of the 8 data-cache ways (4 KiB each) are linked as plain RAM at `0x01F28000`: 28,672 bytes | `m-vave__fm1_open/sdk/config/linker.ld.in:18-20,28` | verified-source |
| External RAM / SDRAM | None in the official link (`SDRAM_SIZE = 0`). | `m-vave__fm1_open/sdk/config/linker.ld.in:15,25` | verified-source |
| Total on-chip SRAM | The wiki quotes the JieLi SDK as saying 578 KB. Not checked against the SDK for this report. Whether the package also holds SDRAM is an open community question. | `sbegueria__fm1-dev-wiki/docs/Hardware-Overview.md:21`; `sbegueria__fm1-dev-wiki/docs/Open-Questions.md:89-92` | inferred |
| Minimum heap the official build demands | 49,152 bytes | `m-vave__fm1_open/sdk/Build.ps1:137` | verified-source |

### 1.3 Memory map

| Address | Contents | Evidence | Confidence |
| --- | --- | --- | --- |
| `0x00010000`… | Low-speed peripherals. Used by the official board code: clock select `0x10014`, TIMER4 `0x10800`, TIMER5 `0x10900`, SPI1 (LCD) `0x11D00`, SPI2 (key scan) `0x11E00`, ALNK0 (I2S) `0x12E00` | `m-vave__fm1_open/app/board/fm1_audio.h:10-16,26`; `m-vave__fm1_open/app/board/device.c:13-24`; `m-vave__fm1_open/app/board/fm1_lcd_hw.h:6`; `m-vave__fm1_open/app/board/fm1_input.h:35` | verified-source |
| `0x00040000`… | High-speed peripherals, including the flash controller (SFC) at `0x40200` and XIP decryption at `0x40300` | `sbegueria__fm1-dev-wiki/docs/Memory-Map.md:22` | inferred |
| `0x00050000`… | GPIO, `0x50000 + 0x40 × port` (A=0, B=1, C=2, H=7); pin mux at `0x51020`, `0x51030` | `m-vave__fm1_open/app/board/fm1_gpio.h:8-20`; `m-vave__fm1_open/app/board/fm1_input.h:41`; `m-vave__fm1_open/app/board/fm1_audio.h:24` | verified-source |
| `0x01C00000`–`0x01C7FFFF` | Internal SRAM | section 1.2 | verified-source |
| `0x01C02000` | Where the mask ROM loads the first-stage bootloader | `sbegueria__fm1-dev-wiki/docs/Memory-Map.md:25` | inferred |
| `0x01C0A800` | Where the update loader (`ota.bin`) is unpacked and run | `sbegueria__fm1-dev-wiki/docs/Memory-Map.md:26`; `Quixotic7__MvaveFM1Unbricker/fm1_transporter_recover.py:75-85` | inferred |
| `0x01EEF0F0` | Audio timer count and period (interrupt controller block) | `m-vave__fm1_open/app/board/fm1_audio.h:17-18` | verified-source |
| `0x01F20000`… | Cache arrays; cache-RAM at `0x01F28000` | `m-vave__fm1_open/sdk/config/linker.ld.in:28` | verified-source |
| `0x02000000`… | Flash XIP window. Flash offset `off` reads at `0x02000000 + off − 0x4000`. | `m-vave__fm1_open/sdk/Package.cs:12` (`Area = 0x4000`, `AppData = 0x120`, `EntryPoint = 0x02000120`); `sbegueria__fm1-dev-wiki/docs/Memory-Map.md:33` | verified-source |
| `0x02000120` | Application entry point. The build and the packer both refuse any other entry. | `m-vave__fm1_open/sdk/Build.ps1:178-181,234`; `m-vave__fm1_open/sdk/config/linker.ld.in:24,430` | verified-source |
| `0x04000120` | SDRAM region in the linker script, length 0 | `m-vave__fm1_open/sdk/config/linker.ld.in:25` | verified-source |
| `0xFFC00000`–`0xFFCFFFFF` | Mask ROM | `sbegueria__fm1-dev-wiki/docs/Memory-Map.md:36` | inferred |

### 1.4 Flash: the "1 MiB" observation is confirmed

Physical flash size is **1,048,576 bytes (1 MiB, 8 Mbit) of SPI NOR**. Evidence:

| # | Evidence | Source | Confidence |
| --- | --- | --- | --- |
| 1 | The official linker script gives the flash region `LENGTH = (1024 * 1024)`. | `m-vave__fm1_open/sdk/config/linker.ld.in:24` | verified-source |
| 2 | The official packer reports `flash_bytes` = 1048576 and limits the image to `FlashLimit = 0xff000`, with a 4096-byte `key_mac` record placed at `0xFF000`. That ends exactly at `0x100000`. | `m-vave__fm1_open/sdk/Package.cs:13,92,149` | verified-source |
| 3 | The official build prints "Offline package fits 1 MiB". | `m-vave__fm1_open/sdk/Build.ps1:251` | verified-source |
| 4 | The boot directory inside the bundled stock V15 image declares `key_mac` at `0xFF000`, size `0x1000`. | My parse of `m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc` | observed (by me) |
| 5 | Units report JEDEC IDs `0x856014` (Puya P25Q80) and `0xB36014` (UC25HQ80). The capacity byte `0x14` means 2^20 bytes. Recovery tools hard-code `FLASH_SIZE = 0x100000` and require one of these two IDs. | `Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:63,96-98`; `charlesvestal__fm1-base/device/fm1_flash_ok.h:5-6`; `sbegueria__fm1-dev-wiki/docs/Hardware-Overview.md:29` | observed (community) |

What is still open about the flash:

- **Internal or external?** One teardown found no separate flash chip on the board, which fits a flash die inside
  the SoC package. Another project's notes mention a "stock SOIC-8". Status: unknown
  (`sbegueria__fm1-dev-wiki/docs/Teardown.md:65-66`; `sbegueria__fm1-dev-wiki/docs/Open-Questions.md:81-88`).
- **No full 1 MiB dump is in any vendored repository.** `AL-255__FM-1-RE/firmware-images/` holds only update
  packages and their unpacked parts (largest unpacked image: 606,208 bytes).

### 1.5 Flash layout

The layout is a directory inside the flash image, so it differs between firmwares. Two layouts matter.

**Stock V15** (parsed by me from the bundled `FM-1_015.fwsc`; it agrees with
`Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:63-79` and `sbegueria__fm1-dev-wiki/docs/Flash-Storage.md:15-22`):

| Flash range | Contents |
| --- | --- |
| `0x00000`–`0x03FFF` | Boot head: flash header, directory, `uboot.boot` at `0xA0` (`0x3830` bytes), `isd_config.ini` at `0x38D0` |
| `0x04000`–`0x92FFF` | App area (585,728 bytes). `app.bin` at `0x4120` (`0x8DFBC` = 581,564 bytes), then `cfg_tool.bin` |
| `0x93000`–`0xE8FFF` | `VM`: JieLi key/value settings store (`0x56000`) |
| `0xE9000`–`0xE9FFF` | `BTIF`: per-unit Bluetooth data |
| `0xEA000`–`0xFBFFF` | `USR`: factory voices and resources (`0x12000`) |
| `0xFC000`–`0xFEFFF` | Not declared by the stock directory; erased at the factory |
| `0xFF000`–`0xFFFFF` | `key_mac`: per-unit reservation |

**FM1 Open V14** (computed from `m-vave__fm1_open/sdk/Package.cs:12-13,95-105,141-153`):

| Flash range | Contents |
| --- | --- |
| `0x00000`–`0x03FFF` | Boot head, built from `sdk/tools/pack/uboot.boot` (14,488 bytes) and `boot-config.bin` |
| `0x04000`–image end | App area. `app.bin` at `0x4120`. The image end is rounded up to 4 KiB and may not pass `0x73000`. |
| image end–`0x7AFFF` | `VM`, at least 32,768 bytes |
| `0x7B000`–`0x7BFFF` | `BTIF` (4,096 bytes) |
| `0x7C000`–`0xFEFFF` | `USER`: 536,576 bytes for projects, samples and DX7 banks |
| `0xFF000`–`0xFFFFF` | `key_mac` |

**Usable application flash versus physical flash:**

| Quantity | Bytes | Evidence | Confidence |
| --- | --- | --- | --- |
| Physical flash | 1,048,576 | section 1.4 | verified-source |
| Largest app image the official packer accepts | 453,921 | `m-vave__fm1_open/sdk/Package.cs:141` (`FlashLimit − UserSize − BtSize − MinimumVm − Area − AppData − 383 − 64`) | verified-source |
| App slot in the stock V15 layout | 581,564 (`app.bin`); 585,728 for the whole app area | My parse; `sbegueria__fm1-dev-wiki/docs/Memory-Map.md:110` | observed (by me) |
| Space the official app and closed engine already use, and so what is left for new code | **UNKNOWN.** The build prints it; no build was run. | `m-vave__fm1_open/sdk/Build.ps1:223` | unknown |

### 1.6 Boot stages

| Stage | What it is | Evidence | Confidence |
| --- | --- | --- | --- |
| 1. Mask ROM | In the chip. Reads the flash header at offset 0 and the boot directory. Also provides a USB mass-storage download mode ("UBOOT") that an update cannot erase. | `sbegueria__fm1-dev-wiki/docs/Boot-Chain-and-Bootloaders.md:18-19`; `Quixotic7__MvaveFM1Unbricker/README.md:59-60` | observed (community) |
| 2. `uboot.boot` | JieLi's first-stage loader, stored ciphered at flash `0xA0` and run from RAM. The stock one is byte-identical to the AC79 SDK's `cpu/wl82/tools/uboot.boot`. | `m-vave__fm1_open/sdk/Package.cs:74,89,94`; `AL-255__FM-1-RE/analysis/device/uboot/README.md:8-10` | verified-source (placement), observed (identity) |
| 3. Application | Runs in place from flash at `0x02000120`. | section 1.3 | verified-source |
| Update path: `ota.bin` | A RAM-resident update loader carried inside every package (type 100 entry, under 32,768 bytes). The running firmware stages it, writes an update record and resets; the bootloader then starts it from RAM. | `m-vave__fm1_open/sdk/Package.cs:111-116,146`; `m-vave__fm1_open/sdk/WebUpdate.js:92,427-433`; `sbegueria__fm1-dev-wiki/docs/Update-Protocol-and-Installers.md:44-53` | verified-source (package side), inferred (device side) |

### 1.7 Protected regions

| Region | Why it matters | Evidence | Confidence |
| --- | --- | --- | --- |
| `0x00000`–`0x03FFF` boot head | A bad boot head leaves only the mask-ROM download mode. Recovery tools write it only in an explicit `full-restore`. | `Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:66,625-633` | verified-source (community code) |
| `BTIF` (`0xE9000` stock, `0x7B000` Open V14) | Per-unit Bluetooth address and pairing data | `Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:75,82-83`; `m-vave__fm1_open/sdk/Package.cs:102` | verified-source |
| `0xFF000`–`0xFFFFF` `key_mac` | Per-unit reservation; never written by the recovery tools | `Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:79,82-83`; `m-vave__fm1_open/sdk/Package.cs:92` | verified-source |
| Chip key `0x980F` | A 16-bit key that scrambles the app area. It is the same on every known unit and is written in the open packer as `PublicCode`. It is obfuscation, not a secret. | `m-vave__fm1_open/sdk/Package.cs:14,108`; `Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:96` | verified-source |
| `PRCT` record | The app directory holds a `PRCT` record covering flash offset 0 to the image end. What the loader does with it is **UNKNOWN**. | `m-vave__fm1_open/sdk/Package.cs:101`; my parse of the V15 image | unknown (meaning) |
| Hardware write protection (OTP, efuse, flash status register) | Not mentioned in any source read. | n/a | unknown |

---

## 2. Display, controls, audio, MIDI, storage

### 2.1 Display

| Fact | Value | Evidence | Confidence |
| --- | --- | --- | --- |
| Controller | ST7789 | `m-vave__fm1_open/app/board/lcd.inc:3` ("ST7789 initialization") | verified-source |
| Resolution | 240 × 240 | `m-vave__fm1_open/sdk/include/fm1.h:109-110` | verified-source |
| Colour format | RGB565, 16 bits per pixel. The API takes native-endian `uint16_t`; the driver swaps bytes so the panel receives the high byte first. | `m-vave__fm1_open/sdk/include/fm1.h:126-127`; `m-vave__fm1_open/app/board/lcd.inc:34,83` (`0x3a,1,0x55`) | verified-source |
| Interface | SPI1 at `0x11D00`, write-only, with DMA. Port C pins 7–10 (CS on PC7, D/C on PC8). Backlight on PA2. | `m-vave__fm1_open/app/board/fm1_lcd_hw.h:6-8,15-20,41-46`; `sbegueria__fm1-dev-wiki/docs/Display.md:12-13` | verified-source |
| Tearing-effect line | None | `sbegueria__fm1-dev-wiki/docs/Display.md:15` | inferred |
| Panel frame rate | Register `C6` = `0x0F`, which the wiki reads as 60 Hz | `m-vave__fm1_open/app/board/lcd.inc:80`; `sbegueria__fm1-dev-wiki/docs/Display.md:50` | verified-source (value), inferred (60 Hz) |
| Framebuffer strategy | **No full framebuffer.** The official app renders into one 16-row band buffer (240 × 16 pixels, 7,680 bytes), tracks which bands are dirty, and sends each band with a non-blocking DMA transfer. The transfer limit is `FM1_SCREEN_DMA_PIXELS` = 240 × 16. A stuck transfer is abandoned after 20 ms. | `m-vave__fm1_open/app/screen.c:33-35,44`; `m-vave__fm1_open/sdk/include/fm1.h:131-139`; `m-vave__fm1_open/app/board/lcd.inc:58-74` | verified-source |
| Application redraw rate | Event-driven; no fixed rate found. | n/a | unknown |
| Touchscreen | **No.** The panel API exposes only keys, buttons, encoders, one knob and the battery level; no source or teardown mentions a touch controller. | `m-vave__fm1_open/sdk/include/fm1.h:111-116` | inferred |
| Panel variants | Newer units need the full register set-up that FM1 Open sends, or colours look washed out. | `sbegueria__fm1-dev-wiki/docs/Display.md:24-31` | observed (community) |

### 2.2 Physical controls

All keys, buttons and encoders share one diode matrix: 11 columns driven through two shift registers, 6 rows read
back, scanned from a 10 kHz timer interrupt (`m-vave__fm1_open/app/board/fm1_input.h:9,112-131`;
`m-vave__fm1_open/app/board/device.c:12,22-24`).

**Totals: 49 input controls (14 buttons, 27 note keys, 7 encoders, 1 pot) and 41 addressable LEDs.**

**Buttons.** IDs 0–13 are bit positions in `fm1_controls.buttons`. Names are from the official enum at
`m-vave__fm1_open/app/screen.c:127`. Confidence: verified-source.

| ID | Name in source | Panel label |
| --- | --- | --- |
| 0 | `OCT_DOWN` | OCT- |
| 1 | `OCT_UP` | OCT+ |
| 2 | `FX` | FX |
| 3 | `SCL` | SCL |
| 4 | `ENV` | ENV |
| 5 | `LFO` | LFO |
| 6 | `EDIT` | EDIT |
| 7 | `GLO` | GLO |
| 8 | `HOME` | HOME |
| 9 | `SAVE` | SAVE |
| 10 | `ARP` | ARP |
| 11 | `SEQ` | SEQ |
| 12 | `PLAY` | PLAY |
| 13 | `REC` | REC |

**Note keys.** 27 keys, bits 0–26 of `fm1_controls.keys`, F3 to G5 chromatically. As LED or key IDs they are 14–40
(`m-vave__fm1_open/sdk/include/fm1.h:112,119`). Confidence: verified-source. There is no velocity or pressure field
in the official control structure (`m-vave__fm1_open/sdk/include/fm1.h:111-116`).

**Encoders.** 7 quadrature encoders, indexes 0–6 in `fm1_controls.encoders`, reported as signed detents since the
last read (`m-vave__fm1_open/sdk/include/fm1.h:114`; `m-vave__fm1_open/app/board/fm1_input.h:16-18`). The official
source gives them no names. The panel labels below come from a community emulator
(`sabliran__sloop-web-emu/web/emu.js:51-58`); they agree with how the official app uses index 0 (track select) and
index 6 (preset slot) at `m-vave__fm1_open/app/screen.c:2046,2055-2057`. No encoder push switch appears in any
source. Confidence for the labels: observed (community).

| Index | Panel label |
| --- | --- |
| 0 | SELECT |
| 1 | ALGORITHM |
| 2 | KNOB1 |
| 3 | KNOB2 |
| 4 | KNOB3 |
| 5 | KNOB4 |
| 6 | PRESETS |

**Pot and analogue inputs.**

| Control | Details | Evidence | Confidence |
| --- | --- | --- | --- |
| MASTER pot | ADC channel 4 on PB6, value 0–1023, field `knob` | `m-vave__fm1_open/app/board/panel.c:16,42`; `m-vave__fm1_open/sdk/include/fm1.h:115` | verified-source |
| Battery level | ADC channel 3 on PB1, value 0–1023, field `battery`. Not a control. | `m-vave__fm1_open/app/board/panel.c:16,43` | verified-source |

**LEDs.** One LED per button and per note key, 41 in total, set with `fm1_led_set(id, on)` using the same IDs
(0–13 buttons, 14–40 keys). They are multiplexed with the matrix columns
(`m-vave__fm1_open/sdk/include/fm1.h:119`; `m-vave__fm1_open/app/board/fm1_input.h:31,57-67,151-156`). Confidence:
verified-source. Community emulator notes mention an extra green LED on PLAY and a two-colour power LED; neither is
in the official API (`Quixotic7__RemoteFM1/web/engines/emu/engine.js:47`;
`sbegueria__fm1-dev-wiki/docs/Teardown.md:58`). Confidence: inferred.

**Other.** A slide power switch and a headphone-detect line on PB5 are reported by the wiki
(`sbegueria__fm1-dev-wiki/docs/Hardware-Overview.md:37`; `sbegueria__fm1-dev-wiki/docs/Teardown.md:58`). There are no
pads, wheels or faders on the FM-1.

### 2.3 Audio

| Fact | Value | Evidence | Confidence |
| --- | --- | --- | --- |
| Output path | The SoC's ALNK0 (I2S) block with DMA: PC0 MCLK, PC1 SCLK, PC2 LRCLK, PC6 data. No analogue input is connected. | `m-vave__fm1_open/app/board/fm1_audio.h:7-9`; `m-vave__fm1_open/app/board/audio.c:94-106` | verified-source |
| DAC / codec | An external stereo DAC, identified from board markings by a forum commenter as a Cirrus Logic CS4344. Not checked against a datasheet. AL-255's notes instead say "internal audio DAC". | `sbegueria__fm1-dev-wiki/docs/Teardown.md:51`; `AL-255__FM-1-RE/docs/architecture.md:30` | inferred (disputed) |
| Sample rate (nominal, SDK contract) | 44,100 Hz | `m-vave__fm1_open/sdk/include/fm1_block.h:5`; `m-vave__fm1_open/sdk/synth.json:7` | verified-source |
| Sample rate (hardware) | About 44,118 Hz (`FM1_AUDIO_HARDWARE_RATE 44118U`; community: 24 MHz / 544 = 44,117.6 Hz). The same header's comment says "11.2896 MHz, 256 fs", which would be exactly 44,100 Hz, so the official source is not self-consistent here. | `m-vave__fm1_open/app/board/fm1_audio.h:19,25`; `Quixotic7__FM1VST/core-glue/fm1emu/README.md:122-123` | verified-source |
| Bit depth | 24-bit. The engine writes signed Q23 samples in `int32_t`; the output is clipped to 24 bits. | `m-vave__fm1_open/app/board/fm1_audio.h:7`; `m-vave__fm1_open/sdk/include/fm1_engine_control.h:6`; `m-vave__fm1_open/app/audio_output.c:11-18` | verified-source |
| Block size | 128 frames per interrupt, two DMA halves (double buffering) | `m-vave__fm1_open/sdk/include/fm1_block.h:6`; `m-vave__fm1_open/app/board/audio.c:9-11`; `m-vave__fm1_open/sdk/Build.ps1:303,317` | verified-source |
| Channels | 2 (stereo, interleaved L/R) | `m-vave__fm1_open/sdk/include/fm1_block.h:7-8` | verified-source |
| USB audio | Playback from and recording to the host, signed Q23, mixed by the app | `m-vave__fm1_open/sdk/include/fm1_audio_io.h:12-21`; `m-vave__fm1_open/sdk/Build.ps1:80-81` | verified-source |
| Bluetooth audio | A2DP sink (SBC), 16-bit, mixed into the output | `m-vave__fm1_open/sdk/include/fm1_audio_io.h:13-15`; `m-vave__fm1_open/sdk/Build.ps1:82` | verified-source |
| Other firmwares | Stock V13 was read as using 64-frame blocks. Community bases choose their own block size. | `AL-255__FM-1-RE/docs/io/03-audio-dac.md:16-18` | inferred |

### 2.4 MIDI

| Transport | Direction | Evidence | Confidence |
| --- | --- | --- | --- |
| USB-MIDI | In and out | `m-vave__fm1_open/README.md:20`; `m-vave__fm1_open/sdk/include/fm1.h:29` | verified-source |
| DIN / TRS jack | **In only.** The official README lists DIN as an input and only USB and BLE as outputs. The wiki puts the receiver on UART1 RX (PH8) at 31,250 baud, behind an optocoupler. | `m-vave__fm1_open/README.md:20`; `m-vave__fm1_open/app/board/panel.c:11`; `sbegueria__fm1-dev-wiki/docs/MIDI-and-USB.md:14-15` | verified-source (direction), inferred (pin) |
| BLE MIDI | In and out; one connection; peripheral or central role | `m-vave__fm1_open/sdk/include/fm1.h:55-93` | verified-source |
| Clock | MIDI Clock, Start, Continue, Stop and Song Position Pointer input | `m-vave__fm1_open/README.md:26` | verified-source |
| Output limits | Complete messages up to 128 bytes per send; SysEx frames up to 1,024 bytes reach the app hook | `m-vave__fm1_open/sdk/include/fm1.h:26-28,94-100` | verified-source |

**SysEx commands.**

| Message | Meaning | Evidence | Confidence |
| --- | --- | --- | --- |
| `F0 22 24 35 7F F7` | "Upgrade": start or continue a firmware update | `m-vave__fm1_open/sdk/WebUpdate.js:427,432` | verified-source |
| `F0 22 24 35 7D F7` | Soft key: stock V15 and Felucca-family firmware jump to the mask-ROM download mode | `Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:2037-2043` | verified-source (community code) |
| `F0 pack7(00 59 cmd lenLo lenHi 00 payload ~sum) F7` | Update protocol frame. `pack7` packs 8-bit bytes into 7-bit bytes, least significant bit first. | `m-vave__fm1_open/sdk/WebUpdate.js:154-163` | verified-source |
| Update `cmd 0x11` (17) | Identity query; 27-byte reply such as `FM-1_015` | `m-vave__fm1_open/sdk/WebUpdate.js:411-412`; `m-vave__fm1_open/sdk/Build.ps1:102` | verified-source |
| Update `cmd 0x30` (48) | The device requests package bytes (address, length up to 512); the host answers | `m-vave__fm1_open/sdk/WebUpdate.js:345-366` | verified-source |
| Update `cmd 0x31` (49), `0x32` (50) | FM1 Open only: capability query and "arm" with the build hash. Felucca-family firmware uses the same numbers for a different fast-install feature. | `m-vave__fm1_open/sdk/WebUpdate.js:303,420-425`; `charlesvestal__fm1-base/tools/fm1_install.py:59` | verified-source |
| `F0 7D 'F' 'M' 02 cmd tokLo tokHi packed checksum F7` | FM1 Open's file-transfer protocol. Commands 0–22: project, timbre, DX7 voice and DX7 bank read/write, slot save/load, sample-bank transfer, statistics. Replies set bit 6 of `cmd`. | `m-vave__fm1_open/app/transfer.c:9-14,95-233` | verified-source |
| `F0 43 0n 00 01 1B … F7` (163 bytes) | Standard DX7 single-voice dump, imported on the tracks listening to channel n | `m-vave__fm1_open/app/transfer.c:45,272-287` | verified-source |
| `F0 7F dev 06 code F7` (6 bytes) | MIDI Machine Control; code 1 is stop, others start | `m-vave__fm1_open/app/transfer.c:44,265-270` | verified-source |

The SysEx set of the **stock** V15/V16 firmware beyond the update commands was not examined. Status: unknown.

### 2.5 Storage

| Fact | Value | Evidence | Confidence |
| --- | --- | --- | --- |
| SD card | None. The official build fails if FAT or SD filesystem code is linked. | `sbegueria__fm1-dev-wiki/docs/Hardware-Overview.md:42`; `m-vave__fm1_open/sdk/Build.ps1:47-49,72` | verified-source |
| Filesystem | None for user data. The SDK exposes a raw user partition: read, write and erase of 4,096-byte sectors, not transactional. | `m-vave__fm1_open/sdk/include/fm1.h:141-167` | verified-source |
| User partition (FM1 Open V14) | 536,576 bytes at flash `0x7C000` | `m-vave__fm1_open/sdk/Build.ps1:346`; `m-vave__fm1_open/sdk/Package.cs:13,105` | verified-source |
| Projects (FM1 Open V14) | 16 slots. Each is one 4,096-byte sector holding a header (magic, generation, target, CRC, commit) and a 4,064-byte project; one more sector is shared staging. Offsets 0 to 69,632 of the user partition. | `m-vave__fm1_open/app/project.c:13-14,23,31`; `m-vave__fm1_open/app/instrument.h:193-194,327` | verified-source |
| Samples (FM1 Open V14) | One bank of 466,944 bytes at offset 69,632: a 512-byte header with 16 entries, CRC and a commit word; audio compressed with the SEA codec. About 19.55 seconds across eight slots. | `m-vave__fm1_open/app/samples.c:9-21`; `m-vave__fm1_open/app/instrument.h:327-328`; `m-vave__fm1_open/sdk/include/fm1_sea.h:7-11`; `m-vave__fm1_open/README.md:36` | verified-source |
| DX7 library and tuning (FM1 Open V14) | The last five sectors: four 4,096-byte DX7 banks (128 voices in four groups of 32) and one tuning/session sector | `m-vave__fm1_open/app/instrument.h:329-334`; `m-vave__fm1_open/README.md:13` | verified-source |
| Exported project file | Magic `FM1P`, version 3 or 4; 4,064, 4,080 or 4,280 bytes | `m-vave__fm1_open/sdk/WebUpdate.js:573-574` | verified-source |
| Stock firmware storage | `VM` key/value store and a `USR` resource region (section 1.5). The stock preset format was not decoded for this report. | section 1.5 | unknown (format) |

Project and sample formats are **not interchangeable between firmwares** (`m-vave__fm1_open/README.md:32`).

---

## 3. USB identity and firmware update

### 3.1 USB identities

| Mode | VID:PID | Class and name | Evidence | Confidence |
| --- | --- | --- | --- | --- |
| Normal, stock firmware | `4C4A:C755` | Composite: USB-MIDI plus USB Audio (UAC1). Port name "FM-1 MIDI 1" / "FM-1 Midi". Full speed. | `AL-255__FM-1-RE/docs/io/11-ota-protocol.md:17`; `sbegueria__fm1-dev-wiki/docs/MIDI-and-USB.md:46` | observed (community captures) |
| Normal, FM1 Open V14 | **UNKNOWN.** Not in the open source, and my byte search of `libfm1_engine.a` found no matching device descriptor. The official updater finds the device by MIDI port name, not by ID. | `m-vave__fm1_open/sdk/WebUpdate.js:225-229` | unknown |
| Update loader (stock `ota.bin`) | `4D4A:4155` | USB-MIDI; answers the identity query as `ota-FM-1_015`. Note the vendor ID is `4D4A`, not `4C4A`. | A USB device descriptor inside `m-vave__fm1_open/sdk/tools/pack/ota.bin` reads `12 01 00 02 00 00 00 40 4A 4D 55 41 00 01 …` (my byte search); `AL-255__FM-1-RE/docs/io/11-ota-protocol.md:18`; `m-vave__fm1_open/sdk/WebUpdate.js:149` | observed (by me, and community capture) |
| Mask-ROM download mode ("UBOOT") | `4C4A:8057` | USB Mass Storage, Bulk-Only Transport; SCSI INQUIRY vendor `WL82`, product `UBOOT1.00` | `Quixotic7__MvaveFM1Unbricker/fm1_macusb.py:28-29,36-37`; `Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:110-112`; `Quixotic7__MvaveFM1Unbricker/README.md:54` | verified-source (community code) |
| Community firmware (Felucca family) | `1209:0001` normal, `1209:0002` update loader | pid.codes test IDs | `sbegueria__fm1-dev-wiki/docs/MIDI-and-USB.md:48-50` | inferred |

Stock V13 also contains a descriptor template with `4C4A:4155`; where the observed `C755` comes from is not known
(`AL-255__FM-1-RE/docs/io/11-ota-protocol.md:24-27`).

### 3.2 Firmware package format: `.fwsc`

Fully specified by the official packer `m-vave__fm1_open/sdk/Package.cs` and the official reader
`m-vave__fm1_open/sdk/WebUpdate.js:60-103`. Confidence: verified-source. I also parsed the bundled stock V15 package
with an independent parser and every CRC matched.

| Layer | Details | Evidence |
| --- | --- | --- |
| Extension | `.fwsc` | `m-vave__fm1_open/sdk/Build.ps1:230` |
| Outer wrapping | The first 940 bytes of the inner image are split into 20 blocks of 47 bytes, and one marker byte follows each block. The markers spell the product identity: character i = `(marker − i − 1) & 0xFF`; marker 125 means no character. The file is therefore 20 bytes longer than the inner image. | `m-vave__fm1_open/sdk/Package.cs:128-136`; `m-vave__fm1_open/sdk/WebUpdate.js:62-68` |
| Inner image | A JieLi "UFW" container: a 64-byte header (header CRC, entry-list CRC, total length, entry count, chip name `AC791N`), then 80-byte entries, then payloads starting at offset 1024 | `m-vave__fm1_open/sdk/Package.cs:111-127` |
| Entries | Type 0 `flash.bin` (the flash image from offset 0 to the end of the app area, a multiple of 4 KiB) and type 100 `ota.bin` (the update loader). The stock V15 package has six more: `info.log`, `USR`, `isd_config.ini`, `script.ver`, `blimit.bin`, `tail.bin`. | `m-vave__fm1_open/sdk/Package.cs:116-123`; `m-vave__fm1_open/sdk/WebUpdate.js:90-92`; my parse |
| Checksum | CRC-16, polynomial `0x1021`, initial value 0 (CRC-16/XMODEM), on the header, the entry list and each entry's data. AL-255's notes call it CCITT-FALSE; the official code starts from 0. | `m-vave__fm1_open/sdk/Package.cs:16-29` |
| Cipher 1 | A self-inverse LFSR stream cipher (same polynomial), key `0xFFFF`, on the UFW header, the entries, the boot directory and `uboot.boot` | `m-vave__fm1_open/sdk/Package.cs:30-35,69,93,123,126` |
| Cipher 2 | The same cipher restarted every 32 bytes with key `0x980F ^ (offset >> 2)` over the app area (directory, `app.bin`, `cfg_tool.bin`) | `m-vave__fm1_open/sdk/Package.cs:107-108` |
| Signature | None. No asymmetric signature or secret key is involved; both keys are in the open source. Web updaters add their own SHA-256 checks. | `m-vave__fm1_open/sdk/Package.cs:12-14`; `m-vave__fm1_open/sdk/WebUpdate.js:140-144` |
| Product identity | Stock: `FM-1_015`, `FM-1_016`. FM1 Open must match `FM-1_8` plus six digits (V14 is `FM-1_8000014`). | `m-vave__fm1_open/app/version.h:6`; `m-vave__fm1_open/sdk/Package.cs:139` |
| Size limits enforced by the official reader | Package 1,024 to 2,097,152 bytes; `flash.bin` 16,384 to 1,044,480 bytes; loader under 32,768 bytes | `m-vave__fm1_open/sdk/WebUpdate.js:61,91-92` |

Known packages: stock V15 is 699,956 bytes, sha256 `db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a`
(bundled in the SDK and hash-checked at `m-vave__fm1_open/sdk/Build.ps1:438`). Stock V16 is reported as 718,196
bytes, sha256 `d017fb65…7b2b61d5` (`Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:127`); it was not available to check.

### 3.3 How official updates are flashed

Transport is **USB-MIDI SysEx only**. There is no HID or mass-storage traffic in a normal update
(`AL-255__FM-1-RE/docs/io/11-ota-protocol.md:20-22`). The official open updater is a web page using Web MIDI
(`m-vave__fm1_open/sdk/WebUpdate.js`); M-VAVE's desktop updater "M-UPGRADE" uses the same protocol
(`sbegueria__fm1-dev-wiki/docs/Update-Protocol-and-Installers.md:12-16`).

1. The host finds the MIDI port by name and asks for the identity (`cmd 0x11`)
   (`m-vave__fm1_open/sdk/WebUpdate.js:225-229,411-412`).
2. The host sends `F0 22 24 35 7F F7` (`m-vave__fm1_open/sdk/WebUpdate.js:427`).
3. **Step 1, the running firmware pulls.** It requests parts of the package with `cmd 0x30`. The host only answers.
   It ends with a request at address `0xE0000000`, which the host answers with `"success\0"`
   (`m-vave__fm1_open/sdk/WebUpdate.js:345-352,428`).
4. The device resets and re-enumerates as the update loader (`ota-…` identity)
   (`m-vave__fm1_open/sdk/WebUpdate.js:429-430`).
5. The host sends the upgrade message again. **Step 2, the loader pulls** the package and writes the flash. It ends
   with a request at `0xF0000000`, answered the same way (`m-vave__fm1_open/sdk/WebUpdate.js:432-433`).
6. The device restarts and the host checks the new identity (`m-vave__fm1_open/sdk/WebUpdate.js:435-439`).

Points for FM1box:

- A wrong declared length in an answer makes the device drop it and stall the install
  (`sbegueria__fm1-dev-wiki/docs/Update-Protocol-and-Installers.md:34-39`).
- The stock loader is reported to rewrite the boot head as well as the app area
  (`sbegueria__fm1-dev-wiki/docs/Update-Protocol-and-Installers.md:60-62`). Not verified here.
- FM1 Open V14's own update has not been validated on hardware by its build: the build report writes
  `hardware_validated=$false` and `board_validation='not performed'` (`m-vave__fm1_open/sdk/Build.ps1:221,446,452`).

### 3.4 The unbricker (`Quixotic7__MvaveFM1Unbricker`, version 1.4.0, MIT)

**What it is for.** A unit whose screen stays black and which no installer finds, but which still appears as the USB
disk `WL82 UBOOT1.00` (`Quixotic7__MvaveFM1Unbricker/README.md:50-60`).

**What it needs** (`Quixotic7__MvaveFM1Unbricker/README.md:159-170`;
`Quixotic7__MvaveFM1Unbricker/requirements.txt:1-3`):

- Python 3.9 or newer, a direct USB data cable, and internet once for `setup`.
- Windows 10/11 from an administrator shell, or Linux as root with the `sg` driver, or macOS 11+ as root.
- `kagaimiq/jl-uboot-tool` (MIT), fetched by `setup` at pinned commit `adb3f18…`, with its loader blob
  `wl82loader.bin` (24,064 bytes, sha256 `d41da612…8dca5376`)
  (`Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:141-146`).
- A firmware package, normally M-VAVE's `FM-1.fwsc` V15, which the repository does not include.
- No Zadig or WinUSB driver: it uses SCSI pass-through on Windows and Linux and libusb on macOS.

**How the unit gets into download mode.** The mask ROM enters it when the flash will not boot. A running stock V15
can be sent there with the soft key SysEx (section 2.4). Felucca-family firmware has button holds. A unit with no
USB at all needs the hardware "USB_KEY" signal on D+/D−, which the separate Transporter device (a XIAO RP2040)
sends (`Quixotic7__MvaveFM1Unbricker/TRANSPORTER-GUIDE.md:3-6`). No stock button combination is documented.

**What `restore` does, step by step** (`Quixotic7__MvaveFM1Unbricker/README.md:78-101`):

1. Reads the package, prints its identity, extracts the firmware region `0x4000`–`0x92FFF` from `flash.bin`, and
   checks it against the known V15 hash.
2. Finds exactly one `WL82 UBOOT1.00` disk and checks the SCSI vendor string.
3. Uploads the loader blob into the chip's RAM with vendor SCSI commands and starts it
   (`Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:989`).
4. Requires chip key `0x980F` and flash ID `0x856014` or `0xB36014`
   (`Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:96-98`).
5. Reads the whole 1 MiB flash twice, compares the two reads, and saves the backup
   (`Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:1251`).
6. Asks the user to type `WRITE`.
7. Erases and writes exactly `0x4000`–`0x92FFF`, reads it back, and retries once on a mismatch
   (`Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:1318`).

**Regions it writes.**

| Command | Writes | Never writes |
| --- | --- | --- |
| `restore` | `0x4000`–`0x92FFF` | Everything else |
| `repair-settings` | `0x93000`–`0xE8FFF` and `0xFC000`–`0xFEFFF` | Boot head, `BTIF`, `USR`, `key_mac` |
| `full-restore` | Every differing 4 KiB sector, boot head included and written last | `BTIF` and `key_mac`, unless `--include-unit-data` |

A single gate refuses any write below `0x4000`, past the end of flash, or inside `0xE9000`–`0xFBFFF` and
`0xFF000`–`0xFFFFF` (`Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:82-83,625-637`). `restore` refuses the V16 package
because its firmware runs past `0x92FFF` (`Quixotic7__MvaveFM1Unbricker/README.md:119`). The loader's RAM load
address and the SCSI opcodes live in jl-uboot-tool, which is not vendored; they are unknown here.

---

## 4. Official SDK build

### 4.1 What the official kit is

`m-vave__fm1_open` ("FM1 Open V14") is an open application plus a closed binary SDK
(`m-vave__fm1_open/README.md:5,66`).

| Part | Form | Evidence |
| --- | --- | --- |
| Application: UI, sequencer glue, storage, transfer, board drivers for LCD, keys and I2S | Open C source in `app/` | `m-vave__fm1_open/sdk/Build.ps1:347-349` |
| Engine and platform: synthesis engines, RTOS, USB, Bluetooth, flash, update code | **One closed relocatable ELF object** inside `sdk/lib/libfm1_engine.a` (1,458,600 bytes; a single member of 1,453,700 bytes). Internal symbols are renamed to `fm1_r_<hash>`. No source. | My read of the archive; `m-vave__fm1_open/sdk/Build.ps1:74,94`; `m-vave__fm1_open/THIRD_PARTY.md:35` |
| C library and compiler runtime | Binary `libc.a` (newlib-derived, 252 objects) and `libcompiler_rt.a` (166 objects); headers are open | `m-vave__fm1_open/THIRD_PARTY.md:14-15`; my read of the archives |
| Boot and update resources | Binary `uboot.boot`, `ota.bin`, `cfg_tool.bin`, `boot-config.bin` | `m-vave__fm1_open/sdk/Package.cs:74-76,146` |
| Open engine for the browser | Open C in `web/` and `third_party/synth/`, used only for the web simulator. Whether it matches the closed engine exactly is unknown. | `m-vave__fm1_open/tools/Build-Web.ps1:29-31,82-83` |

The build refuses to link anything else: it checks every SDK file against `sdk/manifest.json`, rejects unexpected
files in `sdk/`, and rejects other JieLi libraries (`m-vave__fm1_open/sdk/Build.ps1:118-122,332-344`).

### 4.2 Toolchain

| Fact | Value | Evidence | Confidence |
| --- | --- | --- | --- |
| Name and version | JieLi Windows toolchain 2.5.3, containing PI32v2 clang 4.0.1, CPU target `r3` | `m-vave__fm1_open/README.md:40`; `m-vave__fm1_open/sdk/manifest.json:4` | verified-source |
| Download | `https://jl-update.oss-cn-shenzhen.aliyuncs.com/2.5.3.exe` | `m-vave__fm1_open/README.md:40` | verified-source |
| Download size | 52,860,672 bytes; `Last-Modified` 2026-10-09 | HTTP `HEAD` on 2026-12-01 | observed (by me) |
| Install guide | `https://doc.zh-jieli.com/Tools/zh-cn/dev_tools/dev_env/jl_toolchain.html` (Chinese). It says SDK builds support only Windows and Linux, and that the toolchain no longer needs a licence file. | Page fetched 2026-12-01 | observed (by me) |
| Install location | The `pi32` folder with `bin/clang.exe`, normally `C:\JL\pi32`; pass it in `FM1_PI32_TOOLCHAIN` | `m-vave__fm1_open/README.md:40`; `m-vave__fm1_open/sdk/Build.ps1:296-300` | verified-source |
| Pinning | 22 toolchain files are checked by SHA-256 before compiling. `bin/clang.exe` must be `d4bc97cf…6ae923bce`. Earlier kits pinned 2.5.2 and reject 2.5.3. | `m-vave__fm1_open/README.md:42`; `m-vave__fm1_open/sdk/manifest.json:73-100`; `m-vave__fm1_open/sdk/Build.ps1:304-314` | verified-source |
| Tools used | `clang.exe`, `pi32v2-ld.exe`, `LLVMgold.dll` (LTO plugin), `llvm-nm.exe`, `llvm-objcopy.exe` | `m-vave__fm1_open/sdk/Build.ps1:306` | verified-source |
| Licence and redistribution terms | **UNKNOWN.** No licence text was found on JieLi's toolchain page. Community repositories say the licence forbids redistribution, but they quote no text and the wiki marks the claim as unverified. The installer was not downloaded or opened. | `maxfridbe__mvave-fm1/docker/vendor/README.md:3`; `sbegueria__fm1-dev-wiki/docs/Getting-Started.md:75-76` | unknown |

### 4.3 Build system and steps

The build system is **PowerShell scripts started from a batch file**. There is no make, CMake or Code::Blocks
project (`m-vave__fm1_open/build.bat:9,12,18`).

Host requirements: Windows x64, PowerShell, `curl.exe` and `tar.exe` (`m-vave__fm1_open/README.md:40`).

Steps, from `m-vave__fm1_open/README.md:44-58`:

1. Install JieLi toolchain 2.5.3 and set `FM1_PI32_TOOLCHAIN` to its `pi32` folder.
2. Local firmware build: `./sdk/Build.ps1 -FirmwareOnly -Toolchain 'C:\JL\pi32'`.
3. Browser preview only: `.\tools\Build-Web.ps1 -LocalPreview`.
4. Distribution build: set `FM1_SOURCE_URL` to an HTTPS source archive, then `.\build.bat --web` and
   `.\build.bat --package`.

What the firmware build does (`m-vave__fm1_open/sdk/Build.ps1`):

1. Verifies the toolchain and SDK hashes and the audio contract (128 frames, 44,100 Hz) (lines 302-344).
2. Compiles each `app/**/*.c` with `-target pi32v2 -mcpu=r3 -mfprev1 -flto -O2`; some files get `-Oz` or
   `-fno-lto` (lines 358-389).
3. Generates a build-identity source file (lines 392-407).
4. Links with `pi32v2-ld.exe`, the LTO plugin, the generated linker script and the three archives (lines 412-428).
5. Inspects the ELF: entry point, sections, required and forbidden symbols, audio code located in SRAM (lines 30-224).
6. Packages: extracts four sections with `llvm-objcopy`, then compiles and runs `sdk/Package.cs` in-process through
   PowerShell `Add-Type` (lines 226-260).

### 4.4 Output artifacts

| Artifact | Path | Evidence |
| --- | --- | --- |
| ELF | `build/dx7/sdk.elf`, with `sdk.map` | `m-vave__fm1_open/sdk/Build.ps1:14,32,414,423,454` |
| Firmware package | `build/dx7/generated/FM1_OFFICIAL_OPEN.fwsc` | `m-vave__fm1_open/sdk/Build.ps1:230`; `m-vave__fm1_open/README.md:60` |
| Reports | `firmware-report.json`, `package-report.json`, `build-identity.json`, `compile_commands.json` | `m-vave__fm1_open/sdk/Build.ps1:33,250,408,425` |
| Web workbench (updater plus simulator plus embedded firmware) | `build/official-web/FM1-Official-Open-Source.html` | `m-vave__fm1_open/tools/Build-Web.ps1:96` |
| Local preview | `build/preview/index.html` | `m-vave__fm1_open/tools/Build-Web.ps1:96` |

No `.ufw`, `.fw` or raw `.bin` is kept: the section `.bin` files are temporary and deleted
(`m-vave__fm1_open/sdk/Build.ps1:254-256`), and the build deletes any stale `FM1_OFFICIAL_OPEN.fw` (line 277).

### 4.5 Post-build packaging tools

**The official packer is not a proprietary binary.** It is `sdk/Package.cs`, about 150 lines of MIT-licensed C#
derived from `kagaimiq/jl-misctools`, compiled at build time (`m-vave__fm1_open/sdk/Package.cs:1-4`;
`m-vave__fm1_open/sdk/Build.ps1:244-245`). JieLi's own packer programs (`isd_download` and others) are not used.
The format is simple enough to re-implement in TypeScript for FM1box; the official `WebUpdate.js` already contains
a complete reader in JavaScript.

Community bases package with their own Python scripts and need three JieLi SDK files (`uboot.boot`, `cfg_tool.bin`,
`eq_cfg_hw.bin`) fetched from Gitee (`hugelton__Felucca/BUILDING.md:41-47`).

### 4.6 Feasibility by host

No build was run for this report. "Feasible" below means the documented path exists and its inputs are reachable.

| Host | FM1 Open (official SDK) | Community bases (Felucca family, fm1-base) |
| --- | --- | --- |
| **Windows x64** | **Looks feasible.** It is the only documented and supported host. | Through WSL2 or a container, as on Linux x64 |
| **Linux x64** | **Not supported as shipped.** The scripts call `.exe` tools, pin the hashes of the Windows binaries, and use Windows path checks. Wine was not evaluated. | **Feasible and documented.** JieLi's Linux toolchain runs natively. |
| **Linux ARM64** | **Not feasible as shipped.** No JieLi toolchain exists for ARM64, and the Windows pin applies as above. | **Looks feasible through the open toolchain** (native ARM64 binaries exist), with limits below. Running the x86-64 toolchain under emulation is plausible but unverified. |
| macOS | Not supported | Through a `linux/amd64` container, or the open toolchain |

Evidence for the table: `m-vave__fm1_open/README.md:40`; `m-vave__fm1_open/sdk/Build.ps1:306,334`;
`sbegueria__fm1-dev-wiki/docs/Choosing-a-Base.md:24` ("Windows x64 only");
`maxfridbe__mvave-fm1/docker/Containerfile:3`; `charlesvestal__fm1-base/tools/build.py:384-386`
("The JieLi toolchain is Linux x86-64 only"); `hugelton__Felucca/BUILDING.md:32-33,52`.

**What would have to be downloaded.**

| For | Item | URL | Size |
| --- | --- | --- | --- |
| FM1 Open on Windows x64 | JieLi Windows toolchain 2.5.3 installer | `https://jl-update.oss-cn-shenzhen.aliyuncs.com/2.5.3.exe` | 52,860,672 bytes |
| FM1 Open web simulator on Windows x64 | WASI SDK 27 for Windows (fetched automatically, hash-pinned) | `https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-27/wasi-sdk-27.0-x86_64-windows.tar.gz` | 542,821,292 bytes |
| Community bases on Linux x64 | JieLi Linux toolchain, pinned release `20250324.1` (sha256 `f686586b…a8225958`) | `https://jl-update.oss-cn-shenzhen.aliyuncs.com/jieli-linux-toolchains-20250324.1.tar.xz` | 26,009,040 bytes |
| Same, newer pin used by fm1-base (sha256 `a1545cdd…fc7647bd`) | JieLi Linux toolchain `20260730.1`; `https://pkgman.jieliapp.com/s/linux-toolchain` redirects here today | `https://jl-update.oss-cn-shenzhen.aliyuncs.com/jieli-linux-toolchains-20260730.1.tar.xz` | 26,027,508 bytes |
| Community bases, any host | Three files from the JieLi AC79 SDK at tag `AC79NN_SDK_V1.2.1_2023-12-13` | `https://gitee.com/Jieli-Tech/fw-AC79_AIoT_SDK` | Not measured |
| Community bases on Linux ARM64 | Open toolchain `pi32v2-llvm` release `pi32v2-23.1.6-2`, `linux-arm64` | `https://github.com/jvitkauskas/pi32v2-llvm/releases/download/pi32v2-23.1.6-2/pi32v2-llvm-23.1.6-2-linux-arm64.tar.xz` | 54,085,528 bytes |
| Same, other hosts | `linux-x64` 61,966,580 bytes; `windows-x64` 108,518,063 bytes; `macos-arm64` 35,517,008 bytes | Same release | as listed |

Sizes are from HTTP `HEAD` requests and the GitHub API on 2026-12-01. Hashes for the JieLi files are from
`maxfridbe__mvave-fm1/docker/vendor/README.md:8-11` and `charlesvestal__fm1-base/tools/toolchain.lock:9,12`.

**Limits of the open toolchain** (`pi32v2-llvm`, LLVM 23.1.6 with an experimental pi32v2 target, Apache-2.0 with
LLVM exceptions):

- Its own description is "experimental"; fm1-base calls its open-toolchain mode "an experiment … not tried on an
  FM-1" (`charlesvestal__fm1-base/tools/build.py:392-399`).
- The companion project `pi32v2-isa` reports that fm1-base, Felucca and SLOOP built with it run on hardware
  (`https://github.com/jvitkauskas/pi32v2-isa`). Not verified here.
- It cannot yet be combined with JieLi's Bluetooth or WiFi libraries (`charlesvestal__fm1-base/tools/build.py:2452-2453`).
- Whether it can link M-VAVE's `libfm1_engine.a` is **unknown**. The archive is plain ELF with no LLVM bitcode
  (`m-vave__fm1_open/sdk/manifest.json:5`), but nobody is recorded as having tried.

**Network risk.** JieLi's hosts geo-block some regions: one developer could not reach `pkgman.jieliapp.com`, Gitee
or the Aliyun bucket (`sbegueria__fm1-dev-wiki/docs/Getting-Started.md:56-58`). From this machine the Aliyun URLs
answered on 2026-12-01.

---

## 5. Emulation feasibility

### 5.1 Is there a public emulator for this CPU?

| Candidate | Status | Evidence | Confidence |
| --- | --- | --- | --- |
| QEMU target for pi32v2 | None found | Web search 2026-12-01; `Quixotic7__FM1VST/FM1-VST-PLAN.md:36-38` ("No public pi32v2 emulator exists", search dated 2026-10-07) | observed (absence) |
| Unicorn backend | None found | Same | observed (absence) |
| `joakimeriksson/fm1-emu` | **Exists.** Rust, MIT. Emulates the AC791N instruction by instruction, both cores, with an interpreter and JITs. Runs unmodified `.fwsc` packages in the browser (WebAssembly), natively, and as an audio plugin. Its page says stock V13, V15 and V16 run. It models the LCD, key matrix, encoders, audio, MIDI UART, USB controller, flash and timers. Bluetooth is not mentioned. | `https://github.com/joakimeriksson/fm1-emu`; `Quixotic7__FM1VST/core-glue/fm1emu/README.md:3-6` | observed (project page; its source is **not** in `vendor/upstream`, the submodule folders are empty) |
| `utopick/fm1-pocket` | A fork of fm1-emu as an offline web app and Android app, MIT | `sbegueria__fm1-dev-wiki/docs/Simulators-and-Emulators.md:71` | inferred |
| `simonjohansson/fm1-emulator` | Rust; runs `.fwsc`, `.elf`, `.bin`. The wiki says GPL-3.0; the GitHub API reports GPL-2.0. | `sbegueria__fm1-dev-wiki/docs/Simulators-and-Emulators.md:72`; GitHub API 2026-12-01 | inferred (licence conflict) |
| `shcherbakov7/m-wave-fm1-browser-emulator` | Rust/WebAssembly, both cores | `sbegueria__fm1-dev-wiki/docs/Simulators-and-Emulators.md:73` | inferred |
| `jvitkauskas/pi32v2-isa` | An open instruction-set reference (MIT-0 code): table of 1,171 instruction forms, Python assembler, linker, objdump. It has a test simulator but is not presented as a device emulator. | `https://github.com/jvitkauskas/pi32v2-isa` | observed (project page) |

Whether fm1-emu runs **FM1 Open V14** packages (which start M-VAVE's closed Bluetooth stack) is unknown: neither
integration that uses it mentions FM1 Open.

### 5.2 What the vendored "emulator" projects actually do

| Project | Mechanism | Evidence |
| --- | --- | --- |
| `sabliran__sloop-web-emu` | **Host recompile.** The SLOOP and Felucca firmware C sources are compiled to `wasm32` with plain clang (no Emscripten) against a browser hardware layer. It does not run device machine code. Licence GPL-3.0-only. | `sabliran__sloop-web-emu/README.md:13,46`; `sabliran__sloop-web-emu/build.sh:11`; `sabliran__sloop-web-emu/src/sloop_wasm.c:3-4` |
| `Quixotic7__FM1VST` | **Mostly host recompile**: each firmware is compiled natively as a loadable core under a JUCE 8.0.15 plugin (VST3, AU, standalone), built with CMake. Some cores are WebAssembly modules run in the wasm3 interpreter. **One core is real instruction emulation**: `fm1emu`, a wrapper around fm1-emu. Licence GPL-3.0. | `Quixotic7__FM1VST/README.md:3-5`; `Quixotic7__FM1VST/CMakeLists.txt:104,150,185`; `Quixotic7__FM1VST/core-glue/fm1emu/README.md:3-6` |
| `Quixotic7__RemoteFM1` | **Remote panel, not an emulator.** A device firmware that sends keys and knobs to a computer and displays what the computer sends back, over USB-MIDI SysEx or a vendor bulk interface. Its web player offers three engines: host-recompiled cores (Emscripten), WASI modules, and fm1-emu. Firmware MPL-2.0, the rest GPL-3.0-only. | `Quixotic7__RemoteFM1/README.md:15-17`; `Quixotic7__RemoteFM1/WEB-PLAN.md:13-18`; `Quixotic7__RemoteFM1/web/engines/emu/engine.js:2-3`; `Quixotic7__RemoteFM1/LICENSING.md:3-17` |
| `m-vave__fm1_open` browser simulator | **Host recompile** of the open app with WASI SDK 27 clang, using an open engine in place of the closed one; in-memory display, storage and MIDI; Bluetooth stubbed. | `m-vave__fm1_open/tools/Build-Web.ps1:78-84`; `m-vave__fm1_open/README.md:60` |
| `charlesvestal__fm1-base`, `hugelton__Felucca`, `zvenson__dinghy`, `isod89__sloop-fm1`, `MPASTEAU__FM-Stud1o-FM-1-Firmware` | **Host recompile** for tests (native `cc`) and browser demos (Emscripten or clang `wasm32`) | `charlesvestal__fm1-base/tools/build.py:9`; `hugelton__Felucca/BUILDING.md:50`; `sbegueria__fm1-dev-wiki/docs/Simulators-and-Emulators.md:30-52` |

All of them model the same panel: 240 × 240 RGB565, 27 keys, 14 buttons, 7 encoders, 44,100 Hz and 128-frame blocks
(`Quixotic7__FM1VST/core-api/fm1core.h:49-57`; `Quixotic7__RemoteFM1/proto/rfm1.h:13-18`). That agrees with the
official headers.

`Quixotic7__RemoteFM1/PLAN.md:16` and its README still say the stock firmware "cannot run on the host"; those
passages predate the project's own adoption of fm1-emu and are out of date.

### 5.3 Ghidra and other disassemblers

| Tool | Details | Evidence | Confidence |
| --- | --- | --- | --- |
| Ghidra processor module | `kagaimiq/ghidra-jieli`, `https://github.com/kagaimiq/ghidra-jieli`, Apache-2.0, SLEIGH. Language ID **`pi32v2:LE:32:default`**; it also has `pi32` and `q32s`. | `AL-255__FM-1-RE/docs/02-disassembly.md:5-12`; `AL-255__FM-1-RE/scripts/run_ghidra.sh:13`; GitHub API | observed |
| Its maturity | The author calls pi32v2 support "very early stage"; last push 2024-02-06. On stock V13, auto-analysis followed only 159 instructions; a linear sweep decoded 162,848. It mis-decodes the 6-byte long `call`. Decompiler quality should be assumed poor. | `AL-255__FM-1-RE/docs/02-disassembly.md:7,16-22`; `sbegueria__fm1-dev-wiki/docs/Tools.md:66`; GitHub API | observed |
| Vendor objdump | The `objdump` in JieLi's toolchain decodes this ISA more accurately than the Ghidra module. | `AL-255__FM-1-RE/docs/04-toolchain-and-vendoring.md:30` | observed (community) |
| IDA module | `donlon/jieli-ida`, MIT, work in progress | `sbegueria__fm1-dev-wiki/docs/Tools.md:64` | inferred |
| Open disassembler | `pi32v2-isa` (Python) and `llvm-objdump` from `pi32v2-llvm` | section 5.1 | observed (project pages) |

### 5.4 Conclusion for FM1box

- **Preview of firmware built from source**: compile the same C for WebAssembly with a simulated board layer. This is
  what M-VAVE and every community base already do, and it fits an Electron app directly. It does not reproduce the
  closed engine, Bluetooth or device timing.
- **Running a finished `.fwsc`**: only an instruction-level emulator can do it. fm1-emu is the one credible option
  found (MIT, Rust, compiles to WebAssembly). Its accuracy, its coverage of FM1 Open, and its source have not been
  inspected for this report.
- **QEMU, Unicorn and Ghidra's emulator are not options** for this CPU today.

---

## 6. Licences

### 6.1 `m-vave__fm1_open` and each SDK component

| Component | Licence and terms | Evidence |
| --- | --- | --- |
| APP sources (`app/`, `build.bat`, `sdk/Build.ps1`, `tools/`, workbench template, SDK headers) | **GPL-3.0-only with an additional linking permission** (GPLv3 section 7) that allows conveying the app linked with the FM1 binary SDK | `m-vave__fm1_open/LICENSE.md:5,9-13`; SPDX line `m-vave__fm1_open/sdk/Build.ps1:1` |
| `sdk/lib/libfm1_engine.a` (closed engine and platform) | **Proprietary, M-VAVE permission.** Free to download, link, build, install and run **on M-VAVE FM1 devices**; may be redistributed in binary form, commercially or not, with the notices and `THIRD_PARTY.md`. No source. No warranty. Contains micro-ecc (BSD-2-Clause) and JieLi AC79 SDK material (Apache-2.0) and FreeRTOS (MIT) notices. | `m-vave__fm1_open/THIRD_PARTY.md:16-17,27-35,41,59-65` |
| `sdk/lib/libc.a` | Newlib-derived; newlib's notices reproduced | `m-vave__fm1_open/THIRD_PARTY.md:14` |
| `sdk/lib/libcompiler_rt.a` | compiler-rt; MIT / University of Illinois-NCSA | `m-vave__fm1_open/THIRD_PARTY.md:15` |
| `sdk/tools/pack/uboot.boot`, `ota.bin`, `cfg_tool.bin`, `boot-config.bin` | Distributed by M-VAVE under **Apache-2.0**; binary redistribution allowed with the licence and notices | `m-vave__fm1_open/THIRD_PARTY.md:19-20,39` |
| `sdk/firmware/FM-1_015.fwsc` (stock V15 recovery image) | Distributed by M-VAVE under **Apache-2.0** | `m-vave__fm1_open/THIRD_PARTY.md:20,39` |
| `sdk/Package.cs` (packer) | **MIT**, derived from kagaimiq's jl-misctools | `m-vave__fm1_open/sdk/Package.cs:1-4`; `m-vave__fm1_open/THIRD_PARTY.md:13` |
| Open synth sources (`third_party/synth/`, `web/synth/`) | Open303 MIT; DaisySP/Plaits MIT; stmlib MIT; emu2149 MIT; SEA codec MIT; MSFA/Dexed **Apache-2.0** | `m-vave__fm1_open/THIRD_PARTY.md:7-12` |
| Factory DX7 bank (`app/fm_factory.inc`) | Extracted from the V15 image; Apache-2.0 | `m-vave__fm1_open/THIRD_PARTY.md:21` |
| JieLi Windows toolchain 2.5.3 | Not part of the repository. **Terms unknown** (section 4.2). | n/a |
| WASI SDK 27 | Not part of the repository; downloaded at build time. Licence not checked here. | `m-vave__fm1_open/tools/Build-Web.ps1:50-52` |

Consequences for FM1box:

- Firmware built on FM1 Open is GPL-3.0: FM1box must be able to hand the user the corresponding app source and build
  scripts. The official build enforces a source URL for distribution builds (`m-vave__fm1_open/sdk/Build.ps1:281-287`).
- The closed engine may be bundled, but only for FM1 devices, and `THIRD_PARTY.md` must travel with it.
- The JieLi toolchain should be downloaded on the user's machine at set-up, not shipped inside FM1box, until its
  terms are known.

### 6.2 Other repositories read

| Repository | Licence | Evidence |
| --- | --- | --- |
| `sbegueria__fm1-dev-wiki` | Text CC BY-SA 4.0; code sketches CC0 1.0 | `sbegueria__fm1-dev-wiki/LICENSE.md:1-5` |
| `AL-255__FM-1-RE` | WTFPL v2 | `AL-255__FM-1-RE/LICENSE:1-4` |
| `Quixotic7__MvaveFM1Unbricker` | MIT | `Quixotic7__MvaveFM1Unbricker/LICENSE:1-3` |
| `charlesvestal__fm1-base` | MPL-2.0 | `charlesvestal__fm1-base/LICENSE:1` |
| `maxfridbe__mvave-fm1` | MIT | `maxfridbe__mvave-fm1/README.md:74-75` |
| `sabliran__sloop-web-emu`, `Quixotic7__FM1VST`, `hugelton__Felucca`, `isod89__sloop-fm1`, `zvenson__dinghy`, `MPASTEAU__FM-Stud1o-FM-1-Firmware` | GPL-3.0 | each repository's `LICENSE` |
| `Quixotic7__RemoteFM1` | Firmware and protocol MPL-2.0; the rest GPL-3.0-only | `Quixotic7__RemoteFM1/LICENSING.md:3-17` |

---

## Verified / Unverified / Unknown

| Topic | Verified (official source, or measured by me) | Unverified (community report or inference) | Unknown |
| --- | --- | --- | --- |
| Chip | JieLi AC791N / WL82 family | Two cores | Exact part number; package |
| CPU | pi32v2, 32-bit little-endian ELF, machine 241, `-mcpu=r3 -mfprev1` | Hardware single-precision FPU (disputed); 16-bit instruction words | Official ISA documentation (none public) |
| Clock | 24 MHz timebase in code | 24 MHz crystal; 360 MHz (V15 boot) or 320 MHz (V16 boot) | Clock under FM1 Open's boot head |
| RAM | 512 KiB window at `0x01C00000`; 523,596 bytes linkable; 28,672 bytes of cache-RAM; no SDRAM linked | 578 KB total on-chip SRAM | Whether SDRAM exists in the package |
| Flash | 1 MiB; XIP at `0x02000000`; app entry `0x02000120`; both layouts in section 1.5 | JEDEC IDs `856014` and `B36014` | Die inside the package or separate chip; free app space in an FM1 Open build |
| Boot | `uboot.boot` at flash `0xA0`; `ota.bin` update loader in every package | RAM load addresses `0x01C02000` and `0x01C0A800`; mask ROM at `0xFFC00000` | Meaning of the `PRCT` record; any hardware write protection |
| Display | ST7789, 240×240, RGB565, SPI1 with DMA, 16-row band rendering | No tearing line; 60 Hz panel rate | App redraw rate |
| Controls | 14 named buttons, 27 keys (F3–G5), 7 encoders, MASTER pot, 41 LEDs, 10 kHz scan | Encoder panel labels; extra PLAY and power LEDs | Encoder push switches (none evidenced) |
| Audio | Stereo, 24-bit, 128-frame blocks, 44,100 Hz nominal, 44,118 Hz hardware constant, I2S on ALNK0 | External CS4344 DAC | DAC part; exact analogue chain |
| MIDI | USB in/out, DIN/TRS in only, BLE in/out; SysEx protocols in section 2.4 | TRS on UART1 PH8 at 31,250 baud | Stock firmware's own SysEx set |
| Storage | No SD card, no filesystem; FM1 Open project, sample and DX7 layouts | n/a | Stock preset format |
| USB IDs | Update loader `4D4A:4155` (descriptor found in `ota.bin`); ROM mode `4C4A:8057` (community code) | Stock normal mode `4C4A:C755` (captures) | Normal-mode ID of FM1 Open V14 |
| Package | `.fwsc` format, CRC-16/XMODEM, both cipher keys, no signature; stock V15 parsed with all CRCs matching | Stock V16 size and hash | n/a |
| Update | SysEx pull protocol, two steps, `0xE0000000` / `0xF0000000` end markers | Stock loader rewrites the boot head | Behaviour on hardware of an FM1box-built package |
| Toolchain | JieLi Windows 2.5.3, clang 4.0.1, 22 files hash-pinned; URL live, 52.9 MB; Linux toolchain URLs live, 26 MB | Community CI built Felucca-family firmware on Linux x64 | JieLi toolchain licence terms |
| Build | PowerShell build, steps, artifacts; packer is open C# | Windows x64 build works (documented, not run here) | Any FM1 Open build off Windows; open toolchain with `libfm1_engine.a` |
| Emulation | Vendored projects are host recompiles, except the fm1-emu wrapper | fm1-emu runs stock `.fwsc`; no QEMU or Unicorn target | fm1-emu accuracy and FM1 Open support |
| Licences | GPL-3.0-only plus linking exception; engine FM1-only binary grant; Apache-2.0 boot files | n/a | JieLi toolchain terms; WASI SDK terms not checked |

---

## Blockers and what resolves them

| # | Blocker | Why it matters | What resolves it |
| --- | --- | --- | --- |
| 1 | **The official SDK builds only on Windows x64.** | FM1box cannot build FM1 Open firmware on Linux x64 or Linux ARM64 with the shipped scripts. | Decide the target matrix. Options: support FM1 Open on Windows only; or port `Build.ps1` to JieLi's Linux toolchain and test on Linux x64 (the manifest hash pin must be replaced, and the output re-validated); or build on a community base instead. |
| 2 | **No JieLi toolchain for Linux ARM64.** | Native ARM64 builds need either CPU emulation of the x86-64 toolchain or the open `pi32v2-llvm`. | A spike on an ARM64 machine: (a) run the pinned JieLi Linux toolchain under `qemu-user`; (b) build a community base with `pi32v2-llvm` `linux-arm64`; compare the outputs with an x86-64 build. |
| 3 | **JieLi toolchain licence terms are unknown.** | Bundling the toolchain in an installer may not be allowed. | Read the licence shown by the 2.5.3 installer and any file inside the Linux archive, or ask JieLi or M-VAVE. Until then, download at set-up and verify by SHA-256. |
| 4 | **The engine, RTOS, USB and Bluetooth are a closed binary**, usable only on FM1 devices. | AI-generated firmware on FM1 Open can change the app layer only. It cannot be run in a host simulator with the real engine. | Accept the app-layer scope for FM1 Open, or target an open base (fm1-base MPL-2.0, Felucca GPL-3.0) where everything is source. This is a product decision. |
| 5 | **Free flash and RAM in an FM1 Open build are unmeasured.** | The app image limit is 453,921 bytes including the closed engine; the room left for generated code is unknown. | Run one official build on Windows x64 and read `firmware-report.json` and `package-report.json`. |
| 6 | **Nothing here was validated on hardware.** The official build itself records `hardware_validated=false`. | A wrong package can leave a unit that needs USB recovery. | A test unit, a full-flash backup first (Unbricker or M-Flasher), then one install of an unmodified official build, then of a modified one. Keep the recovery path rehearsed. |
| 7 | **Recovery depends on the mask-ROM mode and a correct boot head.** FM1 Open ships a different `uboot.boot` (14,488 bytes) from stock V15 (14,384 bytes), and the stock loader is reported to rewrite the boot head. | Switching firmware families may change the boot head; recovery tools are written against V15. | Confirm on a test unit what an FM1 Open install writes below `0x4000`, and that the Unbricker's `full-restore` returns the unit to V15. |
| 8 | **Exact SoC part, package, flash placement and DAC part are unknown.** | Low impact on software; matters for documentation and for any hardware claims FM1box makes. | A clear board photo and the vendor datasheet, or M-VAVE's confirmation. |
| 9 | **Two flash chips and two LCD variants are in the field.** | Firmware that checks one JEDEC ID or sends a short LCD set-up fails on newer units. | Use FM1 Open's LCD initialisation; accept both `0x856014` and `0xB36014`; test on both variants if possible. |
| 10 | **Normal-mode USB ID of FM1 Open is unknown**, and the stock ID is from captures only. | Device detection by VID:PID alone is unsafe. | Detect by MIDI port name plus the identity query, as the official updater does; record `lsusb` output from a test unit. |
| 11 | **Instruction-level emulation rests on one third-party project** whose source was not available here. | "Run the built `.fwsc` before flashing" depends on fm1-emu's accuracy and maintenance. | Clone and review `joakimeriksson/fm1-emu`; test it with the stock V15 package and an FM1 Open build; confirm its MIT terms cover the parts FM1box would embed. |
| 12 | **JieLi download hosts are geo-blocked in some regions.** | Set-up can fail for some users. | Hash-pinned downloads with a clear manual fallback ("download elsewhere, drop the file here"). Mirroring depends on blocker 3. |
| 13 | **Stock firmware data formats are undocumented here**, and formats differ between firmwares. | Backup, migration and preset tools for stock units cannot be promised yet. | Decode the stock `USR` and `VM` regions from a backup, or limit the first release to FM1 Open formats. |
