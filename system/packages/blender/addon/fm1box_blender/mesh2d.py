# SPDX-License-Identifier: GPL-3.0-or-later
# fBox Blender add-on -- 2D meshes for fBox (OP-22): Blender objects -> fbox/mesh2d payloads.
"""Flatten Blender objects into the `fbox/mesh2d` v1 payload (one object) or the `fbox/mesh2d-set` v1
payload (several objects copied together, e.g. a panel layout with buttons) that fBox's screen editor
pastes as `mesh2d` widgets: borders, panels, knob and button shapes and animated instrument pictures.

Two ways in, one result:
    * fBox reads Blender's own Ctrl+C copy buffer (copybuffer.py, run headless by fBox), or
    * the add-on operator "Copy as fBox 2D mesh" puts the JSON on the clipboard.
Both use the EVALUATED mesh (modifiers such as booleans, mirror and geometry nodes applied) of the
SELECTED objects only; boolean cutters and other helper objects that are not selected are left out.

Pure module: no `bpy` import, so it is unit-tested without Blender. `gather_object` only reads
attributes of what it is handed (duck typing).

Mapping (documented in packages/blender/IR.md, "2D meshes"):
    * orthographic projection: "top" (X, Y), "front" (X, Z) or "side" (Y, Z), or "auto" = the plane of
      the two largest extents of the selection; Blender up / +Y = screen up;
    * a single mesh is fitted into a view box whose longer side is `view_size` units; a set is fitted as a
      whole into the screen (240 x 240 by default) and each item records its pixel `placement`;
    * faces -> filled triangles with the material colour (mesh2d `tris` / `triColor`);
    * edges -> outline edges: boundary edges of faces and loose edges (edges shared by two faces are inner
      seams and are left out, so a boolean-cut panel shows its outer and hole outlines);
    * vertex groups -> animation groups (dominant group per vertex, up to 8; pivot = centroid);
    * group colours from the material of the faces lying inside the group.

Schema authority: packages/canvas/src/mesh2d.ts (`Mesh2dPayload`, `Mesh2dSetPayload`).
"""
import json

KIND = "fbox/mesh2d"
SET_KIND = "fbox/mesh2d-set"
VERSION = 1
MAX_VERTICES = 1024
MAX_EDGES = 512
MAX_TRIS = 512
MAX_GROUPS = 8
MAX_CHANNELS = 4
MAX_SET_ITEMS = 32
PROJECTIONS = ("auto", "top", "front", "side")


class MeshTooLarge(ValueError):
    """The mesh exceeds the limits a mesh2d widget can draw per frame."""


def project_point(co, projection):
    """Project a 3D point to 2D screen-orientation coordinates (v grows downwards).

    Args:
        co: (x, y, z) world-space coordinate.
        projection: "top" (looks down -Z), "front" (looks along +Y) or "side" (looks along -X).
    Returns:
        (u, v) where v grows downwards (Blender up / +Y in top view becomes screen up).
    Raises:
        ValueError: unknown projection name ("auto" must be resolved first, see auto_projection).
    """
    x, y, z = co[0], co[1], co[2]
    if projection == "front":
        return (x, -z)
    if projection == "top":
        return (x, -y)
    if projection == "side":
        return (y, -z)
    raise ValueError("unknown projection %r (use one of %s)" % (projection, ", ".join(PROJECTIONS)))


def auto_projection(points):
    """The view looking along the axis in which `points` are flattest: z flat -> "top", y -> "front", x -> "side"."""
    if not points:
        return "top"
    ext = [max(p[i] for p in points) - min(p[i] for p in points) for i in range(3)]
    flat = ext.index(min(ext))
    return ("side", "front", "top")[flat]


def hex_color(rgba):
    """0..1 RGBA (Blender material viewport colour) -> "#RRGGBB" (alpha ignored)."""
    return "#%02X%02X%02X" % tuple(max(0, min(255, int(round(float(c) * 255)))) for c in rgba[:3])


