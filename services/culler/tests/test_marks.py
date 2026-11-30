"""Marks for deletion (marks.py): photos too dark, too bright or unsharp on their own, singles too."""

from __future__ import annotations

import numpy as np
import pytest
from conftest import asset, make_scene, to_srgb, variant
from fake_immich import FakeImmich
from test_runner import TinyEmbedder, jpeg, run

from culler.config import Config, MarksConfig
from culler.features import Analyzer
from culler.marks import judge_mark
from culler.models import ExposureStats, Features
from culler.report import format_report
from culler.runner import Runner
from culler.store import Store

ROOT = "Culling"
DARK, BRIGHT, UNSHARP = f"{ROOT}/Delete?/Too dark", f"{ROOT}/Delete?/Too bright", f"{ROOT}/Delete?/Unsharp"
MARKS = {DARK, BRIGHT, UNSHARP}


def feats(high=-1.0, low=-7.0, clip_hi=0.0, fine=0.05, coarse=0.08, source="preview") -> Features:
    e = ExposureStats(key=-2.6, clip_hi=clip_hi, clip_lo=0.0, range=6.0, low=low, high=high)
    return Features("x", "jpeg", 1440, 960, e, fine, exposure_source=source, photo_sharpness=fine, photo_coarse=coarse)


def test_thresholds():
    cfg = MarksConfig()
    assert judge_mark(feats(), cfg) is None
    # Too dark: a JPEG keeps nothing to push; a RAW does until its noise floor.
    assert judge_mark(feats(high=-8.0), cfg).reason == "dark"
    assert judge_mark(feats(high=-8.0, source="raw"), cfg) is None
    assert judge_mark(feats(high=-10.5, source="raw"), cfg).reason == "dark"
    # Too bright: most of it clipped, or much of it with even the darkest 1 % near white.
    assert judge_mark(feats(clip_hi=0.93, low=-3.0), cfg).reason == "bright"
    assert judge_mark(feats(clip_hi=0.75, low=-1.0), cfg).reason == "bright"
    assert judge_mark(feats(clip_hi=0.75, low=-3.0), cfg) is None
    # Unsharp: a blurred scene; a plain one (a clear sky) is no blurred photo.
    assert judge_mark(feats(fine=0.002, coarse=0.03), cfg).reason == "unsharp"
    assert judge_mark(feats(fine=0.002, coarse=0.002), cfg) is None
    # Dark comes first: a black frame has no detail either.
    assert judge_mark(feats(high=-9.0, fine=0.001, coarse=0.03), cfg).reason == "dark"
    # Measured before the marks existed: no verdict.
    old = feats()
    old.exposure.high = None
    assert judge_mark(old, cfg) is None
    assert judge_mark(feats(high=-8.0), MarksConfig(enabled=False)) is None
    assert judge_mark(feats(high=-8.0), MarksConfig(dark=False)) is None


def plain_sky(h=480, w=720) -> np.ndarray:
    y = np.linspace(0.30, 0.12, h, dtype=np.float32)[:, None, None] * np.array([0.8, 0.9, 1.1], np.float32)
    rng = np.random.default_rng(3)
    return to_srgb(np.clip(np.broadcast_to(y, (h, w, 3)) + rng.normal(0, 0.002, (h, w, 3)), 0, 1))


@pytest.fixture(scope="module")
def scenes():
    return {k: make_scene(seed, h=480, w=720) for k, seed in (("A", 1), ("B", 2), ("C", 3), ("D", 4))}


def setup(tmp_path, photos, cfg: Config | None = None):
    """`photos`: id -> (seconds after T0, sRGB image, asset kwargs). Every photo 10 minutes apart
    is a single."""
    immich = FakeImmich()
    for aid, (sec, rgb, kw) in photos.items():
        immich.add(asset(aid, f"{aid}.jpg", sec, make="Fuji", model="X-T5", **kw), jpeg(rgb))
    store = Store(tmp_path / "culler.sqlite")
    runner = Runner(
        cfg or Config(data_dir=tmp_path),
        immich,
        store,
        lambda c: Analyzer(c, embedder=TinyEmbedder(), load_models=False),
    )
    return immich, runner, store


def marks_of(immich, ids) -> dict[str, set[str]]:
    return {a: immich.tags_of(a) & MARKS for a in ids}


