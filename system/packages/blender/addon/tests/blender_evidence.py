# SPDX-License-Identifier: GPL-3.0-or-later
"""Evidence scenes for the FM1box Blender integration tests (run by src/blender-live.test.ts).

    blender --background --factory-startup --python-exit-code 1 --python blender_evidence.py -- <mode> <exchange dir>

Modes
    render   a marked 3D object + a 4-frame sprite + a plain semantic widget -> export with rendering
    anim     F-curves authored through Blender's own API -> export (no rendering)
    reimport import <exchange>/fm1box.ir.json twice into one scene, export after each (update-in-place check)
    operators register the add-on and drive its operators and live-link functions as the N-panel would

Each mode writes <exchange>/blender.ir.json and <exchange>/evidence.report.json.
"""
import json
import math
import os
import sys
import time
import traceback

sys.dont_write_bytecode = True
ADDON_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ADDON_DIR not in sys.path:
    sys.path.insert(0, ADDON_DIR)

import bmesh  # noqa: E402
import bpy  # noqa: E402

from fm1box_blender import ir as IR  # noqa: E402
from fm1box_blender import scene as S  # noqa: E402
from fm1box_blender.headless import empty_scene  # noqa: E402


def material(name, rgba):
    """Flat material with the given linear RGBA colour."""
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = rgba
    return mat


def solid(name, kind, radius, coll, mat):
    """A UV sphere or cube of `radius` pixels in `coll` with material `mat`."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    if kind == "sphere":
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=radius)
    else:
        bmesh.ops.create_cube(bm, size=radius * 2)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    coll.objects.link(obj)
    return obj


def mode_render(exchange):
    """Evidence (b): a marked 3D object, a 4-frame sprite and a semantic meter; render, export, save the .blend."""
    scene = empty_scene()
    S.setup_scene(scene, 240, 240)
    root = S.new_screen(scene, "scr_render", "Render test", 0)
    coll = root.users_collection[0]
    # (1) a real 3D object the artist marked "render as asset": a sphere of radius 24 centred on pixel (100, 60)
    ball = solid("Orb", "sphere", 24.0, coll, material("Orb red", (0.8, 0.05, 0.05, 1.0)))
    ball.parent = root
    ball.location = (100.0, -60.0, 30.0)
    ball[IR.P_RENDER] = True
    ball[IR.P_TYPE] = "image"
    ball[IR.P_FOCUS] = -1
    ball[IR.P_PROPS] = "{}"
    # (2) a spinning cube rendered as a 4-frame sprite strip, 34 px box
    cube = solid("Spinner", "cube", 12.0, coll, material("Spinner blue", (0.05, 0.2, 0.9, 1.0)))
    cube.parent = root
    cube.location = (180.0, -180.0, 20.0)
    cube[IR.P_RENDER] = True
    cube[IR.P_FRAMES] = 4
    cube[IR.P_TARGET_FORMAT] = "rgb565"
    cube.rotation_euler = (0.0, 0.0, 0.0)
    cube.keyframe_insert("rotation_euler", index=2, frame=1)
    cube.rotation_euler = (0.0, 0.0, math.radians(45.0))
    cube.keyframe_insert("rotation_euler", index=2, frame=4)
    # (3) an object marked with a semantic type must stay a real widget (never an image)
    plane = bpy.data.objects.new("Level", S._quad_mesh("Level mesh"))
    coll.objects.link(plane)
    plane.parent = root
    plane.location = (10.0, -200.0, 1.0)
    plane.scale = (120.0, 12.0, 1.0)
    plane[IR.P_TYPE] = "meter"
    plane[IR.P_PROPS] = json.dumps({"value": 0.25})
    plane[IR.BINDING_PREFIX + "value"] = "audio:g1.level"
    plane[IR.P_FOCUS] = 0
    bpy.context.view_layer.update()
    t0 = time.perf_counter()
    doc, rendered = S.export_ir(scene, exchange, render=True, engine="BLENDER_WORKBENCH", antialias=False, nearest=True, quantize_preview=True)
    render_ms = round((time.perf_counter() - t0) * 1000, 1)
    # keep the 3D sources: FM1box's blender.render tool re-renders from this file
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(exchange, "scene.blend"), check_existing=False)
    return {"renderMs": render_ms, "rendered": rendered, "diagnostics": doc["diagnostics"], "blend": os.path.join(exchange, "scene.blend").replace("\\", "/")}


def mode_anim(exchange):
    """Evidence (c): author F-curves with Blender's API and export them as motion tracks."""
    scene = empty_scene()
    S.setup_scene(scene, 240, 240)
    root = S.new_screen(scene, "scr_anim", "Anim test", 0)
    coll = root.users_collection[0]
    obj = bpy.data.objects.new("Mover", S._quad_mesh("Mover mesh"))
    coll.objects.link(obj)
    obj.parent = root
    obj[S.P_MANAGED] = 1
    obj[IR.P_TYPE] = "rect"
    obj[IR.P_ID] = "w_mover"
    obj[IR.P_PROPS] = json.dumps({"fill": "#FFA200"})
    obj[IR.P_FOCUS] = -1
    obj["fm1box_opacity"] = 255.0

    def key(path, index, frame, value, interpolation, easing="AUTO"):
        """Insert one keyframe with the given interpolation and easing."""
        if path == "location":
            obj.location[index] = value
        elif path == "scale":
            obj.scale[index] = value
        elif path == "rotation_euler":
            obj.rotation_euler[index] = value
        elif path == "hide_render":
            obj.hide_render = bool(value)
        else:
            obj[path[2:-2]] = value
        if index is None:
            obj.keyframe_insert(path, frame=frame)
        else:
            obj.keyframe_insert(path, index=index, frame=frame)
        for fc in obj.animation_data.action.fcurves:
            if fc.data_path == path and (index is None or fc.array_index == index):
                point = min(fc.keyframe_points, key=lambda p: abs(p.co[0] - frame))
                point.interpolation = interpolation
                point.easing = easing

    # x: 240 -> 20 over 200 ms, quadratic ease-out, then linear to 40 at 400 ms
    key("location", 0, 1, 240.0, "QUAD", "EASE_OUT")
    key("location", 0, 13, 20.0, "LINEAR")
    key("location", 0, 25, 40.0, "LINEAR")
    # y: pixel 30 -> 90 with a bounce (Blender y is negative pixel y)
    key("location", 1, 1, -30.0, "BOUNCE", "EASE_OUT")
    key("location", 1, 25, -90.0, "LINEAR")
    # w: stepped 60 -> 100 at 100 ms
    key("scale", 0, 1, 60.0, "CONSTANT")
    key("scale", 0, 7, 100.0, "CONSTANT")
    # h: Blender's default Bezier (approximated, reported)
    key("scale", 1, 1, 20.0, "BEZIER")
    key("scale", 1, 25, 30.0, "BEZIER")
    # custom "opacity" property
    key('["fm1box_opacity"]', None, 1, 0.0, "QUAD", "EASE_IN")
    key('["fm1box_opacity"]', None, 13, 255.0, "LINEAR")
    # rotation is not representable on the device -> must be reported, not exported
    key("rotation_euler", 2, 1, 0.0, "LINEAR")
    key("rotation_euler", 2, 25, 1.0, "LINEAR")
    obj.animation_data.action.name = "MoverAction"
    # a second object animated only through visibility
    blink = bpy.data.objects.new("Blink", S._quad_mesh("Blink mesh"))
    coll.objects.link(blink)
    blink.parent = root
    blink[S.P_MANAGED] = 1
    blink[IR.P_TYPE] = "ellipse"
    blink[IR.P_ID] = "w_blink"
    blink[IR.P_PROPS] = "{}"
    blink[IR.P_FOCUS] = -1
    blink.location = (200.0, -10.0, 2.0)
    blink.scale = (16.0, 16.0, 1.0)
    for frame, hidden in ((1, True), (7, False), (19, True)):
        blink.hide_render = hidden
        blink.keyframe_insert("hide_render", frame=frame)
    blink.hide_render = False
    scene.frame_set(13)  # evaluate the animation mid-way: the exported REST rect must not depend on the playhead
    doc, _ = S.export_ir(scene, exchange, render=False)
    return {"diagnostics": doc["diagnostics"], "frame": scene.frame_current, "fps": scene.render.fps}


