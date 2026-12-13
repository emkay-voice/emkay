"""`pip install git+https://github.com/...@<ref>` replaces what is installed
when it is another commit, even with the same version (#323), outside the
browser.

  python3 tools/probes/pip_git.py
"""
import importlib
import io
import json
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "py"))

from emkay_mobile import github, pip   # noqa: E402

site = tempfile.mkdtemp()
pip.USER_SITE = site
sys.path.insert(0, site)


def wheel(commit):
    """emkay-probe 0.1.0a1, as github.py builds it: direct_url.json with the commit."""
    info = "emkay_probe-0.1.0a1.dist-info"
    files = {
        "emkay_probe.py": f"COMMIT = {commit!r}\n",
        f"{info}/METADATA": "Metadata-Version: 2.1\nName: emkay-probe\nVersion: 0.1.0a1\n",
        f"{info}/direct_url.json": json.dumps({"url": "https://github.com/emkay-voice/emkay-probe",
                                               "vcs_info": {"vcs": "git", "commit_id": commit}}),
    }
    files[f"{info}/RECORD"] = "".join(f"{name},,\n" for name in files) + f"{info}/RECORD,,\n"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return buf.getvalue()


def install(commit):
    github.wheel_for = lambda spec, log: ("emkay-probe", "0.1.0a1", "emkay_probe-0.1.0a1-py3-none-any.whl",
                                          wheel(commit))
    out = []
    pip._install_github(f"git+https://github.com/emkay-voice/emkay-probe@{commit}", {}, {}, out.append, set())
    importlib.invalidate_caches()
    return out


install("aaaaaaa")
assert (Path(site) / "emkay_probe.py").read_text() == "COMMIT = 'aaaaaaa'\n"

# the same commit again: nothing to do
out = install("aaaaaaa")
assert out and out[0].startswith("Requirement already satisfied"), out

# another commit with the same version: it replaces the one installed (#323)
out = install("bbbbbbb")
assert out[-1] == "Successfully installed emkay-probe-0.1.0a1", out
assert (Path(site) / "emkay_probe.py").read_text() == "COMMIT = 'bbbbbbb'\n"
assert pip._commit_of(importlib.metadata.distribution("emkay-probe")) == "bbbbbbb"
assert len([d for d in importlib.metadata.distributions(path=[site])]) == 1, "one copy, not two"
print("pip_git: ok")
