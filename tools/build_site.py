"""Assemble the static site GitHub Pages serves (build/site/).

  build/site/
    index.html, app.js, worker.js, ...   web/ as is
    texts.json                           Emkay's own texts, from locale/<lang>/*.dialog
    bundle-<hash>.zip                    every pure-Python package OVOS needs
                                         (from the wheelhouse) and emkay_mobile,
                                         unpacked into site-packages by the worker
                                         where it can't keep files-<hash> on disk
    files-<hash>.gz, files-<hash>.json   the same files one after another, and
                                         their index: kept on disk and mounted
                                         by the worker (web/bundle-fs.js)
    intents-<lang>-<hash>.zip            pre-trained padatious cache per language
    build.json                           what to load, for the worker
    hivemind-js/                         Jarbas' HiveMind-js and the @noble files it
                                         needs, for the Noise handshake of
                                         hivemind-core 5 (web/brains/hivemind.js)
    xterm/                               xterm.js for Emkay Terminal's panel (web/terminal.js)

Usage:
  python3 tools/build_site.py WHEELHOUSE PLAN.json [INTENT_CACHE_DIR ...]
  (EMKAY_M2V=<dir from tools/fetch_m2v_models.py> adds the m2v models,
   EMKAY_OWW=<dir from tools/fetch_wakeword_models.py> the wake word models,
   EMKAY_VISION=<dir from tools/fetch_vision_models.py> the camera's face
   detector; onnxruntime-web, which runs them, comes from node_modules)
"""
import hashlib
import io
import os
import re
import urllib.error
import urllib.request
import json
import shutil
import sys
import time
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
PYODIDE_VERSION = json.load(open(REPO / "package.json"))["devDependencies"]["pyodide"]
OUT = REPO / "build/site"

SKIP_PARTS = {"__pycache__", "tests", "test"}
PYODIDE_CORE = ["pyodide.js", "pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm",
                "python_stdlib.zip", "pyodide-lock.json"]
PYODIDE_CDN = f"https://cdn.jsdelivr.net/pyodide/v{PYODIDE_VERSION}/full/"
#: jsDelivr's other CDNs, tried in turn when one answers 503 ("No healthy
#: backends", which cdn.jsdelivr.net does for minutes at a time)
PYODIDE_MIRRORS = [PYODIDE_CDN,
                   f"https://fastly.jsdelivr.net/pyodide/v{PYODIDE_VERSION}/full/",
                   f"https://gcore.jsdelivr.net/pyodide/v{PYODIDE_VERSION}/full/"]


def norm(n):
    return re.sub(r"[-_.]+", "-", n).lower()


#: Pyodide packages put on the site but not loaded at boot: loaded the first
#: time something asks for them (sentencepiece: Emkay Dev's Add language,
#: py/emkay_mobile/translate.py)
PYODIDE_LAZY = ["sentencepiece",
                "jedi",   # only for Emkay Code's questions in a dev Emkay (code_help.py)
                "Pillow"]  # imported by a skill that needs it (lazy_packages.py: the photo frame)


def vendor_pyodide(packages, lazy=False):
    """Copy Pyodide and the packages OVOS needs into the site.

    Served from the same origin, so the app does not depend on a CDN, works
    offline once cached, and needs no cross-origin requests from the worker.
    `lazy`: only the packages' wheels (Pyodide itself is there already).
    """
    src = REPO / "node_modules/pyodide"
    dst = OUT / "pyodide"
    dst.mkdir(parents=True, exist_ok=lazy)
    for f in ([] if lazy else PYODIDE_CORE):
        shutil.copy(src / f, dst / f)
    lock = json.load(open(src / "pyodide-lock.json"))["packages"]
    by_norm = {norm(k): v for k, v in lock.items()}
    need, todo = set(), [norm(p) for p in packages]
    while todo:
        n = todo.pop()
        if n in need:
            continue
        need.add(n)
        todo += [norm(d) for d in by_norm[n].get("depends", [])]
    cache = REPO / "build/pyodide-cache"
    cache.mkdir(parents=True, exist_ok=True)
    total = 0
    for n in sorted(need):
        fn = by_norm[n]["file_name"]
        if not (cache / fn).exists():
            fetch([m + fn for m in PYODIDE_MIRRORS], cache / fn)
        shutil.copy(cache / fn, dst / fn)
        total += (dst / fn).stat().st_size
    return sorted(need), total


