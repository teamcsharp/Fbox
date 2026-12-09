# fBox — PM handoff (2026-12-01)

Written for: the next project manager (human or agent) who continues fBox from this point.
Read in this order: this file → [backlog.md](backlog.md) (directives OP-1…OP-13, operator decisions, task log,
blockers) → [architecture.md](architecture.md) (binding engineering rules, incl. §5a changelog rule) →
[requirements-traceability.md](requirements-traceability.md) → the mandate
[fBox_PM_Implementation_Mandate.md](fBox_PM_Implementation_Mandate.md).

Last commit at handoff: `6ef4ce9` on `main` (local repository only; nothing has been pushed — push only with
operator authorization; no remote is configured).

**Continuation update (Codex, 2026-12-01): see section 9 first.** It supersedes the unfinished
one-click/MCP notes and adds the first editable starter templates. OP-19, OP-21 and OP-22 are done as of
2026-12-09 (see "OP-19/21/22 completion" below).

## OP-19/21/22 completion (2026-12-09)

- **OP-19.** `docs/conventions.md` holds the intended-use conventions and points to the MCP glossary in
  `docs/mcp-reference.md`. Pre-commit hook: `system/githooks/pre-commit` runs `system/scripts/check-staged-docs.mjs`
  (product files need an added changelog line; files that define tools need `docs/mcp-reference.md` staged).
  Each clone enables it with `git config core.hooksPath system/githooks`. Tests: `system/tests/check-staged-docs.test.ts`.
- **OP-21.** Feature-index defect fixed in `packages/docs/src/model.ts` (`sectionItems`: paragraph rows or one
  row per section, never "0 features", no repeated paragraphs). New `skiff-learn` style (layout from the page
  structure only; its CSS could not be fetched, fonts are named fallbacks). Imported styles can use it as their
  layout (`DOC_PROFILE_BASES`).
- **OP-22.** `mesh2d` widget + `tri` display-list op (code 13, TS rasterizer and C band renderer with the same
  ownership rule). Blender: Ctrl+C in Blender → Ctrl+V / Ctrl+Shift+V in the screen editor, via
  `blender.readCopyBuffer` (headless Blender, evaluated mesh, saved selection flags, cutters left out); add-on
  operator "Copy as fBox 2D mesh"; running Blender builds are detected. The "Instrument pictures (h1 style)" starter
  is included. Format: `system/packages/blender/IR.md` § 2D meshes.

Validation (updated 2026-12-09, second pass):
- Typecheck clean. Canvas 269, Blender 55 (Blender 4.0 default) and the live Blender suite 6/6 on **Blender 5.3.1 RC**
  (`tests/results/blender-roundtrip-5.3.json`), docs 53, starters 6, Python add-on 40, docs gate 3.
- **C renderer compiled.** `packages/canvas/src/native-gfx.test.ts` compiles `native/fm1box_gfx.c` with emitted screens
  (every widget type, bench, 2D meshes) on the host compiler (MSVC 2022 here) and matches the TypeScript rasterizer on
  every pixel row for 18 slot vectors. Mutation checks: disabling `tri` or flipping its edge rule makes it fail.
- **Firmware reacts to MIDI.** `system/tests/firmware-mesh-midi.test.ts` builds the h1 starter with the device toolchain,
  boots it in the original-binary emulator and sends notes and CC 1: every frame equals the TypeScript reference
  (57600/57600 pixels); the drum picture changes by 83 px (velocity 40), 77 px (127), 164 px (mod wheel up and back).
  Evidence: `tests/results/firmware-mesh-midi.json` + BMPs. `cli.ts project` still PASSes (`build-project.json`).
- Simulator (project-sim) evidence for the same picture: `system/tests/mesh-midi-sim.test.ts` → `tests/results/mesh-midi-sim.json`.
- Full unit suite: see the run recorded in section "Full suite" below.

What changed to get there: `fm1box_main.c` now feeds MIDI-bound screen slots (it left every slot at 0 before, so no
bound widget animated in firmware); the add-on writes Blender 5 slotted actions, recognises Blender 5's preferences
messages and records the numeric Blender version; `SUPPORTED_BLENDER.maxMajor` is 5.

Limitations: rotation channels are interpolated along a straight line between the two ends (keep at or under 60°);
keyframed motion tracks cannot drive mesh channels; in firmware only MIDI bindings are live (parameter, audio, device
and state bindings are drawn at their bottom value); a headless Blender start costs about 3 s per paste; nothing here
has been run on a physical FM-1.

## Current continuation ? media, studies, PiP (2026-12-02)

2026-12-03 F5/PiP continuation: native F5 now checkpoints the scene before spawning the existing
rebuild helper. Restart restores original binary CPU/RAM/flash/LCD/JIT, queued controls and musical
scheduler, source bytes/reference, output volume, master-pot value, project selection and native PiP/
studio geometry. Same-core SHA-256 and a versioned scene schema gate exact restore. This is separate
from flash-only fm1snap. Changed cores and nonbinary tiers reboot; hardware/capture connections and
unfinished recordings do not resume. Internal scene files use compressed JSON with explicit typed
array encoding, not V8's runtime-specific serializer. Startup consumes the pending file once, retaining
a last copy; failed builds discard it and unpause the old engine. Exact stock CPU/audio/LCD continuation
and cross-process PiP restore passed. Six native F5 ordering/failure/duplicate checks passed, plus
14 processor, 7 playback-ring, 2 checkpoint and 1 restart-codec checks (30 total across the focused
runs). Packaged E2E 64 passes: the temporary project remains temporary, firmware identity returns,
machine time continues from 5599 to 7360 ms, PiP bounds remain 511x469 at the same position,
application volume returns to 7%, and the next master-pot wheel step continues from its saved value.
The pending scene cannot replay twice. Screenshot: pip-restored-scene.png. Typecheck, strict changelog,
API/reference generation and packaging passed. Final executable/visible-launch evidence is recorded
in system/tests/results/pip-restart-release.json.

Performance remains unresolved: stock 30-second repeated-note measurements went from 6,430 to 3,964
interrupted output quanta and 12.51 to 17.45 LCD uploads/s on this host; p95 frame interval fell from
190.13 to 99.68 ms, but worst core stall rose from 450.66 to 607.59 ms. These runs are sensitive to
host load and do NOT demonstrate gapless or consistently smooth playback. Kept explicit core-call
duration in bounded buffer adaptation and reduced per-render JIT region limit from 16 to 4. See
stock-restart-{before,after}.json. Do not claim the jitter is fixed or silently substitute converted
firmware; the operator still prefers original binaries.

2026-12-03 website comparison / optional conversion: original binary playback remains the default,
as explicitly requested. Added source-wasm live tier for explicitly selected compatible converted
FM-1 .wasm files, plus source-converter portal routing and PiP menu actions. Source conversion is
performed by the operator through the Hub (account/source dependencies required), not an automatic
local FWSC-to-Wasm compiler. Initial host has stereo audio, original 240x240 pixels, controls/short
MIDI and bounded temporary storage; missing features are documented. Bodhi has no converted entry
in the inspected Hub player catalog. Groove OS is a separate proprietary demo implementation; no
site code is bundled. Original binary playback performance remains unresolved. E2E 63 passes: converted Felucca original
pixels/audio, 20 seconds repeated-note playback with zero output gaps, invalid-file rejection,
conversion portal routing/isolation and offline blocking. Worst processing call 2.79 ms; LCD 31.43/s.
See converted-pip-playback.json and the emulation analysis. Final rebuild/launch evidence is recorded
in system/tests/results/converted-pip-release.json. Typecheck and 22 conversion/playback/processor
checks passed, including original binary audio, controls, snapshots and failure recovery.

