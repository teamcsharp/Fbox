# SPDX-License-Identifier: GPL-3.0-or-later
"""Unit tests for the add-on's pure modules. No Blender needed:

    python -I -m unittest discover -s packages/blender/addon/tests -t packages/blender/addon
"""
import json
import os
import struct
import sys
import tempfile
import unittest
import zlib

import fm1box_blender
from fm1box_blender import fcurves as FC
from fm1box_blender import ir as IR
from fm1box_blender import pngio
from fm1box_blender import quantize as Q
from fm1box_blender import validate as V


def widget(wid, x=0, y=0, w=10, h=10, **extra):
    """Minimal IR widget dict for tests."""
    out = {"id": wid, "type": "rect", "name": wid, "rect": {"x": x, "y": y, "w": w, "h": h}, "z": 0,
           "visible": True, "locked": False, "props": {}, "bindings": {}}
    out.update(extra)
    return out


def doc(widgets=None, **extra):
    """Minimal valid IR document for tests."""
    out = IR.new_ir({"id": "p", "name": "P"}, {"width": 240, "height": 240, "colorFormat": "rgb565"}, "fm1box", "2026-12-01T00:00:00.000Z")
    out["screens"] = [{"id": "s1", "name": "Main", "kind": "screen", "background": "#000000", "widgets": widgets or [], "focusOrder": []}]
    out.update(extra)
    return out


class ImportGuard(unittest.TestCase):
    """The pure modules stay importable without Blender."""
    def test_pure_modules_do_not_need_bpy(self):
        """Pure modules do not need bpy."""
        self.assertFalse(fm1box_blender.HAVE_BPY)
        self.assertNotIn("bpy", sys.modules)
        with self.assertRaises(RuntimeError):
            fm1box_blender.register()

    def test_bl_info_targets_blender_3_6(self):
        """Bl info targets blender 3 6."""
        self.assertEqual(fm1box_blender.bl_info["blender"], (3, 6, 0))
        self.assertEqual(".".join(map(str, fm1box_blender.bl_info["version"])), IR.ADDON_VERSION)


