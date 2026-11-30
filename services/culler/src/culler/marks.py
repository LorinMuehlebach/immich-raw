"""Marks for deletion: photos that are no good on their own, whatever else was taken around them.

The ranking checks (checks.py) compare the shots of a burst with each other. These look at one
photo alone, so they also judge single photos, and every shot of a burst where all of them are bad.
A mark is only a tag (`<root>/Delete?/…`): the user reviews and trashes. One mark per photo, the
most basic first: too dark, too bright, unsharp.

- Too dark: even the brightest 1 % of the photo is near black. For a RAW file this is measured on
  the RAW (Immich's preview is auto-brightened: a frame 8 stops under looks almost normal there),
  and only what is lost in the sensor's noise counts: a RAW a few stops under can be pushed back.
  Night scenes with lights, fireworks and silhouettes keep a bright 1 % and aren't marked.
- Too bright: most of the photo is clipped (lost for good).
- Unsharp: even the sharpest 5 % of the photo has almost no fine detail while there is coarse
  structure: a blurred scene. A plain scene (a clear sky, a wall) has neither and isn't marked.

Never marked: favourites, photos with stars, photos with the user's Keep tag, and photos whose mark
the user took off before (planner.py).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from culler.config import MarksConfig
from culler.models import Features

MarkReason = Literal["dark", "bright", "unsharp"]


@dataclass(frozen=True)
class Mark:
    reason: MarkReason
    metrics: dict[str, Any]


def judge_mark(f: Features, cfg: MarksConfig) -> Mark | None:
    """The photo's mark, or None. Measurements from before the marks existed (no levels) get none."""
    if not cfg.enabled:
        return None
    e = f.exposure
    if e.high is None or e.low is None:
        return None
    raw = f.exposure_source == "raw"
    if cfg.dark:
        limit = cfg.dark_raw_high if raw else cfg.dark_jpeg_high
        if e.high <= limit:
            return Mark("dark", {"high": round(e.high, 2), "limit": limit, "fromRaw": raw})
    if cfg.bright and (e.clip_hi >= cfg.bright_clip or (e.clip_hi >= cfg.bright_clip_some and e.low >= cfg.bright_low)):
        return Mark("bright", {"clipHi": round(e.clip_hi, 3), "low": round(e.low, 2), "fromRaw": raw})
    fine, coarse = f.photo_sharpness, f.photo_coarse
    if (
        cfg.unsharp
        and fine is not None
        and coarse is not None
        and fine < cfg.unsharp_fine
        and coarse >= cfg.unsharp_coarse
    ):
        return Mark("unsharp", {"fine": round(fine, 4), "coarse": round(coarse, 4)})
    return None
