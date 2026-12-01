"""Eye state from measurements taken on real stage photos (Wikimedia Commons, Dylan LeBlanc at
Orange Blossom Special 2025, CC BY-SA 4.0), checked by eye. Only the numbers are kept here."""

import numpy as np
import pytest

from culler.config import EyesConfig
from culler.features.eyes import EyeMeasure, classify_eyes, eye_aspect_ratio, eye_openness
from culler.features.faces import relevant_faces, yaw_proxy
from culler.models import FaceInfo

CFG = EyesConfig()

# (photo, blink left/right, eye opening left/right, yaw, pitch)
CLOSED = [
    ("02", (0.69, 0.66), (0.035, 0.187), -28, -36),
    ("04", (0.33, 0.35), (0.137, 0.129), 16, -10),
    ("06", (0.70, 0.49), (0.085, 0.070), -13, -27),
    ("11", (0.49, 0.48), (0.082, 0.072), 10, 5),
    ("20", (0.58, 0.47), (0.066, 0.167), -26, -34),
]
OPEN = [
    ("03", (0.14, 0.16), (0.250, 0.240), 4, -12),
    ("10", (0.40, 0.17), (0.199, 0.199), -15, -29),
    ("12", (0.08, 0.07), (0.301, 0.293), 10, -21),
    ("14", (0.23, 0.19), (0.204, 0.187), 13, -10),
    ("17", (0.26, 0.32), (0.256, 0.164), 28, 1),
    ("20b", (0.20, 0.29), (0.191, 0.233), -21, -26),
    ("21", (0.15, 0.34), (0.199, 0.241), -16, -23),
]


@pytest.mark.parametrize("photo,blink,ear,yaw,pitch", CLOSED)
def test_closed_eyes(photo, blink, ear, yaw, pitch):
    assert classify_eyes(EyeMeasure(blink, ear, yaw, pitch), CFG) == "closed"


@pytest.mark.parametrize("photo,blink,ear,yaw,pitch", OPEN)
def test_open_eyes(photo, blink, ear, yaw, pitch):
    assert classify_eyes(EyeMeasure(blink, ear, yaw, pitch), CFG) == "open"


def test_profile_faces_are_not_judged():
    # Photo 15: singing into the microphone, turned 60 degrees away.
    assert classify_eyes(EyeMeasure((0.14, 0.54), (0.644, 0.221), 60, -12), CFG) == "unknown"


def test_eye_aspect_ratio():
    pts = [(0.0, 0.0)] * 400
    pts[33], pts[133] = (0, 0), (30, 0)  # corners, 30 px apart
    pts[160], pts[144] = (10, -3), (10, 3)
    pts[158], pts[153] = (20, -3), (20, 3)
    assert eye_aspect_ratio(pts, (33, 160, 158, 133, 153, 144)) == pytest.approx(0.2)


def face(x, size, score=0.9, turned=0.0):
    eye_r, eye_l = (x + 0.3 * size, 50.0), (x + 0.7 * size, 50.0)
    nose = (x + (0.5 + turned) * size, 70.0)
    return FaceInfo((x, 20.0, size, size), score, (eye_r, eye_l, nose, (0, 0), (0, 0)))


def test_only_faces_that_matter():
    main, friend = face(0, 300), face(400, 120)
    tiny, bystander, turned, unsure = face(800, 30), face(900, 60), face(1000, 250, turned=0.3), face(1300, 250, 0.5)
    kept = relevant_faces([main, friend, tiny, bystander, turned, unsure], CFG)
    assert kept == [main, friend]
    assert abs(yaw_proxy(turned)) > CFG.max_yaw_proxy


# --- how open, 0 to 1 -----------------------------------------------------------------------------


@pytest.mark.parametrize("photo,blink,ear,yaw,pitch", CLOSED)
def test_closed_eyes_are_barely_open(photo, blink, ear, yaw, pitch):
    assert eye_openness(EyeMeasure(blink, ear, yaw, pitch), CFG) <= 0.25


@pytest.mark.parametrize("photo,blink,ear,yaw,pitch", OPEN)
def test_open_eyes_are_mostly_open(photo, blink, ear, yaw, pitch):
    assert eye_openness(EyeMeasure(blink, ear, yaw, pitch), CFG) >= 0.65


def test_smiling_eyes_stay_open():
    # Real portraits: a broad smile (0.86) narrows the eyes to 0.23, a neutral face measures 0.32.
    smiling = eye_openness(EyeMeasure((0.14, 0.14), (0.236, 0.233), 3, 9), CFG)
    neutral = eye_openness(EyeMeasure((0.08, 0.05), (0.332, 0.306), 18, 0), CFG)
    assert neutral == 1.0 and smiling >= 0.9
    assert neutral - smiling < CFG.max_open_gap


def test_a_turned_face_counts_its_nearer_eye():
    # Turned 52 degrees: the far eye, seen from the side, measures 0.615.
    assert eye_openness(EyeMeasure((0.1, 0.1), (0.615, 0.12), 52, 0), CFG) == pytest.approx(0.14, abs=0.01)
    assert eye_openness(EyeMeasure((0.1, 0.1), (0.615, 0.12), 10, 0), CFG) == 1.0  # facing the camera: averaged


def test_faces_are_found_on_a_smaller_copy_and_given_back_in_the_photos_pixels():
    from culler.features.faces import DETECT_EDGE, FaceDetector, detect_scale

    assert detect_scale(1440, 2160, 40) == DETECT_EDGE / 2160
    assert detect_scale(720, 1280, 40) == 1.0  # small enough already
    assert detect_scale(1440, 2160, 24) == 20 / 24  # a 24 px face stays at least 20 px

    class Stub:
        def setInputSize(self, size):
            self.size = size

        def detect(self, img):
            # One face at (100, 50), 40 x 60 px in the copy, its 5 landmarks, score 0.9.
            return None, np.array([[100, 50, 40, 60, *range(10), 0.9]], np.float32)

    det = FaceDetector.__new__(FaceDetector)
    det._det, det.min_face_px = Stub(), 40
    (face,) = det.detect(np.zeros((1440, 2160, 3), np.uint8))
    assert det._det.size == (1280, 853)
    fx, fy = 2160 / 1280, 1440 / 853
    assert face.box == pytest.approx((100 * fx, 50 * fy, 40 * fx, 60 * fy))
    assert face.landmarks[1] == pytest.approx((2 * fx, 3 * fy))
    assert face.score == pytest.approx(0.9)
