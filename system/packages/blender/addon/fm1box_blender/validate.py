# SPDX-License-Identifier: GPL-3.0-or-later
# FM1box Blender add-on -- pure design validation (no bpy import; unit-testable).
"""Warnings for an FM1box Scene IR document (mirrors validateIr in packages/blender/src/index.ts).

Nothing here blocks an export: the result is a list of diagnostics
    {"code": str, "severity": "info"|"warning"|"error", "target": id, "message": str}
shown in the FM1box panel in Blender and again in FM1box before import.
"""
from .ir import WIDGET_TYPES, focus_order
from .quantize import target_bytes

ASSET_PROP_KEYS = ("assetId", "fontAssetId", "iconAssetId", "spriteAssetId")


def _diag(code, message, target=None, severity="warning"):
    """Build one diagnostic dict."""
    out = {"code": code, "severity": severity, "message": message}
    if target is not None:
        out["target"] = target
    return out


def _is_int(value):
    """True when `value` is a whole number (within 1e-6)."""
    return abs(float(value) - round(float(value))) < 1e-6


def validate_ir(ir, asset_byte_budget=None):
    """Design warnings for an IR document: geometry, types, focus, missing assets, byte budget, keyframes."""
    out = []
    width, height = ir["display"]["width"], ir["display"]["height"]
    assets = {a["id"]: a for a in ir.get("assets", [])}
    for screen in ir.get("screens", []):
        sname = screen.get("name", screen["id"])
        focus = {}

        def walk(widgets, ox, oy):
            """Check `widgets` (offset by their parent's origin) and recurse into children."""
            for w in widgets:
                r = w["rect"]
                name = w.get("name", w["id"])
                x, y = ox + r["x"], oy + r["y"]
                if not all(_is_int(r[k]) for k in ("x", "y", "w", "h")):
                    out.append(_diag("non_integer_rect", '"%s" on "%s" has a non-integer rectangle (%s, %s, %sx%s); the device draws whole pixels.'
                                     % (name, sname, r["x"], r["y"], r["w"], r["h"]), w["id"]))
                if r["w"] <= 0 or r["h"] <= 0:
                    out.append(_diag("empty_rect", '"%s" on "%s" has no area (%sx%s).' % (name, sname, r["w"], r["h"]), w["id"]))
                elif x + r["w"] <= 0 or y + r["h"] <= 0 or x >= width or y >= height:
                    out.append(_diag("off_screen", '"%s" on "%s" is completely outside the %dx%d display.' % (name, sname, width, height), w["id"]))
                elif x < 0 or y < 0 or x + r["w"] > width or y + r["h"] > height:
                    out.append(_diag("partly_off_screen", '"%s" on "%s" extends beyond the %dx%d display and will be clipped.' % (name, sname, width, height), w["id"]))
                if w.get("type") not in WIDGET_TYPES:
                    out.append(_diag("unknown_widget_type", '"%s" has unknown type "%s" (FM1box imports it as "custom").' % (name, w.get("type")), w["id"]))
                index = w.get("focusIndex")
                if index is not None:
                    if index in focus:
                        out.append(_diag("duplicate_focus", '"%s" and widget %s on "%s" share focus index %s.' % (name, focus[index], sname, index), w["id"]))
                    else:
                        focus[index] = w["id"]
                for key in ASSET_PROP_KEYS:
                    ref = (w.get("props") or {}).get(key)
                    if isinstance(ref, str) and ref and ref not in assets:
                        out.append(_diag("missing_asset", '"%s" references asset %s, which is not in the scene.' % (name, ref), w["id"]))
                walk(w.get("children") or [], x, y)

        walk(screen.get("widgets", []), 0, 0)
        declared = screen.get("focusOrder") or []
        if declared and declared != focus_order(screen.get("widgets", [])):
            out.append(_diag("focus_order_mismatch", 'Screen "%s": focusOrder disagrees with the widgets\' focusIndex values; focusIndex wins.' % sname, screen["id"], "info"))
    budget = asset_byte_budget or (ir.get("limits") or {}).get("assetByteBudget")
    total = 0
    for a in ir.get("assets", []):
        need = target_bytes(a.get("width"), a.get("height"), a.get("frames"), a.get("targetFormat", "source"), a.get("bytes", 0))
        if need is None:
            continue
        total += need
        if budget and need > budget:
            out.append(_diag("asset_over_budget", 'Asset "%s" needs %d bytes as %s, more than the whole asset budget (%d bytes).'
                             % (a.get("name", a["id"]), need, a.get("targetFormat"), budget), a["id"]))
    if budget and total > budget:
        out.append(_diag("assets_over_budget", "Assets need %d bytes on the device, over the budget of %d bytes." % (total, budget)))
    for m in ir.get("motions", []):
        duration = m.get("durationMs", 0)
        for t in m.get("tracks", []):
            if any(k["t"] < 0 or k["t"] > duration for k in t.get("keyframes", [])):
                out.append(_diag("keyframe_out_of_range", 'Motion "%s": a keyframe of %s.%s lies outside 0..%s ms.'
                                 % (m.get("name", m["id"]), t["target"], t["property"], duration), m["id"]))
            if any(not _is_int(k["value"]) for k in t.get("keyframes", [])):
                out.append(_diag("non_integer_keyframe", 'Motion "%s": %s.%s has non-integer values; the device rounds them.'
                                 % (m.get("name", m["id"]), t["target"], t["property"]), m["id"], "info"))
    return out