2026-12-03 follow-up: user identified Bodhi as the firmware with breakup/static. PiP volume now
reveals only over its own top-right hit area. Buffered audio batches producer wakes at 512 consumed
frames and uses 64-sample output boundary fades with bounded refill recovery. All interrupted output,
including recovery silence, remains counted; recovery episodes/state are exposed in liveStatus.
This is click suppression and scheduling work, not a claim of universal gapless emulation. Hardware
was not played or flashed. Six playback queue tests pass. Bodhi baseline had 210 new interrupted
output quanta in 15 seconds; changed short run had zero, but the sustained 60-second run still
had 175 quanta across two additional recovery episodes. Strict gapless acceptance FAILS. Worst
core processing call was 275.44 ms against maximum queue runway 185.76 ms. See
emulation-analysis.md and tests/results/bodhi-audio-{before,after,sustained}.json. Do not claim
Bodhi playback is fixed. E2E 57 passes real Bodhi/stock pixels, firmware switching, music keys,
wheel controls, move/resize and the restricted volume hover area. Rebuild regenerates API and
bundled docs; final executable hash and visible launch are retained in
`system/tests/results/pip-volume-bodhi-release.json`.

Frame-pacing continuation: shared LCD publication now runs independently at 60 Hz, telemetry stays
30 Hz, unchanged images avoid copying, and boot resets cadence. Actual changed canvas submissions
are counted in `TwinPerf.displayHz`, `twin.live.status.display` and the Twin performance readout.
Reciprocal load is now labeled capacity rather than realtime speed. E2E 62 measures repeated-key
LCD intervals/RAF/long tasks/output gaps, with optional strict smoothness acceptance. Bodhi measured
23.85 ->25.23 updates/s and p95 70.15 ->59.89 ms; gaps 0 ->17 across short baseline/changed runs.
Stock measured 25.24 updates/s and 6 gaps after the display change. These are diagnostic results,
NOT a flawless-player acceptance pass. Renderer RAF itself remained near 200 Hz without long tasks.
Two slower CPU experiments were rejected and the prior Wasm restored (a7fb8efb...0609053).
An offline native benchmark example is retained for investigating a future backend; it is not wired
into the app. See emulation-analysis.md. Final build/test/relaunch evidence follows below.

The native probe's corrected-budget run produced 5.8 seconds of held-note audio in 2.47 seconds
with zero short renders. It remains an offline feasibility probe, not equivalence or host-playback
validation. Source/queue tests pass 17/17, including the new independent 60 Hz publication check.

Packaged E2E 62 passed its diagnostic checks, including live display counters and PiP Alt footer.
Stock recorded 24.70 changed images/s, p95 60.01 ms and 35 output gaps in the 15-second window
(`stock-frame-packaged.json`). Smooth-playback acceptance is still not met. Typecheck, strict
changelog, API/resources generation and packaging passed. Final root launch/hash is retained in
`system/tests/results/frame-pacing-release.json`. No physical MIDI was played and no device flashed.

Ordinary-playback follow-up: fixed low-buffer worker waits and a consumer wakeup race; added local
Wasm wide multiply/accumulate/immediate-shift lowering with exact flags. Final interpreter self-test
has zero mismatches and original/current stereo audio, LCD and flash hashes match. Typecheck and
16 processor/queue tests pass. **Strict gapless acceptance still FAILS**, including idle: development
E2E 61 records 642 idle, 1289 single-note and 909 continued-note gaps in ten-second windows.
Earlier baseline was 2255/2288 idle/note; timing varies substantially. Do not claim stock playback
is fixed or that only chords are affected. Evidence: stock-generic-before/scheduler/optimized/final.json
and stock-core-final.json in system/tests/results; docs/emulation-analysis.md explains the results.
The benchmark runs fresh child processes and requires an original core at the provided path.
Release build/typecheck/changelog checks and API/bundled documentation generation completed.
Root fbox.exe was replaced and visibly reopened (PID 94728), SHA-256
75d18ae00a0c23f002ae191516d8517dbd6b5f856330574d4d2194d907b3837b. Packaged/core hashes match;
evidence: system/tests/results/generic-playback-release.json. Hardware was not played or flashed.

Release validation completed: typecheck, strict changelog, regenerated API/bundled docs and packaging passed. Thirteen processor tests, three ring tests and fourteen UI tests passed. Real PiP submenu/pixel/control tests passed; the packaged terminal/profile test passed across five firmware samples. Root fbox.exe was replaced and visibly reopened (PID 74200). SHA-256: 9c1df0e3dca8f06d097951be8ca90516fc7abe5ca3b2c6e23d2503bbec05e24d. Evidence: system/tests/results/terminal-audio-release.json. Stock real-time audio remains unresolved as detailed below.

Terminal/profiling continuation: View > Terminal & Profiler (Ctrl+Shift+T), also available from PiP,
runs explicit PowerShell and registered fBox tools. Captures retained bounded transcripts, core WAV,
JIT compilation, process CPU/memory and actual playback queue gaps. JSON export includes provenance.
The default worker backend has consumer-driven atomic wakeups, bounded adaptive stereo buffering and
source reset acknowledgement; direct AudioWorklet remains selectable while powered off. Background
timer throttling is disabled for the main player. No connected hardware was flashed or played in tests.

PiP right-click > Downloaded firmware opens a scrollable submenu of every downloaded library version
and mirrored cache package, with active checks and immediate emulator switching. E2E 57 now verifies
the submenu swap as well as both firmware displays, keyboard/wheel input, volume and geometry.

Evidence: `docs/emulation-analysis.md`, `system/tests/results/firmware-profile-matrix.json` and
`stock-clock-profile.json`. E2E 59 validates shell streams, exit/cancel, profiles/WAV/export and backend
switching. E2E 60 is a diagnostic comparison, not a seamless-audio acceptance test. Four custom samples
had zero new gaps after warm-up in short idle windows. Stock chords still produced substantial playback
starvation at 100/50/25 MHz despite zero JIT compilation failures and zero core short renders. Stock
factory-bank substitution remains. Do not claim all firmware or stock audio is now flawless. Next
performance work requires sustained stock execution-cost profiling/native optimization, not just bigger
buffers. Queue delay starts at 46 ms and grows up to 186 ms; it resets on boot, without in-session decay.

Stock audio release completed: packaged E2E 58 passed sustained idle, single-note and four-note playback without new short renders, budget throttling or clipping. The deterministic scheduling-spike regression also passed. Type-check, strict changelog check, regenerated docs and packaging passed; root app visibly reopened. Root executable SHA-256: `e5a59efddc99bdb1eff849926da26ac502faa0f5a128fa2072147f7f15342840`. Callback overloads remain a measured limitation; neither factory-patch equivalence nor glitch-free hardware output is claimed. No physical device was flashed.

