# SPDX-License-Identifier: GPL-3.0-or-later
# fBox Blender add-on -- scene <-> fBox Scene IR (thin bpy layer over the pure modules).
"""Build / update a Blender scene from Scene IR and read it back.

Scene conventions
    * 1 Blender unit = 1 display pixel. Pixel (x, y) with y growing downwards is Blender (x, -y).
    * Every screen is an Empty ("screen root"); its widgets are children, so object locations are
      screen-local pixel coordinates. Screens sit side by side along +X.
    * A widget the add-on creates is a unit quad whose origin is its top-left corner:
          location = (x, -y, layer)      scale = (w, h, 1)
      so location / scale F-curves ARE x / y / w / h motion tracks. Groups are Empties (children are
      relative to the group origin, like in fBox) with their size in fm1box_w / fm1box_h.
    * Any other object the artist marks (fm1box_type or fm1box_render_as_asset) is measured by its
      bounding box in screen space.
    * Semantic metadata lives in custom properties (see ir.py); data fBox sent that has no 3D
      representation (components, source assets, motion settings ...) is kept verbatim in the scene
      property "fm1box_passthrough" and handed back on export.
"""
import datetime
import json
import os

import bpy
from mathutils import Euler, Matrix, Vector

from . import fcurves as FC
from . import ir as IR
from . import render as R
from . import validate as V

SCREEN_GAP = 40
Z_STEP = 1.0
CHILD_Z_STEP = 0.01
PASSTHROUGH = "fm1box_passthrough"
WARNINGS = "fm1box_warnings"
P_MANAGED = "fm1box_managed"
P_TEXT_SYNC = "fm1box_text_synced"
P_AUTO = "fm1box_auto"  # a screen "Set up FM-1 scene" created so the guides have a home; adopted by the first import
COLL_ROOT = "fBox"
COLL_GUIDES = "fBox Guides"
COLL_LAYERS = "fBox Motion Layers"
NON_WIDGET_KINDS = ("screen", "layer", "guide", "decoration")


# ---------------------------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------------------------

def get_passthrough(scene):
    """The scene's fm1box_passthrough JSON (data fBox sent that has no 3D form) as a dict; {} when absent or broken."""
    try:
        data = json.loads(scene.get(PASSTHROUGH, "") or "{}")
    except ValueError:
        data = {}
    return data if isinstance(data, dict) else {}


def set_passthrough(scene, data):
    """Store `data` as the scene's fm1box_passthrough JSON."""
    scene[PASSTHROUGH] = IR.dumps_compact(data)


def display_of(scene):
    """Target display {width, height, colorFormat}: from the last import, else from the render resolution."""
    display = get_passthrough(scene).get("display")
    if isinstance(display, dict) and display.get("width") and display.get("height"):
        return display
    return {"width": int(scene.render.resolution_x), "height": int(scene.render.resolution_y), "colorFormat": "rgb565"}


def is_widget(obj):
    """True for objects that export as widgets: an fm1box_type or the render-as-asset mark, and not a screen/layer/guide/decoration."""
    if obj.get(IR.P_KIND) in NON_WIDGET_KINDS:
        return False
    return bool(obj.get(IR.P_TYPE)) or bool(obj.get(IR.P_RENDER))


def ensure_collection(scene, name, parent=None):
    """The collection `name`, created if needed and linked under `parent` (default: the scene collection)."""
    coll = bpy.data.collections.get(name)
    if coll is None:
        coll = bpy.data.collections.new(name)
    holder = parent or scene.collection
    if coll.name not in holder.children:
        try:
            holder.children.link(coll)
        except RuntimeError:
            pass
    return coll


def _link_only(obj, coll):
    """Make `coll` the only collection that holds `obj`."""
    for other in list(obj.users_collection):
        if other != coll:
            other.objects.unlink(obj)
    if obj.name not in coll.objects:
        coll.objects.link(obj)


