# Firmware build feasibility: what builds where, under which licence

Status: measured on 2026-12-01 on the development machine (Windows 11 Pro x64, Node 24). Owner: `@fm1box/sdk`.
Every claim below points at an evidence file in `system/tests/results/` or at an upstream `file:line`. Nothing was
flashed to a physical FM-1: "boots" always means **boots in the instruction-level emulator**
(`system/packages/twin/assets/fm1_web.wasm`). Target code never ran on the host CPU.

| Evidence file | What it proves |
| --- | --- |
| `system/tests/results/build-toolchains.json` | Both approved toolchains provisioned and verified file by file |
| `system/tests/results/build-reference.json` | Gate G2: three upstream firmwares built from pinned source, reproducible, booted |
| `system/tests/results/build-template.json` | FM1box template project (src/app.c) through the FM1box pipeline |
| `system/tests/results/build-project.json` | A designed FM1box project (screens + transition + DSP instrument) end to end |
| `system/tests/results/screenshots/build-*.bmp` | LCD of each build in the emulator |

## 1. Summary

- **Windows x64: PROVEN.** The JieLi pi32v2 toolchain 2.5.3 (clang 4.0.1) builds all three upstream candidates and
  FM1box projects. Every build is byte-for-byte reproducible from a clean tree. The Dinghy 0.6.1 package is
  **byte-identical to the upstream release**. Every package boots in the emulator.
