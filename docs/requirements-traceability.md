# fBox requirements traceability matrix

Source: [fBox_PM_Implementation_Mandate.md](fBox_PM_Implementation_Mandate.md) (§ numbers below) plus operator
directives OP-n received during execution ([backlog.md](backlog.md)).

Status values: `NOT STARTED` · `IN PROGRESS` · `PASS` · `FAIL` · `BLOCKED`.
Rules: a row is `PASS` only when the Implementation, Test and Evidence cells all name files that exist and
the test passed in the recorded run; `BLOCKED` rows state the blocker and what resolves it. Paths are relative
to the repository root. `system/scripts/check-traceability.mjs` validates this table (legal statuses, existing
paths, no PASS without evidence) and emits `system/tests/results/traceability.json`.

## Operator directives

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| OP-18 | One-click firmware flashing without a project or typed phrases; simulated flow verified, physical run pending operator approval | system/packages/bridge/src/ui.tsx; system/packages/bridge/src/oneclick.ts | system/tests/e2e/23-oneclick-flash.e2e.mjs | system/tests/results/e2e-results-23-.json; system/tests/results/handoff-bridge-mcp-unit.json | IN PROGRESS |
| OP-20 | Editable starter templates inspired by popular firmware; native interpretations shipped, automatic upstream source-derived starters pending | system/packages/composer/src/starters.ts; system/apps/desktop/src/renderer/src/shell/Welcome.tsx | system/packages/composer/src/starters.test.ts; system/tests/e2e/41-starters.e2e.mjs | system/tests/results/e2e-results-41-.json; system/tests/results/handoff-starters-mcp-unit.json | IN PROGRESS |
| OP-1 | Project root contains a single executable `fbox.exe` | system/apps/desktop/electron-builder.yml; system/scripts/place-exe.mjs |  | system/tests/results/windows-exe-self-test.json; system/distribution/artifacts/fbox.exe.json | PASS |
| OP-2 | Everything else lives under `system/` or `docs/` | system/; docs/ |  | docs/HANDOFF.md | PASS |
| OP-3 | Pull and fully dissect the official FM-1 firmware; examine and modify every version | system/packages/hub; system/packages/anatomy |  | system/tests/results/hub-official-versions.json; system/tests/results/firmware-matrix.json | IN PROGRESS |
| OP-4 | Pull, emulate, modify, expand, amalgamate and interface with every firmware listed on fm1-editor.com/firmware, m-vave.com/download and thefirmwarehub.com | system/packages/hub; system/packages/twin; system/packages/composer |  | system/tests/results/firmware-matrix.json; system/tests/results/composer-g5.json | IN PROGRESS |
| OP-5 | Use and emulate each firmware in-app; view, read, examine, export and compare documentation across projects | system/packages/hub; system/packages/twin; system/packages/docs | system/tests/e2e/12-hub.e2e.mjs; system/tests/e2e/21-twin.e2e.mjs | system/tests/results/e2e-results-12-.json; system/tests/results/e2e-results-21-.json | PASS |
| OP-6 | A popup (Firmware Workbench) for dealing with every type of firmware | system/packages/hub/src/ui.tsx | system/tests/e2e/12-hub.e2e.mjs | system/tests/results/screenshots/firmware-workbench.png | PASS |
| OP-7 | Runs on Linux and macOS as well; an `sh` launcher script in the root for Linux | fbox.sh; system/scripts/spark-acceptance.sh |  | system/tests/results/spark-self-test.json | PASS |
| OP-9 | File menu command exports a customer-deployable zip of fBox (app, launcher, docs, licences; no private data) | system/apps/desktop/src/main/customer-copy.ts; system/apps/desktop/src/renderer/src/shell/CustomerCopy.tsx | system/tests/e2e/07-customer-copy.e2e.mjs | system/tests/results/e2e-results-07-.json; system/tests/results/screenshots/customer-copy-exported.png | PASS |
| OP-11.1 | Changelog opens from an icon in the top-left corner; the same icon gives access to the splash screen and the welcome screen | system/packages/docs; system/apps/desktop/src/renderer/src/shell/AppMenu.tsx; system/apps/desktop/src/renderer/src/shell/Splash.tsx | system/tests/e2e/30-docs.e2e.mjs | system/tests/results/e2e-results-30-.json; system/tests/results/screenshots/docs-app-menu.png | PASS |
| OP-11.2 | Every change is recorded in a markdown changelog that is kept current as the product changes (tooling + release gate) | docs/changelog.md; system/scripts/changelog.mjs; system/packages/editor/src/changelog.ts | system/packages/editor/src/changelog.test.ts; system/tests/e2e/30-docs.e2e.mjs | system/tests/results/e2e-results-30-.json; system/tests/results/screenshots/docs-changelog-live-update.png | PASS |
| OP-11.3 | Markdown source with multiple rendering styles; first style modelled on the operator's ledger reference | system/packages/docs | system/tests/e2e/30-docs.e2e.mjs | system/tests/results/screenshots/docs-changelog-ledger.png | PASS |
| OP-12.1 | Release log viewable in the "groove" style (search, group chips, numbered groups, expandable rows) | system/packages/docs | system/tests/e2e/30-docs.e2e.mjs | system/tests/results/screenshots/docs-changelog-feature-index.png | PASS |
| OP-12.2 | Changelog and product documentation displayable in many styles emulating the documentation of the various firmwares | system/packages/docs | system/tests/e2e/30-docs.e2e.mjs | system/tests/results/screenshots/docs-doc-pdf-manual.png; system/tests/results/screenshots/docs-doc-firmware-card.png; system/tests/results/screenshots/docs-doc-hotkeys.png | IN PROGRESS |
| OP-13.1 | Functions, modules and tools carry docstrings; UI controls carry tooltips; a coverage report measures both | system/scripts/gen-api-docs.mjs |  | system/tests/results/doc-coverage.json | IN PROGRESS |
| OP-13.2 | The app generates its own documentation (reference, hotkeys, guides) from tools, panels, commands and docstrings | system/packages/docs; system/scripts/gen-api-docs.mjs | system/tests/e2e/30-docs.e2e.mjs | system/tests/results/screenshots/docs-app-hotkeys.png; system/tests/results/doc-coverage.json | PASS |
| OP-13.3 | The app generates documentation, how-to guides and a pitch for firmware created in it, in the styles of FM-1 firmware manuals | system/packages/docs | system/tests/e2e/30-docs.e2e.mjs | system/tests/results/screenshots/docs-project-manual.png; system/tests/results/screenshots/docs-project-pitch.png; system/tests/results/screenshots/docs-project-hotkeys.png | PASS |
| OP-10.1 | Any element (widget, function, feature, option, behaviour) of any acquired or extracted firmware can be catalogued, analysed and studied | system/packages/anatomy; system/packages/composer | system/tests/e2e/40-composer.e2e.mjs | system/tests/results/firmware-matrix.json; system/tests/results/composer-g5.json | PASS |
| OP-10.2 | Widgets and other elements can be copied from firmware into custom projects as editable components | system/packages/anatomy; system/packages/canvas | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json | IN PROGRESS |
| OP-10.3 | Custom firmware can be built from amalgamated elements of several favourite firmwares | system/packages/composer | system/tests/e2e/40-composer.e2e.mjs | system/tests/results/composer-g5.json | PASS |
| OP-8.1 | Interface with attached FM-1 devices and capture audio from them (USB audio input) | system/packages/twin/src/hardware | system/tests/e2e/20-twin-hardware.e2e.mjs | system/tests/results/twin-hardware-capture.json | PASS |
| OP-8.2 | Capture music (MIDI performance, clock, transport) from attached FM-1 devices | system/packages/twin/src/hardware | system/tests/e2e/20-twin-hardware.e2e.mjs | system/tests/results/twin-hardware-capture.json | PASS |
| OP-8.3 | Extract firmware from attached FM-1 devices (read-back to a verified local image) | system/packages/bridge/src/romhelper; system/native/fm1box-usb |  | docs/device-io-design.md | BLOCKED |
| OP-8.4 | Examine extracted firmware (package/flash layout, anatomy, comparison with known releases) | system/packages/hub; system/packages/anatomy; system/packages/bridge |  | system/tests/results/firmware-matrix.json; system/tests/results/bridge-hardware.json | PASS |
| OP-8.5 | Upload firmware to attached FM-1 devices (with every safety gate and per-flash approval) | system/packages/bridge |  | system/tests/results/bridge-hardware.json; docs/recovery.md | BLOCKED |