def _srgb_to_linear(c):
    """sRGB channel value (0..1) -> linear, for Blender material colours."""
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def parse_hex(text):
    """'#RRGGBB' / '#RGB' -> linear RGBA tuple, or None."""
    if not isinstance(text, str):
        return None
    t = text.strip().lstrip("#")
    if len(t) == 3:
        t = "".join(ch * 2 for ch in t)
    if len(t) != 6:
        return None
    try:
        rgb = [int(t[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    except ValueError:
        return None
    return tuple(_srgb_to_linear(c) for c in rgb) + (1.0,)


def _color_material(hex_color):
    """Shared flat-colour material for a '#RRGGBB' string (None when the text is not a colour)."""
    rgba = parse_hex(hex_color)
    if rgba is None:
        return None
    name = "FM1 #%s" % hex_color.strip().lstrip("#").lower()
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = rgba
    return mat


def _image_material(asset, exchange_dir):
    """Material showing an image asset from the exchange folder with nearest filtering (None when the file is missing)."""
    path = os.path.join(exchange_dir or "", *asset["path"].split("/")) if exchange_dir else ""
    if not path or not os.path.isfile(path):
        return None
    name = "FM1 img %s" % asset["id"]
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    tex = nodes.get("FM1 Image") or nodes.new("ShaderNodeTexImage")
    tex.name = "FM1 Image"
    tex.interpolation = "Closest"  # nearest filtering: pixels stay pixels
    try:
        tex.image = bpy.data.images.load(path, check_existing=True)
        tex.image.reload()
    except RuntimeError:
        return None
    shader = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if shader is not None:
        links.new(tex.outputs["Color"], shader.inputs["Base Color"])
        if "Alpha" in shader.inputs:
            links.new(tex.outputs["Alpha"], shader.inputs["Alpha"])
    try:
        mat.blend_method = "CLIP"
    except (AttributeError, TypeError):
        pass
    return mat


def _quad_mesh(name, ellipse=False):
    """Unit quad (or 32-sided ellipse) whose origin is the top-left corner, extending to +X / -Y, with UVs."""
    mesh = bpy.data.meshes.new(name)
    if ellipse:
        import math
        n = 32
        verts = [(0.5 + 0.5 * math.cos(2 * math.pi * i / n), -0.5 + 0.5 * math.sin(2 * math.pi * i / n), 0.0) for i in range(n)]
        mesh.from_pydata(verts, [], [tuple(range(n))])
    else:
        mesh.from_pydata([(0, 0, 0), (1, 0, 0), (1, -1, 0), (0, -1, 0)], [], [(3, 2, 1, 0)])
        uv = mesh.uv_layers.new(name="UVMap")
        for loop, co in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop.uv = co
    mesh.update()
    return mesh


def _set_material(obj, mat):
    """Put `mat` into the first material slot of a mesh object (no-op for None or non-meshes)."""
    if mat is None or obj.type != "MESH":
        return
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    elif obj.data.materials[0] != mat:
        obj.data.materials[0] = mat


def _simple(value):
    """Custom property value -> JSON-safe value, or None when it is not representable."""
    if isinstance(value, (bool, int, float, str)):
        return value
    try:
        items = list(value)
    except TypeError:
        return None
    if all(isinstance(v, (bool, int, float, str)) for v in items):
        return items
    return None


def _sized_by_scale(obj):
    """True when the object's scale is its pixel size (the quads this add-on creates)."""
    return obj.type == "MESH" and bool(obj.get(P_MANAGED))


# ---------------------------------------------------------------------------------------------
# Scene setup
# ---------------------------------------------------------------------------------------------

def _edge_object(name, points, edges, coll, parent=None):
    """Wire-only guide object built from points and edges (never rendered, never selectable)."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, edges, [])
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    coll.objects.link(obj)
    obj[IR.P_KIND] = "guide"
    obj.hide_render = True
    obj.hide_select = True
    obj.display_type = "WIRE"
    if parent is not None:
        obj.parent = parent
    return obj


def ensure_screen_guides(scene, root, width, height, band_height=16, safe_margin=8):
    """Display frame, safe area and the firmware's band rows as an overlay (never rendered or exported)."""
    coll = ensure_collection(scene, COLL_GUIDES, ensure_collection(scene, COLL_ROOT))
    for child in list(root.children):
        if child.get(IR.P_KIND) == "guide":
            bpy.data.objects.remove(child, do_unlink=True)
    z = -0.5
    frame = [(0, 0, z), (width, 0, z), (width, -height, z), (0, -height, z)]
    loop = [(0, 1), (1, 2), (2, 3), (3, 0)]
    _edge_object("FM1 Guide Display", frame, loop, coll, root)
    if safe_margin and safe_margin * 2 < min(width, height):
        m = safe_margin
        _edge_object("FM1 Guide Safe Area", [(m, -m, z), (width - m, -m, z), (width - m, -(height - m), z), (m, -(height - m), z)], loop, coll, root)
    if band_height and band_height > 0:
        points, edges = [], []
        for row in range(band_height, height, band_height):
            points += [(0, -row, z), (width, -row, z)]
            edges.append((len(points) - 2, len(points) - 1))
        if points:
            _edge_object("FM1 Guide Bands", points, edges, coll, root)


def setup_scene(scene, width=240, height=240, color_format="rgb565", band_height=16, safe_margin=8, fps=FC.DEFAULT_FPS):
    """Orthographic camera matching the display (1 unit = 1 pixel), pixel snapping, guides."""
    data = get_passthrough(scene)
    data["display"] = {"width": int(width), "height": int(height), "colorFormat": color_format}
    data.setdefault("limits", {})
    if band_height:
        data["limits"]["bandHeight"] = int(band_height)
    set_passthrough(scene, data)
    scene["fm1box_safe_margin"] = int(safe_margin)
    scene.unit_settings.system = "NONE"
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    scene.render.fps = int(fps)
    scene.render.fps_base = 1.0
    scene.frame_start = FC.FRAME_START
    ts = scene.tool_settings
    ts.use_snap = True
    try:
        ts.snap_elements = {"INCREMENT"}
        ts.use_snap_grid_absolute = True
    except (TypeError, AttributeError):
        pass  # snapping API differs between Blender versions; the "Snap to pixels" operator always works
    root_coll = ensure_collection(scene, COLL_ROOT)
    cam_obj = next((o for o in scene.objects if o.get(IR.P_KIND) == "camera"), None)
    if cam_obj is None:
        cam = bpy.data.cameras.new("fBox Camera")
        cam_obj = bpy.data.objects.new("fBox Camera", cam)
        root_coll.objects.link(cam_obj)
        cam_obj[IR.P_KIND] = "camera"
    cam = cam_obj.data
    cam.type = "ORTHO"
    cam.ortho_scale = float(max(width, height))
    cam.clip_start = 0.1
    cam.clip_end = 2000.0
    cam_obj.location = (width / 2.0, -height / 2.0, 1000.0)
    cam_obj.rotation_euler = (0.0, 0.0, 0.0)
    scene.camera = cam_obj
    for root in screen_roots(scene):
        ensure_screen_guides(scene, root, width, height, band_height, safe_margin)
    return cam_obj


def screen_roots(scene):
    """Screen root Empties of the scene in screen order."""
    roots = [o for o in scene.objects if o.get(IR.P_KIND) == "screen"]
    return sorted(roots, key=lambda o: (int(o.get(IR.P_ORDER, 0)), o.location.x, o.name))


def has_widgets(root):
    """True when any object below the screen root is a widget."""
    return any(is_widget(o) for o in root.children_recursive)


def new_screen(scene, screen_id=None, name="Screen", index=None, auto=False):
    """Create a screen root Empty (with guides) to the right of the existing screens and return it."""
    display = display_of(scene)
    roots = screen_roots(scene)
    index = len(roots) if index is None else index
    coll = ensure_collection(scene, "FM1 %s" % name, ensure_collection(scene, COLL_ROOT))
    root = bpy.data.objects.new("FM1 Screen %s" % name, None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 4.0
    coll.objects.link(root)
    root[IR.P_KIND] = "screen"
    root[IR.P_ID] = screen_id or IR.new_id("scr")
    root[IR.P_NAME] = name
    root[IR.P_OBJNAME] = root.name
    root[IR.P_ORDER] = index
    root[IR.P_SCREEN] = IR.dumps_compact({"kind": "screen", "background": "#000000"})
    if auto:
        root[P_AUTO] = 1
    root.location = (index * (display["width"] + SCREEN_GAP), 0.0, 0.0)
    limits = get_passthrough(scene).get("limits") or {}
    ensure_screen_guides(scene, root, display["width"], display["height"], limits.get("bandHeight", 16), int(scene.get("fm1box_safe_margin", 8)))
    return root


def screen_root_of(obj):
    """The screen root an object belongs to (walking up its parents), or None."""
    cur = obj
    while cur is not None:
        if cur.get(IR.P_KIND) == "screen":
            return cur
        cur = cur.parent
    return None


# ---------------------------------------------------------------------------------------------
# Animation plumbing (legacy actions on Blender 3.6 - 4.x; slotted/layered actions on Blender 5.x)
# ---------------------------------------------------------------------------------------------

def blender_version():
    """Blender's version as plain "MAJOR.MINOR.PATCH" (no "Release Candidate"/"Alpha" suffix).

    ``bpy.app.version_string`` carries a cycle label on pre-release builds (e.g. "5.3.1 Release Candidate");
    the IR records the numeric version so it compares equal to what fBox's Blender detection reports.
    """
    return "%d.%d.%d" % tuple(bpy.app.version[:3])


def action_fcurves(action):
    """All F-curves of an Action (legacy actions, and the channel bags of layered actions in Blender 5)."""
    curves = getattr(action, "fcurves", None)
    if curves is not None:
        return list(curves)
    out = []  # Blender 5.x: layered actions only
    for layer in getattr(action, "layers", []):
        for strip in layer.strips:
            for bag in getattr(strip, "channelbags", []):
                out.extend(bag.fcurves)
    return out


def object_actions(obj):
    """Actions used by an object: the active one first, then those on its NLA strips."""
    out = []
    ad = obj.animation_data
    if ad is None:
        return out
    if ad.action is not None:
        out.append(ad.action)
    for track in ad.nla_tracks:
        for strip in track.strips:
            if strip.action is not None and strip.action not in out:
                out.append(strip.action)
    return out


def _is_layered(action):
    """True when the Action has no legacy ``fcurves`` collection (Blender 5.x slotted/layered actions)."""
    return getattr(action, "fcurves", None) is None


def _action_slot(action, obj):
    """The Action slot that animates ``obj`` (Blender 5.x), created when missing.

    Args:
        action: a layered ``bpy.types.Action``.
        obj: the object the slot is for; the slot is named after the object and has id type OBJECT.
    Returns:
        The ``ActionSlot`` (reused when one with the object's name exists, else the first OBJECT slot).
    """
    for slot in action.slots:
        if slot.target_id_type == "OBJECT" and slot.name_display == obj.name:
            return slot
    for slot in action.slots:
        if slot.target_id_type == "OBJECT":
            return slot
    return action.slots.new(id_type="OBJECT", name=obj.name)


def _channelbag(action, obj):
    """The F-curve container of ``obj``'s slot in a layered Action, creating layer, keyframe strip and bag as needed."""
    slot = _action_slot(action, obj)
    layer = action.layers[0] if len(action.layers) else action.layers.new("Layer")
    strip = layer.strips[0] if len(layer.strips) else layer.strips.new(type="KEYFRAME")
    return strip.channelbag(slot, ensure=True)


def _write_curves(action, obj, curves):
    """Replace an Action's F-curves with the given channel descriptions (creating custom properties they animate).

    Works with legacy actions (``action.fcurves``, Blender 3.6 - 4.x) and with layered actions (Blender 5.x),
    where the curves go into the channel bag of the object's slot.

    Args:
        action: the ``bpy.types.Action`` to rewrite (its existing curves are removed).
        obj: the object the curves animate; custom properties named by ``["..."]`` paths are created on it.
        curves: channel descriptions from ``fcurves.tracks_to_curves`` (data_path, array_index, keys).
    Side effects:
        Removes and creates F-curves; on Blender 5.x may create a slot, layer, keyframe strip and channel bag.
    """
    container = _channelbag(action, obj).fcurves if _is_layered(action) else action.fcurves
    for fc in list(container):
        container.remove(fc)
    for curve in curves:
        path = curve["data_path"]
        if path.startswith('["') and curve["keys"]:
            name = path[2:-2]
            if name not in obj:
                obj[name] = float(curve["keys"][0]["value"])
        fc = container.new(path, index=curve["array_index"])
        fc.keyframe_points.add(len(curve["keys"]))
        for point, key in zip(fc.keyframe_points, curve["keys"]):
            point.co = (key["frame"], key["value"])
            point.interpolation = key["interpolation"]
            point.easing = key["easing"]
            point.handle_left_type = "AUTO"
            point.handle_right_type = "AUTO"
        fc.update()


def _attach_action(obj, action, motion_id, frame_start):
    """Make the Action the object's active one, or store it on a muted NLA track when another is active.

    On Blender 5.x the object's Action slot is assigned as well, so the curves actually animate the object.

    Args:
        obj: the animated object.
        action: the Action written by ``_write_curves``.
        motion_id: fBox motion id, used to name the NLA track.
        frame_start: scene frame where an NLA strip starts.
    """
    if action in object_actions(obj):
        return
    ad = obj.animation_data_create()
    layered = _is_layered(action)
    if ad.action is None:
        ad.action = action
        if layered:
            ad.action_slot = _action_slot(action, obj)
        return
    track = ad.nla_tracks.new()
    track.name = "FM1:%s" % motion_id
    strip = track.strips.new(action.name, int(frame_start), action)
    if layered:
        strip.action_slot = _action_slot(action, obj)
    track.mute = True  # extra motions are stored, not blended into the pose


def _detach_action(obj, action):
    """Remove the Action from the object (active slot and any NLA track that uses it)."""
    ad = obj.animation_data
    if ad is None:
        return
    if ad.action == action:
        ad.action = None
    for track in list(ad.nla_tracks):
        if any(strip.action == action for strip in track.strips):
            ad.nla_tracks.remove(track)


def _read_curves(action):
    """An Action's F-curves as plain channel descriptions for fcurves.curves_to_tracks."""
    curves = []
    for fc in action_fcurves(action):
        keys = [{"frame": p.co[0], "value": p.co[1], "interpolation": p.interpolation, "easing": p.easing} for p in fc.keyframe_points]
        curves.append({"data_path": fc.data_path, "array_index": fc.array_index, "keys": keys})
    return curves


def ensure_layer(scene, target):
    """The proxy Empty for a motion layer target (from / to / sprite), created on first use."""
    for obj in scene.objects:
        if obj.get(IR.P_KIND) == "layer" and obj.get(IR.P_ID) == target:
            return obj
    coll = ensure_collection(scene, COLL_LAYERS, ensure_collection(scene, COLL_ROOT))
    display = display_of(scene)
    obj = bpy.data.objects.new("FM1 Layer %s" % target, None)
    obj.empty_display_type = "ARROWS"
    obj.empty_display_size = 8.0
    coll.objects.link(obj)
    obj[IR.P_KIND] = "layer"
    obj[IR.P_ID] = target
    obj[IR.P_W] = float(display["width"])
    obj[IR.P_H] = float(display["height"])
    return obj


# ---------------------------------------------------------------------------------------------
# Import: IR -> scene
# ---------------------------------------------------------------------------------------------

class _ImportCtx:
    """State of one import: the IR, objects matched by fm1box_id, what was created or updated."""
    def __init__(self, scene, doc, exchange_dir):
        """Index the scene's existing screens and widgets by id and note which widgets are animated."""
        self.scene = scene
        self.doc = doc
        self.exchange_dir = exchange_dir
        self.assets = {a["id"]: a for a in doc.get("assets", [])}
        self.widgets = {}
        self.screens = {}
        for obj in scene.objects:
            if obj.get(IR.P_KIND) == "screen" and obj.get(IR.P_ID):
                self.screens.setdefault(obj[IR.P_ID], obj)
            elif is_widget(obj) and obj.get(IR.P_ID):
                self.widgets.setdefault(obj[IR.P_ID], obj)
        self.created = []
        self.updated = []
        self.diagnostics = []
        self.animated = {}
        for motion in doc.get("motions", []):
            for track in motion.get("tracks", []):
                self.animated.setdefault(track["target"], set()).add(track["property"])


def _apply_metadata(obj, w):
    """Write a widget's semantic metadata (type, id, name, props, focus, component, bindings, visible/locked) to custom properties."""
    obj[IR.P_KIND] = "widget"
    obj[IR.P_TYPE] = w["type"]
    obj[IR.P_ID] = w["id"]
    obj[IR.P_NAME] = w.get("name", "")
    obj[IR.P_PROPS] = IR.dumps_compact(w.get("props") or {})
    obj[IR.P_FOCUS] = int(w["focusIndex"]) if w.get("focusIndex") is not None else -1
    if w.get("componentId"):
        obj[IR.P_COMPONENT] = w["componentId"]
    elif IR.P_COMPONENT in obj:
        del obj[IR.P_COMPONENT]
    wanted = {IR.BINDING_PREFIX + prop: IR.binding_to_text(b) for prop, b in (w.get("bindings") or {}).items()}
    for key in [k for k in obj.keys() if k.startswith(IR.BINDING_PREFIX) and k not in wanted]:
        del obj[key]
    for key, text in wanted.items():
        obj[key] = text
    # visible=False means "not drawn on the device": the object stays visible and editable in the viewport.
    obj.hide_render = not w.get("visible", True)
    obj.hide_select = bool(w.get("locked", False))


def _sync_text_decoration(ctx, obj, w, coll):
    """A non-exported text object so a text widget reads as text in the viewport."""
    deco = next((c for c in obj.children if c.get(IR.P_KIND) == "decoration"), None)
    text = (w.get("props") or {}).get("text")
    rect = w["rect"]
    if w["type"] != "text" or not isinstance(text, str) or rect["w"] <= 0 or rect["h"] <= 0 or not obj.get(P_MANAGED):
        if deco is not None:
            bpy.data.objects.remove(deco, do_unlink=True)
        return
    if deco is None:
        curve = bpy.data.curves.new("FM1 text %s" % w["id"], "FONT")
        deco = bpy.data.objects.new("FM1 Text %s" % w.get("name", w["id"]), curve)
        coll.objects.link(deco)
        deco[IR.P_KIND] = "decoration"
        deco.parent = obj
        deco.hide_select = True
        deco.hide_render = True
    deco.data.body = text
    size = 8.0 * float((w.get("props") or {}).get("scale", 1) or 1)
    deco.data.size = 1.0
    deco.scale = (size / rect["w"], size / rect["h"], 1.0)
    deco.location = (0.0, -min(1.0, size / rect["h"]), 0.001)
    obj[P_TEXT_SYNC] = text
    color = _color_material((w.get("props") or {}).get("color", ""))
    if color is not None:
        if len(deco.data.materials) == 0:
            deco.data.materials.append(color)
        else:
            deco.data.materials[0] = color
    obj.display_type = "WIRE"


def _sync_widget(ctx, w, parent, coll, index, depth):
    """Create or update the object for IR widget `w` (and its children) under `parent`; returns the object."""
    obj = ctx.widgets.get(w["id"])
    block = w.get("blender") or {}
    rect = w["rect"]
    is_group = w["type"] == "group"
    created = obj is None
    if created:
        if is_group:
            obj = bpy.data.objects.new("FM1 group", None)
            obj.empty_display_type = "PLAIN_AXES"
            obj.empty_display_size = 2.0
        else:
            obj = bpy.data.objects.new("FM1 widget", _quad_mesh("FM1 mesh %s" % w["id"], ellipse=(w["type"] == "ellipse")))
        obj[P_MANAGED] = 1
        ctx.widgets[w["id"]] = obj
        ctx.created.append(w["id"])
    else:
        ctx.updated.append(w["id"])
    _link_only(obj, coll)
    if obj.parent != parent:
        obj.parent = parent
        obj.matrix_parent_inverse = Matrix.Identity(4)
    z = (index + 1) * (Z_STEP if depth == 0 else CHILD_Z_STEP)
    managed = bool(obj.get(P_MANAGED))
    if managed:
        obj.location = (float(rect["x"]), -float(rect["y"]), z)
        if obj.type == "MESH":
            obj.scale = (float(rect["w"]), float(rect["h"]), 1.0)
        else:
            obj[IR.P_W] = float(rect["w"])
            obj[IR.P_H] = float(rect["h"])
    else:
        # An artist's own object: move / scale it by the change fBox made, never rebuild it.
        current = measure_rect(obj, {}, [])
        obj.location.x += float(rect["x"]) - current["x"]
        obj.location.y -= float(rect["y"]) - current["y"]
        if current["w"] > 0 and current["h"] > 0 and not obj.get(IR.P_RENDER):
            obj.scale.x *= float(rect["w"]) / current["w"]
            obj.scale.y *= float(rect["h"]) / current["h"]
    rotation = block.get("rotation")
    if created and isinstance(rotation, list) and len(rotation) == 3:
        obj.rotation_euler = Euler([float(v) for v in rotation])
    wanted_name = block.get("object") if isinstance(block.get("object"), str) and block.get("object") else (w.get("name") or w["id"])
    if created or obj.get(IR.P_OBJNAME) == obj.name:
        if obj.name != wanted_name:
            obj.name = wanted_name[:63]
        obj[IR.P_OBJNAME] = obj.name
    _apply_metadata(obj, w)
    if w["id"] in ctx.animated:
        obj[IR.P_REST] = IR.dumps_compact([rect["x"], rect["y"], rect["w"], rect["h"]])
    elif IR.P_REST in obj:
        del obj[IR.P_REST]
    if isinstance(block.get("props"), dict):
        for key, value in block["props"].items():
            if isinstance(key, str) and not key.startswith(IR.RESERVED_PREFIX) and _simple(value) is not None:
                obj[key] = value
    if managed and obj.type == "MESH":
        props = w.get("props") or {}
        mat = None
        asset = ctx.assets.get(props.get("assetId")) if isinstance(props.get("assetId"), str) else None
        if asset is not None:
            mat = _image_material(asset, ctx.exchange_dir)
        if mat is None and isinstance(block.get("material"), str):
            mat = bpy.data.materials.get(block["material"])
        if mat is None:
            for key in ("fill", "color", "bg", "track"):
                mat = _color_material(props.get(key, ""))
                if mat is not None:
                    break
        _set_material(obj, mat)
        _sync_text_decoration(ctx, obj, w, coll)
    if is_group or w.get("children"):
        wanted = set()
        for i, child in enumerate(IR.sort_by_z(w.get("children") or [])):
            wanted.add(child["id"])
            _sync_widget(ctx, child, obj, coll, i, depth + 1)
    return obj


def _apply_motions(ctx, fps, frame_start):
    """Write each motion's tracks into one Action per (motion, target) and detach Actions of deleted motions."""
    wanted = {}
    for motion in ctx.doc.get("motions", []):
        for track in motion.get("tracks", []):
            wanted.setdefault((motion["id"], track["target"]), []).append(track)
    for (motion_id, target), tracks in wanted.items():
        if target in IR.LAYER_TARGETS:
            obj = ensure_layer(ctx.scene, target)
        else:
            obj = ctx.widgets.get(target)
        if obj is None:
            continue  # widget of a screen that is not in this IR: its tracks stay in the passthrough
        action = next((a for a in object_actions(obj) if a.get(IR.P_MOTION) == motion_id), None)
        if action is None:
            action = bpy.data.actions.new("FM1:%s:%s" % (motion_id, target))
        action[IR.P_MOTION] = motion_id
        action.use_fake_user = True
        _write_curves(action, obj, FC.tracks_to_curves(tracks, fps, frame_start, _sized_by_scale(obj)))
        _attach_action(obj, action, motion_id, frame_start)
    # Motions fBox deleted (or tracks it removed) must not linger on objects it knows about.
    known = {m["id"] for m in get_passthrough(ctx.scene).get("motions", [])}
    for target, obj in list(ctx.widgets.items()) + [(o.get(IR.P_ID), o) for o in ctx.scene.objects if o.get(IR.P_KIND) == "layer"]:
        for action in object_actions(obj):
            motion_id = action.get(IR.P_MOTION)
            if motion_id and motion_id in known and (motion_id, target) not in wanted:
                _detach_action(obj, action)


def import_ir(scene, doc, exchange_dir=None, prune=False):
    """Build or update the scene from a (checked) IR document. Returns a result dict."""
    IR.check_ir(doc)
    display = doc["display"]
    limits = doc.get("limits") or {}
    previous = get_passthrough(scene)
    if not any(o.get(IR.P_KIND) == "camera" for o in scene.objects) or previous.get("display") != display:
        setup_scene(scene, display["width"], display["height"], display.get("colorFormat", "rgb565"), limits.get("bandHeight", 16), int(scene.get("fm1box_safe_margin", 8)))
    fps = scene.render.fps / scene.render.fps_base
    ctx = _ImportCtx(scene, doc, exchange_dir)
    root_coll = ensure_collection(scene, COLL_ROOT)
    seen = set()
    for index, screen in enumerate(doc["screens"]):
        root = ctx.screens.get(screen["id"])
        name = screen.get("name", screen["id"])
        block = screen.get("blender") or {}
        if root is None:
            # Reuse the empty placeholder screen "Set up FM-1 scene" made instead of leaving it beside the real ones.
            root = next((r for r in screen_roots(scene) if r.get(P_AUTO) and not has_widgets(r)), None)
            if root is not None:
                del root[P_AUTO]
                root[IR.P_ID] = screen["id"]
                root.name = ("FM1 Screen %s" % name)[:63]
                root[IR.P_OBJNAME] = root.name
            else:
                root = new_screen(scene, screen["id"], name, len(ctx.screens))
            ctx.screens[screen["id"]] = root
            location = block.get("location")
            if isinstance(location, list) and len(location) == 3:
                root.location = [float(v) for v in location]
        coll = root.users_collection[0] if root.users_collection else ensure_collection(scene, "FM1 %s" % name, root_coll)
        root[IR.P_NAME] = name
        root[IR.P_SCREEN] = IR.dumps_compact({k: screen[k] for k in ("kind", "background", "instrumentId", "notes") if screen.get(k) is not None})
        for i, w in enumerate(IR.sort_by_z(screen.get("widgets", []))):
            _sync_widget(ctx, w, root, coll, i, 0)
        seen.update(w["id"] for w in IR.flatten_widgets(screen.get("widgets", [])))
    orphans = []
    for wid, obj in list(ctx.widgets.items()):
        root = screen_root_of(obj)
        if wid in seen or root is None or root.get(IR.P_ID) not in {s["id"] for s in doc["screens"]}:
            continue
        orphans.append(obj.name)
        if prune:
            bpy.data.objects.remove(obj, do_unlink=True)
            del ctx.widgets[wid]
    _apply_motions(ctx, fps, scene.frame_start)
    longest = max([m.get("durationMs", 0) for m in doc.get("motions", [])] + [0])
    if longest > 0:
        scene.frame_end = max(scene.frame_start + 1, int(round(FC.ms_to_frame(longest, fps, scene.frame_start))))
    camera_block = (doc.get("blender") or {}).get("camera")
    if isinstance(camera_block, dict) and scene.camera is not None and scene.camera.get(IR.P_KIND) == "camera":
        cam = scene.camera
        if isinstance(camera_block.get("location"), list) and len(camera_block["location"]) == 3:
            cam.location = [float(v) for v in camera_block["location"]]
        if isinstance(camera_block.get("orthoScale"), (int, float)) and cam.data.type == "ORTHO":
            cam.data.ortho_scale = float(camera_block["orthoScale"])
    set_passthrough(scene, {
        "project": doc.get("project") or {}, "display": display, "limits": limits,
        "components": doc.get("components", []), "assets": doc.get("assets", []), "motions": doc.get("motions", []),
        "screenOrder": [s["id"] for s in doc["screens"]],
    })
    bpy.context.view_layer.update()
    return {"created": ctx.created, "updated": ctx.updated, "orphans": orphans, "pruned": bool(prune), "diagnostics": ctx.diagnostics,
            "screens": len(doc["screens"]), "widgets": len(seen)}


# ---------------------------------------------------------------------------------------------
# Export: scene -> IR
# ---------------------------------------------------------------------------------------------

def _corners(obj):
    """Bounding-box corners of an object in its local space (mesh vertices when cheap, else bound_box)."""
    if obj.type == "MESH" and len(obj.data.vertices) <= 20000:
        if len(obj.data.vertices) == 0:
            return [Vector((0, 0, 0))]
        xs = [v.co.x for v in obj.data.vertices]
        ys = [v.co.y for v in obj.data.vertices]
        zs = [v.co.z for v in obj.data.vertices]
        return [Vector((x, y, z)) for x in (min(xs), max(xs)) for y in (min(ys), max(ys)) for z in (min(zs), max(zs))]
    if obj.type == "EMPTY":
        return [Vector((0, 0, 0))]
    return [Vector(c) for c in obj.bound_box]


def measure_rect(obj, animated, derived_tracks, include_children=False, evaluated=False):
    """Pixel rect of an object in its parent's space.

    Matrices are composed from the objects' own transform channels (see render.world_matrix) rather than
    read from the dependency graph: objects disabled in the viewport are not evaluated by Blender and
    would otherwise measure as a unit box at the origin. `evaluated=True` (render-marked 3D objects that
    are visible) uses Blender's evaluated matrices so constraints and rigs are honoured.
    """
    to_parent = R.world_matrix(obj.parent, evaluated).inverted() if obj.parent is not None else Matrix.Identity(4)
    if obj.type == "EMPTY" and not include_children:
        origin = (to_parent @ R.world_matrix(obj, evaluated)).translation
        rect = {"x": IR.clean_number(origin.x), "y": IR.clean_number(-origin.y),
                "w": IR.clean_number(obj.get(IR.P_W, 0.0)), "h": IR.clean_number(obj.get(IR.P_H, 0.0))}
    else:
        items = [obj] + (list(obj.children_recursive) if include_children else [])
        xs, ys = [], []
        for item in items:
            if item.get(IR.P_KIND) in ("guide", "decoration") or (item is not obj and item.type not in ("MESH", "CURVE", "FONT", "SURFACE", "META")):
                continue
            matrix = to_parent @ R.world_matrix(item, evaluated)
            for corner in _corners(item):
                point = matrix @ corner
                xs.append(point.x)
                ys.append(point.y)
        if not xs:
            origin = (to_parent @ R.world_matrix(obj, evaluated)).translation
            xs, ys = [origin.x], [origin.y]
        rect = IR.rect_from_bounds(min(xs), max(xs), min(ys), max(ys))
    rest = None
    if obj.get(IR.P_REST):
        try:
            rest = json.loads(obj[IR.P_REST])
        except ValueError:
            rest = None
    for i, key in enumerate(("x", "y", "w", "h")):
        if key not in animated:
            continue
        if isinstance(rest, list) and len(rest) == 4:
            rect[key] = IR.clean_number(rest[i])
        else:
            track = next((t for t in derived_tracks if t["property"] == key and t["keyframes"]), None)
            if track is not None:
                rect[key] = track["keyframes"][0]["value"]
    return rect


def _widget_bindings(obj, diagnostics):
    """Bindings stored in fm1box_binding_* properties; invalid ones are skipped with a diagnostic."""
    out = {}
    for key in sorted(k for k in obj.keys() if k.startswith(IR.BINDING_PREFIX)):
        binding, error = IR.text_to_binding(obj[key] if isinstance(obj[key], str) else "")
        if binding is None:
            diagnostics.append({"code": "invalid_binding", "severity": "warning", "target": obj.get(IR.P_ID, obj.name),
                                "message": '"%s": %s is ignored: %s.' % (obj.name, key, error)})
            continue
        out[key[len(IR.BINDING_PREFIX):]] = binding
    return out


def _blender_block(obj):
    """Opaque Blender-side state of a widget object (name, material, rotation, render mark, extra custom properties)."""
    block = {"object": obj.name}
    if obj.type == "MESH" and obj.data.materials and obj.data.materials[0] is not None:
        block["material"] = obj.data.materials[0].name
    rot = [IR.clean_number(v, 6) for v in obj.rotation_euler]
    if any(rot):
        block["rotation"] = rot
    if obj.get(IR.P_RENDER):
        block["renderAsAsset"] = True
    if not obj.get(P_MANAGED):
        block["type"] = obj.type
    extra = {}
    for key in sorted(obj.keys()):
        if key.startswith(IR.RESERVED_PREFIX) or key.startswith("_"):
            continue
        value = _simple(obj[key])
        if value is not None:
            extra[key] = value
    if extra:
        block["props"] = extra
    return block


class _ExportCtx:
    """State of one export: options, diagnostics, animation read from Actions, assets and rendered files."""
    def __init__(self, scene, exchange_dir, options):
        """Start an export of `scene` into `exchange_dir` with the given options."""
        self.scene = scene
        self.exchange_dir = exchange_dir
        self.options = options
        self.diagnostics = []
        self.derived = {}
        self.tracks_by_target = {}
        self.present = set()
        self.assets = {}
        self.rendered = []
        self.fps = scene.render.fps / scene.render.fps_base


def _collect_animation(ctx, obj, target, baked=False):
    """Read the object's Actions into motion tracks. `baked`: the object is rendered as a sprite strip,
    so channels the device cannot animate (rotation ...) are baked into the frames, not reported."""
    ctx.present.add(target)
    tracks_all = []
    for action in object_actions(obj):
        motion_id = action.get(IR.P_MOTION)
        if not motion_id:
            motion_id = IR.new_id("mot")
            action[IR.P_MOTION] = motion_id
        tracks, diags = FC.curves_to_tracks(target, _read_curves(action), ctx.fps, ctx.scene.frame_start, _sized_by_scale(obj), label=obj.name)
        ctx.diagnostics.extend(d for d in diags if not (baked and d["code"] == "unsupported_channel"))
        entry = ctx.derived.setdefault(motion_id, {"name": action.name, "targets": {}})
        entry["targets"].setdefault(target, [])
        have = {t["property"] for t in entry["targets"][target]}
        entry["targets"][target].extend(t for t in tracks if t["property"] not in have)
        tracks_all.extend(tracks)
    ctx.tracks_by_target[target] = tracks_all
    return tracks_all


def _export_widget(ctx, obj, wid, root, siblings_index):
    """IR widget for one object: type, measured rect, props, bindings, focus, children, rendered asset."""
    marked = bool(obj.get(IR.P_RENDER))
    sprite_frames = max(1, int(obj.get(IR.P_FRAMES, 1) or 1)) if marked else 1
    tracks = _collect_animation(ctx, obj, wid, baked=sprite_frames > 1)
    animated = {t["property"] for t in tracks}
    wtype = obj.get(IR.P_TYPE) or ("image" if marked else "custom")
    props, error = IR.parse_props(obj.get(IR.P_PROPS, ""))
    if error:
        ctx.diagnostics.append({"code": "invalid_props", "severity": "warning", "target": wid, "message": '"%s": %s; props exported empty.' % (obj.name, error)})
    name = obj.get(IR.P_NAME) if (obj.get(IR.P_NAME) is not None and obj.get(IR.P_OBJNAME) == obj.name) else obj.name
    if marked:
        if wtype not in ("image", "icon"):
            wtype = "image"
        evaluated = R.is_evaluated(obj)
        rect = measure_rect(obj, animated, tracks, include_children=True, evaluated=evaluated)
        if sprite_frames > 1:
            # A sprite strip needs one cell size for all frames: the union of the object's extent.
            before = ctx.scene.frame_current
            for frame in range(ctx.scene.frame_start, ctx.scene.frame_start + sprite_frames):
                ctx.scene.frame_set(frame)
                r = measure_rect(obj, animated, tracks, include_children=True, evaluated=evaluated)
                x0, y0 = min(rect["x"], r["x"]), min(rect["y"], r["y"])
                x1, y1 = max(rect["x"] + rect["w"], r["x"] + r["w"]), max(rect["y"] + rect["h"], r["y"] + r["h"])
                rect = {"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0}
            ctx.scene.frame_set(before)
        rect = IR.snap_rect(rect, outward=True)
        asset = R.asset_for(ctx, obj, wid, rect, root)
        if asset is not None:
            props = dict(props)
            props["assetId"] = asset["id"]
    else:
        rect = measure_rect(obj, animated, tracks)
        if wtype == "text" and obj.get(P_MANAGED):
            deco = next((c for c in obj.children if c.get(IR.P_KIND) == "decoration"), None)
            if deco is not None and deco.type == "FONT" and deco.data.body != obj.get(P_TEXT_SYNC, deco.data.body):
                props = dict(props)
                props["text"] = deco.data.body  # the artist retyped the text in Blender
    w = {
        "id": wid, "type": wtype, "name": name, "rect": rect, "z": siblings_index,
        "visible": not obj.hide_render, "locked": bool(obj.hide_select),
        "props": props, "bindings": _widget_bindings(obj, ctx.diagnostics),
    }
    focus = obj.get(IR.P_FOCUS, -1)
    if isinstance(focus, (int, float)) and int(focus) >= 0:
        w["focusIndex"] = int(focus)
    if obj.get(IR.P_COMPONENT):
        w["componentId"] = obj[IR.P_COMPONENT]
    if wtype == "group" and not marked:
        w["children"] = _export_children(ctx, obj, root)
    w["blender"] = _blender_block(obj)
    return w


def _export_children(ctx, parent, root):
    """IR widgets for the widget children of `parent`, ordered back to front by their local Z."""
    kids = [c for c in parent.children if is_widget(c)]
    kids.sort(key=lambda o: (round(R.local_matrix(o).translation.z, 5), o.name))
    out = []
    for index, child in enumerate(kids):
        out.append(_export_widget(ctx, child, ctx.ids[child.name], root, index))
    return out


def _assign_ids(scene):
    """Give every widget object a unique fm1box_id (duplicates from Shift+D get fresh ones); returns {object name: id}."""
    widgets = [o for o in scene.objects if is_widget(o)]
    widgets.sort(key=lambda o: o.name)
    entries = [(o.get(IR.P_ID) or None, o.get(IR.P_OBJNAME) == o.name) for o in widgets]
    ids = IR.dedupe_ids(entries)
    out = {}
    for obj, wid in zip(widgets, ids):
        if obj.get(IR.P_ID) != wid:
            obj[IR.P_ID] = wid
            obj[IR.P_NAME] = obj.name
            obj[IR.P_OBJNAME] = obj.name
        elif IR.P_OBJNAME not in obj:
            obj[IR.P_OBJNAME] = obj.name
            obj[IR.P_NAME] = obj.name
        if obj.get(IR.P_KIND) != "widget":
            obj[IR.P_KIND] = "widget"
        out[obj.name] = wid
    return out


def export_ir(scene, exchange_dir=None, render=False, engine="BLENDER_WORKBENCH", antialias=False, nearest=True, quantize_preview=True, write=True, now=None):
    """Read the scene into an IR document (and write `<exchange>/blender.ir.json` unless write=False)."""
    bpy.context.view_layer.update()
    options = {"render": render, "engine": engine, "antialias": antialias, "nearest": nearest, "quantize_preview": quantize_preview}
    ctx = _ExportCtx(scene, exchange_dir, options)
    passthrough = get_passthrough(scene)
    display = display_of(scene)
    ctx.assets = {a["id"]: a for a in passthrough.get("assets", []) if isinstance(a, dict) and a.get("id")}
    ctx.asset_order = [a["id"] for a in passthrough.get("assets", []) if isinstance(a, dict) and a.get("id")]
    roots = screen_roots(scene)
    loose = [o for o in scene.objects if is_widget(o) and screen_root_of(o) is None]
    if loose and not roots:
        roots = [new_screen(scene, None, "Screen 1", 0)]
    for obj in loose:  # marked objects outside any screen join the first one, keeping their place
        world = R.world_matrix(obj)
        obj.parent = roots[0]
        obj.matrix_parent_inverse = Matrix.Identity(4)
        obj.matrix_basis = R.world_matrix(roots[0]).inverted() @ world
    if loose:
        bpy.context.view_layer.update()
    ctx.ids = _assign_ids(scene)
    order = {sid: i for i, sid in enumerate(passthrough.get("screenOrder") or [])}
    roots.sort(key=lambda o: (order.get(o.get(IR.P_ID), len(order) + int(o.get(IR.P_ORDER, 0))), o.location.x, o.name))
    doc = IR.new_ir(passthrough.get("project"), display, "blender",
                    (now or datetime.datetime.now(datetime.timezone.utc)).strftime("%Y-%m-%dT%H:%M:%S.000Z"), blender_version())
    doc["limits"] = passthrough.get("limits") or {}
    for root in roots:
        if root.get(P_AUTO):
            if not has_widgets(root):
                continue  # an untouched placeholder is not a screen of the project
            del root[P_AUTO]
        try:
            meta = json.loads(root.get(IR.P_SCREEN, "") or "{}")
        except ValueError:
            meta = {}
        name = root.get(IR.P_NAME) if root.get(IR.P_NAME) is not None else root.name
        widgets = _export_children(ctx, root, root)
        screen = {"id": root.get(IR.P_ID) or IR.new_id("scr"), "name": name, "kind": meta.get("kind", "screen"), "background": meta.get("background", "#000000")}
        root[IR.P_ID] = screen["id"]
        for key in ("instrumentId", "notes"):
            if meta.get(key) is not None:
                screen[key] = meta[key]
        screen["widgets"] = widgets
        screen["focusOrder"] = IR.focus_order(widgets)
        screen["blender"] = {"object": root.name, "location": [IR.clean_number(v) for v in root.location]}
        doc["screens"].append(screen)
    for layer in [o for o in scene.objects if o.get(IR.P_KIND) == "layer" and o.get(IR.P_ID) in IR.LAYER_TARGETS]:
        _collect_animation(ctx, layer, layer[IR.P_ID])
    motions, diags = FC.assemble_motions(passthrough.get("motions", []), ctx.derived, ctx.present)
    ctx.diagnostics.extend(diags)
    doc["motions"] = motions
    doc["components"] = passthrough.get("components", [])
    doc["assets"] = [ctx.assets[i] for i in ctx.asset_order if i in ctx.assets]
    camera = scene.camera
    materials = {}
    for obj in scene.objects:
        for slot in getattr(obj, "material_slots", []):
            mat = slot.material
            if mat is not None and mat.name not in materials:
                materials[mat.name] = {"baseColor": [IR.clean_number(c, 5) for c in mat.diffuse_color], "useNodes": bool(mat.use_nodes)}
    materials = {name: materials[name] for name in sorted(materials)}
    doc["blender"] = {
        "addonVersion": IR.ADDON_VERSION,
        "scene": {"name": scene.name, "fps": IR.clean_number(ctx.fps), "frameStart": int(scene.frame_start), "frameEnd": int(scene.frame_end)},
        "camera": None if camera is None else {
            "name": camera.name, "type": camera.data.type, "orthoScale": IR.clean_number(camera.data.ortho_scale),
            "location": [IR.clean_number(v) for v in camera.location], "rotation": [IR.clean_number(v, 6) for v in camera.rotation_euler],
        },
        "materials": materials,
        "unmanagedObjects": sorted(o.name for o in scene.objects if not is_widget(o) and o.get(IR.P_KIND) is None and screen_root_of(o) is None),
    }
    if bpy.data.filepath:
        doc["provenance"]["blendFile"] = os.path.basename(bpy.data.filepath)  # name only, never the local path
    ctx.diagnostics.extend(V.validate_ir(doc))
    doc["diagnostics"] = ctx.diagnostics
    scene[WARNINGS] = json.dumps(ctx.diagnostics[:200])
    if write and exchange_dir:
        IR.write_json_atomic(os.path.join(exchange_dir, IR.FILE_FROM_BLENDER), doc)
    return doc, ctx.rendered


def validate_scene(scene, asset_byte_budget=None):
    """The Validate operator: export without writing or rendering, return the diagnostics."""
    doc, _rendered = export_ir(scene, None, render=False, write=False)
    diagnostics = [d for d in doc["diagnostics"]]
    if asset_byte_budget:
        extra = V.validate_ir(doc, asset_byte_budget)
        known = {(d["code"], d.get("target"), d["message"]) for d in diagnostics}
        diagnostics.extend(d for d in extra if (d["code"], d.get("target"), d["message"]) not in known)
    scene[WARNINGS] = json.dumps(diagnostics[:200])
    return diagnostics
