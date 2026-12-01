# FM1box architecture

Status: living document. It is also the standing brief for every engineering agent — read it before
writing code. Requirement IDs are in [requirements-traceability.md](requirements-traceability.md);
task state is in [backlog.md](backlog.md).

## 1. Shape of the product

FM1box is one Electron desktop application (`fbox.exe` at the repository root on Windows) that contains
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

## 5. Evidence rules for engineers

- Never present inferred or unknown data as verified. Carry `confidence` through to the UI.
- Never claim emulation fidelity, portability, build success or flashing success without a test artifact.
- A capability that cannot be implemented must fail loudly with an actionable error naming the blocker;
  record it in the backlog as BLOCKED with what resolves it. No silent fallbacks, no mock data in
  shipping code paths.
- Tests live beside code (`*.test.ts`, vitest, node environment). Keep them deterministic and offline;
  tests needing a live service must skip with an explicit reason when it is unavailable.