- **Target platform for FM1box projects: `hugelton/felucca-bsp` (MPL-2.0) + the FM1box adapter.** It is proven to
  build and boot. The application's licence stays free, no closed library is linked, and the app slot has room
  (581,564 bytes, against the official app's 453,921-byte limit, which its own app fills to within 345 bytes).
- **A designed FM1box project works end to end.** The test project has two screens with widgets, a slide transition
  and the FM Bell instrument. Its LCD in the emulator equals the TypeScript rasterizer pixel for pixel on both
  screens. A MIDI note sounds, and HOME runs the transition.
- **Linux x64, Linux ARM64 and macOS: NOT PROVEN.** No build was run on those hosts. The options and the exact
  operator actions are in section 8.

## 2. Toolchains (deliverable 1)

| Id | Version | Obtained from | Verification | Identity (sha256 over the verified files) | Redistributable |
| --- | --- | --- | --- | --- | --- |
| `jieli-pi32v2-2.5.3` | 2.5.3 (PI32v2 clang 4.0.1 r3, GNU ld `pi32v2-ld`) | `https://jl-update.oss-cn-shenzhen.aliyuncs.com/2.5.3.exe` (52,860,672 B, sha256 `399bd518…c5a5e`), URL from `m-vave/fm1_open` README.md:40 | 22/22 files match `sdk/manifest.json:73-100` (`external_toolchain.files`), the contract `sdk/Build.ps1:304-314` enforces | `402c2923cb4575a10e27ed556c4bbba0eb52492fd6d508b773040b42f54b1605` | **No** (terms unknown) |
| `zig-0.17.1` | 0.17.1 (host C compiler) | `https://ziglang.org/download/0.17.1/zig-x86_64-windows-0.17.1.zip` | archive sha256 `b03f477a…9562e` = `ziglang.org/download/index.json` | `25bc4fdb…5ac044` | Yes (MIT) |
| `ac79-pack-1.2.1` | AC79NN_SDK_V1.2.1_2023-12-13 (`uboot.boot`, `cfg_tool.bin`, `eq_cfg_hw.bin`) | harvested from the Dinghy 0.6.1 release package, no download | 3/3 sha256 equal the upstream pin (`zvenson/dinghy` tools/build.py:51-55; `charlesvestal/fm1-base` tools/toolchain.lock) | `a0fc69cd…f5944` | Yes (Apache-2.0) |

How the JieLi toolchain was installed: the vendor's signed installer (Authenticode "ZhuHai JieLi Technology
Co.,Ltd") refuses a silent install without Code::Blocks and hard-codes `C:/JL`. FM1box therefore unpacks the Inno
Setup payload in-process (`packages/sdk/src/innosetup.ts`, `lzma.ts`) **without running it**. It checks every
per-file SHA-1 stored in the installer, then the 22-file sha256 contract of the official SDK. The download is
resumable. The toolchain lives in `system/.cache/toolchains/` (git-ignored) and is never committed, bundled or
redistributed. Status values: `found | missing | hash-mismatch | unsupported-host`, each with a remediation
(`toolchain.status`).

## 3. Gate G2: reference firmware builds on Windows x64

All three were built from a copy under `system/.cache/build/<name>@<commit>/`, never in `vendor/`. They were driven
from TypeScript with an explicit, logged command list (`build-reference.json` → `builds.<name>.commands`).

| Candidate | Source (pinned) | Upstream recipe replicated | Package sha256 | Clean rebuild | Upstream release | Emulator |
| --- | --- | --- | --- | --- | --- | --- |
| **Dinghy 0.6.1** (preferred) | `zvenson/dinghy@14cda7a85d867d9fce7fdc1359b811866cad360e` | tools/build.py:46 (CFLAGS), :84-85 (`clang -target pi32v2`), :139-145 (loader), :169-190 (app compile + link, `firmware/app.ld`), :193-216 (image), :116-133 (loader LZ4 wrap), tools/fm1pkg_make.py:132-217 (package) | `3850a141d3d7d21c360dc763c0da1dff1fd4f46d3b03d737e86386799872d81c` (612,256 B) | identical | **byte-identical** to `vendor/hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc` (app 63,968 B and loader 9,100 B both identical) | boots; LCD 9,944 lit pixels; MIDI note 60 → rms 0.0748 at 261.62 Hz (expected 261.63); `screenshots/build-dinghy.bmp` |
| felucca-bsp `hwtest` | `hugelton/felucca-bsp@1469240242ff4bd7a5d8b0fe4ea910cb3c894daa` | examples/hwtest/build.sh:14-21 (units, flags); loader from fm1-base tools/build.py:928-945; package tools/fm1pkg.py | `93965a4f6700363119086a8b49ad95e7743d33e9f36d6e925872c3eb18c042a7` | identical | no release exists | boots; LCD 37,252 lit pixels, 8 colours; no audio (the hardware test image plays none on MIDI) |
| Official FM1 Open app | `m-vave/fm1_open@4c7496daac04a95ff10d1afdcc8f9ead2dbabc41` | sdk/Build.ps1:358-363 (flags), :373-386 (per-file options, compile), :392-413 (identity unit, linker script), :414-428 (LTO link with `libfm1_engine.a`), :239-243 (image), sdk/Package.cs:73-154 (package) | `380ec5c38c0aa143aa4dc6c6f12e87c771a3916812c0eb1ff0875e3a1d8f7c4c` (492,084 B) | identical | no release of this app build exists | boots; LCD 11,345 lit pixels, 14 colours; MIDI note 60 → rms 0.0734 (FM timbre: the zero-crossing estimate is not the fundamental) |

`build-reference.json` records the ELF and map of every build, with section sizes, sha256 of each object, ELF, map
and image, plus toolchain identity, commands, exit codes and timings. The Dinghy app is 63,968 B of code+data
with 64,924 B of .bss. The official app is 453,576 of 453,921 B, leaving **345 bytes**.

Deviations from upstream (all recorded per build in `meta.deviations`):

- `-MD -MF <obj>.d` is added to every compile. It is dependency tracking only.
- `-Map=` is added to every link.
- Section bytes are read from the ELF instead of `objcopy -O binary`.
- Packers are TypeScript ports. Package.cs is MIT. For felucca-bsp the MPL-2.0 `fm1pkg.py` is used, which writes
  Dinghy's layout identically.
- Upstream lint and disassembly checks are not run.

**Recorded failure (felucca-bsp `hwtest`, exact upstream script).**

- Command: `pi32v2-ld -T examples/hwtest/app.ld crt0.o vec.o isr.o hwtest.o` (build.sh:22, no `--gc-sections`).
- Expected: an ELF. Actual: `isr.o: (.text.isr_spi1+0x4): relocation truncated to fit: R_PI32V2_LONG_JUMP_23M2
  against undefined symbol 'fm1_spi1_irq'`.
- Cause: chip/fm1_isr.S:21-22 calls the weak symbol `fm1_spi1_irq`, which is "linked only where used". Without
  `--gc-sections` the call to an undefined weak symbol (address 0) is out of range.
- Fix: link as fm1-base does (`--gc-sections -e _start`, tools/build.py:445,1551). That is the recorded build.

## 4. FM1box project builds (deliverable 4)

The pipeline is `buildProject()` (`packages/sdk/src/node/project-build.ts`) and the `build.run` tool:

1. **Generate**: tables. For a designed project it also runs `@fm1box/canvas` `emitScreenC`, `@fm1box/motion`
   `emitFlowC`, `@fm1box/instruments` `emitProjectGraphC`, and the SDK's own bindings (flow state → screen, panel →
   flow control).
