# SPDX-License-Identifier: GPL-3.0-or-later
# FM1box Blender add-on -- render marked objects to exact-pixel PNG assets (bpy layer).
"""Render objects marked "render as asset" to PNG files of exactly the widget's pixel size.

An orthographic camera is framed on the object's pixel rectangle (1 unit = 1 pixel), everything else
is hidden, the film is transparent and -- unless anti-aliasing is requested -- each pixel is a single
unfiltered sample, so edges are hard and the result survives RGB565 conversion unchanged in shape.
Sprite sequences render N consecutive frames into one horizontal strip. All scene settings touched
here are restored afterwards.

Blender embeds text chunks in the PNGs it writes (the .blend path, date, render time, camera and scene
names). Assets travel into FM1box projects and archives, so every frame is rendered to a temporary file
and the final PNG is re-encoded from its pixels only: no local paths leave the machine and the same
scene always yields the same bytes (and therefore the same sha256).
"""
import os
import re

import bpy
from mathutils import Matrix, Vector

from . import ir as IR
from . import pngio
from . import quantize as Q

ENGINES = ("BLENDER_WORKBENCH", "CYCLES", "EEVEE")


def local_matrix(obj):
    """Parent-space matrix from the object's own channels (no dependency graph needed)."""
    return obj.matrix_parent_inverse @ obj.matrix_basis


def is_evaluated(obj):
    """True when Blender's dependency graph evaluates this object (nothing up the chain is disabled in the viewport)."""
    cur = obj
    while cur is not None:
        if cur.hide_viewport:
            return False
        cur = cur.parent
    return True


def world_matrix(obj, evaluated=False):
    """World matrix. Composed from loc/rot/scale by default; `evaluated` reads Blender's evaluated matrix
    (honours constraints and rigs, but is only valid for objects the dependency graph evaluates)."""
    if obj is None:
        return Matrix.Identity(4)
    if evaluated:
        return obj.matrix_world.copy()
    matrix = local_matrix(obj)
    parent = obj.parent
    while parent is not None:
        matrix = local_matrix(parent) @ matrix
        parent = parent.parent
    return matrix


class _Saved:
    """Remember attribute values and put them back (even when a render fails)."""

    def __init__(self):
        """Start with nothing remembered."""
        self.items = []

    def set(self, target, attr, value):
        """Set `target.attr = value`, remembering the old value; False when the attribute does not exist or rejects it."""
        try:
            old = getattr(target, attr)
        except AttributeError:
            return False
        try:
            setattr(target, attr, value)
        except (TypeError, AttributeError, ValueError):
            return False
        self.items.append((target, attr, old))
        return True

    def restore(self):
        """Put every remembered value back, newest first; errors from deleted data are ignored."""
        for target, attr, old in reversed(self.items):
            try:
                setattr(target, attr, old)
            except (TypeError, AttributeError, ReferenceError, ValueError):
                pass
        self.items = []


def _configure_engine(scene, saved, engine, antialias):
    """Select the engine and switch anti-aliasing off (or leave the user's sampling when it is wanted)."""
    used = engine
    if engine == "EEVEE":
        if not saved.set(scene.render, "engine", "BLENDER_EEVEE_NEXT"):
            saved.set(scene.render, "engine", "BLENDER_EEVEE")
        used = scene.render.engine
    else:
        saved.set(scene.render, "engine", engine)
    if antialias:
        return used
    saved.set(scene.render, "filter_size", 0.01)
    if scene.render.engine == "BLENDER_WORKBENCH":
        saved.set(scene.display, "render_aa", "OFF")
    elif scene.render.engine == "CYCLES":
        saved.set(scene.cycles, "samples", 1)
        saved.set(scene.cycles, "use_adaptive_sampling", False)
        saved.set(scene.cycles, "use_denoising", False)
        saved.set(scene.cycles, "pixel_filter_type", "BOX")
    else:
        saved.set(scene.eevee, "taa_render_samples", 1)
    return used


def _force_nearest(objects, saved):
    """Image textures of the rendered objects sample with nearest filtering."""
    count = 0
    for obj in objects:
        for slot in getattr(obj, "material_slots", []):
            mat = slot.material
            if mat is None or not mat.use_nodes or mat.node_tree is None:
                continue
            for node in mat.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.interpolation != "Closest":
                    if saved.set(node, "interpolation", "Closest"):
                        count += 1
    return count


