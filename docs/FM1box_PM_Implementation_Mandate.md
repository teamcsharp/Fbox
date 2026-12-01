# FM1box — Product and Engineering Execution Mandate

**Audience:** Project manager, engineering agents, QA and release engineering  
**Status:** Implementation specification, not a claim of completed work  
**Product:** FM1box — local AI firmware creation studio for M-VAVE FM-1

## 1. Mission and non-negotiable requirements

Deliver a working, distributable Electron desktop application that contains and manages the complete firmware development harness. FM1box must enable ordinary users to create, play, inspect, modify, combine, compile, emulate, test and safely deploy FM-1 firmware through conversation and direct visual editing. It must not be merely a chat frontend, mockup, collection of scripts, or remote dashboard. Users must be able to launch it locally and complete the entire workflow without the developer's infrastructure or a paid AI service.

Speed is the highest usability priority. Default to locally executable 4–7B parameter models, preferably a quantized 4B model, with a 7B option. Conventional editor operations must never wait for AI. Support Qwen 3.7 if verified available and compatible; do not invent a model tag or assume availability. Support other suitable Qwen and interchangeable models. Larger models and private network inference are optional.

Preserve all requirements below; do not substitute demonstrations for working functionality. The PM owns delivery, dependency resolution, integration, verification and reporting, not just planning.

## 2. Electron application and architecture

Use Electron with a TypeScript/React renderer, isolated preload bridge and main-process lifecycle manager. Package the agent harness, project engine, firmware tooling, emulator and hardware bridge as managed local components shipped with or provisioned by the app. Electron is mandatory; do not replace it with Tauri or a browser-only application. Use native Rust/C/C++ workers where beneficial for DSP, rendering, emulation and performance; Python is acceptable for background analysis and Blender/Ghidra integration. These implementation languages are proposed, not a requirement to use every one.

- Renderer: dockable visual workspace, project state, editing, previews, chat, logs and resource dashboards.
- Main process: secure IPC, installation wizard, service supervision, permissions, project lifecycle, updates and recovery.
- Local harness: planning, structured tool execution, context retrieval, persistent tasks, verification and bounded repair loops.
- Native workers: real-time audio, MIDI, emulation, compilation and resource analysis outside the renderer and inference process.
- Shared versioned project model: manual editing, AI tools, compiler and emulator operate on the same authoritative state.
- Use contextIsolation, sandboxed renderers, disabled Node integration, restrictive CSP, typed IPC validation and no privileged APIs exposed to arbitrary web content. Bind local services to loopback by default; authenticate explicitly enabled LAN services.

Suggested monorepo: `apps/desktop`, `packages/project-model`, `packages/editor`, `packages/agent`, `packages/runtime`, `packages/tools`, `packages/instruments`, `packages/canvas`, `packages/motion`, `packages/hub`, `packages/anatomy`, `packages/composer`, `packages/twin`, `packages/budget`, `packages/sdk`, `packages/bridge`, `tests`, `distribution`, `docs`. Maintain a single product identity: FM1box.

## 3. First-run setup and configuration

On first launch, present a graphical setup wizard with progress, diagnostics, cancel/resume, repair and a clear ready state. Do not require users to configure terminals or Python environments manually.

1. Detect OS, architecture, CPU, GPU, VRAM/unified memory, RAM, disk, drivers, acceleration, MIDI/audio endpoints and USB devices.
2. Discover existing Ollama, models, Blender, compilers, SDKs, Ghidra and compatible local services. Reuse installations where safe.
3. Offer standalone, private network and developer profiles. Standalone is the default; no network dependency after provisioning.
4. Offer authorized LAN discovery of inference and development servers using service advertisements, configured endpoints and bounded opt-in discovery. Support manual host/port/URL entry; do not scan unrelated networks. Validate connectivity, authentication, model listings, API compatibility, tool calling, vision and latency. Display reachable, incompatible and offline states distinctly.
5. Provision Ollama from verified official sources when needed; select a compatible 4–7B model, show download size and memory estimates, obtain consent, resume interrupted downloads and verify integrity. Support GGUF imports and existing model reuse. Provide CPU fallback and supported CUDA, ROCm/Vulkan or Metal backends as available.
6. Install or locate firmware SDK, compiler, emulator, local documentation, MIDI/audio components, Blender integration and recovery utilities. Explain restricted dependencies and offer lawful user-provided imports where redistribution is unavailable.
7. Configure workspace, cache, model storage, device profile, audio/MIDI routing and optional network services. Store secrets in OS credential storage, not project files.
8. Run a first-use smoke test: local inference, tool call, reference firmware build or verified fixture, emulator launch, audio/MIDI test and device detection if attached. Show a guided example project and actionable remediation for failures.

