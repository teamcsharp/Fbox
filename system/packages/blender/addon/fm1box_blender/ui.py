# SPDX-License-Identifier: GPL-3.0-or-later
# fBox Blender add-on -- N-panel, operators and the file-based live link (bpy layer).
"""Sidebar (N-panel) tab "fBox".

Everything here talks to fBox through files in the exchange directory only:
    fm1box.ir.json    written by fBox, read by "Import from fBox" / the live link
    blender.ir.json   written by "Export to fBox" / the live link, read by fBox
No sockets, no network, no subprocesses.
"""
import json
import os
import time

import bpy
from bpy.app.handlers import persistent
from bpy.props import BoolProperty, EnumProperty, IntProperty, PointerProperty, StringProperty

from . import ir as IR
from . import mesh2d as M2
from . import scene as S

LIVE_POLL_SECONDS = 0.5
LIVE_DEBOUNCE_SECONDS = 0.6

_live = {"in_mtime": None, "dirty_at": 0.0, "busy": False, "signature": None, "status": "", "quiet_until": 0.0}


# ---------------------------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------------------------

def _on_live_toggle(self, context):
    """Live-link checkbox changed: start the polling timer or note that the link is off."""
    if self.live_link:
        _live["in_mtime"] = _mtime(_in_path(self))
        _live["dirty_at"] = 0.0
        if not bpy.app.timers.is_registered(_live_tick):
            bpy.app.timers.register(_live_tick, first_interval=LIVE_POLL_SECONDS)
        _live["status"] = "Live link on"
    else:
        _live["status"] = "Live link off"


class FM1BoxSettings(bpy.types.PropertyGroup):
    """Per-scene fBox settings (exchange folder, live link, asset rendering, guides)."""
    exchange_dir: StringProperty(
        name="Exchange folder", subtype="DIR_PATH",
        description="The fBox project's blender/exchange folder (fBox shows the path in its Blender panel)")
    live_link: BoolProperty(
        name="Live link", default=False, update=_on_live_toggle,
        description="Re-import when fBox rewrites fm1box.ir.json and export shortly after the scene changes")
    render_on_export: BoolProperty(name="Render marked objects", default=True, description="Render objects marked 'render as asset' to PNG when exporting")
    render_engine: EnumProperty(name="Engine", items=[
        ("BLENDER_WORKBENCH", "Workbench", "Flat, fast, exact edges"), ("CYCLES", "Cycles", "Path traced (uses your lights)"), ("EEVEE", "EEVEE", "Real-time engine")],
        default="BLENDER_WORKBENCH")
    antialias: BoolProperty(name="Anti-aliasing", default=False, description="Off: one unfiltered sample per pixel (hard edges, best for RGB565)")
    nearest: BoolProperty(name="Nearest filtering", default=True, description="Image textures of rendered objects are sampled without interpolation")
    quantize_preview: BoolProperty(name="RGB565 preview", default=True, description="Also write preview/<asset>.rgb565.png showing the colours the display can reproduce")
    asset_byte_budget: IntProperty(name="Asset budget (bytes)", default=0, min=0, description="0 = use the budget fBox sent with the last import")
    band_height: IntProperty(name="Band rows", default=16, min=1, max=240,
                             description="Height in pixels of the firmware's drawing bands, shown as guide lines")
    safe_margin: IntProperty(name="Safe margin", default=8, min=0, max=64,
                             description="Inset in pixels of the safe-area guide from the display edge")


def _default(obj, key, value):
    """Set a custom property only when it is missing (ID blocks have no setdefault)."""
    if key not in obj:
        obj[key] = value


def _exchange(settings):
    """Absolute exchange folder of the settings ('' when unset)."""
    return bpy.path.abspath(settings.exchange_dir) if settings.exchange_dir else ""


def _in_path(settings):
    """Path of fm1box.ir.json in the exchange folder ('' when the folder is unset)."""
    return os.path.join(_exchange(settings), IR.FILE_FROM_FM1BOX) if settings.exchange_dir else ""


def _mtime(path):
    """Modification time of `path`, or None when it is missing."""
    try:
        return os.path.getmtime(path) if path else None
    except OSError:
        return None


