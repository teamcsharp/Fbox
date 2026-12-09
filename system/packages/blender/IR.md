# fBox Scene IR

Version **1** (`irVersion: 1`, `format: "fm1box-scene-ir"`).

The Scene IR is the file-based exchange format between the fBox project model and the Blender add-on. It is
*semantic*: a widget stays a widget — with its type, pixel rectangle, props, data bindings and focus order —
through any number of round trips. A picture rendered from 3D becomes an **image asset shown by an `image`
widget**, and only for objects the artist explicitly marked "render as asset". Nothing is ever flattened to a
screenshot.

- Schema (authoritative): `src/index.ts` (`SceneIr`, zod). Python mirror: `addon/fm1box_blender/ir.py`.
- Converters: `projectToIr(project, screenIds?)`, `irToProjectCommands(ir, project)`, `diffIr(a, b)`.
- Encoding: UTF-8 JSON, written atomically (temp file + rename) so a watcher never sees half a document.

## Exchange directory

`<project>/blender/exchange/`

| File | Written by | Read by |
| --- | --- | --- |
| `fm1box.ir.json` | fBox (`blender.exportScene`) | add-on: *Import from fBox*, live link |
| `blender.ir.json` | add-on: *Export to fBox*, live link | fBox (`blender.importScene`, `blender.watch`) |
| `assets/**` | both (same relative paths as in the project) | both |
| `assets/blender/<assetId>.png` | add-on (rendered assets) | fBox |
| `preview/<assetId>.rgb565.png` | add-on (what the display can reproduce) | humans |
| `blender.report.json`, `blender.log` | headless Blender runs | fBox |
| `fm1box_open.py` | fBox (`blender.openInBlender`) | Blender (`--python`) |

Each side only ever reads the other side's IR file, so a write never triggers the writer's own watcher.

## Versioning

- `irVersion` is an integer. Readers accept `IR_MIN_VERSION … IR_VERSION` (both `1` today) and reject anything
  else **before reading the rest of the document** (`unsupported_version`, with a hint to update fBox or
  reinstall the add-on). Both sides ship in the same fBox build, so reinstalling the add-on always realigns them.
- Adding an optional field does not bump the version. Renaming, removing or changing the meaning of a field does.
- Unknown extra keys inside `blender` blocks and `props` are preserved; unknown top-level keys are dropped.

## Coordinates

`display` is the target screen, read from the hardware profile (FM-1: 240×240, `rgb565`). All geometry is in
display pixels with the origin at the top-left corner and **y growing downwards**. A top-level widget's `rect` is
in screen space; a group's children are relative to the group's origin (as in the project model).

In Blender 1 unit = 1 pixel and pixel `(x, y)` is Blender `(x, −y)`; see "Blender mapping" below.

## Document

```jsonc
{
  "format": "fm1box-scene-ir",
  "irVersion": 1,
  "generator": { "tool": "fm1box" | "fm1box-blender-addon", "version": "0.1.0", "blenderVersion": "4.0.2" },
  "project":  { "id": "prj_…", "name": "…" },
  "display":  { "width": 240, "height": 240, "colorFormat": "rgb565" },
  "limits":   { "assetByteBudget": 65536, "bandHeight": 16 },   // budgets fBox hands to Validate
  "screens":    [ Screen ],
  "components": [ Component ],
  "assets":     [ Asset ],
  "motions":    [ Motion ],
  "diagnostics":[ { "code": "off_screen", "severity": "warning", "target": "w_x", "message": "…" } ],
  "blender":  { /* opaque: camera, materials, scene, unmanagedObjects … */ },
  "provenance": { "source": "fm1box" | "blender", "exportedAt": "ISO-8601", "projectRevision": 12, "blendFile": "…" }
}
```

### Screen

`{ id, name, kind: screen|menu|dialog|mode|overlay, background: "#RRGGBB", instrumentId?, notes?, widgets: [Widget], focusOrder: [widgetId], blender? }`

`focusOrder` lists widget ids in hardware focus order. It is redundant with the widgets' `focusIndex`, which is
authoritative on import; a mismatch is reported (`focus_order_mismatch`).

### Widget

