#!/usr/bin/env python3
"""Fetch ovos-bus-names' JavaScript into web/vendor/.

ovos-bus-names (emkay-voice/ovos-bus-names, Apache-2.0) hears an OpenVoiceOS
bus message under both its names – the Mycroft-era one and the new ovos.* one –
once. The page takes what its brains send it through it (app.js oneName,
brains/hivemind-brain.js), so a house or an OVOS on any release channel looks
the same. Emkay takes a pinned release, checks its sha256 and serves it itself.

Usage: python tools/fetch_bus_names.py [dest]
"""
import hashlib
import pathlib
import sys
import time
import urllib.error
import urllib.request

RELEASE = "v0.1.0a1"
SHA256 = "ca0bded8cc2c38ceb6f815f6e4c6b469248d529e7c774f526c1b73c47b355b3c"
URL = f"https://raw.githubusercontent.com/emkay-voice/ovos-bus-names/{RELEASE}/js/ovos-bus-names.mjs"
REPO = pathlib.Path(__file__).resolve().parent.parent


def fetch(url, waits=(5, 15, 30, 60)):
    """What stands at `url`. GitHub now and then answers 503 for a while."""
    for wait in (*waits, None):
        try:
            with urllib.request.urlopen(url, timeout=60) as answer:
                return answer.read()
        except urllib.error.HTTPError as e:
            if e.code < 500 or wait is None:
                raise
            print(f"bus-names: {e}, again in {wait} s")
            time.sleep(wait)


def main():
    dest = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "web/vendor/ovos-bus-names.mjs"
    if dest.is_file() and hashlib.sha256(dest.read_bytes()).hexdigest() == SHA256:
        print(f"bus-names: {RELEASE} already in {dest}")
        return
    blob = fetch(URL)
    got = hashlib.sha256(blob).hexdigest()
    if got != SHA256:
        sys.exit(f"bus-names: {URL} has sha256 {got}, expected {SHA256}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(blob)
    print(f"bus-names: {RELEASE} -> {dest}")


if __name__ == "__main__":
    main()