class IrHelpers(unittest.TestCase):
    """ir.py: numbers, coordinates, bindings, ids, document checks, atomic files."""
    def test_clean_number_removes_float32_noise(self):
        """Clean number removes float32 noise."""
        self.assertEqual(IR.clean_number(10.300000190734863), 10.3)
        self.assertIsInstance(IR.clean_number(12.0000001), int)
        self.assertEqual(IR.clean_number(-0.0), 0)
        self.assertEqual(IR.clean_number(float("nan")), 0)

    def test_coordinates_flip_y(self):
        """Coordinates flip y."""
        self.assertEqual(IR.pixel_to_blender(10, 20), (10.0, -20.0))
        self.assertEqual(IR.blender_to_pixel(10.0, -20.0), (10, 20))
        self.assertEqual(IR.rect_from_bounds(10, 110, -60, -20), {"x": 10, "y": 20, "w": 100, "h": 40})

    def test_snap_rect(self):
        """Snap rect."""
        self.assertEqual(IR.snap_rect({"x": 1.4, "y": 2.6, "w": 9.5, "h": 0.2}), {"x": 1, "y": 3, "w": 10, "h": 0})
        self.assertEqual(IR.snap_rect({"x": 1.4, "y": 2.6, "w": 9.5, "h": 0.2}, outward=True), {"x": 1, "y": 2, "w": 10, "h": 1})
        self.assertEqual(IR.snap_rect({"x": 76, "y": 36, "w": 48, "h": 48}, outward=True), {"x": 76, "y": 36, "w": 48, "h": 48})
        self.assertTrue(IR.is_integer_rect({"x": 1, "y": 2, "w": 3, "h": 4}))
        self.assertFalse(IR.is_integer_rect({"x": 1.5, "y": 2, "w": 3, "h": 4}))

    def test_binding_text_round_trip(self):
        """Binding text round trip."""
        binding = {"source": "param", "ref": "g1.cutoff", "map": {"inMin": 0, "inMax": 1, "outMin": 0, "outMax": 127}, "format": "%d"}
        parsed, error = IR.text_to_binding(IR.binding_to_text(binding))
        self.assertIsNone(error)
        self.assertEqual(parsed, binding)

    def test_binding_short_form_and_errors(self):
        """Binding short form and errors."""
        self.assertEqual(IR.text_to_binding("midi:cc:74")[0], {"source": "midi", "ref": "cc:74"})
        for bad in ("", "nonsense", "bogus:ref", '{"source":"param"}', "{not json", '{"source":"param","ref":"a","map":{"inMin":0}}'):
            parsed, error = IR.text_to_binding(bad)
            self.assertIsNone(parsed, bad)
            self.assertTrue(error)

    def test_parse_props_never_raises(self):
        """Parse props never raises."""
        self.assertEqual(IR.parse_props('{"fill":"#fff"}'), ({"fill": "#fff"}, None))
        self.assertEqual(IR.parse_props("")[0], {})
        self.assertIsNotNone(IR.parse_props("[1,2]")[1])
        self.assertIsNotNone(IR.parse_props("{oops")[1])

    def test_focus_order_and_z_sort(self):
        """Focus order and z sort."""
        widgets = [widget("a", focusIndex=2), widget("b", focusIndex=0, children=[widget("c", focusIndex=1)]), widget("d")]
        self.assertEqual(IR.focus_order(widgets), ["b", "c", "a"])
        ordered = IR.sort_by_z([dict(widget("x"), z=2), dict(widget("y"), z=0), dict(widget("z"), z=0)])
        self.assertEqual([w["id"] for w in ordered], ["y", "z", "x"])

    def test_dedupe_ids_keeps_the_original(self):
        """Dedupe ids keeps the original."""
        ids = IR.dedupe_ids([("w1", False), ("w1", True), (None, False), ("w2", False)])
        self.assertEqual(ids[1], "w1")
        self.assertNotEqual(ids[0], "w1")
        self.assertEqual(ids[3], "w2")
        self.assertEqual(len(set(ids)), 4)
        self.assertEqual(IR.dedupe_ids([("w1", False), ("w1", False)])[0], "w1")

    def test_check_ir_rejects_versions_and_bad_documents(self):
        """Check ir rejects versions and bad documents."""
        IR.check_ir(doc([widget("a")]))
        for mutate, code in (
            (lambda d: d.update(irVersion=IR.IR_VERSION + 1), "unsupported_version"),
            (lambda d: d.update(irVersion=0), "unsupported_version"),
            (lambda d: d.update(irVersion="1"), "invalid_ir"),
            (lambda d: d.update(format="something-else"), "invalid_ir"),
            (lambda d: d.update(display={"width": 0, "height": 240}), "invalid_ir"),
            (lambda d: d["screens"][0]["widgets"].append(widget("a")), "invalid_ir"),
            (lambda d: d["screens"][0]["widgets"].append({"id": "b", "type": "rect"}), "invalid_ir"),
            (lambda d: d["assets"].append({"id": "x", "path": "../evil.png"}), "unsafe_path"),
        ):
            bad = doc([widget("a")])
            mutate(bad)
            with self.assertRaises(IR.IrError) as caught:
                IR.check_ir(bad)
            self.assertEqual(caught.exception.code, code)

    def test_asset_paths(self):
        """Asset paths."""
        self.assertTrue(IR.is_safe_asset_path("assets/blender/a.png"))
        for bad in ("assets/../a.png", "/assets/a.png", "C:/assets/a.png", "assets\\a.png", "other/a.png", "assets", "assets/a.png.", "assets//a.png", "assets/a\x00.png", "~/assets/a"):
            self.assertFalse(IR.is_safe_asset_path(bad), bad)
        self.assertTrue(IR.is_safe_relative_path("images/logo.png"))
        for bad in ("../a.png", "a/../../b", "/abs", "C:/x", "a\\b", "a/./b", "nul:stream", ""):
            self.assertFalse(IR.is_safe_relative_path(bad), bad)
        IR.check_ir(doc([widget("a")], assets=[{"id": "x", "path": "images/logo.png"}]))

    def test_atomic_write_and_load(self):
        """Atomic write and load."""
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "nested", IR.FILE_FROM_BLENDER)
            IR.write_json_atomic(path, doc([widget("a")]))
            self.assertEqual(os.listdir(os.path.dirname(path)), [IR.FILE_FROM_BLENDER])
            loaded = IR.load_ir(path)
            self.assertEqual(loaded["screens"][0]["widgets"][0]["id"], "a")
            with open(path, "w", encoding="utf-8") as handle:
                handle.write("{broken")
            with self.assertRaises(IR.IrError):
                IR.load_ir(path)

    def test_content_signature_ignores_volatile_fields(self):
        """Content signature ignores volatile fields."""
        a, b = doc([widget("a")]), doc([widget("a")])
        b["provenance"]["exportedAt"] = "2030-01-01T00:00:00.000Z"
        b["diagnostics"] = [{"code": "x", "message": "y"}]
        self.assertEqual(IR.content_signature(a), IR.content_signature(b))
        b["screens"][0]["widgets"][0]["rect"]["x"] = 1
        self.assertNotEqual(IR.content_signature(a), IR.content_signature(b))


