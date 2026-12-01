# SPDX-License-Identifier: GPL-3.0-or-later
#
# fBox Blender add-on
# Copyright (C) 2026 the fBox authors
#
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU
# General Public License as published by the Free Software Foundation, either version 3 of the License,
# or (at your option) any later version.
#
# This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even
# the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public
# License for more details: <https://www.gnu.org/licenses/>.
#
# The add-on is a separate program from the fBox application. The two communicate only through files
# (the fBox Scene IR, JSON + PNG) in a project's blender/exchange folder; see LICENSE-NOTE.md.
"""fBox: design FM-1 interface layouts, assets and animation in Blender.

Modules
    ir, fcurves, quantize, pngio, validate   pure Python (no bpy) -- unit-tested with a plain interpreter
    scene, render                            scene <-> Scene IR, exact-pixel asset rendering
    ui                                       N-panel "fBox", operators, file-based live link
    headless                                 command-line entry used by fBox for headless work
"""

bl_info = {
    "name": "fBox",
    "author": "fBox",
    "version": (0, 1, 0),
    "blender": (3, 6, 0),
    "location": "3D Viewport > Sidebar (N) > fBox",
    "description": "Round-trip FM-1 screens, widgets, assets and animation with fBox through a versioned scene IR",
    "category": "Import-Export",
}

try:  # the pure modules must stay importable without Blender (unit tests)
    import bpy  # noqa: F401
    HAVE_BPY = True
except ImportError:  # pragma: no cover - exercised by the plain-Python tests
    HAVE_BPY = False


def register():
    """Register the add-on's operators, panels and handlers (only possible inside Blender)."""
    if not HAVE_BPY:
        raise RuntimeError("The fBox add-on can only be registered inside Blender")
    from . import ui
    ui.register()


def unregister():
    """Unregister everything `register` added; a no-op outside Blender."""
    if HAVE_BPY:
        from . import ui
        ui.unregister()
