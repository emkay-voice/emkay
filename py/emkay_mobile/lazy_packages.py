"""Pyodide packages fetched the first time they are imported.

A few of Pyodide's own packages are put on the site but not loaded at boot
(tools/build_site.py PYODIDE_LAZY): only a skill that needs one pays for it.
`import PIL` in the photo frame then fetches Pillow from the site and goes on
(ovos-skill-photo-frame#2) – where this call stack can wait for it (JSPI,
browser.can_wait). Where it can't (while Emkay starts, or a browser without
JSPI) the import fails as before, and the skill does without.
"""
import importlib
import importlib.abc
import importlib.machinery
import sys

#: top-level module -> the Pyodide package that brings it
LAZY = {"PIL": "Pillow"}

_loaded = set()


class _FetchWhenImported(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path=None, target=None):
        package = LAZY.get(name)
        if package is None or package in _loaded or path is not None:
            return None
        from .browser import can_wait
        if not can_wait():
            return None                  # not now: the import fails as it would have
        try:
            import pyodide_js
            from pyodide.ffi import run_sync
            run_sync(pyodide_js.loadPackage(package))
        except Exception as e:  # offline, not on the site: the skill does without
            print(f"[emkay] could not fetch {package}: {e!r}")
            return None
        _loaded.add(package)
        importlib.invalidate_caches()
        # last on sys.meta_path, so the ordinary finder has already said no:
        # ask it again now that the package is there
        from importlib.machinery import PathFinder
        return PathFinder.find_spec(name, path, target)


def install():
    if sys.platform == "emscripten" and not any(isinstance(f, _FetchWhenImported) for f in sys.meta_path):
        sys.meta_path.append(_FetchWhenImported())