def render_object(scene, obj, center_world, width, height, out_path, engine="BLENDER_WORKBENCH", antialias=False,
                  nearest=True, frames=1, frame_start=None):
    """Render `obj` (and its children) to `out_path`. Returns {width, height, frames, bytes, sha256, engine}."""
    width, height, frames = int(width), int(height), max(1, int(frames))
    if width <= 0 or height <= 0:
        raise ValueError("cannot render an asset of %dx%d pixels" % (width, height))
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    saved = _Saved()
    frame_before = scene.frame_current
    cam_data = bpy.data.cameras.new("FM1box Render Camera")
    cam = bpy.data.objects.new("FM1box Render Camera", cam_data)
    scene.collection.objects.link(cam)
    temp_files = []
    try:
        cam_data.type = "ORTHO"
        cam_data.ortho_scale = float(max(width, height))
        cam_data.clip_start = 0.1
        cam_data.clip_end = 20000.0
        cam.location = (center_world.x, center_world.y, center_world.z + 10000.0)
        saved.set(scene, "camera", cam)
        r = scene.render
        for attr, value in (("resolution_x", width), ("resolution_y", height), ("resolution_percentage", 100),
                            ("pixel_aspect_x", 1.0), ("pixel_aspect_y", 1.0), ("film_transparent", True),
                            ("use_border", False), ("use_file_extension", True)):
            saved.set(r, attr, value)
        for attr, value in (("file_format", "PNG"), ("color_mode", "RGBA"), ("color_depth", "8"), ("compression", 90)):
            saved.set(r.image_settings, attr, value)
        saved.set(scene.view_settings, "view_transform", "Standard")
        saved.set(scene.view_settings, "look", "None")
        used_engine = _configure_engine(scene, saved, engine, antialias)
        keep = [obj] + list(obj.children_recursive)
        keep_set = set(keep)
        for other in scene.objects:
            if other in keep_set:
                if other.get(IR.P_KIND) not in ("guide", "decoration"):
                    saved.set(other, "hide_render", False)
            elif other.type != "LIGHT" and other is not cam:
                saved.set(other, "hide_render", True)
        nearest_forced = _force_nearest(keep, saved) if nearest else 0
        start = scene.frame_current if frame_start is None else int(frame_start)
        buffers = []
        stem = out_path[:-4] if out_path.lower().endswith(".png") else out_path
        for i in range(frames):
            target = "%s.f%03d.png" % (stem, i)
            temp_files.append(target)
            if frames > 1:
                scene.frame_set(start + i)
            saved.set(r, "filepath", target)
            try:
                bpy.ops.render.render(write_still=True)
            except RuntimeError as err:
                if scene.render.engine == "CYCLES":
                    raise
                # No GPU context (some headless machines): Cycles on the CPU always works.
                used_engine = _configure_engine(scene, saved, "CYCLES", antialias) + " (fallback: %s)" % str(err).strip()[:80]
                bpy.ops.render.render(write_still=True)
            w, h, rgba = pngio.read_png(target)
            if (w, h) != (width, height):
                raise RuntimeError("frame %d rendered at %dx%d, expected %dx%d" % (i, w, h, width, height))
            buffers.append(rgba)
        sw, sh, strip = pngio.stitch_horizontal(buffers, width, height)
        pngio.write_png(out_path, sw, sh, strip)  # pixels only: no metadata, deterministic bytes
        with open(out_path, "rb") as handle:
            data = handle.read()
        got = pngio.png_size(data)
        if got != (width * frames, height):
            raise RuntimeError("rendered %dx%d, expected %dx%d" % (got[0], got[1], width * frames, height))
        return {"width": width, "height": height, "frames": frames, "bytes": len(data), "sha256": IR.sha256_file(out_path),
                "engine": used_engine, "antialiasing": bool(antialias), "nearestForced": nearest_forced, "frameStart": start}
    finally:
        saved.restore()
        if scene.frame_current != frame_before:
            scene.frame_set(frame_before)
        bpy.data.objects.remove(cam, do_unlink=True)
        bpy.data.cameras.remove(cam_data)
        for path in temp_files:
            try:
                os.remove(path)
            except OSError:
                pass


def write_quantize_preview(png_path, preview_path, target_format="rgb565"):
    """Write what the device will show next to the render; returns the quantisation statistics."""
    width, height, rgba = pngio.read_png(png_path)
    if target_format == "mono1":
        out, stats = Q.quantize_rgba_mono1(rgba)
    else:
        out, stats = Q.quantize_rgba_565(rgba)
    os.makedirs(os.path.dirname(os.path.abspath(preview_path)), exist_ok=True)
    pngio.write_png(preview_path, width, height, out)
    stats = dict(stats)
    stats["preview"] = preview_path.replace("\\", "/")
    stats["targetFormat"] = target_format
    return stats