Settings must allow reconfiguration, model switching, service discovery, offline mode, dependency repair, diagnostics export and uninstall without losing projects. No automatic cloud fallback, mandatory telemetry or authentication.

## 4. Deployment topology and inference providers

Support local Ollama as the primary backend, compatible llama.cpp and OpenAI-compatible private inference endpoints (including vLLM), plus optional Hermes/GBox integrations. The embedded harness must work without Hermes/GBox. Provider adapters must negotiate capabilities rather than assume identical APIs. Allow separate coding, vision and planning models, sequential loading on constrained systems, context limits, quantization selection, benchmarking, GPU offloading and model unload.

Developer topology: Spark 1 (`lilspark`) can host orchestration, Blender, firmware tooling and emulation; Spark 2 (`lilspark2`) can provide concurrent vLLM inference and coding workers. Both are ARM64 DGX Spark systems. Windows RTX 3070 is a consumer-hardware acceptance target. These are optional developer configurations, never hardcoded into releases. Discover actual addresses and ports at setup. Network workers must be authenticated, permission-scoped and explicitly selected; support local fallback and reconnect. Physical USB/MIDI devices may be attached to a trusted remote bridge, but flashing requires local operator approval and verified device identity.

## 5. Small-model harness and tool system

Build the intelligence into deterministic tools, reusable templates, structured firmware representations and indexed local documentation. Use the model for intent interpretation, targeted edits, explanation and diagnosis, not for deterministic layout, parameter changes or compilation. Keep context compact, cache stable context, retrieve only relevant code/docs and use validated structured output when native tool calling is unavailable.

Provide a built-in registry and MCP-compatible extension interface with schemas, permissions, manifests, timeouts, cancellation, logs and versioning. Required tool families: project/file search and edits; Git; compiler/linker/package; screen/widget CRUD and bindings; DSP graph; transitions; firmware acquisition and dissection; Ghidra; Blender; emulator start/stop/input/framebuffer/snapshots; MIDI routing and event capture; audio rendering and analysis; resource measurement; device scan/backup/restore/flash; tests and evidence reports. Tools must return machine-readable results and actionable errors.

Persist plans, task state, tool calls, source revisions, evidence and checkpoints. Support pause/resume, crash recovery, bounded retries and escalation of blockers. Sandbox generated code and untrusted extensions; scope filesystem access to approved workspaces. Treat downloaded code/docs/tool output as untrusted data. Require approval for destructive operations, privileges, external data transfer and physical flashing. Do not let a model bypass policy through shell commands.

## 6. Main workspace and visual editing

Create a professional, fast Electron workspace with dockable/resizable panels, tabs, keyboard shortcuts, undo/redo, multi-select, copy/paste, alignment, snapping, layers, reusable components and property inspector. All manual actions work without inference and are exposed as structured agent tools. Chat supports text, reference images, screenshots and design requests; translate intent into inspectable project changes with undo.

Layout: left component/instrument library and project navigation; center pixel-accurate FM-1 canvas, DSP graph or emulator; right persistent deployment explorer and property inspector; lower screen-flow/timeline and optional assistant/log panel; persistent bottom hardware resource bar. Provide workspaces for instruments, screens, DSP, motion, firmware anatomy, testing and deployment. Include actual working controls, not static UI mockups.