Stock audio follow-up: reproduced 3,734 short renders / 7,920 throttled quanta / zero clipping in the shipped V15 emulator. Its default load guard was reducing instruction budgets in response to sampled scheduling spikes. Disabling that guard preserves bounded upstream run-ahead and produced zero short renders in the same idle/single-note/four-note scenario. Callback overloads and several firmware-starved halves remained, so this is not a claim of perfect host audio continuity. Evidence: `tests/results/stock-audio-before.json`, `stock-audio-diagnostic.json`; E2E 58 writes `stock-audio-after.json`. Scheduling-spike regression and type-check passed. Source inspection also confirmed the displayed EMU E.PNO voice is an emulator-created fallback because update packages omit the physical device's factory bank; no factory bank was recovered/imported. Release validation follows after packaging.

Latest release validation: packaged E2E 57 passed all 21 music keys, empty-state selector reset, display dragging, corner resizing, hover volume and continued firmware rendering. Screenshots `pip-hover-volume.png` and `pip-empty-source-picker.png` were visually checked. Type-check, six controls unit checks, documentation generation and packaging passed. Root `fbox.exe` was replaced and visibly reopened; SHA-256 `734c381b17789296c29eb7f4f0df82c385762fa5252b81c244a4ab52d78ba247` (365258355 bytes). This supersedes earlier release hashes below. No physical firmware was changed.

Keyboard/empty-player follow-up: operator explicitly chose white notes on Z–/ and black notes on A–'. Shared mapping now covers all 21 requested keys, including slash, semicolon and apostrophe, without competing with Q/W or number modifiers. PiP shows its top selector whenever firmware is absent/loading/failed and restores it on power-off. Controls unit coverage and E2E 57 now exercise these behaviors; final release results follow below.

The same follow-up adds direct LCD dragging, eight pointer-captured resize regions and hover-only global volume near the top-right. `app.pip.geometry` coalesces renderer updates and preserves minimum dimensions; firmware/audio remain running. Six controls unit checks and development E2E 57 passed all 21 note press/releases, reserved controls, empty selector, drag/resize and 5% volume changes. One timing-sensitive corner-drag assertion required native-update polling; corner regions were expanded to stay usable inside Windows' border hit area. Packaged validation follows below.

PiP continuation: fixed compact LCD sizing independently of audio, added Alt-only five-second/fading chrome and a five-pixel rounded frameless Windows player, plus wheel modifiers 1–8 and Q/W octave +/− controls. Added E2E 57 for real Bodhi/stock rendering with no hardware display, keyboard mapping, fade timing, resize and retained session on studio restoration. Validation results are recorded below after release checks; no physical firmware installation is involved.

Type-check and development E2E 57 passed: both real binaries rendered non-black pixels at visible dimensions with zero MIDI ports; all eight wheel targets, octave press/release, blur cleanup, Alt fade, resize and studio-session retention passed. PiP paste now automatically queues up to ten minutes for the active emulator, opens completed tracks for review and preserves a library firmware ID when available. E2E 57 checks the supplied Reddit URL routes to the active emulator dialog. A direct yt-dlp metadata check resolved the short link to Reddit post 1yaxo7u but returned HTTP 403 / account authentication required; this particular remote clip was not downloaded or converted. No cookies or physical firmware were changed. A local media file remains supported.

Release validation: E2E 54 passed real local stem conversion, exports, Big Screen pixels and keyboard control; packaged E2E 57 passed against the rebuilt executable. Screenshots `pip-bodhi-screen-only.png`, `pip-emulator-screen-only.png` and `pip-emulator-alt-controls.png` show the actual firmware and revealed chrome. Type-check, strict changelog check, regenerated API/manual/MCP docs and packaging passed. Root `fbox.exe` SHA-256: a2b483fbd77f74c2742983944c2582088b0615be93f0d64a88e0825b2dc7d5bc (365249912 bytes). The portable app was normally reopened and its visible fBox window verified. Generated reference contains 3509 exports and 376 registered tools (367 exposed over MCP); existing documentation debt remains unchanged.

Music and PiP are available without a project. The ImageBoard integration uses C:\_tools\img_grab utilities and workspace-local system/.media-venv and .media-models. These large runtime dependencies are ignored and not packaged. Both sample and MIDI modes are selectable per track. MIDI channels/programs are reviewed against cached manuals; unknown mappings remain manual. MusicXML sheet music export is supported; no universal hardware sample loader or exact polyphonic transcription is claimed.

Automatic acquired-version studies retain exact binary, matching source when available, docs and dissection evidence. E2E 55 passed offline binary starter creation and boot. E2E 54 passed real local Demucs/transcription, four tracks, reviewed channel/program export, MusicXML, PiP size restoration, keyboard note output and deterministic Big Screen live pixels. Six decoder/score/shared-cache unit checks pass. Packaged E2E 54 (media/PiP), 55 (offline binary starter) and 56 (isolated website firmware capture) passed. Packaged MCP startup passed with 366 tools over MCP (375 registered). The root executable was rebuilt and visibly reopened; SHA-256 f51bc1d45c0fc4c20b14491c623530821e5062d9b48d2f1551cbf4c1a1c2ffa5.

The first physical Big Screen probe saw zero MIDI ports while another fBox instance owned them. After normally closing the main instance, the isolated packaged rerun connected to the real FM-1 MIDI input/output. Its installed firmware returned no v1/v2 display pixels during the 6.5-second probe (connected=true, receiving=false, version=0). Physical live pixels and hardware music playback remain unvalidated; no firmware was flashed. The root app was reopened after the probe. Use one app instance for hardware tests. Big Screen v1/v2 support was implemented from upstream protocol descriptions after the user supplied pfkellogg/fm1-mirror. Do not call a MIDI-linked emulator a true screen clone.

## 1. Where things stand

Cached source starters use the same shell creation lifecycle as Welcome: immediate Twin/map opening and
concurrent source preparation, with project-switch cancellation. E2E 53 exercises this through Use starter.
Final release validation: type-check/build passed; packaged E2E 51 (inventory, wheel, package integration)
and 52 (Hub, actual FM-1 identity connection, isolation, offline) passed, as did packaged MCP startup.
E2E 53 passed against the requested share with automatic source preparation and broad LAN still disabled.
Run hardware checks with one fBox instance: a concurrent instance caused a MIDI discovery timeout; the
installed app itself identified FM-1_909, and the isolated rerun passed. No hardware firmware was changed.

Latest continuation (2026-12-02): added wheel scrolling for screen/shared/dock tab groups, the isolated
actual Firmware Hub browser (FH icon in Flash header and device-badge menu), shared firmware/source cache,
and automatic device detection. The previous badge incorrectly expected connected/name from device.status;
the bridge returns identity/firmwareName instead. Detection now polls topology and identifies only changes.

The actual website connected to the attached FM-1 and reported "JIANT FM or Felucca [Salt]". No flash was
performed. The portal has no preload/Node/fBox bridge, native MIDI permission confirmation, HTTPS navigation,
session-only grants, and strict-offline shutdown. Web Player audio starts muted separately from Twin volume.
The wider VIBE platform's native-only products are not FM-1 firmware; no conversion is claimed.

