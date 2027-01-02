"""OpenVoiceOS' ovos-stt-plugin-onnx-asr in the browser (#492).

The plugin runs as it is, on the stand-in for onnxruntime (shims/onnxruntime).
Two things are Emkay's:

* which model: the plugin's own choice is for a computer (Parakeet 0.6b, over
  600 MB) and isn't the best one for Danish, so MODELS names one that fits a
  browser for each language we have tried. A language without one is heard by
  Whisper meanwhile. A model named in the settings (`model`, `lang2model`) is
  used as it is, and is fetched the plugin's own way.
* how it is fetched: in the speech worker, into the browser's cache (web/hub.js),
  with its progress shown. The plugin finds the files where it keeps its
  models, and they are taken away again once the model is open: they would
  only take up the phone's memory a second time.
"""
import copy
import os

PLUGIN = "ovos-stt-plugin-onnx-asr"
#: not ~/.local: that is read into memory at every start
MODEL_DIR = os.path.expanduser("~/.cache/emkay-onnx-asr")

#: language -> repo, commit, files and how they are quantized
MODELS = {
    # NVIDIA's Parakeet 110M, Danish: 11 % wrong words on FLEURS (Røst without
    # a language model: 21 %), 135 MB. NVIDIA Open Model License
    "da": {"repo": "OpenVoiceOS/nvidia-parakeet-rnnt-110m-da-dk-onnx",
           "revision": "0eaba5c595936e27d4990e17582c419b3bd78de6",
           "quantization": "int8",
           "files": ("config.json", "vocab.txt", "decoder_joint-model.int8.onnx", "encoder-model.int8.onnx")},
}


def _base(lang):
    return (lang or "en").split("-")[0].lower()


def chosen_by_user(cfg, lang) -> bool:
    """The settings name a model for this language themselves."""
    own = (cfg.get("stt") or {}).get(PLUGIN) or {}
    named = {str(k).replace("_", "-").lower() for k in (own.get("lang2model") or {})}
    return bool(own.get("model")) or bool(named & {(lang or "").lower(), _base(lang)})


def model_for(lang):
    return MODELS.get(_base(lang))


def serves(cfg, lang) -> bool:
    """Can the plugin hear this language here?"""
    return chosen_by_user(cfg, lang) or model_for(lang) is not None


def _urls(model):
    return [f"https://huggingface.co/{model['repo']}/resolve/{model['revision']}/{f}" for f in model["files"]]


def _name(model):
    return model["repo"].split("/")[-1]


def ready(model):
    """A promise: is the model in the browser's cache? Else its download is started, or goes on."""
    import js
    from pyodide.ffi import to_js
    return js.emkayHub.ready(to_js(_urls(model)), _name(model))


def _directory(model):
    return os.path.join(MODEL_DIR, model["repo"].replace("/", "--"))     # as the plugin names it


def _lay_out(model):
    """The model's files, from the browser's cache, where the plugin looks for them."""
    import js
    from pyodide.ffi import run_sync
    where = _directory(model)
    os.makedirs(where, exist_ok=True)
    for name, url in zip(model["files"], _urls(model)):
        data = run_sync(js.emkayHub.get(url, _name(model), "stt"))
        with open(os.path.join(where, name), "wb") as f:
            f.write(data.to_bytes())


def _take_away(model):
    for name in model["files"]:
        try:
            os.remove(os.path.join(_directory(model), name))
        except OSError:
            pass


def create(cfg):
    """The plugin, with the model for OVOS' language open."""
    from ovos_plugin_manager.stt import OVOSSTTFactory
    lang = cfg.get("lang", "en-US")
    model = None if chosen_by_user(cfg, lang) else model_for(lang)
    if model is None:
        return OVOSSTTFactory.create(cfg)
    cfg = copy.deepcopy(dict(cfg))
    own = cfg.setdefault("stt", {}).setdefault(PLUGIN, {})
    own["model_dir"] = MODEL_DIR
    own["quantization"] = model["quantization"]
    own["model"] = model["repo"]
    _lay_out(model)
    try:
        return OVOSSTTFactory.create(cfg)
    finally:
        _take_away(model)
