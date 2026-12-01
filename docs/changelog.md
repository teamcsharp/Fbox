# FM1box changelog

Every change to FM1box is recorded here, newest first. This file is the single source: the app renders it
in several visual styles (Help → Changelog, or the FM1box icon in the top-left corner).

## 0.1.0 — 2026.12.01
[click to download](fm1box:customer-copy)
> First development build. Items describe what exists in the app today; hardware results are marked where they are not yet validated on a device.

- app: Electron desktop shell with dockable, resizable, tabbed panels and seven workspaces (instruments, screens, DSP, motion, anatomy, testing, deployment)
- app: single portable `fbox.exe` for Windows and an `fbox.sh` launcher for Linux and macOS
- app: project navigator, property inspector, history and log panels
- app: command palette, menus and keyboard shortcuts with a cheat sheet
- app: undo and redo for every change, manual or by the assistant
- app: projects autosave and reopen intact after a restart
- app: FM1box icon menu with splash screen, welcome screen and this changelog
- app: changelog and documentation shown in several visual styles from one markdown source
- security: sandboxed renderer with no network access, strict content security policy and a single validated tool channel
- security: every flash to a device needs a fresh operator approval with a typed confirmation
- security: strict offline mode refuses all external transmission
- security: credentials are kept in the operating system credential store
- setup: first-run wizard that detects hardware and existing tools, with cancel, resume and repair
- setup: real detection of CPU, memory, graphics, acceleration, disk, audio, MIDI and USB devices
- setup: reuses an installed Ollama and reports when it is too old for the recommended model
- setup: settings with profiles, model roles, network servers, diagnostics export and a network audit log
- assistant: local 4B model tool calling through Ollama, with llama.cpp and OpenAI-compatible servers supported
- assistant: structured-output fallback and bounded repair when a model cannot call tools natively
- assistant: chat panel with streaming, plan and tool-call cards, per-turn change list and undo
- assistant: reference image to editable screen layout (needs a vision-capable model)
- assistant: task persistence with pause, resume and crash recovery
- assistant: local documentation search index
- tools: every operation is a registered tool with a schema, permissions, timeout and log
- tools: MCP-compatible interface for external tool servers and clients
- tools: project tests with expected and actual values, reproduction steps and evidence bundles
- project: one versioned project model shared by editors, assistant, emulator and budget
- project: `.fm1box`, `.fm1instrument`, `.fm1screen`, `.fm1motion` and `.fm1component` archives with safe import
- project: fork, duplicate, export and import across machines
- screens: pixel-accurate 240×240 editor with drag and drop from a widget library
- screens: text, shapes, images, icons, knobs, faders, meters, waveform, scope, envelope, tracker, piano roll, sequencer and custom widgets
- screens: snapping, alignment, distribution, grouping, layers and reusable components
- screens: bind widget values to parameters, MIDI, device state and storage
- screens: band-accurate rendering that matches how the device draws
- motion: screen-flow graph with button, encoder, MIDI, timer and state triggers
- motion: guard conditions and a state-machine simulator
- motion: timeline with slide, fade, wipe, scroll, sprite and custom transitions
- motion: cost estimate that flags effects the hardware cannot afford
- budget: persistent bottom bar for app flash, RAM, heap, stack, audio buffers, graphics, storage and CPU
- budget: estimates update while editing; measured values replace them after a build or run
- budget: per-screen, per-widget and per-symbol breakdown and a deploy verdict
- hub: firmware browser for The Firmware Hub, fm1-editor.com and M-VAVE downloads (1,072 entries from bundled catalogs)
- hub: verified downloads from each maker's release with hash checks and an offline library
- hub: import of packages, raw binaries, zips, source folders and repositories
- hub: `.fwsc` package reader and writer with CRC checks (27 real packages round-trip byte for byte)
- hub: Firmware Workbench popup with overview, versions, package layout and documentation
- hub: read, export and compare firmware documentation
- emulator: built-in instruction-level FM-1 emulator core that boots real firmware packages (stock V15, Felucca, SLOOP and Dinghy verified)
- export: File → Export customer copy writes a clean zip with the app, launcher, docs, licences and a hashed manifest
- export: customer copies never contain settings, credentials, servers, backups, firmware library or models
- docs: setup guide, licence audit, hardware profile and risk register
- blender: optional Blender integration — a Blender 3.6–4.x add-on (sidebar tab FM1box: 240x240 pixel-exact scene setup with band guides, widget metadata and bindings, Import / Export / Validate, file-based live link) and a Blender panel in FM1box (detect, install add-on, export, open in Blender, import as one undo step, live reload, round-trip check); screens, widgets, bindings, focus order and motions survive a round trip as editable widgets, and marked 3D objects render to exact-size PNG assets. Verified headless with Blender 4.0.2; not validated on hardware
- build: FM1box downloads and verifies the JieLi pi32v2 compiler (every file checked against the official SDK's hashes; never bundled) and the Zig host compiler, with resumable downloads and a clear status and fix for each toolchain
- build: Build turns a designed project (screens, transitions and a DSP instrument) into an FM-1 firmware package for the community felucca-bsp platform; tested in the emulator (screens match the editor pixel for pixel, MIDI notes play), not yet on a device
- build: incremental builds recompile only what changed, and compiler and linker errors appear as file:line:column with a hint in the Build Log
- build: the Deployment sidebar shows the source layout, every build artifact with size and hash, and a to-scale 1 MiB flash map with verified addresses, protected regions and a diff against an installed or backup image
- budget: after each build the resource bar shows measured app flash, static RAM, stack and the largest symbols from the linker map
- device: native ROM-mode helper for reading firmware back from an FM-1 (simulation-tested; not yet validated on a device)
- anatomy: Widget study — every firmware's screens are broken into UI elements (text, boxes, lines, icons, meters) with position, colours, font, bound state, controls and the source line; copy any screen into your project as an editable component (canvas widgets, never a picture) with its provenance and licence
- anatomy: Anatomy panel in the anatomy workspace and Anatomy / Compare tabs in the Firmware Workbench: pick a firmware and version, browse entities with confidence badges, read the cited source lines or the disassembly with cross-references, preview carved assets, search, compare versions, see the capability matrix, and copy instruments, screens and widgets to the project
- anatomy: Whole-corpus analysis is about 5x faster (a C-scanner slowdown on large tables fixed, analyses run on several worker threads); packages that cannot be opened are now listed as failed in the firmware matrix instead of analysed
- docs: FM1box icon menu at the top left opens the splash screen, the welcome screen (also over an open project), the changelog, the documentation and About
- docs: changelog viewer opens in the ledger style, with style switcher, release filter, search, copy as markdown and export, and refreshes by itself when docs/changelog.md changes
- docs: six documentation styles over one markdown source: ledger, feature index (search with the / key, group chips, expandable rows), printable manual, firmware page, controls reference and plain reading
- docs: documentation browser for every product document plus a generated app reference (every tool with its inputs and permissions) and keyboard shortcuts, in any style
- docs: project documentation generated from the open project: manual, one-page pitch, controls card, how-to guides derived from the screen flow and control map, firmware page and a changelog from the project history
- docs: optional wording polish of generated docs by the local model, shown as a diff that you accept or discard
- docs: export any document as self-contained HTML, markdown or PDF into the project reports/docs folder, the workspace or a file you pick
- docs: API reference and documentation coverage report generated from source docstrings (`node scripts/gen-api-docs.mjs --coverage`)
- build: Windows packaging stops when the changelog is stale (`changelog.mjs check --strict`)
- device: Device panel in the Deployment workspace — scan and identify an attached FM-1 (identity, firmware family, version, loader state, confidence), verified local backups, a live safety-gate table, one-attempt flashing with a typed FLASH approval, progress, post-flash verification and evidence files; detection and identity were checked on a real unit, flashing is not yet validated on a device
- device: Rehearse with simulated device — practise flashing, faults (unplug, power loss, stall, rejected checksum) and recovery on a clearly marked simulated FM-1; nothing touches hardware
- device: Recovery tab shows the step for the observed device state and the full recovery procedure (docs/recovery.md), including a first-real-flash runbook
- device: Read firmware in mask-ROM mode (read-only) — with the optional ROM helper and your own RAM loader, reads the whole 1 MiB flash twice after three explicit confirmations, stores it with the local backups and matches it against known releases; tested against the helper's simulator, not yet on a device
- device: Deploy tab in the Firmware Workbench checks a library package against the connected device before you flash it from the Device panel
- device: the identity query sends only the identity command to firmware other than FM1 Open, and every scan records exactly what was sent and received
- budget: CPU shows unknown (not 0%) without DSP graphs; estimates that leave out parts of unknown size read '+ unknown'; bar shows 0.1 KiB below 100 KiB so edits are visible; a row click selects and expands (the twisty collapses), so double-click opens the right workspace; polyphony hints only when RAM/CPU is tight; unused unsized images no longer counted
- Setup: the smoke test now really asks the assistant's model a question and checks that it makes a correct tool call (local Ollama or an approved endpoint); before, both checks were always reported as blocked
- hub: Firmware Workbench flash map shows only the protected regions that apply to the package's own layout (FM1 Open guards no longer mark a stock app area as protected; other-layout guards are listed as not applying); firmware cards keep names readable next to long version text and clip long licence badges; the workbench header no longer collapses the firmware name; documentation export reports success as success
- canvas: knob value read-outs are clipped to the knob and ADSR envelope markers stay inside the widget box (no stray pixels next to them); arrow keys nudge a widget selected inside a group or component instance; the inspector no longer re-renders on every pointer move while dragging
- canvas: Simulate values exposes the simulated time of the frame on the canvas, so screen.render(simulateAtMs) reproduces exactly what the editor shows
- motion: the Timeline preview draws the sprite layer of sprite motions (colour-keyed, the same pixels motion.renderFrames produces)
- motion: the Timeline is the front bottom tab of the Motion workspace; every flow, simulator, timeline and inspector control has a tooltip; the ruler's last label is no longer clipped
- emulator: FM-1 Twin panel — boot any library firmware, a project build or the project simulation in the emulator; every one of the 49 panel controls works with mouse, wheel, right-click hold and computer keyboard; the fidelity badge always shows the tier and what it does not model; flash snapshots, LCD screenshots, WAV and MIDI recording and a performance readout
- emulator: Twin I/O panel — MIDI devices with hot-plug, routing, channel filter, clock follow and send, monitor and MIDI learn; Standard MIDI File playback and recording; step sequencer and metronome; on-screen MIDI keyboard; audio output choice, meters, scope, spectrum, clipping and latency diagnostics (DAW routing through a loopback MIDI port or audio device you install; network MIDI is not available)
- emulator: Emulate tab in the Firmware Workbench boots the selected firmware version in the same virtual FM-1
- device: capture an attached FM-1 from the Twin I/O Device tab — ranked pairing of its USB audio input with its MIDI ports, an operator probe that plays one note to confirm the input, recording of its audio and MIDI on one timeline with per-note latency, levels on and between notes, drift and health notes; files with sha256 in reports/captures (tested on a real unit running Skiff 2.7.2; the capture path can only send single note, controller and program messages, never SysEx)
- device: compare a device capture with the emulator playing the same notes on the same firmware (alignment, level, spectrum and onset differences against provisional tolerances; the verdict covers that one capture only)
- tools: twin.capture.devices, twin.capture.start, twin.capture.status, twin.capture.stop and twin.capture.compare for the assistant and scripts
- docs: docstrings and tooltips across the core, editor kit, assistant, instruments and app shell (feeds the generated reference)
- budget: a measured CPU with no headroom or audio underruns on the current design now block deployment; the verdict names unmeasured lines (heap, stack, CPU) instead of claiming a full pass; app flash is judged against the measured package's own app slot when the build states it; builds and runtime runs that do not name their design no longer count as current
- canvas: hardware navigation preview in the screen editor - a virtual encoder, direction buttons, push, back and a Shift modifier (or arrows, Enter, Esc, comma and period) move the focus through the screen's focus order and turn value widgets; the preview is never saved to the project
- canvas: new screen.duplicateWidgets tool copies widgets with their bindings and group children the way Copy/Paste, Duplicate (Ctrl+D) and Cut+Paste do in the editor
- canvas: switching on Map range in the binding editor now starts from the source's own range (0..127 for a MIDI CC, the parameter's min..max) instead of 0..1, so the bound widget looks the same before and after

### Fixes
- Settings: an API key typed for an endpoint (or stored as a credential) no longer appears in the tool-call log; it is kept only in the operating system's credential storage
- Setup: pausing setup stops a running smoke test, and a step interrupted by a pause now runs again on resume instead of waiting for a click
- Settings and setup: Escape and Tab keep working after a button that runs an action (the focus stays in the dialog)
- motion: flow thumbnails and the Timeline preview now draw image assets like screen.render instead of placeholder boxes
- motion: sprite assets imported as vertical sheets are sized per frame (cost, emitted tables and motion.renderFrames no longer treat the whole sheet as one frame)
