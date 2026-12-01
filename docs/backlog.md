# FM1box — persistent backlog and checkpoint state

Authoritative spec: [FM1box_PM_Implementation_Mandate.md](FM1box_PM_Implementation_Mandate.md).
Traceability: [requirements-traceability.md](requirements-traceability.md).
This file is the PM's checkpoint: update it whenever a task changes state. Status values: TODO / DOING / DONE / BLOCKED.

## Operator directives received after the mandate (binding)

| ID | Date | Directive |
|---|---|---|
| OP-1 | 2026-12-01 | The project root contains a single executable `fbox.exe`. |
| OP-2 | 2026-12-01 | Everything else lives in a folder under `system/` or `docs/`. |
| OP-3 | 2026-12-01 | Pull and fully dissect the official FM-1 firmware; examine and modify every version. |
| OP-4 | 2026-12-01 | Pull, emulate, modify, expand, amalgamate and interface with every firmware item listed on https://fm1-editor.com/firmware/ , https://www.m-vave.com/download and https://thefirmwarehub.com/ . |
| OP-5 | 2026-12-01 | In-app: use and emulate each firmware; view, read, examine, export and compare documentation across each project. |
| OP-6 | 2026-12-01 | A popup ("firmware workbench" dialog) for dealing with and interfacing with each type of firmware. |

## Repository layout

```
fbox.exe            portable single-file build (build output, git-ignored)
docs/               spec, backlog, traceability, architecture, discovery, reports
system/             pnpm monorepo
  apps/desktop      Electron app (main / preload / renderer)
  packages/*        project-model editor agent runtime tools instruments canvas motion
                    hub anatomy composer twin budget sdk bridge
  tests/            cross-package + e2e tests, machine-readable results in tests/results
  distribution/     packaging config and artifacts (artifacts/ git-ignored)
  scripts/          build helpers
  vendor/           pinned upstream clones and downloaded firmware (git-ignored, untrusted)
```

## Development environment (measured 2026-12-01)

Windows 11 Pro 22621, i9-10900X (20 threads), 63.7 GB RAM, RTX 3070 8 GB, Node 24.14.1, pnpm 10.33.3,
Rust 1.95 (+wasm32-unknown-unknown), Python 3.12.5, Docker 27.4, MSVC BuildTools 2019/2022, Blender 3.5 + 4.0,
Ollama installed (no local models at start). No Ghidra, no Java, no gcc/cmake/clang. No FM-1 and no MIDI
controller attached. LAN: `lilspark` 10.89.1.246 (Ollama on :11434), `lilspark2` 10.89.1.20 (no inference
service on 11434/8000/8001/8080/1234/5000/9000/3000 at probe time).

## Gates

| Gate | Status | Notes |
|---|---|---|
| G0 Discovery | DOING | 5 discovery agents: hardware/toolchain, upstream inventory, Firmware Hub, fm1-editor + m-vave sources, models/providers. Outputs in docs/discovery/. |
| G1 Desktop foundation | DOING | Skeleton builds; portable `fbox.exe` packaging proven (102 MB). |
| G2 Reference firmware | TODO | |
| G3 Visual studio | TODO | |
| G4 Firmware lab | TODO | |
| G5 Composition | TODO | |
| G6 Hardware | TODO | No device attached: hardware-in-loop steps will be BLOCKED until operator connects an FM-1. |
| G7 Distribution | TODO | |
| G8 Release | TODO | |

## Task log

| ID | Task | Owner | Status | Evidence |
|---|---|---|---|---|
| T-001 | git init, system/ monorepo skeleton, pnpm workspace | PM | DONE | system/package.json |
| T-002 | Clone 13 upstream candidates (all exist) | PM | DONE | vendor/upstream (to move to system/vendor) |
| T-003 | Electron skeleton builds + portable packaging proof | PM | DONE | system/distribution/artifacts/fbox.exe |
| T-004 | Discovery: hardware + toolchain | agent | DOING | docs/discovery/hardware-and-toolchain.md |
| T-005 | Discovery: upstream inventory + SDK API | agent | DOING | docs/discovery/upstream-inventory.md |
| T-006 | Discovery: Firmware Hub | agent | DOING | docs/discovery/firmware-hub.md |
| T-007 | Discovery: models + providers | agent | DOING | docs/discovery/models-and-providers.md |
| T-008 | Discovery: fm1-editor.com + m-vave.com sources | agent | DOING | docs/discovery/firmware-sources.md |
| T-009 | Keystone contracts: project-model, tool registry | PM | DOING | |
| T-010 | Move vendor/ under system/vendor after discovery agents finish | PM | TODO | |
