"""Eyes closed while laughing (checks.mark_laughs) and the faces listed for the cull view's
close-ups (ranking.face_list).

The face measurements are real ones (blink left/right, eye opening left/right, smile), taken with
the culler's models on photos from Wikimedia Commons and checked by eye."""

from dataclasses import replace

from conftest import asset

from culler.config import Config
from culler.frames import build_frames
from culler.models import ExposureStats, FaceInfo, Features
from culler.ranking import face_list, rank_group

CFG = Config()
GOOD = ExposureStats(key=CFG.lighting.target_key, clip_hi=0, clip_lo=0, range=5)

# A man laughing with his eyes shut ("Faces of Obangame Express 2023", public domain).
LAUGH_SHUT = ((0.42, 0.47), (0.13, 0.091), 0.66)
# A woman laughing, eyes open ("Mother Nature, Summer", Unsplash, CC0).
LAUGH_OPEN = ((0.31, 0.17), (0.183, 0.209), 0.92)
# A blink in the middle of a smile (a politician at a rally, CC BY-SA 4.0).
BLINK_SMILING = ((0.53, 0.57), (0.085, 0.055), 0.62)
# The same smile with open eyes, as in the shot before or after a blink.
SMILE_OPEN = ((0.20, 0.21), (0.203, 0.201), 0.62)
# Neutral, eyes open: the moment before the laugh.
NEUTRAL_OPEN = ((0.21, 0.15), (0.234, 0.243), 0.20)


def face(m, x: float = 0.0) -> FaceInfo:
    blink, ear, smile = m
    return FaceInfo((x, 10, 40, 50), 0.9, ((x + 10, 25), (x + 30, 25)), blink=blink, ear=ear, smile=smile)


def setup(specs):
    """specs: id -> (sharpness, [face measurements]); frames 1 s apart in id order."""
    ids = sorted(specs)
    fr = build_frames([asset(i, f"{i}.ARW", n) for n, i in enumerate(ids)], {}, {}, set()).frames
    feats = {
        i: Features(i, "raw", 200, 100, GOOD, s, [face(m, 50 * k) for k, m in enumerate(fs)])
        for i, (s, fs) in specs.items()
    }
    return fr, feats


def test_a_laugh_with_eyes_shut_is_not_a_blink():
    # Before the laugh the eyes were open but the face hardly smiled: nothing shows the laugh
    # with open eyes, so the shut eyes are the laugh's, and the shot stays.
    fr, ft = setup({"a": (1.0, [NEUTRAL_OPEN]), "b": (1.0, [LAUGH_SHUT])})
    r = rank_group(fr, ft, CFG)
    assert r.results["b"].role != "rejected"
    m = r.results["b"].metrics
    assert m["laughing"] == 1 and m["closed"] == 0
    assert "eyesLeast" not in m  # the laughing face isn't judged for half-blinks
    assert m["faceList"][0]["laughing"] is True and m["faceList"][0]["state"] == "closed"


def test_a_blink_in_the_middle_of_a_smile_is_still_caught():
    # The shot before has the same smile with open eyes: the closed eyes are a blink.
    fr, ft = setup({"a": (1.0, [SMILE_OPEN]), "b": (1.0, [BLINK_SMILING])})
    r = rank_group(fr, ft, CFG)
    assert r.best == "a"
    assert r.results["b"].reason == "eyes"
    assert "laughing" not in r.results["b"].metrics


def test_a_laugh_seen_with_open_eyes_elsewhere_is_a_blink():
    # Another shot of the moment has a face laughing as broadly with open eyes.
    fr, ft = setup({"a": (1.0, [LAUGH_OPEN]), "b": (1.0, [LAUGH_SHUT])})
    r = rank_group(fr, ft, CFG)
    assert r.results["b"].reason == "eyes"


def test_a_soft_shot_still_shows_the_smile_with_open_eyes():
    # The open-eyed smile is in a shot the sharpness check rejects: it still counts as proof.
    fr, ft = setup({"a": (0.3, [SMILE_OPEN]), "b": (1.0, [BLINK_SMILING]), "c": (1.0, [NEUTRAL_OPEN])})
    r = rank_group(fr, ft, CFG)
    assert r.results["a"].reason == "blur"
    assert r.results["b"].reason == "eyes"


def test_the_open_eyed_shot_still_wins_a_tie():
    # The laugh stays a runner-up; with nothing else between them, open eyes rank first.
    fr, ft = setup({"a": (1.0, [LAUGH_SHUT]), "b": (1.0, [replace_smile(LAUGH_SHUT, NEUTRAL_OPEN)])})
    r = rank_group(fr, ft, CFG)
    assert r.best == "b" and r.results["a"].role == "runner-up"


def replace_smile(smiling, eyes):
    """`eyes`' blink and eye opening with `smiling`'s smile minus the margin and a bit."""
    return eyes[0], eyes[1], smiling[2] - CFG.eyes.laugh_margin - 0.05


def test_laughs_can_be_turned_off():
    cfg = replace(CFG, eyes=replace(CFG.eyes, laughs=False))
    fr, ft = setup({"a": (1.0, [NEUTRAL_OPEN]), "b": (1.0, [LAUGH_SHUT])})
    r = rank_group(fr, ft, cfg)
    assert r.results["b"].reason == "eyes"


def test_runs_again_from_scratch():
    # The flag lives on the cached faces: a second ranking with laughs off clears it.
    fr, ft = setup({"a": (1.0, [NEUTRAL_OPEN]), "b": (1.0, [LAUGH_SHUT])})
    rank_group(fr, ft, CFG)
    off = replace(CFG, eyes=replace(CFG.eyes, laughs=False))
    assert rank_group(fr, ft, off).results["b"].reason == "eyes"


def test_face_list_left_to_right_as_shares_of_the_photo():
    fr, ft = setup({"a": (1.0, [SMILE_OPEN, NEUTRAL_OPEN]), "b": (1.0, [SMILE_OPEN, NEUTRAL_OPEN])})
    ft["a"].faces.reverse()  # found right to left
    rank_group(fr, ft, CFG)
    faces = face_list(ft["a"])
    assert [f["box"] for f in faces] == [[0.0, 0.1, 0.2, 0.5], [0.25, 0.1, 0.2, 0.5]]
    assert faces[0]["eyes"] == [0.1, 0.25]
    assert faces[0]["state"] == "open" and faces[0]["open"] == 73 and faces[0]["smile"] == 62
    m = rank_group(fr, ft, CFG).results["a"].metrics
    assert m["facesOn"] == "a" and len(m["faceList"]) == 2