class FCurves(unittest.TestCase):
    """fcurves.py: time and easing mapping, channel mapping, motion assembly."""
    def test_time_conversion(self):
        """Time conversion."""
        self.assertEqual(FC.ms_to_frame(0), 1)
        self.assertEqual(FC.ms_to_frame(200, 60), 13)
        for t in (0, 1, 33, 150, 200, 999, 60000):
            self.assertEqual(FC.frame_to_ms(FC.ms_to_frame(t, 60), 60), t)
            self.assertEqual(FC.frame_to_ms(FC.ms_to_frame(t, 24, 10), 24, 10), t)

    def test_every_easing_round_trips_exactly(self):
        """Every easing round trips exactly."""
        for easing in ("linear", "easeIn", "easeOut", "easeInOut", "step", "bounce"):
            interpolation, blender_easing = FC.easing_to_blender(easing)
            back, note = FC.blender_to_easing(interpolation, blender_easing)
            self.assertEqual(back, easing)
            self.assertIsNone(note)

    def test_blender_only_interpolations_are_approximated_with_a_note(self):
        """Blender only interpolations are approximated with a note."""
        self.assertEqual(FC.blender_to_easing("BEZIER", "AUTO")[0], "easeInOut")
        self.assertIsNotNone(FC.blender_to_easing("BEZIER", "AUTO")[1])
        self.assertEqual(FC.blender_to_easing("CUBIC", "EASE_OUT")[0], "easeOut")
        self.assertEqual(FC.blender_to_easing("SINE", "AUTO")[0], "easeIn")
        self.assertEqual(FC.blender_to_easing("ELASTIC", "AUTO")[0], "easeOut")
        self.assertEqual(FC.blender_to_easing("QUAD", "AUTO"), ("easeIn", None))
        self.assertEqual(FC.blender_to_easing("BOUNCE", "AUTO"), ("bounce", None))
        self.assertIsNotNone(FC.blender_to_easing("BOUNCE", "EASE_IN")[1])
        self.assertEqual(FC.blender_to_easing("WHATEVER")[0], "linear")

    def test_channel_mapping(self):
        """Channel mapping."""
        self.assertEqual(FC.channel_for("x"), ("location", 0, 1))
        self.assertEqual(FC.channel_for("y"), ("location", 1, -1))
        self.assertEqual(FC.channel_for("w"), ("scale", 0, 1))
        self.assertEqual(FC.channel_for("h", sized_by_scale=False), ('["fm1box_h"]', 0, 1))
        self.assertEqual(FC.channel_for("opacity"), ('["fm1box_opacity"]', 0, 1))
        self.assertEqual(FC.property_for("location", 1)[:2], ("y", -1))
        self.assertEqual(FC.property_for('["opacity"]', 0)[0], "opacity")
        self.assertEqual(FC.property_for('["fm1box_scrollX"]', 0)[0], "scrollX")
        self.assertEqual(FC.property_for("hide_render", 0)[::2], ("opacity", "visibility"))
        for path, index in (("rotation_euler", 2), ("location", 2), ("scale", 2), ('["my_prop"]', 0), ("color", 0)):
            self.assertIsNone(FC.property_for(path, index)[0], path)
        self.assertIsNone(FC.property_for("scale", 0, sized_by_scale=False)[0])

    def test_curves_to_tracks(self):
        """Curves to tracks."""
        key = lambda f, v, i="LINEAR", e="AUTO": {"frame": f, "value": v, "interpolation": i, "easing": e}
        curves = [
            {"data_path": "location", "array_index": 0, "keys": [key(13, 10.0), key(1, 240.0, "QUAD", "EASE_OUT")]},
            {"data_path": "location", "array_index": 1, "keys": [key(1, -20.0, "CONSTANT"), key(10, -60.000001, "BOUNCE")]},
            {"data_path": "scale", "array_index": 0, "keys": [key(1, 100.0, "BEZIER"), key(7, 50.0)]},
            {"data_path": "hide_render", "array_index": 0, "keys": [key(1, 1.0), key(4, 0.0)]},
            {"data_path": "rotation_euler", "array_index": 2, "keys": [key(1, 0.0), key(13, 3.14)]},
            {"data_path": "hide_viewport", "array_index": 0, "keys": [key(1, 0.0)]},
        ]
        tracks, diagnostics = FC.curves_to_tracks("w1", curves, 60, 1, True, "Panel")
        by = {t["property"]: t["keyframes"] for t in tracks}
        self.assertEqual([t["property"] for t in tracks], ["x", "y", "w", "opacity"])
        self.assertEqual(by["x"], [{"t": 0, "value": 240, "easing": "easeOut"}, {"t": 200, "value": 10, "easing": "linear"}])
        self.assertEqual(by["y"], [{"t": 0, "value": 20, "easing": "step"}, {"t": 150, "value": 60, "easing": "bounce"}])
        self.assertEqual(by["w"][0], {"t": 0, "value": 100, "easing": "easeInOut"})
        self.assertEqual(by["opacity"], [{"t": 0, "value": 0, "easing": "step"}, {"t": 50, "value": 255, "easing": "step"}])
        codes = [d["code"] for d in diagnostics]
        self.assertEqual(codes.count("unsupported_channel"), 1)
        self.assertEqual(codes.count("duplicate_channel"), 1)
        self.assertEqual(codes.count("easing_approximated"), 1)
        self.assertIn("rotation", next(d["message"] for d in diagnostics if d["code"] == "unsupported_channel"))
        self.assertTrue(all(d["target"] == "w1" for d in diagnostics))

    def test_tracks_survive_a_trip_through_curves(self):
        """Tracks survive a trip through curves."""
        tracks = [
            {"target": "w1", "property": p, "keyframes": [
                {"t": 0, "value": 240, "easing": "easeOut"}, {"t": 33, "value": -12, "easing": "step"},
                {"t": 150, "value": 60, "easing": "bounce"}, {"t": 300, "value": 0, "easing": "easeInOut"}]}
            for p in IR.MOTION_PROPERTIES
        ]
        for sized in (True, False):
            curves = FC.tracks_to_curves(tracks, 60, 1, sized)
            back, diagnostics = FC.curves_to_tracks("w1", curves, 60, 1, sized)
            self.assertEqual(back, tracks)
            self.assertEqual(diagnostics, [])
        self.assertEqual(FC.tracks_duration_ms(tracks), 300)

    def test_keys_before_the_start_frame_and_collisions(self):
        """Keys before the start frame and collisions."""
        curves = [{"data_path": "location", "array_index": 0, "keys": [
            {"frame": -5, "value": 1, "interpolation": "LINEAR", "easing": "AUTO"},
            {"frame": 7, "value": 2, "interpolation": "LINEAR", "easing": "AUTO"},
            {"frame": 7.001, "value": 3, "interpolation": "LINEAR", "easing": "AUTO"}]}]
        tracks, diagnostics = FC.curves_to_tracks("w", curves)
        self.assertEqual([k["t"] for k in tracks[0]["keyframes"]], [0, 100])
        self.assertEqual(tracks[0]["keyframes"][1]["value"], 3)
        self.assertEqual(sorted(d["code"] for d in diagnostics), ["keyframe_before_start", "keyframe_collision"])

    def test_assemble_motions(self):
        """Assemble motions."""
        kf = lambda t, v: {"t": t, "value": v, "easing": "linear"}
        stored = [{"id": "m1", "name": "Slide", "kind": "custom", "direction": "left", "durationMs": 200, "easing": "easeOut", "tracks": [
            {"target": "w1", "property": "x", "keyframes": [kf(0, 0), kf(200, 10)]},
            {"target": "w1", "property": "y", "keyframes": [kf(0, 0)]},
            {"target": "gone", "property": "w", "keyframes": [kf(0, 5)]},
        ]}, {"id": "m2", "name": "Preset", "kind": "fade", "direction": "left", "durationMs": 100, "easing": "linear", "tracks": []}]
        derived = {
            "m1": {"name": "FM1:m1:w1", "targets": {"w1": [
                {"target": "w1", "property": "x", "keyframes": [kf(0, 0), kf(400, 99)]},
                {"target": "w1", "property": "opacity", "keyframes": [kf(0, 255)]}]}},
            "m_new": {"name": "CubeAction", "targets": {"w2": [{"target": "w2", "property": "h", "keyframes": [kf(0, 1), kf(500, 2)]}]}},
        }
        motions, diagnostics = FC.assemble_motions(stored, derived, {"w1", "w2"})
        self.assertEqual([m["id"] for m in motions], ["m1", "m2", "m_new"])
        m1 = motions[0]
        self.assertEqual([(t["target"], t["property"]) for t in m1["tracks"]], [("w1", "x"), ("gone", "w"), ("w1", "opacity")])
        self.assertEqual(m1["tracks"][0]["keyframes"][1]["value"], 99)
        self.assertEqual(m1["durationMs"], 400)
        self.assertEqual(m1["easing"], "easeOut")
        self.assertEqual([d["code"] for d in diagnostics], ["motion_extended"])
        self.assertEqual(motions[1]["tracks"], [])
        self.assertEqual(motions[2]["name"], "CubeAction")
        self.assertEqual(motions[2]["durationMs"], 500)
        self.assertEqual(stored[0]["durationMs"], 200, "input must not be mutated")


