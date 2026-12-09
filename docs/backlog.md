# fBox — persistent backlog and checkpoint state

Authoritative spec: [fBox_PM_Implementation_Mandate.md](fBox_PM_Implementation_Mandate.md).
Traceability: [requirements-traceability.md](requirements-traceability.md) (validated by `system/scripts/check-traceability.mjs`).
Architecture and the standing engineering brief: [architecture.md](architecture.md).
This file is the PM's checkpoint: update it whenever a task changes state. Status: TODO / DOING / DONE / BLOCKED.

## Operator directives received after the mandate (binding)

| ID | Date | Directive |
|---|---|---|
| OP-1 | 2026-12-01 | The project root contains a single executable `fbox.exe`. |
| OP-2 | 2026-12-01 | Everything else lives in a folder under `system/` or `docs/`. |
| OP-3 | 2026-12-01 | Pull and fully dissect the official FM-1 firmware; examine and modify every version. |
| OP-4 | 2026-12-01 | Pull, emulate, modify, expand, amalgamate and interface with every firmware item listed on https://fm1-editor.com/firmware/ , https://www.m-vave.com/download and https://thefirmwarehub.com/ . |
| OP-5 | 2026-12-01 | In-app: use and emulate each firmware; view, read, examine, export and compare documentation across each project. |
| OP-6 | 2026-12-01 | A popup ("Firmware Workbench" dialog) for dealing with and interfacing with each type of firmware. |
| OP-7 | 2026-12-01 | Must run on Linux and macOS as well; an `sh` launcher in the root for Linux (`fbox.sh`). |
| OP-8 | 2026-12-01 | Interface with attached FM-1 devices: capture audio and music from them, and extract, examine and upload firmware to them. |
| OP-9 | 2026-12-01 | File menu: decant a customer-usable copy of fbox as a zip customers can deploy on their systems to use with their FM-1s. |
| OP-11 | 2026-12-01 | A changelog reachable from an icon in the app's top-left corner (which also opens the splash and welcome screens); every change recorded and kept current; markdown-powered so several rendering styles are possible; first style modelled on the operator's reference image (version / date / features ledger). |
| OP-12 | 2026-12-01 | The release log must also be viewable in the "groove" format (second reference image), and the changelog and the tool's documentation must be displayable in many styles that emulate the documentation of the various firmwares. |
| OP-13 | 2026-12-01 | Docstrings on functions and modules and tooltips in the UI, so the application generates documentation automatically — for the app itself and for created firmware — in the styles of the manuals FM-1 firmware makers use (references: groove-os.com/manual/seq-and-drums, the BeatLab PDF manual, thefirmwarehub.com/cs/sloop/, jakehandy.com/h1#hotkeys); auto-generated how-to guides and a pitch showing how the product works. |
| OP-14 | 2026-12-01 | fBox must flash ANY FM-1 firmware onto the device regardless of the firmware currently on it (stock ↔ Felucca-family ↔ any other), like thefirmwarehub.com's flasher: go back to stock, update the existing firmware, or push any other firmware. |
| OP-15 | 2026-12-01 | Name and brand the program / project as fBox. (Internal identifiers — `@fm1box/*`, `FM1BOX_*`, `.fm1box`, `fm1box://` — keep their names for compatibility.) |
| OP-16 | 2026-12-01 | Show each firmware's imagery, logos and maker style (thumbnails, advertising text) — fetched from the makers' own sources, credited, never redistributed. |
| OP-17 | 2026-12-01 | The window reopens on the monitor / position where it was left. |
| OP-18 | 2026-12-01 | One-click flashing like thefirmwarehub.com: click a firmware → one confirm → flash. No typed phrases, no project needed. |
| OP-19 | 2026-12-01 | Update the changelog and documentation with every commit, including the intended-use conventions and the MCP interface glossary and reference guide. |
| OP-20 | 2026-12-01 | Starter templates for editing, based on popular firmwares, that can be dissected and examined. |
| OP-21 | 2026-12-01 | Add a documentation viewing style like https://illuminus5.github.io/skiff/learn/#sounds , and let fBox assimilate ANY documentation style it is given (a URL or file) into a reusable style template for the docs viewer and the generated firmware docs. |
| OP-22 | 2026-12-01 | Make templates in the h1 style: copy/paste meshes from Blender and use the 2D meshes to build 2D layouts that represent instruments and their activity (animated, sound- and knob-driven pictures), alongside the other firmware methods. |
| OP-10 | 2026-12-01 | Use any element from any extracted firmware to expand or make custom firmware: analyze and study widgets, copy them into custom projects, and build firmware from amalgamated functions, features, options and behaviours of favourite firmwares. |

## Operator decisions (2026-12-01)

| Topic | Decision |
|---|---|
| Emulator | Approved: build the MIT-licensed `joakimeriksson/fm1-emu` core to WASM and ship it as the binary-emulation tier. |
| Ollama | Stay on the installed Ollama 0.22.1 with `qwen3:4b` for development. The recommended `qwen3.5:4b-q4_K_M` needs a newer Ollama (pull returns HTTP 412); the app's wizard offers a managed download to end users. A side-by-side managed Ollama on this dev machine was NOT approved. |
| Attached FM-1 (detected 2026-12-01: USB 4C4A:C755, "FM-1 Midi", "FM-1 Audio") | **Play + capture approved**: record its USB audio and MIDI output, send note on/off and CC, send the documented read-only identity query. No update-mode commands without a flash approval. |
| Flashing the attached FM-1 | **Approved in principle, when ready**: only after the bridge's safety gates pass adversarial review; first real test is a re-flash of official stock firmware; every flash is approved by the operator in the app dialog (typed confirmation). The PM must show the review results before the first flash. |
| Firmware extraction from the attached FM-1 | **Ask first**: finish design + review, explain exactly what the read path does and needs (mask-ROM mode, admin rights), then the operator decides. |
| v1 decisions (2026-12-01, later) | Flashing: cross-firmware flashing required (OP-14); the first real flash goes back to stock (the operator originally chose route A). Extraction: not in v1 (read-only helper ships simulation-tested; real read-back BLOCKED). Ollama: the operator updates the system Ollama themselves, then fBox pulls `qwen3.5:4b-q4_K_M`. Licence: fBox is MIT. Linux sandbox: the launcher detects the Ubuntu restriction and prints the sudo fix; no silent `--no-sandbox`. |
| Compilers | Approved: download Zig (official) and the JieLi pi32v2 Windows toolchain 2.5.3 (hash-pinned by the official SDK) into `system/.cache/toolchains` (git-ignored). The JieLi toolchain is never committed or bundled. |

## Repository layout

```
fbox.exe            Windows portable single-file build (build output, git-ignored)
fbox.sh             Linux/macOS launcher (packaged build if present, else builds from source)
docs/               spec, backlog, traceability, architecture, discovery, reports
system/             pnpm monorepo
  apps/desktop      Electron app (main / preload / renderer)
  packages/*        project-model editor tools agent runtime instruments canvas motion
                    hub anatomy composer twin budget sdk bridge
  native/fm1-emu    vendored MIT emulator core (Rust) → packages/twin/assets/fm1_web.wasm
  tests/            cross-package + e2e tests; machine-readable results in tests/results
  distribution/     packaging config and artifacts (artifacts/ git-ignored)
  scripts/          build helpers (e2e runner, build-emu, gen-hardware-profile, check-traceability, place-exe)
  .cache/           toolchains, build outputs (git-ignored)
vendor/             TEMPORARY location of upstream clones + downloaded firmware; move to system/vendor (T-010)
```

## Development environment (measured 2026-12-01)

Windows 11 Pro 22621, i9-10900X (20 threads), 63.7 GB RAM, RTX 3070 8 GB, Node 24.14.1, pnpm 10.33.3,
Rust 1.95 (+wasm32-unknown-unknown), Python 3.12.5, Docker 27.4, MSVC BuildTools 2019/2022, Blender 3.5 + 4.0,
Ollama 0.22.1 at 127.0.0.1:11434 (models: qwen3:4b, llama3:8b, deepseek-r1:8b, deepseek-r1:14b).
No Ghidra, no Java, no gcc/cmake/clang, no `gh`. An FM-1 was attached during the session (USB 4C4A:C755;
MIDI "FM-1 Midi"; audio input "Microphone (2- FM-1 Audio)"). No separate MIDI controller attached.
Ollama's model store is on E:\ (`E:\_ai models\`).
LAN: `lilspark` 10.89.1.246 (Ollama on :11434 with tool-capable ~3–4B models), `lilspark2` 10.89.1.20
(no inference service on 11434/8000/8001/8080/1234/5000/9000/3000 at probe time).

## Key verified facts (details + citations in docs/discovery/)

- Hardware: JieLi AC791N, pi32v2 CPU, 512 KiB RAM, 1 MiB XIP SPI flash, 240×240 RGB565 ST7789 (no touch, band rendering),
  49 controls (14 buttons, 27 keys, 7 encoders, MASTER pot), audio 44.1 kHz / 128-frame blocks / Q23 stereo.
- Packages: `.fwsc` = JieLi UFW container (CRC-16/XMODEM, LFSR cipher with public keys, unsigned), installed over USB-MIDI SysEx.
- Two firmware API worlds: official `m-vave/fm1_open` SDK (open app + closed engine lib) vs community platform
  (`charlesvestal/fm1-base` MPL-2.0 + `hugelton/felucca-bsp`) used by Felucca, SLOOP, Dinghy, FM-Stud1o, Melodee, Skiff.
- Catalogs: thefirmwarehub.com `catalog.json` (356 FM-1 entries with sha256; fetch ≤ once/day; download from makers' GitHub releases);
  fm1-editor.com/firmware (538 entries, static HTML); m-vave.com/download (FM-1 V16 only, unversioned URL).
  Official versions obtained locally: stock V14, V15, V16; FM1 Open V12, V14. baudgirl.com disallows automated fetch → manual import only.
- Emulation: `fm1-emu` (MIT) runs real `.fwsc`; our WASM build boots stock V15, Felucca 1.8.4, SLOOP 2.8.5, Dinghy 0.6.1
  (evidence: system/tests/results/emu-smoke.json, screenshots/emu-contact-sheet.png).
- Models: "Qwen 3.7" does not exist on Ollama / as open weights. Recommended default `qwen3.5:4b-q4_K_M` (needs Ollama ≥ current);
  fallback on old Ollama `qwen3:4b`; 7–8B option `qwen3:8b`; embeddings `nomic-embed-text:v1.5`.
- Vendor toolchain: JieLi Windows 2.5.3 (clang 4.0.1) — Windows x64 only; licence unstated → download at setup, never bundle.

## Gates

| Gate | Status | Notes |
|---|---|---|
| G0 Discovery | DONE (docs pending: risk register, licences) | 5 discovery reports in docs/discovery/. |
| G1 Desktop foundation | DOING (near done) | Electron launches; secure IPC; wizard opens and detects on first run; service discovery; local `qwen3:4b` tool call measured; project persisted across restart; strict-offline enforcement tested. Remaining: wizard real-app verification pass, simple-command latency vs target. |
| G2 Reference firmware | DOING | SDK agent: toolchains + reference build + emulator boot. |
| G3 Visual studio | DOING | Shell, canvas, motion, instruments agents. Blender round-trip not started. |
| G4 Firmware lab | DOING | Hub agent + emulator core done; anatomy not started. |
| G5 Composition | TODO | Needs anatomy + sdk. |
| G6 Hardware | TODO | Bridge not started. No device attached → hardware-in-loop steps will be BLOCKED until an FM-1 is connected. |
| G7 Distribution | TODO | Portable exe path proven on the skeleton; Linux ARM64/x64 + macOS builds pending. |
| G8 Release | TODO | |

## Task log

| ID | Task | Owner | Status | Evidence / notes |
|---|---|---|---|---|
| T-001 | git init, system/ monorepo skeleton, pnpm workspace | PM | DONE | system/package.json |
| T-002 | Clone upstream candidates (13 listed + fm1-emu, felucca-bsp, Felucca-Engines, melodee, skiff, fm1-dev/wiki) | PM | DONE | vendor/upstream |
| T-003 | Electron skeleton builds + portable packaging proof (`fbox.exe`, 102 MB, launches) | PM | DONE | system/distribution/artifacts/fbox.exe.json |
| T-004 | Discovery: hardware + toolchain | agent | DONE | docs/discovery/hardware-and-toolchain.md |
| T-005 | Discovery: upstream inventory + SDK API | agent | DONE | docs/discovery/upstream-inventory.md |
| T-006 | Discovery: Firmware Hub | agent | DONE | docs/discovery/firmware-hub.md |
| T-007 | Discovery: models + providers | agent | DONE | docs/discovery/models-and-providers.md |
| T-008 | Discovery: fm1-editor.com + m-vave.com | agent | DONE | docs/discovery/firmware-sources.md |
| T-009 | Keystone contracts: project-model, tool registry + policy, HostServices, renderer kit | PM | DONE | unit tests green |
| T-010 | Move `vendor/` under `system/vendor` (OP-2) and fix test paths | PM | TODO | wait until agents reading `c:\_tools\Fbox\vendor` finish |
| T-011 | Main process: security hardening, typed IPC, project service, host services | PM | DONE | system/tests/e2e/01-foundation.e2e.mjs 4/4 |
| T-012 | Hardware profile → project-model data | PM | DONE | packages/project-model/src/profiles/fm1.json |
| T-013 | Emulator core vendored + WASM build + smoke evidence | PM | DONE | system/tests/results/emu-smoke.json |
| T-014 | Requirements traceability matrix + checker | PM | DONE (living) | docs/requirements-traceability.md |
| T-020 | `@fm1box/agent` harness (providers, tool-call strategies, tasks, retrieval) | agent | DONE (core, 102 tests, live tool call); assistant UI + recipes DOING | tests/results/agent-live.json |
| T-021 | `@fm1box/runtime` (detection, provisioning, discovery, settings, wizard, supervisor) | agent | DONE (179 tests), integrated; real-app verification DOING | tests/results/system-detect.json |
| T-022 | Renderer app shell (dock workspace, navigator, inspector host, approvals, palette) | agent | DONE | tests/e2e/02, 04, 05 |
| T-023 | `@fm1box/canvas` (rasterizer, widgets, screen editor, screen tools, C gfx runtime) | agent | DONE (219 tests), integrated; real-app verification DOING; C runtime unverified | |
| T-024 | `@fm1box/motion` (flow graph, transitions, timeline, C flow runtime) | agent | DONE (132 tests), integrated; real-app verification DOING; C runtime verified on host MSVC only | |
| T-025 | `@fm1box/instruments` (kernel IR → TS + C, graph VM, editor, official inventory) | agent | DOING | |
| T-026 | `@fm1box/hub` (3 catalog sources, library, .fwsc codec, docs, Firmware Workbench) | agent | DONE (88 tests; 27 real packages parse + rebuild byte-identically), integrated; real-app verification DOING | tests/e2e/06 |
| T-027 | `@fm1box/twin` (emulator wrapper, tiers, worklet audio, MIDI, headless tools, compat matrix) | agent | DOING | |
| T-028 | `@fm1box/sdk` (toolchains, reference build, ELF/map, build engine, deployment explorer) | agent | DOING | |
| T-030 | `@fm1box/anatomy` (source/binary dissection, semantic model, pi32v2 disassembly, per-release matrix, Ghidra optional) | agent | DOING | |
| T-031 | `@fm1box/budget` (estimates + measured, bottom bar, breakdowns, deploy gating) | PM | DONE (8 tests), integrated; real-app verification DOING | tests/e2e/05 |
| T-032 | `@fm1box/bridge` (device detect, SysEx update protocol, backup/restore, recovery, simulated device) | agent | DOING | |
| T-033 | `@fm1box/composer` (extract + amalgamate across firmwares) | — | TODO | needs anatomy + sdk |
| T-034 | Blender add-on + IR round-trip (`@fm1box/blender`) | agent | DOING | |
| T-035 | Project archive formats (.fm1box etc.) import/export with path validation | PM | DONE | tests/e2e/03; packages/project-model/src/archive.test.ts |
| T-036 | Assistant chat panel + image-to-interface flow (agent, DOING); MCP extension interface (PM, DONE: packages/tools/src/mcp.ts, node transport TODO) | agent / PM | DOING | |
| T-037 | Integration pass: wire every package into main `services.ts` + renderer `registry.ts`; full e2e | PM | DOING (agent, runtime, hub, canvas, motion, budget wired; e2e 23/23) | system/tests/results/e2e-results.json |
| T-038 | Distribution: Windows NSIS + portable, Linux ARM64/x64 (Docker), macOS (BLOCKED without a Mac), SBOM, licences, checksums | — | TODO | |
| T-039 | Docs: risk-register, licenses, hardware-profiles, firmware-compatibility, setup, recovery, release | PM | DOING | |
| T-046 | OP-13: `@fm1box/docs` — markdown renderer + style registry (ledger, Groove-style feature index, PDF manual, firmware card, hotkeys), app-icon menu with splash/welcome/changelog, doc generators for the app (tools, panels, commands, JSDoc) and for firmware projects (overview/pitch, controls, screens, instruments, how-tos, changelog), HTML/PDF/markdown export, doc-coverage report | agent | DOING | |
| T-047 | Docstring + tooltip sweep over finished packages (after the in-flight engineers finish) | — | TODO | needs T-046 coverage report |
| T-045 | OP-11/OP-12: markdown changelog + docs viewer with a style registry (ledger, groove, manual, wiki …), app-icon menu (splash, welcome, changelog), changelog tooling + release gate | PM + workflow | DOING | docs/changelog.md; system/scripts/changelog.mjs |
| T-043 | OP-9 customer copy export (File menu, main tools, bundled customer docs) | PM | DOING | apps/desktop/src/main/customer-copy.ts |
| T-044 | OP-10 Composer: element catalogue for every firmware (source + binary/emulator-observed), widget study + copy, favourites, amalgamation into buildable projects with provenance/licence checks | workflow | TODO | starts when anatomy + sdk + twin land |
| T-042 | Real-app verification workflow (canvas, motion, hub, runtime, budget): e2e with real input, defect fixing, adversarial review | workflow | DOING | tests/e2e/10-14 |
| T-040 | Acceptance journey + negative tests + performance report | — | TODO | |
| T-041 | OP-8 device I/O: firmware extraction (read-back; mask-ROM helper `system/native/fm1box-usb`), hardware audio + MIDI capture (`packages/twin/src/hardware`), capture-vs-emulator comparison | workflow | DOING | design in docs/device-io-design.md |

## Open blockers

### Focused continuation, 2026-12-01

| ID | Task | Owner | Status | Evidence / notes |
|---|---|---|---|---|
| T-048 | Finish OP-18 simulated one-click verification | Codex | DONE | `system/tests/results/e2e-results-23-.json`: 3/3; physical flash still needs operator approval and hardware evidence. |
| T-049 | Working MCP stdio transport | Codex | DONE | Windows uses `system/scripts/mcp-launcher.mjs`; source and packaged process tests in `system/tests/results/mcp-stdio*.json`; 321 exposed tools. |
| T-050 | OP-20 editable starter templates | Codex | DONE (native interpretations) | Four offline starters; `system/tests/results/e2e-results-41-.json`; source-derived/faithful upstream templates remain future work. |
| T-051 | OP-19 pre-commit docs hook and conventions | Claude | DONE | `docs/conventions.md`; `system/githooks/pre-commit` → `system/scripts/check-staged-docs.mjs`; `system/tests/check-staged-docs.test.ts` 3/3. |
| T-052 | OP-21 feature-index defect + Skiff-learn style | Claude | DONE | `packages/docs` styles tests; assimilation (`docs.assimilateStyle`) existed already. |
| T-053 | OP-22 mesh2d widget, tri op, Blender copy-buffer paste, h1 starter | Claude | DONE (emulator/device animation not evidenced) | canvas `mesh2d.test.ts`; `blender-live.test.ts` (e)(f) with real Blender; real 5.3 copy buffer read. |

| ID | Blocker | Needed to resolve |
|---|---|---|
| B-1 | (Partly lifted) An FM-1 is attached. Detection and play/capture can now be evidenced on hardware. Flashing waits for the bridge review + the operator's in-app approval; extraction waits for the operator's decision; recovery cannot be rehearsed on hardware without risking the unit | Bridge + capture packages integrated and reviewed; operator present for approvals |
| B-2 | Recommended default model `qwen3.5:4b` cannot be pulled on installed Ollama 0.22.1 | Operator updates Ollama, or approves the managed side-by-side copy |
| B-3 | No Ghidra/Java installed → Ghidra decompilation runs cannot be evidenced | Operator installs Ghidra + JDK (or approves download); integration is optional by design |
| B-4 | macOS build cannot be produced or tested on this machine | A macOS host |
| B-5 | DGX Spark ARM64 acceptance run requires running the Linux ARM64 build on `lilspark` | Operator authorizes copying + running the build on the Spark (SSH access) |
| B-6 | No MIDI controller attached → physical-MIDI acceptance step cannot be evidenced | Operator connects a controller (e.g. MiniLab 3) |
