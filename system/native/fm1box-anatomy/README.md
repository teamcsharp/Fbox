# fm1box-anatomy (native)

A small Rust crate that exposes a pi32v2 (JieLi AC791N) disassembler to FM1box through a raw C ABI.

- Instruction classes, lengths and operand slots come from the vendored, unmodified `fm1-isa` crate
  (`../fm1-emu/crates/fm1-isa`, MIT (c) 2026 Joakim Eriksson); branch targets, constants and memory
  accesses come from `fm1_core::describe`, the micro-op the emulator itself executes.
- No third-party crates. Built with `node system/scripts/build-anatomy.mjs` to
  `system/packages/anatomy/assets/fm1box_anatomy.wasm` (+ provenance JSON).
- The module only decodes bytes handed to it. It never executes firmware code.

Exports: `anat_abi`, `anat_alloc`, `anat_free`, `anat_class_count`, `anat_class_name`, `anat_sweep`,
`anat_listing`. See `src/lib.rs` for the record layout.