# ---------------------------------------------------------------------------------------------
# Shared actions (operators and the live link both call these)
# ---------------------------------------------------------------------------------------------

def do_import(scene, prune=False):
    """Import fm1box.ir.json from the exchange folder into `scene` (shared by the operator and the live link)."""
    settings = scene.fm1box
    path = _in_path(settings)
    if not path or not os.path.isfile(path):
        raise IR.IrError("not_found", "No %s in the exchange folder. Use Export in fBox's Blender panel first." % IR.FILE_FROM_FM1BOX)
    doc = IR.load_ir(path)
    _live["busy"] = True
    try:
        result = S.import_ir(scene, doc, _exchange(settings), prune=prune)
    finally:
        _live["busy"] = False
        _live["quiet_until"] = time.monotonic() + 0.3
    _live["in_mtime"] = _mtime(path)
    return result


def do_export(scene, render=None, force=True):
    """Export `scene` to blender.ir.json; with force=False an unchanged scene is not rewritten. Returns (doc, rendered, written)."""
    settings = scene.fm1box
    folder = _exchange(settings)
    if not folder:
        raise IR.IrError("not_found", "Set the exchange folder first.")
    _live["busy"] = True
    try:
        doc, rendered = S.export_ir(scene, folder, render=settings.render_on_export if render is None else render, engine=settings.render_engine,
                                    antialias=settings.antialias, nearest=settings.nearest, quantize_preview=settings.quantize_preview, write=False)
        signature = IR.content_signature(doc)
        written = force or signature != _live["signature"]
        if written:
            IR.write_json_atomic(os.path.join(folder, IR.FILE_FROM_BLENDER), doc)
            _live["signature"] = signature
    finally:
        _live["busy"] = False
        _live["quiet_until"] = time.monotonic() + 0.3
    return doc, rendered, written


# ---------------------------------------------------------------------------------------------
# Live link: a timer polls the incoming file's mtime; scene edits trigger a debounced export
# ---------------------------------------------------------------------------------------------

def _live_tick():
    """Live-link timer: import when fBox rewrote its IR, export once scene edits have settled. Returns the next interval."""
    scene = bpy.context.scene
    settings = getattr(scene, "fm1box", None) if scene is not None else None
    if settings is None or not settings.live_link:
        return None  # unregister
    try:
        path = _in_path(settings)
        mtime = _mtime(path)
        if mtime is not None and mtime != _live["in_mtime"]:
            result = do_import(scene)
            _live["dirty_at"] = 0.0
            _live["status"] = "Imported %d widgets at %s" % (result["widgets"], time.strftime("%H:%M:%S"))
        elif _live["dirty_at"] and time.monotonic() - _live["dirty_at"] >= LIVE_DEBOUNCE_SECONDS:
            _live["dirty_at"] = 0.0
            _doc, _rendered, written = do_export(scene, render=False, force=False)
            if written:
                _live["status"] = "Exported at %s" % time.strftime("%H:%M:%S")
    except IR.IrError as err:
        _live["status"] = "Live link: %s" % err
    except Exception as err:  # keep the timer alive; the panel shows what went wrong
        _live["status"] = "Live link error: %s" % err
    return LIVE_POLL_SECONDS


@persistent
def _on_depsgraph_update(scene, depsgraph=None):
    """Scene changed: mark the live link dirty (ignored while the add-on itself is importing or exporting)."""
    settings = getattr(scene, "fm1box", None)
    if settings is None or not settings.live_link or _live["busy"] or time.monotonic() < _live["quiet_until"]:
        return
    _live["dirty_at"] = time.monotonic()


@persistent
def _on_load_post(*_args):
    """A .blend was loaded: reset the live-link state and restart the timer if the file has the link on."""
    _live.update({"in_mtime": None, "dirty_at": 0.0, "busy": False, "signature": None})
    scene = bpy.context.scene
    settings = getattr(scene, "fm1box", None) if scene is not None else None
    if settings is not None and settings.live_link and not bpy.app.timers.is_registered(_live_tick):
        bpy.app.timers.register(_live_tick, first_interval=LIVE_POLL_SECONDS)


# ---------------------------------------------------------------------------------------------
# Operators
# ---------------------------------------------------------------------------------------------