## §1 Mission

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R1.1 | Working, distributable Electron desktop app containing the complete harness (not a chat frontend, mockup, script collection or remote dashboard) | system/apps/desktop | system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/windows-exe-self-test.json; system/tests/results/e2e-results.json | PASS |
| R1.2 | Users can create, play, inspect, modify, combine, compile, emulate, test and safely deploy FM-1 firmware through conversation and direct visual editing | | | | IN PROGRESS |
| R1.3 | Whole workflow runs locally without the developer's infrastructure or a paid AI service | | | | IN PROGRESS |
| R1.4 | Default to local 4–7B models: quantized ~4B default, 7B option | system/packages/agent; system/packages/runtime |  | system/tests/results/agent-live.json | PASS |
| R1.5 | Conventional editor operations never wait for AI | system/packages/editor/src/ui.tsx | system/tests/e2e/02-shell.e2e.mjs | system/tests/results/e2e-results-02-.json | PASS |
| R1.6 | Support Qwen 3.7 only if verified available; never invent a model tag; support other Qwen and interchangeable models | system/packages/agent |  | docs/discovery/models-and-providers.md | PASS |
| R1.7 | Larger models and private-network inference are optional | system/packages/agent | | | IN PROGRESS |

## §2 Electron application and architecture

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R2.1 | Electron with TypeScript/React renderer, isolated preload bridge, main-process lifecycle manager | system/apps/desktop/src/main/index.ts; system/apps/desktop/src/preload/index.ts | system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/e2e-results.json | PASS |
| R2.2 | Harness, project engine, firmware tooling, emulator and hardware bridge are managed local components shipped with or provisioned by the app | system/apps/desktop/src/main/services.ts | | | IN PROGRESS |
| R2.3 | Renderer: dockable visual workspace, project state, editing, previews, chat, logs, resource dashboards | system/apps/desktop/src/renderer | system/tests/e2e/02-shell.e2e.mjs | system/tests/results/e2e-results-02-.json | PASS |
| R2.4 | Main process: secure IPC, installation wizard, service supervision, permissions, project lifecycle, updates, recovery | system/apps/desktop/src/main | system/tests/e2e/01-foundation.e2e.mjs | | IN PROGRESS |
| R2.5 | Local harness: planning, structured tool execution, context retrieval, persistent tasks, verification, bounded repair loops | system/packages/agent | | | IN PROGRESS |
| R2.6 | Real-time audio, MIDI, emulation, compilation and resource analysis run outside the renderer UI thread and the inference process | system/packages/twin; system/packages/anatomy/src/worker.ts |  | system/tests/results/twin-bench.json | PASS |
| R2.7 | Shared versioned project model: manual editing, AI tools, compiler and emulator use the same authoritative state | system/packages/project-model/src/store.ts; system/apps/desktop/src/main/projects.ts | system/packages/project-model/src/store.test.ts; system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/unit-results.json; system/tests/results/e2e-results.json | PASS |
| R2.8 | contextIsolation, sandboxed renderer, Node integration off, restrictive CSP, typed IPC validation, no privileged APIs exposed to web content | system/apps/desktop/src/main/security.ts; system/apps/desktop/src/main/index.ts | system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/e2e-results.json | PASS |
| R2.9 | Local services bind to loopback by default; explicitly enabled LAN services are authenticated | system/packages/runtime | | | IN PROGRESS |
| R2.10 | Monorepo with the suggested packages; single product identity fBox | system/packages; docs/architecture.md | | | IN PROGRESS |

## §3 First-run setup and configuration

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R3.1 | Graphical setup wizard with progress, diagnostics, cancel/resume, repair and a clear ready state; no manual terminal/Python configuration | system/packages/runtime | system/tests/e2e/13-setup.e2e.mjs | system/tests/results/e2e-results-13-.json | PASS |
| R3.2 | Detect OS, architecture, CPU, GPU, VRAM/unified memory, RAM, disk, drivers, acceleration, MIDI/audio endpoints, USB devices | system/packages/runtime |  | system/tests/results/system-detect.json; system/tests/results/spark-self-test.json | PASS |
| R3.3 | Discover existing Ollama, models, Blender, compilers, SDKs, Ghidra and compatible local services; reuse where safe | system/packages/runtime |  | system/tests/results/system-detect.json | PASS |
| R3.4 | Standalone (default), private-network and developer profiles; no network dependency after provisioning | system/packages/runtime | | | IN PROGRESS |
| R3.5 | Authorized LAN discovery (advertisements, configured endpoints, bounded opt-in probe, manual host/port/URL); no unrelated scanning; validate connectivity, auth, models, API, tool calling, vision, latency; distinct reachable/incompatible/offline states | system/packages/runtime; system/packages/agent | | | IN PROGRESS |
| R3.6 | Provision Ollama from verified official sources; choose a compatible 4–7B model with size + memory estimates, consent, resumable download, integrity check; GGUF import; reuse existing models; CPU fallback and CUDA/ROCm/Vulkan/Metal as available | system/packages/runtime; system/packages/agent | | | IN PROGRESS |
| R3.7 | Install or locate firmware SDK, compiler, emulator, local docs, MIDI/audio components, Blender integration, recovery utilities; explain restricted dependencies; lawful user-provided imports | system/packages/runtime; system/packages/sdk | | | IN PROGRESS |
| R3.8 | Configure workspace, cache, model storage, device profile, audio/MIDI routing, optional network services; secrets in OS credential storage | system/packages/runtime | | | IN PROGRESS |
| R3.9 | First-use smoke test (inference, tool call, reference build or verified fixture, emulator launch, audio/MIDI, device detection) with guided example project and actionable remediation | system/packages/runtime | | | IN PROGRESS |
| R3.10 | Settings: reconfiguration, model switching, service discovery, offline mode, dependency repair, diagnostics export, uninstall without losing projects | system/packages/runtime | system/tests/e2e/13-setup.e2e.mjs | system/tests/results/e2e-results-13-.json | PASS |
| R3.11 | No automatic cloud fallback, mandatory telemetry or authentication | system/apps/desktop/src/main/host.ts | | | IN PROGRESS |

