#!/usr/bin/env bash
# Builds the JPEG XL decoder (libjxl v0.13.0, decoding only) and build/decode.c for WebAssembly,
# inside build/Dockerfile (Emscripten 5.0.7, as packages/libraw). No threads, so it runs on pages
# without cross-origin isolation; it also loads in Node, for the tests. The result goes to /out:
# jxl.js and jxl.wasm.
set -euo pipefail

REPO=https://github.com/libjxl/libjxl.git
TAG=v0.13.0
COMMIT=5a7da83447212fe4900fc29ce97430b881caa67e
here=$(pwd)

git clone --branch "$TAG" --depth 1 --recurse-submodules --shallow-submodules "$REPO" libjxl
if [ "$(git -C libjxl rev-parse HEAD)" != "$COMMIT" ]; then
  echo "Tag $TAG is not commit $COMMIT any more" >&2
  exit 1
fi

emcmake cmake -S libjxl -B libjxl/build -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF \
  -DBUILD_TESTING=OFF \
  -DJPEGXL_ENABLE_TOOLS=OFF \
  -DJPEGXL_ENABLE_EXAMPLES=OFF \
  -DJPEGXL_ENABLE_MANPAGES=OFF \
  -DJPEGXL_ENABLE_BENCHMARK=OFF \
  -DJPEGXL_ENABLE_DOXYGEN=OFF \
  -DJPEGXL_ENABLE_JNI=OFF \
  -DJPEGXL_ENABLE_SJPEG=OFF \
  -DJPEGXL_ENABLE_OPENEXR=OFF \
  -DJPEGXL_ENABLE_JPEGLI=OFF \
  -DJPEGXL_ENABLE_TRANSCODE_JPEG=OFF \
  -DJPEGXL_ENABLE_SKCMS=ON \
  -DCMAKE_C_FLAGS='-O3 -msimd128' \
  -DCMAKE_CXX_FLAGS='-O3 -msimd128'
B=libjxl/build
# The decoder-only library when this release has one (jxl_dec), else the whole of it.
targets=$(ninja -C "$B" -t targets all | sed -n 's/: .*//p')
echo "$targets" | grep -E '^(jxl|jxl_dec|jxl_cms)$' || true
dec=jxl_dec
echo "$targets" | grep -qx jxl_dec || dec=jxl
ninja -C "$B" "$dec" jxl_cms
lib() {
  local f
  f=$(find "$B" -name "$1" | head -n 1)
  [ -n "$f" ] || { echo "$1 not built" >&2; exit 1; }
  echo "$f"
}

mkdir -p /out
emcc -O3 -msimd128 -I libjxl/lib/include -I "$B/lib/include" "$here/decode.c" \
  "$(lib "lib$dec.a")" "$(lib libjxl_cms.a)" "$(lib libhwy.a)" "$(lib libbrotlidec.a)" "$(lib libbrotlicommon.a)" \
  -o /out/jxl.js \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker,node -sEXPORT_NAME=createJxl \
  -sEXPORTED_FUNCTIONS=_jxl_decode,_jxl_width,_jxl_height,_jxl_channels,_jxl_bits,_jxl_colorimetric,_jxl_pixels,_jxl_release,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU16,HEAPF32 \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=32MB -sFILESYSTEM=0 -sASSERTIONS=0 \
  -lc++ -lc++abi
emcc --version | head -n 1
sha256sum /out/*