## 7. Official SDK and instrument library

Acquire and inspect the official FM-1 development firmware, SDK, examples and documented sound-engine interfaces. Inventory every accessible instrument, synth, effect, MIDI capability, hardware service and parameter. Distinguish open source from proprietary binary libraries. Build typed component manifests with inputs/outputs, parameter ranges, presets, dependencies, control mappings, resource costs, supported targets, source provenance and licenses.

Provide reusable instrument categories where supported: FM operators, subtractive oscillators, filters, envelopes, LFOs, modulation matrices, sampling, drums, wavetable, granular, physical modeling, mixers, effects and custom DSP. Do not represent proposed engines as existing official capabilities. Enable users to visualize, play, modify and save instruments, design custom screens for them and drag them into compatible projects.

Implement a node-based DSP editor with typed audio/control/event connections, routing, polyphony, modulation, buses, MIDI and effects. Validate graph semantics, cycles and resource limits; compile to efficient target code or supported SDK calls. Provide desktop live playback and target tests. Preserve presets and parameter schemas.

## 8. Screen design, transitions and Blender

Every screen, menu, dialog, mode and state must be independently editable. Verify physical display resolution, color format, refresh behavior and control layout. Provide text, fonts, shapes, images, icons, knobs, faders, meters, waveform/oscilloscope, envelope, tracker, piano roll, sequencer and custom widgets. Bind to real parameters, audio, MIDI, device state and storage. Support hardware buttons, encoders, modifiers and focus/navigation; do not assume touchscreen support.

Implement a visual scene/state graph with conditional navigation and event triggers (buttons, encoders, MIDI, timers and state). Timeline editor supports preview/scrubbing, easing, slide, fade, wipe, scroll, sprites and custom transitions. Compile efficient target implementations and measure framebuffer, flash, RAM and timing costs; flag unsupported effects.

Provide a Blender add-on/integration for advanced interface layouts, asset creation, animation and 3D design. Use semantic metadata and a versioned intermediate representation for widgets, bindings, assets and animations. Export to FM1box and target-compatible formats; live reload in emulator where feasible. Blender is optional for normal editing. Image-to-interface generation must produce editable, functional components rather than flattened screenshots.

## 9. Firmware Hub and acquisition

Integrate https://thefirmwarehub.com/ as a first-class firmware browser. Verify actual catalog endpoints, package/source links, download rules, manifests, checksums and licensing; use supported acquisition methods. Provide search/filter, screenshots, versions, authors, hardware compatibility, source availability and import status. Download original packages and available source/docs/assets, pin revisions, verify hashes and cache locally for offline use. Also accept local packages, repositories, ELF, binaries and authorized hardware backups.

Investigate upstream candidates including `m-vave/fm1_open`, `hugelton/Felucca`, `charlesvestal/fm1-base`, `isod89/sloop-fm1`, `zvenson/dinghy`, `AL-255/FM-1-RE`, `Quixotic7/RemoteFM1`, `Quixotic7/FM1VST`, `Quixotic7/MvaveFM1Unbricker`, `MPASTEAU/FM-Stud1o-FM-1-Firmware`, `sabliran/sloop-web-emu`, `maxfridbe/mvave-fm1` and `https://sbegueria.github.io/fm1-dev-wiki/`. These are leads from earlier planning, not verified dependencies; validate existence, ownership, current URLs, buildability, architecture and licenses before adoption. Include community firmware styles such as Felucca, Melodee, SLOOP, Skiff, Groove OS and others actually available. Do not silently omit closed-source releases from the analysis catalog.

## 10. Firmware Anatomy: dissection and knowledge generation

Aim for coverage of every accessible FM-1 firmware release and style, with a per-release capability matrix. Implement ingestion, package parsing, source AST/call/dependency graphs, symbol analysis, binary disassembly/decompilation (Ghidra), asset extraction and runtime tracing. Investigate actual JieLi processor architecture, memory map, loader, peripherals, interrupts and packaging; do not assume desktop instruction compatibility.

