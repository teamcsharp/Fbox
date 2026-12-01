# FM1box upstream inventory

Generated 2026-12-01. Machine-readable companion: `upstream-inventory.json` (same directory).

## 0. Method, scope and confidence

- **Sources:** 13 shallow clones under `c:\_tools\Fbox\vendor\upstream\<owner>__<repo>`, read-only. Nothing from them was built, executed or modified.
- **GitHub metadata:** unauthenticated REST API, `repos/OWNER/REPO` and `releases?per_page=5` per repo (so release lists show the 5 most recent only).
- **Citations** are repo-relative `path:line`. Where a section is tagged **(sweep)** the facts come from a delegated read-only sweep; a sample of those citations was re-opened and matched, but not every one was individually re-verified. Untagged facts were read directly.
- **Submodules were not fetched.** Felucca-Engines, felucca-bsp and all ~121 FM1VST cores are empty directories in these clones; anything inside them is marked absent/UNKNOWN.
- **Not covered here** (other agents): hardware/toolchain detail, thefirmwarehub.com.
- **Not legal advice:** the licence tables are an engineering reading of the licence files.

### Headline findings

1. **Only one repo uses the official SDK: the official repo itself.** A grep for `fm1_open`, `libfm1_engine`, `fm1_engine_render`, `fm1_screen_`, `fm1_controls_read` finds no API use in Felucca, FM Stud1o, SLOOP, Dinghy, fm1-base, RemoteFM1 or sloop-web-emu. The community ecosystem is built on a reverse-engineered bare-metal hardware layer (Felucca's HAL, later `felucca-bsp`) plus three Apache-2.0 JieLi AC79 SDK files fetched at build time.
2. **The official "open" firmware is open APP + closed engine.** On the device, the whole instrument (`fm1_engine_render` and every `groove_*` engine function) is in the proprietary `sdk/lib/libfm1_engine.a` (1,458,600 bytes). An open C implementation of the same engine API ships in `web/` and `third_party/synth/`, but the build uses it only for the WASM workbench.
3. **There are two incompatible API worlds** a code generator must choose between: the official `fm1_*` SDK (128-frame blocks, Q23, polling `fm1_controls_read`, band-DMA `fm1_screen_submit`) and the community `plat.h` / Felucca-HAL world (256- or 128-frame halves, own strip-canvas `cv_*` graphics).
4. **Named styles:** Felucca, SLOOP, Dinghy and FM Stud1o are located and cloned. **Skiff** (`illuminus5/skiff`) and **Melodee** (`keremimo/melodee`) are located by URL only, not cloned. **Groove OS** has no source repo in the 13 clones: it appears only as a credit link (groove-os.com) and a name in a catalogue.
5. **Licence hazards:** `AL-255/FM-1-RE` commits M-VAVE's stock firmware images under a WTFPL repo with no licence statement for them; SLOOP reserves rights on Felucca's assets; RemoteFM1 is mixed MPL-2.0/GPL-3.0-only, not plain GPL; the wiki repo has moved to `fm1-dev/wiki`.

---

## 1. Per-repository inventory

### 1.1 `m-vave/fm1_open` — official SDK + official open firmware ("FM1 Open V14")

| Field | Value |
| --- | --- |
| URL / owner | https://github.com/m-vave/fm1_open — M-VAVE (珠海笙科智能科技有限公司), `LICENSE.md:3` |
| Pinned commit | `4c7496daac04a95ff10d1afdcc8f9ead2dbabc41`, 2026-10-21T02:26:09+00:00 |
| Fork of | none (API `fork: false`) |
| Licence | APP sources: GPL-3.0-only with an FM1 SDK linking exception (`LICENSE.md:5,11`; SPDX tag in headers is `GPL-3.0-only WITH GPL-3.0-linking-exception`, `sdk/include/fm1.h:1`). `third_party/synth/*`: MIT (`third_party/synth/engine.h:1`). Engine binary: proprietary, FM1-device-only grant (`THIRD_PARTY.md:29-35`). Boot/update resources and `FM-1_015.fwsc`: Apache-2.0 (`THIRD_PARTY.md:39`). GitHub API reports `NOASSERTION`. |
| Languages | C, PowerShell, JavaScript, C# (`sdk/Package.cs`) |
| Build system | `build.bat` → `sdk/Build.ps1` (firmware) and `tools/Build-Web.ps1` (web). Firmware needs Windows x64 + JieLi Windows toolchain 2.5.3 (PI32v2 clang 4.0.1, `-mcpu=r3`), all 22 toolchain files hash-pinned (`README.md:40-42`, `sdk/Build.ps1:358-362`, `sdk/manifest.json:4`). Web build downloads WASI SDK 27 and compiles with `-DFM1_HOST_TEST -DFM1_OPEN_WEB` (`tools/Build-Web.ps1:44-52,80`). |
| Source availability | **Partial source + proprietary blobs** |
| Releases | `V14`: `FM1-Open-V14-Development-Kit.zip` (1,751,387), `FM1-Open-V14-Workbench.html` (2,543,243), `SHA256SUMS-V14` (193). `V12`: Development-Kit.zip (1,675,629), Workbench.html (2,435,522). No bare `.fwsc` asset in releases. |

**Binary blobs in the repo**

| Path | Bytes | What | Terms |
| --- | --- | --- | --- |
| `sdk/lib/libfm1_engine.a` | 1,458,600 | Device engine + platform, "ELF32 PI32v2 instrument and platform, no LLVM bitcode or DWARF" (`sdk/synth.json:67`) | Proprietary; may be linked/redistributed in binary form for M-VAVE FM1 devices (`THIRD_PARTY.md:29-35`) |
| `sdk/lib/libc.a` | 188,626 | Newlib-derived C runtime | Newlib notices (`THIRD_PARTY.md:14`) |
| `sdk/lib/libcompiler_rt.a` | 114,778 | compiler-rt | MIT / NCSA (`THIRD_PARTY.md:15`) |
| `sdk/firmware/FM-1_015.fwsc` | 699,956 | Stock V15 recovery firmware | Apache-2.0 per M-VAVE (`THIRD_PARTY.md:20,39`) |
| `sdk/tools/pack/uboot.boot` | 14,488 | Boot resource | Apache-2.0 (`THIRD_PARTY.md:39`) |
| `sdk/tools/pack/ota.bin` | 19,969 | Update loader | Apache-2.0 |
| `sdk/tools/pack/cfg_tool.bin` | 383 | JieLi config resource | Apache-2.0 (`THIRD_PARTY.md:19`) |
| `sdk/tools/pack/boot-config.bin` | 721 | Boot config | Apache-2.0 |

**Open vs closed split**

- **Open and compiled into device firmware:** everything under `app/` except `app/synth/` — UI (`app/screen.c`), MIDI routing (`app/midi_router.c`), SysEx transfer (`app/transfer.c`), project/storage (`app/project.c`, `app/samples.c`, `app/fm_library.c`), factory content (`app/presets.c`, `app/fm_factory.c`), board drivers (`app/board/audio.c`, `panel.c`, `device.c`, `lcd.inc`, `fm1_input.h`, `fm1_lcd_hw.h`). Source selection: `sdk/Build.ps1:347-349`.
- **Closed on device:** `fm1_engine_render` and the `groove_*` instrument, sequencer, mixer and effect functions, linked from `libfm1_engine.a` (`sdk/Build.ps1:346`; the audio ISR comment says "The library renders the instrument", `app/board/audio.c:42`).
- **Open but web-only:** `web/engine/{sound,sequencer,edit,effects,Simulator}.c`, `web/synth/*` (DX7, PSG, sampler, mixer, SEA codec), `third_party/synth/*` (303, 808, pluck, emu2149). `README.md:60`: "The web version builds from the included C sources."
- **Link guard:** `sdk/Build.ps1:93-99` fails the build if obfuscated application callbacks (`fm1_r_<hash>`), `fm1_io_trs_midi_enabled` or `fm1_app_sysex` are missing or weak. `sdk/synth.json:5` declares `"sealed_audio_api": true`. **Whether a custom APP can substitute its own engine on device is UNKNOWN** (not tested, not documented).

**Instruments (track sources)** — `enum groove_source { GROOVE_DX7, GROOVE_303, GROOVE_808, GROOVE_PSG, GROOVE_PLUCK, GROOVE_SAMPLE }` (`app/instrument.h:19-27`); UI names "DX7 FM", "BASS 303", "DRUM 808", "PSG", "PLUCK", "SAMPLER" (`app/screen.c:149`). Sizes: 8 tracks, 64 steps, 8 voices, 4 303 voices, 11 drums, 16 pads, 12 tone params (`app/instrument.h:10-18`).

All parameters are `fm1_param_t { const char *name; uint8_t max; uint8_t def; const char *const *names; }`, integers `0..max` inclusive (`app/synth/fm1_param.h:6-12`).

| Engine | Origin / licence | Files | Entry functions | Parameters: name (max, default) |
| --- | --- | --- | --- | --- |
| DX7 FM | MSFA / Dexed port, Apache-2.0 origin (`THIRD_PARTY.md:10`) | `web/synth/synth_dx7.h`, `dx7synth.c`, `dx7core.c`, `dx7note.c`, `dx7env.c`, `dx7lfo.c`; `app/fm_library.c`, `app/fm_factory.c` | `synth_dx7_create(uint8_t max_voices, uint32_t sample_rate, uint16_t block_samples)`, `synth_dx7_midi(...)`, `synth_dx7_render(synth_dx7_t*, int32_t *output, size_t samples)` (`web/synth/synth_dx7.h:26-55`) | 156-byte expanded DX7 patch; op 6 at offset 0, op 1 at 105 (`app/instrument.h:149`). 11 edit pages listed at `app/screen.c:138-148`. Extra controls: ADSR + enable, operator mask, mono (`app/instrument.h:154-160`). 128 programs, 16 factory (`app/fm_patch.h:5`). |
| BASS 303 | Open303, MIT (`THIRD_PARTY.md:7`) | `third_party/synth/bass303.c/.h`, `web/synth/voices.c` | `bass303_bank_note(b, mono, note, velocity, cents)`, `bass303_bank_render(b, mono, int32_t *out, int32_t *scratch)` (`third_party/synth/bass303.h:25-30`) | Cutoff (127, 64), Reso (127, 64), EnvMod (127, 64), Decay (127, 64), Accent (127, 64), Wave (1, 0), Tune (127, 64), Volume (127, 96), Drive (127, 0), DrvTyp (2, 1: OFF/SOFT/RAT), Slide (127, 21), AccDec (127, 7) — `third_party/synth/bass303.c:15-18` |
| DRUM 808 | DaisySP / Plaits drums, MIT (`THIRD_PARTY.md:8`) | `third_party/synth/drum808.c/.h`, `web/synth/voices.c` | `drum808_kit_trigger(d, part, velocity)`, `drum808_kit_render_st(d, left, right, rev, dly)` (`third_party/synth/drum808.h:19-27`) | 11 parts BD SD LT MT HT RS CP CB CY OH CH + KIT (`drum808.h:8`). Defaults — BD: Level 64, Tone 42, Decay 87, Tune 64, Attack 24, Pan 64. SD: Level 64, Tone 64, Snappy 89, Tune 64, Decay 108. Toms: Level 64, Tune 64, Decay 68/56/53, Sound TOM/CONGA. RS: Decay 40, Sound RIM/CLAVE. CP: Decay 64, Attack 32, Sound CLAP/MARAC. CB Decay 62, CY Decay 70, OH Decay 74, CH Decay 47. KIT: Level (100), Accent (127), Choke (2, 1: OFF/CH>OH/BOTH). Macros: `P(n,d)` = max 127, default d; `DR` = Drive (127, 0) + Dist (6, 0: DIODE, CLIP, SAT, BFZ, PDIST, FOLD, CRUSH); `SEND` = Rev (127, 0), Dly (127, 0), Pan (127, 64). Parameter counts per part: 8, 10, 9, 9, 9, 9, 10, 8, 8, 8, 8, kit 3. (`third_party/synth/drum808.c:17-36`) |
| PSG | emu2149, MIT (`THIRD_PARTY.md:11`) | `web/synth/psg.c`, `third_party/synth/psg.h`, `emu2149.c` | `psg_note(p, note, velocity, cents)`, `psg_render(p, int32_t *out, unsigned frames)` (`third_party/synth/psg.h:14-17`) | MODE (3, 0: YM/AY/NOISE/MIX), NOISE (31, 16), TUNE (48, 24), RELEASE (127, 32) — `web/synth/psg.c:13-15`. 8 voices (`psg.h:7`). |
| PLUCK | DaisySP String, MIT | `third_party/synth/pluck.c/.h` | `pluck_note(p, note, velocity, cents)`, `pluck_render(p, int32_t *out, unsigned frames)` (`third_party/synth/pluck.h:14-16`) | DECAY (127, 90), BRIGHT (127, 100), TUNE (48, 24), RELEASE (127, 35) — `third_party/synth/pluck.c:19-20`. 8 voices. |
| SAMPLER | M-VAVE; SEA codec MIT (`THIRD_PARTY.md:12`) | `web/synth/sampledrum.c`, `third_party/synth/sampledrum.h`, `app/synth/sampledrum.h`, `app/samples.c`, `sdk/include/fm1_sea.h` | `sampledrum_trigger(s, pad, velocity)`, `sampledrum_render(s, int32_t *out, unsigned frames)`, `sampledrum_bind(pad, data, bytes, frames, name)` (`third_party/synth/sampledrum.h:14-15`, `app/synth/sampledrum.h:24`) | Per pad: Level (127, 100), Tune (48, 24), Length (127, 127), Choke (4, 0), Variation (3, 1), Vel LPF (127, 96) — `web/synth/sampledrum.c:48-50`. 8 pads, 24 voices, bank 466,944 bytes, 228 bytes per 320-frame SEA chunk (`app/synth/sampledrum.h:7-13`). |

**Effects**

- Shared **reverb + delay** on send buses: `fm1_fx_configure`, `fm1_fx_render(left, right, rev, dly)` (`web/synth/mixer.h:26-35`, `web/engine/effects.c:1-18`). Project stores 4 bytes: reverb decay, delay time, feedback, return level (`app/instrument.h:180`); per-track sends 0..15 each (`app/instrument.h:169`). Delay byte encoding: 0..127 legacy, 128..136 tempo-synced 1/32T..1/4, 137..253 free 360..2040 ms, default 134 (`app/instrument.h:248-255`). Delay line 11,264 samples at 44.1 kHz / 8 (`web/synth/mixer.h:29-31`).
- **Master limiter** `fm1_master_process128` (`web/synth/mixer.h:18-24`).
- **Per-track LFO** for non-FM sources: rate, depth, target volume/pan, wave TRI/SQUARE/SAW UP/SAW DOWN (`app/instrument.h:154-163`, `app/screen.c:821-822`); rate maps to 0.05–20 Hz (`web/engine/sound.c:54`).
- `README.md:5` says "16 FX demos". Only the effects above were found in source; **what that phrase refers to is UNKNOWN.**

**Sequencer / arranger** — `struct groove_step { uint8_t note, velocity; uint16_t drums; }` with chord, gate, probability, tie and alt-tuning bits (`app/instrument.h:38-46`); 16 chords and 16 parameter locks (`app/instrument.h:47-53`); loop lengths 16/32/48/64 (`app/instrument.h:115-120`); arpeggiator per track (`app/instrument.h:98-104`); swing, metronome, count-in (`app/instrument.h:49-50`); step and realtime record, undo, copy/paste/clear/repeat (`app/instrument.h:282-304`); per-track tuning tables in cents (`app/instrument.h:54-75`); tempo 30–300 BPM and tap tempo (`README.md:16`). Implementation: `web/engine/sequencer.c`, `web/engine/edit.c`.

**Screens** — 19 page ids in `app/screen.c:126`: OVERVIEW, STEPS, FM_EDIT, FM_ENV, FM_LFO, TONE_EDIT, MIX, BLE, PROJECT, NAME, EFFECTS, SOURCE, ACTIONS, STEP_EDIT, RHYTHM, FM_QUICK, PRESET_BROWSER, ARP_EDIT, STARTUP. SEQ has 8 sub-pages "1/8 BASIC" … "8/8 TRACK ROLE" (`app/screen.c:164`); 20 action-menu entries (`app/screen.c:150-153`).

**How drawing is done** — there is no graphics library in the SDK. `app/screen.c` contains its own rasteriser: a 5-column bitmap font for digits and capitals (`app/screen.c:16-29`), `paint_fill` (`:51`), `text(x, y, s, scale, color, background)` (`:80`), `frame` (`:375`), `line` (`:382`), `knob` (`:417`). Pages are composed into a 240×16-pixel RGB565 band buffer (`PAINT_ROWS = 16`, `app/screen.c:30-35`), with per-band dirty left/right bounds, and each band is handed to `fm1_screen_submit` (`app/screen.c:1649-1691`). Colours are RGB565 constants (`app/screen.c:7-15`).

**MIDI** — DIN, USB and BLE in; USB and BLE out (`README.md:20`). Channels 1–7 → tracks 1–7, channel 10 → track 8 (`README.md:20`, `app/instrument.h:83`). Messages handled by the open engine: note on/off, program change, CC 1, 7, 10, 11, 72, 74, 75, 91, 120, 121, 123, pitch bend (303), clock F8, start/continue/stop, song position (`web/engine/sound.c:730-865`). Routing config `struct groove_midi_config` (`app/instrument.h:348-352`). SysEx: project transfer `F0 7D 'F' 'M' 02 cmd token-lo token-hi packed checksum F7`, MMC, and 163-byte DX7 single-voice dumps (`app/transfer.c:9-15,38-46`).

**Storage** — raw user-flash partition API (`sdk/include/fm1.h:141-167`); 16 project slots of a 4,064-byte v4 project that fits one 4 KiB sector (`app/instrument.h:164-166,186,193`); sample bank at offset 69,632, 466,944 bytes (`app/instrument.h:326-328`); four DX7 bank sectors and one tuning/preferences sector at the end (`app/instrument.h:329-334`); partition size `user_bytes = 536576` (`sdk/Build.ps1:346`).

---

### 1.2 `hugelton/Felucca` — community firmware "Felucca" 1.8.4

| Field | Value |
| --- | --- |
| URL / owner | https://github.com/hugelton/Felucca — Leo Kuroshita, Hügelton Instruments (`README.md`, copyright line) |
| Pinned commit | `a099e112dafc1654127ad5c9e560257dd0d31159`, 2026-11-27T22:33:28+09:00 |
| Licence | GPL-3.0-only (`LICENSING.md:3-6`). Submodules: Felucca-Engines MIT (`LICENSING.md:24-33`), felucca-bsp MPL-2.0 (`LICENSING.md:38-47`). Ports keep origin licences: msfa Apache-2.0, DaisySP and Rings MIT, snes_spc LGPL-2.1-or-later, built only with `FELUCCA_ADPCM=1` (`LICENSING.md:19-22`). Samples CC0. |
| Fork of | none. It is the root of the "Felucca family". README: "not actively maintained", successor project Fune (`README.md:5`). |
| Languages / build | C, Python, JS, assembly. `build.sh` → `tools/build.py`, unity build of `firmware/src/felucca.c`; JieLi pi32v2 clang 4.0.1 (Linux x86-64; Docker on macOS); needs AC79 SDK `uboot.boot`, `cfg_tool.bin`, `cfg/eq_cfg_hw.bin`, "not part of this tree" (`BUILDING.md:5-11,28-42`). Optional emscripten demo `web/emu/`. |
| Source availability | **Full source**, but two required submodules are **absent in this clone**: `firmware/engines` → `hugelton/Felucca-Engines` @ `9a304aa`, `firmware/bsp` → `hugelton/felucca-bsp` @ `9670b5d` (`.gitmodules`). No firmware blobs committed. |
| Releases | v1.8.4: `felucca-1.8.4.fwsc` (610,286), `felucca-1.8.4-app.bin` (518,556), `felucca-1.8.4-source.tar.gz` (5,998,804). v1.8.3, v1.8.2, v1.7.0, v1.6.1 follow the same three-asset pattern (sizes in the JSON). |
| Official SDK dependency | **None** (no grep hits). |

**Engines** — table in `firmware/src/engines.c:52-76`, display order at `:118-134`. Build defaults: `FELUCCA_SLICE 1`, `FELUCCA_FM4 0`, `FELUCCA_ADPCM 0` (`firmware/src/core.h:17,20,32`), so a default build shows 13 engines. Constants: `NVOICE 8`, `NPART 4`, `NSTEP 64`, `HALF_FRAMES 128` (`firmware/src/core.h:11-15`). The `engine_t` type lives in the absent submodule's `felucca_engine.h`; SLOOP's vendored copy shows its shape: `name`, `page_title[2]`, `param_desc_t edit[8]`, presets, `void (*note_on)(struct track *t, voice_t *v)`, `void (*render)(struct track *t, voice_t *v, int32_t *out, uint32_t n, const vmod_t *m)` (`isod89__sloop-fm1/firmware/src/core.h:160-170`).

| # | Engine | Source | In this clone? | Edit parameters (sweep) |
| --- | --- | --- | --- | --- |
| 0 | ANALOG | `firmware/engines/src/eng_analog.c` | absent (MIT submodule) | WAVE, DTN, MIX, NOIS, CUT, RES, DRV, KTR (from `web/editor.html:1699`) |
| 1 | DIGITAL (retired; `FELUCCA_FM4`) | `eng_digital.c`, `fm4_convert.c` | yes | ALG, R2, R3, R4, IDX, MDEC, FB |
| 2 | PHASE | `firmware/engines/src/eng_phase.c` | absent | UNKNOWN here |
| 3 | LOFI | `firmware/engines/src/eng_lofi.c` | absent | CHIP, WAVE, DUTY, CRSH, SWP, VIB, ARP, TONE (`web/editor.html:1717`) |
| 4 | SAMPLE | `eng_sample.c` | yes | SET, TUNE ±24, BITS, LOOP, CUT, DRV |
| 5 | VOICE (formant) | `eng_formant.c` | yes | VOWL, VOWL2, TALK, SHIFT ±12, BUZZ, BRTH, Q, RAND |
| 6 | TRIO | `firmware/engines/src/eng_trio.c` | absent | WAVE, INT2, INT3, DTN, MODE, CUT, RES, PW (`web/editor.html:1730`) |
| 7 | WHEEL | `firmware/engines/src/eng_wheel.c` | absent | REG, SUB, BODY, TOP, PERC, CLICK, DRV, ROTR (`web/editor.html:1736`) |
| 8 | GRAIN | `eng_grain.c` | yes | SRC, POS, SIZE, DENS, PTCH, SPRD, RAND, TONE |
| 9 | PHYS | `eng_phys.c`, `phys_dsp.c` (DaisySP), `phys_symp.c` (Rings) | yes | MODEL, STRC, BRIT, DAMP, POS, ACC, BOW, EXC |
| 10 | DRUM | `eng_drum.c`, `drum_voice.c` | yes | KIT, TUNE, TONE, DECY, SNAP, ACC, KICK, DRV |
| 11 | NOISE | `firmware/engines/src/eng_noise.c` | absent | MODE, COLR, FREQ, RES, TRK, DENS, DRFT, CRSH (`web/editor.html:1761`) |
| 12 | FM6 | `eng_fm6.c`, `fm6_core.c` (msfa) | yes | ALG 0–32, FB ±7, MLVL, MRAT ±16, MEG, VMOD ±7, DTUN, SLOT |
| 13 | SLICE (`FELUCCA_SLICE`) | `eng_slice.c` | yes | SRC, DIV, START, PTCH, MODE, REV, DCAY, TONE |
| 14 | ADPCM (`FELUCCA_ADPCM`, off by default) | `eng_adpcm.c`, `adpcm_dsp.c` | yes | INST, TUNE, SR, NOISE, ECHO, DELAY, FDBK, FIR |

**Effects (sweep)** — `firmware/src/fx.c`: per-track DIST and INSERT (OFF, SOFT, HARD, FOLD, FUZZ, CRUSH, PHASR, FLANG, CHOR); send buses CHORUS, DELAY, REVERB (ROOM/SPRING/HALL). `slicer.c`: OFF/GATE/STUT. `perform.c:48-49`: REPEAT 1/8, 1/16, 1/32, REVERSE, LPF, HPF, TAPE STOP, FREEZE, OCT UP, OCT DN, FLANGER, PHASER, REV THROW, ECHO THROW. `mod.c`: modulation matrix.

**Sequencer** — `seq.c`, `motion.c`, `song_chain.c`, `chord.c`, `midi_clock.c`; steps hold up to 4 notes, accent, slide (`firmware/src/core.h:165`); motion events (`core.h:239-240`); chain rows (`core.h:247-248`).

**Screens** — 45 entries in the `PAGES[]` table (`firmware/src/params.c:457-513`, counted), plus special screens HOME, MENU, NAME, layer, splash, UBOOT, count-in, confirm in `ui_draw.c`, `ui_menu.c`, `ui_name.c`, `ui_layer.c`, `ui_graph.c` (sweep).

**How drawing is done (sweep)** — no full framebuffer. `gfx.c` draws into a strip canvas of byte-swapped RGB565 (240×124 max) with `cv_begin`, `cv_rect`, `cv_line`, `cv_pset`, `cv_text`, then `cv_blit` → `lcd_blit(x, y, w, h, px)` / `lcd_fill` in `lcd.c` to an ST7789-class 240×240 panel on SPI1 with DMA. Fonts are anti-aliased Inter Tight rasterised at build time by `tools/gen_aa_font.py`.

**Input / main loop / audio (sweep)** — 10 kHz timer ISR scans the 11×6 matrix (14 buttons, 27 keys, 7 encoders); main loop runs `ui_input`, `ui_leds`, `ui_draw` at up to 60 fps; audio ISR `void fm1_alnk0_irq(void)` (`firmware/src/audio.c:112`) renders each 128-frame half in 32-sample control blocks, int32 Q15 engines shifted to 24-bit I2S.

**MIDI (sweep)** — USB MIDI and TRS MIDI IN; no Bluetooth or Wi-Fi. Clock INT/USB/TRS. CC 5, 7, 10, 71–75, 91, 93, 94 (`firmware/src/midi_control.c:216-219`). MIDI learn (`midi_learn.c`). Editor SysEx `F0 7D 46 4C <cmd> … F7` documented in `web/EDITOR_PROTOCOL.md` (112 KB).

**Storage (sweep)** — A/B 4 KiB sectors, magic "FELU" (`firmware/src/storage.c:15-29`); project formats FUN1..FUNA (`project.c:97-106`); user presets, FM6 voice bank, slice store.

**Dependencies** — `felucca-bsp` (`chip/`, `boards/fm1/`) for `fm1_audio.h`, `fm1_lcd_hw.h`, `fm1_input.h`, `fm1_flash.h`, `fm1_timer.h`, `fm1_irq.h`, `fm1_cpu1.h`, `crt0.S`, `libc.c`, `usb.c`, `ota.c` (sweep: `firmware/src/felucca.c:65-128`); `Felucca-Engines` for `felucca_engine.h`, `dsp.c` and six engines (`firmware/src/engines.c:5,29-41`).

---

### 1.3 `MPASTEAU/FM-Stud1o-FM-1-Firmware` — community firmware "FM Stud1o"

| Field | Value |
| --- | --- |
| URL | https://github.com/MPASTEAU/FM-Stud1o-FM-1-Firmware |
| Pinned commit | `dc4e58b9a3ff65bdb5dedd74f7411186bfc01092`, 2026-12-01T11:22:57+01:00 |
| Licence | GPL-3.0 (API); `LICENSING.md` is Felucca's, lightly edited (sweep) |
| Fork of | Source-level fork of Felucca: "This fork is based on Felucca 1.6.1" (`README.md:32-35`). GitHub `fork: false`. |
| Build | `build.sh` → `tools/build.py`; JieLi pi32v2 clang; same three AC79 SDK files, hash-pinned (`tools/build.py:45-50`, sweep). Outputs `fm-stud1o.bin`, `fm-stud1o.fwsc`. Emscripten `web/emu`. Android companion app in `android/` (Gradle). |
| Source availability | **Full source**; `firmware/engines` submodule (Felucca-Engines) absent in this clone; hardware layer vendored in `firmware/hal` (20 files). No firmware blobs. `android/gradle/wrapper/gradle-wrapper.jar` (47,505 bytes) is committed. |
| Releases | none; no prebuilt firmware anywhere in the repo |
| Official SDK dependency | **None** |

- **Name / version:** `FW_NAME "FM Stud1o"` (`firmware/src/core.h:11`); `FELUCCA_VERSION "v0.1"` (`firmware/src/felucca.c:55`). The README's remark that the firmware "still reports" 1.6.1 does not match that string.
- **Scale:** `NPART 8`, parts 5–8 "light: no PHYS, no GRAIN" (`firmware/src/core.h:26-28`); patterns up to 256 steps, 32 patterns per track (sweep: `core.h:26-36`, `pstore.c:16`).
- **Engines (sweep):** Felucca's set with a local GPL copy of PHASE (`firmware/src/eng_phase.c`) and a new **GROWL** engine (`firmware/src/eng_growl.c:94`: WAVE, RATIO, FM, FB, CUT, RES, DRV, SUB) in slot 14 in place of ADPCM. ANALOG, LOFI, TRIO, WHEEL, NOISE come from the absent MIT submodule.
- **Effects (sweep):** Felucca's DIST, INSERT, SLICER and sends, plus 4-band EQ (`fx_eq.c`), compressor per track and master (`fx_comp.c:50,90`), sidechain duck (`fx.c:1300`), and a per-track FX order over 120 permutations (`params.c:69-79`).
- **Screens (sweep):** 53 `PAGES[]` entries (`firmware/src/params.c:492-565`, not re-counted) plus special screens; new UI files `ui_pattern.c`, `ui_drumlane.c`, `ui_graph_eq.c`, `ui_graph_fx.c`, `ui_graph_more.c`.
- **Drawing (sweep):** Felucca's strip canvas (240×142) with extra primitives `cv_frame`, `cv_rrect`, `cv_alpha`, `cv_keycap` (`firmware/src/gfx.c:253-801`); panel driven in RGB444 (`firmware/src/lcd.c:13-17,164`).
- **MIDI (sweep):** USB MIDI + UAC1 audio in + CDC console (`firmware/src/usb.c:3-20`); TRS in; CC map extended with CC70–77 knobs, CC117–119 transport, CC102–104 mixer strip (`midi_control.c:242-449`).
- **Storage (sweep):** Felucca store plus `projfs.c` ("HPRJ" records at 0xB4000, 40 sectors, 32 ids).
- **HAL prototypes (sweep):** `fm1_audio_init(int32_t*, uint32_t half_words, void (*isr)(void), uint32_t prio)` (`firmware/hal/fm1_audio.h:43`); `fm1_lcd_send_cmd(uint8_t)` / `fm1_lcd_send_data(const void*, uint32_t)` (`fm1_lcd_hw.h:70,78`); `fm1_input_tick`, `fm1_enc_take`, `fm1_input_edges` (`fm1_input.h:527-633`); `fl_erase4k`, `fl_write` (`fm1_flash.h:236,244`).

---

### 1.4 `isod89/sloop-fm1` — community firmware "SLOOP" 2.8.5

| Field | Value |
| --- | --- |
| URL | https://github.com/isod89/sloop-fm1 |
| Pinned commit | `bac9c05ea7627449405aa10e48da21d75b6c8c56`, 2026-11-03T21:35:21-05:00 |
| Licence | GPL-3.0-only for code. `LICENSING.md` is Felucca's file and keeps Felucca's assets "all rights reserved" with a GPL §7 exception (sweep: `LICENSING.md:1-9,29-41`). Bundled: msfa Apache-2.0, DaisySP/Rings MIT, CrispyZebra GPL-3.0 (`eng_phase.c`), CC0 samples, Terminus OFL, Fukiai MIT (`LICENSING.md:45-54`). |
| Fork of | Source-level derivative of Felucca: "based on Felucca by Leo Kuroshita" (`README.md:4`); `FELUCCA_VERSION "SLOOP 2.8.5"` (`firmware/src/ui.c:6`). GitHub `fork: false`. |
| Build | `build.sh` → `tools/build.py` (`-Os`), `build-sloop.ps1` through WSL; three AC79 SDK files hash-pinned (sweep: `tools/build.py:40-50`); `tools/build_preview.py` builds a wasm preview of the engine. |
| Source availability | **Full source**, self-contained: every engine and the HAL (`firmware/hal`, 20 files) are in-tree, no submodules. |
| Committed binaries | `docs/firmware/sloop-2.8.5.fwsc` (610,076), `docs/webapp/editor/sloop-preview.wasm` (796,155) |
| Releases | v2.8.5: `sloop-2.8.5.fwsc` (610,076), `sloop-editor-2.8.5.html` (966,079); v2.8.4, v2.8.3, v2.8.1, v2.8 likewise |
| Official SDK dependency | **None** |

- **Constants:** `NVOICE 8`, `NPART 3`, `NTRK 4`, `TRK_DRUM 3`, `NSTEP 64`, `HALF_FRAMES 256` (`firmware/src/core.h:9-16`). Package id `FM-1_900` (`firmware/src/felucca.c:38`).
- **Engines (sweep; table at `firmware/src/engines.c:91-99`):**

| Engine | Defined at | Edit parameters (range, default where known) |
| --- | --- | --- |
| ANALOG | `eng_analog.c:169` | WAVE 0–4, DTN 0–127 (10), MIX (64), NOIS (0), CUT (90), RES (30), DRV (0), KTR (64) |
| DIGITAL | `eng_digital.c:156` | ALG 0–7, R2–R4 0–14 (1), IDX (60), MDEC (60), FB (0) |
| PHASE | `eng_phase.c:194` | WAVE 0–7, WAVE2 0–8, DCW (60), ENV (64), DTN, LINE 0–1, SUB |
| LOFI | `eng_lofi.c:229` | CHIP 0–4, WAVE 0–4, DUTY (64), CRSH, SWP, VIB, ARP 0–3, TONE (127) |
| SAMPLE | `eng_sample.c:250` | SET, TUNE ±24, BITS, LOOP 0–1 (1), CUT (127), DRV |
| VOICE | `eng_formant.c:227` | VOWL, VOWL2 (64), TALK, SHIFT ±12, BUZZ (64), BRTH (10), Q (64), RAND |
| TRIO | `eng_trio.c:390` | WAVE 0–15, INT2 ±24, INT3 ±24 (−12), DTN 0–50 (6), MODE 0–3, CUT (80), RES (40), PW (64) |
| WHEEL | `eng_drawbar.c:287` | REG 0–15 (4), SUB/BODY/TOP ±8, PERC 0–6, CLICK (40), DRV, ROTR 0–2 (1) |
| GRAIN | `eng_grain.c:452` | SRC, POS (32), SIZE (80), DENS (80), PTCH ±24, SPRD (30), RAND (10), TONE (127) |
| FM6 | `eng_fm6.c:397` | ALG 0–32, FB ±7, MLVL ±64, MRAT ±16, MEG, VMOD ±7, DTUN, PTCH |
| PHYS | `eng_phys.c:263` | MODEL, STRC (64), BRIT (80), DAMP (80), POS (20), ACC (90), BOW, EXC |
| NOISE | `eng_noise.c:286` | MODE 0–3, COLR (64), FREQ (80), RES (30), TRK (64), DENS, DRFT, CRSH |
| SLICE | `eng_slice.c:403` | not built by default |
| Drums | `drums.c:289,486`, `drum_synth.c` | GM sample kit + synthesised kits, 6 voices, 16 lanes |

- **Effects (sweep):** per-track DIST and INSERT (same nine types, `params.c:32`); chorus, tempo delay, FDN reverb (`fx.c:3-9`); SLICER; 27 punch-in effects (`punch.c:12,17-21`); master DUST, DUCK, FILT, ROLL; texture beds.
- **Sequencer (sweep):** `seq.c` in the ISR; 24 parameter locks, micro-timing −32..31 (`core.h:222-224`); 15 arp modes, 16 scales; arranger with 16 steps and 4 scenes (`arranger.h`); song sections (`ui_song.c`).
- **Screens (sweep):** 39 `PAGES[]` entries (`firmware/src/params.c:396-441`) in families HOME, ENV, LFO, FX, SCL, EDIT, GLO, SAVE, ARP, SEQ, TRK; plus studio views (`ui_studio.c`), menu (`ui_menu.c`), 12 visualisers (`ui_vis.c`), splash, USB rescue (`recovery.c`).
- **Drawing (sweep):** strip canvas `cv_px[240*124]`, `cv_begin`/`cv_rect`/`cv_line`/`cv_pset`/`cv_text`/`text_w`/`draw_text_box` (`firmware/src/gfx.c:184-309`), `lcd_fill` / `lcd_blit` (`firmware/src/lcd.c:68,89`); Terminus 8×16 bold.
- **MIDI (sweep):** USB class-compliant, VID 0x1209 / PID 0x0001 (`firmware/src/usb.c:8`); TRS via UART1 at 31,250 baud (`midi_uart.c:3-8`); clock in/out; CC map at `README.md:386-399`; editor SysEx protocol v1–v12 (`web/EDITOR_PROTOCOL.md:1-30`). No Bluetooth or Wi-Fi (`LICENSING.md:71`).
- **Storage (sweep):** A/B sectors with CRC; projects from 0x97000, settings 0xFC000 (`storage.c:55-66`); project magic "FUN6"; flash ids 0x856014 and 0xB36014 (`firmware/hal/fm1_flash_id.h:4-9`).

---

### 1.5 `zvenson/dinghy` — community firmware template "Dinghy" 0.6.1

| Field | Value |
| --- | --- |
| URL | https://github.com/zvenson/dinghy (homepage https://fm1.designburgapps.com) |
| Pinned commit | `14cda7a85d867d9fce7fdc1359b811866cad360e`, 2026-11-26T08:56:47+01:00 |
| Licence | GPL-3.0-only (sweep: `LICENSING.md:1-3`); `firmware/src/screen_mirror/` MIT; Terminus OFL; logo all rights reserved (`LICENSING.md:29-30`) |
| Fork of | "based on Felucca … with its platform as SLOOP (isod89) carries it: it keeps that platform and throws away the rest" (`README.md:22-24`). GitHub `fork: false`. |
| Build | `build.sh` → `tools/build.py` (`-Os`); `--board smk37 --model pro|elite|mke`; host mode `cc -DDINGHY_HOST` on `tests/host.c` producing WAV + PPM (sweep) |
| Source availability | **Full source**; HAL vendored (`firmware/hal`, 19 files); no committed binaries |
| Releases | v0.6.1: `dinghy-0.6.1.fwsc` (612,256), `-smk37.fwsc` (651,327), `-smk37-elite.fwsc` (651,327), `-smk37-mke.fwsc` (651,323), `SHA256SUMS`. Also v0.6, v0.5, v0.4, v0.3. |
| Official SDK dependency | **None** |

- **Instrument:** 4-voice sine; `static void app_audio(int32_t *out, uint32_t n)` (`firmware/src/dinghy.c:76`). `FS 44100u`, `HALF_FRAMES 256u` (`firmware/src/platform.c:105-106`). Stereo interleaved Q15, scaled by MASTER, shifted to 24-bit (sweep: `platform.c:366-389`).
- **No effects, no sequencer.** `kit_clock.h` offers a 24 PPQN clock helper (sweep).
- **Screens (sweep):** main view and GLOBAL page (`firmware/src/dinghy.c:210-265`); platform screens for crash, UBOOT, USB rescue, OTA progress, loader.
- **Graphics API (sweep):** `lcd_fill(x,y,w,h,c)` (`firmware/src/lcd.c:87`), `lcd_blit(x,y,w,h,const uint16_t*)` (`:109`); `cv_begin(w,h,bg)`, `cv_rect`, `cv_line`, `cv_pset`, `cv_text(x,y,font,s,c)`, `text_w`, `cv_blit(x,y)`, `draw_text_box` (`firmware/src/gfx.c:58-171`); fonts `FONT_S` 16 px, `FONT_L` 32 px.
- **App contract (sweep):** `fm1_cstart` → `app_main()`; the app calls `platform_poll()`; `midi_get(&st,&d1,&d2)` / `midi_send(st,d1,d2)` (`platform.c:294,306`); `settings_load/save`, `blob_load/save`, `slot_load/save` (`platform.c:244-252`).
- **Documentation worth reading:** `docs/API.md` (app contract, memory budget 568 KB code / 96 KB RAM / 336 KB pool / 24 KB stack), `docs/RULES.md` (integers only, no FPU, no 64-bit division, ISR budget 5.8 ms per 256 frames), `docs/MAKE-IT-YOURS.md`, `docs/NEWER-FM1-SCREEN.md`, `docs/SMK37.md`.

---

### 1.6 `charlesvestal/fm1-base` — community platform, template, host simulator, browser emulator

| Field | Value |
| --- | --- |
| URL | https://github.com/charlesvestal/fm1-base |
| Pinned commit | `0a31f39f6cf4d263e34debda6ebf03375c799ffb`, 2026-11-29T17:31:02+01:00 |
| Licence | MPL-2.0 file by file; "Your own files, such as an app built on fm1-base, may use any licence, closed ones included" (`LICENSING.md:3-5`). `link/` (Ableton Link) GPL-3.0-only, opt-in (sweep: `LICENSING.md:18-22`). FatFs BSD-style, AOSP SBC Apache-2.0, uECC BSD-2-Clause, fonts OFL-1.1, m-bootloader MIT. |
| Fork of | none on GitHub. "Felucca, the firmware this base grew from, and felucca-bsp, which it is built on. Much of fm1-base is his code, used under MPL-2.0 with his permission" (`CREDITS.md:3-5`). |
| Build | `tools/build.py APP [--host|--web|--rfm1]`; JieLi pi32v2 clang or experimental open pi32v2-llvm; `cc` for host, `emcc` for web; per-app `fm1.toml`; emits `firmware.json` (sweep: `tools/build.py:6-16,380-400`) |
| Source availability | **Full source** for the base; `bsp/` submodule (felucca-bsp) absent in this clone. Optional JieLi Bluetooth/Wi-Fi binary libraries are external and "never in this repository" (sweep: `LICENSING.md:120-122`). |
| Committed binaries | `web/m-bootloader/fm1-uboot-2.4.boot` (13,760), `fm1-uboot-2.4.fwsc` (18,676), both MIT |
| Releases | none |
| Official SDK dependency | **None.** Two textual mentions only: radio start-up tables credited to M-VAVE `fm1_open` (`LICENSING.md:61`), and a URL in `tools/bt/ble_rf_capture.py:643` (sweep). |

- **App contract** (`template/app.h:29-35`): `void app_init(void)`, `void app_render(int32_t *lr, uint32_t n, uint32_t master_q12)` ("audio interrupt: n stereo frames, 24-bit"), `void app_panic(void)`, `void app_ui_init(void)`, `void app_frame(void)` (about 60 Hz), `void app_input_only(void)`, `void app_say(const char *a, const char *b)`. `APP_BLOCK 256u` (`template/app.h:11`).
- **Input** (`include/plat.h:56-71`): `enum { B_FX, B_SEL, B_ENV, B_LFO, B_EDIT, B_GLO, B_HOME, B_SAVE, B_ARP, B_SEQ, B_PLAY, B_REC, B_OCTDN, B_OCTUP, NB }`, `enum { EN_SELECT, EN_ALGO, EN_PRESET, EN_K1, EN_K2, EN_K3, EN_K4, NE }`, `NKEYS 27`; `uint32_t plat_ms(void)`, `uint32_t plat_buttons(void)`, `uint32_t plat_keys(void)`, `int32_t plat_enc(int role)`, `uint32_t plat_master(void)` (0..4096). Velocity/pressure via `lib/touch.h` (sweep).
- **Display (sweep):** `device/lcd.c` `lcd_fill` (`:102`), `lcd_blit` (`:127`); `device/gfx.c` strip canvas, default 240×144, with `cv_begin` (`:64`), `cv_band`, `cv_blit`, `cv_pset`, `cv_rect`, `cv_line`, `cv_text(x,y,font,s,c)` (`:216`), `text_w`, `draw_text_box`.
- **MIDI / radio / storage (sweep):** `plat_midi_in/send/out/rt` (`plat.h:119-140`), USB MIDI host, SysEx send, BLE MIDI peripheral and central (`plat.h:169-289`), A2DP out, Wi-Fi and Ableton Link; raw flash `plat_data*` (`plat.h:600-640`), store objects up to 3,840 bytes (`plat.h:800-810`), files, SD + FatFs, USB disk mode; second core `plat_cpu2_*` (`plat.h:1000-1018`).
- **Host simulator and browser emulator (sweep):** `host/plat_host.c` implements `plat.h` on the host and is driven by a script (press, key, turn, midi, shot), writing WAV and PNG; the same file is compiled by emcc for the browser (`web/emu/emu_web.c`), exporting `web_render`, `web_fb`, `web_key`, `web_enc`, `web_buttons`, `web_midi_in` and others. **Host recompile, no instruction emulation.**
- **Examples (sweep):** template (one sine/triangle voice), `examples/ble_own`, `examples/link`, `examples/sd`, `examples/wifi`. No full synth engine.
- **Credits relevant to named styles:** Melodee (Kerem Kilic) for LZMA boot images and store design (`CREDITS.md:8-13`, sweep); "The idea of running FM-1 firmware in the browser: Groove OS by Peter Gombos (no code from it)" (`CREDITS.md:33-34`).
- **Caveat stated by the project:** its own Wi-Fi stack "is not a clean-room implementation" (sweep: `LICENSING.md:90-94`).

---

### 1.7 `Quixotic7/RemoteFM1` — remote-panel firmware, host library, web site

| Field | Value |
| --- | --- |
| URL | https://github.com/Quixotic7/RemoteFM1 |
| Pinned commit | `59cdd25537396ac59719aab177a040241933d0be`, 2026-11-30T19:56:22-08:00 |
| Licence | **Mixed.** `firmware/` and `proto/rfm1.h`: MPL-2.0 from v0.2 (`LICENSING.md:5-10`). Host library portable core and some site modules: MPL-2.0 (`LICENSING.md:11-14`). Everything else: GPL-3.0-only (`LICENSING.md:15-19`). GitHub API reports GPL-3.0 from the root `LICENSE`. |
| Build | `build.sh` patches a copy of `base/` (fm1-base submodule) with `firmware/patches/fm1-base` (12) and `firmware/patches/felucca-bsp` (9) (sweep: `build.sh:4-7`) |
| Source availability | **Full source** for its own code. The firmware "links JieLi's Bluetooth library (Apache-2.0, a binary)" (`LICENSING.md:7-8`), not in the tree. |
| Committed binaries (sweep) | `web/installer/firmware/`: 24 `.fwsc` of RemoteFM1 itself (610,594–614,938 bytes each); `web/installer/smk37/firmware/`: 6 `.fwsc`; `web/installer/smk37/emu/app.wasm` (248,431); `web/site/fw/fizz-0.12.0-beta.19.rfm1` (1,593,432); `web/site/fw/s1vave-1.0.rfm1` (289,265, licence UNKNOWN); test fixtures |
| Releases | v0.4.0: `remote-0.4.0.fwsc`, `remote-usb-0.4.0.fwsc`, `remote-wifi-0.4.0.fwsc` (614,938 each), plus `LICENSE`, `LICENSES.zip`, `LICENSING.md`, `SHA256SUMS`. v0.3.6–v0.3.3 similar. |
| Official SDK dependency | **None** (one catalogue URL only) |

- **What it is (sweep):** firmware that forwards the panel to a host and displays the host's screen and LEDs; standalone it is a DX7 (saadet FM6), MIDI controller and looper (`README.md:15-19,38-41`; `firmware/sa/sa_main.c:1-12`).
- **Protocol:** opcodes in `proto/rfm1.h:26-42` — host→device HELLO 0x01, SESSION 0x10, LEDS 0x11, TILES 0x12, PANEL_REQ 0x13, TOUCH 0x14, AUDIO_MODE 0x15, AUDIO 0x16, WIFI 0x17; replies HELLO_R 0x41, ACK 0x46, FRAME_ACK 0x52, PANEL_R 0x53, MIDI_IN 0x54, AUDIO_R 0x55, PANEL_EV 0x56, WIFI_R 0x57. Screen is sent as changed 16×16 tiles in RAW/FILL/PAL/RLE/COPY encodings (sweep: `rfm1.h:13-14,124-132`). Panel input is plain MIDI: keys on channel 16, buttons on channel 15, encoders CC 16–22, MASTER CC 7/39 (sweep: `rfm1.h:164-170,193-194`). Transports: USB-MIDI SysEx `F0 7D 52 46 …`, vendor bulk endpoint (libusb/WebUSB), BLE-MIDI, Wi-Fi TCP 7740 / UDP 7741 (sweep: `docs/PROTOCOL.md:15-24`).
- **Web engines (sweep):** `rfm1` runs a `.rfm1` (an FM1VST core compiled to wasm); `emu` is joakimeriksson/fm1-emu, an instruction-level AC791N / pi32v2 emulator with a JIT to wasm that runs unmodified `.fwsc`; `native` is FM1VST cores compiled by emcc. **The device itself does not run WASM.**
- **Host library (sweep):** `host/include/rfm/{codec,screen,session,panel,audio,fake,tiles_ref,macos}.h`, portable C99.

---

### 1.8 `Quixotic7/FM1VST` — plugin hosting FM-1 firmwares as cores

| Field | Value |
| --- | --- |
| URL | https://github.com/Quixotic7/FM1VST |
| Pinned commit | `c6f8de7b233ef4ef0343e4421083a8286ce57768`, 2026-11-25T00:20:43-08:00 |
| Licence | GPL-3.0 (root `LICENSE`); `third_party/wasm3` MIT; `core-api/rfm1_ext.h` MPL-2.0 (sweep) |
| Build | CMake; JUCE 8.0.15 via FetchContent, AU + VST3 + Standalone (`CMakeLists.txt:147-152`); Rust cdylib for the emulator core |
| Source availability | **Full source** for host and glue. All ~121 firmware cores under `cores/` are empty submodules here. No `.fwsc`, `.bin` or `.wasm` committed (sweep). |
| Releases | v0.7.0: `FM1VST-0.7.0-macOS-arm64.pkg` (44,403,797), `.zip` (45,213,964), `SHA256SUMS`. v0.6.2, v0.6.1, v0.6.0, v0.5.1. **macOS arm64 only.** |

- **Three mechanisms:**
  1. **Host recompile (main path):** "The emulator compiles the firmware's own C source against a host HAL" (`README.md:4`).
  2. **Instruction emulation:** `core-glue/fm1emu` wraps joakimeriksson/fm1-emu (MIT) which "emulates the FM-1's SoC instruction by instruction, so it runs an FM-1 update package (`.fwsc`) as the unit would: M-VAVE's stock firmware and the community firmwares, unchanged" (`core-glue/fm1emu/README.md:3-6`).
  3. **WASM interpretation:** `.rfm1` cores run under wasm3 (sweep: `docs/RFM1.md:3-9`).
- **Core ABI** (`core-api/fm1core.h`): `FM1P_LCD_W/H 240`, `FM1P_FS 44100`, `FM1P_BLOCK 128`, `FM1P_NKEY 27`, `FM1P_NBTN 14`, `FM1P_NENC 7` (`:49-58`); `FM1CORE_ABI 6u` (`:128`); entry points `void (*init)(int demo)`, `void (*tick)(uint32_t ms)`, `void (*frame)(void)`, `void (*idle)(void)`, `void (*audio)(int16_t *stereo, uint32_t frames)`, `int (*midi_in)(uint32_t pkt)`, `int (*midi_out_take)(uint32_t *pkt)` (`:199-205`); export `const fm1core_t *fm1core_get(uint32_t abi_version)` (`:313`). Panel struct `fm1panel_t` carries keys, buttons, `enc[7]`, master, LED matrix and `lcd[240*240]` (sweep: `:103-126`).
- **Official firmware as a core:** `core-glue/fm1open` builds M-VAVE's APP for the host with "the engine's open C source (`web/engine`, `web/synth`, `third_party/synth`) in the place of the library and `web/engine/Simulator.c` as the platform layer" (`core-glue/fm1open/README.md:7-11`). This independently confirms the open/closed split in 1.1.
- **`.gitmodules` as a catalogue:** 122 `url =` lines naming community firmware repos, including `keremimo/melodee`, `illuminus5/skiff`, `isod89/sloop-fm1`, `isod89/sloop3-fm1`, `zvenson/dxsloop`, `dspaudio/orbit`, `hugelton/Felucca`. `plugin/hub/fallback-catalog.json` is a 2026-10-19 snapshot (43 entries) of thefirmwarehub's catalogue with no licence field (sweep).

---

### 1.9 `Quixotic7/MvaveFM1Unbricker` — recovery tool

| Field | Value |
| --- | --- |
| URL / commit | https://github.com/Quixotic7/MvaveFM1Unbricker — `331f848c96842bd7e3d4ab4bcdc05604fe64f9a2`, 2026-11-12T21:49:36-08:00 |
| Licence | MIT |
| Source availability | **Full source** (Python). Firmware is not included: "this repository does not contain or redistribute it" (`README.md:197`). |
| Committed binaries | `transporter/fm1_transporter-a632d92-placeholder.uf2` (210,944) |
| Releases | none |

How it works (sweep): uses the JieLi WL82 mask-ROM "UBOOT1.00" USB mass-storage mode (VID 4C4A, PID 8057) through kagaimiq/jl-uboot-tool to back up and rewrite flash region 0x4000..0x92FFF from a user-supplied stock V15 `FM-1.fwsc` (`README.md:38-60,80-102`). `fm1_macusb.py` is a macOS Bulk-Only Transport backend. The "transporter" is a Seeed XIAO RP2040 that keys the chip into ROM boot (`fm1_transporter_recover.py:8-22`).

---

### 1.10 `AL-255/FM-1-RE` — reverse-engineering notes and stock firmware images

| Field | Value |
| --- | --- |
| URL / commit | https://github.com/AL-255/FM-1-RE — `ec832f281ca165a7d5e0722985f3acb1465046d5`, 2026-09-08T15:29:42-04:00 |
| Licence | WTFPL v2, "Copyright (C) 2026 AL-255" (`LICENSE:1-4`). **The committed stock firmware images have no licence statement**; the directory is described only as "Stock firmware images" (`firmware-images/README.md:1-3`). |
| Source availability | **Docs + analysis; binary only for the firmware** |
| Releases | none |

**Vendor binaries committed**

| Path | Bytes |
| --- | --- |
| `firmware-images/v13/raw_fw/FM-1.fwsc` | 704,084 |
| `firmware-images/v14/raw_fw/FM-1.fwsc` | 704,052 |
| `firmware-images/v13/raw_fw/FM-1.fwsc_unpack/files/app.bin` | 583,068 |
| `firmware-images/v14/raw_fw/FM-1.fwsc_unpack/files/app.bin` | 584,956 |
| `analysis/reassembly/app_reassembled.bin` | 583,068 |
| `analysis/device/ota-loader/ota_stock.bin` | 19,969 |
| `analysis/device/ota-loader/usb_hid_ota.bin` | 23,324 |

Checked here by hash: `ota_stock.bin` is byte-identical to the official SDK's `sdk/tools/pack/ota.bin` (sha256 `ef1f2db8…`), and the v14 `cfg_tool.bin` is identical to the SDK's (sha256 `27657995…`).

Contents (sweep): disassembly listings and a function database for the stock app (2,062 functions), Ghidra scripts, `docs/io/01`–`12` (boot, RTOS, audio/DAC, FM synth, MIDI, USB, input, display, storage, Bluetooth, OTA protocol, V15 reflash proof), `tools/fm1_ota.py` (USB-MIDI client for the vendor update protocol). It identifies the stock FM engine as msfa/Dexed-derived (`README.md:3-7`).

---

### 1.11 `sabliran/sloop-web-emu` — browser build of SLOOP and Felucca

| Field | Value |
| --- | --- |
| URL / commit | https://github.com/sabliran/sloop-web-emu — `bbfd8e5b3bfc452520f61afb0d94e2fdfe93fd9d`, 2026-10-07T15:54:24+03:00 |
| Licence | GPL-3.0-only |
| Source availability | Shim source only (`src/sloop_wasm.c`, `src/felucca_wasm.c`, `web/`); firmware sources come from sibling checkouts at build time, no pinned commit |
| Committed binaries | `docs/sloop.wasm` (1,037,422), `docs/felucca.wasm` (982,652) |

How it works (sweep): **host recompile, no CPU emulation.** `build.sh` uses system `clang --target=wasm32 -ffreestanding -nostdlib` (`build.sh:9-10,20-26`). The shim replaces the `fm1_*.h` HAL headers and `#include`s the unmodified firmware sources (`src/sloop_wasm.c:3-15,194-272`). It models the ST7789 command stream into `emu_fb[240*240]`, stubs audio init and calls `mix_block` from an AudioWorklet, and keeps flash in RAM. Exports: `emu_init`, `emu_start`, `emu_frame`, `emu_render(n)`, `emu_input(notes, buttons)`, `emu_enc(e, steps)`, `emu_adc_set`, `emu_midi(pkt)`, `emu_fb_ptr`, `emu_audio_ptr`, `emu_led_ptr`, `emu_flash_ptr` (`src/sloop_wasm.c:305-396`). The UI labels SLOOP as 2.3 and Felucca is built as v1.0.3; the exact upstream commits are UNKNOWN.

---

### 1.12 `maxfridbe/mvave-fm1` — AI-agent skills and build container

| Field | Value |
| --- | --- |
| URL / commit | https://github.com/maxfridbe/mvave-fm1 — `5607a600be7184f566dee46f0e53afb5595d0d48`, 2026-10-22T12:59:43-05:00 |
| Licence | MIT |
| Source availability | Docs + scripts only (10 files). Toolchain and SDK files are hash-pinned and fetched, not committed (sweep: `docker/vendor/README.md:3-11`). |

Useful as a secondary catalogue. Licence table at `README.md:51-62`: aroum/fm1-custom-fw (none declared), hugelton/Felucca GPL-3.0, zvenson/dinghy GPL-3.0, dspaudio/orbit GPL-3.0, isod89/sloop-fm1 GPL-3.0, m-vave/fm1_open "GPLv3 + SDK linking exception", Keitark/fm1-nes Apache-2.0, Quixotic7/MvaveFM1Unbricker MIT, kagaimiq/jl-uboot-tool MIT, Quixotic7/RemoteFM1 GPL-3.0, Quixotic7/TransitFM1 GPL-3.0, w0ts/optimist GPL-3.0. Lineage groups in `skills/mvave-fm1-software-development/SKILL.md:191-207` (sweep): Felucca family (38, including Melodee and Skiff), SLOOP family (22), other instruments (60, including Groove OS by name only), platforms/builders (including Dinghy).

---

### 1.13 `sbegueria/fm1-dev-wiki` (now `fm1-dev/wiki`) — community developer wiki

| Field | Value |
| --- | --- |
| URL / commit | https://github.com/fm1-dev/wiki (the old URL returns HTTP 301) — `2b8de049d419ba60929058d49df67d395b3a93f7`, 2026-12-01T11:10:28+01:00, branch `master` |
| Licence | Text CC BY-SA 4.0; code marked "a sketch" CC0 1.0; excerpts keep their own licences (`LICENSE.md:1-7`). GitHub API: `NOASSERTION`. |
| Source availability | **Docs only** |

Pages (sweep): Getting Started, Choosing a Base, Recovery, fm1-base as a Base, Hardware Overview, Teardown, Memory Map, Clocks and Power, Pinout, Audio Output, Display, Controls, MIDI and USB, Bluetooth and WiFi, SMK-37, Boot Chain, Firmware Package Format (.fwsc), Update Protocol, Flash Storage, Programming Guide, Performance, Second Core, Debugging, Simulators and Emulators, Known Projects, Tools, AI Skills, Open Questions, Glossary. Base comparison at `docs/Choosing-a-Base.md:16-25` describes FM1 Open as "GPLv3 + SDK exception, binary engine, Windows only".

---

## 2. Official SDK API reference (`m-vave/fm1_open`)

All paths are relative to `m-vave__fm1_open`. Every header carries `SPDX-License-Identifier: GPL-3.0-only WITH GPL-3.0-linking-exception`.

### 2.1 Constants and section attributes

| Symbol | Definition | Evidence |
| --- | --- | --- |
| `FM1_API_VERSION` | `1U` | `sdk/include/fm1.h:8` |
| `FM1_SAMPLE_RATE` | `44100` | `sdk/include/fm1_block.h:5` |
| `FM1_BLOCK_FRAMES` | `128` | `sdk/include/fm1_block.h:6` |
| `FM1_CHANNELS` | `2` | `sdk/include/fm1_block.h:7` |
| `FM1_BLOCK_WORDS` | `FM1_BLOCK_FRAMES * FM1_CHANNELS` (256) | `sdk/include/fm1_block.h:8` |
| `FM1_AUDIO_HARDWARE_RATE` | `44118U` (actual I2S rate used for timing) | `app/board/fm1_audio.h:19` |
| `FM1_AUDIO_CODE` | `__attribute__((section(".volatile_ram_code"), noinline, used))`; empty under `FM1_HOST_TEST` | `sdk/include/fm1.h:11-16` |
| `FM1_AUDIO_DATA` | `__attribute__((section(".volatile_ram.fm1"), aligned(4)))` | `sdk/include/fm1.h:19` |
| `FM1_SCREEN_WIDTH`, `FM1_SCREEN_HEIGHT` | `240U`, `240U` | `sdk/include/fm1.h:109-110` |
| `FM1_SCREEN_DMA_PIXELS` | `240U * 16U` | `sdk/include/fm1.h:131` |
| `FM1_FLASH_SECTOR_BYTES` | `4096U` | `sdk/include/fm1.h:154` |
| `FM1_SYNTH_API` / `FM1_DSP_ABI` | `8U` / `3U` (device headers); `5U` in `third_party/synth/engine.h` | `app/synth/engine.h:7-8`, `third_party/synth/engine.h:7` |

Audio code and everything it calls must live in RAM sections because "Audio code and every callee must be safe during Flash programming" (`sdk/include/fm1.h:15`). A host simulation defines `FM1_HOST_TEST` to drop the attributes.

### 2.2 Audio

```c
/* sdk/include/fm1_engine_control.h:5-10 */
/* I2S/DMA interrupt only, once per block, never concurrently or recursively.
 * Fill FM1_BLOCK_FRAMES stereo frames with the instrument's signed Q23 output.
 * frames must equal FM1_BLOCK_FRAMES; output must hold FM1_BLOCK_WORDS words.
 * Returns 0, or -1 for an invalid pointer/count without writing output. */
FM1_AUDIO_CODE int fm1_engine_render(int32_t *output, unsigned frames);
```

- **Format:** interleaved L/R, signed Q23 in `int32_t` (range −8,388,608..8,388,607), 128 frames per call, 44.1 kHz nominal.
- **Call chain on device:** `fm1_audio_irq` (`app/board/audio.c:27`) → `fm1_engine_render(rendered, FM1_BLOCK_FRAMES)` (`:43`) → `fm1_output_mix(rendered)` (`:47`) → copy into the free DMA half (`:49-53`).
- **Where it is implemented:** `libfm1_engine.a` on device; `web/engine/sound.c:1202-1212` for the web build.

| Function | Prototype | Evidence |
| --- | --- | --- |
| `fm1_output_mix` | `FM1_AUDIO_CODE void fm1_output_mix(int32_t *output);` — master gain ramp, USB and Bluetooth mixing, 24-bit clip, USB record | `app/audio_output.h:9`, `app/audio_output.c:19-48` |
| `fm1_output_reset` | `void fm1_output_reset(void);` | `app/audio_output.h:6` |
| `fm1_audio_start` | `int fm1_audio_start(void);` | `app/board/fm1_audio.h:28`, `app/board/audio.c:82-112` |
| `fm1_audio_suspend` / `resume` | `void fm1_audio_suspend(void); void fm1_audio_resume(void);` | `app/board/fm1_audio.h:29-30` |
| `fm1_engine_pause` / `resume` / `stop` | `void fm1_engine_pause(void); void fm1_engine_resume(void); void fm1_engine_stop(void);` | `sdk/include/fm1_engine_control.h:11-15` |
| `fm1_engine_output_level` | `FM1_AUDIO_CODE unsigned fm1_engine_output_level(void);` (0..127) | `sdk/include/fm1_engine_control.h:16` |
| `fm1_engine_stats_read` | `void fm1_engine_stats_read(struct fm1_engine_stats *output);` with `{ uint32_t submitted, completed, underruns, midi_dropped; }` | `sdk/include/fm1_engine_control.h:17-18` |
| `fm1_audio_stats_read` | `void fm1_audio_stats_read(struct fm1_audio_stats *stats);` with `{ uint32_t blocks, short_intervals, overruns, peak_ticks; }` | `sdk/include/fm1.h:102-106` |
| `fm1_usb_audio_read` | `FM1_AUDIO_CODE int fm1_usb_audio_read(int32_t *pcm, unsigned frames, uint16_t gains_q7[2]);` | `sdk/include/fm1_audio_io.h:12` |
| `fm1_bluetooth_audio_read` | `FM1_AUDIO_CODE int fm1_bluetooth_audio_read(int16_t *pcm, unsigned frames);` | `sdk/include/fm1_audio_io.h:13` |
| `fm1_usb_audio_write` | `FM1_AUDIO_CODE int fm1_usb_audio_write(const int32_t *pcm, unsigned frames);` | `sdk/include/fm1_audio_io.h:21` |
| `fm1_sea_decode` | `int fm1_sea_decode(const uint8_t *chunk, size_t bytes, unsigned bits, const int16_t *dqt, int16_t pcm[FM1_SEA_FRAMES]);` | `sdk/include/fm1_sea.h:17-18` |
| `fm1_sea_decode_groups` | `int fm1_sea_decode_groups(const uint8_t *chunk, size_t bytes, unsigned bits, const int16_t *dqt, unsigned first, unsigned last, int32_t state[8], int16_t pcm[FM1_SEA_GROUP]);` | `sdk/include/fm1_sea.h:24-26` |

Internal mixer (open, web build): 128-frame mono Q24 buses, gains signed Q29 — `fm1_mix128`, `fm1_mix_mono_stereo128`, `fm1_send128`, `fm1_bus_output128`, `fm1_master_process128` (`web/synth/mixer.h:12-24`).

### 2.3 Display

```c
/* sdk/include/fm1.h:125-139 */
void fm1_screen_init(void);
void fm1_screen_fill(unsigned x, unsigned y, unsigned w, unsigned h, uint16_t rgb565);
int  fm1_screen_blit(unsigned x, unsigned y, unsigned w, unsigned h,
                     const uint16_t *pixels, size_t count);
int  fm1_screen_submit(unsigned x, unsigned y, unsigned w, unsigned h,
                       uint16_t *pixels, size_t count);
int  fm1_screen_pending(void);
```

- 240×240, **native-endian RGB565** in, control task only (`sdk/include/fm1.h:108,127`).
- `fm1_screen_blit` is blocking and complete on return; returns 0, −1 (invalid) or −2 (transport error) (`app/board/lcd.inc:45-57`).
- `fm1_screen_submit` is non-blocking, at most `FM1_SCREEN_DMA_PIXELS` (3,840) pixels; on success the buffer is **byte-swapped in place and borrowed** until `fm1_screen_pending()` returns 0; returns 1 when busy (`sdk/include/fm1.h:132-137`, `app/board/lcd.inc:65-74`).
- `fm1_screen_pending` returns 1 while DMA runs, 0 when idle, negative on timeout (20 ms) (`app/board/lcd.inc:58-64`).
- The driver is open source: ST7789 init table and window commands 0x2A/0x2B/0x2C in `app/board/lcd.inc:22-29,75-103`; SPI1 register access in `app/board/fm1_lcd_hw.h`.
- **No text, line or shape primitives exist in the SDK.** A code generator must emit its own rasteriser (as `app/screen.c` does) or reuse one under a compatible licence.

### 2.4 Input

```c
/* sdk/include/fm1.h:111-124 */
struct fm1_controls {
    uint32_t keys;                  /* bits 0..26: F3..G5 */
    uint32_t buttons;               /* physical panel buttons 0..13 */
    int16_t encoders[7];            /* signed detents since the last read */
    uint16_t knob, battery;         /* ADC values, 0..1023 */
};
void fm1_controls_init(void);
void fm1_controls_read(struct fm1_controls *state);
void fm1_led_set(unsigned key, int on); /* 0..13 buttons, 14..40 note keys */
uint32_t fm1_millis(void);
void fm1_control_request(void);
```

- **Polling snapshot, not an event queue.** Edge detection is the application's job (`app/screen.c:2568`: `key_down = controls.keys & ~previous_keys`). Reading clears the encoder deltas (`app/board/panel.c:36-40`).
- Button bit order used by the official APP: `enum { OCT_DOWN, OCT_UP, FX, SCL, ENV, LFO, EDIT, GLO, HOME, SAVE, ARP, SEQ, PLAY, REC }` (`app/screen.c:127`). **This differs from fm1-base's order** (`B_FX` first, `B_OCTDN`/`B_OCTUP` last, `charlesvestal__fm1-base/include/plat.h:56-57`); do not share a mapping table between the two worlds.
- Encoder index → physical knob mapping in the official APP: **UNKNOWN** (not extracted).
- Scanner is open source: 11 columns, 41 keys, 7 encoders, debounce 2 scans press / 8 scans release (`app/board/fm1_input.h:9,72-85`), scanned from a 10 kHz timer (`app/board/device.c:12`).

### 2.5 MIDI

| Function | Prototype | Evidence |
| --- | --- | --- |
| `fm1_midi_send` | `int fm1_midi_send(const uint8_t *message, size_t bytes);` (0 queued, −1 invalid, −2 full) | `sdk/include/fm1.h:22-25` |
| ports | `enum { FM1_MIDI_DIN, FM1_MIDI_USB, FM1_MIDI_BLE };` | `sdk/include/fm1.h:29` |
| `fm1_midi_output_ports` / `input_ports` / `ready_ports` | `unsigned fm1_midi_output_ports(void); unsigned fm1_midi_input_ports(void); unsigned fm1_midi_ready_ports(void);` | `sdk/include/fm1.h:30-32` |
| `fm1_midi_send_port` | `int fm1_midi_send_port(unsigned port, const uint8_t *message, size_t bytes);` (complete messages ≤128 bytes) | `sdk/include/fm1.h:26-33` |
| `fm1_app_midi_received` | `void fm1_app_midi_received(unsigned source, const uint8_t *message, size_t bytes);` — **application callback**, routing task, no blocking | `sdk/include/fm1.h:34-36`, `app/midi_router.c:319` |
| `fm1_midi_input_source` | `unsigned fm1_midi_input_source(void);` | `sdk/include/fm1.h:37-38` |
| `fm1_midi_post` | `int fm1_midi_post(const uint8_t *message, size_t bytes);` (local keys into the instrument) | `sdk/include/fm1.h:40-44` |
| `fm1_app_sysex` | `void fm1_app_sysex(const uint8_t *message, size_t bytes);` — **application callback**, complete frames including F0/F7, max 1,024 bytes | `sdk/include/fm1.h:94-100`, `app/transfer.c:38` |

Bluetooth: `fm1_bluetooth_configure(unsigned features)` with `FM1_BT_AUDIO = 1`, `FM1_BT_MIDI = 2`; `fm1_ble_set_role`, `fm1_ble_scan`, `fm1_ble_connect`, `fm1_ble_disconnect`, `fm1_ble_forget_bonds`, `fm1_ble_get_status`, `fm1_ble_get_device` (`sdk/include/fm1.h:45-93`).

### 2.6 Storage

| Function | Prototype | Evidence |
| --- | --- | --- |
| `fm1_flash_size` | `uint32_t fm1_flash_size(void);` | `sdk/include/fm1.h:164` |
| `fm1_flash_read` | `int fm1_flash_read(uint32_t offset, void *data, size_t bytes);` | `sdk/include/fm1.h:165` |
| `fm1_flash_write` | `int fm1_flash_write(uint32_t offset, const void *data, size_t bytes);` | `sdk/include/fm1.h:166` |
| `fm1_flash_erase` | `int fm1_flash_erase(uint32_t offset);` (one aligned 4 KiB sector) | `sdk/include/fm1.h:167` |
| `fm1_flash_map` | `const uint8_t *fm1_flash_map(uint32_t offset, size_t bytes);` | `sdk/include/fm1_device.h:28` |
| `fm1_flash_invalidate` | `int fm1_flash_invalidate(uint32_t offset, size_t bytes);` | `sdk/include/fm1_device.h:29` |
| results | `enum fm1_flash_result { FM1_FLASH_OK = 0, FM1_FLASH_INVALID = -1, FM1_FLASH_IO = -2, FM1_FLASH_BUSY = -3, FM1_FLASH_NEEDS_ERASE = -4, FM1_FLASH_CONTEXT = -5, FM1_FLASH_UNAVAILABLE = -6 };` | `sdk/include/fm1.h:155-163` |

Rules from the header: control task only; writes briefly silence audio; not transactional; "Use CRC/versioned records and two sectors if previous data must survive" (`sdk/include/fm1.h:141-153`). Partition layout comes from `struct fm1_firmware_layout { uint32_t user_bytes; uint32_t update_family; }` (`sdk/config/layout.h:6-10`); the release variant uses 536,576 bytes (`sdk/Build.ps1:346`).

### 2.7 Timers and board services

`void fm1_device_start(void (*scan)(void))`, `uint32_t fm1_device_ticks(void)`, `void fm1_device_delay(unsigned ms)`, `void fm1_device_fence(void)`, `int fm1_device_adc(unsigned channel)`, `uint32_t fm1_device_irq_save(void)`, `void fm1_device_irq_restore(uint32_t state)`, `void fm1_device_irq_attach(unsigned index, void (*handler)(void), unsigned priority)`, `uint32_t fm1_device_clock(void)`, `void fm1_device_adc_register(unsigned channel)`, `uint8_t fm1_io_trs_midi_enabled(void)`, `int fm1_device_usb_connected(void)`, `void fm1_device_recovery(void)` — `sdk/include/fm1_device.h:8-24`. TIMER4 is a free-running 24 MHz timebase and TIMER5 the 10 kHz input scan (`app/board/device.c:12`).

### 2.8 Instrument API (closed on device, open in `web/`)

Declared in `app/instrument.h`. Selected groups:

- Source selection: `groove_source_set`, `groove_source_type` (`:30-31`).
- Tone parameters: `groove_tone_count`, `groove_tone_parameter`, `groove_tone_copy`, `groove_tone_edit` (`:145-148`).
- FM: `groove_fm_copy`, `groove_fm_edit`, `groove_fm_import`, `groove_adsr_edit`, `groove_operator_toggle`, `groove_mono_set` (`:246,264-269`).
- Sequencer: `groove_sequence_edit`, `groove_sequence_length_set`, `groove_tempo_edit`, `groove_tempo_tap`, `groove_step_setting_edit`, `groove_sequence_chord` (`:113-126,309-314`).
- Arp: `groove_arp_set`, `groove_arp_setting`, `groove_arp_edit` (`:101-104`).
- Effects: `groove_effects_get/edit`, `groove_sends_get/edit` (`:258-262`).
- Projects: `groove_project_capture/apply/save_slot/load_slot/import/export` (`:206-229`).
- UI entry points: `void groove_screen_init(void); void groove_screen_control(void);` (`:279-280`).

### 2.9 M-VAVE's own host simulation layer

`web/engine/Simulator.c` implements every `fm1_*` platform function for WASM — in-memory pixel buffer for `fm1_screen_*` (`:63-99`), controls struct (`:55-61`), RAM flash (`:130-155`), MIDI queues (`:157-211`), stub Bluetooth (`:100-129`), stub USB/Bluetooth audio (`:465-473`) — and exports `sim_boot`, `sim_control(kind, index, value)`, `sim_release`, `sim_render` (returns `const float *`), `sim_pixels` (returns `const uint16_t *`), `sim_frame_revision`, `sim_state`, `sim_flash`, `sim_midi`, `sim_export`, `sim_import`, `sim_block_frames` (`:214-462`). The web control tick is `fm1_web_control()` → polls MIDI, samples, project, transfer, edit, then `groove_screen_control()` (`web/engine/sound.c:1043-1051`). This is the reference shape for an FM1box host layer targeting the official API; it is GPL-3.0-only with the M-VAVE exception.

### 2.10 Unknowns that affect a code generator

| Question | Status |
| --- | --- |
| Which symbol does the native library call for the periodic control tick? | UNKNOWN. `sdk/Build.ps1:93-99` requires obfuscated callbacks `fm1_r_<hash>`; only `fm1_app_midi_received`, `fm1_app_sysex`, `fm1_io_trs_midi_enabled` are documented. |
| Can an APP replace `fm1_engine_render` with generated DSP on device? | UNKNOWN. `sdk/synth.json:5` says `"sealed_audio_api": true`; not tested. |
| Encoder index → knob mapping | UNKNOWN (not extracted). |
| Does the firmware build work outside Windows? | README states Windows x64 only (`README.md:40`). |

---

## 3. Firmware capability matrix

| Firmware | Source availability | Licence | Engines | Sequencer | Effects | Screens | MIDI | Storage | Builds from source? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **FM1 Open V14** (official) | Partial: APP open, engine binary on device; open engine for web only | GPL-3.0-only + M-VAVE linking exception; engine blob proprietary | 6: DX7 FM, BASS 303, DRUM 808, PSG, PLUCK, SAMPLER | 8 tracks × 64 steps, chords, locks, arp, record, undo | Reverb, delay, limiter, track LFO, 303 drive, 808 distortion | 19 page ids + 8 SEQ sub-pages | DIN/USB/BLE in, USB/BLE out, clock, thru, SysEx transfer | Raw flash API; 16 project slots; sample bank; DX7 library | APP yes, on Windows with JieLi 2.5.3, linked against the blob. Web simulator fully from source. |
| **Felucca 1.8.4** | Full, with two submodules (absent here) | GPL-3.0-only; engines MIT; BSP MPL-2.0 | 13 shown + optional ADPCM | 4 parts × 64 steps, motion, song chain, chords, arp | DIST, INSERT ×8, SLICER, chorus, delay, reverb, 14 performance FX, mod matrix | 45 pages + special screens | USB, TRS in, clock, learn, editor SysEx; no radio | A/B sectors, projects, user presets, FM6 bank | Yes per `BUILDING.md` (JieLi Linux toolchain + 3 SDK files) |
| **FM Stud1o v0.1** | Full, with one submodule (absent here) | GPL-3.0 (Felucca-derived) | Felucca set + GROWL, 8 parts | 8 tracks, 256-step patterns, 32 patterns/track, song, drum grid | Felucca set + EQ, compressor, sidechain, FX order | 53 pages + special screens (sweep) | USB MIDI + UAC + CDC, TRS in, extended CC map | Felucca store + project filesystem | Yes per `tools/build.py`; no releases published |
| **SLOOP 2.8.5** | Full, self-contained | GPL-3.0-only; Felucca assets reserved | 12 synth engines + drum machine | 3 parts + drums × 64 steps, 24 locks, arranger, 15 arp modes | DIST, INSERT, SLICER, chorus, delay, reverb, 27 punch-in FX, master FX | 39 pages + studio, menu, visualisers (sweep) | USB, TRS, clock in/out, editor SysEx; no radio | A/B sectors, projects "FUN6" | Yes per `BUILDING.md`; prebuilt `.fwsc` also committed |
| **Dinghy 0.6.1** | Full, self-contained | GPL-3.0-only | 1 (4-voice sine) | None (clock helper only) | None | 2 app screens + platform screens | USB + TRS | settings / blobs / slots | Yes per `tools/build.py`; host mode with plain `cc` |
| **fm1-base template** | Full, with BSP submodule (absent here) | MPL-2.0 (apps may be any licence) | 1 demo voice | None | None | UNKNOWN (not counted) | USB, BLE, TRS in, USB host, SysEx | Raw flash, store objects, files, SD/FatFs | Yes; host and web builds need only `cc` / `emcc` |
| **RemoteFM1 0.4.0** | Full; links external JieLi BT binary | MPL-2.0 firmware; GPL-3.0-only site and tools | Standalone DX7 (saadet FM6) | Looper + arp | None found | Host-driven tiles; standalone count UNKNOWN | Panel as MIDI over USB/BLE/Wi-Fi | DX7 carts; rest UNKNOWN | Yes per `build.sh` (needs submodules) |
| **Stock V13/V14** (in FM-1-RE) | Binary only | No licence stated in that repo | DX7 (identified by RE) | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | No |

None of these were built for this report.

---

## 4. Named firmware styles — where each one is

| Style | Located? | Repo | In the 13 clones? | Evidence |
| --- | --- | --- | --- | --- |
| Felucca | yes | hugelton/Felucca | yes | section 1.2 |
| SLOOP | yes | isod89/sloop-fm1 | yes | section 1.4 |
| Dinghy | yes | zvenson/dinghy | yes | section 1.5 |
| FM-Stud1o | yes | MPASTEAU/FM-Stud1o-FM-1-Firmware | yes | section 1.3 |
| Skiff | URL only | illuminus5/skiff | **no** — contents UNKNOWN | `Quixotic7__FM1VST/.gitmodules` (`cores/skiff`); described as "Skiff 1.4, six-track groovebox, GPL-3.0-only" in FM1VST `README.md:53` (sweep). Dinghy credits its loader screen "after Skiff" (sweep: `zvenson__dinghy/LICENSING.md:12-17`). |
| Melodee | URL only | keremimo/melodee | **no** — contents UNKNOWN | `Quixotic7__FM1VST/.gitmodules` (`cores/melodee`); GPL-3.0-only per FM1VST `README.md:48` (sweep); credited in `charlesvestal__fm1-base/CREDITS.md:8-13` |
| Groove OS | **not found** | none | no | Only a credit link, https://www.groove-os.com/ "by Peter Gombos (no code from it)" (`charlesvestal__fm1-base/CREDITS.md:33-34`), and a bare name in `maxfridbe__mvave-fm1/skills/mvave-fm1-software-development/SKILL.md:199`. No repo URL, licence or source seen. |

Observation, not a claim of identity: the official firmware's internal symbol prefix is `groove_` (`app/instrument.h`). Nothing in the clones links that to the "Groove OS" project.

---

## 5. Licence compatibility

Engineering reading only. "Copy code into FM1box" assumes FM1box itself ships that code; "Generated firmware" means firmware FM1box emits for a user.

| Component | Licence | Copy code into a GPL-3.0 FM1box | Copy code into a permissive or closed FM1box | Use in generated firmware | Main obligations / hazards |
| --- | --- | --- | --- | --- | --- |
| Official APP (`app/`, `web/`, `sdk/include`) | GPL-3.0-only + M-VAVE linking exception | Yes | No | Yes; result is GPL-3.0-only, may link the engine blob under the exception (`LICENSE.md:11`) | Provide corresponding source and build scripts; ship `LICENSE.md` and `THIRD_PARTY.md` (`LICENSE.md:13`) |
| `sdk/lib/libfm1_engine.a` | Proprietary M-VAVE grant | Redistribution in binary form allowed "for M-VAVE FM1 devices" (`THIRD_PARTY.md:31-35`) | Same grant; it is not GPL | Yes, for FM1 devices only | Keep notices and `THIRD_PARTY.md`. The grant is scoped to FM1 device firmware; use outside that scope is not granted. No source. |
| `third_party/synth/*` (303, 808, pluck, emu2149 adaptations) | MIT | Yes | Yes | Yes | Keep copyright notices (`THIRD_PARTY.md:126-165`) |
| Official DX7 (`web/synth/dx7*`) | Files tagged GPL-3.0-only + exception; derived from Apache-2.0 MSFA/Dexed | Yes | No (as distributed) | Yes under GPL | Apache-2.0 notices for the MSFA origin (`THIRD_PARTY.md:169-175`) |
| `FM-1_015.fwsc`, `uboot.boot`, `ota.bin`, `cfg_tool.bin`, `boot-config.bin` | Apache-2.0 per M-VAVE | Yes (binary redistribution) | Yes | Yes | Include Apache-2.0 text and notices (`THIRD_PARTY.md:39`) |
| Felucca, FM Stud1o, Dinghy, sloop-web-emu | GPL-3.0-only | Yes | No | Yes; result is GPL-3.0-only | Full corresponding source. **Cannot be linked with `libfm1_engine.a`:** M-VAVE's exception covers M-VAVE's code only, not third-party GPL code. |
| SLOOP | GPL-3.0-only code; Felucca assets reserved | Code yes; assets no | No | Code yes | Do not reuse icons/artwork covered by the "all rights reserved" clause (sweep: `LICENSING.md:5-9`) |
| Felucca-Engines (not in clone) | MIT (`hugelton__Felucca/LICENSING.md:24-33`) | Yes | Yes | Yes | Notices. Source not inspected here. |
| felucca-bsp (not in clone) | MPL-2.0 (`hugelton__Felucca/LICENSING.md:38-47`) | Yes | Yes, file-level copyleft | Yes | Publish changes to MPL files. Source not inspected here. |
| fm1-base | MPL-2.0; apps "may use any licence, closed ones included" (`LICENSING.md:3-5`) | Yes | Yes, file-level copyleft | Yes — the most permissive firmware base found | Publish changes to MPL files; `link/` is GPL-3.0-only; optional JieLi radio libraries are external binaries; its own Wi-Fi stack is stated not to be clean-room |
| RemoteFM1 firmware, `proto/rfm1.h`, host core | MPL-2.0 | Yes | Yes, file-level copyleft | Yes | Per-file check of SPDX headers needed; the rest of the repo is GPL-3.0-only |
| RemoteFM1 web site, tools | GPL-3.0-only | Yes | No | n/a | — |
| FM1VST | GPL-3.0 | Yes | No | n/a | The core ABI header itself is `SPDX-License-Identifier: GPL-3.0-only` (`core-api/fm1core.h:1`), so implementing a module against it by including that header is GPL territory |
| fm1-emu (referenced, not cloned) | MIT per FM1VST and the wiki | UNKNOWN until inspected | UNKNOWN until inspected | n/a | Not in the 13 clones |
| MvaveFM1Unbricker, mvave-fm1 | MIT | Yes | Yes | n/a | Notices |
| FM-1-RE author's notes | WTFPL v2 | Technically yes | Technically yes | — | **The committed vendor firmware and its disassembly are not the repo author's to license.** Do not copy `firmware-images/`, `analysis/` listings or decompiled code into FM1box. |
| fm1-dev wiki | CC BY-SA 4.0 text; CC0 sketches | Text: attribution + share-alike | Text: share-alike applies to adaptations | n/a | Do not paste wiki prose into differently licensed docs without honouring BY-SA |

Two cross-cutting incompatibilities to design around:

1. **GPL community code + official engine blob.** Felucca-family engines, effects and UI code cannot be combined with `libfm1_engine.a` in one firmware.
2. **GPL firmware + JieLi radio binaries.** RemoteFM1's own licensing note says a firmware linking JieLi's Bluetooth library "a GPL firmware could not be given out with" (`Quixotic7__RemoteFM1/LICENSING.md:7-8`), which is why that firmware is MPL-2.0.

---

## 6. What emulators and remote tools could lawfully offer FM1box

| Project | Mechanism | Reusable under its licence |
| --- | --- | --- |
| Official `web/engine/Simulator.c` + `sdk/Simulator.js` | Host recompile of the APP against a C host layer, to WASM | Yes in a GPL-3.0 FM1box; exact API match for an official-SDK host layer |
| fm1-base `host/plat_host.c`, `web/emu/emu_web.c` | Host recompile against `plat.h`; scriptable; WAV + PNG output | Yes under MPL-2.0 (file-level copyleft), including in a non-GPL FM1box |
| Dinghy `tests/host.c` | Host recompile, WAV + PPM | GPL-3.0-only |
| sloop-web-emu | Host recompile with an ST7789 command model | GPL-3.0-only |
| FM1VST | Host recompile per firmware family, plus fm1-emu instruction emulation, plus wasm3 | GPL-3.0; the `fm1core` ABI is a ready-made "firmware as a module" contract |
| RemoteFM1 | Remote control protocol over USB/BLE/Wi-Fi; device shows host-rendered tiles | Protocol header and host core MPL-2.0; lets FM1box preview a UI on real hardware without flashing a new firmware each time |
| fm1-emu (not cloned) | Instruction-level SoC emulation of unmodified `.fwsc` | Reported MIT; needs its own inspection before reliance |

---

## 7. Open items

- Fetch and inspect `hugelton/Felucca-Engines` and `hugelton/felucca-bsp` (both required to understand or build Felucca, FM Stud1o's engines and fm1-base).
- Locate and inspect Skiff (`illuminus5/skiff`) and Melodee (`keremimo/melodee`); find out whether Groove OS has any public source.
- Resolve the SDK unknowns in section 2.10, especially whether generated DSP can replace the sealed engine on device.
- Re-verify the sweep-derived line citations for any fact that a design decision will rest on.