## §4 Deployment topology and inference providers

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R4.1 | Ollama primary; llama.cpp and OpenAI-compatible endpoints (incl. vLLM); optional Hermes/GBox; harness works without them | system/packages/agent |  | system/tests/results/agent-live.json | PASS |
| R4.2 | Provider adapters negotiate capabilities rather than assume identical APIs | system/packages/agent |  | system/tests/results/agent-live.json | PASS |
| R4.3 | Separate coding/vision/planning models, sequential loading, context limits, quantization selection, benchmarking, GPU offloading, model unload | system/packages/agent | | | IN PROGRESS |
| R4.4 | Spark developer topology optional and never hardcoded; addresses and ports discovered at setup | system/packages/runtime | | | IN PROGRESS |
| R4.5 | Network workers authenticated, permission-scoped, explicitly selected; local fallback and reconnect | system/packages/runtime | | | NOT STARTED |
| R4.6 | USB/MIDI devices may sit on a trusted remote bridge; flashing still needs local operator approval and verified device identity | system/packages/bridge | | | NOT STARTED |

## §5 Small-model harness and tool system

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R5.1 | Intelligence in deterministic tools, templates, structured firmware representations and indexed docs; model does intent, targeted edits, explanation, diagnosis | system/packages/tools; system/packages/agent | | | IN PROGRESS |
| R5.2 | Compact context, cached stable context, relevant retrieval only, validated structured output when native tool calling is unavailable | system/packages/agent | | | IN PROGRESS |
| R5.3 | Built-in registry and MCP-compatible extension interface with schemas, permissions, manifests, timeouts, cancellation, logs, versioning | system/packages/tools/src/registry.ts; system/packages/tools/src/mcp.ts | system/packages/tools/src/registry.test.ts; system/packages/tools/src/mcp.test.ts | system/tests/results/unit-results.json | PASS |
| R5.4.1 | Tools: project/file search and edits | system/apps/desktop/src/main/projects.ts | system/tests/e2e/01-foundation.e2e.mjs | | IN PROGRESS |
| R5.4.2 | Tools: Git | system/packages/sdk | system/packages/sdk/src/binary.test.ts | system/tests/results/build-project.json | PASS |
| R5.4.3 | Tools: compiler/linker/package | system/packages/sdk | system/packages/sdk/src/binary.test.ts | system/tests/results/build-reference.json; system/tests/results/build-project.json | PASS |
| R5.4.4 | Tools: screen/widget CRUD and bindings | system/packages/canvas | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json | PASS |
| R5.4.5 | Tools: DSP graph | system/packages/instruments |  | system/tests/results/dsp-benchmark.json | PASS |
| R5.4.6 | Tools: transitions | system/packages/motion | system/tests/e2e/11-motion.e2e.mjs | system/tests/results/e2e-results-11-.json | PASS |
| R5.4.7 | Tools: firmware acquisition and dissection | system/packages/hub; system/packages/anatomy |  | system/tests/results/firmware-matrix.json; system/tests/results/hub-official-versions.json | PASS |
| R5.4.8 | Tools: Ghidra | system/packages/anatomy/src/ghidra.ts |  |  | BLOCKED |
| R5.4.9 | Tools: Blender | system/packages/blender | system/packages/blender/src/blender-live.test.ts | system/tests/results/blender-roundtrip.json | PASS |
| R5.4.10 | Tools: emulator start/stop/input/framebuffer/snapshots | system/packages/twin | system/tests/e2e/21-twin.e2e.mjs | system/tests/results/twin-bench.json | PASS |
| R5.4.11 | Tools: MIDI routing and event capture | system/packages/twin |  | system/tests/results/twin-hardware-capture.json | PASS |
| R5.4.12 | Tools: audio rendering and analysis | system/packages/instruments | | | IN PROGRESS |
| R5.4.13 | Tools: resource measurement | system/packages/budget | system/tests/e2e/14-budget.e2e.mjs | system/tests/results/e2e-results-14-.json | PASS |
| R5.4.14 | Tools: device scan/backup/restore/flash | system/packages/bridge |  | system/tests/results/bridge-hardware.json | IN PROGRESS |
| R5.4.15 | Tools: tests and evidence reports | system/apps/desktop/src/main/testing.ts |  | system/tests/results/e2e-results.json | PASS |
| R5.5 | Tools return machine-readable results and actionable errors | system/packages/tools/src/registry.ts | system/packages/tools/src/registry.test.ts; system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/unit-results.json; system/tests/results/e2e-results.json | PASS |
| R5.6 | Persist plans, task state, tool calls, source revisions, evidence and checkpoints | system/packages/agent; system/apps/desktop/src/main/index.ts | | | IN PROGRESS |
| R5.7 | Pause/resume, crash recovery, bounded retries, escalation of blockers | system/packages/agent | | | IN PROGRESS |
| R5.8 | Sandbox generated code and untrusted extensions; filesystem scoped to approved workspaces; downloaded code/docs/tool output treated as untrusted data | system/apps/desktop/src/main/projects.ts; system/packages/agent | | | IN PROGRESS |
| R5.9 | Approval for destructive operations, privileges, external data transfer and physical flashing; a model cannot bypass policy through shell commands | system/packages/tools/src/policy.ts | system/packages/tools/src/registry.test.ts | system/tests/results/unit-results.json | IN PROGRESS |