Produce a navigable semantic model of instruments, DSP, voice allocation, sequencers, patterns, timing, effects, audio routing, MIDI/SysEx, screens, transitions, input handlers, storage/presets, drivers, initialization, assets and resource usage. Link findings to source lines, addresses, traces and confidence. Distinguish verified source, approximate decompilation, observed behavior and inference. Cache structured findings and index them for small-model retrieval; invalidate incrementally. Provide firmware/version comparisons and editable reconstruction where feasible.

Full source import, partial-source SDK integration, binary inspection, binary emulation and behavioral reimplementation are distinct capabilities. Do not claim lossless source recovery or universal binary execution. Record unsupported instructions/peripherals, missing source, licensing and concrete next steps; expand coverage rather than silently treating unsupported releases as complete.

## 11. Firmware Composer: extraction and amalgamation

Allow users to extract and drag compatible instruments, DSP, effects, screens, sequencers, MIDI processors, control mappings and animations from multiple firmwares into a new project. Identify transitive dependencies, initialization, state, assets and APIs; create adapters and resolve symbols, event routing, buffers, driver conflicts, control assignments, storage and resource budgets. Preserve provenance and licenses. Offer independent reimplementation where inaccessible components cannot be reused legitimately. Verify extracted components independently, then run integration/regression tests against original behavior. Show compatibility blockers and alternatives; never label a component portable solely because code was copied.

## 12. FM1box Twin: emulation, audio and MIDI

Provide integrated virtual FM-1 with accurate display and physical controls, local and authorized network access, live input, screenshots, state snapshots, debugging and audio output. Implement distinct fidelity tiers: native host simulation from source/shared DSP, optional WASM/browser preview, actual target-binary emulation where supported, and hardware-in-loop validation. Investigate existing emulators and reuse lawfully. Native simulation is not proof of binary compatibility; clearly label fidelity and missing peripherals. Target instruction emulation must model required CPU, timers, interrupts, memory, display, storage, MIDI and audio interfaces; validate against hardware traces.

Support attached MIDI keyboards/controllers (e.g. MiniLab 3), virtual MIDI, note/velocity/CC, clock, transport, routing, recording and playback; support authorized network MIDI where feasible. Provide virtual keyboard, sequencer, metronome, audio monitoring, recording/export, waveform/spectrum, clipping and latency diagnostics. Integrate with DAWs such as Bitwig/Ableton via standard MIDI/audio routes; optional plugin interfaces are secondary. Audio callback must avoid blocking, allocation and AI inference. Allow users and agents to make and test actual music, compare rendered audio and verify timing, voices, presets, controls and effects. Test with reproducible MIDI sequences and golden audio tolerances.

## 13. SDK, builds and deployment explorer

Establish reproducible firmware builds with pinned SDK/compiler/dependencies, build manifests, logs, symbols, linker maps and package verification. Verify target compiler availability on x86-64 and ARM64; if proprietary host tools require x86, investigate supported emulation or authenticated build workers, and clearly report constraints. Standalone distribution must provide a viable build path on supported platforms. Never redistribute restricted toolchains without rights.

Right sidebar must show real source tree, instruments, screens, assets, transitions, configs, libraries, objects, ELF/map/binary and final package. Show sizes, hashes, dependencies, build status and package contents. Separate source layout, deployment package and physical flash map; show verified addresses, protected regions, loader/storage and differences from installed firmware. Do not invent a device filesystem or assume a filename extension. Provide build, inspect, emulate, validate, backup, deploy and restore actions. Incremental builds and cache invalidation must be correct.

## 14. Persistent hardware budget

Bottom bar must continuously display application flash, static/dynamic RAM, stack/heap, audio buffers, sample/storage, graphics/framebuffers and DSP CPU/timing headroom as relevant. Show estimates immediately during edits and measured values after build/runtime tests; label unknown values. Click through to per-function, instrument, screen, asset and library breakdown. Use verified hardware profiles, linker maps, binary/package inspection and runtime high-water marks. Do not equate physical flash capacity with usable application flash or count runtime voice buffers as flash. Flag budget overruns and block unsafe deployment; offer optimization without silently removing requested functionality.