class FM1BOX_OT_setup_scene(bpy.types.Operator):
    """Set up the scene for the FM-1 display: 1 unit = 1 pixel, orthographic camera, snapping, guides."""
    bl_idname = "fm1box.setup_scene"
    bl_label = "Set up FM-1 scene"
    bl_description = "Orthographic camera matching the display (1 unit = 1 pixel), pixel snapping, safe-area and band guides"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        """Apply the display settings and create a placeholder screen when there is none."""
        scene = context.scene
        display = S.display_of(scene)
        if not S.get_passthrough(scene).get("display"):
            display = {"width": 240, "height": 240, "colorFormat": "rgb565"}
        S.setup_scene(scene, display["width"], display["height"], display.get("colorFormat", "rgb565"), scene.fm1box.band_height, scene.fm1box.safe_margin)
        if not S.screen_roots(scene):
            # A placeholder so the guides are visible and new objects have a home. It is adopted by the first
            # screen "Import from fBox" brings, and never exported while it is empty.
            S.new_screen(scene, None, "Screen 1", 0, auto=True)
        for area in context.screen.areas if context.screen else []:
            if area.type == "VIEW_3D":
                for space in area.spaces:
                    if space.type == "VIEW_3D":
                        space.overlay.grid_scale = 1.0
                        space.clip_end = 20000.0
        self.report({"INFO"}, "FM-1 scene ready: %dx%d, 1 unit = 1 pixel" % (display["width"], display["height"]))
        return {"FINISHED"}


class FM1BOX_OT_new_screen(bpy.types.Operator):
    """Add an empty fBox screen."""
    bl_idname = "fm1box.new_screen"
    bl_label = "Add screen"
    bl_description = "Add an empty fBox screen next to the existing ones"
    bl_options = {"REGISTER", "UNDO"}

    name: StringProperty(name="Name", default="Screen")

    def execute(self, context):
        """Create the screen root next to the existing screens."""
        S.new_screen(context.scene, None, self.name)
        return {"FINISHED"}

    def invoke(self, context, event):
        """Ask for the screen name first."""
        return context.window_manager.invoke_props_dialog(self)


class FM1BOX_OT_import(bpy.types.Operator):
    """Import fm1box.ir.json from the exchange folder."""
    bl_idname = "fm1box.import_ir"
    bl_label = "Import from fBox"
    bl_description = "Build or update the scene from fm1box.ir.json (existing objects are matched by fm1box_id)"
    bl_options = {"REGISTER", "UNDO"}

    prune: BoolProperty(name="Delete objects fBox no longer has", default=False)

    def execute(self, context):
        """Run the import and report how many objects were created and updated."""
        try:
            result = do_import(context.scene, self.prune)
        except (IR.IrError, OSError) as err:
            self.report({"ERROR"}, str(err))
            return {"CANCELLED"}
        note = " (%d no longer in fBox)" % len(result["orphans"]) if result["orphans"] else ""
        self.report({"INFO"}, "Imported %d screens, %d widgets: %d new, %d updated%s" % (result["screens"], result["widgets"], len(result["created"]), len(result["updated"]), note))
        return {"FINISHED"}


class FM1BOX_OT_export(bpy.types.Operator):
    """Export the scene to blender.ir.json."""
    bl_idname = "fm1box.export_ir"
    bl_label = "Export to fBox"
    bl_description = "Write blender.ir.json (widgets stay editable widgets; marked objects are rendered to PNG assets)"
    bl_options = {"REGISTER"}

    def execute(self, context):
        """Run the export (rendering marked objects if enabled) and report the counts."""
        try:
            doc, rendered, _written = do_export(context.scene)
        except (IR.IrError, OSError) as err:
            self.report({"ERROR"}, str(err))
            return {"CANCELLED"}
        warnings = [d for d in doc["diagnostics"] if d.get("severity") != "info"]
        widgets = sum(len(IR.flatten_widgets(s["widgets"])) for s in doc["screens"])
        self.report({"WARNING"} if warnings else {"INFO"}, "Exported %d widgets, %d motions, %d rendered assets, %d warnings" % (widgets, len(doc["motions"]), len(rendered), len(warnings)))
        return {"FINISHED"}


