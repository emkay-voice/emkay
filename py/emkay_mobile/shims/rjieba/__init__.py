"""Stand-in for rjieba (Chinese word segmentation in Rust, no WebAssembly build).

phoonnx asks for it, but only its Chinese voices use it. They are told so
here, when they call it; every other language never does."""


def _missing(*args, **kwargs):
    raise RuntimeError("rjieba has no WebAssembly build, so Chinese can't be split into words here")


cut = cut_all = cut_for_search = tag = tokenize = _missing
