#!/usr/bin/env python3
"""What a draft pull request's fast build borrows from main's newest build (pages.yml).

    python tools/borrow.py CHANGED

CHANGED holds the pull request's changed files, one per line. It prints the run on main to
take each from, or nothing when the pull request has to make its own:

    wheels=<run id>     its requirements are main's
    intents=<run id>    it trains the intents as main does

A skill that the pull request adds or has in a newer version is trained on the device at the
first start, as one installed from the store is.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

REPO = os.environ.get("GITHUB_REPOSITORY", "emkay-voice/emkay")
WHEELS = ("requirements/", "held-versions.txt", "tools/lock_file.py")
INTENTS = ("tools/build_intent_cache.py", "py/emkay_mobile/padaos_speed.py",
           "py/emkay_mobile/padaos_lines.py", "py/emkay_mobile/re_cache.py")


def own(changed: list[str]) -> set[str]:
    """What the pull request makes itself: "wheels", "intents"."""
    out = set()
    if any(p.startswith(WHEELS) for p in changed):
        out.add("wheels")
    if any(p in INTENTS for p in changed):
        out |= {"wheels", "intents"}     # training needs the wheels as an artifact of its own run
    return out


def gh(path: str) -> dict:
    return json.loads(subprocess.run(["gh", "api", path], check=True, capture_output=True, text=True).stdout)


def newest() -> str:
    """Main's newest good build that still has its wheels (they are kept three days)."""
    for run in gh(f"repos/{REPO}/actions/workflows/pages.yml/runs?branch=main&status=success&per_page=5")["workflow_runs"]:
        names = {a["name"] for a in gh(f"repos/{REPO}/actions/runs/{run['id']}/artifacts?per_page=100")["artifacts"]
                 if not a["expired"]}
        if {"wheelhouse", "emkay-lock", "intents-en-US"} <= names:
            return str(run["id"])
    return ""


if __name__ == "__main__":
    mine = own(Path(sys.argv[1]).read_text().split())
    run = newest()
    for what in ("wheels", "intents"):
        print(f"{what}={'' if what in mine else run}")
