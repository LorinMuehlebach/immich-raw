"""TOPIQ's aesthetic score: only asked about the shots that pass every check, and only picks among them."""

from __future__ import annotations

import numpy as np
import pytest
from conftest import asset, make_scene, variant
from fake_immich import FakeImmich
from test_ranking import CFG, GOOD, exp, setup
from test_runner import DAY, SPECS, TinyEmbedder, jpeg, roles, run

from culler.config import Config
from culler.features import Analyzer
from culler.features.aesthetic import resize_weights, topiq_input
from culler.features.image import decode_jpeg
from culler.ranking import rank_group, survivors
from culler.runner import Runner
from culler.store import Store

# --- the model's input ----------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("h", "w", "want"), [(960, 1440, (384, 576)), (1440, 960, (576, 384)), (900, 1440, (384, 608))]
)
def test_input_has_the_short_side_384_and_sides_a_multiple_of_32(h, w, want):
    x = topiq_input(np.zeros((h, w, 3), np.uint8))
    assert x.shape == (1, 3, *want) and x.dtype == np.float32


def test_resize_keeps_levels_and_averages_like_a_triangle_filter():
    w = resize_weights(1440, 576)
    assert np.allclose(w.sum(axis=1), 1)
    # A flat grey stays the same grey, in [0, 1].
    x = topiq_input(np.full((960, 1440, 3), 128, np.uint8))
    assert np.allclose(x, 128 / 255, atol=1e-5)
    # Shrinking 2.5x: each output pixel draws on 2.5 px either side of its centre (5 in all).
    assert (w[100] > 0).sum() == 5


# --- ranking ---------------------------------------------------------------------------------------------------


def test_aesthetic_picks_among_near_equal_shots():
    fr, ft = setup({"a": (GOOD, 1.0, []), "b": (GOOD, 0.97, [])})
    assert rank_group(fr, ft, CFG).best == "a"  # the sharper one, without scores
    r = rank_group(fr, ft, CFG, aesthetic={"a": 4.8, "b": 5.3})
    assert r.best == "b"
    assert r.results["b"].metrics["aesthetic"] == 5.3
    assert r.results["a"].metrics["aestheticVsBest"] == -0.5


def test_aesthetic_never_rescues_a_rejected_shot():
    fr, ft = setup({"a": (exp(-2), 1.0, []), "b": (GOOD, 0.9, []), "c": (GOOD, 0.5, [])})
    assert survivors(fr, ft, CFG) == ["b"]
    r = rank_group(fr, ft, CFG, aesthetic={"a": 9.0, "b": 4.0, "c": 9.0})
    assert r.best == "b"
    assert r.results["a"].reason == "lighting" and r.results["c"].reason == "blur"


def test_one_scored_shot_or_weight_zero_changes_nothing():
    fr, ft = setup({"a": (GOOD, 1.0, []), "b": (GOOD, 0.97, [])})
    plain = rank_group(fr, ft, CFG)
    assert rank_group(fr, ft, CFG, aesthetic={"b": 9.0}).results["a"].score == plain.results["a"].score
    off = CFG.with_overrides({"aesthetic": {"weight": 0}})
    assert rank_group(fr, ft, off, aesthetic={"a": 4.0, "b": 9.0}).best == "a"


def test_a_much_sharper_shot_still_wins_over_a_slightly_nicer_one():
    fr, ft = setup({"a": (GOOD, 1.0, []), "b": (GOOD, 0.72, [])})  # b just passes the blur check
    assert rank_group(fr, ft, CFG, aesthetic={"a": 5.0, "b": 5.1}).best == "a"


# --- a run -----------------------------------------------------------------------------------------------------


class FakeScorer:
    """Scores by the photo's mean level (as decoded), as told; records what it was asked."""

    def __init__(self, by_mean: dict[float, float]):
        self.by_mean = by_mean
        self.asked: list[float] = []

    def score(self, rgb: np.ndarray) -> float:
        m = round(float(rgb.mean()), 2)
        self.asked.append(m)
        return self.by_mean.get(m, 5.0)


@pytest.fixture
def scored(tmp_path):
    scenes = {k: make_scene(seed, h=480, w=720) for k, seed in (("A", 1), ("B", 2), ("C", 3))}  # as test_runner
    immich = FakeImmich()
    means = {}
    for aid, (scene, sec, kw) in SPECS.items():
        data = jpeg(variant(scenes[scene], **kw))
        immich.add(asset(aid, f"{aid}.jpg", sec, make="Fuji", model="X-T5"), data)
        means[aid] = round(float(decode_jpeg(data).mean()), 2)
    # a3 (passes every check, like a0) is the nicer one.
    scorer = FakeScorer({means["a0"]: 4.5, means["a3"]: 5.5})
    store = Store(tmp_path / "culler.sqlite")
    runner = Runner(
        Config(data_dir=tmp_path),
        immich,
        store,
        lambda c: Analyzer(c, embedder=TinyEmbedder(), aesthetic=scorer, load_models=False),
    )
    yield runner, scorer, means
    store.close()


def test_a_run_scores_only_the_survivors_once(scored):
    runner, scorer, means = scored
    _, report = run(runner, dry_run=True, scope=DAY)
    r = roles(report)
    assert r["a3"] == ("best", None) and r["a0"] == ("runner-up", None)
    # The survivors of both stacks; not the shots rejected for lighting or blur, nor the single c0.
    assert sorted(scorer.asked) == sorted(means[f] for f in ("a0", "a3", "b0", "b2"))
    scorer.asked.clear()
    run(runner, dry_run=True, scope=DAY)
    assert scorer.asked == []  # cached


def test_disabled_asks_nothing(scored):
    runner, scorer, _ = scored
    _, report = run(runner, dry_run=True, scope=DAY, options={"aesthetic": {"enabled": False}})
    assert scorer.asked == []
    assert all("aesthetic" not in f["metrics"] for g in report["groups"] for f in g["frames"])
