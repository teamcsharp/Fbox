# fBox architecture

## Rebuild scene checkpoints

The Windows F5 handler awaits `prepareRestart` before spawning the existing rebuild helper. Project
working files are flushed (temporary projects remain temporary). A renderer service pauses original
binary emulation and captures a `ProcessorCheckpoint` at a completed Wasm export boundary. This
contains the full linear-memory image, original package, JIT modules/table indices and host scalar/
typed-array fields, including the event queue and musical scheduler. It is separate from the public
flash-only `.fm1snap` format. A SHA-256 of the executable core gates restoration: raw heap images are
never applied to a different core. Only known field names and matching array types are restored.

The main process encodes numeric arrays as base64 in JSON and compresses the scene into
`restart-scene.bin` in app userData; it does not depend on V8's version-specific serialization format.
On startup it consumes the pending file into `restart-scene-last.bin`, reopens the project, restores
PiP native bounds/shape plus studio return geometry, and restores the renderer selection and engine.
Existing dock/workspace persistence continues to supply layouts. Binary payloads are not expanded
into JSON audit logs. A failed build discards the pending scene and resumes the current engine.
No hardware MIDI connection, Big Screen capture or active recording buffer is reconnected. Other
playback tiers and changed core builds reboot with a status note rather than claiming exact resume.
The retained last checkpoint is local recovery evidence, not a supported portable save-state format.

Buffer adaptation includes the measured duration of each core render (previously excluded from the
between-pump scheduling gap). Target runway remains bounded to 8192 frames/186 ms. Binary compilation
is capped at four JIT regions per render. Neither change can hide a sustained throughput deficit.

The buffered AudioWorklet uses `PlaybackConsumer` for output-only underrun recovery. It fades the last
stereo endpoint to zero over 64 samples, waits for `P.TARGET` (bounded by ring capacity), and fades in
over 64 samples. Explicit off/reset clears continuity state so old-source samples cannot leak.
Healthy samples remain unchanged after startup; core recordings are unaffected. `GAPS`/`MISSING`
include refill silence; `RECOVERIES` counts episodes and `RECOVERING` identifies active refill waits.
Consumer notifications batch 512 consumed frames while adequately buffered, reducing normal worker
wakeups without changing sample rate or firmware timing. This suppresses dropout clicks; it does not
repair sustained insufficient emulation throughput.

PiP's invisible top-right volume hit area remains mounted while the slider is hidden. Only entering
that area reveals the slider; leaving it hides the slider. The rest of the display remains playable
and draggable without revealing volume or changing Alt chrome behavior.

Shared-memory LCD publication has a separate 60 Hz sample-clock cadence with fractional remainder
preserved; telemetry and postMessage fallback stay at 30 Hz. Unchanged LCD revisions are not copied,
and boot/reset clears cadence before forcing the new image. This removes an application-side cap;
it cannot make firmware generate frames faster or repair a core that falls behind real time.
`TwinDeviceView` reports changed canvas submissions to `TwinEngine`; its one-second display rate
appears in performance status and the readout. Static/hidden screens can report zero. The reciprocal
of sampled processing load is labeled capacity, not playback speed.

Live playback defaults to `playback.worker.ts` plus a shared SPSC stereo ring and a minimal playback
AudioWorklet. Below-target batches yield through MessageChannel and refill immediately; only full
buffers await consumer atomic wakeups. READ is captured before testing fullness to avoid a missed wakeup. A reset/ack handshake discards
old-source audio before boot/reset/restore, and bounded adaptive buffering reports its latency and
actual missing output frames. The existing direct processor remains an A/B/fallback backend. Main-window
background throttling is disabled for audio scheduling. `diagnostics.ts` owns bounded shell processes,
retained transcripts and non-overlapping profile polls; nested diagnostic tools retain caller policy.
Terminal commands are not exposed to remote Hub content. See `emulation-analysis.md` for evidence and
limitations. PiP's downloaded-firmware submenu reads the same library/cache sources as the source picker
and boots the existing engine; it has no device-write path.

Audio scheduling: `TwinProcessorCore` keeps `loadGuard` disabled by default. The core still bounds each render with `Fm1Emulator.realtimeBudget`; sampled wall-clock spikes no longer shrink that budget and generate silence through short renders. Explicit internal `config.loadGuard: true` retains the lossy diagnostic mode. Scheduling-spike regression and E2E 58 cover stock V15 playback; overload counters measure callbacks, not guaranteed output-device continuity. Stock patch provenance is separate: vendored `fwsc.rs` fills blank USR banks with its own EMU voices; these are not the factory bank carried by a physical device.

