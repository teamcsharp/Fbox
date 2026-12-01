# SPDX-License-Identifier: GPL-3.0-or-later
# FM1box Blender add-on -- pure F-curve <-> motion-track conversion (no bpy import; unit-testable).
"""Convert between Blender animation channels and FM1box motion tracks.

Blender side (plain data, extracted by scene.py):
    curve = {"data_path": "location", "array_index": 0,
             "keys": [{"frame": 1.0, "value": 10.0, "interpolation": "LINEAR", "easing": "AUTO"}, ...]}

FM1box side (project-model vocabulary):
    track = {"target": "<widget id>|from|to|sprite", "property": "x",
             "keyframes": [{"t": <ms>, "value": <number>, "easing": "linear"}, ...]}

Conventions shared with packages/motion: keyframe time is in MILLISECONDS from the start of the
motion, and a keyframe's easing shapes the segment from that key to the NEXT one -- the same meaning
Blender gives a keyframe's interpolation, so the mapping is one-to-one per key.
"""
from .ir import ANIM_PREFIX, MOTION_PROPERTIES, P_H, P_W, clean_number

DEFAULT_FPS = 60
FRAME_START = 1

# FM1box easing -> (Blender interpolation, Blender easing). The FM-1 runtime uses quadratic curves.
EASING_TO_BLENDER = {
    "linear": ("LINEAR", "AUTO"),
    "step": ("CONSTANT", "AUTO"),
    "easeIn": ("QUAD", "EASE_IN"),
    "easeOut": ("QUAD", "EASE_OUT"),
    "easeInOut": ("QUAD", "EASE_IN_OUT"),
    "bounce": ("BOUNCE", "EASE_OUT"),
}
# Blender's "automatic" easing is ease-out for the dynamic effects and ease-in for everything else.
_AUTO_OUT = ("BACK", "BOUNCE", "ELASTIC")
_DIRECTION = {"EASE_IN": "easeIn", "EASE_OUT": "easeOut", "EASE_IN_OUT": "easeInOut"}


def ms_to_frame(t_ms, fps=DEFAULT_FPS, frame_start=FRAME_START):
    """Milliseconds from the motion start -> (fractional) Blender frame number."""
    return frame_start + float(t_ms) * fps / 1000.0


def frame_to_ms(frame, fps=DEFAULT_FPS, frame_start=FRAME_START):
    """Blender frame number -> whole milliseconds from the motion start (the FM1box convention)."""
    return int(round((float(frame) - frame_start) * 1000.0 / fps))


def easing_to_blender(easing):
    """FM1box easing -> (Blender interpolation, Blender easing); unknown easings fall back to linear."""
    return EASING_TO_BLENDER.get(easing, EASING_TO_BLENDER["linear"])


def blender_to_easing(interpolation, easing="AUTO"):
    """-> (FM1box easing, note or None). A note means the conversion is an approximation."""
    if interpolation == "LINEAR":
        return "linear", None
    if interpolation == "CONSTANT":
        return "step", None
    resolved = easing
    if easing not in _DIRECTION:
        resolved = "EASE_OUT" if interpolation in _AUTO_OUT else "EASE_IN"
    if interpolation == "QUAD":
        return _DIRECTION[resolved], None
    if interpolation == "BOUNCE":
        if resolved == "EASE_OUT":
            return "bounce", None
        return "bounce", "Bounce %s is not available on the device; using bounce (ease out)" % resolved.lower().replace("_", " ")
    if interpolation == "BEZIER":
        return "easeInOut", "Bezier handles are approximated as easeInOut"
    if interpolation in ("SINE", "CUBIC", "QUART", "QUINT", "EXPO", "CIRC"):
        return _DIRECTION[resolved], "%s easing is approximated by the device's quadratic %s" % (interpolation.capitalize(), _DIRECTION[resolved])
    if interpolation in ("BACK", "ELASTIC"):
        return _DIRECTION[resolved], "%s overshoot is not available on the device; using %s" % (interpolation.capitalize(), _DIRECTION[resolved])
    return "linear", "Unknown interpolation %s; using linear" % interpolation


