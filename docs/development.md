# Development

Everything runs locally against a throwaway Immich in Docker:

```sh
npm install
npm run build                                          # builds the button script and the editor
docker compose -f e2e/docker-compose.immich.yml up -d  # test Immich on http://127.0.0.1:8088
node scripts/fetch-samples.mjs <folder>                # five CC0 sample RAWs (~320 MB)
node e2e/seed.mjs <folder>                             # uploads them
```

Open http://127.0.0.1:8088 and log in with `admin@example.com` / `raw-editor-e2e`. `npm run dev` starts
the editor with hot reload on http://localhost:5173/immich-raw/, using the test Immich's API.

The [try-it demo](../deploy/demo/README.md) is the same instance from the published images, with the
photos already uploaded; `deploy/demo/compose.build.yml` builds it from a checkout instead.

- `npm test`: unit tests (vitest); `npm run check`: type checks.
- `npm run build:standalone`: the editor without Immich as a static site, in
  `apps/editor/dist-standalone/` ([docs/standalone.md](standalone.md)); `IMMICH_RAW_BASE` sets the
  path it is served under (default `/immich-raw/`). `npm run dev` has it at
  http://localhost:5173/immich-raw/?local. [pages.yml](../.github/workflows/pages.yml) publishes it
  to GitHub Pages on every merge into `main`, under the path Pages serves it at (`/immich-raw/`, or
  `/` with a custom domain).
- `node e2e/probe-versions.mjs`: renders the recipes every edit version saved
  (`packages/recipe/src/fixtures/versions/`) with the current WebGL2 pipeline in headless Chromium
  and compares them with that version's golden pixels. Run it after any change to rendering; see
  "Edit versions" in [CLAUDE.md](../CLAUDE.md). Needs `npx playwright-core install chromium` once.
- `node e2e/probe-pipeline.mjs`: renders synthetic images with the WebGL2 pipeline in headless
  Chromium, without Immich (creative LUT, DNG lens shading). Needs `npx playwright-core install
  chromium` once; it runs on software WebGL (SwiftShader).
- `node e2e/probe-editor-offline.mjs [screenshot.png]`: the editor on a small synthetic DNG with a
  mocked Immich API (lens shading from a GainMap, creative LUT, preset Amount, Copy image).
- `node e2e/probe-geotag.mjs [screenshot.png]`: the geotag page with a mocked Immich API.
- `node e2e/probe-heal.mjs [screenshot.png]`: Spot removal on a synthetic DNG with a mocked Immich:
  a click heals a dot (in the export too), the source drags, Delete and undo work.
- `node e2e/probe-depth.mjs [mask.png] [lens-blur.png]`: Depth Range masks and Lens Blur with the
  real depth model (downloaded from Hugging Face once) on a DNG made from a docs screenshot.
- `node e2e/probe-review.mjs [screenshot.png]`: the cull view with a mocked Immich (captures,
  keys, keep, marks, trash and undo).
- `node e2e/probe-denoise.mjs [screenshot.png]`: AI Denoise (Detail panel) with the real model on a
  noisy DNG made the same way: Compute, the amount, an export and the kept result after a reload
  (under a minute on the CPU). The model comes from `node scripts/fetch-rawnind.mjs` (run by
  `npm run dev` and `npm run build`).
- `node e2e/smoke.mjs <out-dir>`: end-to-end test (open, edit, save, export, reopen, re-save).
- `node e2e/probe-ai-masks.mjs <out-dir> <asset-id>`: the AI masks on one photo, then an export
  (needs internet for the models).
