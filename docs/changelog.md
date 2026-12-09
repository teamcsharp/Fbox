# fBox changelog

Every change to fBox is recorded here, newest first. This file is the single source: the app renders it
in several visual styles (Help → Changelog, or the fBox icon in the top-left corner).

## 0.1.0 — 2026.12.01
[click to download](fm1box:customer-copy)
> First development build. Items describe what exists in the app today; hardware results are marked where they are not yet validated on a device.

- F5 in the app now prepares a one-shot restart scene before rebuilding. Original binary emulation retains CPU/RAM, flash, LCD, compiled JIT slots, pending controls, sequencer/timeline position, source bytes, output volume and device master-pot position. Reopening restores the project, selection, PiP geometry and studio return bounds. Exact binary restoration requires identical emulator-core bytes; other tiers or a changed core reboot with an explicit note. Physical connections and active recording captures are not resumed. Failed builds resume the paused old session.
- Audio buffering now responds directly to long core processing calls as well as scheduling delays. Limited binary JIT compilation to four regions per render to reduce compilation bursts; sustained throughput and output-gap diagnostics remain authoritative, with no universal gapless-playback claim.
- Added persisted restart and deterministic CPU/audio/LCD continuation checks. Restart heaps are compressed in local application data and omitted from tool audit payloads; the pending scene is consumed once to avoid repeated restoration after a failed startup.

- Added explicit converted-FM-1 WebAssembly playback in the Twin/PiP file picker and PiP context menu. Original FWSC emulation remains the default; converted modules carry a separate fidelity label. The initial VIBE-compatible host uses the exported original 240x240 display, stereo audio, panel controls and short MIDI, with bounded session-only storage. Unsupported ABI/native VIBE screens fail explicitly; snapshots, media folders, hardware peripherals and several VIBE features remain unavailable.
- Added a source-conversion destination to the isolated Firmware Hub browser. Operators select supported source/version and sign in to request a conversion; fBox does not submit jobs automatically. Download the result, retain its source/licence archive, extract its .wasm and explicitly open it in PiP. Added the Groove OS demo to the browser menu and documented the architectural comparison; no proprietary demo code is bundled.

- PiP volume now appears only while hovering over its top-right slider area; hovering elsewhere over the display keeps it hidden.
- Buffered audio now batches normal refill wakeups every 512 consumed frames. Output shortages use a short stereo fade, wait for the bounded queue target, then fade back in to suppress abrupt dropout clicks. Healthy audio remains unchanged after the startup fade; recordings and firmware execution are unchanged. Diagnostics count all recovery silence and expose recovery episodes, so this does not claim missing music has been reconstructed or sustained performance fixed.

- Separated shared-memory LCD delivery from telemetry: changed firmware pixels can now be published at 60 Hz while telemetry/fallback messages stay at 30 Hz. Added actual canvas-update measurements to the Twin readout, PiP Alt footer and diagnostic status; static screens correctly report zero. The former reciprocal-load “realtime” label now says “capacity” because it estimates processing headroom.
- Added repeated-note frame/audio pacing diagnostics covering canvas updates, renderer intervals, long tasks and actual output gaps, plus an optional strict acceptance mode. Added a standalone native-core throughput probe for backend comparison. CPU tuning experiments that measured slower were reverted; stock playback is not yet reliably gapless.

- Fixed an audio-worker scheduling bug that waited for consumer activity even while its queue needed refilling. Low-buffer batches now yield directly to input handling and continue rendering; full-buffer waits also avoid a missed-wakeup race. Added ordinary stock idle/single-note output-gap diagnostics and an offline A/B benchmark with audio/LCD/flash equivalence checks.
- Optimized stock-core wide multiply/accumulate and immediate shift instructions in the Wasm JIT, preserving operand aliases and carry flags. Expanded interpreter differential checks and recorded the local patch in vendored-core provenance. Measured results and remaining playback limits are recorded in the emulation analysis.

- Added Terminal & Profiler (View, Ctrl+Shift+T and PiP context menu): explicit PowerShell jobs, fBox diagnostic commands, captured stdout/stderr/exit status, cancellation, retained transcripts, bounded WAV/CPU/memory/JIT profiling and JSON report export. Agent tool calls retain existing permission checks.
- Added worker-buffered emulation, real playback-gap counters, reset-safe stereo queues, consumer-driven wakeups and an explicit direct-worklet comparison backend. Background playback scheduling is no longer timer-throttled. Buffered playback trades latency for stall tolerance; the stock-firmware investigation records remaining limits instead of claiming universal compatibility.
- PiP now offers a Downloaded firmware submenu listing library versions and mirrored cached packages. Selecting one immediately replaces local emulation; selected sources are marked and cache browsing remains available.

