# SPDX-License-Identifier: GPL-3.0-or-later
# fBox Blender add-on -- command-line entry for headless work started by fBox.
"""Usage (fBox builds this command line; nothing is read from the network):

    blender --background --factory-startup [scene.blend] --python-exit-code 1 \
            --python .../fm1box_blender/headless.py -- <command> --exchange DIR [options]

Commands
    roundtrip   empty scene -> import <ir-in> -> export blender.ir.json     (round-trip check)
    copybuffer  Blender's Ctrl+C copy buffer -> fbox/mesh2d-set JSON (--copybuffer FILE --out FILE [--projection auto|top|front|side] [--all-edges])
    import      import <ir-in> into the loaded .blend (or an empty scene)   (--blend-out saves it)
    export      export the loaded .blend to blender.ir.json                 (--render renders marked objects)
    render      same as export --render
    validate    report diagnostics for the loaded .blend

Options
    --exchange DIR      exchange directory (assets are read from / written to DIR/assets)
    --ir-in FILE        IR to import (default DIR/fm1box.ir.json)
    --blend-out FILE    save the scene afterwards
    --report FILE       JSON report (default DIR/blender.report.json)
    --engine NAME       BLENDER_WORKBENCH | CYCLES | EEVEE
    --antialias         enable anti-aliasing (default: off)
    --no-preview        skip the RGB565 quantisation previews
    --prune             delete objects fBox no longer has
    --budget BYTES      asset byte budget for validation

The add-on does not need to be installed or enabled for any of this.
"""
import json
import os
import sys
import time
import traceback

sys.dont_write_bytecode = True  # never litter the fBox installation with __pycache__
HERE = os.path.dirname(os.path.abspath(__file__))
if os.path.dirname(HERE) not in sys.path:
    sys.path.insert(0, os.path.dirname(HERE))

import bpy  # noqa: E402

from fm1box_blender import ir as IR  # noqa: E402
from fm1box_blender import scene as S  # noqa: E402

FLAGS = ("--render", "--antialias", "--no-preview", "--prune", "--all-edges")


def parse_args(argv):
    """Split the arguments after `--` into (command, options); flags map to True. Exits on malformed input."""
    if "--" not in argv:
        raise SystemExit("headless.py: expected arguments after --")
    args = argv[argv.index("--") + 1:]
    if not args:
        raise SystemExit("headless.py: missing command")
    command, opts, i = args[0], {}, 1
    while i < len(args):
        key = args[i]
        if key in FLAGS:
            opts[key[2:]] = True
            i += 1
        elif key.startswith("--") and i + 1 < len(args):
            opts[key[2:]] = args[i + 1]
            i += 2
        else:
            raise SystemExit("headless.py: unexpected argument %r" % key)
    return command, opts