def fetch(urls, dest: Path, tries: int = 5):
    """Download the first of `urls` that answers to dest, retrying when the
    servers have a bad moment.

    The Pyodide CDN now and then answers 503 ("No healthy backends") for
    minutes; one such answer used to fail the whole site build. Each try goes
    through the mirrors in turn, and the file goes to a .part name first, so
    a broken download never sits in the cache looking finished. CI keeps the
    cache between builds (pages.yml), so most builds need no download.
    """
    urls = [urls] if isinstance(urls, str) else list(urls)
    part = dest.with_name(dest.name + ".part")
    for n in range(1, tries + 1):
        for url in urls:
            try:
                urllib.request.urlretrieve(url, part)
                part.replace(dest)
                return
            except (urllib.error.URLError, OSError) as e:
                print(f"  {url}: {e}", flush=True)
        if n == tries:
            raise RuntimeError(f"could not download {dest.name} from {urls}")
        wait = 10 * n
        print(f"  trying again in {wait} s", flush=True)
        time.sleep(wait)


def short_hash(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:12]


#: what Emkay offers to fetch, without shipping it (py/emkay_mobile/voice_page.py)
OFFERED = ("ovos-stt-plugin-onnx-asr",)


def offered_versions() -> dict:
    """The newest version of each, alphas too, as for everything in the bundle. The build is
    tested with these and its page fetches these, so what comes out after it can't break it,
    and the next build has the next one."""
    from pip._vendor.packaging.version import Version
    out = {}
    for name in OFFERED:
        with urllib.request.urlopen(f"https://pypi.org/pypi/{name}/json", timeout=60) as r:
            releases = json.load(r)["releases"]
        out[name] = str(max(Version(v) for v, files in releases.items() if any(not f["yanked"] for f in files)))
    print("offered:", ", ".join(f"{k} {v}" for k, v in out.items()))
    return out


def add_tree(zf, root: Path, arc_root: str):
    for f in sorted(root.rglob("*")):
        if f.is_file() and not SKIP_PARTS & set(f.relative_to(root).parts) and f.suffix != ".pyc":
            zf.write(f, f"{arc_root}/{f.relative_to(root)}")


def build_bundle_files(bundle: bytes) -> dict:
    """The bundle's files as the worker keeps them on disk (web/bundle-fs.js):
    files-<hash>.gz, every file's bytes one after another, gzipped as one
    stream (the browser unpacks it straight into its cache in one go, where
    the zip's 33,000 entries one by one took ~19 s), and files-<hash>.json,
    the index [[name, offset, size], ...]. The zip stays, for older pages and
    for serving Emkay yourself."""
    import gzip
    index, data, off = [], io.BytesIO(), 0
    with zipfile.ZipFile(io.BytesIO(bundle)) as z:
        for item in z.infolist():
            if item.is_dir():
                continue
            body = z.read(item)
            index.append([item.filename, off, len(body)])
            data.write(body)
            off += len(body)
    packed = gzip.compress(data.getvalue(), compresslevel=9, mtime=0)
    h = short_hash(packed)
    (OUT / f"files-{h}.gz").write_bytes(packed)
    (OUT / f"files-{h}.json").write_text(json.dumps(index, separators=(",", ":")))
    return {"data": f"files-{h}.gz", "index": f"files-{h}.json", "bytes": len(packed), "size": off}


def build_bundle(wheelhouse: Path, plan: dict) -> bytes:
    buf = io.BytesIO()
    seen = set()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for name in plan["pure"]:
            with zipfile.ZipFile(wheelhouse / name) as whl:
                for item in whl.infolist():
                    parts = Path(item.filename).parts
                    if item.is_dir() or item.filename in seen or SKIP_PARTS & set(parts[1:]):
                        continue
                    if item.filename.endswith(".pyc"):
                        continue
                    seen.add(item.filename)
                    out.writestr(item.filename, whl.read(item))
        add_tree(out, REPO / "py/emkay_mobile", "emkay_mobile")
        out.writestr("emkay_mobile/offered.json", json.dumps(offered_versions()))
        add_shim_distributions(out, plan["shimmed"])
        for name, top, eps, *root in OWN_DISTRIBUTIONS:
            add_tree(out, (root[0] if root else REPO / "py") / top, top)
            add_own_distribution(out, name, top, eps)
    return buf.getvalue()


