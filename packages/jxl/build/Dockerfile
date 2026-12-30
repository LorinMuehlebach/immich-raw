# Builds the JPEG XL decoder for WebAssembly (see ../README.md). From packages/jxl:
#   npm run build:jxl -w @immich-raw/jxl
# (it writes jxl.js and jxl.wasm to lib/, next to the files written by hand).
FROM emscripten/emsdk:5.0.7 AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends ninja-build \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /work
COPY build.sh decode.c ./
RUN bash build.sh

FROM scratch
COPY --from=build /out/ /