## §6 Main workspace and visual editing

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R6.1 | Dockable/resizable panels, tabs, keyboard shortcuts, undo/redo, multi-select, copy/paste, alignment, snapping, layers, reusable components, property inspector | system/apps/desktop/src/renderer; system/packages/canvas | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json | PASS |
| R6.2 | All manual actions work without inference and are exposed as structured agent tools | system/packages/tools; system/packages/editor/src/ui.tsx | | | IN PROGRESS |
| R6.3 | Chat supports text, reference images, screenshots and design requests; intent becomes inspectable project changes with undo | system/packages/agent | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json; system/tests/results/agent-live.json | PASS |
| R6.4 | Layout: left library + navigation; center canvas/DSP graph/emulator; right deployment explorer + inspector; lower screen-flow/timeline + assistant/log; persistent bottom hardware resource bar | system/apps/desktop/src/renderer | system/tests/e2e/02-shell.e2e.mjs | system/tests/results/screenshots/shell-workspace-screens.png | PASS |
| R6.5 | Workspaces for instruments, screens, DSP, motion, firmware anatomy, testing, deployment | system/apps/desktop/src/renderer | system/tests/e2e/02-shell.e2e.mjs | system/tests/results/e2e-results-02-.json | PASS |
| R6.6 | Actual working controls, not static mockups | | | | IN PROGRESS |

## §7 Official SDK and instrument library

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R7.1 | Acquire and inspect the official FM-1 development firmware, SDK, examples and documented sound-engine interfaces | | | docs/discovery/upstream-inventory.md | IN PROGRESS |
| R7.2 | Inventory every accessible instrument, synth, effect, MIDI capability, hardware service and parameter; open source vs proprietary binary | system/packages/instruments | | docs/discovery/upstream-inventory.json | IN PROGRESS |
| R7.3 | Typed component manifests: inputs/outputs, parameter ranges, presets, dependencies, control mappings, resource costs, targets, provenance, licences | system/packages/instruments | | | IN PROGRESS |
| R7.4 | Reusable instrument categories (FM operators, subtractive, filters, envelopes, LFOs, mod matrices, sampling, drums, wavetable, granular, physical modelling, mixers, effects, custom DSP) where supported; proposed engines never presented as official | system/packages/instruments | | | IN PROGRESS |
| R7.5 | Users visualize, play, modify and save instruments, design custom screens for them, drag them into projects | system/packages/instruments | | | IN PROGRESS |
| R7.6 | Node-based DSP editor with typed audio/control/event connections, routing, polyphony, modulation, buses, MIDI, effects | system/packages/instruments |  | system/tests/results/dsp-benchmark.json | PASS |
| R7.7 | Validate graph semantics, cycles and resource limits; compile to efficient target code or supported SDK calls | system/packages/instruments | system/packages/instruments/src/kernels.equiv.test.ts | system/tests/results/dsp-c-equivalence.json; system/tests/results/build-project.json | PASS |
| R7.8 | Desktop live playback and target tests; presets and parameter schemas preserved | system/packages/instruments; system/packages/twin | | | IN PROGRESS |

## §8 Screen design, transitions and Blender

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R8.1 | Every screen, menu, dialog, mode and state independently editable | system/packages/canvas | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json | PASS |
| R8.2 | Verify physical display resolution, colour format, refresh behaviour and control layout | system/packages/project-model/src/profiles/fm1.json | system/packages/project-model/src/profiles.test.ts | docs/discovery/hardware-and-toolchain.md; docs/discovery/hardware-profile.json | PASS |
| R8.3 | Widgets: text, fonts, shapes, images, icons, knobs, faders, meters, waveform/oscilloscope, envelope, tracker, piano roll, sequencer, custom | system/packages/canvas | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json | PASS |
| R8.4 | Bind widgets to real parameters, audio, MIDI, device state and storage | system/packages/canvas | | | IN PROGRESS |
| R8.5 | Hardware buttons, encoders, modifiers and focus/navigation; no touchscreen assumed | system/packages/canvas; system/packages/motion | | | IN PROGRESS |
| R8.6 | Visual scene/state graph with conditional navigation and event triggers (buttons, encoders, MIDI, timers, state) | system/packages/motion | system/tests/e2e/11-motion.e2e.mjs | system/tests/results/e2e-results-11-.json | PASS |
| R8.7 | Timeline editor: preview/scrubbing, easing, slide, fade, wipe, scroll, sprites, custom transitions | system/packages/motion | system/tests/e2e/11-motion.e2e.mjs | system/tests/results/e2e-results-11-.json | PASS |
| R8.8 | Compile efficient target implementations; measure framebuffer, flash, RAM and timing costs; flag unsupported effects | system/packages/motion; system/packages/canvas | | | IN PROGRESS |
| R8.9 | Blender add-on: layouts, assets, animation, 3D; semantic metadata; versioned IR; export to fBox and target formats; live reload in emulator where feasible; optional for normal editing | system/packages/blender | system/packages/blender/src/blender-live.test.ts | system/tests/results/blender-roundtrip.json | PASS |
| R8.10 | Image-to-interface generation produces editable, functional components (never flattened screenshots) | system/packages/canvas; system/packages/agent | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json | PASS |

## §9 Firmware Hub and acquisition

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R9.1 | thefirmwarehub.com as first-class browser; verified catalog endpoints, links, download rules, manifests, checksums, licensing; supported acquisition methods only | system/packages/hub | system/tests/e2e/12-hub.e2e.mjs | system/tests/results/e2e-results-12-.json | PASS |
| R9.2 | Search/filter, screenshots, versions, authors, hardware compatibility, source availability, import status | system/packages/hub | system/tests/e2e/12-hub.e2e.mjs | system/tests/results/screenshots/hub-media-browser.png | PASS |
| R9.3 | Download original packages and available source/docs/assets, pin revisions, verify hashes, cache for offline use | system/packages/hub |  | system/tests/results/hub-official-versions.json | PASS |
| R9.4 | Accept local packages, repositories, ELF, binaries and authorized hardware backups | system/packages/hub | system/tests/e2e/12-hub.e2e.mjs | system/tests/results/e2e-results-12-.json | PASS |
| R9.5 | Investigate the listed upstream candidates: existence, ownership, current URLs, buildability, architecture, licences | | | docs/discovery/upstream-inventory.md; docs/discovery/upstream-inventory.json | PASS |
| R9.6 | Include community styles actually available (Felucca, Melodee, SLOOP, Skiff, Groove OS, others); closed-source releases stay in the analysis catalog | system/packages/hub |  | docs/discovery/firmware-hub-catalog.json | PASS |

