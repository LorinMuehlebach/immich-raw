"""Picks the best frame of a group by sequential elimination, then a tie-break.

Among the frames that pass every check, the one with the most smiling faces is the best (when
smiles count), then the best mix of sharpness, exposure and open eyes, with TOPIQ's aesthetic score
(features/aesthetic.py) taking `aesthetic.weight` of that mix when the survivors were scored. When
the best and the next shot have as many smiles and their mix is less than `close_margin` apart, the
group is a close call.

Order of the result: best, runner-ups (passed every check) in that order, then rejected frames,
those that survived longer first.
"""

from __future__ import annotations

from dataclasses import replace

from culler.brackets import middle
from culler.checks import CHECKS, Basis, Candidate, least_open, mark_laughs
from culler.config import AestheticConfig, Config, RankingConfig
from culler.features.exposure import subject_exposure, subject_target
from culler.models import Features, Frame, FrameResult, GroupResult, PickInfo, Reason


def tie_break_parts(c: Candidate, top_sharpness: float) -> tuple[float, float, float]:
    """(sharpness, exposure, eyes), each 0-1."""
    sharp = c.sharpness / top_sharpness if top_sharpness > 0 else 0.0
    light = 1.0 - min(1.0, c.badness / 1.5)
    f = c.features
    openness = f.eyes_openness()
    if openness:
        eyes = sum(openness) / len(openness)
    else:
        eyes = (f.faces_known - f.faces_closed) / f.faces_known if f.faces_known else 0.5
    return sharp, light, eyes


def tie_break_score(c: Candidate, top_sharpness: float, cfg: RankingConfig | None = None) -> float:
    r = cfg or RankingConfig()
    sharp, light, eyes = tie_break_parts(c, top_sharpness)
    return r.sharpness_weight * sharp + r.exposure_weight * light + r.eyes_weight * eyes


def aesthetic_parts(scores: dict[str, float], ids: list[str], cfg: AestheticConfig) -> dict[str, float] | None:
    """Each shot's aesthetic part (0-1): 1 for the stack's top score, 0 at `span` below it or for a
    shot not scored. None when fewer than two of `ids` (the survivors) were scored: nothing to pick."""
    known = [scores[i] for i in ids if i in scores]
    if not cfg.enabled or cfg.weight <= 0 or len(known) < 2:
        return None
    top = max(known)
    return {i: 1.0 - min(1.0, (top - a) / cfg.span) if cfg.span > 0 else float(a >= top) for i, a in scores.items()}


def eliminate(
    frames: list[Frame], features: dict[str, Features], cfg: Config
) -> tuple[list[Candidate], list[Candidate], dict[str, tuple[int, Reason]]]:
    """(every candidate, the survivors of the checks, the rejected: frame id -> (stage, reason))."""
    basis = Basis.of([features[f.id] for f in frames], cfg)
    cands = [Candidate.of(f, features[f.id], cfg, basis) for f in frames]
    mark_laughs(cands, cfg)
    survivors = list(cands)
    rejected: dict[str, tuple[int, Reason]] = {}
    for stage, name in enumerate(cfg.ranking.order):
        check = CHECKS.get(name)
        if check is None or not check.enabled(cfg) or len(survivors) < 2:
            continue
        out = check.eliminate(survivors, cfg)
        if len(out) >= len(survivors):
            continue  # never reject everyone
        for fid in out:
            rejected[fid] = (stage, check.name)
        survivors = [c for c in survivors if c.frame_id not in out]
    return cands, survivors, rejected


def survivors(frames: list[Frame], features: dict[str, Features], cfg: Config) -> list[str]:
    """The frames that pass every check: the ones the aesthetic score is asked about."""
    return [c.frame_id for c in eliminate(frames, features, cfg)[1]]