def anim_prop_path(prop):
    """Data path of the custom property that animates motion property `prop` (e.g. ["fm1box_opacity"])."""
    return '["%s%s"]' % (ANIM_PREFIX, prop)


def channel_for(prop, sized_by_scale=True):
    """Motion property -> (data_path, array_index, sign)."""
    if prop == "x":
        return "location", 0, 1
    if prop == "y":
        return "location", 1, -1
    if prop == "w":
        return ("scale", 0, 1) if sized_by_scale else ('["%s"]' % P_W, 0, 1)
    if prop == "h":
        return ("scale", 1, 1) if sized_by_scale else ('["%s"]' % P_H, 0, 1)
    return anim_prop_path(prop), 0, 1


def property_for(data_path, array_index, sized_by_scale=True):
    """Blender channel -> (motion property, sign, mode) or (None, None, reason)."""
    if data_path == "location":
        if array_index == 0:
            return "x", 1, "value"
        if array_index == 1:
            return "y", -1, "value"
        return None, None, "location Z only sets the layer order; it cannot be animated on the device"
    if data_path == "scale":
        if not sized_by_scale:
            return None, None, "scale is not the size of this object (animate fm1box_w / fm1box_h instead)"
        if array_index == 0:
            return "w", 1, "value"
        if array_index == 1:
            return "h", 1, "value"
        return None, None, "scale Z has no meaning on a 2D display"
    if data_path in ("hide_render", "hide_viewport"):
        return "opacity", 1, "visibility"
    if data_path in ('["%s"]' % P_W, '["%s"]' % P_H):
        return ("w" if data_path == '["%s"]' % P_W else "h"), 1, "value"
    if data_path.startswith('["') and data_path.endswith('"]'):
        name = data_path[2:-2]
        if name.startswith(ANIM_PREFIX):
            name = name[len(ANIM_PREFIX):]
        if name in MOTION_PROPERTIES:
            return name, 1, "value"
        return None, None, 'custom property "%s" is not an FM1box motion property' % data_path[2:-2]
    if data_path.startswith(("rotation", "delta_rotation")):
        return None, None, "rotation cannot be animated on the device (render it into a sprite sheet instead)"
    return None, None, 'channel "%s" has no FM1box equivalent' % data_path


def curves_to_tracks(target, curves, fps=DEFAULT_FPS, frame_start=FRAME_START, sized_by_scale=True, label=None):
    """Blender channels of one object/action -> (tracks, diagnostics)."""
    diagnostics = []
    label = label or target
    by_property = {}
    for curve in curves:
        prop, sign, mode = property_for(curve["data_path"], curve.get("array_index", 0), sized_by_scale)
        channel = "%s[%d]" % (curve["data_path"], curve.get("array_index", 0))
        if prop is None:
            diagnostics.append({"code": "unsupported_channel", "severity": "warning", "target": target,
                                "message": '"%s": animation channel %s is not exported: %s.' % (label, channel, mode)})
            continue
        if prop in by_property:
            diagnostics.append({"code": "duplicate_channel", "severity": "warning", "target": target,
                                "message": '"%s": channel %s also drives "%s"; only the first channel is exported.' % (label, channel, prop)})
            continue
        keyframes, seen_t = [], {}
        for key in sorted(curve.get("keys", []), key=lambda k: k["frame"]):
            t = frame_to_ms(key["frame"], fps, frame_start)
            if t < 0:
                diagnostics.append({"code": "keyframe_before_start", "severity": "warning", "target": target,
                                    "message": '"%s": a key of %s lies before the scene start frame; moved to 0 ms.' % (label, channel)})
                t = 0
            if mode == "visibility":
                value, easing, note = (0 if key["value"] >= 0.5 else 255), "step", None
            else:
                value = clean_number(sign * key["value"])
                if value == 0:
                    value = 0  # no negative zero
                easing, note = blender_to_easing(key.get("interpolation", "LINEAR"), key.get("easing", "AUTO"))
            if note:
                diagnostics.append({"code": "easing_approximated", "severity": "info", "target": target,
                                    "message": '"%s" %s @ %d ms: %s.' % (label, prop, t, note)})
            frame = {"t": t, "value": value, "easing": easing}
            if t in seen_t:
                keyframes[seen_t[t]] = frame
                diagnostics.append({"code": "keyframe_collision", "severity": "info", "target": target,
                                    "message": '"%s" %s: two keys fall on %d ms; the later one wins.' % (label, prop, t)})
            else:
                seen_t[t] = len(keyframes)
                keyframes.append(frame)
        if keyframes:
            by_property[prop] = {"target": target, "property": prop, "keyframes": keyframes}
    tracks = [by_property[p] for p in MOTION_PROPERTIES if p in by_property]
    return tracks, diagnostics