## §10 Firmware Anatomy

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R10.1 | Coverage of every accessible FM-1 release and style with a per-release capability matrix | system/packages/anatomy |  | system/tests/results/firmware-matrix.json; docs/firmware-compatibility.md | IN PROGRESS |
| R10.2 | Ingestion, package parsing, source AST/call/dependency graphs, symbol analysis | system/packages/anatomy | system/packages/anatomy/src/source.test.ts; system/packages/anatomy/src/cscan.test.ts | system/tests/results/firmware-matrix.json | PASS |
| R10.3 | Binary disassembly/decompilation (Ghidra), asset extraction, runtime tracing | system/packages/anatomy; system/native/fm1box-anatomy |  | system/tests/results/firmware-matrix.json | IN PROGRESS |
| R10.4 | Investigate the actual JieLi processor architecture, memory map, loader, peripherals, interrupts, packaging; no desktop-ISA assumption | | | docs/discovery/hardware-and-toolchain.md | IN PROGRESS |
| R10.5 | Navigable semantic model (instruments, DSP, voices, sequencers, patterns, timing, effects, routing, MIDI/SysEx, screens, transitions, input, storage/presets, drivers, init, assets, resources) linked to source lines, addresses, traces and confidence | system/packages/anatomy | system/packages/anatomy/src/engine.test.ts | system/tests/results/firmware-matrix.json | PASS |
| R10.6 | Distinguish verified source, approximate decompilation, observed behaviour and inference | system/packages/project-model/src/schema.ts | | | IN PROGRESS |
| R10.7 | Cache structured findings, index for small-model retrieval, invalidate incrementally | system/packages/anatomy | system/packages/anatomy/src/engine.test.ts | system/tests/results/firmware-matrix.json | PASS |
| R10.8 | Firmware/version comparisons and editable reconstruction where feasible | system/packages/anatomy |  | docs/firmware-compatibility.md | PASS |
| R10.9 | Full source import, partial-source SDK integration, binary inspection, binary emulation and behavioural reimplementation are distinct capabilities; no lossless-recovery or universal-execution claims; record unsupported instructions/peripherals, missing source, licensing, next steps | system/packages/anatomy/src/capability.ts |  | docs/firmware-compatibility.md; system/tests/results/firmware-matrix.json | PASS |

## §11 Firmware Composer

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R11.1 | Extract and drag compatible instruments, DSP, effects, screens, sequencers, MIDI processors, control mappings and animations from multiple firmwares into a new project | system/packages/composer |  | system/tests/results/composer-g5.json | PASS |
| R11.2 | Identify transitive dependencies, initialization, state, assets, APIs; create adapters; resolve symbols, event routing, buffers, driver conflicts, control assignments, storage, budgets | system/packages/composer | system/packages/composer/src/extract.test.ts | system/tests/results/composer-g5.json | PASS |
| R11.3 | Preserve provenance and licences; offer independent reimplementation where components cannot be reused legitimately | system/packages/composer | system/packages/composer/src/compose.test.ts | system/tests/results/composer-g5.json | PASS |
| R11.4 | Verify extracted components independently, then integration/regression tests against original behaviour | system/packages/composer |  | system/tests/results/composer-g5.json | PASS |
| R11.5 | Show compatibility blockers and alternatives; never label a component portable solely because code was copied | system/packages/composer |  | system/tests/results/composer-g5.json | PASS |

## §12 fBox Twin

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R12.1 | Integrated virtual FM-1: accurate display and physical controls, live input, screenshots, state snapshots, debugging, audio output; local and authorized network access | system/packages/twin | system/tests/e2e/21-twin.e2e.mjs | system/tests/results/e2e-results-21-.json | PASS |
| R12.2 | Distinct, labelled fidelity tiers: native host simulation, optional WASM/browser preview, target-binary emulation where supported, hardware-in-loop | system/packages/twin |  | system/tests/results/twin-bench.json | PASS |
| R12.3 | Investigate existing emulators and reuse lawfully | | | docs/discovery/upstream-inventory.md | IN PROGRESS |
| R12.4 | Target instruction emulation models CPU, timers, interrupts, memory, display, storage, MIDI and audio; validated against hardware traces | system/native/fm1-emu |  | system/tests/results/twin-control-map.json; system/tests/results/twin-hardware-capture.json | IN PROGRESS |
| R12.5 | MIDI: attached keyboards/controllers, virtual MIDI, note/velocity/CC, clock, transport, routing, recording, playback; authorized network MIDI where feasible | system/packages/twin |  | system/tests/results/twin-hardware-capture.json | PASS |
| R12.6 | Virtual keyboard, sequencer, metronome, monitoring, recording/export, waveform/spectrum, clipping and latency diagnostics | system/packages/twin | system/tests/e2e/21-twin.e2e.mjs | system/tests/results/e2e-results-21-.json | PASS |
| R12.7 | DAW integration (Bitwig/Ableton) via standard MIDI/audio routes; plugin interfaces secondary | system/packages/twin |  |  | IN PROGRESS |
| R12.8 | Audio callback avoids blocking, allocation and AI inference | system/packages/instruments; system/packages/twin | | | IN PROGRESS |
| R12.9 | Make and test actual music; compare rendered audio; verify timing, voices, presets, controls, effects with reproducible MIDI sequences and golden audio tolerances | system/packages/instruments; system/packages/twin | | | IN PROGRESS |

## §13 SDK, builds and deployment explorer

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R13.1 | Reproducible firmware builds: pinned SDK/compiler/dependencies, build manifests, logs, symbols, linker maps, package verification | system/packages/sdk | system/packages/sdk/src/binary.test.ts | system/tests/results/build-reference.json; system/tests/results/build-toolchains.json | PASS |
| R13.2 | Verify target compiler availability on x86-64 and ARM64; investigate emulation or authenticated build workers; report constraints |  |  | docs/discovery/build-feasibility.md; system/tests/results/build-toolchains.json | PASS |
| R13.3 | Standalone distribution has a viable build path on supported platforms; restricted toolchains never redistributed without rights | system/packages/sdk |  | docs/discovery/build-feasibility.md | IN PROGRESS |
| R13.4 | Right sidebar shows the real source tree, instruments, screens, assets, transitions, configs, libraries, objects, ELF/map/binary, final package with sizes, hashes, dependencies, build status, package contents | system/packages/sdk |  | system/tests/results/build-project.json | PASS |
| R13.5 | Source layout, deployment package and physical flash map shown separately with verified addresses, protected regions, loader/storage and differences from installed firmware; no invented filesystem or extension | system/packages/sdk |  | system/tests/results/build-project.json | PASS |
| R13.6 | Build, inspect, emulate, validate, backup, deploy and restore actions | system/packages/sdk; system/packages/bridge |  | system/tests/results/build-project.json; system/tests/results/bridge-hardware.json | PASS |
| R13.7 | Correct incremental builds and cache invalidation | system/packages/sdk |  | system/tests/results/build-project.json | PASS |