def suggest_channel(group_name):
    """Guess a useful default animation for a group from its name (the user edits it in fBox).

    "beater"/"needle"/"arm"/"pointer"/"rot*" -> rotate 30 deg; "skin"/"pulse"/"cone"/"scale*" -> scale 0.25;
    "*x"/"slide*" -> offsetX 4; "*y"/"bounce*"/"press*" -> offsetY 4; anything else -> rotate 20 deg.
    """
    n = group_name.lower()
    if any(k in n for k in ("beater", "needle", "arm", "rot", "hammer", "pendulum", "pointer")):
        return {"group": group_name, "kind": "rotate", "amount": 30}
    if any(k in n for k in ("skin", "pulse", "cone", "scale", "membrane", "glow")):
        return {"group": group_name, "kind": "scale", "amount": 0.25}
    if n.endswith("x") or "slide" in n:
        return {"group": group_name, "kind": "offsetX", "amount": 4}
    if n.endswith("y") or "bounce" in n or "press" in n:
        return {"group": group_name, "kind": "offsetY", "amount": 4}
    return {"group": group_name, "kind": "rotate", "amount": 20}


def outline_edges(edges, faces):
    """Edges worth drawing: boundary edges (used by one face) and loose edges (used by none).

    Args:
        edges: list of (a, b) vertex pairs.
        faces: list of vertex-index sequences (polygons).
    Returns:
        The kept edges in their original order (an edge shared by two or more faces is an inner seam).
    """
    uses = {}
    for f in faces:
        n = len(f)
        for i in range(n):
            a, b = f[i], f[(i + 1) % n]
            key = (min(a, b), max(a, b))
            uses[key] = uses.get(key, 0) + 1
    return [(a, b) for a, b in edges if uses.get((min(a, b), max(a, b)), 0) != 2]


def mesh_data(name, points, edges, faces=None, tris=None, vertex_groups=None, group_names=None, outline=True):
    """Bundle the raw data of one object (world coordinates) for build_payload / build_set.

    Args:
        name: object name.
        points: (x, y, z) world coordinates per vertex.
        edges: (a, b) vertex pairs.
        faces: list of (vertex indices, "#RRGGBB" or None) -- polygons with their material colour.
        tris: list of (a, b, c, "#RRGGBB" or None) -- the triangulated faces (Blender loop triangles).
        vertex_groups: per-vertex list of (group index, weight).
        group_names: the object's vertex group names.
        outline: keep only boundary and loose edges (see outline_edges); False keeps every edge.
    Returns:
        dict consumed by build_payload / build_set.
    """
    faces = list(faces or [])
    kept = outline_edges(edges, [f for f, _ in faces]) if outline and faces else list(edges)
    return {"name": name, "points": [tuple(p) for p in points], "edges": kept, "faces": faces, "tris": list(tris or []),
            "vertex_groups": vertex_groups, "group_names": list(group_names or [])}


def _groups(data, verts):
    """Dominant vertex group per vertex (first MAX_GROUPS used groups) and the group descriptors."""
    names, memberships, n = data["group_names"], data["vertex_groups"], len(data["points"])
    used, vg = [], []
    for i in range(n):
        best = None
        for gi, w in (memberships[i] if memberships and i < len(memberships) else ()):
            if w > 0 and 0 <= gi < len(names) and (best is None or w > best[1]):
                best = (gi, w)
        if best is None:
            vg.append(-1)
            continue
        if best[0] not in used:
            if len(used) >= MAX_GROUPS:
                vg.append(-1)
                continue
            used.append(best[0])
        vg.append(used.index(best[0]))
    groups, taken = [], set()
    for slot, gi in enumerate(used):
        members = [i for i, g in enumerate(vg) if g == slot]
        member_set = set(members)
        group = {"name": str(names[gi])[:32] or "group%d" % slot,
                 "pivot": [round(sum(verts[i][0] for i in members) / len(members), 2), round(sum(verts[i][1] for i in members) / len(members), 2)]}
        inside = [c for vs_, c in data["faces"] if c and vs_ and all(v in member_set for v in vs_)]
        colors = inside or [c for vs_, c in data["faces"] if c and any(v in member_set for v in vs_)]
        if colors:
            group["color"] = max(set(colors), key=colors.count)
        base, k = group["name"], 2
        while group["name"] in taken:
            group["name"] = "%s_%d" % (base[:29], k)
            k += 1
        taken.add(group["name"])
        groups.append(group)
    return vg, groups


