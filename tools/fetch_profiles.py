#!/usr/bin/env python3
"""Fetch emkay.ai's profiles into web/setups/.

They live in emkay-voice/profiles and are served from emkay.ai/profiles/, where
Emkay reads them when a link asks for one (web/setup.js). What is fetched here is
Emkay's own copy, for when emkay.ai doesn't answer, and for an Emkay on this computer.
The newest ones, not a pinned release: a profile is out without a new Emkay.

Usage: python tools/fetch_profiles.py [dest]
"""
import json
import pathlib
import shutil
import sys

import fetching

OURS = "https://emkay.ai/profiles/"
REPO = pathlib.Path(__file__).resolve().parent.parent


def main():
    dest = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "web/setups"
    index = fetching.read(OURS + "index.json")
    got = {p["id"]: fetching.read(f"{OURS}{p['id']}.json") for p in json.loads(index)["setups"]}
    for blob in got.values():
        json.loads(blob)
    shutil.rmtree(dest, ignore_errors=True)
    dest.mkdir(parents=True)
    (dest / "index.json").write_bytes(index)
    for name, blob in got.items():
        (dest / f"{name}.json").write_bytes(blob)
    print(f"profiles: {len(got)} -> {dest}")


if __name__ == "__main__":
    main()
