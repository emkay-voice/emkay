#!/usr/bin/env python3
"""Try this checkout's web/ against a built Emkay, without building (#292).

A full build takes long (wheels, intent caches, models). A change that is
only in web/ (the page, the menus, the shim) can be tried in minutes: this
serves the checkout's web/ and a texts.json made from its locale/, and takes
everything else from a built site – app.emkay.ai's newest build, or another
one – fetched once and kept in a cache.

  python3 tools/try_branch.py [--from URL] [--port 8090]

  --from    the built site to take the rest from (default https://app.emkay.ai/;
            a kept build: https://app.emkay.ai/b/337/)
  --port    where to serve it (default 8090)

The probes can run against it:
  CHROME=... node tools/probes/guiweb_browser.mjs http://127.0.0.1:8090/

Not for changes in py/, requirements/ or the skills: those are in the built
bundle, so they need a real build (or a pull request's test build, /pr/<n>/).
"""
import argparse
import http.server
import json
import pathlib
import subprocess
import urllib.request

REPO = pathlib.Path(__file__).resolve().parents[1]
WEB = REPO / "web"
CACHE = REPO / "build/try-cache"
#: Cloudflare turns away Python's own user agent
AGENT = {"User-Agent": "Mozilla/5.0 (emkay try_branch)"}
TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
         ".json": "application/json", ".webmanifest": "application/manifest+json", ".html": "text/html",
         ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".gz": "application/gzip"}


def texts() -> bytes:
    """texts.json as tools/build_site.py makes it: locale/<lang>/<key>.dialog."""
    out = {d.name.lower(): {f.name[:-len(".dialog")]: f.read_text().strip() for f in sorted(d.glob("*.dialog"))}
           for d in sorted((REPO / "locale").iterdir()) if d.is_dir()}
    return json.dumps(out, ensure_ascii=False).encode()


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENT)) as r:
        return r.read()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--from", dest="source", default="https://app.emkay.ai/")
    ap.add_argument("--port", type=int, default=8090)
    args = ap.parse_args()
    source = args.source.rstrip("/") + "/"
    cache = CACHE / source.split("://", 1)[-1].strip("/").replace("/", "_")

    info = json.loads(fetch(source + "build.json"))
    base = subprocess.run(["git", "-C", str(REPO), "merge-base", "HEAD", info.get("commit", "")],
                          capture_output=True, text=True).stdout.strip()
    print(f"the rest from {source}: build {info.get('build')} ({info.get('commit')})")
    if not base.startswith(info.get("commit", "-")):
        print(f"  note: this checkout is not built on {info.get('commit')} – web/ and the bundle may not fit together")
    if not (WEB / "gui-web/ovos-gui-web.js").is_file():
        print("  note: web/gui-web/ is missing – run python3 tools/fetch_gui_web.py first")
    if not (WEB / "vendor/ovos-bus-names.mjs").is_file():
        print("  note: web/vendor/ovos-bus-names.mjs is missing – run python3 tools/fetch_bus_names.py first")
    body_texts = texts()

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def answer(self, body: bytes, rel: str):
            self.send_response(200)
            self.send_header("Content-Type", TYPES.get(pathlib.Path(rel).suffix, "application/octet-stream"))
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = self.path.split("?")[0].split("#")[0]
            rel = (path + "index.html" if path.endswith("/") else path).lstrip("/")
            if rel == "texts.json":
                return self.answer(body_texts, rel)
            if (WEB / rel).is_file():
                return self.answer((WEB / rel).read_bytes(), rel)
            kept = cache / rel
            if not kept.is_file():
                try:
                    data = fetch(source + rel)
                except Exception as e:
                    print(f"  404 {rel}: {e}")
                    self.send_response(404)
                    self.end_headers()
                    return
                kept.parent.mkdir(parents=True, exist_ok=True)
                kept.write_bytes(data)
            self.answer(kept.read_bytes(), rel)

    print(f"Emkay with this checkout's web/ at http://127.0.0.1:{args.port}/")
    http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
