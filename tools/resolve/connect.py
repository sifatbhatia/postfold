import os
import sys

api = os.path.join(os.environ["PROGRAMDATA"], r"Blackmagic Design\DaVinci Resolve\Support\Developer\Scripting")
os.environ["RESOLVE_SCRIPT_API"] = api
os.environ["RESOLVE_SCRIPT_LIB"] = r"C:\Program Files\Blackmagic Design\DaVinci Resolve\fusionscript.dll"
sys.path.append(os.path.join(api, "Modules"))
import DaVinciResolveScript as dvr  # noqa: E402


def resolve():
    r = dvr.scriptapp("Resolve")
    if r is None:
        raise SystemExit("Could not connect. In Resolve: Preferences > System > General > External scripting using = Local (Studio only).")
    return r


if __name__ == "__main__":
    r = resolve()
    print("version", r.GetVersionString(), "| product", r.GetProductName())
    pm = r.GetProjectManager()
    p = pm.GetCurrentProject()
    print("project", p.GetName() if p else None)