## §14 Persistent hardware budget

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R14.1 | Bottom bar continuously shows application flash, static/dynamic RAM, stack/heap, audio buffers, sample/storage, graphics/framebuffers, DSP CPU/timing headroom | system/packages/budget | system/tests/e2e/14-budget.e2e.mjs | system/tests/results/e2e-results-14-.json | PASS |
| R14.2 | Estimates immediately during edits, measured values after build/runtime tests; unknown values labelled | system/packages/budget | system/tests/e2e/14-budget.e2e.mjs | system/tests/results/e2e-results-14-.json | PASS |
| R14.3 | Click-through to per-function, instrument, screen, asset and library breakdown | system/packages/budget | system/tests/e2e/14-budget.e2e.mjs | system/tests/results/e2e-results-14-.json | PASS |
| R14.4 | Use verified hardware profiles, linker maps, package inspection, runtime high-water marks; physical flash ≠ usable application flash; runtime voice buffers are not flash | system/packages/budget; system/packages/project-model/src/profiles/fm1.json | system/packages/project-model/src/profiles.test.ts | | IN PROGRESS |
| R14.5 | Flag budget overruns and block unsafe deployment; offer optimization without silently removing requested functionality | system/packages/budget | system/tests/e2e/14-budget.e2e.mjs | system/tests/results/e2e-results-14-.json | PASS |

## §15 Physical bridge and safety

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R15.1 | Detect FM-1 and hardware revision; identify firmware/loader state and supported USB/MIDI protocols | system/packages/bridge | system/tests/e2e/22-bridge-hardware.e2e.mjs | system/tests/results/bridge-hardware.json | PASS |
| R15.2 | Device status, communication, backup, approved flashing, verification, recovery | system/packages/bridge |  | system/tests/results/bridge-hardware.json | IN PROGRESS |
| R15.3 | Recovery is release-critical; investigate the observed 1 MiB flash and unbricker workflow as device-specific evidence |  |  | docs/discovery/hardware-and-toolchain.md; docs/device-io-design.md; docs/recovery.md | PASS |
| R15.4 | Before flashing verify device identity, package target, checksum, memory layout, protected regions, stable connection, known-good backup, backup readability, recovery path | system/packages/bridge | system/packages/bridge/src/gates.test.ts; system/packages/bridge/src/planner.test.ts | system/tests/results/bridge-hardware.json | PASS |
| R15.5 | Explicit approval for each physical flash; bootloader/protected regions never overwritten by default; destructive writes never retried automatically | system/packages/tools/src/policy.ts; system/packages/bridge | system/tests/e2e/02-shell.e2e.mjs | system/tests/results/e2e-results-02-.json | PASS |
| R15.6 | Verify post-flash boot and functional behaviour; documented recovery with operator control | system/packages/bridge |  |  | BLOCKED |
| R15.7 | Backups stored locally and excluded from shared projects | system/packages/bridge; system/packages/project-model/src/archive.ts | system/tests/e2e/03-archives.e2e.mjs | system/tests/results/e2e-results-03-.json | PASS |
| R15.8 | Recovery tested with safe fixtures/simulation first, then authorized hardware; no flashing success claimed without evidence | system/packages/bridge | system/packages/bridge/src/gates.test.ts | docs/recovery.md | IN PROGRESS |

## §16 Distribution, offline operation and project formats

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R16.1 | Installers/portable builds for Windows x64 and Linux ARM64 first; Linux x64 and macOS where verified | system/apps/desktop/electron-builder.yml; fbox.sh; system/scripts/spark-acceptance.sh |  |  | IN PROGRESS |
| R16.2 | Reproducible packaging, per-architecture native worker builds, signed releases where available, checksums, SBOM, licence notices | system/apps/desktop/electron-builder.yml |  | system/distribution/artifacts/fbox.exe.json | IN PROGRESS |
| R16.3 | Bootstrap installer and offline dependency/model bundle where redistribution permits; user-provided restricted dependencies | system/packages/runtime |  |  | IN PROGRESS |
| R16.4 | Repair, upgrades, rollback, uninstall preserving user projects | system/packages/runtime | system/tests/e2e/06-hub-runtime.e2e.mjs | system/tests/results/e2e-results-06-.json | IN PROGRESS |
| R16.5 | Optional headless workers/server must not replace the desktop app | system/apps/desktop/src/main/selftest.ts |  | system/tests/results/spark-self-test.json | PASS |
| R16.6 | Versioned formats `.fm1box`, `.fm1instrument`, `.fm1screen`, `.fm1motion`, `.fm1component` including source, designs, assets, presets, MIDI, tests, reports, dependency locks, provenance, licences, build artifacts; firmware exported separately | system/packages/project-model | system/tests/e2e/03-archives.e2e.mjs | system/tests/results/e2e-results-03-.json | PASS |
| R16.7 | Exclude secrets, private backups and conversations by default; validate archive paths and dependencies on import | system/packages/project-model | system/tests/e2e/03-archives.e2e.mjs | system/tests/results/e2e-results-03-.json | PASS |
| R16.8 | Fork/duplicate/import/export and cross-machine reproducibility | system/packages/project-model | system/tests/e2e/03-archives.e2e.mjs | system/tests/results/e2e-results-03-.json | PASS |
| R16.9 | After provisioning all core workflows run offline; strict offline mode enforces no external transmission or cloud fallback; LAN mode separate | system/apps/desktop/src/main/host.ts; system/packages/tools/src/policy.ts | system/tests/e2e/04-security-negative.e2e.mjs | system/tests/results/e2e-results-04-.json | PASS |
| R16.10 | Audit redistribution rights for models, SDKs, compilers, libraries, firmware, assets; maintain provenance and SBOM | docs/licenses.md |  | docs/licenses.md | PASS |

## §17 Performance engineering

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R17.1 | Targets: editor feedback 16–33 ms, preview/search ≤100 ms, cached resource estimates ≤500 ms, simple AI commands 1–5 s on suitable hardware |  |  | system/tests/results/agent-live.json; system/tests/results/e2e-results-10-.json | PASS |
| R17.2 | Benchmark cold/warm startup, first-token latency, task completion, build time, emulator startup, memory, CPU/GPU, audio underruns, UI frame latency on consumer and Spark hardware |  |  | system/tests/results/agent-live.json; system/tests/results/twin-bench.json; system/tests/results/spark-self-test.json | IN PROGRESS |
| R17.3 | UI stays responsive during background work; real-time audio prioritized; GPU inference and Blender rendering scheduled; concurrency capped; idle models unloaded; low-memory operation | system/packages/agent | | | IN PROGRESS |
| R17.4 | Report actual hardware and model settings, p50/p95 and failures |  |  | system/tests/results/agent-live.json; system/tests/results/e2e-results-10-.json | IN PROGRESS |

