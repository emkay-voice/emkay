"""Keep earlier builds of Emkay next to the newest on the Pages site (#215, #216).

app.emkay.ai is the newest build of main. A new build that fails on a device
should not leave it without an Emkay, so the site also keeps the latest
builds and the newest release, and /boot/ (web/boot/) lets you choose one:

  build/pages/
    ...            the newest build (build/site), as it is
    b/<n>/         every kept build, the newest one too
    stable/        the newest release (a vX.Y.Z GitHub release with the
                   site attached, see release.yml), if there is one
    pr/<n>/        test builds: the newest build of each open pull request
                   from a branch of this repository (#290), never from a fork
    builds.json    what /boot/ lists

A build is ~200 MB, and a Pages site may be 1 GB, but most of it (Pyodide,
Whisper, Piper, the models) is the same from build to build. So a file of a
kept build that is already somewhere on the site is left out of its folder,
and the build's kept.json says where it is: {"pyodide/pyodide.asm.wasm":
"../../pyodide/pyodide.asm.wasm", …}. The build's own service worker answers
for it from there (web/sw.js, keptFile), and web/kept.js makes sure that
worker is in charge before Emkay starts. A kept build then costs little
more than what changed – usually its bundle.

Only builds whose build.json says "kept" can be kept: older ones lack the
service worker that finds their shared files.

  python3 tools/kept_builds.py fetch KEPT_DIR
      the latest successful Pages builds of main (their emkay-site artifact,
      kept 90 days), the newest release's site and the open pull requests'
      test builds, unpacked into KEPT_DIR/<build>/, KEPT_DIR/stable/ and
      KEPT_DIR/pr-<n>/; needs gh and GH_TOKEN. SKIP_BUILD (default
      GITHUB_RUN_NUMBER) is the build being assembled, not fetched again.
  python3 tools/kept_builds.py newest SITE_DIR
      the newest successful build of main, unpacked into SITE_DIR – for
      putting the site together again without building (test-builds.yml)
  python3 tools/kept_builds.py still-newest SITE_DIR
      exits 1 if main has deployed a newer build than SITE_DIR's since it
      was fetched (test-builds.yml then starts again instead of deploying)
  python3 tools/kept_builds.py assemble SITE OUT [KEPT_DIR]
      the Pages site: SITE (the newest build) with the kept builds
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

REPO_DIR = Path(__file__).resolve().parents[1]
REPO = os.environ.get("GITHUB_REPOSITORY", "emkay-voice/emkay")
#: earlier builds kept besides the newest; releases come on top
KEEP = 8
#: test builds of pull requests at most (the newest pull requests first)
PREVIEWS = 6
#: kept builds that stay before a test build goes, when the budget is tight
#: (each build costs ~180 MB of its own, mostly the bundle)
KEEP_AT_LEAST = 1
#: what the whole site may weigh (GitHub Pages: 1 GB); the oldest builds go first
BUDGET = 900 * 1024 * 1024
#: files smaller than this stay in each build's folder (not worth a detour)
SHARE_MIN = 64 * 1024
#: never left out: what a page or the service worker loads before it can
#: ask kept.json, and kept.json itself
NEVER_SHARED = (".html", ".json", ".webmanifest", ".css")


def gh(*args) -> str:
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout


def unpack(tar: Path, dest: Path):
    dest.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tar) as t:
        t.extractall(dest, filter="data")


def build_info(site: Path) -> dict:
    try:
        return json.loads((site / "build.json").read_text())
    except (OSError, ValueError):
        return {}


# ------------------------------------------------------------------ fetch

def main_runs() -> list:
    """The successful Pages runs of main, newest first (not pull requests')."""
    runs = json.loads(gh("api", f"repos/{REPO}/actions/workflows/pages.yml/runs"
                                "?branch=main&status=success&per_page=40"))["workflow_runs"]
    return [r for r in runs if r["event"] != "pull_request"]


def deployed_runs() -> list:
    """Main's Pages runs still going whose deploy is done: their build is on the
    site already (the browser tests of the kept builds come after it)."""
    runs = json.loads(gh("api", f"repos/{REPO}/actions/workflows/pages.yml/runs"
                                "?branch=main&event=push&status=in_progress&per_page=10"))["workflow_runs"]
    out = []
    for run in runs:
        jobs = json.loads(gh("api", f"repos/{REPO}/actions/runs/{run['id']}/jobs"))["jobs"]
        if any(j["name"] == "deploy" and j.get("conclusion") == "success" for j in jobs):
            out.append(run)
    return out


def newest_runs() -> list:
    """Main's builds that have been on the site, newest first: the successful
    runs, and those deployed whose run is not done yet."""
    seen, runs = set(), []
    for run in deployed_runs() + main_runs():
        if run["id"] not in seen:
            seen.add(run["id"])
            runs.append(run)
    return sorted(runs, key=lambda r: r["run_number"], reverse=True)


def still_newest(site: Path) -> bool:
    """Is the build in site still main's newest? A main run that deployed while
    the test builds were put together would otherwise be replaced by the one
    before it (12 December 2026: build 410 by 405)."""
    have = int(build_info(site).get("build") or 0)
    newest = next((r["run_number"] for r in newest_runs() if site_artifact(r)), 0)
    return have >= newest


def site_artifact(run: dict) -> dict | None:
    arts = json.loads(gh("api", f"repos/{REPO}/actions/runs/{run['id']}/artifacts"))["artifacts"]
    return next((a for a in arts if a["name"] == "emkay-site" and not a["expired"]), None)


def live_build() -> str:
    """The build the site shows now (its build.json), or "" if it can't be read."""
    import urllib.request
    url = os.environ.get("SITE_URL", "https://app.emkay.ai/").rstrip("/") + "/build.json"
    try:   # Cloudflare turns Python's own User-Agent away
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (emkay kept_builds)"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return str(json.load(r).get("build", ""))
    except Exception as e:
        print(f"live build.json: {e}")
        return ""


def fetch_newest(dest: Path):
    """The build of main the site shows now, into dest – or, if that can't be
    had, the newest successful one. A main run counts as successful only once
    all its jobs are done, a while after it has deployed; taking the newest
    successful run then would put the build before it back on the site."""
    live = live_build()
    runs = newest_runs()
    if live and not any(str(r["run_number"]) == live for r in runs):
        # deployed, but its run is not finished: its artifact is already there
        everything = json.loads(gh("api", f"repos/{REPO}/actions/workflows/pages.yml/runs"
                                          "?branch=main&event=push&per_page=20"))["workflow_runs"]
        runs = [r for r in everything if str(r["run_number"]) == live] + runs
    for run in runs:
        if not site_artifact(run):
            continue
        with tempfile.TemporaryDirectory() as tmp:
            gh("run", "download", str(run["id"]), "-R", REPO, "-n", "emkay-site", "-D", tmp)
            unpack(Path(tmp) / "emkay-site.tar.gz", dest)
        print(f"newest: build {run['run_number']} ({run['head_sha'][:7]})")
        return
    sys.exit("no build of main to put the site together from")


def fetch_previews(kept: Path):
    """The newest build of each open pull request from a branch of this
    repository that has a site (#290) – also while its browser tests run, or
    when one failed: its site is packed before the tests, and pr.json says
    which, for /boot/. Never a
    fork's: a test build runs on the site's own origin, next to the settings
    people keep there."""
    pulls = json.loads(gh("api", f"repos/{REPO}/pulls?state=open&sort=updated&direction=desc&per_page=50"))
    found = 0
    for pr in pulls:
        if found >= PREVIEWS:
            break
        head = pr["head"]
        if (head.get("repo") or {}).get("full_name") != REPO:
            continue
        runs = json.loads(gh("api", f"repos/{REPO}/actions/workflows/pages.yml/runs?event=pull_request"
                                    f"&branch={head['ref']}&per_page=10"))["workflow_runs"]
        runs = [r for r in runs if (r.get("head_repository") or {}).get("full_name") == REPO
                and (r.get("status") != "completed" or r.get("conclusion") in ("success", "failure"))]
        run = next((r for r in runs if site_artifact(r)), None)
        if not run:
            print(f"pull request #{pr['number']}: no test build yet")
            continue
        dest = kept / f"pr-{pr['number']}"
        with tempfile.TemporaryDirectory() as tmp:
            gh("run", "download", str(run["id"]), "-R", REPO, "-n", "emkay-site", "-D", tmp)
            unpack(Path(tmp) / "emkay-site.tar.gz", dest)
        if not build_info(dest).get("kept"):
            shutil.rmtree(dest)
            continue
        (dest / "pr.json").write_text(json.dumps({
            "pr": pr["number"], "title": pr["title"], "url": pr["html_url"], "branch": head["ref"],
            "sha": run["head_sha"][:7], "current": run["head_sha"] == head["sha"],
            "tests_running": run.get("status") != "completed",
            "tests_failed": run.get("status") == "completed" and run.get("conclusion") != "success",
            # a draft's fast build (pages.yml, tools/borrow.py)
            "short_test": bool(build_info(dest).get("short_test"))}))
        found += 1
        print(f"pull request #{pr['number']}: build {run['run_number']} ({run['head_sha'][:7]})")


def fetch_builds(kept: Path, skip: str):
    """The latest KEEP successful Pages builds of main that can be kept."""
    runs = main_runs()
    found = set()
    for run in runs:
        n = str(run["run_number"])
        if n == skip or n in found:
            continue
        if not site_artifact(run):
            continue
        with tempfile.TemporaryDirectory() as tmp:
            gh("run", "download", str(run["id"]), "-R", REPO, "-n", "emkay-site", "-D", tmp)
            info = json.loads((Path(tmp) / "emkay-site.json").read_text())
            if not info.get("kept"):
                print(f"build {n}: older than kept builds, skipped")
                continue
            unpack(Path(tmp) / "emkay-site.tar.gz", kept / n)
        found.add(n)
        print(f"build {n} ({info.get('commit')}): fetched")
        if len(found) >= KEEP:
            break


def fetch_stable(kept: Path):
    """The newest vX.Y.Z release with the site attached."""
    releases = json.loads(gh("api", f"repos/{REPO}/releases?per_page=30"))
    for rel in releases:
        # Emkay's releases are marked pre-release while it is young: still releases
        if rel["draft"] or not re.fullmatch(r"v\d+\.\d+\.\d+", rel["tag_name"]):
            continue
        if not any(a["name"] == "emkay-site.tar.gz" for a in rel["assets"]):
            continue
        with tempfile.TemporaryDirectory() as tmp:
            gh("release", "download", rel["tag_name"], "-R", REPO, "-p", "emkay-site.tar.gz", "-D", tmp)
            unpack(Path(tmp) / "emkay-site.tar.gz", kept / "stable")
        if build_info(kept / "stable").get("kept"):
            print(f"stable: {rel['tag_name']}")
            return
        shutil.rmtree(kept / "stable")
        print(f"{rel['tag_name']}: older than kept builds, skipped")


# --------------------------------------------------------------- assemble

def sha(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def shareable(rel: str, size: int) -> bool:
    return size >= SHARE_MIN and not rel.endswith(NEVER_SHARED) and rel not in ("kept.js", "sw.js")


def files(site: Path):
    for p in sorted(site.rglob("*")):
        if p.is_file():
            yield p.relative_to(site).as_posix(), p


def place(src: Path, dst: Path):
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(src, dst)
    except OSError:
        shutil.copy2(src, dst)


def plan(site: Path, kept: list) -> tuple:
    """Where every file goes: (copies {dest: src}, maps {build path: {rel: target}}, bytes)."""
    where = {}                      # sha -> path on the site
    copies, maps, total = {}, {}, 0
    for rel, p in files(site):
        copies[rel] = p
        total += p.stat().st_size
        if shareable(rel, p.stat().st_size):
            where.setdefault(sha(p), rel)
    for path, src in kept:
        maps[path] = {}
        depth = path.count("/")
        for rel, p in files(src):
            size = p.stat().st_size
            if shareable(rel, size):
                h = sha(p)
                if h in where:
                    maps[path][rel] = "../" * depth + where[h]
                    continue
                where[h] = path + rel
            copies[path + rel] = p
            total += size
    return copies, maps, total


def notes(since: str, until: str) -> list:
    """The commits between two builds, newest first (what /boot/ shows)."""
    if not since or not until:
        return []
    try:
        out = subprocess.run(["git", "-C", str(REPO_DIR), "log", "--no-merges", "--pretty=%s",
                              f"{since}..{until}"], capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return []
    return out.splitlines()


def entry(info: dict, path: str, prev: dict) -> dict:
    lines = notes(prev.get("commit", ""), info.get("commit", ""))
    return {"build": str(info.get("build", "")), "version": info.get("version", ""),
            "commit": info.get("commit", ""), "built": info.get("built", ""), "path": path,
            "data": int(info.get("data") or 1),   # builds before #217 are level 1
            "notes": lines[:6], "more": max(len(lines) - 6, 0),
            "since": prev.get("commit", "")}


def assemble(site: Path, out: Path, kept_dir: Path | None):
    newest = build_info(site)
    if not newest.get("kept"):
        sys.exit(f"{site} cannot be kept (no \"kept\" in its build.json)")
    builds, previews = {}, {}
    if kept_dir and kept_dir.is_dir():
        for d in kept_dir.iterdir():
            info = build_info(d)
            if not info.get("kept"):
                continue
            if d.name.startswith("pr-") and (d / "pr.json").is_file():
                previews[d.name[3:]] = (info, d, json.loads((d / "pr.json").read_text()))
            elif d.name != "stable" and str(info.get("build")) != str(newest.get("build")):
                builds[d.name] = (info, d)
    order = sorted(builds, key=lambda n: int(n) if n.isdigit() else 0, reverse=True)[:KEEP]
    stable = kept_dir / "stable" if kept_dir and build_info(kept_dir / "stable").get("kept") else None
    tests = sorted(previews, key=int, reverse=True)[:PREVIEWS]

    while True:
        kept = [(f"b/{newest['build']}/", site)] + [(f"b/{n}/", builds[n][1]) for n in order]
        if stable:
            kept.append(("stable/", stable))
        kept += [(f"pr/{n}/", previews[n][1]) for n in tests]
        copies, maps, total = plan(site, kept)
        if total <= BUDGET or not (order or tests):
            break
        # the oldest kept builds go first, but the one before the newest stays
        # (the way back when the newest breaks on a device); then the oldest
        # test builds; that last kept build only when nothing else is left –
        # or for the newest test build, where the release is the way back
        if len(order) > KEEP_AT_LEAST or (order and stable and len(tests) == 1):
            gone = f"build {order.pop()}"
        elif tests:
            gone = f"test build #{tests.pop()}"
        else:
            gone = f"build {order.pop()}"
        print(f"{total / 2**20:.0f} MB is over the budget: {gone} goes")

    shutil.rmtree(out, ignore_errors=True)
    for dest, src in copies.items():
        place(src, out / dest)
    for path, m in maps.items():
        (out / path / "kept.json").write_text(json.dumps(m, indent=0))

    infos = [newest] + [builds[n][0] for n in order]
    listed = [entry(info, f"b/{info['build']}/", infos[i + 1] if i + 1 < len(infos) else {})
              for i, info in enumerate(infos)]
    doc = {"newest": newest.get("build"), "builds": listed, "repo": REPO,
           "data_breaking": newest.get("data_breaking", [])}   # the newest knows them all (#217)
    if stable:
        doc["stable"] = entry(build_info(stable), "stable/", {})
    if tests:
        doc["tests"] = [{**entry(previews[n][0], f"pr/{n}/", {}), **previews[n][2]} for n in tests]
    (out / "builds.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False))
    print(f"site: {total / 2**20:.0f} MB – newest build {newest.get('build')}, "
          f"kept {', '.join(order) or 'none'}{', stable ' + doc['stable']['version'] if stable else ''}"
          f"{', test builds ' + ', '.join('#' + n for n in tests) if tests else ''}")


def main():
    cmd, *args = sys.argv[1:] or ["help"]
    if cmd == "fetch" and len(args) == 1:
        kept = Path(args[0])
        kept.mkdir(parents=True, exist_ok=True)
        fetch_builds(kept, skip=os.environ.get("SKIP_BUILD") or os.environ.get("GITHUB_RUN_NUMBER", ""))
        fetch_stable(kept)
        fetch_previews(kept)
    elif cmd == "still-newest" and len(args) == 1:
        if not still_newest(Path(args[0])):
            print("main has deployed a newer build since: not deploying this one")
            sys.exit(1)
    elif cmd == "newest" and len(args) == 1:
        fetch_newest(Path(args[0]))
    elif cmd == "assemble" and len(args) in (2, 3):
        assemble(Path(args[0]), Path(args[1]), Path(args[2]) if len(args) == 3 else None)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