- `node e2e/probe-profiles.mjs <out-dir> <asset-ids>`: the profiles: the tone-only ones against a
  baseline build, the Fujifilm Provia look against a RAF's own JPEG, contact sheets
  ([e2e/README.md](../e2e/README.md#variants)).
- `node e2e/probe-hdr.mjs <out-dir>`: Merge to HDR on a generated bracket, against the editor's
  Vite dev server on port 5183 (no Immich needed): exposures, alignment, noise, kept highlights and
  the DNG decoding back; writes the reference shot and the merged photo as PNGs.
- `node e2e/export.mjs <out-dir>`: the export options (PNG, TIFF, print size, file names), an album
  export as a ZIP (two photos at once), the export button for photos selected in Immich (including
  select all), a saved edit exported from its RAW, WebP, AVIF and JPEG XL with their metadata, and a
  logo watermark.
- `node e2e/probe-colour.mjs <out-dir> [--baseline]`: exports in sRGB, Display P3, Adobe RGB,
  ProPhoto and 16 bits. Run `--baseline` with a build from before a renderer change; without it,
  the sRGB export must be unchanged and the other spaces must show the same picture.
- `node e2e/bench-export.mjs <out-dir> [mixed|xt30] [1,2,4,8,16] [preset] [format]`: times the batch
  export at several photos at once and samples the browser's memory
  ([Export](#export)); `format` changes the preset's file type (e.g. `avif`).
- `node e2e/probe-open-speed.mjs <out-dir> [sony,canon,fuji]`: the median time until a photo shows,
  downloaded, from the caches and as the prefetched neighbour, with the editor's own `immich-raw:*`
  step timings (also in the DevTools Performance panel). `IMMICH_URLS=a,b` compares two builds
  ([e2e/README.md](../e2e/README.md#variants)).
- `node e2e/probe-decoder-compare.mjs <samples-dir>`: decodes the samples with `packages/libraw/lib`
  and the npm libraw-wasm build it replaced, checks the bytes are the same and times both.
- `node e2e/screenshots.mjs [section ...]`: regenerates the screenshots of the guides in `docs/`
  ([e2e/README.md](../e2e/README.md#screenshots)).
- Culler:
  - `cd services/culler && uv run pytest`: its unit tests;
  - `node e2e/culler-up.mjs`: starts it next to the test Immich;
  - `node e2e/cull.mjs <out-dir>`: its end-to-end test, on RAW and JPEG bursts.
- [e2e/README.md](../e2e/README.md) describes the test setup; [deploy/README.md](../deploy/README.md) the
  deployment files.

Project layout:

- `apps/editor/`: the Svelte editor.
- `packages/`:
  - `ai`: AI masks (the models, the worker that runs them, turning their output into masks);
  - `decoder`: RAW decoding with LibRaw;
  - `libraw`: LibRaw for WebAssembly (libraw-wasm built without threads, see its README);
  - `pipeline`: WebGL2 renderer, colour maths;
  - `recipe`: edit settings;
  - `xmp`: Lightroom import/export;
  - `lens`: Lensfun profiles, DNG lens data, CA measurement;
  - `dng`: DNG writer;
  - `geo`: GPS tracks (GPX, KML, TCX) and matching them to capture times;
  - `inject`: the Immich button.
- `services/`:
  - `culler`: the optional culler (Python);
  - `editor-mcp`: the optional MCP server, for AI agents (Node).
- `deploy/`: Dockerfile, reverse-proxy snippets, optional HTTPS and the try-it demo.
- `e2e/`: test Immich, seed, smoke-test, probe and screenshot scripts.
- `scripts/`: `fetch-rawnind.mjs` (AI Denoise's model, fetched by `npm run dev` and `npm run build`)
  and `fetch-samples.mjs` (the sample RAWs).
- `licenses/`: third-party licence texts.
- `docs/`: the guides for each feature, the roadmap and this page.

## Decisions and measurements

Why things are the way they are, with the numbers behind them. Unless noted, measured on a laptop
with an AMD Ryzen 7 7840U (8 cores, 16 threads), 32 GB of RAM and the integrated Radeon 780M, in
headless Edge, on the five sample RAWs. Decode times vary by up to 2× between runs: read them as
ranges.

### Decoding

- **LibRaw settings** (`packages/decoder/src/libraw.ts`): linear camera RGB, 16 bits, as-shot white
  balance, no auto brightening, no rotation. `gamm` must be a 6-value array (`[1, 1, 0, 0, 0, 0]`):
  the wrapper ignores shorter ones and the output stays gamma-encoded. With `highlight: 1`, channel
  c clips at exactly 65535 · mul_c / max(mul), which highlight reconstruction relies on.
- **Half size first:** editing starts on a half-size decode (1–3 s at 40–61 MP; most of it is
  unpacking the file). The full-resolution decode, for 100 % zoom, saving and export, runs in the
  background: 5–7 s for Bayer files.
- **Demosaic:** AHD for Bayer sensors (DHT took twice as long and more memory). X-Trans uses
  quality 2 (about 15 s at 40 MP); 3-pass Markesteijn (about 33 s) only for the best-quality lossy
  DNG.
- **Memory:** a 61 MP decode peaks at about 2.4 GB of browser memory; ending the worker frees it,
  so each decode gets its own worker.
- **Single-threaded build:** `packages/libraw` drops libraw-wasm's pthreads link, so the editor runs
  on plain HTTP. Same bytes and same speed as the npm build. Why a multi-threaded build isn't done:
  [packages/libraw/README.md](../packages/libraw/README.md#not-done-a-multi-threaded-build).
- **Decoding in parts** (LibRaw's `cropbox`, one worker per part) made Bayer full decodes 0.5–0.65×
  as long with 2 parts, but not the half-size decode, and X-Trans only 0.83×. Part edges have to be
  aligned in raw coordinates (`top_margin + y`), and a full CR3 is 8191×5463 while its metadata says
  8190×5462. Not built.
- **JPEG:** the browser's own encoder (`convertToBlob`, 1.4 s at 45 MP) is the default; jSquash
  (5.5–19 s) is the fallback.

### Opening a photo

- **Over HTTPS the browser keeps** the originals and their decoded half-size images, packed
  (`apps/editor/src/lib/immich/pixel-pack.ts`: the low and high bytes apart, gzipped, 1.5–1.8×
  smaller), in 800 MB shared between them (`photo-cache.ts`). A photo opened before shows after
  about 0.6–1.2 s instead of 2–3.6 s.
- **The filmstrip's neighbours** (two on each side) are downloaded and decoded in the background
  after the open photo's full decode (`prefetch.ts`); not on plain HTTP, with Data Saver, on a
  mobile network or under 4 GB of device memory. ← and → switch photos inside the page
  (`Editor.switchPhoto`), in 0.5–0.9 s for a prefetched photo.
- **In a new browser profile** compiling the shaders takes 2.7–3.7 s, once.
- **Ideas not built yet,** roughly by gain for the effort: unpack once for the half and the full
  decode (0.5–2.5 s repeated today); in a batch export, build the analysis proxy from the full
  image instead of a second, half-size decode (1–2.5 s per photo); keep the neighbours' decoded
  images unpacked in memory (0.25 s per switch, 40–90 MB each); download the original while a RAW is
  shown in Immich's viewer; compile the shaders with `KHR_parallel_shader_compile`.

### Export

`e2e/bench-export.mjs`, preset High (full size, JPEG 95), originals already cached:

| Photos at once | 16 × Fuji X-T30 (26 MP) | 8 RAWs of 40–65 MP |
|---|---|---|
| 1 | 270 s, 3.4 GB | 139 s, 4.3 GB |
| 2 | 129 s, 3.9 GB | 80 s, 5.0 GB |
| 4 | 69 s, 4.3 GB | 51 s, 6.4 GB |
| 8 | 66 s, 7.0 GB | 40 s, 10.9 GB |

- Up to 4 at once the time falls almost in proportion; beyond it the GPU render and the page's own
  work (resize, sharpen, encode), one photo at a time, become the limit. 16 at once was slower than
  8 (10.7 GB, the system started paging).
- Each photo in progress adds about 0.5 GB (26 MP) to 1 GB (40–65 MP) of browser memory. Hence the
  default (`apps/editor/src/lib/export/parallel.ts`): 4 on a computer, 2 on a phone or tablet, 1
  under 4 GB of device memory.
- Over plain HTTP every export downloads every original again (no cache): 4 at once took 10 %
  longer with Immich on the same computer.
- Not built yet: resize, sharpen and encode in workers, so that more than 4 at once keeps paying off.

### AI models

All run in the browser with onnxruntime-web (WebGPU when the browser has it; on the CPU up to 4
threads on cross-origin isolated pages, one on plain HTTP) or MediaPipe. They had to have a
permissive or AGPL-compatible licence and be downloadable with CORS headers.

- **Subject, Background:** IS-Net general (int8, 44 MB). ormbg took two houses for the subject;
  BiRefNet_lite needed an 800 MB buffer and failed.
- **Sky, Landscape:** UperNet ConvNeXt-Tiny on ADE20K (238 MB) at 512 px: the full sky with clouds,
  and houses, water, grass, trees, mountains, ground. DETR panoptic was patchy. ADE20K has no snow:
  snow is found by colour inside ground, mountain and vegetation.
- **People and their parts:** MediaPipe's selfie multiclass model in 256 px tiles over each person
  UperNet finds, plus the face landmarker on each face crop (its own detector misses small faces).
- **Objects:** SlimSAM-77 for clicks; IS-Net on the box (plus 10 %) for boxes, because this SlimSAM
  export takes no box prompt.
- **Depth Range, Lens Blur:** Depth Anything V2 Small (int8, 27 MB) at 770 px on the long side
  (sharper than 518 around thin things; about 2.7 s on 4 CPU threads). Its relative depth is spread
  between its 1st and 99th percentile per photo.
- **AI Denoise:** darktable's RawNIND UtNet2, the linear model, on the full-resolution decode
  (`packages/ai/src/denoise/rawnind.ts`). It covers X-Trans and needs no change to the decode. On a
  24 MP photo about 20 s with WebGPU and 7 minutes on 4 CPU threads, against about 16 minutes even
  with WebGPU for SCUNet, which it replaced (SCUNet scored 0.5–2 dB higher, but made flat areas waxy).
  The output's gain drifts 5–11 % in the deepest shadows, so each tile is pulled back to the input's
  local mean. GitHub release assets have no CORS headers, so the model ships with the editor
  (`scripts/fetch-rawnind.mjs`, pinned by SHA-256).
- **AI Upscale:** Real-ESRGAN general x4v3 (5 MB) as Sharp: crisp edges, 5.4 s per megapixel on
  WebGPU. RealPLKSR (darktable's upscaler, 30 MB) as Natural: keeps texture, about 5× slower. On one
  CPU thread Real-ESRGAN takes about 80 s per megapixel, so plain HTTP is limited to crops.
- **Lightroom's AI mask codes** aren't documented by Adobe. The ones used (MaskSubType 1 subject,
  2 sky, 3 with MaskSubCategoryID for a part of everyone, 0 with 50001–50008 for landscape) were
  recorded from real catalogs by a Lightroom Classic plugin (Automaat/lightroom-mcp), and haven't
  been checked against a sidecar with AI masks yet.

### Without Immich

- **A stand-in for Immich's API, not a second code path** (`apps/editor/src/lib/standalone/`):
  the editor makes about 35 kinds of SDK calls across 25 files. The page's `fetch` answers `/api`
  from IndexedDB instead, so the filmstrip, drafts, virtual copies, snapshots, history and flags
  run unchanged; `local-api.test.ts` drives it through the real SDK. A search filter on a field it
  doesn't know matches nothing rather than everything. Writes run one at a time: two at once (3
  then X) each wrote back the photo record the other was changing.
- **IndexedDB, not OPFS**, for the photos: it works on plain HTTP too, and the photos must not be
  evicted like the OPFS photo cache. The download path doesn't copy a standalone original into
  that cache as well.
- **Adding a photo** reads only the EXIF and LibRaw's embedded preview, no decode: a 45 MP NEF is
  in the list in 0.5–2 s (headless Chromium with software WebGL, in the dev container).
- **GitHub Pages** sends no cross-origin isolation headers; the editor doesn't need them.

### Immich behaviour relied on

Checked against Immich 3.4.0 (`e2e/docker-compose.immich.yml`, with Immich's CSP on and off):

- An upload's `metadata` field (as a JSON string) is readable right away; values up to 4 MB are
  accepted (16 MB fails), far above the recipe's budget.
- Immich's own sidecar writes keep Lightroom's `crs:` data.
- `createStack(ids)` makes `ids[0]` the primary and absorbs every stack whose primary is in `ids`. A
  non-primary passed without its primary is moved and leaves its old stack with one photo. A stack
  left with one photo isn't deleted; its primary can't be removed; `updateStack` only accepts a
  member as primary.
- A duplicate upload of a trashed photo returns the same id, still trashed.
- `rating: -1` is accepted but empty again about 2 s later (Immich re-reads the sidecar and keeps
  1–5 only), so rejects are tags, not ratings.
- Search results don't carry `stack`, `tags` or `exifInfo`; `GET /assets/{id}` does. `PUT /tags`
  with `A/B/C` creates the parents.
- Immich renders RAW previews with LibRaw's automatic brightness: a frame 1.5 stops darker gets the
  same preview. The culler measures RAW exposure on the RAW file.
- `size=fullsize` thumbnails are the same as `preview` unless full-size previews are turned on.

