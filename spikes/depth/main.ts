// Spike: Depth Anything V2 Small (ONNX, int8) in the browser with onnxruntime-web (WASM).
// Runs on an image URL and reports timings, the output size and the depth by image band.
import { toTensor } from '../../packages/ai/src/image.ts';
import * as ort from 'onnxruntime-web';

const MODEL = 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_quantized.onnx';

async function rgba(url: string) {
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  return { width: bmp.width, height: bmp.height, data: g.getImageData(0, 0, bmp.width, bmp.height).data };
}

/** Long side `side`, both sides multiples of 14 (the ViT patch size). */
function inputSize(w: number, h: number, side: number): [number, number] {
  const k = side / Math.max(w, h);
  const m = (v: number) => Math.max(14, Math.round((v * k) / 14) * 14);
  return [m(w), m(h)];
}

async function run(url: string, side = 518, crop: [number, number, number, number] | undefined, ortBase: string) {
  ort.env.wasm.wasmPaths = ortBase;
  ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency) : 1;
  const t0 = performance.now();
  const bytes = new Uint8Array(await (await fetch(MODEL)).arrayBuffer());
  const t1 = performance.now();
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  const t2 = performance.now();
  let img = await rgba(url);
  if (crop) {
    const [x0, y0, x1, y1] = crop.map((v, i) => Math.round(v * (i % 2 ? img.height : img.width)));
    const c = new OffscreenCanvas(x1! - x0!, y1! - y0!);
    const g = c.getContext('2d')!;
    g.putImageData(new ImageData(img.data, img.width, img.height), -x0!, -y0!);
    img = { width: c.width, height: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
  }
  const [w, h] = inputSize(img.width, img.height, side);
  const x = toTensor(img, w, h, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  const feeds = { [session.inputNames[0]!]: new ort.Tensor('float32', x, [1, 3, h, w]) };
  const t3 = performance.now();
  const out = await session.run(feeds);
  const t4 = performance.now();
  const o = out[session.outputNames[0]!]!;
  const d = o.data as Float32Array;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of d) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const [oh, ow] = o.dims.slice(-2) as [number, number];
  // Mean normalised depth (1 = nearest) of the top, middle and bottom thirds.
  const band = (y0: number, y1: number) => {
    let s = 0;
    let n = 0;
    for (let y = Math.floor(y0 * oh); y < Math.floor(y1 * oh); y++) for (let xx = 0; xx < ow; xx++) (s += (d[y * ow + xx]! - lo) / (hi - lo)), n++;
    return Math.round((s / n) * 1000) / 1000;
  };
  // Greyscale PNG of the map, for looking at.
  const c = new OffscreenCanvas(ow, oh);
  const g = c.getContext('2d')!;
  const id = g.createImageData(ow, oh);
  for (let i = 0; i < ow * oh; i++) {
    const v = Math.round(((d[i]! - lo) / (hi - lo)) * 255);
    id.data.set([v, v, v, 255], i * 4);
  }
  g.putImageData(id, 0, 0);
  const png = await c.convertToBlob({ type: 'image/png' });
  const pngBytes = new Uint8Array(await png.arrayBuffer());
  let bin = '';
  for (let i = 0; i < pngBytes.length; i += 0x8000) bin += String.fromCharCode(...pngBytes.subarray(i, i + 0x8000));
  const b64 = btoa(bin);
  return {
    threads: ort.env.wasm.numThreads,
    image: [img.width, img.height],
    input: [w, h],
    inputs: session.inputNames,
    outputs: session.outputNames,
    outDims: o.dims,
    range: [lo, hi],
    thirds: [band(0, 1 / 3), band(1 / 3, 2 / 3), band(2 / 3, 1)],
    ms: { download: Math.round(t1 - t0), session: Math.round(t2 - t1), run: Math.round(t4 - t3) },
    png: b64,
  };
}

(globalThis as { __run?: typeof run }).__run = run;