2. Compile, link, map, cut the image, package.
3. Write the manifest (`build/build-manifest.json`).

Caching and diagnostics:

- The cache is content-addressed and keyed by the source bytes, every dependency from the `-MD` file, the flags and
  the toolchain identity. Steps are cancellable and logged.
- clang/ld output becomes structured diagnostics: `file:line:col`, severity, code and hint.

| | Template project (`build-template.json`) | Designed project (`build-project.json`) |
| --- | --- | --- |
| Contents | `src/app.c` (6-voice sine, keyboard UI) | 2 screens / 9 widgets (rect, text, knob, fader bound to `g1.volume`, ellipse), slide transitions on HOME, FM Bell (8 voices, 8 nodes) |
| First build | 8 compiles + 2 links, package `dd8ab9f5…a6f` | 16 compiles + 2 links, package `51c77301…eb78` (616,816 B; app 39,948 of 581,564 B) |
| No-op rebuild | **0 compiles, 0 links** | **0 compiles, 0 links** |
| Header touched | only `extra.c` (its dependent) recompiled | only `extra.c` recompiled |
| Design edit (one screen text) | n/a | only `fm1box_screens.c` recompiled; reverting it is a cache hit with the original package hash |
| Clean rebuild, no cache | identical package | identical package |
| Deliberate errors | compile error → `src/app.c:76:23 undeclared-identifier` with hint; link error → `undefined-symbol` naming `fm1box_missing`; both fixed and rebuilt | compile error → `src/extra.c:3:12 undeclared-identifier` (`packages/sdk/src/node.test.ts`) |
| Emulator | boots; note 60 → 261.63 Hz; key C4 → 261.62 Hz | boot frame = TS rasterizer of "Main" (57,600/57,600 px); after HOME = TS render of "Detail" (57,600/57,600 px); mid-transition frame is a mix (58% / 35%); note 60 → rms 0.075 |
| Measured budget | — | app 39,948 B; static RAM 33,444 B (bss 22,160); per category and top symbols → `budget.recordBuild` |

Platform glue for designed projects:

- `packages/sdk/native/fm1box_main.c` (MIT) implements `fm1box_app.h` over the generated code. It queues events from
  the main loop to the audio interrupt, so the DSP graph is only touched there.
- `fm1box_hal_fm1.c` (MPL-2.0) is the felucca-bsp adapter.
- `fm1box_rt.c` provides the 64-bit division helpers the platform lacks.
- `native/include/{math,string}.h` are freestanding shims, so the official SDK's GPL-with-exception libc headers are
  not used.
- DSP units are compiled with hardware float and strict float semantics, as the official build does:
  `-mcpu=r3 -mfprev1 -ffp-contract=off -fwrapv -fno-fast-math` (`fm1_open` Build.ps1:358,380). Only the audio
  interrupt runs float code.

## 5. Target choice

Choice: **felucca-bsp + FM1box adapter**.

| Criterion | felucca-bsp + FM1box adapter (chosen) | Felucca / SLOOP / Dinghy base | Official FM1 Open app |
| --- | --- | --- | --- |
| Builds here | yes (hwtest, template, designed project) | yes (Dinghy, byte-identical to release) | yes |
| Boots in emulator | yes, with audio and pixel-exact screens | yes | yes |
| App space | 581,564 B slot | 581,564 B slot | 453,921 B limit, 345 B free in the stock app |
| Closed code linked | none | none | `libfm1_engine.a` (proprietary, FM1 devices only) |
| Custom DSP | full control of the audio interrupt | full control | `"sealed_audio_api": true` (`sdk/synth.json:5`): whether an app may replace `fm1_engine_render` is unknown |
| Licence of the result | see section 6, row A (application licence free) | GPL-3.0-only for the whole firmware | GPL-3.0 app + proprietary engine |

Not chosen as base: `charlesvestal/fm1-base`. It is MPL-2.0 too, and felucca-bsp is the hardware layer it builds on.
Its update-loader recipe is used (cited above).

## 6. Licence matrix (consequence of each target)