## Optional source-converted playback

The default source routes remain binary-emu. Only a bytes source explicitly carrying format=vibe-wasm
boots ConvertedSession under the new source-wasm fidelity tier (shared header code 4). The renderer
has a separate .wasm picker and PiP menu action; loading ordinary bytes never silently changes tiers.
The worker validates the module header, imports and exported VIBE ABI before replacing a session.
ConvertedSession adapts stereo blocks and original-screen exports to TwinSession, preserving shared
scheduling, recording, output volume and PiP rendering. No remote JavaScript is evaluated in the app.

Storage imports are bounded session memory (4 MiB/256 files), not filesystem paths or binary flash.
Typed audio views are reused until memory grows; browser text decoding copies shared views before
calling TextDecoder. The converter's captions identify FM-1 button routing; documented colour-order
mapping supplies panel keys. The final black key falls back to MIDI; MASTER is output gain. Missing
peripherals, LEDs, media, snapshots and native VIBE features remain explicit. Source conversion does
not establish binary compatibility, and this mode is currently a live-player import rather than a
headless conversion/build service. hub.portal.open page=convert navigates the isolated official
converter; the operator handles source/version selection and account authentication. No conversion
job or installation is submitted by the tool. Bundled app code contains none of the downloaded demos.

## Acquisitions, media and live display

The shared `COMPUTER_KEY_NOTES` physical-code mapping assigns Z–Slash to ten white FM-1 keys and A–Quote to eleven black keys; control shortcuts are excluded. Both virtual key-matrix input and physical-display MIDI derive from it. PiP's top chrome remains visible whenever emulator status is not running, making the selector and boot diagnostics reachable without Alt; the timed overlay resumes after boot.

PiP display dragging and eight resize hit areas capture pointers and coalesce desktop-coordinate deltas through `app.pip.geometry`, with one request in flight. The main process requires active PiP and enforces window minimums; normal clicks below a four-pixel threshold do not move it. The hover volume overlay reuses `GlobalVolume` and is independent of Alt chrome, the drag surface and native draggable caption regions.

PiP uses an absolutely bounded compact Twin stage, preventing scaled-child sizing feedback from collapsing the LCD while audio continues. Controls overlay the pixels and never participate in stage layout; Alt arms a five-second timer and a 400 ms fade. Hidden controls are inert. Windows uses a frameless main window with a native five-pixel region in PiP; the region resets on studio restore. The full studio supplies ordinary window actions through validated `app.window` tools. The source picker starts the same Twin engine independently of Big Screen capability. Number-key wheel modifiers and Q/W octave presses feed the existing hardware-profile control path and release on blur/unmount; `twin.live.status.lastControl` reports accepted input, not a firmware execution trace.

Hub persistence observers and cache ingestion enqueue serial, persisted firmware studies without blocking downloads or replacing the active project. Version keys include firmware ID, version and package hash/source revision. Exact binaries and bounded document attachments can accompany source snapshots; offline boot skips network permission when an embedded package exists. Reconstruction failures remain partial studies.

Media processing lives in the main process, uses shell-free child processes and bounded job files, and never evaluates downloaded source. Local Demucs plus librosa outputs an editable arrangement; renderer services own cancellable real-time MIDI scheduling. The default is a connected FM-1, with virtual-only playback rejecting hardware mirroring. Export writes standard MIDI and MusicXML plus stem WAVs. Tool metadata exposes the same operations to MCP.

PiP paste explicitly overrides the general hardware default with the visible emulator target, retains the active library firmware ID when available, and queues one bounded ten-minute import. Dialog polling opens its completed arrangement without overwriting subsequent edits. Playback remains explicit so approximate transcription/channel mappings can be reviewed. The installed ImageBoard extractor handles supported short-link redirects; login-required sources surface their failure and do not trigger automatic cookie access.

PiP resizes the existing window; it does not start a second emulator/audio renderer. Big Screen is an independent decoder/transport implementing documented v1 rows and v2 compressed rectangles, INFO and SYNC. It rejects invalid bounds/encodings, requests display heartbeats, and marks capability only after pixels. The display is isolated from the emulator frame. Native flash events stop streaming/playback; PiP stops streaming before opening the external Hub installer. Remote portal content still has no fBox bridge or Node integration.