class FM1BOX_OT_validate(bpy.types.Operator):
    """Validate the scene against the display and the asset budget."""
    bl_idname = "fm1box.validate"
    bl_label = "Validate"
    bl_description = "Check for off-screen or non-integer widgets, unsupported animation channels and assets over the byte budget"

    def execute(self, context):
        """Run the checks and store the warnings for the Validation panel."""
        diagnostics = S.validate_scene(context.scene, context.scene.fm1box.asset_byte_budget or None)
        warnings = [d for d in diagnostics if d.get("severity") != "info"]
        self.report({"WARNING"} if warnings else {"INFO"}, "%d warnings, %d notes" % (len(warnings), len(diagnostics) - len(warnings)))
        return {"FINISHED"}


class FM1BOX_OT_set_type(bpy.types.Operator):
    """Mark the selected objects as fBox widgets of a type."""
    bl_idname = "fm1box.set_type"
    bl_label = "Mark as widget"
    bl_description = "Give the selected objects an fBox widget type so they export as real, editable widgets"
    bl_options = {"REGISTER", "UNDO"}

    type: EnumProperty(name="Type", items=[(t, t, "") for t in IR.WIDGET_TYPES])

    def execute(self, context):
        """Write the widget metadata defaults on every selected object."""
        for obj in context.selected_objects:
            if obj.get(IR.P_KIND) in S.NON_WIDGET_KINDS:
                continue
            obj[IR.P_KIND] = "widget"
            obj[IR.P_TYPE] = self.type
            _default(obj, IR.P_PROPS, "{}")
            _default(obj, IR.P_FOCUS, -1)
            if self.type == "group" and obj.type == "EMPTY":
                _default(obj, IR.P_W, 0.0)
                _default(obj, IR.P_H, 0.0)
        return {"FINISHED"}


class FM1BOX_OT_clear_type(bpy.types.Operator):
    """Remove fBox metadata from the selected objects."""
    bl_idname = "fm1box.clear_type"
    bl_label = "Unmark"
    bl_description = "Remove the fBox metadata from the selected objects (they stop being exported)"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        """Delete every fm1box_* custom property of the selected objects."""
        for obj in context.selected_objects:
            if obj.get(IR.P_KIND) in S.NON_WIDGET_KINDS:
                continue
            for key in [k for k in obj.keys() if k.startswith(IR.RESERVED_PREFIX)]:
                del obj[key]
        return {"FINISHED"}


class FM1BOX_OT_toggle_render(bpy.types.Operator):
    """Toggle 'render as asset' on the active object."""
    bl_idname = "fm1box.toggle_render_asset"
    bl_label = "Render as asset"
    bl_description = "Export this object as a PNG image asset (rendered at exact pixel size) shown by an image widget"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        """Set or clear the render mark (with image-widget defaults when setting it)."""
        obj = context.active_object
        if obj is None:
            return {"CANCELLED"}
        if obj.get(IR.P_RENDER):
            del obj[IR.P_RENDER]
        else:
            obj[IR.P_RENDER] = True
            obj[IR.P_KIND] = "widget"
            _default(obj, IR.P_TYPE, "image")
            _default(obj, IR.P_PROPS, "{}")
            _default(obj, IR.P_FOCUS, -1)
            _default(obj, IR.P_FRAMES, 1)
            _default(obj, IR.P_TARGET_FORMAT, "rgb565")
        return {"FINISHED"}


class FM1BOX_OT_add_binding(bpy.types.Operator):
    """Add a data binding to the active widget."""
    bl_idname = "fm1box.add_binding"
    bl_label = "Add binding"
    bl_description = "Bind a widget property to a data source (stored as fm1box_binding_<property>)"
    bl_options = {"REGISTER", "UNDO"}

    prop: StringProperty(name="Property", default="value")
    source: EnumProperty(name="Source", items=[(s, s, "") for s in IR.BINDING_SOURCES])
    ref: StringProperty(name="Reference", description='param: "<graphId>.<paramId>", midi: "cc:74", device: "battery", state: variable name')

    def execute(self, context):
        """Store the binding as fm1box_binding_<property>."""
        obj = context.active_object
        if obj is None or not self.prop.strip():
            return {"CANCELLED"}
        obj[IR.BINDING_PREFIX + self.prop.strip()] = IR.binding_to_text({"source": self.source, "ref": self.ref})
        return {"FINISHED"}

    def invoke(self, context, event):
        """Ask for property, source and reference first."""
        return context.window_manager.invoke_props_dialog(self)


