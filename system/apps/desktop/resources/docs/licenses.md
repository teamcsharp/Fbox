# Licences, provenance and redistribution audit

## Media and Big Screen integration

fBox's independent display decoder interoperates with the wire formats documented by [pfkellogg/FM-1 Big Screen](https://github.com/pfkellogg/fm1-mirror) and [konsumer/foma Big Screen](https://github.com/konsumer/foma/tree/main/bigscreen). The former desktop application is GPL-3.0; its executable and Rust application sources are not bundled into fBox. The latter protocol implementation is MIT. Upstream firmware retains its own license; screen support does not change those licenses.

Media tools and models are externally installed: ImageBoard's configured utilities, FFmpeg, yt-dlp, PyTorch/torchaudio, Demucs, librosa and soundfile. Their respective upstream licenses apply. They are not copied into the portable application executable by this integration. User media and generated stems retain their applicable rights; no upstream song/media ownership is claimed.

Status: living document (first issue 2026-12-01). Sources and line-level citations are in
[discovery/upstream-inventory.md](discovery/upstream-inventory.md),
[discovery/hardware-and-toolchain.md](discovery/hardware-and-toolchain.md) §6,
[discovery/models-and-providers.md](discovery/models-and-providers.md) and
[discovery/firmware-hub.md](discovery/firmware-hub.md). This is an engineering reading of the licence
texts, not legal advice. The machine-readable SBOM is generated at packaging time (see [release.md](release.md)).

## 1. What fBox ships

| Component | Where | Licence | Shipped in the app? | Notes |
|---|---|---|---|---|
| fBox application code | `system/apps`, `system/packages` | MIT (`system/LICENSE`) | yes | |
| Electron, Chromium, Node | runtime | MIT / BSD-style / others | yes | Electron's `LICENSES.chromium.html` ships in every build |
| npm dependencies (React, dockview, @xyflow/react, zod, zustand, fflate, minisearch, lucide-react, …) | bundled into `out/` | MIT / ISC / Apache-2.0 | yes | exact list + versions come from the lockfile → SBOM |
| `fm1-emu` emulator core (`fm1-isa`, `fm1-core`, `fm1-soc`, `fm1-web`, two panel sources) | `system/native/fm1-emu` → `packages/twin/assets/fm1_web.wasm` | MIT © 2026 Joakim Eriksson | yes, with LICENSE | vendored sources based on commit `364138f` with a local Wasm wide-arithmetic JIT patch; see `system/native/fm1-emu/UPSTREAM.md` |
| fBox DSP kernels, graphics runtime, flow runtime (C + TS) | `packages/instruments`, `canvas`, `motion` | project's own (originals) | yes | not derived from GPL firmware sources |

## 2. What fBox downloads or locates at setup (never bundled unless stated)

| Dependency | Licence / terms | Bundle offline? | Handling |
|---|---|---|---|
| Ollama | MIT | allowed | provisioned from official GitHub release assets, verified against `sha256sum.txt`; existing installs reused |
| Default model `qwen3.5:4b-q4_K_M`, fallback `qwen3:4b`, option `qwen3:8b` | Apache-2.0 (licence layer in the Ollama manifest) | allowed with licence text | pulled with consent; size and memory estimate shown first |
| Embedding model `nomic-embed-text:v1.5` | Apache-2.0 | allowed with licence text | optional |
| Other models | varies — e.g. `qwen2.5-coder:3b` is research-only; `lfm2.5:8b` restricts commercial use | **no** unless reviewed | the catalog records `redistributable` per model; restricted models are never offered for bundling |
| Zig toolchain | MIT | allowed | official ziglang.org archives verified by sha256 |
| JieLi pi32v2 toolchain 2.5.3 (clang 4.0.1) | **terms unknown** — no licence text found on the vendor page; community sources claim redistribution is forbidden (unverified) | **no** | downloaded at setup with consent from the vendor's own URL, or user-provided path; verified against the per-file hashes in M-VAVE's `sdk/manifest.json`; never committed, cached only on the user's machine |
| Ghidra | Apache-2.0 | allowed, but large | optional, user-provided or downloaded on request; needs a JDK |
| Blender | GPL (runs as a separate program) | not bundled | optional, existing installs are located |
| fBox Blender add-on (`packages/blender/addon`) | GPL-3.0-or-later (it imports `bpy`) | shipped as separate script files, run only inside Blender | communicates with fBox only through files (IR exchange directory) |