## 15. Physical bridge and safety

Detect FM-1 and hardware revision, identify firmware/loader state and supported USB/MIDI protocols. Support device status, communication, backup, approved flashing, verification and recovery. The prior development device suffered a failed USB flash and required unbricking; treat recovery as a release-critical requirement. Investigate the previously observed 1 MiB flash and unbricker workflow as device-specific evidence, not universal assumptions.

Before flashing: verify device identity, package target, checksum, memory layout, protected regions, stable connection and known-good backup; verify backup readability and recovery path. Require explicit approval for each physical flash, never overwrite bootloader/protected regions by default, and do not automatically retry destructive writes. Verify post-flash boot and functional behavior; provide documented recovery with operator control. Store backups locally and exclude them from shared projects. Test recovery first with safe fixtures/simulation and then on authorized hardware. Never claim successful flashing without evidence.

## 16. Distribution, offline operation and project formats

Produce Electron installers/portable builds for Windows x64 and Linux ARM64 (DGX Spark) as initial priorities; Linux x64 and macOS where verified. Use reproducible Electron packaging (e.g. electron-builder), native worker builds per architecture, signed releases where available, checksums, SBOM and license notices. Provide bootstrap installer and offline dependency/model bundle where redistribution permits; support user-provided restricted dependencies. Include repair, upgrades, rollback and uninstall preserving user projects. Optional headless workers/server distribution must not replace desktop app.

Proposed formats: `.fm1box` complete project, `.fm1instrument`, `.fm1screen`, `.fm1motion`, `.fm1component`. Version manifests and schemas; include source, designs, assets, presets, MIDI, tests, reports, dependency locks, provenance, licenses and build artifacts. Export firmware separately. Exclude secrets, private backups and conversations by default; validate archive paths and dependencies on import. Support fork/duplicate/import/export and cross-machine reproducibility.

After initial provisioning, all core workflows must run offline: inference, editing, documentation search, builds, emulation, audio, tests and deployment. Strict offline mode must enforce no external data transmission or cloud fallback. Optional LAN mode is separate. Audit redistribution rights for models, SDKs, compilers, libraries, firmware and assets; maintain provenance and SBOM.

## 17. Performance engineering

Target native editor feedback within 16–33 ms, preview/search within 100 ms, cached resource estimates within 500 ms, simple AI commands within 1–5 s on suitable hardware. These are engineering targets, not existing measurements or universal guarantees. Benchmark cold/warm startup, first-token latency, task completion, build time, emulator startup, memory, CPU/GPU, audio underruns and UI frame latency on consumer and Spark hardware. Keep UI responsive during background work; prioritize real-time audio. Schedule GPU inference and Blender rendering, reserve audio CPU resources, cap concurrency, unload idle models and support low-memory operation. Report actual hardware and model settings, p50/p95 and failures; optimize based on evidence.

## 18. PM execution sequence and gates

| Gate | Required deliverable and evidence |
|---|---|
| G0 Discovery | Verified upstream inventory, SDK/license matrix, hardware profile, build/emulation feasibility, risk register, baseline repository and requirement IDs. |
| G1 Desktop foundation | Electron launches locally, secure IPC, wizard, service discovery, local Ollama 4–7B tool call, persisted project, offline test. |
| G2 Reference firmware | Reproducible reference build, package inspection, source simulation, MIDI/audio playback, baseline resource report. |
| G3 Visual studio | Working drag/drop widgets, parameter bindings, DSP graph, screen flow, transitions, Blender round-trip, resource bar and deployment explorer. |
| G4 Firmware lab | Hub import, semantic analysis, source/binary classification, searchable inventory, per-release matrix, emulator evidence. |
| G5 Composition | Extract independently tested component, combine two compatible firmware sources, rebuild and regression test. |
| G6 Hardware | Device detection, verified backup, safety gates, approved deployment and post-flash evidence; recovery procedure validated. |
| G7 Distribution | Clean-machine installers, standalone 4–7B workflow, offline run, cross-machine project import, performance and security reports. |
| G8 Release | Full traceability, documented limitations, reproducible artifacts, source commits, user documentation and release package. |