| Target | Licence of the built firmware | What the user must do to distribute it | What FM1box may ship |
| --- | --- | --- | --- |
| **A. felucca-bsp + FM1box adapter** (FM1box default) | Platform files (`chip/`, `boards/fm1/`, `loader/`) and the adapter `fm1box_hal_fm1.c` / `fm1box_fm1.ld`: **MPL-2.0** (file-level). FM1box glue, runtime and generated code (`fm1box_main.c`, `fm1box_rt.c`, `fm1box_app.h`, `build/gen/*`): FM1box's own files, marked MIT. User code under `src/`: any licence. The package also holds three **Apache-2.0** JieLi AC79 files. | Provide the source of the MPL files, including changes to them; keep MPL notices; include the Apache-2.0 licence and notices for the three AC79 files. No obligation on the application's own files. | The platform tree (with LICENSE), the adapter and the packaging files. **Not** the JieLi toolchain. |
| B. `charlesvestal/fm1-base` template | MPL-2.0 file by file; own files any licence | same as A | same as A |
| C. Felucca / SLOOP / Dinghy base or components | **GPL-3.0-only** for the whole firmware; SLOOP/Felucca assets "all rights reserved" with a GPL §7 exception | Offer the complete corresponding source under GPL-3.0; do not reuse SLOOP assets | sources only as GPL; assets must not be extracted (`docs/licenses.md` §3) |
| D. Official FM1 Open app | App **GPL-3.0-only with M-VAVE's linking exception**; `libfm1_engine.a` proprietary: linkable and redistributable in binary **only for M-VAVE FM1 devices**, with `THIRD_PARTY.md` | Provide the app source and build scripts (Build.ps1:281-287 enforces a source URL for distribution builds); ship THIRD_PARTY.md | the engine binary for FM1 devices only, with notices |
| Any target: JieLi toolchain | Licence text **unknown** (installer carries none) | n/a | **never** bundled or redistributed: downloaded on the user's machine with consent, or pointed at with `toolchain.setPath` |

The FM1box project's own licence has not been chosen by the operator (`docs/licenses.md` §5). The MIT marking of the
SDK's native sources follows the existing `fm1box_app.h` / template header and must be confirmed with that decision.

## 7. Reproducibility

- Every build here gave the same bytes on a second clean build: Dinghy, hwtest, FM1 Open, template, designed
  project. The designed project was also rebuilt from an empty object cache.
- Dinghy 0.6.1 matches the published release package exactly. This proves the whole chain (toolchain, flags, link,
  image cut, loader LZ4 wrap, flash layout, `.fwsc` container) reproduces upstream output.
- Pinned inputs:
  - Toolchain identity hash (section 2).
  - Source commits.
  - felucca-bsp tree digest `c04bb2ae…62a4`. Another revision is refused (`FELUCCA_BSP_DIGEST`).
  - The generators are deterministic: the same project gives the same `build/gen/*` bytes (`project.test.ts`).
- Not established: cross-host reproducibility (no second host available).

## 8. Hosts

| Host | Status | Path |
| --- | --- | --- |
| **Windows x64** | **PROVEN** (this report) | JieLi Windows toolchain 2.5.3, verified against the official SDK manifest |
| Windows ARM64 | not tested | Windows 11 on ARM runs x64 binaries through its emulator; the same toolchain should work. Unverified. |
| Linux x64 | not tested | (1) JieLi's Linux toolchain, pinned by the community (`jieli-linux-toolchains-20250324.1.tar.xz` sha256 `f686586b…a8225958`; `20260730.1` sha256 `a1545cdd…fc7647bd`; `hardware-and-toolchain.md` §4.6). The same plans apply: they invoke `clang`/`pi32v2-ld` by argument array. (2) The Windows toolchain under Wine: not evaluated. |
| Linux ARM64 | not tested; **no JieLi toolchain exists** | (1) Open `pi32v2-llvm` 23.1.6-2 (Apache-2.0 WITH LLVM-exception; native linux-arm64 build; "experimental"). Its output will differ in bytes, so it must be validated in the emulator and is not covered by the reproducibility claims above. (2) The Linux x64 JieLi toolchain under x86-64 user-mode emulation (qemu-user / box64): unverified. (3) An authenticated remote build worker on a Windows x64 or Linux x64 machine. |
| macOS (arm64 / x64) | not tested | The same three options: `pi32v2-llvm` (macos-arm64 archive exists), a `linux/amd64` container, or a remote build worker |

Remote build worker design (not implemented):

- The build plan is already pure data: explicit argument arrays, relative paths, a content-addressed cache. A worker
  can run the same plan.
- The worker needs the sources, generated files and plan, and returns objects, ELF, map and package plus the
  manifest.
- FM1box re-verifies the package (codec CRCs, flash map) and the toolchain identity the worker reports.
- Per `architecture.md` §4 it must be loopback- or LAN-only with a token. That requires a decision on the LAN
  service and its authentication.