The requested \\10.89.1.125\QuickSwap\fBox\cache was populated with eight entries: one existing Bodhi binary
and seven shipped source starters. Two independent clients verified shared sync, local binary readback,
source starter creation and offline availability (E2E 53). Multi-client unit coverage retains same-label
distinct builds and rejects corruption. Local scanning is limited to configured roots, depth 10/20,000 entries.
The current portal observes validated .fwsc responses and completed file downloads for cache ingestion; opaque/non-.fwsc website transfers can still require explicit import.
The active client was seeded with that mirror and automatic cache-specific sync. Broad LAN remains off;
the cache explicitly authorizes only its configured share, and strict offline still blocks synchronization.
Real-device E2E 52 also verifies the badge identifies the connected device without opening a project.
Release checks/evidence: system/tests/results/volume-map-inventory-build.json and e2e-results-49- through 53-.

**The app exists and runs.** `system/` is a pnpm monorepo; the Electron app (`system/apps/desktop`) integrates
every package below and registers **310 tools in 38 families**. Whole-repo type-check is clean except one error in
the Composer (still being written, see §3).

| Area | Package | State | Key evidence (`system/tests/results/`) |
|---|---|---|---|
| Shell, security, IPC, projects, archives, customer copy | `apps/desktop`, `project-model`, `tools`, `editor` | done, e2e green | `e2e-results-01-…07-.json` |
| Setup wizard, settings, detection, net gateway | `runtime` | done, integrated | `system-detect.json`, `e2e-results-06-.json` |
| Local AI harness (Ollama/llama.cpp/vLLM), assistant panel, recipes, image→layout | `agent` | done, integrated | `agent-live.json` |
| Screen editor | `canvas` | integrated; real-app verification running | `e2e-results-10-canvas.json` |
| Flow + transitions | `motion` | integrated; verification running | `e2e-results-11-motion.json` |
| DSP / instruments (47 node types, C codegen = host bit-exact on MSVC) | `instruments` | done, integrated | `dsp-benchmark.json`, `dsp-c-equivalence.json` |
| Firmware hub (3 catalogs, 1,072 entries, `.fwsc` codec, workbench popup) | `hub` | integrated; verification running | `hub-official-versions.json`, `e2e-results-12-hub.json` |
| Budget bar | `budget` | integrated; verification running | `e2e-results-05-.json`, `e2e-results-14-budget.json` |
| Builds (G2 met: Dinghy byte-identical to upstream; official app; fBox project builds + boots) | `sdk` | done, integrated | `build-reference.json`, `build-project.json`, `build-toolchains.json` |
| Firmware anatomy (10 source trees, 46 binaries, 8,099 UI elements studied, V15→V16 diff) | `anatomy` | done, integrated | `firmware-matrix.json`, `docs/firmware-compatibility.md` |
| Blender add-on (real 4.0.2 round-trip 64/64) | `blender` | done, integrated | `blender-roundtrip.json` |
| Device bridge + flashing safety + ROM extraction side | `bridge` (+ `src/romhelper`) | done, integrated; real flash/extract NOT done (see §4) | `bridge-hardware.json` |
| Native ROM helper `fm1box-usb` (read-only; 45 Rust tests; never touched a device in ROM mode) | `native/fm1box-usb` | done, bundled | `packages/bridge/assets/bin/win32-x64/fm1box-usb.json` |
| Twin: emulator, worklet audio, MIDI, **real-device audio+MIDI capture** | `twin` | done, wired in the last commit (not yet e2e-verified in the integrated build) | `twin-hardware-capture.json`, `twin-control-map.json`, `twin-bench.json` |
| Docs & changelog (icon menu, splash/welcome, 6 styles incl. ledger + Groove-style index, generated manuals/pitch/how-tos, HTML/PDF export) | `docs` | done, integrated | `e2e-results-30-.json`, `doc-coverage.json` |
| Composer (OP-10 amalgamation, gate G5 met: Felucca-Engines MIT engine + Dinghy GPL UI composed, built twice to the same sha256, 14/14 checks) | `composer` | done, wired in `323ef57`; open CRs: SDK ext hooks (CR-SDK-COMPOSER-1/2), anatomy raw-bytes read (CR-ANATOMY-1) | `composer-g5.json`, `e2e 40-composer` |
| Platforms | — | Windows x64 e2e; Linux ARM64 **self-test 12/12 on DGX Spark**; Linux x64 packaged only; macOS not built | `spark-self-test.json` |

Docstring/tooltip coverage: core, editor, agent, instruments and desktop are at 100%; ~19 tooltips remain in
canvas, hub, runtime and twin (run `node system/scripts/gen-api-docs.mjs --coverage`).

## 2. How to work in this repository

- Root holds only `fbox.exe`, `fbox.sh`, `docs/`, `system/` (operator directive OP-1/OP-2). `vendor/` is still at
  the root temporarily (git-ignored clones + downloaded firmware; untrusted data) — move it to `system/vendor` and
  fix the paths in tests/scripts once no engineer is running (T-010).
- Build: `cd system && pnpm build` (regenerates `apps/desktop/resources` first). Parallel engineers MUST use a
  private output dir: `FM1BOX_OUT=out-<name> pnpm build` and `FM1BOX_OUT=out-<name> node scripts/e2e.mjs <prefix>`.
- Tests: `pnpm test` (≈1,450 unit tests; the runtime supervisor tests can time out only under full-suite CPU load),
  `node scripts/e2e.mjs [prefix]` (Playwright on the built app; hardware tests return BLOCKED, never PASS, when
  the device is missing or its MIDI port is held by another process — Windows MIDI ports are exclusive).
- Dev helpers: `node scripts/dump-tools.mjs <family.>`, `node scripts/call-tool.mjs <tool> '<json>'`,
  `fbox --self-test=<report.json>` (headless diagnostic; also used for platform acceptance).
- Every user-visible change adds a changelog entry: `node system/scripts/changelog.mjs add "area: …"`;
  `changelog.mjs check --strict` gates `dist:win`.
- Traceability: edit rows with `node system/scripts/trace-update.mjs <updates.json>`, validate with
  `node system/scripts/check-traceability.mjs` (refuses PASS without evidence files; BLOCKED rows need a note).
- Spark acceptance: `sh system/scripts/spark-acceptance.sh spark` (SSH host alias `spark`; the script pins the
  RSA host key that was already trusted — the server's ED25519 key is not in known_hosts; do not blindly accept
  it).
- Integration pattern: packages export `register<Pkg>Tools` (main, wire in
  `apps/desktop/src/main/services.ts` with `await wire(ctx, '<pkg>', …)`) and `register<Pkg>Ui` + `<pkg>Css`
  (renderer, one entry in `apps/desktop/src/renderer/src/registry.ts`). Worker-thread entries are extra keys in
  `lib.entry` of `apps/desktop/electron.vite.config.ts` (`?modulePath` does NOT work with Vite 8/rolldown).

## 3. Work in flight at handoff (background agents may still be running)

1. **Composer** (`system/packages/composer`, OP-10, gate G5). Brief: extraction plans from anatomy entities,
   conflict analysis + generated C adapters, copy elements into projects with provenance/licence, reimplementation
   proposals, verification against originals in the emulator, a real two-firmware G5 composition built by the SDK.
   On return: fix `packages/composer/src/extract.ts:565` (type error), wire `registerComposerTools`/
   `registerComposerUi` (lines will be in its report or `packages/composer/CHANGE-REQUESTS.md`), run
   `e2e 40-composer`, update traceability §11 and G5. If the agent died, start a fresh one with the same brief
   (see the backlog task T-033/T-044 and this section) and tell it to continue from disk.