Status: living document. It is also the standing brief for every engineering agent — read it before
writing code. Requirement IDs are in [requirements-traceability.md](requirements-traceability.md);
task state is in [backlog.md](backlog.md).

## 1. Shape of the product

fBox is one Electron desktop application (`fbox.exe` at the repository root on Windows) that contains
the whole firmware development harness: project engine, visual editors, local agent harness, firmware
acquisition/dissection, build tooling, emulator ("Twin"), resource budget engine and hardware bridge.
It works with no network after provisioning and never needs the developer's infrastructure.

```
┌────────────────────────────── Electron main process (Node) ───────────────────────────────┐
│ lifecycle · window · secure IPC · settings · secrets (safeStorage) · service supervisor    │
│ ToolRegistry + PolicyEngine + approvals · ProjectStore (authoritative, versioned)          │
│ package services (<pkg>/node): agent harness, runtime, hub, anatomy, composer, sdk,        │
│ budget, bridge, twin(host) …  — each registers Tools; heavy work runs in child processes   │
└───────────────▲───────────────────────────────────────────────▲────────────────────────────┘
                │ typed, validated IPC (invoke tool / events)   │ spawn / supervise (loopback only)
┌───────────────┴──────────────┐                 ┌──────────────┴─────────────────────────────┐
│ Sandboxed renderer (React)   │                 │ Managed workers & services                 │
│ contextIsolation, no Node    │                 │ Ollama · compiler (zig / target toolchain) │
│ dock workspace, editors,     │                 │ emulator/analysis workers (WASM, Node)     │
│ project mirror (optimistic)  │                 │ Blender · Ghidra (optional, user-provided) │
│ AudioWorklet (real-time DSP) │                 └────────────────────────────────────────────┘
│ Web MIDI                     │
└──────────────────────────────┘
```

## 2. Repository layout (operator directive OP-1/OP-2)

The Firmware Hub portal has a dedicated memory-only Electron session, no preload/Node/app IPC, HTTPS
navigation and origin-checked, top-frame-only MIDI permission requests. Its own page controls updates;
fBox does not inject an install handler. A main-owned isolated-session registration bypasses app-only
navigation exclusively for that session. The privileged app CSP/network restrictions remain unchanged.
Strict offline blocks new portal requests and closes it. The website audio path starts muted separately.

`FirmwareCache` mirrors content-addressed packages/source snapshots locally and exchanges per-entry
immutable manifests over the configured share. No client rewrites a global shared index. Transfer hashes,
file bounds, package parsing and linked-directory checks precede adoption. Local discovery never reads
the configured SMB root. Cache-specific network sync is explicit initially and periodic thereafter; interrupted
temporary files are ignored. Source snapshots install under version-specific personal starter IDs.
Device chrome enumerates MIDI topology periodically, identifies on changes, and consumes the bridge's
actual identity fields. It avoids the heavier stability probe and pauses during fBox flash operations.

The renderer installs a non-passive delegated wheel listener for horizontal tab lists and Dockview
headers. It translates the dominant wheel axis into horizontal scrolling only for overflowing rows,
normalizes line/page units and stops scroll chaining while retaining active selection and Ctrl gestures.

Renderer playback uses a single `TwinEngine` output `GainNode` shared by the firmware worklet and
independent audition worklet. `globalVolume` starts at 0.05 before either voice connects, is clamped to
0–1, and ramps over 10 ms. It is session state, independent of worklet gain, firmware parameters and
pre-output recording/metering. Hardware capture remains deliberately unmonitored (zero output gain).

`FirmwareSystemMap` observes its dock dimensions to select a horizontal bottom-dock layout or the
full inspector. Both consume the same control observation, source graph, selection and pin state.
Source candidate highlights and call edges are static evidence, never execution instrumentation.

Source preparation versions its presentation pass independently of recovered drawing routines. Explicit
page tables become named study layouts with nested widgets; a matching Bodhi source contract supplies
the four-control geometry and named voice/percussion references. Upgrades retain existing page/module
IDs and edits. Semantic sound-module lifecycle candidates carry inferred confidence and are deduplicated
against confirmed registrations. Completeness remains unknown for arbitrary firmware.

Instrument archives optionally retain a `source/` dependency snapshot. The archive validator checks all
paths/hashes and required source references before returning an import; source files are remapped under
`modules/<fresh instrument id>/`. Main stores the module root in `settings.instrumentPackages`, retains
licences and exposes `instrument.prepareIntegration`, which reanalyzes the local snapshot and plans its
explicit `symbol:<entry>` in Composer. Host requirements, control maps and adapter generation use the existing
Composer planner. Source snapshots are intentionally conservative; no host script is executed on import,
and a successful import/plan does not assert compilation or native compatibility.

