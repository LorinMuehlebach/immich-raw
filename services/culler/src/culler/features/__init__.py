"""Per-photo measurements: exposure (of the photo, its faces and its people), sharpness, faces with
eye state and smile, people, animals, and a similarity embedding."""

from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import replace
from pathlib import Path
from typing import Any, Literal

from culler.config import Config
from culler.features.aesthetic import MODEL_FILE as AESTHETIC_FILE
from culler.features.aesthetic import AestheticScorer, TopiqScorer
from culler.features.embedding import ClipEmbedder, Embedder
from culler.features.exposure import measure_exposure
from culler.features.eyes import EyeStateDetector, MediaPipeEyes, classify_eyes
from culler.features.faces import FaceDetector, relevant_faces
from culler.features.image import decode_jpeg
from culler.features.people import PeopleDetector, relevant_animals, relevant_people
from culler.features.raw_exposure import measure_raw_exposure
from culler.features.sharpness import measure_sharpness_parts
from culler.model_files import EMBEDDING_FILES, EYES_FILES, PEOPLE_FILES, missing
from culler.models import Features
from culler.timing import Timings

log = logging.getLogger(__name__)

# Bump when a measurement changes, so cached features are recomputed.
# 2: RAW exposure from the RAW file. 3: faces, people and smiles measured apart. 4: animals.
# 5: the darkest and brightest 1 % and the coarse structure (marks for deletion).
# 6: faces found on a copy at most 1280 px long (faces.py), which finds some faces near the limits
# differently; the faces' exposure, sharpness and eyes follow them.
FEATURE_VERSION = 6
# Measurements of these versions taken on Immich's preview are brought up to date from the preview
# (`upgrade`) instead of measured again from scratch. Those taken on a RAW file need it again: the
# brightest 1 % of a RAW is only known from the RAW (Immich's preview is auto-brightened). None since
# version 6: `upgrade` keeps the faces, and those changed.
UPGRADABLE_VERSIONS: tuple[int, ...] = ()