Parallelize independent work but integrate continuously. Establish vertical slices early; do not postpone integration until every subsystem is built. PM must assign owners, dependencies, acceptance tests and evidence paths; keep a persistent backlog and checkpoint state. Commit tested changes to the designated repository and push when authorized. Do not stop at a plan or screenshots. If blocked, pursue safe independent tasks, document exact blocker and required operator action; do not fabricate results or silently downgrade scope.

## 19. Acceptance test: complete user journey

On a clean consumer Windows system and DGX Spark ARM64, demonstrate: install and launch Electron; detect hardware; discover/provision Ollama and compatible 4–7B model; discover and test an authorized LAN inference endpoint; switch to standalone/offline; create a project through conversation and reference image; import a real Hub firmware with available source; inspect its instruments/screens/dependencies; launch a supported emulator and play with physical MIDI; extract an instrument; drag controls and bind real parameters; create multiple screens and animated transitions; import a compatible second firmware subsystem; preview and hear music; observe live budget and actual deployment artifacts; compile; run automated UI, MIDI, DSP, audio, storage, timing and resource tests; deliberately introduce a safe build failure and demonstrate agent correction; export/import project on another machine; detect and back up physical FM-1; obtain operator approval and safely deploy; verify boot and musical functionality; repeat core workflow offline. Record actual latency and hardware utilization. If a physical device or platform is unavailable, mark the relevant test BLOCKED, not PASS.

Additional negative tests: invalid packages, wrong hardware, over-budget firmware, unavailable model, interrupted download, unavailable server, malformed tool calls, unauthorized network/USB actions, unsafe archive paths, untrusted firmware code, audio underruns, worker crash, restart/resume and dependency/license conflicts. Validate protected regions and recovery without deliberately bricking a device.

## 20. Evidence, reporting and definition of done

Maintain `docs/requirements-traceability.md`, `docs/architecture.md`, `docs/firmware-compatibility.md`, `docs/hardware-profiles.md`, `docs/licenses.md`, `docs/risk-register.md`, `docs/setup.md`, `docs/recovery.md`, `docs/release.md` and machine-readable test results. Assign each requirement in this mandate an ID and map it to implementation, test, evidence and status (NOT STARTED / IN PROGRESS / PASS / FAIL / BLOCKED). Record logs, screenshots, audio/MIDI captures, build maps, hashes, source commits, test environment, measured metrics and device verification. Failure reports must include expected/actual behavior, reproduction, relevant source/runtime state, suspected cause and corrective test. Report progress against original goals, not merely activity counts.

Completion requires a real installable Electron application, embedded local harness, functional visual editing, working firmware build/emulation paths, musical playback, firmware import/dissection/composition, actual budget and deployment views, verified safety and clean-machine acceptance. Universal firmware coverage remains an explicit ongoing objective: enumerate every discovered release and its tested capabilities, and disclose gaps. No claim of universal emulation, complete decompilation, model availability, hardware support or successful deployment without evidence.

## 21. Decisions and unresolved feasibility

Electron, FM1box naming, speed-first 4–7B defaults, local-first distribution, setup/discovery wizard, visual editing, bottom resource bar, deployment sidebar and Firmware Hub coverage are user requirements. React/TypeScript, native workers, proposed file formats, gate order and numerical performance targets are engineering proposals that may be refined with evidence. Verify Qwen 3.7 availability, upstream repositories, SDK redistribution, target compiler host compatibility, actual FM-1 memory map, binary emulator fidelity and cross-firmware portability. These are unresolved engineering tasks, not reasons to abandon the product. No implementation or verification is claimed by this specification itself.