Root holds only `fbox.exe` (build output), `docs/` and `system/`.

```
system/
  apps/desktop/            Electron app: src/main, src/preload, src/renderer   (owner: PM)
  packages/<name>/src/     index.ts  — pure/isomorphic logic (no node:, no DOM, no React); unit-testable
                           node.ts   — main-process service + tool registration (fs, child_process, net)
                           ui.tsx    — React panels/dialogs (imports @fm1box/editor/ui)
                           *.test.ts — vitest unit tests beside the code
  tests/                   cross-package tests; machine-readable results in tests/results/
  distribution/            packaging config; artifacts/ is git-ignored
  scripts/                 build helpers
  vendor/                  pinned upstream clones + downloaded firmware (git-ignored; UNTRUSTED)
```

Packages: `project-model` (schema, ops, store, commands) · `tools` (registry, policy) · `editor`
(renderer kit: bridge contract, project mirror hooks, selection, panel/dialog registry, UI primitives) ·
`agent` (providers, harness, retrieval, task persistence) · `runtime` (system detection, provisioning,
discovery, settings, services) · `instruments` (DSP kernels, component manifests, graph compile/VM,
graph editor) · `canvas` (rasterizer, widgets, screen editor) · `motion` (screen flow, transitions,
timeline) · `hub` (firmware catalogs + acquisition) · `anatomy` (dissection, semantic model, docs
index) · `composer` (extraction, amalgamation) · `twin` (virtual FM-1, audio, MIDI) · `budget`
(resource estimates/measurements) · `sdk` (toolchains, codegen, builds, packaging) · `bridge`
(physical device, backup, flashing, recovery).

Imports: `@fm1box/<pkg>` (pure), `@fm1box/<pkg>/node`, `@fm1box/<pkg>/ui`. Resolution is by pnpm
workspace links — no path aliases. The renderer must never import a `/node` entry; a pure `index.ts`
must never import `node:*`, Electron, React or DOM APIs.

## 3. The three contracts everything hangs on

### 3.1 Project model (`@fm1box/project-model`)

One versioned document (`Project`, schema v1, zod) is the authoritative state for manual editing, agent
tools, compiler, emulator and budget. All changes are `Command`s = label + invertible structural `Op`s
(`set`/`insert`/`remove`/`move` on paths), applied by `ProjectStore.apply()` with validation, undo/redo,
coalescing and change events. Use the builders in `commands.ts` (`cmd.addWidget(...)`); add new builders
there rather than hand-writing ops in feature code. Hardware facts are never hardcoded in logic: read
them from a `HardwareProfile` whose every field is a `Fact {value, confidence, evidence}`; when a fact is
`null`/`unknown`, show it as unknown — do not invent a value.

### 3.2 Tools (`@fm1box/tools`)

ProjectService keeps a temporary working directory separate from the workspace. Automatic flushes never
promote it; explicit project.save copies auxiliary files and atomically publishes the document in a unique
workspace folder, retaining the live store and undo history. Snapshot.temporary distinguishes scratch
paths from saved paths; Recent excludes scratch projects. Imports use the same scratch allocator. The
project.delete tool validates a direct, non-linked workspace project and delegates to Electron's Recycle
Bin API. The portable build uses per-launch extraction (unpackDirName true for pinned builder 26.18's
implementation) to prevent another wrapper's cleanup from deleting resources still in use.

Every operation — a manual UI action that touches anything outside the renderer, an agent step, an MCP
extension call — is a `ToolDef`: `name` (`family.verb`), `version`, zod `input`, `permissions`,
`timeoutMs`, `handler(input, ctx)` returning plain JSON. Handlers throw `fail(code, message, {hint})`
for actionable errors. `ToolRegistry.invoke()` validates input, consults the `Policy`, obtains operator
approval when required, enforces timeout/cancellation and logs a `ToolCallRecord`. The renderer calls
tools as source `user`, the harness as `agent`, extensions as `extension`. Policy rules that a model
cannot bypass: `flash` always needs a fresh per-call operator approval; strict offline denies `network`;
`lan` needs LAN mode enabled; the agent never gets `secrets`; there is no generic shell tool.

Each package exposes `register<Pkg>Tools(registry, deps)` from `node.ts`. Tool results must be compact
(small models read them): return summaries + ids, with separate tools to fetch detail.

