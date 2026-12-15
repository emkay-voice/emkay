#!/usr/bin/env python3
"""Fetch ovos-gui-web's library build into web/gui-web/.

ovos-gui-web (emkay-voice/ovos-gui-web, Apache-2.0) is a web-native OVOS GUI-1
client: the faces as packs on a canvas, the GUI-1 templates as HTML. Emkay can
show it instead of visage, as an experiment switched on in Emkay Dev
(web/gui-web.js). It reaches the OVOS in the worker through its legacy bridge,
since Emkay's ovos-gui speaks the legacy GUI protocol. Emkay takes a pinned
release, checks its sha256 and serves it itself.

Usage: python tools/fetch_gui_web.py [dest]
"""
import hashlib
import io
import pathlib
import shutil
import sys
import tarfile
import urllib.request

RELEASE = "v0.2.0a3"
SHA256 = "6bf4281965a387c7d7cf59b9b75286a3a945bf372894241b837c5f802dfe0556"
URL = f"https://github.com/emkay-voice/ovos-gui-web/releases/download/{RELEASE}/ovos-gui-web.tar.gz"
REPO = pathlib.Path(__file__).resolve().parent.parent


def main():
    dest = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "web/gui-web"
    stamp = dest / ".release"
    if stamp.exists() and stamp.read_text().strip() == RELEASE:
        print(f"gui-web: {RELEASE} already in {dest}")
        return
    with urllib.request.urlopen(URL) as answer:
        blob = answer.read()
    got = hashlib.sha256(blob).hexdigest()
    if got != SHA256:
        sys.exit(f"gui-web: {URL} has sha256 {got}, expected {SHA256}")
    shutil.rmtree(dest, ignore_errors=True)
    dest.mkdir(parents=True)
    with tarfile.open(fileobj=io.BytesIO(blob)) as tar:
        tar.extractall(dest, filter="data")
    stamp.write_text(RELEASE + "\n")
    size = sum(p.stat().st_size for p in dest.rglob("*") if p.is_file())
    print(f"gui-web: {RELEASE} -> {dest} ({size / 1e3:.0f} KB)")


if __name__ == "__main__":
    main()
