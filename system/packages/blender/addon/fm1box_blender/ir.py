# SPDX-License-Identifier: GPL-3.0-or-later
# FM1box Blender add-on -- pure helpers for the FM1box Scene IR (no bpy import; unit-testable).
"""FM1box Scene IR helpers.

The IR is documented in packages/blender/IR.md of the FM1box repository. This module mirrors the
TypeScript schema (packages/blender/src/index.ts): constants, loading with a version gate, atomic
writing, coordinate conversion (1 Blender unit = 1 pixel, pixel Y grows downwards) and the
serialisation of semantic metadata into Blender custom properties.
"""
import hashlib
import json
import math
import os
import uuid

IR_FORMAT = "fm1box-scene-ir"
IR_VERSION = 1
IR_MIN_VERSION = 1
ADDON_VERSION = "0.1.0"

FILE_FROM_FM1BOX = "fm1box.ir.json"
FILE_FROM_BLENDER = "blender.ir.json"
FILE_REPORT = "blender.report.json"

WIDGET_TYPES = (
    "text", "rect", "line", "ellipse", "image", "icon", "knob", "fader", "meter", "waveform", "scope",
    "envelope", "tracker", "pianoroll", "sequencer", "list", "group", "custom",
)
BINDING_SOURCES = ("param", "audio", "midi", "device", "storage", "state", "const")
MOTION_PROPERTIES = (
    "x", "y", "w", "h", "opacity", "clipX", "clipY", "clipW", "clipH", "frame", "scrollX", "scrollY",
)
LAYER_TARGETS = ("from", "to", "sprite")
TARGET_FORMATS = ("rgb565", "mono1", "palette16", "palette256", "gray4", "source")

# Custom property names (object level).
P_KIND = "fm1box_kind"            # "screen" | "widget" | "layer" | "guide" | "decoration"
P_TYPE = "fm1box_type"            # widget type
P_ID = "fm1box_id"                # stable id
P_NAME = "fm1box_name"            # FM1box-side name (Blender names are unique and length-limited)
P_OBJNAME = "fm1box_objname"      # the Blender name we gave the object (detects renames / duplicates)
P_PROPS = "fm1box_props"          # JSON object
P_FOCUS = "fm1box_focus"          # int, -1 = not focusable
P_COMPONENT = "fm1box_component"  # component id
P_RENDER = "fm1box_render_as_asset"
P_FRAMES = "fm1box_sprite_frames"
P_TARGET_FORMAT = "fm1box_target_format"
P_REST = "fm1box_rest"            # JSON [x, y, w, h]: rest rectangle of animated widgets
P_W = "fm1box_w"                  # size of objects whose scale is not their size (groups, layers)
P_H = "fm1box_h"
P_SCREEN = "fm1box_screen"        # JSON {kind, background, instrumentId, notes}
P_ORDER = "fm1box_order"
P_MOTION = "fm1box_motion"        # on Actions: motion id
BINDING_PREFIX = "fm1box_binding_"
ANIM_PREFIX = "fm1box_"           # ["fm1box_opacity"], ["fm1box_clipX"] ...
RESERVED_PREFIX = "fm1box_"


class IrError(Exception):
    """A Scene IR problem with a machine-readable `code` (invalid_ir, unsupported_version, unsafe_path, not_found ...)."""
    def __init__(self, code, message):
        """Create the error with its `code` and human-readable `message`."""
        super().__init__(message)
        self.code = code


def new_id(prefix):
    """Fresh stable id with the given prefix, marked as created in Blender (e.g. w_bl0123456789)."""
    return "%s_bl%s" % (prefix, uuid.uuid4().hex[:10])


def clean_number(value, digits=4):
    """Round away float32 noise; integral values become ints (pixels are integers on the device)."""
    v = float(value)
    if math.isnan(v) or math.isinf(v):
        return 0
    r = round(v, digits)
    if abs(r - round(r)) < 10 ** (-digits):
        return int(round(r))
    return r


def pixel_to_blender(x, y):
    """Pixel (x right, y down) -> Blender XY plane (x right, y up)."""
    return (float(x), -float(y))


def blender_to_pixel(bx, by):
    """Blender XY (y up) -> pixel coordinates (y down), float32 noise removed."""
    return (clean_number(bx), clean_number(-by))


def rect_from_bounds(min_x, max_x, min_y, max_y):
    """Blender-space bounds (y up) -> pixel rect {x, y, w, h} (y down)."""
    return {
        "x": clean_number(min_x), "y": clean_number(-max_y),
        "w": clean_number(max_x - min_x), "h": clean_number(max_y - min_y),
    }


def snap_rect(rect, outward=False):
    """Snap a rect to whole pixels. `outward` grows it to cover the original (rendered assets)."""
    if outward:
        x0, y0 = math.floor(rect["x"] + 1e-6), math.floor(rect["y"] + 1e-6)
        x1, y1 = math.ceil(rect["x"] + rect["w"] - 1e-6), math.ceil(rect["y"] + rect["h"] - 1e-6)
        return {"x": int(x0), "y": int(y0), "w": int(max(1, x1 - x0)), "h": int(max(1, y1 - y0))}
    return {"x": int(round(rect["x"])), "y": int(round(rect["y"])),
            "w": int(max(0, round(rect["w"]))), "h": int(max(0, round(rect["h"])))}