#: Emkay's own packages that OVOS finds by their distribution: (name, top
#: level package in py/, entry points). emkay-local-media is a media
#: provider (OCP) and a control panel page (webui.pages.packages in boot.py)
OWN_DISTRIBUTIONS = [
    ("emkay-local-media", "emkay_local_media",
     "[opm.media.provider]\nemkay-local = emkay_local_media:EmkayLocalMedia\n"),
    # where Emkay hears, speaks and thinks, and what it sent out: the privacy chip's page (emkay_privacy)
    ("emkay-privacy", "emkay_privacy", ""),
    # its voice and ears: who speaks with phoonnx, and OpenVoiceOS' onnx-asr (emkay_voice)
    ("emkay-voice", "emkay_voice", ""),
    # how the screen looks: ovos-gui-web's own control panel page, from its release (tools/fetch_gui_web.py)
    ("ovos-gui-web", "ovos_gui_web", "", REPO / "web" / "gui-web" / "python"),
]


def add_own_distribution(zf, name, top, entry_points):
    """A .dist-info for one of Emkay's own packages, at the version of the site."""
    version = (REPO / "VERSION").read_text().strip()
    info = f"{name.replace('-', '_')}-{version}.dist-info"
    zf.writestr(f"{info}/METADATA", f"Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n"
                f"Summary: part of Emkay (py/{top})\n")
    zf.writestr(f"{info}/top_level.txt", top + "\n")
    zf.writestr(f"{info}/entry_points.txt", entry_points)
    zf.writestr(f"{info}/INSTALLER", "emkay\n")
    zf.writestr(f"{info}/RECORD", "")


def add_shim_distributions(zf, shimmed):
    """A .dist-info next to the stand-ins (emkay_mobile/shims) for each
    native package they replace, with the version this site was built with.

    Then importlib.metadata finds them, so a skill installed later that
    requires rapidfuzz, psutil, ... finds the requirement met (pip.py), and
    the control panel lists them, the same as for the packages in the
    bundle. INSTALLER says where they come from.
    """
    for wheel in shimmed:
        name, version = wheel.split("-")[:2]
        info = f"emkay_mobile/shims/{name}-{version}.dist-info"
        zf.writestr(f"{info}/METADATA", (
            "Metadata-Version: 2.1\n"
            f"Name: {name}\n"
            f"Version: {version}\n"
            f"Summary: Emkay's pure-Python stand-in for {name}, which has no "
            "WebAssembly build (emkay_mobile/shims)\n"))
        zf.writestr(f"{info}/INSTALLER", "emkay-shim\n")
        zf.writestr(f"{info}/RECORD", "")


def build_intents(cache_dirs):
    """{lang: zip bytes} from build_intent_cache.py output dirs."""
    by_lang = {}
    for d in cache_dirs:
        for cache in sorted(Path(d).glob("intent_cache*")):
            for lang_dir in sorted(p for p in cache.iterdir() if p.is_dir()):
                by_lang.setdefault(lang_dir.name, []).append((cache.name, lang_dir))
    out = {}
    for lang, dirs in by_lang.items():
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
            for cache_name, lang_dir in dirs:
                add_tree(zf, lang_dir, f"{cache_name}/{lang}")
        out[lang] = buf.getvalue()
    return out


def locale_texts() -> dict:
    """Emkay's own texts: {lang: {key: text}} from locale/<lang>/<key>.dialog.

    The same layout and format as an OVOS skill's dialogs (one file per
    text, {placeholders}), so translation tools for skills read them too.
    The first line of a file is the text.
    """
    out = {}
    for d in sorted((REPO / "locale").iterdir()):
        if d.is_dir():
            # the key lower case ("da-dk"), as the page looks a language up;
            # the folder is spelled da-DK (emkay-voice/design#5)
            out[d.name.lower()] = {f.name[:-len(".dialog")]: f.read_text(encoding="utf-8").splitlines()[0].strip()
                           for f in sorted(d.glob("*.dialog"))}
    return out