def rank_group(
    frames: list[Frame],
    features: dict[str, Features],
    cfg: Config,
    pinned: str | None = None,
    aesthetic: dict[str, float] | None = None,
) -> GroupResult:
    """`aesthetic`: TOPIQ's scores by frame id (the survivors'; see survivors())."""
    cands, survivors, rejected = eliminate(frames, features, cfg)
    by_id = {c.frame_id: c for c in cands}

    top_sharp = max(c.sharpness for c in cands)
    score = {c.frame_id: tie_break_score(c, top_sharp, cfg.ranking) for c in cands}
    aes = aesthetic or {}
    parts = aesthetic_parts(aes, [c.frame_id for c in survivors], cfg.aesthetic)
    if parts is not None:
        w = cfg.aesthetic.weight
        score = {fid: (1 - w) * s + w * parts.get(fid, 0.0) for fid, s in score.items()}

    def smiles(c: Candidate) -> int:
        return c.features.faces_smiling(cfg.smiles.min_score) if cfg.smiles.enabled else 0

    def order_key(c: Candidate) -> tuple:
        return (-smiles(c), -score[c.frame_id], c.taken, c.frame.name)

    best_id: str | None = None
    if pinned in by_id and not by_id[pinned].frame.user_rejected:
        best_id = pinned
    elif cfg.ranking.respect_favorites:
        favourites = [c for c in cands if c.frame.favorite and not c.frame.user_rejected]
        if len(favourites) == 1:
            best_id = favourites[0].frame_id
    is_pinned = best_id is not None
    if best_id is None:
        # A shot the user rejected themselves is never the best (unless every shot is one).
        pool = (
            [c for c in survivors if not c.frame.user_rejected]
            or [c for c in cands if not c.frame.user_rejected]
            or survivors
        )
        best_id = sorted(pool, key=order_key)[0].frame_id
    rejected.pop(best_id, None)

    runner_ups = sorted((c for c in survivors if c.frame_id != best_id), key=order_key)
    losers = sorted(
        (c for c in cands if c.frame_id in rejected),
        key=lambda c: (-rejected[c.frame_id][0], *order_key(c)),
    )
    ordered = [by_id[best_id], *runner_ups, *losers]

    best = by_id[best_id]
    close_call, margin = False, None
    if runner_ups and not is_pinned:
        nxt = runner_ups[0]
        margin = round(score[best_id] - score[nxt.frame_id], 4)
        close_call = smiles(best) == smiles(nxt) and margin < cfg.ranking.close_margin
    results: dict[str, FrameResult] = {}
    for rank, c in enumerate(ordered, start=1):
        fid = c.frame_id
        role = "best" if fid == best_id else "rejected" if fid in rejected else "runner-up"
        results[fid] = FrameResult(
            frame_id=fid,
            role=role,
            reason=rejected[fid][1] if fid in rejected else None,
            rank=rank,
            score=round(score[fid], 4),
            pinned=is_pinned and fid == best_id,
            metrics=_metrics(c, best, cfg, aes.get(fid), aes.get(best_id)),
        )
    pick = None
    if is_pinned:
        no_picks = replace(cfg, ranking=replace(cfg.ranking, respect_favorites=False))
        auto = rank_group(frames, features, no_picks, aesthetic=aesthetic)
        if auto.best != best_id:
            mine = auto.results[best_id]
            pick = PickInfo(
                source="you" if pinned in by_id else "favourite",
                your_frame=best_id,
                auto_frame=auto.best,
                your_role=mine.role,
                your_reason=mine.reason,
                deltas=_pick_deltas(by_id[best_id], by_id[auto.best], cands, top_sharp, smiles),
            )
    return GroupResult(
        frame_ids=[c.frame_id for c in ordered],
        results=results,
        close_call=close_call,
        margin=margin,
        pick=pick,
    )