class Analyzer:
    def __init__(
        self,
        cfg: Config,
        embedder: Embedder | None = None,
        faces: FaceDetector | None = None,
        eyes: EyeStateDetector | None = None,
        people: PeopleDetector | None = None,
        aesthetic: AestheticScorer | None = None,
        load_models: bool = True,
    ):
        self.cfg = cfg
        md = cfg.models_dir
        self.embedder = embedder
        self.faces = faces
        self.eyes = eyes
        self.people = people
        self.aesthetic = aesthetic
        # The runner sets a run's own timings here (the `timing` setting); off otherwise.
        self.timings = Timings()
        if not load_models:
            return
        if self.aesthetic is None and cfg.aesthetic.enabled:
            # Built into the Docker image from pyiqa's weights (scripts/export_topiq.py), not downloaded.
            path = md / AESTHETIC_FILE
            if not path.is_file():
                log.warning("aesthetic model missing in %s: the best shot is picked without it", md)
            else:
                try:
                    self.aesthetic = TopiqScorer(path, cfg.threads)
                except Exception:
                    log.exception("could not load the aesthetic model: the best shot is picked without it")
        if self.embedder is None:
            if missing(md, EMBEDDING_FILES):
                raise RuntimeError(f"CLIP model missing in {md}: run `culler fetch-models`")
            self.embedder = ClipEmbedder(md / "clip_visual.onnx", md / "clip_preprocess_cfg.json", cfg.threads)
        # Faces are found whether the eyes check is on or not: they also count for exposure and smiles.
        if self.faces is None or self.eyes is None:
            if missing(md, EYES_FILES):
                log.warning("face models missing in %s: no faces, eyes or smiles", md)
            else:
                try:
                    self.faces = self.faces or FaceDetector(
                        md / "yunet.onnx", cfg.eyes.detector_score, cfg.eyes.min_face_px
                    )
                    self.eyes = self.eyes or MediaPipeEyes(md / "face_landmarker.task")
                except Exception:  # mediapipe can fail to load on some platforms
                    log.exception("could not load the face models: no faces, eyes or smiles")
                    self.faces = self.eyes = None
        if self.people is None:
            if missing(md, PEOPLE_FILES):
                log.warning("people model missing in %s: people without a face are not found", md)
            else:
                try:
                    self.people = PeopleDetector(md / "efficientdet_lite0.tflite", cfg.subjects.labels)
                except Exception:
                    log.exception("could not load the people model: people without a face are not found")

    def close(self) -> None:
        for model in (self.eyes, self.people):
            close = getattr(model, "close", None)
            if close:
                close()
        self.eyes = self.people = None

    @property
    def eyes_available(self) -> bool:
        """Faces with eye state and smile can be measured."""
        return self.faces is not None and self.eyes is not None

    @property
    def people_available(self) -> bool:
        return self.people is not None

    def score_aesthetic(self, data: bytes) -> float | None:
        """TOPIQ's aesthetic score of Immich's preview (`data`), or None without the model."""
        if not self.aesthetic:
            return None
        t = self.timings
        with t.step("aesthetic/decode preview"):
            rgb = decode_jpeg(data)
        with t.step("aesthetic/TOPIQ"):
            return self.aesthetic.score(rgb)

    def _key(self, version: int, analysis: dict[str, Any]) -> str:
        payload = {"v": version, "eyes": self.eyes_available, "people": self.people_available, **analysis}
        return hashlib.sha1(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:16]

    @property
    def cache_key(self) -> str:
        """Changes whenever cached features would come out differently."""
        return self._key(FEATURE_VERSION, self.cfg.analysis_dict())

    @property
    def raw_file_key(self) -> str:
        """The cache key of features whose RAW exposure was measured on the RAW file, whatever this
        analyzer's `raw_source` (a chain measured exactly while the rest comes from previews)."""
        cfg = replace(self.cfg, lighting=replace(self.cfg.lighting, raw_source="file"))
        return self._key(FEATURE_VERSION, cfg.analysis_dict())

    @property
    def upgradable_keys(self) -> list[str]:
        """The keys UPGRADABLE_VERSIONS gave the same settings (3 didn't look for animals)."""
        keys = []
        for v in UPGRADABLE_VERSIONS:
            analysis = self.cfg.analysis_dict()
            if v < 4:
                analysis = {k: x for k, x in analysis.items() if k != "animals"}
            keys.append(self._key(v, analysis))
        return keys

    @staticmethod
    def can_upgrade(f: Features) -> bool:
        return f.exposure_source == "preview"

    def upgrade(self, f: Features, data: bytes) -> Features:
        """Older measurements of Immich's preview (`data`, the one `f` was measured on) brought up
        to date: the animals (version 3), the ends of the brightness and the coarse structure (4).
        Faces, eyes and the embedding stay as measured."""
        t = self.timings
        with t.step("measure/decode preview"):
            rgb = decode_jpeg(data)
        h, w = rgb.shape[:2]
        with t.step("measure/people, animals (EfficientDet)"):
            found = self.people.detect(rgb) if self.people else []
        animals = relevant_animals(found, self.cfg.subjects, w, h)
        boxes = [face.box for face in f.faces]
        with t.step("measure/exposure (preview)"):
            measured = measure_exposure(rgb, boxes, [b.box for b in f.bodies])
        with t.step("measure/sharpness"):
            sharp = measure_sharpness_parts(rgb, boxes, [a.box for a in animals])
        return replace(
            f,
            exposure=measured.photo,
            face_exposure=measured.faces,
            body_exposure=measured.people,
            animals=animals,
            subject_sharpness=sharp.subject,
            photo_coarse=sharp.coarse,
        )

    def analyse(
        self, data: bytes, asset_id: str, source: Literal["raw", "jpeg", "render"], raw_path: Path | None = None
    ) -> Features:
        """`data`: Immich's preview. `raw_path`: the RAW file, for exposure (see raw_exposure.py)."""
        t = self.timings
        with t.step("measure/decode preview"):
            rgb = decode_jpeg(data)
        faces = []
        if self.eyes_available:
            with t.step("measure/faces (YuNet)"):
                faces = relevant_faces(self.faces.detect(rgb), self.cfg.eyes)
            for face in faces:
                with t.step("measure/eyes, smile (landmarker, per face)"):
                    m = self.eyes.measure(rgb, face)
                if m is None:
                    continue
                face.blink, face.ear, face.yaw, face.pitch = m.blink, m.ear, m.yaw, m.pitch
                face.smile = m.smile
                face.state = classify_eyes(m, self.cfg.eyes)
        h, w = rgb.shape[:2]
        with t.step("measure/people, animals (EfficientDet)"):
            found = self.people.detect(rgb) if self.people else []
        bodies = relevant_people(found, self.cfg.people, w, h)
        animals = relevant_animals(found, self.cfg.subjects, w, h)
        boxes = [f.box for f in faces]
        body_boxes = [b.box for b in bodies]
        measured, exposure_source = None, "preview"
        if raw_path is not None:
            try:
                with t.step("measure/exposure (RAW file, LibRaw)"):
                    measured = measure_raw_exposure(raw_path, boxes, body_boxes, w, self.cfg.lighting.raw_headroom_ev)
                exposure_source = "raw"
            except Exception as e:  # a RAW LibRaw can't read: fall back to the preview
                log.warning("could not read the RAW file of %s (%s): measuring its preview", asset_id, e)
        if measured is None:
            with t.step("measure/exposure (preview)"):
                measured = measure_exposure(rgb, boxes, body_boxes)
        with t.step("measure/sharpness"):
            sharp = measure_sharpness_parts(rgb, boxes, [a.box for a in animals])
        with t.step("measure/embedding (CLIP)"):
            embedding = self.embedder.embed(rgb) if self.embedder else None
        return Features(
            asset_id=asset_id,
            source=source,
            width=w,
            height=h,
            exposure=measured.photo,
            sharpness=sharp.photo if sharp.face is None else sharp.face,
            faces=faces,
            embedding=embedding,
            exposure_source=exposure_source,
            bodies=bodies,
            face_exposure=measured.faces,
            body_exposure=measured.people,
            photo_sharpness=sharp.photo,
            face_sharpness=sharp.face is not None,
            animals=animals,
            subject_sharpness=sharp.subject,
            photo_coarse=sharp.coarse,
        )
