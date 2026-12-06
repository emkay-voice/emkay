"""Keep earlier builds of Emkay next to the newest on the Pages site (#215, #216).

app.emkay.ai is the newest build of main. A new build that fails on a device
should not leave it without an Emkay, so the site also keeps the latest
builds and the newest release, and /boot/ (web/boot/) lets you choose one:

  build/pages/
    ...            the newest build (build/site), as it is
    b/<n>/         every kept build, the newest one too
    stable/        the newest release (a vX.Y.Z GitHub release with the
                   site attached, see release.yml), if there is one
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
      kept 90 days) and the newest release's site, unpacked into
      KEPT_DIR/<build>/ and KEPT_DIR/stable/; needs gh and GH_TOKEN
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

def fetch_builds(kept: Path, skip: str):
    """The latest KEEP successful Pages builds of main that can be kept."""
    runs = json.loads(gh("api", f"repos/{REPO}/actions/workflows/pages.yml/runs"
                                "?branch=main&status=success&per_page=40"))["workflow_runs"]
    found = set()
    for run in runs:
        n = str(run["run_number"])
        if n == skip or n in found:
            continue
        arts = json.loads(gh("api", f"repos/{REPO}/actions/runs/{run['id']}/artifacts"))["artifacts"]
        art = next((a for a in arts if a["name"] == "emkay-site" and not a["expired"]), None)
        if not art:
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
            "notes": lines[:6], "more": max(len(lines) - 6, 0),
            "since": prev.get("commit", "")}


def assemble(site: Path, out: Path, kept_dir: Path | None):
    newest = build_info(site)
    if not newest.get("kept"):
        sys.exit(f"{site} cannot be kept (no \"kept\" in its build.json)")
    builds = {}
    if kept_dir and kept_dir.is_dir():
        for d in kept_dir.iterdir():
            info = build_info(d)
            if d.name != "stable" and info.get("kept") and str(info.get("build")) != str(newest.get("build")):
                builds[d.name] = (info, d)
    order = sorted(builds, key=lambda n: int(n) if n.isdigit() else 0, reverse=True)[:KEEP]
    stable = kept_dir / "stable" if kept_dir and build_info(kept_dir / "stable").get("kept") else None

    while True:
        kept = [(f"b/{newest['build']}/", site)] + [(f"b/{n}/", builds[n][1]) for n in order]
        if stable:
            kept.append(("stable/", stable))
        copies, maps, total = plan(site, kept)
        if total <= BUDGET or not order:
            break
        print(f"{total / 2**20:.0f} MB is over the budget: build {order[-1]} goes")
        order.pop()

    shutil.rmtree(out, ignore_errors=True)
    for dest, src in copies.items():
        place(src, out / dest)
    for path, m in maps.items():
        (out / path / "kept.json").write_text(json.dumps(m, indent=0))

    infos = [newest] + [builds[n][0] for n in order]
    listed = [entry(info, f"b/{info['build']}/", infos[i + 1] if i + 1 < len(infos) else {})
              for i, info in enumerate(infos)]
    doc = {"newest": newest.get("build"), "builds": listed, "repo": REPO}
    if stable:
        doc["stable"] = entry(build_info(stable), "stable/", {})
    (out / "builds.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False))
    print(f"site: {total / 2**20:.0f} MB – newest build {newest.get('build')}, "
          f"kept {', '.join(order) or 'none'}{', stable ' + doc['stable']['version'] if stable else ''}")


def main():
    cmd, *args = sys.argv[1:] or ["help"]
    if cmd == "fetch" and len(args) == 1:
        kept = Path(args[0])
        kept.mkdir(parents=True, exist_ok=True)
        fetch_builds(kept, skip=os.environ.get("GITHUB_RUN_NUMBER", ""))
        fetch_stable(kept)
    elif cmd == "assemble" and len(args) in (2, 3):
        assemble(Path(args[0]), Path(args[1]), Path(args[2]) if len(args) == 3 else None)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