def _check(data):
    """Validate one object's data against the widget limits (raises MeshTooLarge / ValueError)."""
    pts, name = data["points"], data["name"]
    if not pts:
        raise ValueError("%s has no vertices" % name)
    if len(pts) > MAX_VERTICES:
        raise MeshTooLarge("%s has %d vertices (a 2D mesh widget draws at most %d); decimate or split it" % (name, len(pts), MAX_VERTICES))
    for a, b in data["edges"]:
        if not (0 <= a < len(pts) and 0 <= b < len(pts)):
            raise ValueError("%s: edge (%d, %d) references a missing vertex" % (name, a, b))
    for t in data["tris"]:
        if not all(0 <= v < len(pts) for v in t[:3]):
            raise ValueError("%s: a triangle references a missing vertex" % name)
    if len(data["tris"]) > MAX_TRIS:
        raise MeshTooLarge("%s has %d triangles (at most %d); simplify the faces" % (name, len(data["tris"]), MAX_TRIS))


def _payload(data, flat, origin, scale, view_w, view_h, source, placement=None):
    """Assemble one payload from flattened points mapped with (u - u0) * scale + margin."""
    u0, v0, mu, mv = origin
    verts = [[round((u - u0) * scale + mu, 2), round((v - v0) * scale + mv, 2)] for u, v in flat]
    seen, edges = set(), []
    for a, b in data["edges"]:
        key = (min(a, b), max(a, b))
        if a != b and key not in seen:
            seen.add(key)
            edges.append([int(a), int(b)])
    if len(edges) > MAX_EDGES:
        raise MeshTooLarge("%s has %d outline edges (at most %d); simplify it" % (data["name"], len(edges), MAX_EDGES))
    vg, groups = _groups(data, verts)
    out = {
        "kind": KIND, "version": VERSION, "name": str(data["name"])[:64] or "Mesh",
        "viewW": round(max(view_w, 1.0), 2), "viewH": round(max(view_h, 1.0), 2),
        "vertices": verts, "edges": edges, "groups": groups, "vertexGroup": vg,
        "tris": [[int(t[0]), int(t[1]), int(t[2])] for t in data["tris"]],
        "triColor": [(t[3] if len(t) > 3 and t[3] else "") for t in data["tris"]],
        "channels": [suggest_channel(g["name"]) for g in groups[:MAX_CHANNELS]],
        "source": dict(source or {}),
    }
    if placement:
        out["placement"] = placement
    return out


def build_payload(data, projection="auto", view_size=100.0, margin=2.0, source=None):
    """One object -> fbox/mesh2d v1 payload fitted into a `view_size` view box (no placement).

    Args:
        data: result of mesh_data.
        projection: one of PROJECTIONS.
        view_size: length in view units of the longer side of the view box.
        margin: empty border (view units) around the mesh.
        source: extra provenance stored in payload["source"].
    Returns:
        dict ready for json.dumps.
    Raises:
        MeshTooLarge / ValueError: see _check.
    """
    _check(data)
    if projection == "auto":
        projection = auto_projection(data["points"])
    flat = [project_point(p, projection) for p in data["points"]]
    us, vs = [p[0] for p in flat], [p[1] for p in flat]
    span_u, span_v = max(us) - min(us), max(vs) - min(vs)
    scale = (float(view_size) - 2 * margin) / (max(span_u, span_v) or 1.0)
    return _payload(data, flat, (min(us), min(vs), margin, margin), scale, span_u * scale + 2 * margin, span_v * scale + 2 * margin,
                    dict({"tool": "blender", "projection": projection, "object": data["name"]}, **(source or {})))


