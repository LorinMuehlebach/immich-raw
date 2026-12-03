"""How much people would like a photo: TOPIQ's aesthetic model (pyiqa's topiq_iaa_res50).

Trained on AVA (photos rated 1-10 by photographers), it gives the mean rating it expects. The
network runs as ONNX (exported in the Docker build by scripts/export_topiq.py). It is only asked
about the shots that passed every check (ranking.py), and only picks among them.
"""

from __future__ import annotations

from pathlib import Path
from typing import Protocol

import numpy as np

MODEL_FILE = "topiq_iaa.onnx"
# What a cached score was measured with (store.aesthetic): the weights, and how the photo is fed in.
MODEL_ID = "topiq_iaa_res50-3cd62bb3/1"
SHORT_SIDE = 384  # pyiqa's test_img_size for topiq_iaa_res50
MULTIPLE = 32  # the export needs both sides a multiple of the ResNet's stride (export_topiq.py)


class AestheticScorer(Protocol):
    def score(self, rgb: np.ndarray) -> float:
        """AVA mean rating, 1-10."""
        ...


def resize_weights(n_in: int, n_out: int) -> np.ndarray:
    """(n_out, n_in) weights of an antialiased bilinear resize along one axis: a triangle filter
    widened by the scale when shrinking, as in torchvision's resize(antialias=True) and PIL. The
    model is sensitive to it: OpenCV's area resize keeps photos crisper and scores them up to 0.3
    higher than pyiqa does."""
    scale = n_in / n_out
    support = max(scale, 1.0)
    centres = (np.arange(n_out) + 0.5) * scale
    x = np.arange(n_in) + 0.5
    w = np.clip(1.0 - np.abs(x[None, :] - centres[:, None]) / support, 0.0, None)
    return (w / w.sum(axis=1, keepdims=True)).astype(np.float32)


def topiq_input(rgb: np.ndarray) -> np.ndarray:
    """Shorter side to 384 like pyiqa, the longer one rounded to a multiple of 32 (at most 16 px
    off the aspect ratio); RGB in [0, 1], NCHW float32."""
    h, w = rgb.shape[:2]
    scale = SHORT_SIDE / min(h, w)
    out_w, out_h = (max(MULTIPLE, round(side * scale / MULTIPLE) * MULTIPLE) for side in (w, h))
    if w <= h:
        out_w = SHORT_SIDE
    else:
        out_h = SHORT_SIDE
    img = rgb.astype(np.float32) / 255.0
    wy, wx = resize_weights(h, out_h), resize_weights(w, out_w)
    out = np.einsum("oh,hwc,pw->cop", wy, img, wx, optimize=True)
    return np.ascontiguousarray(out[None], dtype=np.float32)


class TopiqScorer:
    def __init__(self, model_path: Path, threads: int = 2):
        import onnxruntime as ort

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads
        opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(model_path), opts, providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name

    def score(self, rgb: np.ndarray) -> float:
        return float(self.session.run(None, {self.input_name: topiq_input(rgb)})[0][0])