## 9. BLOCKED and the exact operator action

| Item | Why blocked | Operator action that resolves it |
| --- | --- | --- |
| Builds on Linux x64 | no Linux x64 machine; the Linux toolchain download was not part of the approval | Approve downloading the JieLi Linux toolchain `20260730.1` (sha256 `a1545cdd…fc7647bd`) on a Linux x64 machine. Then run `pnpm exec jiti packages/sdk/src/cli.ts reference dinghy` there and compare the package hash with `3850a141…d81c`. |
| Builds on Linux ARM64 / macOS | no JieLi toolchain for these hosts | Choose one: (a) approve downloading `pi32v2-llvm` 23.1.6-2 (the hash is pinned at first download) for evaluation in the emulator; (b) approve x86-64 emulation of the Linux toolchain; (c) approve a LAN build-worker service with token authentication. |
| Bundling the JieLi toolchain | licence terms unknown | Obtain the toolchain's licence terms from JieLi or M-VAVE (`docs/licenses.md` §5). Until then it is downloaded on the user's machine only. |
| Running any of these builds on the physical FM-1 | instructed not to touch the attached device | Approve a backup → deploy → verify → restore session through the bridge (`device.*` tools) with `build-project.json`'s package `51c77301…eb78`. |
| FM1box licence of the SDK native sources | operator has not chosen the project licence | Choose the FM1box licence (`docs/licenses.md` §5); the MIT markings in `packages/sdk/native/` follow it. |
| Live widget bindings on the device | the screen emitter exports binding references as strings only (change request below) | none from the operator: engineering change request to canvas / instruments |

## 10. Change requests for other packages

- **@fm1box/canvas** (`native/fm1box_gfx.c`, `src/emitc.ts`):
  1. Avoid `int64_t` division (`fm1box_gfx.c:85`, `:95`, `:396`). On pi32v2 it becomes a call to `__divdi3`,
     which the platform does not provide. The SDK links its own `fm1box_rt.c` as a stopgap; 32-bit or
     reciprocal-multiply code would be faster.
  2. Emit a resolved binding table per slot: source enum + numeric index, e.g. the graph parameter index for
     `param:<graph>.<param>`, the CC number for `midi:cc:N`. Firmware glue can then feed live values instead of 0.
  3. Add an SPDX licence header to `native/fm1box_gfx.[ch]`.
  4. Update the STATUS note: pixel output on the target is now verified equal to the TypeScript rasterizer for two
     screens in the emulator (`build-project.json` → `emulator.pixels`).
- **@fm1box/motion** (`native/fm1box_flow.[ch]`): add an SPDX header. Update STATUS: built with the device toolchain
  and run in the emulator. The transition composites (mid frame differs from both screens; settled frame
  pixel-exact). Timing is not measured.
- **@fm1box/instruments** (`src/emit-c.ts`):
  1. `fm1box_graph.h` defines `FM1BOX_BLOCK_FRAMES 128`, which conflicts with the platform's `128u`. Guard it with
     `#ifndef` or rename it to `FM1BOX_GRAPH_BLOCK_FRAMES`.
  2. Generated C includes `<math.h>`/`<string.h>` and calls `fabsf`/`floorf`, but the target has no C library.
     Prefer `__builtin_*` or own helpers. The SDK supplies freestanding shims today.
  3. Add integer entry points for events that take floats today: `fm1box_pitch_bend_14(int)`, and parameter set
     with an int Q16 value. Code compiled without hardware float can then forward them.
  4. Add a lookup from `"<graph>.<param>"` to the parameter index (see canvas 2).
  5. Add an SPDX header.
  6. Update the `verification` string: built with JieLi clang 4.0.1 `-mcpu=r3 -mfprev1 -ffp-contract=off` and
     audible in the emulator (not sample-compared with the host).
- **@fm1box/bridge**: `src/romhelper/client.ts:105` fails `tsc` (TS2554, expected 2 arguments). It blocks the
  workspace type check.
- **apps/desktop (PM)**: for packaged builds, copy these into the resources directory:
  - `packages/sdk/native/**` → `resources/sdk/native`
  - `packages/canvas/native/**` → `resources/canvas/native`
  - the pinned felucca-bsp tree (`chip/`, `boards/fm1/`, `loader/` + LICENSE) → `resources/platforms/felucca-bsp`

  `registerSdkTools` / `locatePlatform` already look there.
