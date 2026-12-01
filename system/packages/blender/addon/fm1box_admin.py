# SPDX-License-Identifier: GPL-3.0-or-later
# FM1box -- small administration script run inside Blender by FM1box's "Install add-on" action.
"""Usage:  blender --background --python fm1box_admin.py -- <paths|status|enable|disable>

Prints one line "FM1BOX_JSON:{...}" that FM1box parses. `enable` turns the installed add-on on and
saves the user preferences; it runs WITHOUT --factory-startup because it has to edit the real
preferences. Nothing is downloaded and no network is used.
"""
import json
import os
import sys

import addon_utils
import bpy

MODULE = "fm1box_blender"


def info():
    addons_dir = bpy.utils.user_resource("SCRIPTS", path="addons")
    module = next((m for m in addon_utils.modules(refresh=True) if m.__name__ == MODULE), None)
    loaded_default, loaded_state = addon_utils.check(MODULE)
    return {
        "blenderVersion": bpy.app.version_string,
        "addonsDir": addons_dir.replace("\\", "/") if addons_dir else None,
        "configDir": (bpy.utils.user_resource("CONFIG") or "").replace("\\", "/"),
        "installed": module is not None,
        "installedPath": os.path.dirname(module.__file__).replace("\\", "/") if module is not None else None,
        "installedVersion": ".".join(str(v) for v in module.bl_info.get("version", ())) if module is not None else None,
        "enabledByDefault": bool(loaded_default),
        "enabled": bool(loaded_state),
    }


def main():
    command = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv and len(sys.argv) > sys.argv.index("--") + 1 else "status"
    out = {"ok": True, "command": command}
    try:
        if command == "enable":
            addon_utils.enable(MODULE, default_set=True, persistent=True)
            bpy.ops.wm.save_userpref()
        elif command == "disable":
            addon_utils.disable(MODULE, default_set=True)
            bpy.ops.wm.save_userpref()
        elif command not in ("paths", "status"):
            raise ValueError("unknown command %r" % command)
        out.update(info())
        if command == "enable" and not out["enabled"]:
            out["ok"] = False
            out["error"] = "Blender did not enable the add-on (see the console output)"
    except Exception as err:
        out["ok"] = False
        out["error"] = str(err)
    print("FM1BOX_JSON:" + json.dumps(out))
    if not out["ok"]:
        sys.exit(1)


main()
