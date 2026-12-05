"""Serve build/site on http://127.0.0.1:8080 for testing (no caching).

    EMKAY_SITE=<dir>   serve another built site (default build/site), e.g.
                       build/pages with the kept builds (tools/kept_builds.py)
    EMKAY_COEP=1       add the headers app.emkay.ai gets from Cloudflare
                       (COEP: credentialless, CORP: cross-origin), so Emkay
                       can be framed by a cross-origin isolated page such as
                       vscode.dev (Emkay Dev, #43)
"""
import functools
import http.server
import os
from pathlib import Path

SITE = Path(os.environ.get("EMKAY_SITE") or Path(__file__).resolve().parents[1] / "build/site")
COEP = bool(os.environ.get("EMKAY_COEP"))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".webmanifest": "application/manifest+json", ".mjs": "text/javascript",
                      ".js": "text/javascript", ".wasm": "application/wasm"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        if COEP:
            self.send_header("Cross-Origin-Embedder-Policy", "credentialless")
            self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        super().end_headers()

    def send_error(self, code, message=None, explain=None):
        """A missing path gets the site's 404.html, as on GitHub Pages."""
        page = Path(self.directory) / "404.html"
        if code != 404 or not page.is_file():
            return super().send_error(code, message, explain)
        body = page.read_bytes()
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)


if __name__ == "__main__":
    http.server.ThreadingHTTPServer(
        ("127.0.0.1", 8080), functools.partial(Handler, directory=str(SITE))).serve_forever()
