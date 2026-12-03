"""Where a run's time goes (the `timing` setting, `culler run --time`): to find what to make faster.

A run's steps are timed one after another ("find photos", "measure", "aesthetic", ...). Inside
measuring and scoring, each part of a photo's work is timed too ("measure/CLIP", ...): their totals
add up across photos, and downloads run on other threads, so these parts can add up to more than
the step's own wall time. "wait for downloads" is how long the work stood still for one. TOPIQ
scores each chain of shots as soon as it is measured, so most of "aesthetic/..." happens inside
"measure"; the "aesthetic" step itself only scores what is left (shots a user's edit moved).
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

log = logging.getLogger(__name__)


class Timings:
    def __init__(self, enabled: bool = False):
        self.enabled = enabled
        self._lock = threading.Lock()
        self._steps: dict[str, list[float]] = {}  # name -> [count, seconds]; insertion order is display order
        self.counts: dict[str, int] = {}
        self._lap = time.perf_counter()

    @contextmanager
    def step(self, name: str) -> Iterator[None]:
        if not self.enabled:
            yield
            return
        start = time.perf_counter()
        try:
            yield
        finally:
            self.add(name, time.perf_counter() - start)

    def add(self, name: str, seconds: float) -> None:
        if not self.enabled:
            return
        with self._lock:
            s = self._steps.setdefault(name, [0, 0.0])
            s[0] += 1
            s[1] += seconds

    def lap(self, name: str) -> None:
        """The time since the previous lap (or since these timings began) as step `name`: for the
        steps of a run, one after another."""
        now = time.perf_counter()
        self.add(name, now - self._lap)
        self._lap = now

    def count(self, name: str, n: int = 1) -> None:
        """A number worth knowing next to the times (photos measured, taken from the cache, ...)."""
        if self.enabled:
            with self._lock:
                self.counts[name] = self.counts.get(name, 0) + n

    def to_json(self) -> dict[str, Any]:
        with self._lock:
            items = dict(self._steps)
            counts = dict(self.counts)
        # A part ("measure/CLIP") is timed before its step ("measure") ends: list parts under it.
        tops = [n for n in items if "/" not in n]
        tops += [p for p in dict.fromkeys(n.split("/", 1)[0] for n in items) if p not in tops]
        names: list[str] = []
        for top in tops:
            if top in items:
                names.append(top)
            names += [n for n in items if n.startswith(top + "/")]
        steps = [
            {
                "name": n,
                "count": int(items[n][0]),
                "totalS": round(items[n][1], 3),
                "meanMs": round(items[n][1] / items[n][0] * 1000, 1),
            }
            for n in names
        ]
        return {"steps": steps, "counts": counts}


def format_timing(timing: dict[str, Any]) -> str:
    """The table `culler run --time` prints and the log shows after a timed run."""
    steps = timing.get("steps", [])
    width = max([len(s["name"]) for s in steps] + [4])
    lines = [f"{'step':<{width}}  {'total s':>8}  {'count':>6}  {'mean ms':>8}"]
    for s in steps:
        indent = "  " if "/" in s["name"] else ""
        name = indent + s["name"].split("/", 1)[-1]
        lines.append(f"{name:<{width}}  {s['totalS']:>8.2f}  {s['count']:>6}  {s['meanMs']:>8.1f}")
    counts = timing.get("counts") or {}
    if counts:
        lines.append("  ".join(f"{k}: {v}" for k, v in counts.items()))
    measure = next((s for s in steps if s["name"] == "measure"), None)
    measured = counts.get("measured", 0) + counts.get("upgraded", 0)
    if measure and measured:
        # TOPIQ scores each chain as soon as it is measured: its time is inside "measure".
        scoring = sum(
            s["totalS"]
            for s in steps
            if s["name"] in ("aesthetic/decode preview", "aesthetic/TOPIQ", "aesthetic/wait for downloads")
        )
        per_photo = (measure["totalS"] - scoring) / measured * 1000
        lines.append(f"measuring: {per_photo:.0f} ms a photo (wall time, without TOPIQ)")
    return "\n".join(lines)