2. **Real-app verification workflow** for canvas, motion, hub, runtime, budget (e2e files `10-`…`14-`). It
   continues the earlier interrupted pass, then an adversarial review and a fix round per package. Its edits are
   confined to those packages and their e2e files. If it did not finish, rerun those e2e files, fix failures, and
   update traceability §6, §8, §9, §3, §14.

Check what is running with the harness's agent list; uncommitted changes from those agents should be reviewed
(`git diff`) and committed.

## 4. Decisions waiting for the operator

1. **The attached FM-1 runs community firmware.** It identifies as `FM-1_727` (USB 1209:0001, MIDI port
   "Felucca", audio "Line (3- Felucca)") — matching Skiff 2.7.2 — not the stock unit described earlier. fBox
   therefore refuses to flash it as is. The operator must choose a route written at the end of
   [recovery.md](recovery.md): (A) back to stock with that firmware's own installer, then a stock update in
   full-restore mode, or (B) an update within its own firmware line. The operator had approved flashing "when
   ready" after review — show them the bridge gate tests (`packages/bridge/src/gates.test.ts`), the emulated-loader
   evidence (`packages/bridge/evidence/emu-stage1.json`) and the runbook before the first real flash. Every flash
   still requires the in-app typed `FLASH` approval.
2. **Firmware extraction (read-back)** is only possible in mask-ROM mode; the operator asked to be consulted first.
   A real run needs: their own `wl82loader.bin` (24,064 bytes, sha256 in the bridge), entering download mode by
   hand, a UAC prompt (the helper may need Administrator), and a power cycle afterwards. Everything is built and
   simulation-tested (`OP-8.3` note in traceability).
3. **Linux sandbox:** on Ubuntu 24.04 (the Spark) Chromium's sandbox needs root setup (`chrome-sandbox` owned by
   root, mode 4755) or an AppArmor profile allowing user namespaces; the acceptance run used `--no-sandbox`. Needs
   the operator's sudo, or ship an AppArmor profile + installer step in a Linux package (deb/AppImage) — decide.
4. **Ollama updated by the operator to 0.40.19**; `qwen3.5:4b-q4_K_M` (vision + tools) pulled. Simple-command latency
   with `qwen3:4b` now meets the 1–5 s target in both modes: native p50 4.3 s, structured p50 0.63 s
   (`system/tests/results/agent-live.json`). `qwen3.5:4b` passed a real tool call but its first token took 186 s
   on a cold run (model load + thinking) — set it as the vision role only; re-measure warm. Re-run the canvas
   image→interface e2e (R8.10) now that a vision model exists.
5. **fBox's own licence** is not chosen (affects the SPDX headers in `packages/sdk/native` etc.).
6. **References for two doc styles:** a copy of the BeatLab PDF manual (the given link was an expired signed URL)
   and a screenshot of jakehandy.com/h1#hotkeys (the page did not render for the fetcher).
7. **Ghidra + JDK** (optional integration; blocker B-3) and a **Mac** for macOS builds (B-4).

## 5. Remaining work to reach the mandate's definition of done

In priority order:

1. Land the Composer and the verification workflow (§3); run the whole e2e suite on a quiet machine
   (`node scripts/e2e.mjs`) and fix regressions; run `pnpm test`.
2. The root `fbox.exe` was rebuilt at handoff from commit `23e7872` (105.3 MB; its own `--self-test` result is in
   `system/tests/results/windows-exe-self-test.json`). Rebuild it again after the Composer lands
   (`cd system && pnpm dist:win`), then rebuild the Linux tarballs and rerun the Spark self-test so the emulator
   check runs there too (Twin is now wired).
3. e2e-verify the Twin inside the integrated build (`20-twin-hardware`, `21-twin`; release the device's MIDI port
   from other apps first).
4. Packaging details from engineers' change requests: `asarUnpack` for worker scripts and WASM if the packaged
   build fails to load them; code signing (no certificate available); SBOM generation; the Linux sandbox decision.
5. Clean-machine acceptance (§19): install the customer copy on a second Windows machine (or a fresh VM) and run
   the journey; record latency and utilization. Items needing hardware stay BLOCKED until §4 decisions are made.