def build_set(items, projection="auto", screen=(240, 240), source=None):
    """Several objects -> fbox/mesh2d-set v1: the selection keeps its layout, fitted into the screen.

    The union of all flattened objects is scaled uniformly to fit `screen` and centred; each item's
    view box is its own bounding box in pixels and `placement` says where it goes on the screen.
    A single object yields a set with one item (fitted to the whole screen).

    Args:
        items: list of mesh_data results (at most MAX_SET_ITEMS).
        projection: one of PROJECTIONS ("auto" looks at all items together).
        screen: (width, height) of the display in pixels.
        source: extra provenance.
    Returns:
        dict ready for json.dumps.
    Raises:
        ValueError: no items or too many; MeshTooLarge / ValueError from _check.
    """
    if not items:
        raise ValueError("nothing selected: select one or more mesh, curve or text objects")
    if len(items) > MAX_SET_ITEMS:
        raise ValueError("%d objects selected (at most %d per paste)" % (len(items), MAX_SET_ITEMS))
    for d in items:
        _check(d)
    if projection == "auto":
        projection = auto_projection([p for d in items for p in d["points"]])
    flats = [[project_point(p, projection) for p in d["points"]] for d in items]
    us = [u for f in flats for u, _ in f]
    vs = [v for f in flats for _, v in f]
    U0, V0 = min(us), min(vs)
    span_u, span_v = max(us) - U0, max(vs) - V0
    sw, sh = float(screen[0]), float(screen[1])
    scale = min(sw / (span_u or 1.0), sh / (span_v or 1.0))
    off_u, off_v = (sw - span_u * scale) / 2, (sh - span_v * scale) / 2
    out = []
    for d, flat in zip(items, flats):
        iu, iv = [p[0] for p in flat], [p[1] for p in flat]
        u0, v0 = min(iu), min(iv)
        w = max((max(iu) - u0) * scale, 1.0)
        h = max((max(iv) - v0) * scale, 1.0)
        x = (u0 - U0) * scale + off_u
        y = (v0 - V0) * scale + off_v
        placement = {"x": int(round(x)), "y": int(round(y)), "w": max(1, int(round(x + w)) - int(round(x))), "h": max(1, int(round(y + h)) - int(round(y)))}
        out.append(_payload(d, flat, (u0, v0, 0.0, 0.0), scale, w, h,
                            {"tool": "blender", "projection": projection, "object": d["name"], "pixelsPerUnit": round(scale, 4)}, placement))
    return {"kind": SET_KIND, "version": VERSION, "items": out,
            "source": dict({"tool": "blender", "projection": projection, "objects": [d["name"] for d in items]}, **(source or {}))}


def gather_object(obj, mesh, outline=True):
    """Collect mesh_data from a Blender object and its evaluated mesh (world transform applied).

    Args:
        obj: the object (uses .name, .matrix_world, .vertex_groups, .material_slots).
        mesh: the evaluated mesh (uses .vertices[].co/.groups, .edges[].vertices, .polygons[].vertices /
              .material_index, .loop_triangles[].vertices/.polygon_index after calc_loop_triangles()).
        outline: see mesh_data.
    Returns:
        mesh_data dict.
    """
    mw = obj.matrix_world
    points = [tuple(mw @ v.co) for v in mesh.vertices]
    edges = [(e.vertices[0], e.vertices[1]) for e in mesh.edges]
    memberships = [[(g.group, g.weight) for g in v.groups] for v in mesh.vertices]
    names = [g.name for g in getattr(obj, "vertex_groups", ())]
    slot_colors = []
    for slot in getattr(obj, "material_slots", ()):
        mat = slot.material
        slot_colors.append(hex_color(mat.diffuse_color) if mat is not None else None)
    poly_color = [slot_colors[p.material_index] if 0 <= p.material_index < len(slot_colors) else None for p in mesh.polygons]
    faces = [(list(p.vertices), poly_color[i]) for i, p in enumerate(mesh.polygons)]
    if hasattr(mesh, "calc_loop_triangles"):
        mesh.calc_loop_triangles()
    tris = [(t.vertices[0], t.vertices[1], t.vertices[2], poly_color[t.polygon_index] if t.polygon_index < len(poly_color) else None)
            for t in getattr(mesh, "loop_triangles", ())]
    return mesh_data(obj.name, points, edges, faces, tris, memberships, names, outline)


def to_clipboard_text(payload):
    """Compact JSON text of a payload, as placed on the clipboard."""
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