### 3.3 Renderer bridge (`@fm1box/editor`)

The sandboxed renderer sees only `window.fm1box: Fm1boxBridge` — `invokeTool`, `cancelTool`,
`listTools`, `respondApproval`, `on(channel)`. UI packages use `@fm1box/editor/ui`:
`useProject()`, `useProjectSelector()`, `applyCommand(cmd)` (optimistic, same-frame, then authoritative),
`undo()/redo()`, `invokeTool()/callTool()/useTool()`, `useBridgeEvent()`, `useSelection`,
`registerPanel()`, `registerDialog()`/`useDialog`. Conventional editing never waits for inference or IPC.

Core project tools provided by the desktop main process: `project.get`, `project.apply`,
`project.undo`, `project.redo`, `project.historyState`, `project.create`, `project.open`,
`project.save`, `project.close`, `project.list`, `project.export`, `project.import`.

## 4. Security model

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`; the app is
  served from a privileged custom scheme (`fm1box://app/`) with a restrictive CSP
  (`default-src 'self'`; scripts `'self' 'wasm-unsafe-eval'`; no remote origins). Navigation and
  `window.open` are denied; permission requests are denied except MIDI/audio for the app origin.
- The renderer never opens network connections. All network I/O happens in main-process services
  through one `net` gateway that enforces strict-offline / LAN mode and logs destinations.
- IPC: one `tool:invoke` channel; the sender frame must be the app origin; payloads are validated by the
  tool's zod schema. No privileged API is exposed to arbitrary web content.
- Local services bind to 127.0.0.1. Explicitly enabled LAN services require a token.
- Secrets live in OS credential storage via Electron `safeStorage`, never in project files.
- Filesystem access is scoped to approved roots (workspace, app data, user-picked files).
- Downloaded firmware, source, docs and tool output are untrusted data: never executed on the host;
  firmware code only runs inside the WASM sandbox or the instruction emulator.

## 5a. Changelog rule (operator directive OP-11)

`docs/changelog.md` is the single markdown source of the product changelog; the app renders it in several
visual styles. **Every user-visible change adds an entry in the same commit**:
`node system/scripts/changelog.mjs add "area: what changed"` (areas in use: app, security, setup, assistant,
tools, project, screens, motion, dsp, budget, hub, anatomy, composer, emulator, device, build, export, docs,
fix). Entries describe what the user can now do, in plain words, and say so when something is not yet
validated on hardware. `node system/scripts/changelog.mjs check --strict` gates release packaging.

The operator expanded this rule on 2026-12-02: **every change** also updates its relevant documentation,
including internal/build changes. Every new or modified function needs a complete, current docstring;
every user-facing action/control needs a tooltip or equivalent accessible help. Document parameters,
returns, errors, side effects and constraints. Regenerate bundled manuals and the API reference in the
same task; check actual coverage instead of claiming undocumented APIs are complete. See `AGENTS.md`.


A pre-commit hook (OP-19) enforces the changelog and MCP-reference parts of this rule: enable it with
`git config core.hooksPath system/githooks`; it runs `system/scripts/check-staged-docs.mjs`. Intended-use
conventions (naming, evidence labels, safety, adding tools/widgets/display-list ops/doc styles) are in
[conventions.md](conventions.md).

## 5. Evidence rules for engineers

Documentation collection and presentation are independent. Hub document-tree manifests describe cached
public source material and explicit gaps; HTML is data, never executable. Documentation profiles are
validated JSON design tokens plus structure/provenance. The portable viewer entry point in
`system/packages/docs/src/portable.tsx` must remain free of Electron, editor bridge, project-store and
firmware dependencies. It consumes product-neutral Markdown and profiles. Build it with
`system/scripts/build-docs-kit.mjs`; resources generation includes the bundle and example automatically.
Do not couple new visualization styles to a firmware schema or bake source manual text into templates.

- Never present inferred or unknown data as verified. Carry `confidence` through to the UI.
- Never claim emulation fidelity, portability, build success or flashing success without a test artifact.
- A capability that cannot be implemented must fail loudly with an actionable error naming the blocker;
  record it in the backlog as BLOCKED with what resolves it. No silent fallbacks, no mock data in
  shipping code paths.
- Tests live beside code (`*.test.ts`, vitest, node environment). Keep them deterministic and offline;
  tests needing a live service must skip with an explicit reason when it is unavailable.
