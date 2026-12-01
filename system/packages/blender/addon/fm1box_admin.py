# SPDX-License-Identifier: GPL-3.0-or-later
# FM1box -- small administration script run inside Blender by FM1box's "Install add-on" action.
"""Usage:  blender --background --python fm1box_admin.py -- <paths|status|enable|disable> [--require-config-dir DIR]

Prints one line "FM1BOX_JSON:{...}" that FM1box parses. `enable` turns the installed add-on on and
SAVES THE USER PREFERENCES (userpref.blend); it runs WITHOUT --factory-startup because it has to edit the
real preferences. `paths` and `status` never write anything. Nothing is downloaded and no network is used.

--require-config-dir DIR
    Safety interlock for isolated profiles (tests, portable setups): refuse to enable/disable unless
    Blender will really read and write its preferences in DIR. Blender IGNORES the BLENDER_USER_CONFIG
    environment variable when that directory does not exist and silently falls back to the user's real
    profile -- so without this check an "isolated" run could rewrite the real userpref.blend.
"""
import json
import os
import sys

import addon_utils
import bpy

MODULE = "fm1box_blender"


def same_dir(a, b):
    """True when both paths exist and name the same directory (symlinks and case resolved by the OS)."""
    try:
        return os.path.isdir(a) and os.path.isdir(b) and os.path.samefile(a, b)
    except OSError:
        return False


def info():
    """Collect the add-on directory, configuration directory and install/enable state as a JSON-ready dict."""
    addons_dir = bpy.utils.user_resource("SCRIPTS", path="addons")
    module = next((m for m in addon_utils.modules(refresh=True) if m.__name__ == MODULE), None)
    loaded_default, loaded_state = addon_utils.check(MODULE)
    return {
        "blenderVersion": bpy.app.version_string,
        "addonsDir": addons_dir.replace("\\", "/") if addons_dir else None,
        "configDir": (bpy.utils.user_resource("CONFIG") or "").replace("\\", "/"),
        "configDirFromEnvironment": os.environ.get("BLENDER_USER_CONFIG"),
        "installed": module is not None,
        "installedPath": os.path.dirname(module.__file__).replace("\\", "/") if module is not None else None,
        "installedVersion": ".".join(str(v) for v in module.bl_info.get("version", ())) if module is not None else None,
        "enabledByDefault": bool(loaded_default),
        "enabled": bool(loaded_state),
    }


def main():
    """Parse the command after `--`, run it and print the single FM1BOX_JSON result line (exit code 1 on failure)."""
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    command = args[0] if args else "status"
    require = args[args.index("--require-config-dir") + 1] if "--require-config-dir" in args and len(args) > args.index("--require-config-dir") + 1 else None
    out = {"ok": True, "command": command}
    try:
        if command in ("enable", "disable"):
            if require is not None:
                env = os.environ.get("BLENDER_USER_CONFIG")
                if not env or not same_dir(env, require) or not same_dir(bpy.utils.user_resource("CONFIG") or "", require):
                    raise RuntimeError(
                        "refusing to change preferences: Blender would not use %r as its configuration directory "
                        "(BLENDER_USER_CONFIG=%r must be set to that existing directory)" % (require, env))
            if command == "enable":
                if addon_utils.enable(MODULE, default_set=True, persistent=True) is None:
                    # Nothing changed, so nothing is saved: the preferences file is left untouched.
                    raise RuntimeError("Blender could not load the add-on module %r from %s" % (MODULE, bpy.utils.user_resource("SCRIPTS", path="addons")))
            else:
                addon_utils.disable(MODULE, default_set=True)
            bpy.ops.wm.save_userpref()
            out["preferencesSaved"] = True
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
