"""The exact versions a build used, as a pip requirements file (#211).

Emkay builds from OVOS' alpha channel, so a new alpha of any package can
break it overnight. Every build writes down what it was built from - one
`name==version` line per wheel in its wheelhouse - and the file goes with
the build (emkay-lock.txt next to emkay-site.json) and with every release.

When tonight's alphas break something, the site can be built from the last
good set while it is fixed or reported upstream:

    gh release download v0.1.0 -p emkay-lock.txt -O held-versions.txt
    git add held-versions.txt && git commit -m "Hold the versions of 0.1.0"

While held-versions.txt is there, every build (pages.yml) uses exactly
those versions instead of the newest alphas. Removing it lets the alphas in
again.

Usage: python3 tools/lock_file.py WHEELHOUSE > emkay-lock.txt
"""
import sys
from pathlib import Path


def lines(wheel_dir):
    """name==version for every wheel, sorted by name (the wheel file name's
    own spelling, which pip accepts)."""
    out = {}
    for whl in Path(wheel_dir).glob("*.whl"):
        name, version = whl.name.split("-")[:2]
        out[name.lower()] = f"{name}=={version}"
    return [out[k] for k in sorted(out)]


def main(wheel_dir):
    found = lines(wheel_dir)
    if not found:
        sys.exit(f"no wheels in {wheel_dir}")
    print("# The exact versions this Emkay build was made from (tools/lock_file.py, #211).")
    print("# Copy it to held-versions.txt to build with exactly these.")
    print("\n".join(found))


if __name__ == "__main__":
    main(sys.argv[1])