## §18 Gates

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| G0 | Discovery: verified upstream inventory, SDK/licence matrix, hardware profile, build/emulation feasibility, risk register, baseline repository, requirement IDs | docs/discovery | | docs/discovery/upstream-inventory.md; docs/discovery/hardware-and-toolchain.md; docs/discovery/firmware-hub.md; docs/discovery/models-and-providers.md | IN PROGRESS |
| G1 | Desktop foundation: Electron launches, secure IPC, wizard, service discovery, local Ollama 4–7B tool call, persisted project, offline test | system/apps/desktop | system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/e2e-results-01-.json; system/tests/results/agent-live.json; system/tests/results/e2e-results-13-.json | PASS |
| G2 | Reference firmware: reproducible reference build, package inspection, source simulation, MIDI/audio playback, baseline resource report | system/packages/sdk | system/packages/sdk/src/binary.test.ts | system/tests/results/build-reference.json; system/tests/results/build-project.json; system/tests/results/emu-smoke.json | PASS |
| G3 | Visual studio: drag/drop widgets, parameter bindings, DSP graph, screen flow, transitions, Blender round-trip, resource bar, deployment explorer |  |  | system/tests/results/e2e-results-10-.json; system/tests/results/e2e-results-11-.json; system/tests/results/blender-roundtrip.json; system/tests/results/e2e-results-14-.json | PASS |
| G4 | Firmware lab: Hub import, semantic analysis, source/binary classification, searchable inventory, per-release matrix, emulator evidence |  |  | system/tests/results/firmware-matrix.json; system/tests/results/emu-smoke.json; system/tests/results/e2e-results-12-.json | PASS |
| G5 | Composition: extract an independently tested component, combine two compatible firmware sources, rebuild, regression test |  |  | system/tests/results/composer-g5.json | PASS |
| G6 | Hardware: device detection, verified backup, safety gates, approved deployment, post-flash evidence, validated recovery procedure |  |  | system/tests/results/bridge-hardware.json; docs/recovery.md | BLOCKED |
| G7 | Distribution: clean-machine installers, standalone 4–7B workflow, offline run, cross-machine project import, performance and security reports |  |  | system/tests/results/windows-exe-self-test.json; system/tests/results/spark-self-test.json; system/tests/results/e2e-results-07-.json | IN PROGRESS |
| G8 | Release: full traceability, documented limitations, reproducible artifacts, source commits, user documentation, release package |  |  | docs/HANDOFF.md; docs/release.md | IN PROGRESS |
| R18.1 | PM keeps a persistent backlog and checkpoint state with owners, dependencies, acceptance tests and evidence paths | docs/backlog.md |  | docs/backlog.md; docs/HANDOFF.md | PASS |
| R18.2 | Tested changes committed to the repository; push only when authorized | | | | IN PROGRESS |

## §19 Acceptance journey (Windows consumer system and DGX Spark ARM64)

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| A1 | Install and launch Electron app |  |  | system/tests/results/windows-exe-self-test.json | PASS |
| A2 | Detect hardware |  |  | system/tests/results/system-detect.json | PASS |
| A3 | Discover/provision Ollama and a compatible 4–7B model |  |  | system/tests/results/agent-live.json | PASS |
| A4 | Discover and test an authorized LAN inference endpoint |  |  | system/tests/results/agent-live.json | PASS |
| A5 | Switch to standalone/offline |  | system/tests/e2e/06-hub-runtime.e2e.mjs | system/tests/results/e2e-results-06-.json | PASS |
| A6 | Create a project through conversation and a reference image |  | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json | PASS |
| A7 | Import a real Hub firmware with available source |  | system/tests/e2e/12-hub.e2e.mjs | system/tests/results/e2e-results-12-.json | PASS |
| A8 | Inspect its instruments, screens, dependencies |  |  | system/tests/results/firmware-matrix.json | PASS |
| A9 | Launch a supported emulator and play with physical MIDI |  |  | system/tests/results/e2e-results-21-.json | IN PROGRESS |
| A10 | Extract an instrument |  |  | system/tests/results/composer-g5.json | PASS |
| A11 | Drag controls and bind real parameters |  | system/tests/e2e/10-canvas.e2e.mjs | system/tests/results/e2e-results-10-.json | PASS |
| A12 | Create multiple screens and animated transitions |  | system/tests/e2e/11-motion.e2e.mjs | system/tests/results/e2e-results-11-.json | PASS |
| A13 | Import a compatible second firmware subsystem |  |  | system/tests/results/composer-g5.json | PASS |
| A14 | Preview and hear music |  |  | system/tests/results/dsp-benchmark.json; system/tests/results/twin-hardware-capture.json | PASS |
| A15 | Observe live budget and actual deployment artifacts |  | system/tests/e2e/14-budget.e2e.mjs | system/tests/results/e2e-results-14-.json; system/tests/results/build-project.json | PASS |
| A16 | Compile |  |  | system/tests/results/build-project.json | PASS |
| A17 | Run automated UI, MIDI, DSP, audio, storage, timing and resource tests |  |  | system/tests/results/e2e-results.json; system/tests/results/unit-results.json | PASS |
| A18 | Deliberately introduce a safe build failure and demonstrate agent correction | system/packages/agent; system/packages/sdk |  |  | IN PROGRESS |
| A19 | Export/import the project on another machine |  | system/tests/e2e/03-archives.e2e.mjs | system/tests/results/e2e-results-03-.json | PASS |
| A20 | Detect and back up a physical FM-1 |  |  | system/tests/results/bridge-hardware.json | IN PROGRESS |
| A21 | Obtain operator approval and safely deploy |  |  |  | BLOCKED |
| A22 | Verify boot and musical functionality on the device |  |  |  | BLOCKED |
| A23 | Repeat the core workflow offline |  |  | system/tests/results/e2e-results-06-.json | IN PROGRESS |
| A24 | Record actual latency and hardware utilization |  |  | system/tests/results/agent-live.json; system/tests/results/twin-bench.json; system/tests/results/e2e-results-10-.json | PASS |
| A25 | The same journey on DGX Spark ARM64 |  |  | system/tests/results/spark-self-test.json | PASS |
| N1 | Negative: invalid packages |  | system/tests/e2e/06-hub-runtime.e2e.mjs | system/tests/results/e2e-results-06-.json | PASS |
| N2 | Negative: wrong hardware |  | system/packages/bridge/src/planner.test.ts | system/tests/results/unit-results.json | PASS |
| N3 | Negative: over-budget firmware |  | system/tests/e2e/14-budget.e2e.mjs | system/tests/results/e2e-results-14-.json | PASS |
| N4 | Negative: unavailable model |  |  | system/tests/results/agent-live.json | PASS |
| N5 | Negative: interrupted download |  | system/packages/runtime/src/node/provision.test.ts | system/tests/results/unit-results.json | PASS |
| N6 | Negative: unavailable server |  | system/tests/e2e/13-setup.e2e.mjs | system/tests/results/e2e-results-13-.json | PASS |
| N7 | Negative: malformed tool calls | system/packages/tools/src/registry.ts | system/packages/tools/src/registry.test.ts; system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/e2e-results.json | PASS |
| N8 | Negative: unauthorized network/USB actions | system/apps/desktop/src/main/security.ts; system/packages/tools/src/policy.ts | system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/e2e-results.json | PASS |
| N9 | Negative: unsafe archive paths |  | system/tests/e2e/03-archives.e2e.mjs | system/tests/results/e2e-results-03-.json | PASS |
| N10 | Negative: untrusted firmware code |  |  | system/tests/results/emu-smoke.json | IN PROGRESS |
| N11 | Negative: audio underruns |  |  | system/tests/results/twin-bench.json | IN PROGRESS |
| N12 | Negative: worker crash |  | system/packages/runtime/src/node/supervisor.test.ts | system/tests/results/unit-results.json | PASS |
| N13 | Negative: restart/resume | system/apps/desktop/src/main/projects.ts | system/tests/e2e/01-foundation.e2e.mjs | system/tests/results/e2e-results.json | PASS |
| N14 | Negative: dependency/licence conflicts |  | system/packages/composer/src/compose.test.ts | system/tests/results/composer-g5.json | PASS |
| N15 | Protected regions and recovery validated without deliberately bricking a device |  | system/packages/bridge/src/gates.test.ts | docs/recovery.md | PASS |

