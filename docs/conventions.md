# fBox conventions

Written for: engineers and agents who change fBox, and MCP clients that drive it. This page gathers the
intended-use conventions in one place. The binding engineering rules are in [architecture.md](architecture.md);
every MCP tool is listed with its schema in [mcp-reference.md](mcp-reference.md), which also holds the
**glossary** of terms used below.

## 1. Repository and naming

- The repository root holds only `fbox.exe` (a build output) plus `docs/` and `system/` (OP-1/OP-2).
  Everything else (scripts, hooks, packages, tests, vendored code) lives under `system/`.
- Packages are `@fm1box/<name>` under `system/packages/`. The product is called **fBox**; internal
  identifiers keep their `fm1box` spelling (`@fm1box/*`, `FM1BOX_*`, `.fm1box`, `fm1box://`) for compatibility.
- Tools are named `<family>.<verb>` (`screen.addWidget`, `blender.readCopyBuffer`). The family is the owning
  package's area; the verb says what the tool does. A read-only tool is declared `readOnly: true` and asks
  only for read permissions.
- Clipboard and exchange payloads carry `kind` + `version` (`fm1box/widgets` v1, `fbox/mesh2d` v1,
  `fbox/mesh2d-set` v1). Adding an optional field keeps the version; renaming or changing meaning bumps it.

## 2. Evidence and confidence

Every recovered or inferred fact states how it is known, using the project-model `Confidence` values:

| Label | Meaning |
|---|---|
| `verified-source` | Read from source code or official documentation (cite file and line). |
| `measured` | Measured by fBox on this machine (cite the result file in `system/tests/results/`). |
| `observed` | Seen at runtime (emulator or device) but not measured systematically. |
| `decompiled` | Read from disassembly or decompiled code. |
| `inferred` | Derived by reasoning or naming; may be wrong. |
| `unknown` | Not established. |

Never present an inferred or partial result as complete (for example, static source maps are not runtime
traces, and recovered layouts are not full screen equivalence). Limitations go in the changelog entry and
in `docs/HANDOFF.md`.

## 3. Safety model

- Anything that changes connected hardware (flash, erase, update mode) needs an explicit approval in the
  app dialog for every run. Agents and MCP clients cannot approve on the operator's behalf.
- Application rebuilds never flash hardware (`system/scripts/rebuild-relaunch.ps1`).
- Tools that start external programs declare the `exec` permission and pass explicit argument arrays
  (no shell strings). Network access is declared and limited to the documented sources.
- Third-party assets (firmware imagery, manuals, fonts) are shown with credit and never redistributed;
  styles assimilated from other documentation copy layout patterns, not text, logos or executable CSS.

## 4. Documentation with every commit (OP-19)

Every change, including internal fixes, tooling and documentation, comes with documentation in the same
commit:

1. **Changelog.** Add an entry to [changelog.md](changelog.md) (`node system/scripts/changelog.mjs add "area: what changed"`).
   Entries describe what exists now, with limitations and validation in plain words.
2. **Docs.** Update the affected guide ([user-guide.md](user-guide.md), [setup.md](setup.md),
   [architecture.md](architecture.md), package docs such as `system/packages/blender/IR.md`).
3. **Docstrings and tooltips.** Every new or changed function has a full JSDoc/TSDoc or Python docstring
   (purpose, parameters, return value, errors, side effects). Every user-facing control has a tooltip or
   equivalent accessible help, including its shortcut and why it is disabled when it is.
4. **Generated references.** When tools change, regenerate [mcp-reference.md](mcp-reference.md)
   (`node system/scripts/gen-tool-reference.mjs`) and the bundled docs (`node system/scripts/gen-resources.mjs`).
   `rebuild-relaunch.ps1` (F5) runs both.
5. **Handoff.** Record validation and limitations in [HANDOFF.md](HANDOFF.md).

The **pre-commit hook** enforces 1 and 4. Enable it once per clone:

```
git config core.hooksPath system/githooks
```

The hook runs `node system/scripts/check-staged-docs.mjs`. It refuses a commit that stages product files
without an added changelog line, or that changes a tool-defining source (`defineTool(` in a package
`src/*.ts` or `apps/desktop/src/main/*.ts`) when the staged change touches tool-definition lines (name, description,
permissions, schemas, version) without staging `docs/mcp-reference.md`. Files under `docs/`, its generated copy
`system/apps/desktop/resources/docs/`,
`system/tests/results/` and lock files do not count as product changes. Bypass only in an emergency with
`git commit --no-verify`, and write down why in the handoff.

## 5. Adding things

- **A tool:** define it with `defineTool` in the owning package's `node.ts` (zod input, permissions,
  `readOnly` when it changes nothing, a description an agent can act on). Register it in the package's
  `register…Tools`, add a test, regenerate the MCP reference.
- **A widget type:** add it to `WidgetType` (project-model), define it in `packages/canvas/src/widgets.ts`
  (fields with help text, dynamic props, a renderer that emits the same op structure for every value),
  add an icon in the screen editor, mirror the type list in the Blender add-on (`ir.py`), and add a golden
  hash. Keep `agent/src/vision.ts` in mind when the type should not be proposed by image layouts.
- **A display-list op:** append an op code (never reorder), implement it identically in
  `packages/canvas/src/raster.ts` and `native/fm1box_gfx.c`, document its argument order in `fm1box_gfx.h`,
  extend the structural test in `emitc.test.ts` and make sure `native-gfx.test.ts` (host-compiled C vs
  TypeScript, every pixel row) exercises it.
- **A live binding source in firmware:** fill its slots in `packages/sdk/native/fm1box_main.c` (`bind_slots`)
  with the same units and default as `sourceRange`/`sourceDefault` in `packages/canvas/src/compile.ts`, and
  prove it with an emulator test like `system/tests/firmware-mesh-midi.test.ts`.
- **A documentation style:** register it in `packages/docs/src/styles.tsx` with self-contained export CSS;
  styles render the shared document model and never change content.

## 6. 2D meshes from Blender (OP-22)

- Model flat shapes in Blender (panels, borders, button and knob shapes, instrument pictures). Booleans,
  mirrors, arrays and geometry nodes are fine: fBox takes the evaluated result.
- Select the objects you want, press **Ctrl+C** in Blender's Object mode, switch to fBox and press
  **Ctrl+V** in the screen editor (or **Ctrl+Shift+V**, "Paste from Blender"). Only the selected objects
  arrive; unselected helpers such as boolean cutters are left out. The selection keeps its layout and is
  fitted into the screen. Faces become filled triangles in their material colour; boundary edges become
  outlines.
- With the fBox add-on installed, **Copy as fBox 2D mesh** in the fBox sidebar does the same and puts
  the payload on the system clipboard.
- Name vertex groups to get a starting animation (`beater`/`needle`/`pointer` rotate, `skin`/`cone` scale,
  `…x`/`slide` move sideways, `…y`/`press` move down), then bind the widget's channel values `a1`–`a4` to
  MIDI, a parameter or state. Give a mesh a focus index to make it reachable with the encoder.