class FM1BOX_OT_remove_binding(bpy.types.Operator):
    """Remove one data binding from the active widget."""
    bl_idname = "fm1box.remove_binding"
    bl_label = "Remove binding"
    bl_options = {"REGISTER", "UNDO"}

    key: StringProperty()

    def execute(self, context):
        """Delete the binding's custom property."""
        obj = context.active_object
        if obj is not None and self.key in obj:
            del obj[self.key]
        return {"FINISHED"}


class FM1BOX_OT_snap_pixels(bpy.types.Operator):
    """Snap the selected objects to whole pixels."""
    bl_idname = "fm1box.snap_pixels"
    bl_label = "Snap to pixels"
    bl_description = "Round the position (and, for fBox quads, the size) of the selected objects to whole pixels"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        """Round positions (and fBox quad sizes) to whole pixels."""
        count = 0
        for obj in context.selected_objects:
            obj.location.x = round(obj.location.x)
            obj.location.y = round(obj.location.y)
            if obj.get(S.P_MANAGED) and obj.type == "MESH":
                obj.scale.x = max(1.0, round(obj.scale.x))
                obj.scale.y = max(1.0, round(obj.scale.y))
            count += 1
        self.report({"INFO"}, "Snapped %d objects" % count)
        return {"FINISHED"}


class FM1BOX_OT_nearest(bpy.types.Operator):
    """Use nearest filtering for image textures of the selected objects."""
    bl_idname = "fm1box.nearest_filter"
    bl_label = "Nearest filtering"
    bl_description = "Set every image texture of the selected objects to 'Closest' so pixels are not blurred"
    bl_options = {"REGISTER", "UNDO"}

    def execute(self, context):
        """Set every image texture node to 'Closest'."""
        count = 0
        for obj in context.selected_objects:
            for slot in getattr(obj, "material_slots", []):
                mat = slot.material
                if mat is None or not mat.use_nodes:
                    continue
                for node in mat.node_tree.nodes:
                    if node.type == "TEX_IMAGE" and node.interpolation != "Closest":
                        node.interpolation = "Closest"
                        count += 1
        self.report({"INFO"}, "%d image textures set to nearest filtering" % count)
        return {"FINISHED"}


# ---------------------------------------------------------------------------------------------
# Panels
# ---------------------------------------------------------------------------------------------

class _Base:
    """Common placement of the fBox panels: 3D viewport sidebar, tab 'fBox'."""
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "fBox"


class FM1BOX_PT_link(_Base, bpy.types.Panel):
    """Exchange folder, scene setup, Import / Export / Validate and the live link."""
    bl_idname = "FM1BOX_PT_link"
    bl_label = "fBox project"

    def draw(self, context):
        """Draw the project panel."""
        layout = self.layout
        scene = context.scene
        settings = scene.fm1box
        layout.prop(settings, "exchange_dir", text="")
        folder = _exchange(settings)
        if not folder:
            layout.label(text="Pick the project's blender/exchange folder", icon="INFO")
        elif not os.path.isdir(folder):
            layout.label(text="Folder does not exist", icon="ERROR")
        else:
            layout.label(text="fm1box.ir.json found" if os.path.isfile(_in_path(settings)) else "Waiting for fBox to export", icon="CHECKMARK" if os.path.isfile(_in_path(settings)) else "TIME")
        col = layout.column(align=True)
        col.operator("fm1box.setup_scene", icon="VIEW_CAMERA")
        col.operator("fm1box.new_screen", icon="ADD")
        col = layout.column(align=True)
        col.operator("fm1box.import_ir", icon="IMPORT")
        col.operator("fm1box.export_ir", icon="EXPORT")
        col.operator("fm1box.validate", icon="CHECKMARK")
        layout.prop(settings, "live_link", toggle=True, icon="FILE_REFRESH")
        if _live["status"]:
            layout.label(text=_live["status"])
        display = S.display_of(scene)
        layout.label(text="Display %dx%d %s, 1 unit = 1 px" % (display["width"], display["height"], display.get("colorFormat", "")))