- Fixed stock-emulator audio starvation caused by automatic instruction-budget throttling. Playback now preserves the core's bounded run-ahead budget by default; overload counters remain visible. A stock V15 idle/single-note/chord comparison fell from 3,734 short renders to zero, although callback overloads still occurred. Added a regression for scheduling spikes and a real playback diagnostic. Documented that EMU-prefixed stock presets are substitute emulator patches, not the device's factory bank.

- Piano keyboard mapping: Z through / plays ascending white keys (F3–A4); A through ' plays ascending black keys (F#3–F#5). Q/W remain octave controls and 1–8 remain wheel modifiers. Shared mapping applies to the emulator and optional physical-display MIDI playback; note release and punctuation keys are covered by checks.
- PiP keeps its top firmware selector visible while empty, loading or failed, with loading/error feedback. Selecting a working firmware restores the screen-only view; Alt still reveals controls for five seconds during playback. Powering off restores the selector.
- Drag the PiP display itself to reposition it with controls hidden; all eight edges/corners resize dynamically while retaining firmware and audio. Coalesced screen-coordinate updates respect the minimum size. Hovering anywhere over PiP shows a top-right global volume slider, using the existing 5% startup level, and leaving hides it again.

- PiP now renders the selected firmware LCD in a bounded screen-only stage, fixing a zero-height layout that could leave audible firmware invisible. Local emulation does not require a connected FM-1 or Big Screen support; hardware probe warnings no longer replace emulator status.
- PiP starts with its controls hidden. Alt reveals source selection, device/Hub options, transport, close and restore for five seconds, then fades them out. A frameless, resizable, always-on-top window has five-pixel rounded corners on Windows; the full studio retains drag/minimize/maximize/close controls and restores its prior size.
- Virtual device controls: hold 1–4 and roll the wheel for Master, Select, Presets and Algorithm; hold 5–8 for Knobs 1–4. Q presses Octave + and W presses Octave −. Reserved keys take priority over note shortcuts, release on blur, and the latest held number chooses the wheel target. Live status includes the latest accepted control for automation and inspection.
- Pasting a media link into PiP now queues download/conversion, four stems and estimated MIDI notes for up to the first ten minutes, carries the active firmware/library association and targets the emulator. Completed tracks open for review and explicit playback. Authentication/download failures remain visible; no cookies are read automatically. The supplied Reddit short link resolved but returned authentication-required during validation.

- Acquired Hub versions and scanned cached packages now queue persistent, categorized studies. Starters retain exact binaries, available matching source, document originals/tree and dissection evidence; offline binary starters boot without a network permission request. Missing source, oversized omissions and incomplete reconstruction are explicit.
- The isolated Hub portal retains validated `.fwsc` HTTP responses and completed downloads in the library/cache, without injecting a page bridge. This records acquisition, not proof that installation succeeded.
- Music reuses an installed ImageBoard URL classifier, yt-dlp and FFmpeg. Cancellable local jobs trim up to ten minutes, separate four Demucs stems and estimate editable monophonic/percussive notes. Per-track MIDI/sample/Both modes, channels, programs and instrument references persist across sessions.
- Music playback and MCP autoplay default to connected FM-1; Twin is selectable. Stop/disconnect/flash cleanup releases scheduled notes. Exports include standard MIDI, MusicXML sheet music, WAV stems and a JSON arrangement, also usable without an open project.
- Cached manual evidence can be queried alongside channel assignments and follows selected functions in the firmware map. Unsupported mappings are not invented; one instance runs one firmware and sample upload requires its loader.
- PiP reuses the running session in a resizable always-on-top window. The source picker, keyboard, media-link paste and right-click menu expose firmware cache, Hub popup, native updater and full-studio restoration.
- Added independent Big Screen v1/v2 display-protocol support compatible with pfkellogg/fm1-mirror and konsumer/foma. The corner FM-1 icon switches to physical screen pixels only after valid display traffic. MIDI-linked emulation is labeled separately. Streaming requires compatible device firmware and pauses for native updates or opening the Hub from PiP.
- Local stem preview auditions up to 20 seconds at the global app volume. Stop/closing the dialog releases preview audio. Media setup paths are editable in the dialog. Acquisitions arriving during analysis get a follow-up queue pass; duplicate scans do not re-enqueue forever. Portal capture failure no longer prevents browsing.
- New local media setup, API documentation and focused decoder/export/integration checks. Separation/transcription is approximate; MusicXML uses 120 BPM/4/4 and sixteenth-note quantization. ImageBoard executables, Python libraries and model weights are external local dependencies, not embedded in the portable executable.

