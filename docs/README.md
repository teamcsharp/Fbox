# fBox

**fBox** is a local desktop studio for creating, studying, playing and flashing firmware for the
**M-VAVE FM-1** synthesizer. It runs entirely on your computer: a visual screen editor, DSP/instrument editor,
screen-flow and transition editor, firmware browser (The Firmware Hub, fm1-editor.com, M-VAVE), firmware
dissection, a firmware composer that combines parts of different firmwares, a virtual FM-1 (emulator + audio +
MIDI), a real firmware build toolchain, a live hardware budget, device flashing with safety checks, and a local
AI assistant (small 4–7B models through Ollama; optional LAN inference servers such as a DGX Spark).

No account, no telemetry, no cloud fallback. MIT licence (see `system/LICENSE`); third-party parts keep their
own licences ([licenses.md](licenses.md)).

> Status: v0.1.0, release candidate. What is verified, what is partial and what is blocked is tracked in
> [requirements-traceability.md](requirements-traceability.md) and [HANDOFF.md](HANDOFF.md).

## Repository layout

```
fbox.exe     Windows portable app (build output — not in git; build it as below)
fbox.sh      Linux / macOS launcher
docs/        user guide, setup, recovery, release process, changelog, architecture, MCP reference, handoff
system/      source: pnpm monorepo (apps/desktop = Electron app, packages/* = subsystems, tests, scripts)
```

## Use it

### Windows

1. Get `fbox.exe`: build it (below), or take the one produced by `pnpm dist:win`.
2. Double-click `fbox.exe`. The first-run setup wizard detects your hardware and existing tools (Ollama,
   Blender, compilers) and asks before downloading anything.
3. Connect an FM-1 by USB to play it, record it, and flash firmware.

### Linux (x64, ARM64 / DGX Spark) and macOS

```sh
sh fbox.sh            # runs a packaged build if present, otherwise builds from source and starts it
sh fbox.sh --doctor   # shows what the launcher found
```

On Ubuntu 24.04+ the launcher may print one `sudo` command once (it makes the bundled `chrome-sandbox`
helper root-owned); fBox does not run without its security sandbox.

Full instructions: [setup.md](setup.md) · daily use: [user-guide.md](user-guide.md) · device safety:
[recovery.md](recovery.md).

## Build and deploy from source

Requirements: Node.js 22.12+ (24 recommended), pnpm 10 (`corepack enable pnpm`), Git. Optional: Rust (only
to rebuild the bundled emulator / helper), Python 3 (Blender add-on tests).

```sh
git clone <this repository> Fbox
cd Fbox/system
pnpm install
pnpm build                 # bundles resources and builds the Electron app into apps/desktop/out
pnpm test                  # unit tests (~1,800)
node scripts/e2e.mjs       # end-to-end tests on the built app (Playwright)
```

Packages:

| Target | Command (from `system/`) | Output (`system/distribution/artifacts/`) |
|---|---|---|
| Windows x64 portable + installer | `pnpm dist:win` | `fbox.exe` (also copied to the repo root), `fBox-Setup-<version>-x64.exe` |
| Linux ARM64 | `pnpm build && pnpm --filter @fm1box/desktop exec electron-builder --linux tar.gz --arm64` | `fBox-<version>-linux-arm64.tar.gz` |
| Linux x64 | same with `--x64` | `fBox-<version>-linux-x64.tar.gz` |
| Customer zip | in the app: **File → Export customer copy…** | a clean zip with app, launcher, docs, licences |

Run `fbox --self-test=report.json` on any machine for a headless diagnostic, and
`sh system/scripts/spark-acceptance.sh <ssh-host>` to test a Linux ARM64 build on a remote machine.
The release checklist is in [release.md](release.md).

Not in the repository (downloaded or provided at setup, never committed): AI models, the JieLi vendor compiler
(licence unknown — downloaded from the vendor with your consent), firmware packages, device backups.

## Using fBox from other tools (MCP)

`fbox --mcp` will serve fBox's tools to MCP clients over stdio (work in progress — see HANDOFF §8). The generated
glossary and tool reference: [mcp-reference.md](mcp-reference.md).

## Contributing / continuing development

Read [HANDOFF.md](HANDOFF.md) first, then [backlog.md](backlog.md), [architecture.md](architecture.md) and
[requirements-traceability.md](requirements-traceability.md). Every commit updates [changelog.md](changelog.md)
(`node system/scripts/changelog.mjs add "area: …"`) and keeps the docs current.