class FM1BOX_PT_object(_Base, bpy.types.Panel):
    """Semantic metadata of the active object: type, id, name, focus, props, bindings, render mark."""
    bl_idname = "FM1BOX_PT_object"
    bl_label = "Widget metadata"

    def draw(self, context):
        """Draw the metadata editor for the active object."""
        layout = self.layout
        obj = context.active_object
        if obj is None:
            layout.label(text="No active object")
            return
        kind = obj.get(IR.P_KIND)
        if kind in S.NON_WIDGET_KINDS:
            layout.label(text="%s (%s)" % (obj.name, kind))
            return
        row = layout.row(align=True)
        row.operator_menu_enum("fm1box.set_type", "type", text=obj.get(IR.P_TYPE) or "Mark as widget")
        row.operator("fm1box.clear_type", text="", icon="X")
        layout.operator("fm1box.toggle_render_asset", depress=bool(obj.get(IR.P_RENDER)), icon="RENDER_STILL")
        if obj.type in {"MESH", "CURVE", "SURFACE", "FONT", "META"}:
            layout.operator("fm1box.copy_mesh2d", icon="COPYDOWN")
        if not S.is_widget(obj):
            layout.label(text="Not exported (no fm1box_type)")
            return
        col = layout.column(align=True)
        col.label(text="Id: %s" % (obj.get(IR.P_ID) or "(assigned on export)"))
        for key, label in ((IR.P_NAME, "Name"), (IR.P_FOCUS, "Focus order"), (IR.P_PROPS, "Props (JSON)"), (IR.P_COMPONENT, "Component"),
                           (IR.P_REST, "Rest rect [x,y,w,h]")):
            if key in obj:
                col.prop(obj, '["%s"]' % key, text=label)
        if obj.get(IR.P_RENDER):
            for key, label in ((IR.P_FRAMES, "Sprite frames"), (IR.P_TARGET_FORMAT, "Target format")):
                if key in obj:
                    col.prop(obj, '["%s"]' % key, text=label)
        box = layout.box()
        box.label(text="Bindings")
        for key in sorted(k for k in obj.keys() if k.startswith(IR.BINDING_PREFIX)):
            row = box.row(align=True)
            row.prop(obj, '["%s"]' % key, text=key[len(IR.BINDING_PREFIX):])
            row.operator("fm1box.remove_binding", text="", icon="X").key = key
        box.operator("fm1box.add_binding", icon="ADD")
        row = layout.row(align=True)
        row.operator("fm1box.snap_pixels", icon="SNAP_GRID")
        row.operator("fm1box.nearest_filter", icon="TEXTURE")


class FM1BOX_OT_copy_mesh2d(bpy.types.Operator):
    """Flatten the selected objects (modifiers applied) to fBox 2D meshes and copy them to the clipboard; paste in fBox's screen editor with Ctrl+V. Unselected helpers such as boolean cutters are left out"""
    bl_idname = "fm1box.copy_mesh2d"
    bl_label = "Copy as fBox 2D mesh"
    bl_options = {"REGISTER"}

    projection: EnumProperty(name="Projection", items=[
        ("auto", "Auto", "Look along the axis in which the selection is flattest"),
        ("top", "Top (X/Y)", "Orthographic top view"), ("front", "Front (X/Z)", "Orthographic front view"),
        ("side", "Side (Y/Z)", "Orthographic right-side view")], default="auto")
    outline: BoolProperty(name="Outline edges only", default=True,
                          description="Draw boundary and loose edges only (inner seams between faces are left out)")

    @classmethod
    def poll(cls, context):
        """Available when at least one selected object has geometry."""
        return any(o.type in {"MESH", "CURVE", "SURFACE", "FONT", "META"} for o in context.selected_objects)

    def execute(self, context):
        """Build an fbox/mesh2d-set payload of the selected objects (evaluated, world space), put it on the
        clipboard and, when an exchange folder is set, also write <exchange>/mesh2d/clipboard.json."""
        depsgraph = context.evaluated_depsgraph_get()
        items = []
        for obj in context.selected_objects:
            if obj.type not in {"MESH", "CURVE", "SURFACE", "FONT", "META"}:
                continue
            evaluated = obj.evaluated_get(depsgraph)
            mesh = evaluated.to_mesh()
            try:
                if mesh is not None and len(mesh.vertices):
                    items.append(M2.gather_object(obj, mesh, self.outline))
            finally:
                evaluated.to_mesh_clear()
        try:
            payload = M2.build_set(items, self.projection)
        except ValueError as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        text = M2.to_clipboard_text(payload)
        context.window_manager.clipboard = text
        settings = getattr(context.scene, "fm1box", None)
        where = ""
        if settings is not None and settings.exchange_dir:
            folder = os.path.join(bpy.path.abspath(settings.exchange_dir), "mesh2d")
            os.makedirs(folder, exist_ok=True)
            with open(os.path.join(folder, "clipboard.json"), "w", encoding="utf-8") as fh:
                fh.write(text)
            where = " (also mesh2d/clipboard.json)"
        self.report({"INFO"}, "Copied %d object(s) as fBox 2D meshes%s; paste in fBox with Ctrl+V" % (len(payload["items"]), where))
        return {"FINISHED"}


