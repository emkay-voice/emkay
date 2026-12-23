"""Fetch the m2v intent models the site ships, one folder per language.

ovos-m2v-pipeline loads OpenVoiceOS/ovos-m2v-intents-multilingual (int8,
141 MB) for every language unless its documented "models" map says
otherwise. A phone gets one small folder per language instead, chosen from
what OpenVoiceOS publishes:

  en  OpenVoiceOS/ovos-m2v-intents-en, int8   (the English model mycroft.conf
                                               suggests)
  xx  OpenVoiceOS/ovos-m2v-intents-multilingual, folder xx  (per-language
                                               copies of the default model)

The multilingual model is trained on French and Italian too, but there is no
folder for them. So for a language in CUT the folder is made here, the way
OpenVoiceOS makes its own: the int8 copy with its vocabulary cut to the
language – the tokens of its most common words, and of the sentences in the
skills' own locale/ folders, read from the wheels in ./wheelhouse. Nothing is
retrained, and a sentence gets the same answer as from the whole model.

Any other language without a model is skipped (boot.py then leaves the m2v
pipeline out while OVOS runs in it).

Usage: python3 tools/fetch_m2v_models.py OUT_DIR lang [lang ...]
"""
import json
import os
import shutil
import sys
import zipfile
from pathlib import Path

from huggingface_hub import snapshot_download

MULTI = "OpenVoiceOS/ovos-m2v-intents-multilingual"
CHOICES = {"en": ("OpenVoiceOS/ovos-m2v-intents-en", "int8")}
#: languages the multilingual model knows but has no folder for
CUT = ("fr", "it")
COMMON_WORDS = 50000
FILES = ["config.json", "head.safetensors", "labels.json", "model.safetensors",
         "modules.json", "tokenizer.json"]


def skill_sentences(lang: str) -> list:
    """What the skills in the wheelhouse listen for in this language."""
    lines = []
    for wheel in sorted(Path(os.environ.get("EMKAY_WHEELHOUSE", "wheelhouse")).glob("*.whl")):
        with zipfile.ZipFile(wheel) as z:
            for name in z.namelist():
                folder = name.lower().partition("/locale/")[2].split("/")[0]
                if folder.split("-")[0] == lang and name.endswith((".intent", ".voc", ".entity")):
                    lines += z.read(name).decode("utf-8", "replace").splitlines()
    return [ln for ln in lines if ln.strip()]


def cut(full: Path, dst: Path, lang: str) -> int:
    """The whole model in ``full`` with only the tokens ``lang`` uses. -> how many."""
    from safetensors.numpy import load_file, save_file
    from tokenizers import Tokenizer
    from wordfreq import top_n_list
    tokenizer = Tokenizer.from_file(str(full / "tokenizer.json"))
    table = json.loads((full / "tokenizer.json").read_text(encoding="utf-8"))
    vocab = table["model"]["vocab"]          # [[token, score], …], a token's id is its place
    sentences = skill_sentences(lang)
    print(f"{lang}: {len(sentences)} of the skills' own lines")
    # [PAD] and [UNK], and the single letters, so no word is without a token
    keep = {0, 1} | {i for i, (t, _) in enumerate(vocab) if len(t) == 1 and t.isprintable() and ord(t) < 0x250}
    for texts in (sentences, [s.lower() for s in sentences], top_n_list(lang, COMMON_WORDS)):
        for encoded in tokenizer.encode_batch(texts, add_special_tokens=False):
            keep.update(encoded.ids)
    ids = sorted(keep)
    table["model"]["vocab"] = [vocab[i] for i in ids]
    (dst / "tokenizer.json").write_text(json.dumps(table, ensure_ascii=False), encoding="utf-8")
    tensors = load_file(full / "model.safetensors")
    save_file({name: t[ids] if t.shape[0] == len(vocab) else t for name, t in tensors.items()},
              dst / "model.safetensors")
    for f in FILES:
        if f not in ("tokenizer.json", "model.safetensors") and (full / f).exists():
            shutil.copy(full / f, dst / f)
    return len(ids)


def fetch(lang, out: Path):
    primary = lang.split("-")[0].lower()
    repo, folder = CHOICES.get(primary, (MULTI, primary))
    snap = Path(snapshot_download(repo, allow_patterns=[f"{folder}/{f}" for f in FILES]))
    src = snap / folder
    has_own = (src / "model.safetensors").exists()
    if not has_own and primary not in CUT:
        # the site then ships none, and boot._m2v_without_model leaves the
        # m2v pipeline out for it
        print(f"{lang}: {repo} has no {folder}/ model - skipped")
        return
    dst = out / primary
    shutil.rmtree(dst, ignore_errors=True)
    dst.mkdir(parents=True)
    if has_own:
        for f in FILES:
            if (src / f).exists():
                shutil.copy(src / f, dst / f)
        (dst / "SOURCE").write_text(f"{repo} {folder}\n")
    else:
        full = Path(snapshot_download(repo, allow_patterns=[f"int8/{f}" for f in FILES])) / "int8"
        n = cut(full, dst, primary)
        folder = f"int8, cut to {n} tokens"
        (dst / "SOURCE").write_text(f"{repo} int8 cut to {primary}\n")
    mb = sum(p.stat().st_size for p in dst.iterdir()) / 1e6
    print(f"{lang}: {repo}/{folder} -> {dst} ({mb:.1f} MB)")


if __name__ == "__main__":
    out = Path(sys.argv[1])
    for lang in sys.argv[2:]:
        fetch(lang, out)
