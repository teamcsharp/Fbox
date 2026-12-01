# fBox — PM handoff (2026-12-01)

Written for: the next project manager (human or agent) who continues fBox from this point.
Read in this order: this file → [backlog.md](backlog.md) (directives OP-1…OP-13, operator decisions, task log,
blockers) → [architecture.md](architecture.md) (binding engineering rules, incl. §5a changelog rule) →
[requirements-traceability.md](requirements-traceability.md) → the mandate
[fBox_PM_Implementation_Mandate.md](fBox_PM_Implementation_Mandate.md).

Last commit at handoff: `6ef4ce9` on `main` (local repository only; nothing has been pushed — push only with
operator authorization; no remote is configured).

## 1. Where things stand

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

### Latest operator requests (not started)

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

- **OP-22 — h1-style animated instrument pictures from Blender meshes (not started).** Goal: the operator pastes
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
