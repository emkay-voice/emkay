"""Emkay as a satellite: does it start, and answer, when it thinks in the house?

Everything else in tools/probes starts an Emkay that thinks for itself. One
that thinks in the house (web/brains/hivemind-brain.js) takes another way
through the start, and nothing ran it: a missing import there left every such
Emkay on "Loading…" for four days (#456).

So this starts a small house of its own – a real hivemind-core and
messagebus in a venv, and hivemind_responder.py for the skills – pairs a
new Emkay with it and runs hivemind_browser.mjs: start, a typed question,
the answer from the house said aloud.

  CHROME=/path/to/chrome python3 tools/probes/satellite.py [LOG_DIR]

It serves build/site (or EMKAY_SITE) itself, on a port of its own. The logs
go to LOG_DIR (default build/probe-logs). HOUSE_VENV keeps the venv for the
next run.
"""
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
SITE_PORT, HIVE_PORT, BUS_PORT = 8080, 5678, 8181

#: the lines hivemind_browser.mjs must log, and what each one shows
EXPECT = [
    (r"boot: ", "it gets past Loading"),
    (r"started; wake word", "it starts when tapped"),
    (r'said: \["You said what time is it', "the house's answer is said"),
    (r"\] played", "to the end"),
    (r'places: \["Where should Emkay listen\?: .*Here on the device.*","Where should Emkay speak\?: .*Here on the device',
     "where it listens and speaks is chosen on the privacy page"),
]
#: and what it must not
REFUSE = [(r"EXCEPTION .*", "an error on the page"), (r"FAILED: .*", "the probe gave up")]


def wait_port(port, seconds, proc, what):
    for _ in range(seconds * 5):
        if proc.poll() is not None:
            sys.exit(f"{what} stopped by itself (exit code {proc.returncode})")
        with socket.socket() as s:
            s.settimeout(1)
            if s.connect_ex(("127.0.0.1", port)) == 0:
                return
        time.sleep(0.2)
    sys.exit(f"{what} did not start")


def port_in_use(port):
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) == 0


def main():
    if not os.environ.get("CHROME"):
        sys.exit("set CHROME to a Chromium or Chrome binary")
    for port in (SITE_PORT, HIVE_PORT, BUS_PORT):
        if port_in_use(port):       # an OVOS on this machine: don't talk to that one
            sys.exit(f"port {port} is in use here already")
    logs = Path(sys.argv[1] if len(sys.argv) > 1 else REPO / "build/probe-logs").resolve()
    logs.mkdir(parents=True, exist_ok=True)

    home = Path(tempfile.mkdtemp(prefix="emkay-house-"))
    venv = Path(os.environ.get("HOUSE_VENV") or home / "venv")
    if not (venv / "bin/hivemind-core").exists():
        subprocess.run([sys.executable, "-m", "venv", str(venv)], check=True)
        subprocess.run([str(venv / "bin/pip"), "install", "-q", "-r", str(HERE / "house-requirements.txt")], check=True)

    # a house with nobody else's settings in it
    env = {**os.environ, "HOME": str(home), "XDG_CONFIG_HOME": str(home / "config"),
           "XDG_DATA_HOME": str(home / "data"), "XDG_CACHE_HOME": str(home / "cache"),
           "XDG_STATE_HOME": str(home / "state")}
    key, password = secrets.token_hex(16), secrets.token_urlsafe(24)
    running = []

    def run(name, *cmd, env=env):
        proc = subprocess.Popen([str(c) for c in cmd], env=env, stdout=open(logs / f"satellite-{name}.log", "w"),
                                stderr=subprocess.STDOUT, start_new_session=True)
        running.append(proc)
        return proc

    try:
        wait_port(BUS_PORT, 30, run("bus", venv / "bin/ovos-messagebus"), "ovos-messagebus")
        subprocess.run([str(venv / "bin/hivemind-core"), "add-client", "--name", "probe", "--access-key", key,
                        "--password", password, "--allow", "recognizer_loop:utterance"],
                       env=env, check=True, stdout=subprocess.DEVNULL)
        run("skills", venv / "bin/python", HERE / "hivemind_responder.py")
        wait_port(HIVE_PORT, 60, run("house", venv / "bin/hivemind-core", "listen"), "hivemind-core")
        wait_port(SITE_PORT, 10, run("site", sys.executable, REPO / "tools/serve.py", env=os.environ), "the site")

        # one more try from a clean profile, as ci.py does: a slow moment on a
        # shared runner is not a fault, and a real one fails twice
        for attempt in (1, 2):
            shutil.rmtree("/tmp/emkay-chrome-hivemind", ignore_errors=True)
            log = logs / f"satellite{'' if attempt == 1 else '-retry'}.log"
            proc = subprocess.Popen(["node", str(HERE / "hivemind_browser.mjs"), f"http://127.0.0.1:{SITE_PORT}/",
                                     str(log.with_suffix(".png"))], cwd=REPO, start_new_session=True,
                                    env={**os.environ, "HM_KEY": key, "HM_PASSWORD": password},
                                    stdout=open(log, "w"), stderr=subprocess.STDOUT)
            running.append(proc)
            try:
                proc.wait(timeout=420)
            except subprocess.TimeoutExpired:
                pass
            stop(proc)
            text = log.read_text(errors="replace")
            wrong = [f"missing: {why} ({line})" for line, why in EXPECT if not re.search(line, text)]
            wrong += [f"{why}: {m[0][:200]}" for line, why in REFUSE if (m := re.search(line, text))]
            print(f"{'FAIL' if wrong else 'ok  '} Emkay as a satellite{' (retry)' if attempt == 2 else ''}")
            for w in wrong:
                print(f"     {w}")
            if not wrong:
                return
        sys.exit(f"an Emkay that thinks in the house doesn't work; logs in {logs}")
    finally:
        for proc in running:
            stop(proc)
        shutil.rmtree(home, ignore_errors=True)


def stop(proc):
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    proc.wait()


if __name__ == "__main__":
    main()