class Quantize(unittest.TestCase):
    """quantize.py: RGB565 / mono previews and device byte sizes."""
    def test_rgb565_packing(self):
        """Rgb565 packing."""
        self.assertEqual(Q.rgb888_to_565(255, 255, 255), 0xFFFF)
        self.assertEqual(Q.rgb888_to_565(255, 0, 0), 0xF800)
        self.assertEqual(Q.rgb888_to_565(0, 255, 0), 0x07E0)
        self.assertEqual(Q.rgb888_to_565(0, 0, 255), 0x001F)
        self.assertEqual(Q.rgb565_to_888(0xFFFF), (255, 255, 255))
        self.assertEqual(Q.rgb565_to_888(0), (0, 0, 0))
        for c in (0, 0x1234, 0xABCD, 0xFFFF, 0x8410):
            self.assertEqual(Q.rgb888_to_565(*Q.rgb565_to_888(c)), c)

    def test_quantize_statistics(self):
        """Quantize statistics."""
        rgba = bytes([255, 255, 255, 255, 10, 20, 30, 255, 11, 21, 31, 255, 200, 100, 50, 10])
        out, stats = Q.quantize_rgba_565(rgba)
        self.assertEqual(len(out), len(rgba))
        self.assertEqual(out[:4], bytes([255, 255, 255, 255]))
        self.assertEqual(out[12:16], bytes([0, 0, 0, 0]))
        self.assertEqual(stats["uniqueBefore"], 3)
        self.assertEqual(stats["uniqueAfter"], 2)
        self.assertEqual(stats["transparent"], 1)
        self.assertEqual(stats["opaque"], 3)
        self.assertLessEqual(stats["maxError"], 7)
        again, stats2 = Q.quantize_rgba_565(out)
        self.assertEqual(again, out)
        self.assertEqual(stats2["maxError"], 0)

    def test_mono_and_budgets(self):
        """Mono and budgets."""
        out, stats = Q.quantize_rgba_mono1(bytes([250, 250, 250, 255, 5, 5, 5, 255, 255, 255, 255, 0]))
        self.assertEqual(out, bytes([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 0]))
        self.assertEqual(stats["on"], 1)
        self.assertEqual(Q.target_bytes(240, 240, 1, "rgb565"), 115200)
        self.assertEqual(Q.target_bytes(32, 32, 4, "rgb565"), 8192)
        self.assertEqual(Q.target_bytes(9, 8, 1, "mono1"), 16)
        self.assertEqual(Q.target_bytes(16, 16, 1, "palette256"), 768)
        self.assertEqual(Q.target_bytes(None, None, 1, "source", 1234), 1234)
        self.assertIsNone(Q.target_bytes(None, 8, 1, "rgb565"))
        self.assertEqual(Q.count_opaque(bytes([0, 0, 0, 0, 1, 1, 1, 9])), 1)