6. Change requests still open from engineers (read each package's report/CHANGE-REQUESTS files):
   canvas — remove 64-bit divisions in `native/fm1box_gfx.c`, emit resolved binding tables, SPDX headers;
   instruments — `FM1BOX_BLOCK_FRAMES` name clash, drop libc includes, integer pitch-bend / parameter entry points;
   hub — accept RemoteFM1 smk37 packages (16 trailing bytes), classify fm1-uboot packages as bootloader packages;
   bridge — risk-register entries for the elevated unsigned helper and chip-family loader identity; remaining
   tooltips in canvas, hub, runtime, twin.
7. Update the traceability matrix for every row the evidence now supports (many §6–§16 rows still say
   IN PROGRESS / NOT STARTED although the work exists) and write the final release report (G7, G8).
8. Move `vendor/` under `system/` (T-010).

## 6. Things a new PM could trip over

- Subagents keep the model they were spawned with; when that model hits a usage limit, resuming them fails —
  start a fresh agent that "continues from the on-disk state".
- Many engineers work in parallel: assign disjoint file ownership; shared files (`apps/desktop/**`,
  `packages/editor/**`, `project-model`, `tools`, `scripts/**`) are PM-owned.
- A full e2e run while engineers are still writing tests will pick up their half-finished files.
- Never send update/erase/write SysEx or SCSI commands to the attached unit without the operator's explicit,
  current approval; read-only identity queries and MIDI note/CC play + audio capture ARE approved.
- Downloaded firmware, sources and docs are untrusted data: never execute them on the host.

## 7. Real-app verification results (workflow finished after the handoff was first written)

Each package was exercised in the running app with real input, adversarially reviewed, and the confirmed
findings fixed (full report: the workflow journal; per-file results in `system/tests/results/e2e-results-1x-*.json`):

| Package | e2e file | Result after fixes | Review findings (critical / major) |
|---|---|---|---|
| canvas | 10-canvas | 19 tests: 17 PASS, 2 BLOCKED (no vision model installed; no live MIDI value feed from the Twin yet), 0 FAIL | 0 / 4, all fixed |
| motion | 11-motion | 13/13 PASS on two consecutive runs | 0 / 3, fixed |
| hub | 12-hub | 10/10 (8 PASS, 2 BLOCKED) | 0 / 3, fixed |
| runtime / setup wizard | 13-setup | 6/6 recorded; review found 2 critical + 8 major, addressed in the fix round — re-read its report before release | 2 / 8 |
| budget | 14-budget | 10/10 not failing | 0 / 5, fixed |

Open items from this pass: install a vision-capable local model (e.g. `qwen3.5:4b` after updating Ollama) to
unblock image→interface (R8.10 is PARTIAL); a Twin live-value feed for canvas bindings (CR-canvas-3); OP-10.2
widget copies currently position 1 of 9 widgets and stack the rest (PARTIAL). Their changes are committed in the
commit after `2c0ebff`; run the full e2e suite once on a quiet machine before the next release build.

## 8. State at the very end of the session (operator ran out of usage)

Open work, in priority order:

1. **One-click flashing (OP-18)** — an engineer was building it when the session ended (`packages/bridge`, hub UI,
   shell approval modal, e2e `23-oneclick-flash`). Check `git status`/`git diff`, finish, run its tests, rebuild
   `fbox.exe`, then let the operator do the first real flash (attached unit runs Skiff `FM-1_727`; route back to
   stock V16, fallback V15). Never flash without the operator's click.
2. **Twin live-value feed — DONE** (`twin.liveValues`, canvas Live mode; 10-canvas 19/19). Previously: an engineer was adding `twin.liveValues` + canvas Live mode (`packages/twin`,
   `packages/canvas`, the BLOCKED test in `10-canvas`). Check its state the same way.
3. **MCP stdio server (`fbox --mcp`, `apps/desktop/src/main/mcp-stdio.ts`)** — written but NOT yet working: the
   last test produced no output. Line 34 still uses `void server.handle(...)`; it must add the promise to
   `pending` (as the `end` handler expects), and check whether Electron on Windows delivers stdout to a pipe
   (it is a GUI-subsystem binary — a small node launcher that spawns the main bundle with `ELECTRON_RUN_AS_NODE`
   or an `--mcp` child with inherited stdio may be required). `docs/mcp-reference.md` is generated by
   `system/scripts/gen-tool-reference.mjs` (328 tools, 319 over MCP) and is current.
4. **OP-19 docs on every commit** — add `system/scripts/hooks/pre-commit` (fail when product files change without
   a `docs/changelog.md` change; regenerate `docs/mcp-reference.md` and the API reference) and install it with
   `git config core.hooksPath system/scripts/hooks`; write `docs/conventions.md` (intended-use conventions:
   naming, tool families, evidence/confidence labels, safety model, project formats, how to add a tool/package).
5. **OP-20 starter templates** — templates based on popular firmwares (e.g. Dinghy, fm1-base, Felucca-Engines
   synths, SLOOP-style UI) built from the anatomy + composer packages so a user can start a project from one,
   then dissect and examine it. Not started.
6. Earlier open items in sections 4–7 (macOS build, firmware read-back, change requests, traceability rows).

### What could not be finished in this session, and why

| Item | Why it is not finished | What finishes it |
|---|---|---|
| First real flash of the attached FM-1 (gate G6, A21/A22) | Needs the operator present; the operator asked for a simpler one-click flow first (OP-18), which was still being built | Finish OP-18 (§8.1), rebuild `fbox.exe`, operator clicks Flash |
| One-click flashing (OP-18) (the live-value feed is finished) | Engineers were mid-work when usage ran out; their partial changes are committed as-is | Check `git log`/tests for `packages/bridge`, `packages/hub/src/ui.tsx`, shell `ApprovalHost.tsx`, `packages/twin`, `packages/canvas`; finish and test |
| `fbox --mcp` stdio server | Written, but the stdio test produced no output (see §8.3) | Fix pending-promise tracking + verify stdout from the Electron binary |
| Pre-commit docs hook + `docs/conventions.md` (OP-19) | Not started (time) | §8.4 |
| Starter templates from popular firmwares (OP-20) | Not started (time) | §8.5 |
| Firmware read-back from the device | Deferred by the operator for v1 | Operator decision + ROM-mode session (§4.2) |
| macOS build | No Mac available | A macOS host: `sh fbox.sh --package` |
| `git push` | No remote was configured in this checkout; the operator is pushing it | `git remote add origin <url>` then `git push -u origin main`. A full-history bundle is at `system/distribution/artifacts/fbox-repo.bundle` (git-ignored; copy it manually) |
| `fbox.exe` on another computer | Build outputs are git-ignored | Clone, then `cd system && pnpm install && pnpm dist:win` (see docs/README.md) |

### Latest operator requests (done 2026-12-09; see "OP-19/21/22 completion")

- **OP-21 — documentation styles.** (a) Add a "Skiff learn" style modelled on
  https://illuminus5.github.io/skiff/learn/#sounds (study the page once; emulate layout and typography, not its
  text or logos). (b) "Style assimilation": given a URL or an HTML/PDF/markdown file, fBox extracts a style
  template (layout pattern: hero / chapter list / feature rows / hotkey grid / sidebar nav; typography scale;
  colour palette; spacing; component patterns) into a new entry in the `@fm1box/docs` style registry, previewable
  and editable, then usable for the docs viewer and for generated firmware docs (templates). Use a deterministic
  CSS/DOM analysis first; the local vision model can classify the layout pattern from a screenshot as an
  optional assist. Store assimilated styles in user data (never redistribute third-party assets).
- **Defect seen by the operator (screenshot, 2026-12-01):** the "Feature index (Groove OS layout)" style renders
  the user guide's paragraphs as group headlines with "0 FEATURES" and repeats the paragraph text below. For
  documents without bullet lists under H2, the style should use H2 as groups and paragraphs/H3 as feature rows
  (never a group with 0 features), and must not duplicate the paragraph. Fix in `packages/docs` styles + test.

- **OP-22 — h1-style animated instrument pictures from Blender meshes (done; original brief below).** Goal: the operator pastes
  or exports a mesh from Blender and it becomes a 2D "instrument picture" on the 240×240 screen that animates with
  the sound and the controls, like h1 (handy-1, Jake Handy, MIT — study its source once the templates engineer has
  cloned it). Build on what exists: `packages/blender` (Scene IR v1, add-on, round-trip), `packages/canvas`
  (widgets, `custom` draw-op widget, bindings, `twin.liveValues` Live mode), `packages/motion` (keyframes), and
  the SDK's C band renderer. Proposed design: (1) a new `mesh2d` widget type: flattened 2D mesh (vertices + edges
  / filled triangles, palette) stored as an asset, rendered by the TS rasterizer and the C band renderer with
  integer math; (2) animation channels bound like any widget property — per-vertex-group transforms (rotate /
  scale / offset / colour / line length) driven by audio level, note-on, envelope, LFO, CC or parameter bindings,
  plus keyframed loops; (3) Blender side: an add-on operator "Copy as fBox 2D mesh" (orthographic projection of
  the selected mesh, vertex groups → animation groups, materials → palette) to the clipboard and to the IR, and
  a paste handler in the screen editor (`Ctrl+V` of the clipboard payload creates the widget); (4) budget costs
  (vertices, triangles per band, RAM for state) with "unsupported" flags; (5) a template "Instrument pictures
  (h1 style)" that shows a few animated mesh instruments wired to the FM1box DSP graphs. Evidence: canvas + C
  pixel equivalence for `mesh2d`, a Blender headless round-trip, an emulator boot showing the animation reacting
  to MIDI.

## 9. Codex continuation (2026-12-01)

The operator asked to keep this pass focused and explicitly included starter templates.

- **One-click flashing:** existing implementation passes all 3 safe simulated UI tests. The failing
  firmware-card test needed to search the paginated catalogue before choosing Felucca. Bridge/MCP unit
  suite: 288 passed, 6 explicitly skipped. Evidence: `system/tests/results/e2e-results-23-.json` and
  `system/tests/results/handoff-bridge-mcp-unit.json`. No update/erase/write commands were sent to hardware.
  First physical flash still requires the operator's in-app click; hardware success remains unverified.