def _safe_name(text):
    """Text reduced to [A-Za-z0-9_-] (max. 80 characters) for asset ids and file names."""
    return re.sub(r"[^A-Za-z0-9_-]+", "_", text)[:80] or "asset"


def asset_for(ctx, obj, widget_id, rect, root):
    """Asset record for a render-marked object: rendered now (ctx.options['render']) or the last known one."""
    asset_id = "ast_%s" % _safe_name(widget_id)
    existing = ctx.assets.get(asset_id)
    if not ctx.options.get("render") or not ctx.exchange_dir:
        if existing is None:
            ctx.diagnostics.append({"code": "asset_not_rendered", "severity": "warning", "target": widget_id,
                                    "message": '"%s" is marked "render as asset" but has not been rendered yet (export with rendering enabled).' % obj.name})
        return existing
    frames = max(1, int(obj.get(IR.P_FRAMES, 1) or 1))
    target_format = obj.get(IR.P_TARGET_FORMAT) or "rgb565"
    if target_format not in IR.TARGET_FORMATS:
        target_format = "rgb565"
    rel = "assets/blender/%s.png" % _safe_name(asset_id)
    out_path = os.path.join(ctx.exchange_dir, *rel.split("/"))
    center = world_matrix(obj.parent) @ Vector((rect["x"] + rect["w"] / 2.0, -(rect["y"] + rect["h"] / 2.0), 0.0))
    try:
        info = render_object(ctx.scene, obj, center, rect["w"], rect["h"], out_path, ctx.options.get("engine", "BLENDER_WORKBENCH"),
                             ctx.options.get("antialias", False), ctx.options.get("nearest", True), frames, ctx.scene.frame_start if frames > 1 else None)
    except (RuntimeError, ValueError, OSError, pngio.PngError) as err:
        ctx.diagnostics.append({"code": "render_failed", "severity": "error", "target": widget_id,
                                "message": '"%s" could not be rendered: %s' % (obj.name, err)})
        return existing
    record = {
        "id": asset_id, "name": (obj.get(IR.P_NAME) or obj.name), "kind": "sprite" if frames > 1 else "image", "path": rel,
        "bytes": info["bytes"], "sha256": info["sha256"], "width": info["width"], "height": info["height"],
        "targetFormat": target_format, "role": "rendered",
        "renderedFrom": {"object": obj.name, "engine": info["engine"], "antialiasing": info["antialiasing"]},
        "provenance": {"origin": "blender:render", "confidence": "unknown", "sha256": info["sha256"],
                       "note": 'Rendered from object "%s" with Blender %s' % (obj.name, bpy.app.version_string)},
    }
    if bpy.data.filepath:
        # File name only: an absolute path would carry the user's directory names into the project.
        record["provenance"]["path"] = os.path.basename(bpy.data.filepath)
    if frames > 1:
        record["frames"] = frames
        record["renderedFrom"]["frameStart"] = info["frameStart"]
        record["renderedFrom"]["frameCount"] = frames
    ctx.assets[asset_id] = record
    if asset_id not in ctx.asset_order:
        ctx.asset_order.append(asset_id)
    entry = {"assetId": asset_id, "widgetId": widget_id, "object": obj.name, "path": rel, "file": out_path.replace("\\", "/"),
             "width": info["width"], "height": info["height"], "frames": frames, "bytes": info["bytes"], "sha256": info["sha256"],
             "engine": info["engine"], "antialiasing": info["antialiasing"], "targetFormat": target_format,
             "targetBytes": Q.target_bytes(info["width"], info["height"], frames, target_format, info["bytes"])}
    if ctx.options.get("quantize_preview") and target_format in ("rgb565", "mono1"):
        try:
            entry["quantize"] = write_quantize_preview(out_path, os.path.join(ctx.exchange_dir, "preview", "%s.%s.png" % (_safe_name(asset_id), target_format)), target_format)
        except (OSError, pngio.PngError) as err:
            ctx.diagnostics.append({"code": "preview_failed", "severity": "info", "target": widget_id, "message": "No quantisation preview: %s" % err})
    ctx.rendered.append(entry)
    return record