def filtered_png(width, height, rgba, ftype):
    """Encode with one specific PNG filter so the decoder's unfilter paths are all exercised."""
    bpp, stride = 4, width * 4
    raw, prev = bytearray(), bytearray(stride)
    for y in range(height):
        line = rgba[y * stride:(y + 1) * stride]
        out = bytearray(stride)
        for i in range(stride):
            a = line[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            pred = {0: 0, 1: a, 2: b, 3: (a + b) >> 1, 4: pngio._paeth(a, b, c)}[ftype]
            out[i] = (line[i] - pred) & 0xFF
        raw.append(ftype)
        raw += out
        prev = bytearray(line)
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    return pngio.SIGNATURE + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(bytes(raw))) + chunk(b"IEND", b"")


class Png(unittest.TestCase):
    """pngio.py: encoding, decoding of every filter type, stitching."""
    def setUp(self):
        """A small RGBA test image."""
        self.w, self.h = 7, 5
        self.rgba = bytes((x * 37 + y * 11 + c * 53) & 0xFF for y in range(self.h) for x in range(self.w) for c in range(4))

    def test_encode_decode_round_trip(self):
        """Encode decode round trip."""
        data = pngio.encode_png(self.w, self.h, self.rgba)
        self.assertEqual(pngio.png_size(data), (self.w, self.h))
        self.assertEqual(pngio.decode_png(data), (self.w, self.h, self.rgba))

    def test_all_filter_types_decode(self):
        """All filter types decode."""
        for ftype in range(5):
            self.assertEqual(pngio.decode_png(filtered_png(self.w, self.h, self.rgba, ftype))[2], self.rgba, "filter %d" % ftype)

    def test_errors(self):
        """Errors."""
        with self.assertRaises(pngio.PngError):
            pngio.decode_png(b"not a png at all")
        with self.assertRaises(pngio.PngError):
            pngio.png_size(b"\x89PNG")
        with self.assertRaises(pngio.PngError):
            pngio.encode_png(2, 2, b"\x00" * 15)

    def test_stitch_and_files(self):
        """Stitch and files."""
        red, blue = bytes([255, 0, 0, 255]) * 4, bytes([0, 0, 255, 255]) * 4
        w, h, strip = pngio.stitch_horizontal([red, blue], 2, 2)
        self.assertEqual((w, h), (4, 2))
        self.assertEqual(strip[:16], bytes([255, 0, 0, 255] * 2 + [0, 0, 255, 255] * 2))
        with self.assertRaises(pngio.PngError):
            pngio.stitch_horizontal([red, blue[:8]], 2, 2)
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "strip.png")
            size = pngio.write_png(path, w, h, strip)
            self.assertEqual(os.path.getsize(path), size)
            self.assertEqual(pngio.read_png(path), (w, h, strip))
            self.assertEqual(len(IR.sha256_file(path)), 64)