- **MCP:** fixed EOF/request draining, including an unterminated final request and response flushing.
  Windows Electron still does not accept redirected stdin reliably, so clients use
  `node system/scripts/mcp-launcher.mjs C:/path/to/fbox.exe`. The launcher authenticates a private local
  pipe, relays stdio and sends explicit EOF (Windows named pipes cannot half-close). Source and packaged
  process tests pass initialize, list (321 exposed tools), ping and shutdown. Evidence:
  `system/tests/results/mcp-stdio.json`, `system/tests/results/mcp-stdio-packaged.json`.
  `docs/mcp-reference.md` is regenerated (330 tools), now bundled and visible in the documentation viewer.
- **Starter templates:** Welcome and New Project offer Dinghy-style keys, Felucca-style synth,
  SLOOP-style pads and fm1-base minimal. Each creates a separate editable native DSP graph, screen,
  parameter bindings and encoder mappings. Composer has a Starter anatomy inspector, also available as
  `composer.inspectStarter`; `project.templates` lists starters and `project.create` accepts `templateId`.
  These are independent fBox interpretations with explicit provenance, not upstream engine copies or
  behaviourally equivalent firmware. SLOOP pads are a visual layout plus drum graph, not a sampler or
  sequencer. Automatic source-derived starter extraction remains future work; originals can still be
  acquired/analyzed in Hub/Anatomy and reused with the existing Composer tools.
  Evidence: all four graphs compile and screens render; UI create/inspect/edit/save/reopen passes in
  `system/tests/results/e2e-results-41-.json`; Composer/MCP suite 57/57 in
  `system/tests/results/handoff-starters-mcp-unit.json`.
- **Release checks:** whole-repo type-check passes. Changelog, customer guide, generated API/MCP docs
  updated. The release changelog gate now accepts real added working-tree entries before a commit
  (whitespace-only edits and deletions do not count). No commits or pushes were made in this pass.
- **Portable build:** new `system/distribution/artifacts/fbox.exe` built and passes the real MCP pipe
  test. Root `fbox.exe` has been replaced and its checksum matches the tested artifact. The old app
  closed normally after the operator confirmed it could be closed. Build checksum/status:
  `system/tests/results/handoff-build.json` (`rootUpdated: true`).
- **Next:** OP-19 docs hook/conventions, OP-21 styles/assimilation and the feature-index defect, then
  OP-22 mesh instruments. Remaining hardware/platform blockers in earlier sections still apply.

For this terminal, `ELECTRON_RUN_AS_NODE=1` is inherited: clear it before Playwright/Electron launches.
The MCP launcher clears it for its child automatically. Installed pnpm dependencies required execution
outside the restricted sandbox; pnpm itself was not on PATH, so the local Node CLI entry points were used.

## 10. Original-source templates (2026-12-02)

The operator clarified OP-20: startup templates must use h1, Skiff, Felucca, CHOPPAH, LOAF BREAKER
and JIANT FM originals. All six now ship as offline readable source snapshots with exact upstream
revisions and licence notices. h1 base and Felucca engines/BSP are included at pinned revisions.
Each creation copies files into the project's `upstream/`; Composer opens a source browser/editor.
Save checks the last-read hash and backs up the prior text. Analyse & dissect indexes the working copy
for Anatomy and Composer. `project.source.list/read/write/analyze` expose the same flow to tools.
The source editor explicitly distinguishes these workspaces from a full upstream firmware rebuild:
omitted binary/media assets and external dependencies are documented in SOURCE-TEMPLATE.md.

Evidence: `system/tests/results/e2e-results-42-.json` covers all six originals, source edits,
conflict/traversal rejection, save/reopen, static analysis and UI editing. Snapshot generation:
`node system/scripts/gen-firmware-starters.mjs` (needs the six checkouts in vendor/upstream).
Bundled resource snapshots make normal builds independent of those checkouts.
No upstream scripts or hardware flash commands were executed.

Release completed: root `fbox.exe` replaced with the portable build; checksum matches the artifact.
Whole-repo typecheck, native starter regression, all six original-source flows and packaged MCP smoke
passed. Final release record: `system/tests/results/source-starters-build.json`. Fast (`store`) packaging
was used for this release; the executable is larger than the normally compressed build.
No commit or push was made. OP-19/21/22 and physical-device verification remain separate follow-ups.

## 11. Bodhi, link templates, demo and dissection (2026-12-02)

- Added Bodhi with pinned base/BSP readable source, for seven bundled originals. Link import accepts
  GitHub/Firmware Hub URLs, retains a reusable personal source snapshot and derives a bounded safe doc
  style. Source-aware document generation includes upstream manual text and current analysis inventory.
- Welcome/New Project offers a studio demo with playable DSP, two screens, controls, flow and motion.
  The title-bar request target picker saves contextual requests locally or starts the configured agent.
- Creating/opening source templates prepares editable recovered screens, instruments and controls;
  preparation is idempotent to preserve edits. Composer exposes a searchable source inventory and recovery
  coverage. All discovered routines are accounted for as converted or source-only, but discovery is NOT
  proof of exhaustive runtime UI recovery. Custom DSP and computed geometry can remain source-only.
- Project Twin now updates layouts from project edits, follows selected screens, and recompiles on DSP
  or control-map edits. Original releases boot through a separate action and do NOT incorporate edits;
  upstream rebuilds and full equivalence remain unimplemented. Bodhi's actual binary boot/power cycle
  passed without flashing hardware.
- Validation: whole-repo typecheck; 67 starter/Twin/docs unit tests; seven-source edit/analysis regression;
  link/style/docs UI flow; demo live-edit/request flow; all-seven dissection/idempotence flow; Bodhi binary
  boot. Evidence in `system/tests/results/e2e-results-42-.json` through `e2e-results-45-.json`.
- Recovery counts in this snapshot: Bodhi 43 drawing routines, h1 24, Skiff 181, Felucca 101, CHOPPAH 18,
  LOAF BREAKER 14, JIANT FM 141. These are editable routine reconstructions, not verified full pages.
  Skiff/Felucca/JIANT also recover 16/16/14 source instruments; other engines remain in source inventory.
- Packaging status and checksum: `system/tests/results/demo-templates-build.json` (created at release).
  No commits or pushes; OP-22 mesh import and physical-device validation remain follow-ups.

Release built and packaged UI/MCP checks passed (331 exposed MCP tools). Portable artifact is
`system/distribution/artifacts/fbox.exe`. Root replacement completed after the user closed the old app.
`place-exe.mjs` succeeded, both executable hashes match the tested release, and
`demo-templates-build.json` records `rootUpdated: true`. The user authorized closing/reopening the app
as needed for fixes. SHA-256 of the tested new artifact:
`8a7b9c5391592fe3451ec6bb1b17d6b9789d39fdb2b89023cd39a22472dc6a46`.

## 12. Original firmware startup correction (2026-12-02)

The operator's Bodhi screenshot exposed the wrong default: recovered routine previews were running instead
of the original firmware. Source-template create/open now stops the old Twin and boots the upstream release,
switches to Screens and activates the Twin after the workspace loads. Download failures are surfaced; no
silent fallback to partial reconstruction. Twin has an Original firmware source option and Run firmware
button, and labels source-project simulation as Recovered layouts (partial preview). Source selection now
follows external boot actions. Native demo preview is unchanged. Original binaries still require rebuilding
to incorporate edits; source recovery is not a full native DSP translation.

