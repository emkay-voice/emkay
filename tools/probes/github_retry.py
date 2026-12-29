"""A skill from GitHub is installed although GitHub answers 503 for a file now
and then, outside the browser. A file that isn't there is still final.

  python3 tools/probes/github_retry.py
"""
import sys
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "py"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import fetching                       # noqa: E402
from emkay_mobile import github       # noqa: E402

waited, asked = [], []
github.time.sleep = waited.append     # the same time module as fetching's


def answer(status, body=b"{}"):
    r = requests.Response()
    r.status_code, r._content, r.url = status, body, "https://example.org"
    return r


def server(bad):
    """GitHub, where every file answers 503 the first `bad` times."""
    seen = {}

    def get(url, **kw):
        asked.append(url)
        if url.endswith("/commits/main"):
            return answer(200, b'{"sha": "abc"}')
        if "/git/trees/" in url:
            return answer(200, b'{"tree": [{"type": "blob", "path": "a.py", "size": 1},'
                               b' {"type": "blob", "path": "b.py", "size": 1}]}')
        if url.endswith("/gone"):
            return answer(404)
        seen[url] = seen.get(url, 0) + 1
        return answer(503) if seen[url] <= bad else answer(200, b"x")
    return get


requests.get = server(bad=2)
sha, files = github.fetch("o", "r", "main", lambda line: None)
assert (sha, files) == ("abc", {"a.py": b"x", "b.py": b"x"}), files
assert waited == [2, 5, 2, 5], waited

# down for good: it gives up, and says so
waited.clear()
requests.get = server(bad=99)
try:
    github.fetch("o", "r", "main", lambda line: None)
    raise SystemExit("a server that is down was taken for an answer")
except requests.HTTPError as e:
    assert "503" in str(e), e
assert waited == list(github.WAITS), waited

# not there: asked once
waited.clear(), asked.clear()
try:
    github._get("https://raw.githubusercontent.com/o/r/abc/gone")
    raise SystemExit("404 was taken for an answer")
except github.GithubError:
    pass
assert len(asked) == 1 and not waited, (asked, waited)

# the build's own fetching (tools/fetching.py), against a real server
import http.server                    # noqa: E402
import threading                      # noqa: E402
import urllib.error                   # noqa: E402

hits = []


class Site(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        hits.append(self.path)
        code = 404 if self.path == "/gone" else 503 if len(hits) < 3 else 200
        self.send_response(code)
        self.end_headers()
        self.wfile.write(b"file")

    def log_message(self, *a):
        pass


site = http.server.HTTPServer(("127.0.0.1", 0), Site)
threading.Thread(target=site.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{site.server_port}"
waited.clear()
assert fetching.read(f"{base}/file") == b"file" and waited == [5, 15], waited
hits.clear(), waited.clear()
try:
    fetching.read(f"{base}/gone")
    raise SystemExit("404 was taken for an answer")
except urllib.error.HTTPError as e:
    assert e.code == 404 and hits == ["/gone"] and not waited, (hits, waited)
print("github_retry: ok")
