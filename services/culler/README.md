# Culler

Stacks bursts and re-takes in Immich, one stack per moment, puts the best shot in front and tags why
the others lost (lighting, sharpness, closed eyes). Exposure brackets are kept whole, and near-ties are
marked as close calls. How it decides, its settings and the command line:
[docs/culler.md](../../docs/culler.md). Setup next to Immich:
[Installation → the culler](../../docs/installation.md#optional-the-culler-auto-stack-and-best-pick).

## Version

The culler has its own version, `version` in [pyproject.toml](pyproject.toml), apart from the
editor's. Its images are tagged with it (`ghcr.io/lorinmuehlebach/immich-raw-culler:0.3.1` and `:0.3`),
and `GET /immich-raw/culler/api/v1/health` reports it. Up to 0.3.0 it had the editor's version.

When you change the culler, raise the version once per release (0.3.1 → 0.3.2 for a fix, 0.4.0 for
something new) and run `uv lock`. A change only to tests or Markdown needs none.
[.github/scripts/check-culler-version.sh](../../.github/scripts/check-culler-version.sh) compares
with the last release and fails if the culler changed under the old version; CI runs it on every
pull request into main.

## Development

Python 3.12 with [uv](https://docs.astral.sh/uv/):

```sh
uv sync
uv run pytest                       # unit tests (the RAW tests also need Node, for e2e/raw-burst.mjs)
uv run ruff check src tests && uv run ruff format src tests
CULLER_MODELS_DIR=<dir> uv run python -m culler fetch-models   # CLIP, YuNet, MediaPipe (~370 MB)
```

TOPIQ's aesthetic model (`topiq_iaa.onnx`) isn't downloaded by `fetch-models`: the Docker build
exports it from pyiqa's weights with PyTorch. To have it outside Docker, in an environment with
`torch`, `pyiqa==0.1.16` and `onnxscript`:

```sh
python scripts/export_topiq.py cfanet_iaa_ava_res50-3cd62bb3.pth <models dir>/topiq_iaa.onnx
```

The weights are at
`https://huggingface.co/chaofengc/IQA-PyTorch-Weights/resolve/main/cfanet_iaa_ava_res50-3cd62bb3.pth`.
Without the file the culler runs as before, without the aesthetic score.

To run it against the test Immich, see [e2e/README.md](../../e2e/README.md#the-culler).

Layout of `src/culler/`:

- **Measuring:** `features/` — exposure (on the RAW file for RAWs; photo, faces and people apart),
  sharpness (eyes, animal or photo), faces with eyes and smiles, people and animals (`people.py`), CLIP
  embedding, and TOPIQ's aesthetic score (`aesthetic.py`, only for the shots that pass every check).
- **Deciding (pure, tested on their own):**
  - `frames.py`: captures;
  - `brackets.py`: exposure brackets;
  - `grouping.py`: scenes and their moments;
  - `checks.py`, `ranking.py`: the best shot, close calls, and what the culler would pick instead of
    yours;
  - `suggest.py`: settings that would agree with your picks;
  - `planner.py`: what to change in Immich, and undo.
- **Doing:** `immich.py` holds every Immich route. Around it:
  - `executor.py` applies the changes;
  - `runner.py` runs everything in order;
  - `store.py` is the SQLite state in `/data`.
  - `timing.py`: how long each step took (`culler run --time`, `CULLER_TIMING`).
- **Serving:**
  - `api.py`, `auth.py`: the HTTP API, behind the proxy at `/immich-raw/culler/`;
  - `watcher.py`: new uploads;
  - `service.py`: one worker thread;
  - `__main__.py`: the command line.
- **Tooling:** `scripts/make_burst.py` makes the test bursts for `e2e/cull.mjs`.