class Validate(unittest.TestCase):
    """validate.py: design warnings."""
    def codes(self, document, budget=None):
        """Diagnostic codes for `document` (optionally with a byte budget)."""
        return sorted(d["code"] for d in V.validate_ir(document, budget))

    def test_clean_document_has_no_warnings(self):
        """Clean document has no warnings."""
        self.assertEqual(self.codes(doc([widget("a", 0, 0, 240, 240, focusIndex=0)])), [])

    def test_geometry_warnings(self):
        """Geometry warnings."""
        widgets = [widget("off", 300, 10), widget("part", 235, 10), widget("frac", 1.5, 2), widget("empty", 5, 5, 0, 4),
                   widget("grp", 200, 200, 40, 40, type="group", children=[widget("child", 30, 0, 20, 10)])]
        codes = self.codes(doc(widgets))
        self.assertEqual(codes, ["empty_rect", "non_integer_rect", "off_screen", "partly_off_screen", "partly_off_screen"])

    def test_semantic_warnings(self):
        """Semantic warnings."""
        widgets = [widget("a", focusIndex=1), widget("b", focusIndex=1), widget("c", type="sparkline"), widget("d", props={"assetId": "nope"})]
        self.assertEqual(self.codes(doc(widgets)), ["duplicate_focus", "missing_asset", "unknown_widget_type"])
        document = doc([widget("a", focusIndex=0)])
        document["screens"][0]["focusOrder"] = ["zzz"]
        self.assertEqual(self.codes(document), ["focus_order_mismatch"])

    def test_asset_budget(self):
        """Asset budget."""
        document = doc([widget("a")])
        document["assets"] = [
            {"id": "big", "name": "Big", "kind": "image", "path": "assets/big.png", "bytes": 10, "width": 240, "height": 240, "targetFormat": "rgb565"},
            {"id": "small", "name": "Small", "kind": "icon", "path": "assets/s.png", "bytes": 10, "width": 8, "height": 8, "targetFormat": "mono1"},
        ]
        self.assertEqual(self.codes(document), [])
        self.assertEqual(self.codes(document, 200000), [])
        self.assertEqual(self.codes(document, 100000), ["asset_over_budget", "assets_over_budget"])
        document["limits"] = {"assetByteBudget": 115207}
        self.assertEqual(self.codes(document), ["assets_over_budget"])

    def test_motion_warnings(self):
        """Motion warnings."""
        document = doc([widget("a")])
        document["motions"] = [{"id": "m", "name": "M", "durationMs": 100, "tracks": [
            {"target": "a", "property": "x", "keyframes": [{"t": 0, "value": 1.5, "easing": "linear"}, {"t": 250, "value": 2, "easing": "linear"}]}]}]
        self.assertEqual(self.codes(document), ["keyframe_out_of_range", "non_integer_keyframe"])

    def test_diagnostics_are_json_serialisable(self):
        """Diagnostics are json serialisable."""
        json.dumps(V.validate_ir(doc([widget("off", 999, 999)])))


