"""The routing report: do the sentences of Emkay's skills reach the right skill? (#212)

Reads the results tools/probes/routing_browser.mjs wrote, one file per
language, and writes one Markdown report: per skill how many of its rows
reached it in each language, what went elsewhere and to whom, and which
skills have no golden utterances (their examples were used, or nothing).

    python3 tools/routing_report.py RESULTS_DIR > report.md

Exits 0 always; the last line of stderr says "misses=N" for the workflow.
"""
import json
import sys
from collections import defaultdict
from pathlib import Path


def load(folder):
    out = []
    for f in sorted(Path(folder).rglob("routing-*.json")):
        try:
            out.append(json.loads(f.read_text()))
        except ValueError:
            print(f"unreadable: {f}", file=sys.stderr)
    return out


def main(folder):
    runs = load(folder)
    langs = sorted(r["lang"] for r in runs)
    table = defaultdict(dict)          # skill_id -> lang -> (passed, total, source)
    misses = []                        # (skill_id, lang, utterance, status, detail)
    other_intent = []                  # the right skill, another intent than the row names
    package = {}
    for run in runs:
        for s in run.get("skills", []):
            rows = s["rows"]
            passed = sum(r["status"] in ("pass", "intent") for r in rows)
            table[s["skill_id"]][run["lang"]] = (passed, len(rows), s["source"])
            package[s["skill_id"]] = (s.get("package", ""), s.get("version", ""), s.get("repo", ""))
            misses += [(s["skill_id"], run["lang"], r["utterance"], r["status"], r["detail"])
                       for r in rows if r["status"] not in ("pass", "intent", "skipped")]
            other_intent += [(s["skill_id"], run["lang"], r["utterance"], r["detail"])
                             for r in rows if r["status"] == "intent"]

    total = sum(t for per in table.values() for _, t, _ in per.values())
    passed = sum(p for per in table.values() for p, _, _ in per.values())
    print("# Routing of Emkay's skills\n")
    print(f"Every skill a fresh Emkay runs, all loaded together, in {', '.join(langs)}: "
          f"**{passed} of {total}** sentences reached their own skill, **{len(misses)}** did not.\n")
    print("Rows are the skill's golden utterances; where it has none in a language, the "
          "examples of its skill.json (marked *ex*), and – where it has neither (marked –). "
          "Each row is judged by ovos-routing-judge, as in Emkay Blocks and Emkay Code.\n")
    for run in runs:
        if run.get("error"):
            print(f"> ⚠ {run['lang']}: the run stopped: {run['error']}\n")

    print("| skill | " + " | ".join(langs) + " |")
    print("|---|" + "---|" * len(langs))
    for sid in sorted(table):
        cells = []
        for lang in langs:
            p, t, source = table[sid].get(lang, (0, 0, "none"))
            if source == "none" or not t:
                cells.append("–")
            else:
                mark = "" if p == t else " ❌"
                cells.append(f"{p}/{t}{' *ex*' if source == 'examples' else ''}{mark}")
        print(f"| {sid} | " + " | ".join(cells) + " |")

    if misses:
        print("\n## Sentences that went elsewhere\n")
        by_skill = defaultdict(list)
        for m in misses:
            by_skill[m[0]].append(m)
        for sid in sorted(by_skill):
            print(f"**{sid}**\n")
            for _, lang, utt, status, detail in by_skill[sid]:
                print(f"- {lang} \"{utt}\" – {status}: {detail}")
            print()

    if other_intent:
        print("\n## The right skill, another intent\n")
        print("These reached their skill, but not the intent the row names: often a row "
              "whose label is a dialog, not an intent. Worth a look, not a miss.\n")
        for sid, lang, utt, detail in other_intent:
            print(f"- {sid} {lang} \"{utt}\": {detail}")

    without = sorted(sid for sid, per in table.items() if all(src != "golden" for _, _, src in per.values()))
    if without:
        print("\n## No golden utterances in any language\n")
        for sid in without:
            pkg, version, repo = package[sid]
            print(f"- {sid} ({pkg} {version}){' – ' + repo if repo else ''}")
    print(f"misses={len(misses)}", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