```jsonc
{
  "id": "w_cutoff",                 // stable id — the fm1box_id custom property in Blender
  "type": "knob",                   // any project-model WidgetType (text rect line ellipse image icon knob fader
                                    // meter waveform scope envelope tracker pianoroll sequencer list group custom)
  "name": "Cutoff",
  "rect": { "x": 16, "y": 48, "w": 48, "h": 48 },
  "z": 2,                           // layer order among siblings, ascending = back to front
  "visible": true, "locked": false,
  "props": { "value": 0.5, "color": "#FFA200" },          // type-specific, any JSON
  "bindings": { "value": { "source": "param", "ref": "g_main.cutoff",
                           "map": { "inMin": 20, "inMax": 20000, "outMin": 0, "outMax": 1 }, "format": "%d" } },
  "focusIndex": 0,                  // optional
  "componentId": "cmp_badge",       // optional: instantiated from this component
  "children": [ Widget ],           // groups only
  "blender": { "object": "Cutoff", "material": "Brass", "rotation": [0,0,0.1], "renderAsAsset": true, "props": {…} }
}
```

`type` is a string so that a newer exporter can send a type this fBox does not know: it is imported as an
editable `custom` widget with the original name in `props.irType` (warning `unknown_widget_type`) and exported
again under its original type.

Binding `source` is one of `param audio midi device storage state const` (project-model `Binding`).

### Component

`{ id, name, root: Widget, provenance? }` — reusable widget trees. v1 carries them through Blender verbatim.

### Asset

```jsonc
{
  "id": "ast_w_orb", "name": "Orb", "kind": "image",      // image icon font sample sprite midi data
  "path": "assets/blender/ast_w_orb.png",                  // relative to the project AND the exchange directory
  "bytes": 3435, "sha256": "…64 hex…",
  "width": 48, "height": 48,                               // of ONE frame
  "frames": 4,                                             // sprite sheets: frames laid out left to right
  "targetFormat": "rgb565",                                // rgb565 | mono1 | palette16 | palette256 | gray4 | source
  "role": "rendered",                                      // "source" (artist file) | "rendered" (from a marked object)
  "renderedFrom": { "object": "Orb", "engine": "BLENDER_WORKBENCH", "antialiasing": false, "frameStart": 1, "frameCount": 4 },
  "provenance": { "origin": "blender:render", "confidence": "unknown", "sha256": "…", "note": "…" }
}
```

Paths are untrusted. They must be relative, use `/`, and contain no `..`, drive letters, colons, control
characters or device names. Provenance paths follow the *path rule*: an absolute local path (drive letter, UNC
share, leading `/` or `~`) in `provenance.blendFile` or in an asset's / component's `provenance.path` is reduced
to its file name — by the add-on when it writes the IR and again by fBox when it parses / imports it
(`localPathToFileName`, `scrubProvenance`) — so user and directory names never enter a project or archive. An import only **creates or moves** files under `assets/`; an asset the project
already keeps elsewhere may be mentioned unchanged. Rendered files must match `sha256`, be regular files inside
the exchange directory (no symlinks) and stay under the size caps (16 MiB each, 128 MiB in total).

### Motion

Project-model vocabulary, unchanged:

```jsonc
{ "id": "mot_intro", "name": "Intro", "kind": "custom", "direction": "left", "durationMs": 400, "easing": "easeOut",
  "timeUnit": "ms", "spriteAssetId": "…",
  "tracks": [ { "target": "w_title" | "from" | "to" | "sprite", "property": "x",
                "keyframes": [ { "t": 0, "value": 240, "easing": "easeOut" }, { "t": 200, "value": 8, "easing": "linear" } ] } ] }
```

- `t` is milliseconds from the start of the motion; `easing` shapes the segment from that keyframe to the next.
- `property`: `x y w h opacity clipX clipY clipW clipH frame scrollX scrollY`. `opacity` is 0…255.
- `easing`: `linear easeIn easeOut easeInOut step bounce` (quadratic curves on the device).

### `blender` extension blocks

Opaque to fBox: stored verbatim in `project.settings.blender` (`scene`, `screens[id]`, `widgets[id]`,
`assets[id]`) and sent back on the next export, so Blender-side state (object names, materials, rotation, camera,
extra custom properties, which widgets are render-marked) survives edits made in fBox. `diffIr` ignores these
blocks unless `includeBlender` is set.

