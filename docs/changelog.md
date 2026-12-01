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
