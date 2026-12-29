"""Fetch a file for the build, asking again when the server has a bad moment.

GitHub and Hugging Face now and then answer 503 for a while, and one such
answer used to fail a build of more than an hour. Used by the fetch_*.py
scripts here (build_site.py has its own, which also goes through mirrors).
"""
import time
import urllib.error
import urllib.request

WAITS = (5, 15, 30, 60)


def read(url, waits=WAITS):
    """What stands at `url`. A server error (5xx) or no answer: again after
    each of `waits` seconds. Anything else, such as 404, is final."""
    for wait in (*waits, None):
        try:
            with urllib.request.urlopen(url, timeout=60) as answer:
                return answer.read()
        except OSError as e:         # HTTPError, URLError and a timeout are all OSErrors
            code = getattr(e, "code", None)
            if wait is None or (code is not None and code < 500):
                raise
            print(f"  {url}: {e}, again in {wait} s", flush=True)
            time.sleep(wait)