def test_single_photos_are_marked(scenes, tmp_path):
    photos = {
        "good": (0, variant(scenes["A"]), {}),
        "dark": (600, variant(scenes["B"], ev=-9), {}),
        "bright": (1200, variant(scenes["C"], ev=6), {}),
        "blurred": (1800, variant(scenes["D"], blur=20), {}),
        "sky": (2400, plain_sky(), {}),
        "fav": (3000, variant(scenes["B"], ev=-9), {"is_favorite": True}),
        "stars": (3600, variant(scenes["C"], ev=-9), {"rating": 2}),
    }
    immich, runner, store = setup(tmp_path, photos)
    _, report = run(runner, dry_run=True)
    assert report["counts"]["marked"] == {"dark": 1, "bright": 1, "unsharp": 1}
    assert report["counts"]["released"] == 0  # they weren't in a stack
    text = format_report(report)
    assert "Marked for deletion: 1 too dark, 1 too bright, 1 unsharp" in text
    assert "no longer in a stack" not in text and "dark.jpg" in text
    singles = {s["frameId"]: s["mark"] for s in report["singles"]}
    assert singles["dark"]["reason"] == "dark" and singles["dark"]["metrics"]["fromRaw"] is False
    assert singles["good"] is None and singles["sky"] is None and singles["fav"] is None and singles["stars"] is None
    assert all(not immich.tags_of(a) for a in photos)  # a dry run changes nothing

    run(runner)
    assert marks_of(immich, photos) == {
        "good": set(),
        "dark": {DARK},
        "bright": {BRIGHT},
        "blurred": {UNSHARP},
        "sky": set(),
        "fav": set(),
        "stars": set(),
    }
    assert immich.rating("dark") is None  # a mark is no reject flag
    assert immich.meta["dark"]["raw-editor.cull"]["mark"] == "dark"
    # Nothing to do the second time, and the marked singles still weren't in a stack.
    _, again = run(runner)
    assert again["changes"] == [] and again["counts"]["released"] == 0
    store.close()


def test_every_shot_of_a_bad_burst_is_marked(scenes, tmp_path):
    """The ranking keeps a best in every burst; the marks judge each shot on its own."""
    photos = {f"d{i}": (i, variant(scenes["A"], ev=-9, shift=(i, 0)), {}) for i in range(3)}
    immich, runner, store = setup(tmp_path, photos)
    _, report = run(runner)
    (group,) = report["groups"]
    assert {f["role"] for f in group["frames"]} >= {"best"}
    assert all(f["mark"]["reason"] == "dark" for f in group["frames"])
    assert all(immich.tags_of(a) >= {DARK} for a in photos)
    store.close()


def test_the_users_choice_wins(scenes, tmp_path):
    photos = {
        "dark": (0, variant(scenes["B"], ev=-9), {}),
        "kept": (600, variant(scenes["C"], ev=-9), {}),
    }
    immich, runner, store = setup(tmp_path, photos)
    (keep,) = immich.upsert_tags([f"{ROOT}/Keep"])
    immich.tag_assets([keep["id"]], ["kept"])
    run(runner)
    assert marks_of(immich, photos) == {"dark": {DARK}, "kept": set()}
    assert f"{ROOT}/Keep" in immich.tags_of("kept")  # the user's tag stays

    # The user takes the mark off: it never comes back.
    dark_id = next(i for i, v in immich.tag_rows.items() if v == DARK)
    immich.untag_assets(dark_id, ["dark"])
    run(runner)
    run(runner)
    assert marks_of(immich, ["dark"]) == {"dark": set()}
    store.close()


def test_undo_takes_the_marks_off(scenes, tmp_path):
    photos = {"dark": (0, variant(scenes["B"], ev=-9), {}), "good": (600, variant(scenes["A"]), {})}
    immich, runner, store = setup(tmp_path, photos)
    rid, _ = run(runner)
    assert marks_of(immich, photos) == {"dark": {DARK}, "good": set()}
    runner.undo(rid)
    assert marks_of(immich, photos) == {"dark": set(), "good": set()}
    assert "raw-editor.cull" not in immich.meta["dark"]
    store.close()


def test_marks_can_be_turned_off(scenes, tmp_path):
    photos = {"dark": (0, variant(scenes["B"], ev=-9), {})}
    immich, runner, store = setup(tmp_path, photos)
    run(runner, options={"marks": {"enabled": False}})
    assert marks_of(immich, photos) == {"dark": set()}
    run(runner)
    assert marks_of(immich, photos) == {"dark": {DARK}}
    # A run without marks takes them off again.
    run(runner, options={"marks": {"dark": False}})
    assert marks_of(immich, photos) == {"dark": set()}
    store.close()