Typecheck, seven-source regression and link/docs regression passed. Updated test 45 uses the real UI to
create Bodhi, observe automatic binary boot, switch preview/original, power-cycle and reopen from Recent.
Portable release installed with matching root/artifact hashes; old app closed normally and new app launched.
Latest release record: `system/tests/results/template-autoboot-build.json` (supersedes the prior build record).
Desktop UI helpers failed to initialize (missing Node kernel); the user's project was not reopened through
desktop automation. Reopen Bodhi custom from Recent to run the new automatic firmware boot flow.

## 16. Temporary projects, delete controls and portable resource lifetime (2026-12-02)

Latest UI addition: application volume starts at 5% per launch and routes Twin playback plus DSP
auditions through one output gain bus. The upper-right slider is available on Welcome as well as all
project workspaces; recordings and hardware volume are independent. Firmware map now adapts to a
wide/shallow bottom dock with horizontal observed-input, handler-candidate, function-explanation and
connection columns, shared pinning, and a full-inspector switch. These are inferred source relationships,
not a runtime trace.

Continuation adds nested screen/group/widget/component/binding navigation and separates recovered routine
studies from declared source pages. Bodhi now has eight named study pages and five confirmed named sound
modules, plus explicitly unverified candidates. Its animation/dynamic values remain source-only; these
layouts do not reproduce the native renderer. Generic static recovery is not exhaustive. The operator chose
to expose candidates with evidence and confidence. Presentation upgrades preserve prior source-study edits.

Source instruments can export dependency-bearing .fm1instrument packages, import with isolated module
roots, and prepare an exact source entry point in Composer. Copy/adapters actions expose the existing
dependency/control planner. Full source snapshots preserve available licences and sibling code rather
than claiming a minimal closure. External dependencies and cross-runtime adaptations still require build
verification. The live cross-project test recovered eight pages, selected a nested label, exported/imported
MonkSynth source and obtained an adaptable integration plan in a different empty project.

Validation: 22 Twin/control tests, 11 archive/presentation tests and 16 Anatomy service tests passed.
Live tests 49 (bottom map), 50 (5% volume, audition and mute) and 51 (nested inventory/package reuse) passed
in the development build. Overflowing horizontal tab groups now translate mouse-wheel motion into
scrolling while retaining selection, including screen and Dockview rows. Release verification and
executable checksum are recorded in system/tests/results/volume-map-inventory-build.json.

New/template/import/duplicate projects use scratch directories until explicit Save; autosave never adds
them to the workspace or Recent. Save retains edited files and undo history. Recent/workspace rows have
an X with Delete/Cancel confirmation and use the OS Recycle Bin, with direct-workspace and link checks.
Welcome hides project toolbar/title/tabs/Commands; File/New remains available and unnamed blank projects
default to Untitled. Missing/corrupt optional catalogues do not block blank or bundled template creation.
The observed missing Bodhi snapshot was caused by shared portable extraction cleanup: a second wrapper
removed the first instance's resource files. Per-launch extraction fixes that lifetime collision.
Scratch checkpoints are retained in OS temporary storage, not listed as saved projects. No automatic
recovery browser or permanent scratch cleanup policy is introduced. Release validation is recorded in
system/tests/results/project-lifecycle-build.json.

User chose original firmware playback plus an input-follow map with pinning. Source templates now open
Twin/map side by side before analysis completes. Preparation runs independently of original boot, preserves
concurrent boot metadata, and cancels on renderer-driven project switches. Live input is observed; handler
selection is mapped/name-inferred and labelled, not fabricated runtime tracing. Recovered-screen browsing
does not force navigation of the binary. Full dynamic screen identification needs firmware-specific adapters.

Validation: 34 focused unit tests and typecheck pass; archive export/import/fork regressions pass. Packaged
UI tests cover draft creation, explicit saving of source edits, delete/cancel, hidden Welcome controls,
original Bodhi playback, input-follow/pinning and a fully visible device in the split view. Bodhi assembly
produced 6,811 nodes and 18,046 source connections. A second real portable/MCP process exited without
removing the running app's Bodhi snapshot (portable-resource-lifetime.json). Root executable replaced and
visible relaunch verified; see project-lifecycle-build.json for release checksum and evidence.

## 15. Documentation acquisition and portable styles (2026-12-02)

Added public manual discovery, recursive chapter/Markdown traversal and GitHub document-tree enumeration.
Downloads and GitHub imports collect docs, while repeated cached downloads reuse the report. Manual
refresh retries; an extra manual URL can seed unknown catalogues. Stored tree manifests retain parents,
failures and collection limits. HTML is converted into safe study text with original responses retained.
Cross-document search and paginated reading are available; PDF/DOCX remain external-viewer attachments.
Missing/private/JS-only pages are not claimed as recovered. Bounds and robots refusals stay explicit.

Save this style captures a manual/selected section into the persistent docs profile library. Help →
Documentation styles offers preview, design-token edits, project application and versioned JSON import /
export. docs.package.export emits a standalone browser module, styles, unrelated-product example and API
guide. It accepts current Markdown from any product; no fBox runtime or firmware schema is required.
Source style inference is approximate, with evidence and editable defaults; no executable CSS is copied.

Validation: 91 targeted tests pass. The live browser test captures, edits, applies and round-trips styles,
then exports and runs the independent viewer with unrelated calendar-product content. External generic
HTML links are excluded from discovery to prevent crawling unrelated shops. Release evidence is recorded
in system/tests/results/document-library-build.json; collection reports explicitly retain remaining gaps.

## 14. F5 and documentation requirements (2026-12-02)

F5 is bound in VS Code (`.vscode/launch.json`) and repository-backed Windows fBox. Both run
`system/scripts/rebuild-relaunch.ps1`: typecheck, changelog validation, resource/build/reference refresh,
portable packaging, normal app closure, root executable replacement and visible restart. Duplicate
requests are locked; logs are in `system/tests/results/rebuild-relaunch.log`. Save source buffers first;
projects reopen via Recent. Distributed apps without a checkout explain the missing rebuild capability.

Operator directive: every change updates changelog AND relevant docs; every new/modified function needs
a full docstring, every UI action needs tooltip/help, and generated documentation must stay synchronized.
Root `AGENTS.md` now makes this persistent. This does not claim existing documentation gaps are repaired.

Validation: the actual rebuild/relaunch script completed successfully, all four shortcut tests passed,
typecheck passed, and the new fBox window was verified. Generated API reference includes the new rebuild
function's documentation. Release evidence: `system/tests/results/f5-rebuild-build.json`.

## 13. Connected firmware map and window recovery (2026-12-02)

Source projects now have a Firmware system map button in the Project sidebar. The map includes every
scanned function, classified screen/instrument/DSP entity and resolved direct call, with source evidence,
search, kind filters, clickable neighborhoods and conflict-safe source editing. External, unresolved and
indirect calls are explicitly marked; missing includes are listed. `project.source.graph` exposes the
same model. This is static source analysis, not a complete native DSP translation or runtime trace.
Refresh from source updates the map after editing; original binaries still need an upstream rebuild.

Window startup explicitly shows the loaded renderer even if ready-to-show is missed; second-instance
activation also shows hidden windows. Tests cover both startup and hidden-window reopening, plus Bodhi
graph integrity and source navigation. Latest release evidence: `system/tests/results/system-map-build.json`.
