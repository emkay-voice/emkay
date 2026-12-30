"""m2v's prototypes in a quarter of the memory.

M2V_LOW (boot.py) compares a sentence with every sentence of every skill:
55,000 in English, each 512 numbers of four bytes. That is over 100 MB, too
much for a small phone. Here a number is one byte, with one scale for each
sentence. A score moves by less than a hundredth.

The store keeps what each skill registered as a piece of its own until
something asks for all of it in one array. That array would be the big one
again, so the pieces stay pieces; scores() and the removal of a skill work on
them as they are. Meant for ovos-m2v-pipeline itself.
"""
import numpy as np


class Small:
    """Unit vectors, a row each, as int8. Looks enough like the float32 array
    for PrototypeIntentStore: its size, `@` a sentence, and back again."""

    def __init__(self, rows, best_only=False):
        rows = np.asarray(rows, dtype=np.float32)
        top = np.abs(rows).max(axis=1) if rows.size else np.zeros(len(rows), np.float32)
        self.scale = np.where(top > 0, top / 127, 1).astype(np.float32)
        self.rows = np.rint(rows / self.scale[:, None]).astype(np.int8)
        self.shape, self.dtype = rows.shape, rows.dtype
        self.best_only = best_only

    def __len__(self):
        return len(self.rows)

    def __array__(self, dtype=None, copy=None):
        return (self.rows * self.scale[:, None]).astype(dtype or self.dtype)

    def __matmul__(self, sentence):
        alike = (self.rows.astype(np.float32) @ sentence) * self.scale
        # a piece is one intent's. Where only its best counts, one number is
        # enough, and m2v doesn't go through thousands in Python
        return alike.max(keepdims=True) if self.best_only and len(alike) else alike


def install():
    """Into ovos-m2v-pipeline's store. Safe to call more than once; nothing
    happens without the pipeline."""
    try:
        from ovos_m2v_pipeline.store import PrototypeIntentStore as Store
        from ovos_m2v_pipeline.strategies import PrototypeStrategy
    except ImportError:
        return
    plain = Store._add_anchors
    if getattr(plain, "_small", False):
        return

    def _add_anchors(self, label, anchors):
        return plain(self, label, Small(anchors, self.strategy is PrototypeStrategy.MAX_OVER_ALL))

    _add_anchors._small = True
    Store._add_anchors = _add_anchors
    Store._consolidate = lambda self: None