def tracks_to_curves(tracks, fps=DEFAULT_FPS, frame_start=FRAME_START, sized_by_scale=True):
    """Motion tracks of ONE target -> Blender channel descriptions."""
    curves = []
    for track in tracks:
        if track.get("property") not in MOTION_PROPERTIES:
            continue
        data_path, index, sign = channel_for(track["property"], sized_by_scale)
        keys = []
        for k in track.get("keyframes", []):
            interpolation, easing = easing_to_blender(k.get("easing", "linear"))
            keys.append({"frame": ms_to_frame(k["t"], fps, frame_start), "value": sign * float(k["value"]),
                         "interpolation": interpolation, "easing": easing})
        curves.append({"data_path": data_path, "array_index": index, "keys": keys, "property": track["property"]})
    return curves


def tracks_duration_ms(tracks):
    """Time of the latest keyframe over all tracks, in milliseconds (0 when there are none)."""
    longest = 0
    for track in tracks:
        for k in track.get("keyframes", []):
            longest = max(longest, k.get("t", 0))
    return longest


def assemble_motions(stored_motions, derived, present_targets):
    """Merge the motions FM1box sent with what the Blender scene now contains.

    stored_motions   motions from the last imported IR (meta + tracks), in order
    derived          {motion_id: {"name": str, "targets": {target: [track, ...]}}} read from Actions
    present_targets  ids that exist as objects in the scene; for these the scene is authoritative

    Tracks whose target is NOT in the scene (a widget on a screen that was not exported) are carried
    through untouched, so exporting a single screen never destroys animation of the others.
    """
    diagnostics = []
    out = []
    seen = set()
    for stored in stored_motions:
        motion = dict(stored)
        seen.add(motion["id"])
        scene_tracks = (derived.get(motion["id"]) or {}).get("targets", {})
        used = set()
        tracks = []
        for track in stored.get("tracks", []):
            target, key = track["target"], (track["target"], track["property"])
            if target not in present_targets:
                tracks.append(track)
                continue
            replacement = next((t for t in scene_tracks.get(target, []) if t["property"] == track["property"]), None)
            if replacement is not None:
                tracks.append(replacement)
                used.add(key)
        for target in sorted(scene_tracks):
            for track in scene_tracks[target]:
                if (target, track["property"]) not in used:
                    tracks.append(track)
        motion["tracks"] = tracks
        longest = tracks_duration_ms(tracks)
        if longest > motion.get("durationMs", 0):
            diagnostics.append({"code": "motion_extended", "severity": "info", "target": motion["id"],
                                "message": 'Motion "%s": keyframes reach %d ms; duration extended from %s ms.' % (motion.get("name", motion["id"]), longest, motion.get("durationMs", 0))})
            motion["durationMs"] = longest
        motion.setdefault("timeUnit", "ms")
        out.append(motion)
    for motion_id in sorted(derived):
        if motion_id in seen:
            continue
        info = derived[motion_id]
        tracks = [t for target in sorted(info.get("targets", {})) for t in info["targets"][target]]
        if not tracks:
            continue
        out.append({"id": motion_id, "name": info.get("name") or motion_id, "kind": "custom", "direction": "left",
                    "durationMs": tracks_duration_ms(tracks), "easing": "linear", "tracks": tracks, "timeUnit": "ms"})
    return out, diagnostics