- cache: opening a shared source starter now uses the Welcome lifecycle, opening the Twin and assembling screens, instruments and connections in the background instead of leaving an unprepared project.

- device: detect FM-1 at startup and after MIDI topology changes instead of reading nonexistent connected/name fields; the badge distinguishes identity-confirmed hardware, unidentified ports and scan errors, pauses during fBox flashing, and opens Hub/install/rescan actions.
- hub: an FH icon beside the Flash dialog close button opens the actual Firmware Hub website in an isolated fBox browser. The site's Connect/Install workflow supports user-approved MIDI/SysEx, native navigation and Web Player access; remote pages receive no app bridge, Node or project access. Strict offline closes the portal; website audio starts muted separately from Twin volume.
- cache: add grouped downloaded versions and a shared-cache browser to the Twin firmware selector, defaulting to \\10.89.1.125\QuickSwap\fBox\cache. Merge immutable hashed firmware and source snapshots across clients, retain builds sharing version labels, verify transfers, create version-specific source starters and keep local mirrors available offline. Configurable bounded folder discovery reports gaps; automatic sync follows an explicit first connection with cache-specific access enabled.
- app: mouse wheels and trackpads scroll overflowing horizontal tab groups, including screen and dock rows, without changing selection or scrolling surrounding panels. Pixel, line and page gestures are supported; Ctrl-wheel is preserved.
- emulator: a global output slider in the upper-right application bar starts at 5% each launch and controls both firmware playback and DSP auditions through a shared audio bus; changes survive firmware restarts without altering recordings or hardware volume. Chrome labels compact earlier to leave room for the slider and workspace tabs.
- composer: the firmware map automatically uses a horizontal layout in wide bottom docks, with observed controls, highlighted source-handler candidates, function explanations and clickable incoming/outgoing connections. Pinning and full source inspection remain available; suggested activity is explicitly distinguished from a runtime call trace.
- screens: Project now expands screens into their real widget/group/component/binding hierarchy, selects nested elements in the inspector and groups primitive drawing routines separately. Literal source page tables produce named study layouts; Bodhi exposes eight pages with four nested knob groups each. Dynamic values and procedural animation remain source-only and are labeled.
- instruments: source discovery recognizes sound modules with note/trigger and render entry points, retains unverified candidates with evidence, and avoids duplicate candidates covered by confirmed registrations. Bodhi includes five explicitly named voice/percussion modules; existing prepared projects are enriched without replacing edited routine studies. Empty discovery is labeled incomplete coverage.
- reuse: instrument packages can include a conservative source/dependency snapshot and licence notices, import into isolated module folders with fresh IDs, and prepare an exact source symbol in Composer for dependency/control review, copying and adapter generation. Instruments expose export/import and integration actions; source compatibility still requires target verification and missing dependencies remain explicit.
- app: new projects, firmware quick projects, archive imports and duplicates stay temporary until explicit Save; saved workspace rows offer a confirmed Recycle Bin delete X, and Welcome hides project-only toolbar controls, tabs and Commands.
- emulator: source templates open directly into the original-firmware Twin beside a reactive source map; source assembly runs in the background, input-follow suggests handlers with evidence labels, pin holds a selection, and recovered screens remain inspectable without claiming runtime call tracing. The device scales down in narrow splits so every control remains reachable.
- app: blank projects can start unnamed as Untitled without loading template catalogues; missing snapshots give a retry/empty-project remedy, and portable launches use separate extraction folders so one launch cannot remove another's resources.
- app: Electron desktop shell with dockable, resizable, tabbed panels and seven workspaces (instruments, screens, DSP, motion, anatomy, testing, deployment)
- app: single portable `fbox.exe` for Windows and an `fbox.sh` launcher for Linux and macOS
- app: project navigator, property inspector, history and log panels
- app: command palette, menus and keyboard shortcuts with a cheat sheet
- app: undo and redo for every change, manual or by the assistant
- app: projects autosave and reopen intact after a restart
- app: fBox icon menu with splash screen, welcome screen and this changelog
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
- blender: optional Blender integration — a Blender 3.6–4.x add-on (sidebar tab fBox: 240x240 pixel-exact scene setup with band guides, widget metadata and bindings, Import / Export / Validate, file-based live link) and a Blender panel in fBox (detect, install add-on, export, open in Blender, import as one undo step, live reload, round-trip check); screens, widgets, bindings, focus order and motions survive a round trip as editable widgets, and marked 3D objects render to exact-size PNG assets. Verified headless with Blender 4.0.2; not validated on hardware
- build: fBox downloads and verifies the JieLi pi32v2 compiler (every file checked against the official SDK's hashes; never bundled) and the Zig host compiler, with resumable downloads and a clear status and fix for each toolchain
- build: Build turns a designed project (screens, transitions and a DSP instrument) into an FM-1 firmware package for the community felucca-bsp platform; tested in the emulator (screens match the editor pixel for pixel, MIDI notes play), not yet on a device
- build: incremental builds recompile only what changed, and compiler and linker errors appear as file:line:column with a hint in the Build Log
- build: the Deployment sidebar shows the source layout, every build artifact with size and hash, and a to-scale 1 MiB flash map with verified addresses, protected regions and a diff against an installed or backup image
- budget: after each build the resource bar shows measured app flash, static RAM, stack and the largest symbols from the linker map
- device: native ROM-mode helper for reading firmware back from an FM-1 (simulation-tested; not yet validated on a device)
- anatomy: Widget study — every firmware's screens are broken into UI elements (text, boxes, lines, icons, meters) with position, colours, font, bound state, controls and the source line; copy any screen into your project as an editable component (canvas widgets, never a picture) with its provenance and licence
- anatomy: Anatomy panel in the anatomy workspace and Anatomy / Compare tabs in the Firmware Workbench: pick a firmware and version, browse entities with confidence badges, read the cited source lines or the disassembly with cross-references, preview carved assets, search, compare versions, see the capability matrix, and copy instruments, screens and widgets to the project
- anatomy: Whole-corpus analysis is about 5x faster (a C-scanner slowdown on large tables fixed, analyses run on several worker threads); packages that cannot be opened are now listed as failed in the firmware matrix instead of analysed
- docs: fBox icon menu at the top left opens the splash screen, the welcome screen (also over an open project), the changelog, the documentation and About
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
- composer: the new Composer board (Deployment workspace) and the Firmware Workbench tab Compose list the elements of every analysed firmware - instruments, DSP, effects, screens, control handlers, studied widgets - each with its licence and an extraction plan: what it uses, what it needs from its host, the files and lines it would copy, every licence it pulls in, and whether it is portable, adaptable, to be reimplemented or blocked (with the reasons).
- composer: drag elements of several firmwares onto one composition. Conflicts - clashing names, two audio or screen owners, double-booked controls among the FM-1's 49, storage, licences, the memory budget - are listed with one-click fixes, and Generate adapters writes the C glue, byte-identical copies, provenance and licence texts into the project; Copy to project adds them as source instruments, editable canvas widgets and control-map entries.
- composer: Build & test builds the composed firmware, tests each element on its own (its original tests in a WASI sandbox, a harness build in the emulator) and compares the result with the original firmwares in the emulator (pitch, screens pixel by pixel); every check becomes a project test. Shown working for the Felucca-Engines ANALOG engine with the Dinghy main page. Emulator only: not yet validated on the hardware.
- setup: the Ready step says 'ready, not fully verified' and names the smoke checks that could not run, instead of a green check
- settings: 'Remove fBox data' deletes credentials, managed tools, logs, diagnostics and setup state after confirmation (projects are kept); the removal plan states what the uninstaller does
- settings: 'Test inference and tool calling' for any endpoint and model; a model the server does not offer is refused in Setup; GGUF file import into Ollama
- setup: guided example project on the Ready step; bundled components panel; pausing and resuming a running step no longer lets the old run complete it
- motion: cost estimates now include an estimated frame time in ms (assumed 12 MHz display SPI, 360 MHz CPU; labelled inferred); thumbnails and the transition preview warn when image assets failed or are still loading; invalid sprite sheet geometry gets its own finding (sprite_invalid_sheet)
- app: the window reopens where you left it — same monitor, position, size and maximized state
- app: Linux launcher explains the one-time sudo step Ubuntu 24.04 needs for the security sandbox instead of running unsandboxed
- device: cross-firmware flash planner (OP-14) — any FM-1 package can be planned from any firmware state: stock, FM1 Open, Felucca 1.7+, Skiff / Felucca < 1.7, undocumented updaters, update loaders; direct, via stock V15, or a precise refusal
- device: the target gate follows the plan; unrecommended routes need an explicit route acknowledgement; the backup gate accepts the 'no read-back over MIDI' acknowledgement when no backup exists
- device: FM-1_7XY on a port named 'Felucca' is identified as Skiff X.Y (the attached unit: Skiff 2.7)
- device: Device panel picks any firmware from the hub library or a local file, with 'Go back to stock' and 'Update current firmware' shortcuts and the plan (steps, risk, operator actions, recovery)
- device: simulator models Felucca-family boot-head rules and other firmware, with a cross-firmware package library for rehearsals; emulator evidence adds real Skiff 2.7.2 code (accepts its own package, refuses stock V16 with a foreign boot head, nothing written)
- hub: firmwares are shown with their makers' own imagery - card and list thumbnails with logos, and a maker-style product page (hero, gallery, logo, tagline, README, header in the maker's colour) at the top of the Workbench Overview, every picture and text credited; fetched by hub.media.refresh only from the maker's sources (catalogue picture, README, custom social preview, release images, maker website) under robots.txt, the deny list, per-host rate limits, a 2 MiB cap, content sniffing and SVG sanitising; cached under the app cache (works offline, never exported or shipped); the firmware-card doc style credits donor firmwares; fixed a second typed import being silently dropped and the Overview calling Emulate available for firmware its workbench hides it from
- security: redirects to hosts fBox must not fetch from are refused before they are contacted
- app: the product is now called fBox (settings, projects and window position carry over)
- tools: MCP reference guide and glossary generated from the live tool registry (docs/mcp-reference.md)
- screens: Live mode in the screen editor - bound widgets follow the live MIDI (CC, notes, pitch bend, program) and parameter values the FM-1 Twin receives; new read-only twin.liveValues tool; the project is never changed
- docs: README for the repository front page (use, build and deploy)
- docs: step-by-step guide to making your first FM-1 firmware (in-app Documentation)
- project: Start from four editable community-inspired designs (Dinghy keys, Felucca synth, SLOOP pad layout and fm1-base minimal), with DSP graphs, bound controls and Composer inspection. These are native interpretations, not original firmware copies; hardware validation is pending.
- tools: MCP drains pending replies on shutdown and includes a Windows stdio launcher using a private local pipe.
- build: Release changelog checks recognize new working-tree entries before a commit.
- templates: add offline original-source workspaces for h1, Skiff, Felucca, CHOPPAH, LOAF BREAKER and JIANT FM with source editing, backups and Anatomy dissection
- templates: add Bodhi, reusable firmware-link imports and source-based documentation with saved visual styles
- templates: add Bodhi, reusable firmware-link imports and source-aware documentation styles; populate recovered source elements with explicit coverage; add studio demo, contextual requests and live Twin edit refresh
- twin: source templates now boot their original firmware in Screens automatically; add Run firmware and Original firmware source choices, label partial layout previews, and synchronize the selected source after switching
- Added connected firmware source maps with editable source and explicit unresolved links; restored hidden windows when launching or reopening fBox.
- build: F5 in VS Code and repository-backed Windows fBox rebuilds, refreshes documentation, replaces the root executable and relaunches with normal save-aware closure; duplicate rebuilds are prevented and failures logged.
- docs: require changelog and documentation updates for every change, complete function docstrings, accessible action tooltips and refreshed generated references; document F5 requirements and recovery.
- hub: collect public documentation trees from maker manuals and repository paths after downloads; add chapter navigation, full-text search, long-document paging, extra manual URLs and explicit missing/blocked/limited coverage in exports.
- docs: capture manual or selected-section styles into a persistent editable library; preview, apply to evolving project docs, and import/export versioned profiles with provenance.
- docs: export a standalone product-independent browser viewer package with dynamic style controls, content updates, static HTML export, an embedding API and an unrelated-product example.
- Docs: added docs/conventions.md (naming, tool families, evidence labels, safety model, docs-every-commit rule, adding tools/widgets/ops/styles, Blender 2D mesh workflow). Added a pre-commit hook (system/githooks, enable with git config core.hooksPath system/githooks) that refuses commits staging product files without a changelog line, or tool-defining sources without docs/mcp-reference.md. Removed a stray PowerShell module cache that had been committed at the repository root and ignored it.
- Docs viewer: fixed the Feature index style showing "0 features" and repeating paragraphs for documents whose sections are plain paragraphs; sections now fall back to paragraph rows (or one row per section). Added a "Learn chapters" style (skiff-learn) with numbered chapters, a chapter chip index, numbered steps and inline code as keycaps. The style copies page structure only; fonts are named fallbacks and nothing third-party is bundled.
- Starters: added "Instrument pictures (h1 style)" (drum kit) with an animated drum picture bound to note velocity, the first parameter and the mod wheel, plus two knobs.
- Blender: copy selected objects with Ctrl+C in Blender, then Ctrl+V (or Ctrl+Shift+V, Paste from Blender) in the screen editor. fBox reads Blender's copy buffer with a headless Blender, applies modifiers (booleans, mirrors and so on) and keeps only the selected objects, so unselected boolean cutters are left out. Multiple objects keep their layout. The add-on also gains Copy as fBox 2D mesh (system clipboard). New tools blender.copyBufferInfo and blender.readCopyBuffer; running Blender builds (including portable daily builds) are now detected. Blender's own start takes about 3 s per paste; Blender 5.x is reported as untested.
- Screen editor: new 2D mesh widget (mesh2d) draws filled faces and outlines from Blender geometry, with up to four animation channels (rotate, scale, move) driven by vertex groups and bindable to MIDI, parameters or state. New screen.addMesh2d tool. Added a filled-triangle display-list op (tri, code 13) to the preview rasterizer and the C band renderer with identical edge rules. Rotation is interpolated linearly between its ends, so keep sweeps at or under 60 degrees; meshes are limited to 1024 vertices, 512 edges and 512 triangles; keyframed loops cannot drive meshes yet. The C renderer is checked structurally in tests, not compiled.
- Docs viewer: imported (assimilated) documentation styles can now use the Learn chapters layout; pages under /learn or with numbered chapters, lessons or steps pick it automatically, and the style editor's Layout list includes it.
- Firmware: screens built into firmware now react to MIDI. Widgets bound to MIDI (note, velocity, gate, a controller such as cc:1, pitch bend, aftertouch, program) follow the latest message on any channel, mapped exactly as in the editor preview; the screen redraws at most every 20 ms and only when the shown screen uses the value that changed. Bindings to parameters, audio, device and state are still drawn at their bottom value in firmware.
- Blender: the add-on now supports Blender 5.x (motions are written into Blender 5's slotted actions, the preferences file is found in Blender 5's new console messages, and the scene records the plain version number). The full live suite passes on Blender 5.3.1 RC as well as 4.0; 5.x is no longer reported as untested.
- Tests: the native band renderer (fm1box_gfx.c) is now compiled on the host and compared pixel row by pixel row with the TypeScript renderer for every widget type and 2D meshes, and the Instrument pictures starter is built with the device toolchain and run in the original-binary emulator, where the drum picture follows MIDI velocity and the mod wheel with every pixel equal to the preview. The device simulator test also covers the same picture. None of this has been run on a physical FM-1.
- Tests: the device-tool provisioning tests' setup (which runs tar twice) gets a 90 s limit instead of 10 s; it timed out when the whole suite ran at once.
- Docs gate: a commit that edits a file defining tools only needs the regenerated MCP reference when the staged change touches tool-definition lines (name, description, permissions, schemas, version); other edits in such files no longer block the commit.
- Docs gate: the generated copy of the docs bundled with the app (system/apps/desktop/resources/docs/) no longer counts as a product change on its own.

### Fixes
- Settings: an API key typed for an endpoint (or stored as a credential) no longer appears in the tool-call log; it is kept only in the operating system's credential storage
- Setup: pausing setup stops a running smoke test, and a step interrupted by a pause now runs again on resume instead of waiting for a click
- Settings and setup: Escape and Tab keep working after a button that runs an action (the focus stays in the dialog)
- motion: flow thumbnails and the Timeline preview now draw image assets like screen.render instead of placeholder boxes
- motion: sprite assets imported as vertical sheets are sized per frame (cost, emitted tables and motion.renderFrames no longer treat the whole sheet as one frame)