def _pick_deltas(mine: Candidate, auto: Candidate, cands: list[Candidate], top_sharp: float, smiles) -> dict:
    """How the user's shot compared, in the terms of each check (see suggest.py)."""
    best_lit = min(cands, key=lambda x: x.badness)
    out: dict = {
        "sharpRatio": round(mine.sharpness / top_sharp, 3) if top_sharp > 0 else None,
        "lightingWorse": round(mine.badness - best_lit.badness, 3),
        "evGap": round(abs(mine.exposure.key - best_lit.exposure.key), 2),
        "you": [round(v, 4) for v in tie_break_parts(mine, top_sharp)],
        "auto": [round(v, 4) for v in tie_break_parts(auto, top_sharp)],
        "smiles": [smiles(mine), smiles(auto)],
    }
    known = [x for x in cands if x.features.faces_known > 0]
    if known and mine.features.faces_known > 0:
        out["closedMore"] = mine.features.faces_closed - min(x.features.faces_closed for x in known)
        opens = [v for x in known if (v := least_open(x)) is not None]
        if opens and (v := least_open(mine)) is not None:
            out["openGap"] = round(max(opens) - v, 3)
    return out


def _metrics(c: Candidate, best: Candidate, cfg: Config, aesthetic: float | None, best_aesthetic: float | None) -> dict:
    f = c.features
    out: dict = {
        "evVsBest": round(c.exposure.key - best.exposure.key, 2),
        "clipHiPct": round(100 * f.exposure.clip_hi, 1),
        "clipLoPct": round(100 * f.exposure.clip_lo, 1),
        "lighting": round(c.badness, 2),
        "sharpPct": round(100 * c.sharpness / best.sharpness) if best.sharpness > 0 else None,
        "faces": f.faces_known,
        "closed": f.faces_closed,
        "judgedOn": c.judged_on,
        "sharpOn": c.basis.sharpness,
    }
    if c.basis.sharpness == "subject" and f.animals:
        out["subjectLabel"] = f.animals[0].label
    out.update(_eyes_metrics(f))
    if cfg.people.enabled:
        out["people"] = len(f.bodies)
    subject = subject_exposure(f, c.judged_on)
    if subject:
        out["subjectEv"] = round(subject.key - subject_target(cfg.lighting, c.judged_on), 2)
        out["subjectClipHiPct"] = round(100 * subject.clip_hi, 1)
        out["subjectClipLoPct"] = round(100 * subject.clip_lo, 1)
    if any(face.smile is not None for face in f.faces):
        out["smiling"] = f.faces_smiling(cfg.smiles.min_score)
        out["smileFaces"] = sum(1 for face in f.faces if face.smile is not None)
    if aesthetic is not None:
        out["aesthetic"] = round(aesthetic, 2)
        if best_aesthetic is not None:
            out["aestheticVsBest"] = round(aesthetic - best_aesthetic, 2)
    return out


def measured_metrics(f: Features, cfg: Config) -> dict:
    """What one photo's own measurements say, before it is compared with any other (the metrics a
    run shows while it is still measuring; _metrics has the ones relative to the best)."""
    out: dict = {
        "clipHiPct": round(100 * f.exposure.clip_hi, 1),
        "clipLoPct": round(100 * f.exposure.clip_lo, 1),
        "faces": f.faces_known,
        "closed": f.faces_closed,
    }
    out.update(_eyes_metrics(f))
    if cfg.people.enabled:
        out["people"] = len(f.bodies)
    if any(face.smile is not None for face in f.faces):
        out["smiling"] = f.faces_smiling(cfg.smiles.min_score)
        out["smileFaces"] = sum(1 for face in f.faces if face.smile is not None)
    return out


def _eyes_metrics(f: Features) -> dict:
    """How open the eyes are (the faces' average; the least open face of those not laughing, as
    the eyes check sees it), the faces laughing with closed eyes, and every face for the cull
    view's close-ups (face_list)."""
    out: dict = {}
    openness = f.eyes_openness()
    if openness:
        out["eyesOpen"] = round(100 * sum(openness) / len(openness))
    if judged := f.eyes_openness(laughing=False):
        out["eyesLeast"] = round(100 * min(judged))
    if f.faces_laughing:
        out["laughing"] = f.faces_laughing
    if faces := face_list(f):
        out["faceList"] = faces
        out["facesOn"] = f.asset_id
    return out