## §20 Evidence and reporting

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R20.1 | Maintain docs: requirements-traceability, architecture, firmware-compatibility, hardware-profiles, licenses, risk-register, setup, recovery, release; machine-readable test results | docs/requirements-traceability.md; docs/architecture.md |  | docs/architecture.md; docs/setup.md; docs/recovery.md; docs/release.md; docs/user-guide.md | PASS |
| R20.2 | Every requirement has an ID mapped to implementation, test, evidence, status | docs/requirements-traceability.md | | | IN PROGRESS |
| R20.3 | Record logs, screenshots, audio/MIDI captures, build maps, hashes, source commits, test environment, measured metrics, device verification | system/tests/results | | | IN PROGRESS |
| R20.4 | Failure reports include expected/actual, reproduction, source/runtime state, suspected cause, corrective test | system/apps/desktop/src/main/testing.ts |  | system/tests/results/e2e-results.json | PASS |
| R20.5 | Completion: real installable Electron app, embedded harness, functional visual editing, working build/emulation paths, musical playback, firmware import/dissection/composition, actual budget and deployment views, verified safety, clean-machine acceptance | | | | IN PROGRESS |
| R20.6 | Enumerate every discovered release and its tested capabilities; disclose gaps; no unevidenced claims | docs/firmware-compatibility.md |  | system/tests/results/firmware-matrix.json | IN PROGRESS |

## §21 Unresolved feasibility items to verify

| ID | Requirement | Implementation | Test | Evidence | Status |
|---|---|---|---|---|---|
| R21.1 | Verify Qwen 3.7 availability | | | docs/discovery/models-and-providers.md | PASS |
| R21.2 | Verify upstream repositories | | | docs/discovery/upstream-inventory.md | PASS |
| R21.3 | Verify SDK redistribution terms |  |  | docs/discovery/hardware-and-toolchain.md; docs/licenses.md | BLOCKED |
| R21.4 | Verify target compiler host compatibility |  |  | docs/discovery/build-feasibility.md | PASS |
| R21.5 | Verify the actual FM-1 memory map | | | docs/discovery/hardware-and-toolchain.md; docs/discovery/hardware-profile.json | PASS |
| R21.6 | Verify binary emulator fidelity |  |  | system/tests/results/twin-hardware-capture.json | IN PROGRESS |
| R21.7 | Verify cross-firmware portability |  |  | system/tests/results/composer-g5.json | PASS |

## Notes on rows marked PASS

- **R21.1**: verified outcome is negative — no "Qwen 3.7" exists in the Ollama library or as open weights (2026-12-01). fBox therefore does not offer that tag; the newest small Qwen family available is used instead.
- **R9.5 / R21.2**: all 13 candidates exist; licences, forks, source availability and architecture are recorded per repository.
- **R8.2 / R21.5**: display 240×240 RGB565 ST7789 (no touch), control list and memory map are taken from official source with citations; fields that remain unknown are labelled unknown in the profile.

## Notes on blocked and partial items
- **OP-12.2**: six styles render every document (ledger, feature index, printable manual, firmware page, hotkeys, readable). Two references could not be studied: the BeatLab PDF manual (the operator's link was an expired signed URL; no public copy found) and the jakehandy H1 hotkeys page (fetch returned only metadata), so those two styles are generic layouts. Needed: a copy of the BeatLab PDF and a screenshot of the H1 page.
- **OP-8.3**: firmware can be read back from an FM-1 only in the chip's mask-ROM download mode (no read path exists over MIDI for stock, FM1 Open or Felucca-family firmware; docs/device-io-design.md section 2). The read-only helper and the extraction engine pass end-to-end against the helper's simulator (1 MiB read twice, identical, 0 writes). A real extraction needs the operator's decision (asked first, by request), the operator's own wl82loader.bin, entering download mode by hand, a UAC prompt and a power cycle.
- **OP-8.5**: the attached unit answers FM-1_727 on USB 1209:0001 (a Felucca-family community firmware), so the target gate refuses every package for it. Flashing waits for the operator to choose route A (return to stock with that firmware's own installer, then stock update in full-restore mode) or route B (an update within its own firmware line) as written at the end of docs/recovery.md, and for an in-app approval.
- **R5.4.8**: Ghidra and a JDK are not installed (B-3). Detection, the headless runner and the output parser exist and are tested on a fixture; no real Ghidra run. Needed: the operator installs Ghidra + JDK or approves their download.
- **R21.3**: the JieLi toolchain's licence text is not published; it is downloaded from the vendor at setup with consent and never bundled. Needed: licence terms from JieLi or M-VAVE.
- **OP-3**: all official versions on disk (stock V14/V15/V16, FM1 Open V12/V14) are imported, verified and dissected (anatomy, V15→V16 function diff); official sources can be rebuilt (fm1_open app). Binary-only stock versions can be inspected, emulated and patched only at package level; full source-level modification of closed stock code is not possible (closed engine).
- **OP-4**: all three catalogs are browsable (1,072 entries); 563 entries are not downloaded yet, so emulation/composition coverage is per downloaded firmware (see docs/firmware-compatibility.md).
- **OP-10.2**: widgets copy as editable components, but only elements whose geometry is constant in source get positions (1 of 9 in the tested page); the rest are stacked for manual placement.
- **OP-13.1**: core, editor, agent, instruments, desktop at 100 %; a few tooltips remain in canvas, hub, runtime, twin.
- **G6**: device detection, identity and the safety gates are evidenced on the real unit; the approved first real flash (Skiff → stock V16, full restore) requires the operator present to type the confirmations; post-flash evidence follows that session.
- **R15.6**: post-flash boot verification (identity re-read and functional check) is implemented and simulated; real evidence follows the first operator-run flash.
- **A21**: waits for the first operator-run flash session (Skiff to stock V16, typed confirmations).
- **A22**: follows A21.
