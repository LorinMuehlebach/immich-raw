"""Step 0 of the marks (docs/feature-requests.md, Culling): what the measurements say about photos
made too dark, too bright or blurred in steps, and about plain scenes that must not count as
unsharp. Runs the culler's own measurements on the sample RAWs.

    uv run python scripts/calibrate_marks.py <folder with RAW files> [out.json]

For each RAW: Immich-like preview (LibRaw's automatic brightness, sRGB, 1440 px JPEG) and the
linear RAW data (as raw_exposure.py decodes it). Darker and brighter versions scale the linear
data, add the sensor's read noise and quantise to 14 bits; blurred versions blur the preview.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np
import rawpy

from culler.features.exposure import ANALYSIS_EDGE, exposure_from_linear, measure_exposure
from culler.features.image import fit_long_edge
from culler.features.raw_exposure import BLACK, CLIP
from culler.features.sharpness import measure_sharpness_parts

PREVIEW_EDGE = 1440
READ_NOISE = 2.0**-12  # of the white level: a typical 14-bit sensor at base ISO
rng = np.random.default_rng(7)


def jpeg_roundtrip(rgb8: np.ndarray) -> np.ndarray:
    ok, buf = cv2.imencode(".jpg", cv2.cvtColor(rgb8, cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 90])
    assert ok
    return cv2.cvtColor(cv2.imdecode(buf, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)


def encode_srgb(lin: np.ndarray) -> np.ndarray:
    lin = np.clip(lin, 0, 1)
    s = np.where(lin <= 0.0031308, 12.92 * lin, 1.055 * np.power(lin, 1 / 2.4) - 0.055)
    return np.round(s * 255).astype(np.uint8)


def raw_stats(lin: np.ndarray) -> dict:
    """As measure_raw_exposure, on linear data already at analysis size."""
    peak = lin.max(axis=2)
    e = exposure_from_linear(
        lin, peak >= CLIP, peak <= BLACK, float((peak >= CLIP).mean()), float((peak <= BLACK).mean()), None, None, 1.0
    ).photo
    return {"high": e.high, "low": e.low, "clipHi": e.clip_hi, "clipLo": e.clip_lo, "key": e.key}


def preview_stats(rgb8: np.ndarray) -> dict:
    e = measure_exposure(rgb8).photo
    s = measure_sharpness_parts(rgb8)
    return {
        "high": e.high,
        "low": e.low,
        "clipHi": e.clip_hi,
        "clipLo": e.clip_lo,
        "key": e.key,
        "fine": s.photo,
        "coarse": s.coarse,
    }


def sensor(lin: np.ndarray, ev: float) -> np.ndarray:
    """The linear data `ev` stops brighter or darker, as the sensor would have recorded it."""
    x = lin * 2.0**ev + rng.normal(0, READ_NOISE, lin.shape).astype(np.float32)
    return np.clip(np.round(np.clip(x, 0, 1) * 16383) / 16383, 0, 1).astype(np.float32)


def auto_bright(lin: np.ndarray) -> np.ndarray:
    """LibRaw's automatic brightness, roughly: the 99th percentile goes to white."""
    p = float(np.percentile(lin.max(axis=2), 99))
    return lin / max(p, 1e-6)


def motion(rgb8: np.ndarray, length: int) -> np.ndarray:
    k = np.zeros((length, length), np.float32)
    k[length // 2, :] = 1 / length
    return cv2.filter2D(rgb8, -1, k)


def plain_scenes() -> dict[str, np.ndarray]:
    h, w = 960, PREVIEW_EDGE
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    sky = (np.array([0.18, 0.32, 0.62]) * (1 - 0.5 * y) + np.array([0.6, 0.7, 0.8]) * 0.5 * y) * np.ones((h, w, 3))
    wall = np.full((h, w, 3), 0.35, np.float32) + rng.normal(0, 0.01, (h, w, 3))
    fog = cv2.GaussianBlur(
        np.full((h, w, 3), 0.5, np.float32) + rng.normal(0, 0.15, (h, w, 3)).astype(np.float32), (0, 0), 25
    )
    out = {}
    for name, lin in {"sky": sky, "wall": wall, "fog": fog}.items():
        out[name] = jpeg_roundtrip(encode_srgb(np.asarray(lin, np.float32) + rng.normal(0, 0.004, (h, w, 3))))
    return out


def main() -> None:
    folder = Path(sys.argv[1])
    rows = []
    for path in sorted(p for p in folder.iterdir() if p.is_file()):
        with rawpy.imread(str(path)) as raw:
            lin16 = raw.postprocess(
                half_size=True,
                no_auto_bright=True,
                use_camera_wb=True,
                output_bps=16,
                gamma=(1, 1),
                output_color=rawpy.ColorSpace.sRGB,
            )
        lin = fit_long_edge(lin16.astype(np.float32) / 65535, PREVIEW_EDGE)
        small = fit_long_edge(lin, ANALYSIS_EDGE)
        name = path.stem
        for ev in (0, -2, -4, -6, -8, -10, -12, 2, 4, 6):
            s = sensor(small, ev)
            prev = jpeg_roundtrip(encode_srgb(auto_bright(sensor(lin, ev))))
            jpeg = jpeg_roundtrip(encode_srgb(sensor(lin, ev)))
            rows.append(
                {
                    "photo": name,
                    "case": f"ev{ev:+d}",
                    "raw": raw_stats(s),
                    "preview": preview_stats(prev),
                    "jpeg": preview_stats(jpeg),
                }
            )
        base = jpeg_roundtrip(encode_srgb(lin))
        for sigma in (1, 2, 4, 8, 16, 32):
            rows.append(
                {"photo": name, "case": f"blur{sigma}", "jpeg": preview_stats(cv2.GaussianBlur(base, (0, 0), sigma))}
            )
        for length in (9, 25, 61):
            rows.append({"photo": name, "case": f"shake{length}", "jpeg": preview_stats(motion(base, length))})
        print(f"{name}: done", file=sys.stderr)
    for name, img in plain_scenes().items():
        rows.append({"photo": name, "case": "plain", "jpeg": preview_stats(img)})
    out = json.dumps(rows, indent=1)
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(out)
    for r in rows:
        parts = []
        for k in ("raw", "preview", "jpeg"):
            if k in r:
                v = r[k]
                parts.append(
                    f"{k}: hi {v['high']:6.2f} lo {v['low']:6.2f} clip {v['clipHi']:.2f}/{v['clipLo']:.2f}"
                    + (f" fine {v['fine']:.4f} coarse {v['coarse']:.4f}" if "fine" in v else "")
                )
        print(f"{r['photo']:12} {r['case']:8} " + " | ".join(parts))


if __name__ == "__main__":
    main()
