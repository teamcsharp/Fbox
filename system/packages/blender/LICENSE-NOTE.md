# Licensing of the Blender integration

`packages/blender` contains two separate programs.

| Part | Files | Runs in | Licence |
| --- | --- | --- | --- |
| FM1box side | `src/**` (TypeScript: Scene IR schema, converters, main-process service, panel) | the FM1box application | same as the rest of FM1box |
| Blender add-on | `addon/**` (Python: `fm1box_blender/`, `fm1box_admin.py`, `tests/`) | Blender's Python interpreter | **GPL-3.0-or-later** |

## Why the add-on is GPL

The add-on imports Blender's Python API (`bpy`, `mathutils`, `bmesh`). Blender is licensed under the GNU GPL
and the Blender Foundation's position is that scripts using that API must be distributed under a
GPL-compatible licence. Every file under `addon/` therefore starts with
`SPDX-License-Identifier: GPL-3.0-or-later` (compatible with Blender 3.x "GPL v2 or later" and Blender 4.x
"GPL v3 or later").

## Why this does not affect the FM1box application

The add-on and FM1box are separate programs that communicate **only through files** at arm's length:

- the FM1box Scene IR — JSON documents (`fm1box.ir.json`, `blender.ir.json`, `blender.report.json`) whose
  format is specified in [IR.md](IR.md);
- PNG images under `<exchange>/assets/` and `<exchange>/preview/`.

FM1box never loads, links or imports the add-on's code: it copies the add-on's files into the user's Blender
(`blender.installAddon`) and starts the user's own Blender as a separate process with a command line
(`blender.exe --background --python …/headless.py -- …`). No sockets, pipes, shared memory or network are
used. FM1box does not bundle or redistribute Blender; Blender is optional and provided by the user.

The pure-Python helper modules (`ir.py`, `fcurves.py`, `quantize.py`, `pngio.py`, `validate.py`) do not import
`bpy`, but they are part of the add-on and are distributed under the same GPL-3.0-or-later terms. The Scene IR
*format* itself is a data format, not code; the TypeScript implementation in `src/index.ts` is an independent
implementation of that format.

## Obligations when distributing FM1box

- Ship the add-on **with its source** (it is plain `.py` source; nothing is compiled or obfuscated) and keep
  the SPDX headers.
- Include the GPL-3.0 licence text in the distribution's licence bundle and list the add-on in
  `docs/licenses.md` as a GPL-3.0-or-later component distributed as a separate work ("mere aggregation").
- Do not move add-on code into `src/**` or import it from the application.

This note describes the engineering arrangement; it is not legal advice.