## 3. Firmware sources and what may be done with them

| Source | Licence | fBox use |
|---|---|---|
| `m-vave/fm1_open` app, SDK headers, build scripts | GPL-3.0-only with an M-VAVE linking exception | read + analyse; build unmodified or user-modified; outputs that include these sources are GPL-3.0 |
| `m-vave/fm1_open` `sdk/lib/libfm1_engine.a` (engine, RTOS, USB, Bluetooth) | proprietary binary, redistribution granted for FM-1 devices only | linked only when the user builds the official app; never redistributed by fBox; analysed as a binary |
| `m-vave/fm1_open` boot/update resources, `FM-1_015.fwsc` | Apache-2.0 (as distributed by M-VAVE) | may be cached and used as fixtures |
| Stock firmware V14/V16 from m-vave.com | no licence stated | downloaded by the user from the vendor; cached locally; never redistributed |
| `charlesvestal/fm1-base` | MPL-2.0 file-by-file ("your own files may use any licence") | preferred open platform for fBox-generated firmware; MPL files stay MPL |
| `hugelton/felucca-bsp` | MPL-2.0 | hardware layer under the same terms |
| `hugelton/Felucca-Engines` | MIT | reusable with notice |
| Felucca, SLOOP, Dinghy, FM-Stud1o, Melodee, Skiff and most Hub firmware | GPL-3.0(-only) | components extracted from them make the resulting firmware GPL-3.0; the Composer records this and blocks mixing with incompatible terms |
| SLOOP: Felucca assets | "all rights reserved" with a GPL §7 exception | assets are not extracted for reuse; flagged as a licence blocker |
| `Quixotic7/RemoteFM1` firmware + protocol | MPL-2.0 (rest GPL-3.0-only) | protocol may be implemented |
| `Quixotic7/MvaveFM1Unbricker` | MIT | recovery procedure may be ported with notice |
| `AL-255/FM-1-RE` notes | WTFPL (author's text); committed stock images carry no licence | notes used as evidence; its copies of stock images are not redistributed |
| `sbegueria/fm1-dev-wiki` (now `fm1-dev/wiki`) | CC BY-SA 4.0 text, CC0 code sketches | indexed for local documentation search with attribution; share-alike applies to redistributed excerpts |
| thefirmwarehub.com catalog | CC BY 4.0, attribution required | attribution shown in the Hub browser; fetched at most once a day; packages downloaded from the makers' releases |
| Closed-source / link-only firmware (Groove OS, Baud Girl) | proprietary | listed in the catalog as closed; binary inspection and emulation of a user-supplied package only; baudgirl.com disallows automated fetching → manual import |

## 4. Rules enforced in the product

1. Every imported item carries `Provenance {origin, url, revision, sha256, license, confidence}`; the Composer and exporter refuse to drop it.
2. A project that contains GPL-3.0 components is marked GPL-3.0; combining it with a component whose terms forbid that (proprietary binary engine, "all rights reserved" assets) is reported as a licence conflict with alternatives (independent reimplementation, omit, or build on the official SDK under M-VAVE's exception).
3. Restricted toolchains, stock firmware without a licence, device backups and models with non-redistributable terms are never written into exported project archives or installers.
4. Nothing in this table is a claim that a particular reuse is lawful in every jurisdiction; unknown terms are labelled unknown.

## 5. Open items

- JieLi toolchain licence text: still unknown (R21.3). Resolution: obtain the text from JieLi or M-VAVE.
- Seven Hub entries state no licence; they are treated as "all rights reserved" (inspect + emulate only).
- fBox itself is MIT-licensed (operator decision, 2026-12-01; `system/LICENSE`).
