"""huggingface_hub.hf_hub_download through the browser's own cache (#490).

phoonnx, OpenVoiceOS' new TTS, fetches its voices with huggingface_hub. In a
browser that holds up all of Emkay while ~60 MB download, and does it again at
every start, because ~/.cache is not kept. So a file at a pinned revision (a
commit, which never changes) is fetched by web/hub.js instead, which keeps it
as Piper's voices are kept, and is laid where huggingface_hub would have put
it. Anything else goes to huggingface_hub's own.

Installed only when phoonnx is the chosen TTS (speech.tts).
"""
import os
import re
import sys

_original = None
_COMMIT = re.compile(r"[0-9a-f]{40}")


def _place(repo_id, revision, filename):
    """Where huggingface_hub keeps this file, or None for a name that leaves its folder."""
    from huggingface_hub.constants import HF_HUB_CACHE
    root = os.path.join(HF_HUB_CACHE, "models--" + repo_id.replace("/", "--"), "snapshots", revision)
    path = os.path.normpath(os.path.join(root, filename))
    return path if path.startswith(root + os.sep) else None


def hf_hub_download(repo_id, filename, *args, revision=None, local_files_only=False, **kw):
    from . import speech
    def own():
        return _original(repo_id, filename, *args, revision=revision, local_files_only=local_files_only, **kw)

    special = args or any(kw.get(k) for k in ("subfolder", "repo_type", "cache_dir", "local_dir", "token", "force_download"))
    path = None if special or not _COMMIT.fullmatch(revision or "") else _place(repo_id, revision, filename)
    if path is None or not speech.jspi():
        return own()
    if os.path.isfile(path):
        return path
    if local_files_only:
        return own()
    from urllib.parse import quote
    import js
    from pyodide.ffi import run_sync
    url = f"https://huggingface.co/{repo_id}/resolve/{revision}/{quote(filename)}"
    try:
        data = run_sync(js.emkayHub.get(url, repo_id.split("/")[-1]))
    except Exception as e:
        print(f"[emkay] {repo_id}/{filename}: not through the browser's cache ({e!r})")
        return own()                 # it says what is wrong the way a plugin expects it
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".part", "wb") as f:
        f.write(data.to_bytes())
    os.replace(path + ".part", path)
    return path


def install():
    global _original
    import huggingface_hub
    if _original is not None:
        return
    _original = huggingface_hub.hf_hub_download
    huggingface_hub.hf_hub_download = hf_hub_download
    for name, module in list(sys.modules.items()):           # imported before this
        if name.startswith("phoonnx") and getattr(module, "hf_hub_download", None) is _original:
            module.hf_hub_download = hf_hub_download