if __name__ == "__main__":
    unittest.main()


class TestMesh2d(unittest.TestCase):
    """fbox/mesh2d payloads built from mesh data (OP-22: Blender copy -> fBox paste)."""

    def frame(self):
        """A 4x4 square frame in the XY plane with a 2x2 hole (8 quads), like a boolean-cut panel."""
        from fm1box_blender import mesh2d as M
        pts = [(0, 0, 0), (4, 0, 0), (4, 4, 0), (0, 4, 0), (1, 1, 0), (3, 1, 0), (3, 3, 0), (1, 3, 0)]
        faces = [([0, 1, 5, 4], "#808080"), ([1, 2, 6, 5], "#808080"), ([2, 3, 7, 6], "#808080"), ([3, 0, 4, 7], "#808080")]
        edges = [(0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (2, 6), (3, 7)]
        tris = []
        for f, c in faces:
            tris += [(f[0], f[1], f[2], c), (f[0], f[2], f[3], c)]
        return M.mesh_data("Frame", pts, edges, faces, tris)

    def test_outline_drops_inner_seams_and_keeps_holes(self):
        d = self.frame()
        self.assertEqual(sorted(d["edges"]), sorted([(0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (6, 7), (7, 4)]))
        from fm1box_blender import mesh2d as M
        self.assertEqual(len(M.mesh_data("x", d["points"], [(0, 4)], [], outline=True)["edges"]), 1)  # loose edge kept

    def test_single_payload_projection_fit_and_fill(self):
        from fm1box_blender import mesh2d as M
        p = M.build_payload(self.frame(), "auto", 100, 2)
        self.assertEqual((p["kind"], p["version"]), ("fbox/mesh2d", 1))
        self.assertEqual(p["source"]["projection"], "top")  # flat in Z
        self.assertEqual((p["viewW"], p["viewH"]), (100, 100))
        # +Y is screen up: vertex 0 (y=0) at the bottom-left, vertex 3 (y=4) at the top-left
        self.assertEqual(p["vertices"][0], [2, 98])
        self.assertEqual(p["vertices"][3], [2, 2])
        self.assertEqual(len(p["tris"]), 8)
        self.assertEqual(set(p["triColor"]), {"#808080"})
        self.assertNotIn("placement", p)
        json.loads(M.to_clipboard_text(p))

    def test_set_keeps_layout_and_fits_screen(self):
        from fm1box_blender import mesh2d as M
        panel = self.frame()
        button = M.mesh_data("Button", [(5, 0, 0), (7, 0, 0), (7, 1, 0), (5, 1, 0)], [(0, 1), (1, 2), (2, 3), (3, 0)],
                             [([0, 1, 2, 3], None)], [(0, 1, 2, None), (0, 2, 3, None)])
        s = M.build_set([panel, button], "auto", (240, 240))
        self.assertEqual(s["kind"], "fbox/mesh2d-set")
        a, b = s["items"]
        # union is 7 x 4 units -> 240 / 7 px per unit, centred vertically
        self.assertEqual(a["placement"]["x"], 0)
        self.assertEqual(b["placement"]["x"] + b["placement"]["w"], 240)
        self.assertEqual(a["placement"]["y"], round((240 - 4 * 240 / 7) / 2))
        self.assertEqual(b["triColor"], ["", ""])
        self.assertAlmostEqual(b["viewW"], 2 * 240 / 7, places=1)

    def test_groups_names_and_limits(self):
        from fm1box_blender import mesh2d as M
        n = M.MAX_GROUPS + 2
        pts = [(i, 0, i % 3) for i in range(n)]
        d = M.mesh_data("many", pts, [(i, i + 1) for i in range(n - 1)], vertex_groups=[[(i, 1.0)] for i in range(n)], group_names=["g%d" % i for i in range(n)])
        p = M.build_payload(d, "front")
        self.assertEqual(len(p["groups"]), M.MAX_GROUPS)
        self.assertEqual(p["vertexGroup"][-2:], [-1, -1])
        self.assertEqual(len(p["channels"]), M.MAX_CHANNELS)
        self.assertEqual(M.suggest_channel("Speaker cone")["kind"], "scale")
        self.assertEqual(M.suggest_channel("knob pointer")["kind"], "rotate")
        self.assertEqual(M.hex_color((1, 0.5, 0, 1)), "#FF8000")
        self.assertEqual(M.project_point((1, 2, 3), "side"), (2, -3))
        self.assertEqual(M.auto_projection([(0, 0, 0), (1, 0, 5), (2, 0.1, 9)]), "front")
        with self.assertRaises(ValueError):
            M.project_point((0, 0, 0), "iso")
        with self.assertRaises(M.MeshTooLarge):
            M.build_payload(M.mesh_data("big", [(i, 0, 0) for i in range(M.MAX_VERTICES + 1)], []))
        with self.assertRaises(ValueError):
            M.build_payload(M.mesh_data("bad", [(0, 0, 0)], [(0, 3)]))
        with self.assertRaises(ValueError):
            M.build_set([])

    def test_widget_type_list_includes_mesh2d(self):
        self.assertIn("mesh2d", IR.WIDGET_TYPES)