class FM1BOX_PT_render(_Base, bpy.types.Panel):
    """Settings for rendering marked objects to assets."""
    bl_idname = "FM1BOX_PT_render"
    bl_label = "Asset rendering"
    bl_options = {"DEFAULT_CLOSED"}

    def draw(self, context):
        """Draw the rendering settings."""
        layout = self.layout
        settings = context.scene.fm1box
        col = layout.column(align=True)
        col.prop(settings, "render_on_export")
        col.prop(settings, "render_engine")
        col.prop(settings, "antialias")
        col.prop(settings, "nearest")
        col.prop(settings, "quantize_preview")
        col.prop(settings, "asset_byte_budget")
        col.prop(settings, "band_height")
        col.prop(settings, "safe_margin")


class FM1BOX_PT_warnings(_Base, bpy.types.Panel):
    """Warnings from the last Validate or Export."""
    bl_idname = "FM1BOX_PT_warnings"
    bl_label = "Validation"

    def draw(self, context):
        """Draw up to 14 warnings with severity icons."""
        layout = self.layout
        try:
            diagnostics = json.loads(context.scene.get(S.WARNINGS, "") or "[]")
        except ValueError:
            diagnostics = []
        if not diagnostics:
            layout.label(text="No warnings (run Validate)", icon="CHECKMARK")
            return
        for d in diagnostics[:14]:
            icon = "ERROR" if d.get("severity") == "error" else ("INFO" if d.get("severity") == "info" else "QUESTION")
            layout.label(text=str(d.get("message", ""))[:120], icon=icon)
        if len(diagnostics) > 14:
            layout.label(text="... and %d more" % (len(diagnostics) - 14))


CLASSES = (
    FM1BoxSettings, FM1BOX_OT_setup_scene, FM1BOX_OT_new_screen, FM1BOX_OT_import, FM1BOX_OT_export, FM1BOX_OT_validate,
    FM1BOX_OT_set_type, FM1BOX_OT_clear_type, FM1BOX_OT_toggle_render, FM1BOX_OT_add_binding, FM1BOX_OT_remove_binding,
    FM1BOX_OT_snap_pixels, FM1BOX_OT_nearest, FM1BOX_OT_copy_mesh2d, FM1BOX_PT_link, FM1BOX_PT_object, FM1BOX_PT_render, FM1BOX_PT_warnings,
)


def register():
    """Register classes, the per-scene settings and the live-link handlers."""
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.Scene.fm1box = PointerProperty(type=FM1BoxSettings)
    if _on_depsgraph_update not in bpy.app.handlers.depsgraph_update_post:
        bpy.app.handlers.depsgraph_update_post.append(_on_depsgraph_update)
    if _on_load_post not in bpy.app.handlers.load_post:
        bpy.app.handlers.load_post.append(_on_load_post)


def unregister():
    """Stop the live link and unregister everything `register` added."""
    if bpy.app.timers.is_registered(_live_tick):
        bpy.app.timers.unregister(_live_tick)
    for handlers, fn in ((bpy.app.handlers.depsgraph_update_post, _on_depsgraph_update), (bpy.app.handlers.load_post, _on_load_post)):
        if fn in handlers:
            handlers.remove(fn)
    del bpy.types.Scene.fm1box
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
