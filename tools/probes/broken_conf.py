"""A broken user mycroft.conf is kept, not overwritten (#307), outside the browser.

  python3 tools/probes/broken_conf.py
"""
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "py"))

from emkay_mobile import boot   # noqa: E402

tmp = tempfile.mkdtemp()
boot.CONF_PATH = os.path.join(tmp, "mycroft.conf")
broken = '{\n  "lang": "da-dk"\n  "my_own": {"thing": 1}\n}\n'
Path(boot.CONF_PATH).write_text(broken)

conf = boot.write_user_config({"listener": {"wake_word": "hey_emkay"}})
kept = boot.CONF_PATH + ".broken"
assert Path(kept).read_text() == broken, "the broken file is kept"
assert boot.broken_kept == kept
assert conf == {"listener": {"wake_word": "hey_emkay"}}

# the same broken text once more: no second copy
Path(boot.CONF_PATH).write_text(broken)
boot.write_user_config({"lang": "en-us"})
assert sorted(os.listdir(tmp)) == ["mycroft.conf", "mycroft.conf.broken"], os.listdir(tmp)

# another broken text: kept with a time stamp, the first stays
Path(boot.CONF_PATH).write_text("{oops")
boot.read_user_config()
assert len(os.listdir(tmp)) == 3 and Path(kept).read_text() == broken

# // comments are fine, as OpenVoiceOS reads mycroft.conf
Path(boot.CONF_PATH).write_text('// mine\n{"lang": "da-dk"}\n')
assert boot.read_user_config() == {"lang": "da-dk"}
print("broken_conf: ok")