def is_integer_rect(rect, eps=1e-4):
    """True when x, y, w and h of `rect` are whole pixels (within `eps`)."""
    return all(abs(float(rect[k]) - round(float(rect[k]))) <= eps for k in ("x", "y", "w", "h"))


# ---------------------------------------------------------------------------------------------
# Metadata <-> custom property strings
# ---------------------------------------------------------------------------------------------

def dumps_compact(value):
    """Deterministic compact JSON (sorted keys, no spaces, unicode kept) for custom properties and hashing."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def parse_props(text):
    """`fm1box_props` JSON -> (dict, error message or None). Never raises."""
    if text is None or text == "":
        return {}, None
    try:
        value = json.loads(text)
    except (TypeError, ValueError) as err:
        return {}, "fm1box_props is not valid JSON (%s)" % err
    if not isinstance(value, dict):
        return {}, "fm1box_props must be a JSON object"
    return value, None


def binding_to_text(binding):
    """Binding dict -> compact JSON text stored in an fm1box_binding_<prop> custom property."""
    out = {"source": binding["source"], "ref": binding.get("ref", "")}
    if binding.get("map") is not None:
        out["map"] = binding["map"]
    if binding.get("format") is not None:
        out["format"] = binding["format"]
    return dumps_compact(out)


def text_to_binding(text):
    """Accepts the JSON form or the short form "source:ref" (handy to type in Blender)."""
    if not isinstance(text, str) or not text.strip():
        return None, "empty binding"
    text = text.strip()
    if text.startswith("{"):
        try:
            value = json.loads(text)
        except ValueError as err:
            return None, "binding is not valid JSON (%s)" % err
    else:
        source, sep, ref = text.partition(":")
        if not sep:
            return None, 'binding must be JSON or "source:ref"'
        value = {"source": source.strip(), "ref": ref.strip()}
    if not isinstance(value, dict) or value.get("source") not in BINDING_SOURCES:
        return None, "binding source must be one of %s" % ", ".join(BINDING_SOURCES)
    if not isinstance(value.get("ref"), str):
        return None, "binding ref must be a string"
    out = {"source": value["source"], "ref": value["ref"]}
    m = value.get("map")
    if m is not None:
        try:
            out["map"] = {k: clean_number(float(m[k]), 9) for k in ("inMin", "inMax", "outMin", "outMax")}
        except (KeyError, TypeError, ValueError):
            return None, "binding map needs numeric inMin, inMax, outMin, outMax"
    if isinstance(value.get("format"), str):
        out["format"] = value["format"]
    return out, None


def flatten_widgets(widgets):
    """Widgets depth-first, parents before their children."""
    out = []

    def walk(items):
        """Append `items` and, recursively, their children to the output list."""
        for w in items:
            out.append(w)
            walk(w.get("children") or [])

    walk(widgets)
    return out


def focus_order(widgets):
    """Ids of widgets with a focusIndex, ascending (depth-first position breaks ties)."""
    flat = flatten_widgets(widgets)
    keyed = [(w["focusIndex"], i, w["id"]) for i, w in enumerate(flat) if w.get("focusIndex") is not None]
    return [wid for _, _, wid in sorted(keyed)]


def sort_by_z(widgets):
    """Siblings ordered back to front by `z`; equal `z` keeps document order."""
    keyed = sorted(((w.get("z", 0), i) for i, w in enumerate(widgets)))
    return [widgets[i] for _, i in keyed]


def dedupe_ids(entries):
    """entries: list of (id or None, is_original). Returns ids with blanks and duplicates replaced.

    When several objects carry the same id (Shift+D copies custom properties) the one flagged
    `is_original` keeps it; if none is flagged the first one does.
    """
    owner = {}
    for index, (wid, original) in enumerate(entries):
        if not wid:
            continue
        if wid not in owner or (original and not entries[owner[wid]][1]):
            owner[wid] = index
    out = []
    used = set(owner.keys())
    for index, (wid, _original) in enumerate(entries):
        if wid and owner.get(wid) == index:
            out.append(wid)
            continue
        fresh = new_id("w")
        while fresh in used:
            fresh = new_id("w")
        used.add(fresh)
        out.append(fresh)
    return out


# ---------------------------------------------------------------------------------------------
# Documents
# ---------------------------------------------------------------------------------------------

def new_ir(project=None, display=None, source="blender", exported_at="", blender_version=None):
    """Empty IR document with the current format, version and generator, ready to be filled by the exporter."""
    generator = {"tool": "fm1box-blender-addon", "version": ADDON_VERSION}
    if blender_version:
        generator["blenderVersion"] = blender_version
    return {
        "format": IR_FORMAT,
        "irVersion": IR_VERSION,
        "generator": generator,
        "project": project or {"id": "", "name": ""},
        "display": display or {"width": 240, "height": 240, "colorFormat": "rgb565"},
        "limits": {},
        "screens": [],
        "components": [],
        "assets": [],
        "motions": [],
        "diagnostics": [],
        "blender": {},
        "provenance": {"source": source, "exportedAt": exported_at},
    }


def _is_number(value):
    """True for int/float values that are not booleans."""
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def is_safe_relative_path(path):
    """Relative, forward slashes, no traversal, no drive letters, colons or control characters."""
    if not isinstance(path, str) or not path or len(path) > 400:
        return False
    if "\\" in path or ":" in path or path.startswith(("/", "~")):
        return False
    if any(ord(c) < 32 or ord(c) == 127 for c in path):
        return False
    for seg in path.split("/"):
        if seg in ("", ".", "..") or seg.endswith((".", " ")):
            return False
    return True


def is_safe_asset_path(path):
    """A safe relative path that names a file under assets/ (the only place either side writes to)."""
    return is_safe_relative_path(path) and path.startswith("assets/") and len(path.split("/")) >= 2


def check_ir(doc):
    """Structural checks + version gate. Returns the document; raises IrError."""
    if not isinstance(doc, dict):
        raise IrError("invalid_ir", "Scene IR must be a JSON object")
    if doc.get("format") != IR_FORMAT:
        raise IrError("invalid_ir", "Not an FM1box Scene IR file (format %r)" % (doc.get("format"),))
    version = doc.get("irVersion")
    if not isinstance(version, int) or isinstance(version, bool):
        raise IrError("invalid_ir", "Scene IR has no integer irVersion")
    if version > IR_VERSION:
        raise IrError("unsupported_version", "Scene IR v%d is newer than this add-on supports (v%d). "
                      "Reinstall the add-on from FM1box." % (version, IR_VERSION))
    if version < IR_MIN_VERSION:
        raise IrError("unsupported_version", "Scene IR v%d is too old (need v%d+)" % (version, IR_MIN_VERSION))
    display = doc.get("display")
    if not isinstance(display, dict) or not all(
            isinstance(display.get(k), int) and not isinstance(display.get(k), bool) and display.get(k) > 0
            for k in ("width", "height")):
        raise IrError("invalid_ir", "Scene IR display must have positive integer width and height")
    for key in ("screens", "components", "assets", "motions"):
        if not isinstance(doc.setdefault(key, []), list):
            raise IrError("invalid_ir", "Scene IR field %s must be a list" % key)
    seen = set()
    for screen in doc["screens"]:
        if not isinstance(screen, dict) or not isinstance(screen.get("id"), str) or not screen["id"]:
            raise IrError("invalid_ir", "Every screen needs an id")
        if not isinstance(screen.setdefault("widgets", []), list):
            raise IrError("invalid_ir", "Screen %r widgets must be a list" % screen["id"])
        for w in flatten_widgets(screen["widgets"]):
            if not isinstance(w, dict) or not isinstance(w.get("id"), str) or not w["id"]:
                raise IrError("invalid_ir", "Every widget needs an id")
            if w["id"] in seen:
                raise IrError("invalid_ir", "Duplicate widget id %r" % w["id"])
            seen.add(w["id"])
            rect = w.get("rect")
            if not isinstance(rect, dict) or not all(_is_number(rect.get(k)) for k in ("x", "y", "w", "h")):
                raise IrError("invalid_ir", "Widget %r needs a numeric rect" % w["id"])
            if not isinstance(w.get("type"), str) or not w["type"]:
                raise IrError("invalid_ir", "Widget %r needs a type" % w["id"])
    for asset in doc["assets"]:
        if not isinstance(asset, dict) or not is_safe_relative_path(asset.get("path")):
            raise IrError("unsafe_path", "Unsafe asset path %r" % (asset.get("path") if isinstance(asset, dict) else asset,))
    return doc


def load_ir(path, max_bytes=32 * 1024 * 1024):
    """Read, size-check and validate an IR file (version gate first). Raises IrError."""
    if os.path.getsize(path) > max_bytes:
        raise IrError("invalid_ir", "Scene IR file is larger than %d bytes" % max_bytes)
    with open(path, "r", encoding="utf-8") as handle:
        try:
            doc = json.load(handle)
        except ValueError as err:
            raise IrError("invalid_ir", "Scene IR is not valid JSON (%s)" % err)
    return check_ir(doc)


def write_json_atomic(path, value):
    """Write next to the target and rename, so a watcher never reads a half-written file."""
    folder = os.path.dirname(os.path.abspath(path))
    os.makedirs(folder, exist_ok=True)
    tmp = "%s.tmp-%d" % (path, os.getpid())
    with open(tmp, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(value, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
    os.replace(tmp, path)


def sha256_file(path):
    """Hex SHA-256 of a file, read in 64 KiB chunks."""
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 16), b""):
            digest.update(chunk)
    return digest.hexdigest()


def content_signature(doc):
    """Hash of an IR document without the volatile fields (used to skip no-op live-link writes)."""
    slim = {k: v for k, v in doc.items() if k not in ("provenance", "generator", "diagnostics")}
    return hashlib.sha256(dumps_compact(slim).encode("utf-8")).hexdigest()
