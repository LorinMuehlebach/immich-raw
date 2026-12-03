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
from culler.ranking import dismiss_uninteresting, rank_group, survivors
from culler.runner import Runner
from culler.service import Service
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


def test_a_run_without_it_leaves_the_model_for_later_runs(scored, tmp_path):
    """The analyzer is shared by runs with the same measuring settings: one made by a run with the
    aesthetic score off still loads TOPIQ (the service's own setting decides)."""
    runner, scorer, _ = scored
    made: list[bool] = []

    def factory(c):
        made.append(c.aesthetic.enabled)
        return Analyzer(
            c, embedder=TinyEmbedder(), aesthetic=scorer if c.aesthetic.enabled else None, load_models=False
        )

    runner._analyzer_factory = factory
    run(runner, dry_run=True, scope=DAY, options={"aesthetic": {"enabled": False}})
    assert made == [True] and scorer.asked == []
    run(runner, dry_run=True, scope=DAY)
    assert scorer.asked  # scored now, with the same analyzer


# --- auto select -------------------------------------------------------------------------------------------------

SELECT = Config().with_overrides({"aesthetic": {"select": True, "min_score": 5.0}})


def test_a_dull_stack_is_set_aside_whole():
    fr, ft = setup({"a": (GOOD, 1.0, []), "b": (GOOD, 0.97, []), "c": (GOOD, 0.5, [])})
    r = dismiss_uninteresting(
        rank_group(fr, ft, SELECT, aesthetic={"a": 4.2, "b": 4.0}), fr, {"a": 4.2, "b": 4.0}, SELECT
    )
    assert r.frame_ids[0] == "a"  # the best stays in front
    assert {f: (x.role, x.reason) for f, x in r.results.items()} == {
        "a": ("rejected", "uninteresting"),
        "b": ("rejected", "uninteresting"),
        "c": ("rejected", "blur"),  # keeps the check it lost
    }


def test_a_good_best_a_favourite_or_select_off_keeps_the_stack():
    fr, ft = setup({"a": (GOOD, 1.0, []), "b": (GOOD, 0.97, [])})
    scores = {"a": 5.3, "b": 4.0}
    assert (
        dismiss_uninteresting(rank_group(fr, ft, SELECT, aesthetic=scores), fr, scores, SELECT).results["a"].role
        == "best"
    )
    low = {"a": 4.0, "b": 3.9}
    plain = rank_group(fr, ft, CFG, aesthetic=low)
    assert dismiss_uninteresting(plain, fr, low, CFG).results["a"].role == "best"
    fav, ft2 = setup({"a": (GOOD, 1.0, []), "b": (GOOD, 0.97, [])}, b={"is_favorite": True})
    r = rank_group(fav, ft2, SELECT, aesthetic=low)
    assert dismiss_uninteresting(r, fav, low, SELECT).results["b"].role == "best"


def test_auto_select_sets_dull_stacks_and_singles_aside_until_you_take_it_back(scored):
    runner, scorer, means = scored
    # a3 5.5 keeps stack A; stack B and the single c0 score 5.0 by default: not below. Raise the bar.
    _, report = run(runner, options={"aesthetic": {"select": True, "min_score": 5.2}})
    r = roles(report)
    assert r["a3"] == ("best", None)
    assert r["b0"] == ("rejected", "uninteresting") and r["b2"] == ("rejected", "uninteresting")
    assert r["b1"] == ("rejected", "blur")
    single = next(s for s in report["singles"] if s["frameId"] == "c0")
    assert (single["role"], single["reason"], single["metrics"]) == ("rejected", "uninteresting", {"aesthetic": 5.0})
    assert report["counts"]["rejected"]["uninteresting"] == 3
    immich = runner.client
    assert "Culling/Rejected/Uninteresting" in immich.tags_of("c0") and immich.rating("c0") == -1
    assert "Culling/Rejected/Uninteresting" in immich.tags_of("b0")
    # The lookup shows the single as set aside, in no stack.
    service = Service(Config(data_dir=runner.cfg.data_dir), immich, runner.store, lambda c: runner.analyzer(c))
    items, _ = service.lookup(["c0"])
    assert items["c0"]["groupId"] is None and items["c0"]["reason"] == "uninteresting"
    # You take the reject off c0: it stays off, also on later runs.
    tag = next(t["id"] for t in immich.tags() if t["value"] == "Culling/Rejected/Uninteresting")
    immich.untag_assets(tag, ["c0"])
    immich.update_assets(["c0"], rating=None)
    for _ in range(2):
        _, report = run(runner, options={"aesthetic": {"select": True, "min_score": 5.2}})
        assert "role" not in next(s for s in report["singles"] if s["frameId"] == "c0")
        assert "Culling/Rejected/Uninteresting" not in immich.tags_of("c0") and immich.rating("c0") is None
    # Auto select off again: stack B is back, best in front.
    _, report = run(runner)
    assert roles(report)["b0"][0] in ("best", "runner-up") and "Culling/Rejected/Uninteresting" not in immich.tags_of(
        "b0"
    )
