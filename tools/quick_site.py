#!/usr/bin/env python3
"""A quick test build: a built site with this checkout's web/ and texts on it (#292 in CI).

    python tools/quick_site.py SITE

SITE is a built Emkay (`python tools/kept_builds.py newest SITE` fetches main's
newest). This puts the checkout's web/ over it – the page, the menus, the
shims, web/gui-web/ as its fetch script left it – and
writes texts.json from locale/, as tools/build_site.py does. Everything else
(Pyodide, the bundle, the intent caches, the models) stays the built site's.

It is what tools/try_branch.py serves locally, as a site: pages.yml uses it for
a pull request that only changes web/, locale/ or what web/ fetches, so its
test build at /pr/<n>/ is there in minutes instead of after a whole build.
build.json says so: "quick" names the build it was put on.
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "tools"))
from build_site import locale_texts  # noqa: E402

#: what a quick test build may change; anything else needs a whole build
QUICK = ("web/", "locale/", "tools/fetch_gui_web.py", "tools/fetch_profiles.py", "tools/fetch_bus_names.py", "tools/probes/", "docs/",
         "README.md", ".gitignore")


def quick_paths(changed: list[str]) -> bool:
    """True when every changed file is one a quick test build covers."""
    return bool(changed) and all(p.startswith(QUICK) or p in QUICK for p in changed)


def main():
    site = Path(sys.argv[1])
    info = json.loads((site / "build.json").read_text())
    shutil.copytree(REPO / "web", site, dirs_exist_ok=True)
    (site / "texts.json").write_text(json.dumps(locale_texts(), ensure_ascii=False))
    commit = os.environ.get("QUICK_COMMIT") or subprocess.run(
        ["git", "-C", str(REPO), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    info["quick"] = {"on_build": info.get("build"), "on_commit": info.get("commit")}
    info["commit"] = commit[:7]
    info["build"] = os.environ.get("GITHUB_RUN_NUMBER", info.get("build"))
    (site / "build.json").write_text(json.dumps(info, indent=1))
    print(f"quick test build: web/ of {commit[:7]} on build {info['quick']['on_build']}")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--check":
        # --check FILE: the changed paths, one per line -> "true" or "false"
        print("true" if quick_paths(Path(sys.argv[2]).read_text().split()) else "false")
    else:
        main()