## Importing into the project (`irToProjectCommands`)

Everything is matched by id. Existing widgets are **updated** field by field (`Edit widget`, `Set <prop>`,
`Bind <prop>`, `Reorder layer`), new ones are created, a widget that changed parent or screen is moved, and the
result is merged into **one** undo step (`mergeCommands`). Importing the same IR twice yields no commands.
Widgets the IR does not mention are kept and reported (`notInIr`) unless `removeMissing` is set; screens, motions,
assets and components that are absent from the IR are never deleted.

## Blender mapping (add-on)

| IR | Blender |
| --- | --- |
| screen | Empty "screen root" (`fm1box_kind = "screen"`), screens side by side along +X |
| widget | child object; created ones are a unit quad with origin at the top-left: `location = (x, −y, layer)`, `scale = (w, h, 1)` |
| group | Empty; children parented to it; size in `fm1box_w`/`fm1box_h` |
| any marked object | measured by its bounding box in the parent's space |
| `type`, `id`, `name` | `fm1box_type`, `fm1box_id`, `fm1box_name` |
| `props` | `fm1box_props` (JSON text) |
| `bindings.<prop>` | `fm1box_binding_<prop>` (JSON, or the short form `source:ref`) |
| `focusIndex` | `fm1box_focus` (−1 = none) |
| `visible` / `locked` | `hide_render` (the object stays visible and editable in the viewport) / `hide_select` |
| render-marked object | `fm1box_render_as_asset`, `fm1box_sprite_frames`, `fm1box_target_format` |
| rest rectangle of an animated widget | `fm1box_rest` (JSON `[x, y, w, h]`) |
| motion | one Action per (motion, target) tagged `fm1box_motion`; first one active, further ones on muted NLA tracks |
| components, source assets, motion settings, foreign tracks | scene property `fm1box_passthrough` (JSON) |

Animation channels ↔ motion properties (60 fps, frame 1 = 0 ms):

| Blender channel | Property | Note |
| --- | --- | --- |
| `location[0]` / `location[1]` | `x` / `y` | y is negated |
| `scale[0]` / `scale[1]` | `w` / `h` | objects whose scale is their size (created quads) |
| `["fm1box_w"]` / `["fm1box_h"]` | `w` / `h` | groups and the `from`/`to`/`sprite` layer proxies |
| `["fm1box_opacity"]` (or `["opacity"]`) | `opacity` | |
| `hide_render` / `hide_viewport` | `opacity` 0/255 | always `step` |
| `["fm1box_<p>"]` | `clipX clipY clipW clipH frame scrollX scrollY` | |
| rotation, `location[2]`, `scale[2]`, anything else | — | reported as `unsupported_channel` |

| fBox easing | Blender interpolation / easing |
| --- | --- |
| `linear` / `step` | `LINEAR` / `CONSTANT` |
| `easeIn` / `easeOut` / `easeInOut` | `QUAD` + `EASE_IN` / `EASE_OUT` / `EASE_IN_OUT` |
| `bounce` | `BOUNCE` + `EASE_OUT` |
| *(from Blender only)* `BEZIER` | `easeInOut` — reported as `easing_approximated` |
| *(from Blender only)* `SINE CUBIC QUART QUINT EXPO CIRC BACK ELASTIC` | nearest of `easeIn/easeOut/easeInOut` — reported |

The rest rectangle of an animated widget is kept in `fm1box_rest` so the exported `rect` never depends on where
the playhead is. (The first motion of a widget is its active Action, so in the viewport an animated widget shows
its animated pose; edit `fm1box_rest` in the fBox panel to move its design position.)

Measuring. Rectangles are computed from each object's own location / rotation / scale and its parents', not
from Blender's dependency graph — objects disabled in the viewport are not evaluated by Blender and would
otherwise measure as a unit box at the origin. Constraints and drivers are therefore ignored for widgets;
render-marked objects that are visible use Blender's evaluated matrices, so rigs are honoured there. Screen
roots are assumed unrotated.