def face_list(f: Features) -> list[dict]:
    """The faces the culler looked at, left to right, for the cull view's close-ups: the box and
    the point between the eyes as shares (0-1) of the photo the measurements were taken on
    (Immich's preview of `f.asset_id`), the eyes' state and how open they are (%), the smile (%)
    and whether the eyes are closed while laughing."""
    if f.width <= 0 or f.height <= 0:
        return []
    out = []
    for face in sorted(f.faces, key=lambda g: g.box[0]):
        x, y, w, h = face.box
        d: dict = {
            "box": [round(x / f.width, 4), round(y / f.height, 4), round(w / f.width, 4), round(h / f.height, 4)],
            "state": face.state,
        }
        if len(face.landmarks) >= 2:
            (rx, ry), (lx, ly) = face.landmarks[:2]
            d["eyes"] = [round((rx + lx) / 2 / f.width, 4), round((ry + ly) / 2 / f.height, 4)]
        if face.state != "unknown" and face.openness is not None:
            d["open"] = round(100 * face.openness)
        if face.smile is not None:
            d["smile"] = round(100 * face.smile)
        if face.laughing:
            d["laughing"] = True
        out.append(d)
    return out


def dismiss_uninteresting(
    result: GroupResult, frames: list[Frame], aesthetic: dict[str, float], cfg: Config
) -> GroupResult:
    """Auto select (aesthetic.select): a stack whose best shot scores below `min_score` is set aside
    whole: its best and runner-ups become rejected as uninteresting (the shots rejected by a check
    keep their reason). Not a bracket, not a stack whose best the user chose, nor one with a
    favourite or a shot with stars."""
    a = cfg.aesthetic
    best = result.frame_ids[0]
    score = aesthetic.get(best)
    if not (a.enabled and a.select) or result.kind == "bracket" or score is None or score >= a.min_score:
        return result
    if result.results[best].pinned or any(f.favorite or f.starred for f in frames):
        return result
    results = {
        fid: replace(r, role="rejected", reason="uninteresting") if r.role in ("best", "runner-up") else r
        for fid, r in result.results.items()
    }
    return replace(result, results=results, close_call=False)


def rank_brackets(
    frames: list[Frame], features: dict[str, Features], cfg: Config, pinned: str | None = None
) -> GroupResult:
    """An exposure bracket: kept whole, nothing rejected. In front: the user's pick (or a sole
    favourite), else the middle exposure; the others follow from dark to bright."""
    by_id = {f.id: f for f in frames}
    front_id: str | None = pinned if pinned in by_id else None
    if front_id is None and cfg.ranking.respect_favorites:
        favourites = [f for f in frames if f.favorite]
        if len(favourites) == 1:
            front_id = favourites[0].id
    is_pinned = front_id is not None
    front = by_id[front_id] if front_id else middle(frames)
    rest = sorted(
        (f for f in frames if f.id != front.id),
        key=lambda f: (f.exposure_ev is None, f.exposure_ev or 0.0, f.taken, f.name),
    )
    ordered = [front, *rest]
    ref = features.get(front.id)
    results: dict[str, FrameResult] = {}
    for rank, f in enumerate(ordered, start=1):
        feats = features.get(f.id)
        metrics: dict = {}
        if feats and ref:
            metrics["evVsBest"] = round(feats.exposure.key - ref.exposure.key, 2)
            metrics["clipHiPct"] = round(100 * feats.exposure.clip_hi, 1)
            metrics["clipLoPct"] = round(100 * feats.exposure.clip_lo, 1)
        if f.exposure_ev is not None and front.exposure_ev is not None:
            metrics["bracketEv"] = round(f.exposure_ev - front.exposure_ev, 1)
        results[f.id] = FrameResult(
            frame_id=f.id,
            role="bracket",
            reason=None,
            rank=rank,
            score=0.0,
            pinned=is_pinned and f.id == front.id,
            metrics=metrics,
        )
    return GroupResult(frame_ids=[f.id for f in ordered], results=results, kind="bracket")
