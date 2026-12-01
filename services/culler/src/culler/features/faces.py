"""Face detection (YuNet, bundled with OpenCV) and the choice of which faces matter."""

from __future__ import annotations

import math
from pathlib import Path

import cv2
import numpy as np

from culler.config import EyesConfig
from culler.models import FaceInfo

# YuNet looks at a copy with at most this many pixels on the long side: its time grows with the
# pixels (on an Intel N150, 330 ms for a 2160 px preview, 117 ms at 1280). Faces smaller than
# min_face_px are dropped anyway; the copy never makes those that count smaller than MIN_DETECT_PX,
# which YuNet still finds well. Boxes and landmarks are given back in the photo's own pixels, so
# eyes and smiles are still measured on the full preview.
DETECT_EDGE = 1280
MIN_DETECT_PX = 20


def detect_scale(h: int, w: int, min_face_px: int) -> float:
    """How much smaller the copy YuNet looks at is (1: the photo itself)."""
    return min(1.0, max(DETECT_EDGE / max(h, w), MIN_DETECT_PX / max(1, min_face_px)))


class FaceDetector:
    def __init__(self, model_path: Path, score: float = 0.7, min_face_px: int = 40):
        self._det = cv2.FaceDetectorYN.create(str(model_path), "", (320, 320), score, 0.3, 50)
        self.min_face_px = min_face_px

    def detect(self, rgb: np.ndarray) -> list[FaceInfo]:
        h, w = rgb.shape[:2]
        img = rgb
        if (scale := detect_scale(h, w, self.min_face_px)) < 1:
            img = cv2.resize(rgb, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)
        sh, sw = img.shape[:2]
        fx, fy = w / sw, h / sh
        self._det.setInputSize((sw, sh))
        _, faces = self._det.detect(cv2.cvtColor(img, cv2.COLOR_RGB2BGR))
        if faces is None:
            return []
        out = []
        for f in faces:
            pts = tuple((float(f[4 + 2 * i]) * fx, float(f[5 + 2 * i]) * fy) for i in range(5))
            box = (float(f[0]) * fx, float(f[1]) * fy, float(f[2]) * fx, float(f[3]) * fy)
            out.append(FaceInfo(box=box, score=float(f[14]), landmarks=pts))
        return out


def yaw_proxy(face: FaceInfo) -> float | None:
    """(nose to right eye - nose to left eye) / eye distance: 0 = facing the camera."""
    if len(face.landmarks) < 3:
        return None
    (rx, ry), (lx, ly), (nx, ny) = face.landmarks[:3]
    eyes = math.hypot(rx - lx, ry - ly)
    if eyes < 1:
        return None
    return (math.hypot(nx - rx, ny - ry) - math.hypot(nx - lx, ny - ly)) / eyes


def relevant_faces(faces: list[FaceInfo], cfg: EyesConfig) -> list[FaceInfo]:
    """Faces big enough, close to the main subject's size, and roughly facing the camera."""
    big = [f for f in faces if f.score >= cfg.detector_score and min(f.box[2], f.box[3]) >= cfg.min_face_px]
    if not big:
        return []
    largest = max(f.box[2] * f.box[3] for f in big)
    out = []
    for f in big:
        if f.box[2] * f.box[3] < cfg.min_face_area_ratio * largest:
            continue
        yp = yaw_proxy(f)
        if yp is not None and abs(yp) > cfg.max_yaw_proxy:
            continue
        out.append(f)
    return out
