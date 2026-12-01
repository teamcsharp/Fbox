# fm1-emu (vendored)

- Upstream: https://github.com/joakimeriksson/fm1-emu
- Commit: 364138f70a030d95d2003dbf16f5d191ffaffe01 (2026-12-01), version 0.5.1
- Licence: MIT (see LICENSE) — Copyright (c) 2026 Joakim Eriksson
- Vendored: `crates/fm1-isa`, `crates/fm1-core`, `crates/fm1-soc`, `crates/fm1-web` (sources, Cargo.toml, build.rs) and `crates/fm1-live/src/panel.rs` + `panel_smk.rs` (front-panel drawing shared with fm1-web via `#[path]`) — unmodified.
  Not vendored: fm1-live, fm1-map, fm1-emu (batch runner), fm1-plugin, web page, tools, docs.
- These crates have no third-party dependencies. `fm1-core/build.rs` only sets a cfg flag from the target triple.
- Build: `node system/scripts/build-emu.mjs` (needs Rust with the `wasm32-unknown-unknown` target). Output:
  `system/packages/twin/assets/fm1_web.wasm` + `fm1_web.wasm.json` (sha256, size, toolchain, upstream commit).
- FM1box uses the raw C-ABI exports of `fm1-web` (`fm1_boot_fwsc`, `fm1_render`, `fm1_lcd`, `fm1_key`, …) as its
  target-binary emulation tier. Fidelity statements about this tier must cite upstream's own tested list or FM1box test evidence.
