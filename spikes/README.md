# Spikes

Throwaway experiments for milestone M0. Results are in [../docs/spike-results.md](../docs/spike-results.md).
Run `npm install` in the repo root first.

## decode-bench

Benchmarks libraw-wasm, the WebGL2 proxy and JPEG encoding in headless Microsoft Edge
(Playwright, `channel: 'msedge'`; set `BROWSER_CHANNEL=chrome` to use Chrome instead).

```sh
cd spikes/decode-bench
node fetch-samples.mjs <samples-dir>           # ~320 MB of CC0 RAWs; keep this outside OneDrive
node run-bench.mjs <samples-dir> <out-dir>     # decode timings, clip points, memory, previews
Q=0,1,2 node run-bench.mjs <samples-dir> <out-dir> fuji   # compare demosaic quality levels
Q= WARM=1 TILES=2 node run-bench.mjs <samples-dir> <out-dir>  # worker start-up, decodes split in stripes
node run-gpu.mjs <samples-dir> <out-dir> sony-a7rv.ARW     # WebGL2 proxy frame times
node run-page.mjs encode <samples-dir> <out-dir>           # color check + JPEG encode times
```

To try the GPU page by hand: `SAMPLES_DIR=<samples-dir> npx vite` in `spikes/decode-bench`, then open
`http://localhost:5173/gpu.html` and drag the sliders.

## immich-api

Checks the Immich behaviour the save flow and inject script depend on. It runs against the throwaway
instance in `e2e/` (Immich v3.3.6 behind nginx on http://127.0.0.1:8088; admin `admin@example.com` /
`raw-editor-e2e`):

```sh
docker compose -f e2e/docker-compose.immich.yml up -d            # IMMICH_HELMET_FILE=true for the CSP variant
node spikes/immich-api/check.mjs <raw-file> <jpeg-file> <out-dir> [label]
docker compose -f e2e/docker-compose.immich.yml stop             # pause; `down -v` deletes it and its data
```

## depth

Depth Anything V2 Small in the browser (ONNX Runtime Web, WASM): timings, output size and a
greyscale PNG of the depth map ([results](../docs/spike-results.md#depth-range-depth-model-2026-11-29)).

```sh
node spikes/depth/run.mjs docs/images/masks/ai-landscape.jpg depth.png 770 0.16,0.14,0.785,0.81
```

## denoise

SCUNet (real-photo denoising) in the browser (ONNX Runtime Web, WASM): timings, PSNR on a noisy copy
of a docs screenshot, and the noisy and denoised PNGs
([results](../docs/spike-results.md#ai-denoise-model-2026-11-29)).

```sh
node spikes/denoise/run.mjs /tmp/dn 3200 256
```

## raw-denoise

RawNIND UtNet2 (darktable's raw denoiser: Bayer mosaic and linear Rec.2020 models) in the browser,
next to SCUNet: PSNR/SSIM on noise added to a clean RAW mosaic (written as a DNG, decoded by our
LibRaw), a real high-ISO crop, side-by-side PNGs and timings on WASM or WebGPU
([results](../docs/spike-results.md#ai-denoise-on-the-raw-rawnind-2026-12-11)). The models dir
holds `model_bayer.onnx` and `model_linear.onnx` (unzipped from darktable-ai's
`rawdenoise-nind.dtmodel`) and SCUNet's `scunet_color_real_psnr.onnx(.data)`.

```sh
FX=0.35 FY=0.55 node spikes/raw-denoise/run.mjs <models-dir> /tmp/rdn --synthetic <clean ISO 100 RAW> --real <high-ISO RAW> --webgpu
```