def mode_reimport(exchange):
    """Evidence (idempotency, Blender side): import the same IR twice and compare object identity and signatures."""
    scene = empty_scene()
    doc = IR.load_ir(os.path.join(exchange, IR.FILE_FROM_FM1BOX))
    first = S.import_ir(scene, doc, exchange)
    objects_after_first = len(scene.objects)
    out1, _ = S.export_ir(scene, exchange, write=False)
    second = S.import_ir(scene, doc, exchange)
    objects_after_second = len(scene.objects)
    out2, _ = S.export_ir(scene, exchange)
    return {
        "first": {"created": len(first["created"]), "updated": len(first["updated"])},
        "second": {"created": len(second["created"]), "updated": len(second["updated"])},
        "objects": [objects_after_first, objects_after_second],
        "actions": len(bpy.data.actions),
        "sameSignature": IR.content_signature(out1) == IR.content_signature(out2),
    }


def mode_operators(exchange):
    """Drive the REGISTERED add-on (operators + live-link functions) the way the N-panel does."""
    import fm1box_blender
    from fm1box_blender import ui
    scene = empty_scene()
    fm1box_blender.register()
    out = {"registered": hasattr(bpy.types.Scene, "fm1box"), "operators": sorted(n for n in dir(bpy.ops.fm1box) if not n.startswith("_"))}
    try:
        settings = scene.fm1box
        settings.exchange_dir = exchange
        settings.render_on_export = False
        out["setup"] = sorted(bpy.ops.fm1box.setup_scene())
        out["camera"] = {"type": scene.camera.data.type, "orthoScale": scene.camera.data.ortho_scale, "location": list(scene.camera.location),
                         "resolution": [scene.render.resolution_x, scene.render.resolution_y]}
        out["guides"] = sorted(o.name for o in scene.objects if o.get(IR.P_KIND) == "guide")
        out["import"] = sorted(bpy.ops.fm1box.import_ir())
        out["objectsAfterImport"] = len([o for o in scene.objects if S.is_widget(o)])
        # an artist adds a plain mesh, marks it as a widget, binds it and snaps it to pixels
        root = S.screen_roots(scene)[0]
        plane = bpy.data.objects.new("Artist bar", S._quad_mesh("Artist bar mesh"))
        root.users_collection[0].objects.link(plane)
        plane.parent = root
        plane.location = (30.4, -100.6, 50.0)
        plane.scale = (64.0, 6.0, 1.0)
        for obj in bpy.context.view_layer.objects:
            obj.select_set(False)
        plane.select_set(True)
        bpy.context.view_layer.objects.active = plane
        out["setType"] = sorted(bpy.ops.fm1box.set_type(type="meter"))
        out["addBinding"] = sorted(bpy.ops.fm1box.add_binding(prop="value", source="midi", ref="cc:1"))
        out["snap"] = sorted(bpy.ops.fm1box.snap_pixels())
        out["export"] = sorted(bpy.ops.fm1box.export_ir())
        out["validate"] = sorted(bpy.ops.fm1box.validate())
        out["warnings"] = len(json.loads(scene.get(S.WARNINGS, "[]")))
        out["artistId"] = plane.get(IR.P_ID)
        # live link, driven by hand (timers and handlers do not fire in background mode)
        settings.live_link = True
        ui._live_tick()
        out["liveIdle"] = ui._live["status"]
        doc = IR.load_ir(os.path.join(exchange, IR.FILE_FROM_FM1BOX))
        doc["screens"][0]["widgets"][0]["rect"]["x"] = 3
        time.sleep(0.05)
        t0 = time.perf_counter()
        IR.write_json_atomic(os.path.join(exchange, IR.FILE_FROM_FM1BOX), doc)
        os.utime(os.path.join(exchange, IR.FILE_FROM_FM1BOX), None)
        ui._live_tick()
        out["liveImportMs"] = round((time.perf_counter() - t0) * 1000, 1)
        out["liveImport"] = ui._live["status"]
        first = next(o for o in scene.objects if o.get(IR.P_ID) == doc["screens"][0]["widgets"][0]["id"])
        # the widget is animated, so its design position lives in fm1box_rest (the viewport shows the animated pose)
        out["liveImportedRest"] = json.loads(first.get(IR.P_REST, "null"))
        time.sleep(0.35)  # past the quiet period that follows our own import
        plane.location.x = 40.0
        ui._on_depsgraph_update(scene)
        out["dirty"] = ui._live["dirty_at"] > 0
        ui._live_tick()
        out["exportedBeforeDebounce"] = ui._live["status"].startswith("Exported")
        time.sleep(ui.LIVE_DEBOUNCE_SECONDS + 0.05)
        t0 = time.perf_counter()
        ui._live_tick()
        out["liveExportMs"] = round((time.perf_counter() - t0) * 1000, 1)
        out["liveExport"] = ui._live["status"]
        mtime = os.path.getmtime(os.path.join(exchange, IR.FILE_FROM_BLENDER))
        ui._on_depsgraph_update(scene)  # inside the quiet period after our own export: must be ignored
        out["selfTriggered"] = ui._live["dirty_at"] > 0
        ui._live["dirty_at"] = time.monotonic() - 10
        ui._live_tick()  # nothing changed: the signature check must skip the write
        out["rewroteUnchanged"] = os.path.getmtime(os.path.join(exchange, IR.FILE_FROM_BLENDER)) != mtime
        settings.live_link = False
        out["tickAfterOff"] = ui._live_tick()
    finally:
        fm1box_blender.unregister()
    out["unregistered"] = not hasattr(bpy.types.Scene, "fm1box")
    return out


def main():
    """Run the evidence mode named on the command line and write evidence.report.json."""
    args = sys.argv[sys.argv.index("--") + 1:]
    mode, exchange = args[0], os.path.abspath(args[1])
    os.makedirs(exchange, exist_ok=True)
    report = {"ok": True, "mode": mode, "blenderVersion": bpy.app.version_string}
    started = time.perf_counter()
    try:
        report.update({"render": mode_render, "anim": mode_anim, "reimport": mode_reimport, "operators": mode_operators}[mode](exchange))
    except Exception as err:
        report.update({"ok": False, "error": str(err), "traceback": traceback.format_exc()[-4000:]})
    report["totalMs"] = round((time.perf_counter() - started) * 1000, 1)
    IR.write_json_atomic(os.path.join(exchange, "evidence.report.json"), report)
    print("FM1BOX_REPORT %s" % json.dumps({"ok": report["ok"]}))
    if not report["ok"]:
        print(report["traceback"], file=sys.stderr)
        sys.exit(1)


main()
