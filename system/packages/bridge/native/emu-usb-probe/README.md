# emu-usb-probe (test only)

A 130-line C-ABI binding around the vendored fm1-emu core (`system/native/fm1-emu`, MIT, © 2026 Joakim Eriksson).
It boots a firmware package with the emulated USB cable plugged in and passes complete MIDI messages between a
test and the emulator's USB host model.

Why it exists: the shipped `packages/twin/assets/fm1_web.wasm` has no USB exports (`fm1_midi` feeds the TRS MIDI
IN jack only), so the bridge's update engine could not talk to emulated firmware through it. The emulator core
itself does model the USB controller and a host (`fm1-soc/src/usb.rs`: `midi_send`, `midi_take`).

It is not part of the app and is never loaded at run time. `packages/bridge/src/emu-loader.test.ts` uses it when
`FM1BOX_EMU_LOADER=1` is set; evidence from a run is in `packages/bridge/evidence/emu-stage1.json`.

Build (Rust with the `wasm32-unknown-unknown` target; no third-party crates, works offline):

```
cd system/packages/bridge/native/emu-usb-probe
cargo build --release --offline --target wasm32-unknown-unknown --target-dir <any scratch dir>
copy <scratch>/wasm32-unknown-unknown/release/fm1box_emu_usb_probe.wasm ../../assets/fm1_usb_probe.wasm
```

Limits (the emulator's, stated in upstream `docs/stock-firmware.md`, "Not modelled"): a reboot into the staged
update loader is not modelled, so only stage 1 of an update (the running firmware pulling and staging the
package's loader) can be exercised. Stage 2 — the write — cannot.
