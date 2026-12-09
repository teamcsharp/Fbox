# SPDX-License-Identifier: GPL-3.0-or-later
# fBox Blender add-on -- read Blender's own Ctrl+C copy buffer into 2D meshes (bpy layer, run headless by fBox).
"""Blender's Object-mode Ctrl+C ("Copied N selected object(s)") writes the selection, plus everything it
depends on (for example boolean cutter objects), to <temp>/copybuffer.blend. fBox runs Blender in the
background with `headless.py copybuffer --copybuffer <file> --out <json>`; this module loads that file
into an empty scene and turns the objects the user had SELECTED into an fbox/mesh2d-set payload.

Which objects count as selected:
    * the selection flag stored in the copy buffer (Blender saves it with each object); otherwise
    * every object that no other copied object uses as a modifier operand (boolean cutters, mirror
      objects, ...) and that is not displayed as wire / bounds (the usual cutter display).
Each kept object contributes its EVALUATED geometry -- all modifiers applied -- so booleans, mirrors,
arrays and geometry nodes arrive as the final shape. Mesh, curve, surface, text and metaball objects
are supported (anything `to_mesh()` can evaluate).
"""
import bpy

from . import mesh2d as M2

GEOMETRY_TYPES = {"MESH", "CURVE", "SURFACE", "FONT", "META"}


def _operands(objects):
    """Names of objects other copied objects reference from a modifier (boolean cutters and the like)."""
    used = set()
    for o in objects:
        for m in getattr(o, "modifiers", ()):
            for attr in ("object", "mirror_object", "offset_object", "target"):
                ref = getattr(m, attr, None)
                if ref is not None and hasattr(ref, "name"):
                    used.add(ref.name)
            coll = getattr(m, "collection", None)
            if coll is not None:
                used.update(x.name for x in coll.all_objects)
    return used


def select_objects(objects):
    """Choose the objects to paste (see module docstring). Returns (objects, rule) with rule naming the reason."""
    geo = [o for o in objects if o.type in GEOMETRY_TYPES]
    try:
        chosen = [o for o in geo if o.select_get()]
    except Exception:  # pragma: no cover - select_get needs a view layer
        chosen = []
    if chosen:
        return chosen, "selection saved in the copy buffer"
    used = _operands(objects)
    chosen = [o for o in geo if o.name not in used and o.display_type not in ("WIRE", "BOUNDS")]
    return chosen, "objects that are not modifier operands (cutters) or wire/bounds helpers"


def extract(path, projection="auto", screen=(240, 240), outline=True):
    """Load a copy buffer and build the mesh set of its selected objects.

    Args:
        path: copybuffer.blend (fBox passes a private copy).
        projection: one of mesh2d.PROJECTIONS.
        screen: display size the layout is fitted into.
        outline: keep only boundary / loose edges.
    Returns:
        (payload, info) -- the fbox/mesh2d-set dict and a summary of what was kept and skipped.
    Raises:
        ValueError / mesh2d.MeshTooLarge: nothing usable, or a mesh over the widget limits.
    """
    with bpy.data.libraries.load(path, link=False) as (src, dst):
        dst.objects = list(src.objects)
    objects = [o for o in dst.objects if o is not None]
    scene = bpy.context.scene
    for o in objects:
        if o.name not in scene.collection.objects:
            scene.collection.objects.link(o)
    bpy.context.view_layer.update()
    chosen, rule = select_objects(objects)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    items = []
    for o in chosen:
        ev = o.evaluated_get(depsgraph)
        mesh = ev.to_mesh()
        try:
            if mesh is not None and len(mesh.vertices):
                items.append(M2.gather_object(o, mesh, outline))
        finally:
            ev.to_mesh_clear()
    info = {"copied": sorted(o.name for o in objects), "kept": [d["name"] for d in items],
            "skipped": sorted(o.name for o in objects if o not in chosen), "rule": rule}
    payload = M2.build_set(items, projection, screen, source={"via": "copybuffer"})
    return payload, info