#: the onnxruntime-web files web/wakeword.js loads (single-threaded wasm)
ORT_FILES = ["ort.wasm.bundle.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]


def add_wake_word(out: Path) -> list:
    """onnxruntime-web into ort/ and the wake word models into oww/
    (openWakeWord's; Precise's and precise-onnx-js in oww/precise/).

    Returns the wake words the site can hear (by OVOS name, e.g.
    "hey_mycroft"); empty, and no wake word on the page, without
    EMKAY_OWW.
    """
    src = os.environ.get("EMKAY_OWW")
    if not src:
        return []
    add_ort(out)
    shutil.copytree(src, out / "oww")
    return sorted(f.name.rsplit("_v", 1)[0] for f in (out / "oww").glob("*_v*.onnx"))


def add_ort(out: Path):
    """onnxruntime-web into ort/ (once), for the wake word and the camera."""
    if (out / "ort").exists():
        return
    (out / "ort").mkdir()
    for name in ORT_FILES:
        shutil.copy(REPO / "node_modules/onnxruntime-web/dist" / name, out / "ort" / name)


def add_vision(out: Path) -> bool:
    """The camera's face detector into vision/ (web/presence-worker.js), with
    onnxruntime-web; without EMKAY_VISION the camera presence still dozes the
    screen in the dark and when nobody taps, but sees no faces."""
    src = os.environ.get("EMKAY_VISION")
    if not src:
        return False
    add_ort(out)
    shutil.copytree(src, out / "vision")
    return True


#: piper-phonemize in WebAssembly (with espeak-ng's data), for web/piper.js: the voice of a phone
#: whose brain is a house or Home Assistant. Emkay's own OVOS speaks with phoonnx (#490)
PIPER_FILES = ["piper_phonemize.js", "piper_phonemize.wasm", "piper_phonemize.data"]


def recovering_queues(js: str) -> str:
    """transformers.js makes its ONNX sessions one at a time, and runs them
    one at a time, on a chain of Promises: `IS = IS.then(create)` and
    `CS = CS.then(run)`. One that fails leaves the chain rejected, and every
    later one in that worker then fails with the same error without being
    tried: a model that would not open on WebGPU never got to open on wasm,
    and one fetched again after a bad copy in the cache failed with the old
    copy's error (Lenovo Tab M10, "Out of bounds"). Here the chain goes on
    after a failure; the one that failed still gets its own error."""
    chain = re.compile(r"\b([A-Za-z_$][\w$]*)=\1\.then\(([A-Za-z_$][\w$]*)\)")
    js, n = chain.subn(r"\1=\1.catch(()=>{}).then(\2)", js)
    if n != 2:
        raise SystemExit(f"transformers.js: {n} session queues found, not 2 (recovering_queues)")
    return js


def add_whisper(out: Path):
    """transformers.js and the onnxruntime-web wasm it was built with into
    whisper/ (web/whisper.js); fetched only when Whisper STT is chosen, the
    model itself comes from Hugging Face then."""
    tjs = REPO / "node_modules/@huggingface/transformers"
    if not tjs.exists():
        print("no @huggingface/transformers (npm install): no Whisper STT", file=sys.stderr)
        return
    # its own onnxruntime-web (nested when the top level has another version)
    ort = tjs / "node_modules/onnxruntime-web"
    if not ort.exists():
        ort = REPO / "node_modules/onnxruntime-web"
    want = json.load(open(tjs / "package.json"))["dependencies"]["onnxruntime-web"]
    have = json.load(open(ort / "package.json"))["version"]
    if have != want:
        raise SystemExit(f"transformers.js wants onnxruntime-web {want}, found {have}")
    (out / "whisper").mkdir()
    (out / "whisper/transformers.min.js").write_text(
        recovering_queues((tjs / "dist/transformers.min.js").read_text()))
    # jsep: WebGPU (and wasm); asyncify: wasm alone, where there is no GPU
    for name in ("ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm",
                 "ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"):
        shutil.copy(ort / "dist" / name, out / "whisper" / name)


def add_piper(out: Path):
    """piper-phonemize into piper/ (the voices come from Hugging Face when
    one is chosen; onnxruntime-web is the wake word's, in ort/)."""
    src = REPO / "node_modules/@diffusionstudio/piper-wasm/build"
    if not src.exists():
        print("no @diffusionstudio/piper-wasm (npm install): no Piper TTS", file=sys.stderr)
        return
    (out / "piper").mkdir()
    for name in PIPER_FILES:
        shutil.copy(src / name, out / "piper" / name)


def add_xterm(out: Path):
    """xterm.js and its fit and web-links addons (pinned in package.json) into xterm/, for
    Emkay Terminal's panel (web/terminal.js, #305). Loaded only when the
    terminal is opened."""
    src = REPO / "node_modules/@xterm"
    if not (src / "xterm").exists():
        print("no @xterm/xterm (npm install): no Emkay Terminal panel", file=sys.stderr)
        return
    dest = out / "xterm"
    dest.mkdir()
    shutil.copy(src / "xterm/lib/xterm.mjs", dest / "xterm.mjs")
    shutil.copy(src / "xterm/css/xterm.css", dest / "xterm.css")
    shutil.copy(src / "xterm/LICENSE", dest / "LICENSE")
    shutil.copy(src / "addon-fit/lib/addon-fit.mjs", dest / "addon-fit.mjs")
    shutil.copy(src / "addon-web-links/lib/addon-web-links.mjs", dest / "addon-web-links.mjs")


def add_hivemind(out: Path):
    """HiveMind-js (JarbasHiveMind/HiveMind-js, pinned in package.json) into
    hivemind-js/, with the @noble files ChaCha20-Poly1305 and argon2id need:
    the Noise handshake hivemind-core 5 asks for (web/brains/hivemind.js,
    #120). Plain ES modules, loaded only when a satellite meets such a hub;
    the @noble files are followed from their imports, so only what is used
    ships (~170 kB of the packages' ~540 kB)."""
    hm = REPO / "node_modules/hivemind-js"
    noble = REPO / "node_modules/@noble"
    if not hm.exists() or not noble.exists():
        print("no hivemind-js / @noble (npm install): satellites can't do HiveMind 5", file=sys.stderr)
        return
    dest = out / "hivemind-js"
    dest.mkdir()
    for name in ("hivemind.js", "hivemind.mjs"):
        shutil.copy(hm / "static/js" / name, dest / name)
    shutil.copy(hm / "LICENSE", dest / "LICENSE")
    seen, todo = set(), [noble / "ciphers/chacha.js", noble / "hashes/argon2.js"]
    while todo:
        f = todo.pop().resolve()
        if f in seen:
            continue
        seen.add(f)
        for rel in re.findall(r"""^\s*(?:import|export)\b[^;]*?\bfrom\s+["'](\.[^"']+)["']""", f.read_text(), re.M):
            todo.append(f.parent / rel)
    for f in seen:
        target = dest / "noble" / f.relative_to(noble.resolve())
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(f, target)
    for pkg in ("ciphers", "hashes"):
        shutil.copy(noble / pkg / "LICENSE", dest / "noble" / pkg / "LICENSE")


def precise_models(out: Path) -> dict:
    """The Precise models the site ships (oww/precise/, from
    tools/fetch_wakeword_models.py): the model URL OVOS' config names ->
    the copy's path on the site."""
    f = out / "oww" / "precise" / "models.json"
    if not f.exists():
        return {}
    return {url: f"oww/precise/{local}" for url, local in json.loads(f.read_text()).items()}


#: Emkay's data level (#217): raised only when a build stores something in a
#: new way – settings, IndexedDB, installed skills, an OVOS change that makes
#: old skill wheels useless. A device remembers the highest level that has run
#: on it, and /boot/ warns before it starts a build older than that.
DATA_LEVEL = 1
#: Levels that older builds can't read at all: a build below one of these,
#: on a device that has run it, is offered only in safe mode (web/marks.js).
#: E.g. [3] once build 140 (level 3) stores skills so older builds can't read them.
DATA_BREAKING: list = []


def release_info() -> dict:
    """What this site is, to refer to: Emkay's version (the VERSION file),
    the CI build number and the commit it was built from ("local" and the
    working tree's commit when built by hand)."""
    import os
    import subprocess
    version = (REPO / "VERSION").read_text().strip()
    commit = os.environ.get("GITHUB_SHA", "")
    if not commit:
        try:
            commit = subprocess.run(["git", "-C", str(REPO), "rev-parse", "HEAD"],
                                    capture_output=True, text=True).stdout.strip()
        except OSError:
            commit = ""
    # kept: this build can be kept next to newer ones (/b/<n>/, #216) – its
    # kept.js and sw.js fetch the files it shares from where kept.json says
    return {"version": version, "build": os.environ.get("GITHUB_RUN_NUMBER", "local"),
            "commit": commit[:7], "kept": 1, "data": DATA_LEVEL, "data_breaking": DATA_BREAKING}


def main():
    wheelhouse, plan_path, *cache_dirs = sys.argv[1:]
    plan = json.load(open(plan_path))
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(REPO / "web", OUT)
    (OUT / "texts.json").write_text(json.dumps(locale_texts(), ensure_ascii=False))

    bundle = build_bundle(Path(wheelhouse), plan)
    bundle_name = f"bundle-{short_hash(bundle)}.zip"
    (OUT / bundle_name).write_bytes(bundle)
    bundle_files = build_bundle_files(bundle)

    intents = {}
    for lang, data in build_intents(cache_dirs).items():
        h = short_hash(data)
        name = f"intents-{lang}-{h}.zip"
        (OUT / name).write_bytes(data)
        intents[lang] = {"url": name, "hash": h, "bytes": len(data)}

    m2v = {}
    if os.environ.get("EMKAY_M2V"):
        for d in sorted(Path(os.environ["EMKAY_M2V"]).iterdir()):
            if (d / "model.safetensors").exists():
                buf = io.BytesIO()
                with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                    add_tree(zf, d, d.name)
                data = buf.getvalue()
                h = short_hash(data)
                name = f"m2v-{d.name}-{h}.zip"
                (OUT / name).write_bytes(data)
                m2v[d.name] = {"url": name, "hash": h, "bytes": len(data),
                               "source": (d / "SOURCE").read_text().strip()}

    wake_words = add_wake_word(OUT)
    add_vision(OUT)
    add_piper(OUT)
    add_hivemind(OUT)
    add_xterm(OUT)
    add_whisper(OUT)
    precise = precise_models(OUT)

    packages, pyodide_bytes = vendor_pyodide(plan["pyodide"] + ["micropip"])
    vendor_pyodide([p for p in PYODIDE_LAZY if p not in packages], lazy=True)

    versions = sorted(n.split("-")[0] + "==" + n.split("-")[1] for n in plan["pure"])
    build = {
        **release_info(),
        "built": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "pyodide_version": PYODIDE_VERSION,
        "pyodide_index": "pyodide/",
        "pyodide_packages": packages,
        "pyodide_bytes": pyodide_bytes,
        "bundle": bundle_name,
        "bundle_bytes": len(bundle),
        "bundle_files": bundle_files,
        "intent_cache": intents,
        "m2v_models": m2v,
        "wake_words": wake_words,
        "precise_models": precise,
        "shimmed": plan["shimmed"],
        "dropped": plan["dropped"],
        "versions": versions,
    }
    (OUT / "build.json").write_text(json.dumps(build, indent=1))
    mb = lambda n: f"{n / 1e6:.1f} MB"
    print(f"site in {OUT}: pyodide {mb(pyodide_bytes)} + core, bundle {mb(len(bundle))}, "
          + ", ".join(f"intents {k} {mb(v['bytes'])}" for k, v in intents.items())
          + "".join(f", m2v {k} {mb(v['bytes'])}" for k, v in m2v.items()))


if __name__ == "__main__":
    main()