Screens. *Set up FM-1 scene* creates one placeholder screen so the guides have a home; the first imported
screen adopts it, and an empty placeholder is never exported.

Rendered assets. Each frame is rendered to a temporary PNG and the final file is re-encoded from its pixels
only. Blender's own PNGs embed the `.blend` path, date, render time, camera and scene names; re-encoding keeps
local paths out of projects and makes the output byte-identical for the same scene (the recorded `sha256` is
stable across runs). For the same reason `provenance.blendFile` and an asset's `provenance.path` hold the
`.blend` file *name*, never its absolute path.

## Blender versions

The add-on targets Blender 3.6 to 5.x (`SUPPORTED_BLENDER` in `src/node.ts`); the live suite runs on 4.0 by default
and has passed on 5.3.1 (set `FM1BOX_BLENDER` to choose the build). Blender 5 keeps F-curves in slotted actions: the
add-on writes them into the channel bag of the object's slot and assigns that slot. The IR's generator version is the
plain `MAJOR.MINOR.PATCH` (no "Release Candidate"/"Alpha" suffix).

## 2D meshes

Flat meshes travel separately from the Scene IR, as clipboard payloads (`addon/fm1box_blender/mesh2d.py`,
mirrored by `packages/canvas/src/mesh2d.ts`):

- `fbox/mesh2d` v1: `vertices` (`[x, y]` in a `viewW` × `viewH` box, y down), `edges`, `tris`, `triColor`,
  `groups` (`name`, `color`, `pivot`), `vertexGroup` (per-vertex group index or -1), `channels`
  (`group`, `kind` = rotate | scale | offsetX | offsetY, `amount`) and an optional `placement` rectangle in
  screen pixels.
- `fbox/mesh2d-set` v1: `items`, each a `fbox/mesh2d` payload with a placement, for several objects copied
  together.

Sources: the add-on operator **Copy as fBox 2D mesh** (evaluated selected meshes → system clipboard and
`<exchange>/mesh2d/clipboard.json`), and Blender's own Ctrl+C copy buffer (`copybuffer.blend` in the temp
folder), which `blender.readCopyBuffer` reads with `headless.py copybuffer`. The copy buffer keeps each
object's saved selection flag; only objects that were selected are kept, with modifiers applied. When no flag
is set, modifier operands (boolean cutters) and wire/bounds display objects are skipped.

Projection is `auto` (drop the flattest axis), `top`, `front` or `side`. Outline edges are edges used by one
face (or by none); interior edges are dropped unless `--all-edges` is given. A vertex group becomes an animation
group when it holds most of a vertex's weight; its colour comes from the material of faces inside it, and its
pivot is its centroid. Channel kinds are suggested from group names. Limits: 1024 vertices, 512 edges,
512 triangles, 8 groups, 32 set items.

## Diagnostics

`off_screen`, `partly_off_screen`, `non_integer_rect`, `empty_rect`, `unknown_widget_type`, `duplicate_focus`,
`focus_order_mismatch`, `missing_asset`, `asset_over_budget`, `assets_over_budget`, `keyframe_out_of_range`,
`non_integer_keyframe`, `unsupported_channel`, `duplicate_channel`, `easing_approximated`, `keyframe_collision`,
`keyframe_before_start`, `motion_extended`, `invalid_props`, `invalid_binding`, `asset_not_rendered`,
`render_failed`. None of them blocks an import; they are shown in Blender's fBox panel and in fBox.

## What is not preserved bit for bit

See `KNOWN_LOSSY` in `src/index.ts`; measured results are in `system/tests/results/blender-roundtrip.json`.

- Numbers are rounded to 4 decimals (Blender stores 32-bit floats); integers are exact.
- Keyframe times are rounded to whole milliseconds.
- `z` is renumbered `0…n−1` per sibling list (the order is preserved); `focusOrder` is recomputed.
- `generator`, `provenance.exportedAt` and `diagnostics` are rewritten by each exporter.
- Easing authored in Blender with curves the device does not have is approximated (and reported).
- Channels with no fBox equivalent are not exported (and reported).
- Components are carried, not editable in Blender.
- 3D source geometry of rendered assets lives only in the `.blend`.
- Absolute local provenance paths are reduced to file names (the path rule above).
