#!/usr/bin/env python3
"""Fetch the new visage (ovos-gui-visage's Flutter web build) into web/visage2/.

ovos-gui-visage (OscillateLabsLLC, Apache-2.0) publishes its web build only
as a Docker image. emkay-voice/visage-web builds it from a pinned upstream
commit plus the upstream pull requests of ours that are still open, and
releases it (#280); its build.json and the build's own SOURCE say what went
in. Emkay takes a pinned release, checks its sha256, and serves it itself;
web/visage2-shim.js stands in for the sidecar (see that file).

Three changes to the build, nothing in the app itself:
  * <base href="/"> becomes "./", so it works below any path (GitHub Pages).
  * the shim is loaded before Flutter's bootstrap, so its WebSocket is the
    one the app gets.
  * Flutter's own (deprecated) service worker is not registered. It would
    take over visage2/ and so the res/ routes Emkay's sw.js answers.
Renderers the build never loads are left out (it is built for dart2js with
CanvasKit; Chromium gets canvaskit/chromium/).

Usage: python tools/fetch_visage2.py [dest]
"""
import hashlib
import io
import pathlib
import re
import shutil
import sys
import tarfile
import urllib.request

RELEASE = "2.5.0-emkay.2"
SHA256 = "0759da42fb3c682a47ee70ee1a1faa1a31616f08b4b4dc9cdcb7fa8ff1860236"
URL = f"https://github.com/emkay-voice/visage-web/releases/download/{RELEASE}/ovos-gui-visage-web.tar.gz"
REPO = pathlib.Path(__file__).resolve().parent.parent
#: what the build has but never loads
UNUSED = ["flutter_service_worker.js", "canvaskit/skwasm.js", "canvaskit/skwasm.wasm",
          "canvaskit/skwasm_heavy.js", "canvaskit/skwasm_heavy.wasm", "canvaskit/wimp.js",
          "canvaskit/wimp.wasm", "canvaskit/webparagraph"]


def main():
    dest = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "web/visage2"
    stamp = dest / ".release"
    if stamp.exists() and stamp.read_text().strip() == RELEASE:
        print(f"visage2: {RELEASE} already in {dest}")
        return
    with urllib.request.urlopen(URL) as answer:
        blob = answer.read()
    got = hashlib.sha256(blob).hexdigest()
    if got != SHA256:
        sys.exit(f"visage2: {URL} has sha256 {got}, expected {SHA256}")
    shutil.rmtree(dest, ignore_errors=True)
    dest.mkdir(parents=True)
    with tarfile.open(fileobj=io.BytesIO(blob)) as tar:
        tar.extractall(dest, filter="data")
    for name in UNUSED:
        p = dest / name
        shutil.rmtree(p) if p.is_dir() else p.unlink(missing_ok=True)
    for p in dest.rglob("*.symbols"):
        p.unlink()

    index = dest / "index.html"
    html = index.read_text()
    html = html.replace('<base href="/">', '<base href="./">')
    html = html.replace('<script src="flutter_bootstrap.js"',
                        '<script src="../visage2-shim.js"></script>\n  <script src="flutter_bootstrap.js"')
    index.write_text(html)
    boot = dest / "flutter_bootstrap.js"
    js = re.sub(r"_flutter\.loader\.load\(\{.*?\}\);", "_flutter.loader.load();",
                boot.read_text(), flags=re.S)
    boot.write_text(js)
    source = dest / "SOURCE"
    source.write_text(source.read_text() + f"{URL}\n"
                      "Changed by Emkay: base href, shim script, no Flutter service worker.\n")
    stamp.write_text(RELEASE + "\n")
    size = sum(p.stat().st_size for p in dest.rglob("*") if p.is_file())
    print(f"visage2: {RELEASE} -> {dest} ({size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
