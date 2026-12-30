# @immich-raw/jxl

The JPEG XL decoder for DNG 1.7 raws whose raw image is JPEG XL (Compression 52546), as recent
Samsung and Apple phones and Adobe's DNG Converter write them. LibRaw can't decode JPEG XL, so the
editor decodes the tiles with this and gives LibRaw the file rewritten without JPEG XL
([packages/dng/src/jxl.ts](../dng/src/jxl.ts), wired up in
[packages/decoder/src/jxl.ts](../decoder/src/jxl.ts)).

It is [libjxl](https://github.com/libjxl/libjxl) 0.13.0, decoding only, with a small wrapper
([build/decode.c](build/decode.c)), built for WebAssembly without threads, so it runs on pages
without cross-origin isolation. It also loads in Node, for the tests. Lossless payloads come back as
the samples were stored (a 12-bit sample stays 0..4095, as the DNG's black and white levels count);
lossy (XYB) ones as linear sRGB floats.

`lib/` holds the built files and is committed, so a normal `npm ci && npm run build` needs no
Emscripten. The editor serves them unbundled at `/immich-raw/jxl/`.

| File | |
|---|---|
| `lib/jxl.js`, `lib/jxl.wasm` | libjxl and `build/decode.c` (built) |
| `lib/decode.js` | decodes codestreams with them (written by hand; the worker and the tests use it) |
| `lib/worker.js` | the editor's worker: codestreams in, pixels back (written by hand) |
| `lib/decode.d.ts`, `lib/jxl.d.ts` | types |

## Rebuilding

Needs Docker with BuildKit:

```sh
npm run build:jxl -w @immich-raw/jxl
```

[build/Dockerfile](build/Dockerfile) starts from `emscripten/emsdk:5.0.7` (as packages/libraw), and
[build/build.sh](build/build.sh) clones libjxl at v0.13.0 (commit `5a7da834`, checked) with its
submodules, builds its decoder library and links `build/decode.c`. It writes `jxl.js` and `jxl.wasm`
to `lib/` and takes about 2 minutes. Then run `npx vitest run packages/dng/src/jxl.test.ts` and
`node e2e/probe-jxl-dng.mjs`.

## Licences

libjxl is BSD-3-Clause with Google's patent grant; built into it are Highway (Apache-2.0),
Brotli (MIT) and skcms (BSD-3-Clause). See [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).