def empty_scene():
    """Remove the factory cube/camera/light so the scene only contains what the IR describes."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for coll in list(bpy.data.collections):
        bpy.data.collections.remove(coll)
    return bpy.context.scene


def summarize(doc):
    """Counts of screens, widgets, motions, tracks, assets, components and diagnostics in an IR document."""
    return {
        "screens": len(doc["screens"]),
        "widgets": sum(len(IR.flatten_widgets(s["widgets"])) for s in doc["screens"]),
        "motions": len(doc["motions"]),
        "tracks": sum(len(m.get("tracks", [])) for m in doc["motions"]),
        "assets": len(doc["assets"]),
        "components": len(doc["components"]),
        "diagnostics": len(doc["diagnostics"]),
    }


def run(command, opts):
    """Execute one headless command and return the JSON report (timings, files written, export summary)."""
    exchange = os.path.abspath(opts["exchange"]) if opts.get("exchange") else None
    report = {"ok": True, "command": command, "blenderVersion": bpy.app.version_string, "pythonVersion": sys.version.split()[0],
              "addonVersion": IR.ADDON_VERSION, "irVersion": IR.IR_VERSION, "timings": {}, "files": {}}
    started = time.perf_counter()
    scene = bpy.context.scene
    if command == "copybuffer":
        # OP-22: Blender's Ctrl+C copy buffer -> fbox/mesh2d-set JSON (selected objects, modifiers applied)
        from fm1box_blender import copybuffer as CB
        from fm1box_blender import mesh2d as M2
        if not opts.get("copybuffer") or not opts.get("out"):
            raise IR.IrError("invalid_args", "--copybuffer and --out are required")
        empty_scene()
        t0 = time.perf_counter()
        screen = (int(opts.get("width", 240)), int(opts.get("height", 240)))
        try:
            payload, info = CB.extract(os.path.abspath(opts["copybuffer"]), opts.get("projection", "auto"), screen, not opts.get("all-edges"))
        except ValueError as err:
            raise IR.IrError("mesh_too_large" if isinstance(err, M2.MeshTooLarge) else "nothing_to_paste", str(err))
        IR.write_json_atomic(os.path.abspath(opts["out"]), payload)
        report["mesh2d"] = dict(info, items=[{"name": i["name"], "vertices": len(i["vertices"]), "edges": len(i["edges"]), "tris": len(i["tris"]), "placement": i.get("placement")} for i in payload["items"]])
        report["files"]["out"] = os.path.abspath(opts["out"]).replace("\\", "/")
        report["timings"]["extractMs"] = round((time.perf_counter() - t0) * 1000, 1)
        report["timings"]["totalMs"] = round((time.perf_counter() - started) * 1000, 1)
        return report
    if command in ("roundtrip", "import"):
        if not exchange:
            raise IR.IrError("invalid_args", "--exchange is required")
        ir_in = os.path.abspath(opts.get("ir-in") or os.path.join(exchange, IR.FILE_FROM_FM1BOX))
        if command == "roundtrip" or not bpy.data.filepath:
            scene = empty_scene()
        t0 = time.perf_counter()
        doc = IR.load_ir(ir_in)
        result = S.import_ir(scene, doc, exchange, prune=bool(opts.get("prune")))
        report["timings"]["importMs"] = round((time.perf_counter() - t0) * 1000, 1)
        report["import"] = {"created": len(result["created"]), "updated": len(result["updated"]), "orphans": result["orphans"],
                            "screens": result["screens"], "widgets": result["widgets"]}
        report["files"]["irIn"] = ir_in.replace("\\", "/")
    if opts.get("blend-out") and command in ("roundtrip", "import"):
        blend = os.path.abspath(opts["blend-out"])
        os.makedirs(os.path.dirname(blend), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=blend, check_existing=False)
        report["files"]["blend"] = blend.replace("\\", "/")
    if command in ("roundtrip", "export", "render"):
        if not exchange:
            raise IR.IrError("invalid_args", "--exchange is required")
        t0 = time.perf_counter()
        render = command == "render" or bool(opts.get("render"))
        doc, rendered = S.export_ir(scene, exchange, render=render, engine=opts.get("engine", "BLENDER_WORKBENCH"),
                                    antialias=bool(opts.get("antialias")), nearest=True, quantize_preview=not opts.get("no-preview"))
        report["timings"]["exportMs"] = round((time.perf_counter() - t0) * 1000, 1)
        report["export"] = summarize(doc)
        report["rendered"] = rendered
        report["diagnostics"] = doc["diagnostics"][:100]
        report["files"]["irOut"] = os.path.join(exchange, IR.FILE_FROM_BLENDER).replace("\\", "/")
        if opts.get("blend-out") and command != "roundtrip":
            bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(opts["blend-out"]), check_existing=False)
            report["files"]["blend"] = os.path.abspath(opts["blend-out"]).replace("\\", "/")
    elif command == "validate":
        budget = int(opts["budget"]) if opts.get("budget") else None
        report["diagnostics"] = S.validate_scene(scene, budget)[:200]
    elif command != "import":
        raise IR.IrError("invalid_args", "unknown command %r" % command)
    report["timings"]["totalMs"] = round((time.perf_counter() - started) * 1000, 1)
    return report


def main():
    """Entry point: run the command, always write the report file, print FM1BOX_REPORT, exit 1 on failure."""
    command, opts = parse_args(sys.argv)
    report_path = opts.get("report") or (os.path.join(opts["exchange"], IR.FILE_REPORT) if opts.get("exchange") else None)
    try:
        report = run(command, opts)
    except Exception as err:  # the report must always exist so fBox can show what went wrong
        report = {"ok": False, "command": command, "blenderVersion": bpy.app.version_string,
                  "error": {"code": getattr(err, "code", "blender_script_error"), "message": str(err)},
                  "traceback": traceback.format_exc()[-4000:]}
    if report_path:
        IR.write_json_atomic(os.path.abspath(report_path), report)
    print("FM1BOX_REPORT %s" % json.dumps({"ok": report["ok"], "report": report_path}))
    if not report["ok"]:
        print(report.get("traceback", ""), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
