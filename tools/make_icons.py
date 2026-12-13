"""Emkay's logo and menu icons, from emkay-voice/design – where every emkay-voice
icon is drawn (tools/make_icons.py there; guide/icons.md says how they look).

    python tools/make_icons.py   fetches design's icons/<name>.svg into web/menu/
                                 (and the logo, design's "emkay", into web/icon.svg)

A new menu icon: draw it in design's tools/make_icons.py, then add its name to MENU.
"""
import urllib.request
from pathlib import Path

DESIGN = "https://raw.githubusercontent.com/emkay-voice/design/main/icons"

#: the ones Emkay's own menu shows (web/menu/), next to its logo (web/icon.svg)
MENU = ("settings", "backup", "emkay-dev", "panel", "store", "kiosk", "install", "guardian", "github", "terminal", "activity", "sound",
        "emkay-home", "smart-home", "music", "sensors", "my-emkay")


def fetch(name):
    with urllib.request.urlopen(f"{DESIGN}/{name}.svg", timeout=30) as r:
        return r.read().decode()


if __name__ == "__main__":
    web = Path(__file__).resolve().parent.parent / "web"
    (web / "menu").mkdir(exist_ok=True)
    (web / "icon.svg").write_text(fetch("emkay"))
    for name in MENU:
        (web / "menu" / f"{name}.svg").write_text(fetch(name))
        print(name)
