# syntax=docker/dockerfile:1.7
# Culler container: HTTP API + upload watcher, models baked in.
# Build from this folder:
#   docker build -t immich-culler services/culler

FROM python:3.12-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.12.12 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev

FROM build AS models
# Downloads are checked against the hashes pinned in src/culler/model_files.py.
RUN CULLER_MODELS_DIR=/models /app/.venv/bin/python -m culler fetch-models

FROM python:3.12-slim AS aesthetic
# TOPIQ's aesthetic model (pyiqa's topiq_iaa_res50), exported to ONNX with PyTorch here: the image
# only gets the .onnx and runs it with onnxruntime (src/culler/features/aesthetic.py).
COPY --from=ghcr.io/astral-sh/uv:0.12.12 /uv /usr/local/bin/uv
ENV UV_PYTHON_DOWNLOADS=never VIRTUAL_ENV=/export
# pyiqa imports the GUI build of OpenCV.
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
 && rm -rf /var/lib/apt/lists/* \
 && uv venv /export \
 && uv pip install --index-url https://download.pytorch.org/whl/cpu torch==2.15.0 torchvision==0.29.2 \
 && uv pip install pyiqa==0.1.16 onnxscript==0.7.2 onnxruntime==1.32.0
# The weights pyiqa itself downloads for topiq_iaa_res50.
ADD --checksum=sha256:3cd62bb33f9933ed7c6e3d5e79129e81c898eba78b7a2af516a0b0b974616975 \
    https://huggingface.co/chaofengc/IQA-PyTorch-Weights/resolve/main/cfanet_iaa_ava_res50-3cd62bb3.pth /weights.pth
COPY scripts/export_topiq.py /export_topiq.py
RUN mkdir /models && /export/bin/python -W ignore /export_topiq.py /weights.pth /models/topiq_iaa.onnx

FROM python:3.12-slim
# MediaPipe loads EGL/GLES at import, even when it runs on the CPU.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libegl1 libgles2 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 1001 --home-dir /data culler && mkdir -p /data && chown culler /data
WORKDIR /app
COPY --from=build /app /app
COPY --from=models /models /models
COPY --from=aesthetic /models/topiq_iaa.onnx /models/topiq_iaa.onnx
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    CULLER_DATA_DIR=/data \
    CULLER_MODELS_DIR=/models \
    OPENBLAS_NUM_THREADS=2 \
    OMP_NUM_THREADS=2
USER culler
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/immich-raw/culler/api/v1/health', timeout=4)"
CMD ["python", "-m", "culler", "serve"]
