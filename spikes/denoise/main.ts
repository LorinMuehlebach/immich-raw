// Spike: SCUNet (color, real, PSNR) in the browser with onnxruntime-web (WASM): denoises a
// noisy copy of an image tile by tile and reports timings and the PSNR against the clean image.
import * as ort from 'onnxruntime-web';

const REV = 'https://huggingface.co/Heliosoph/scunet-onnx/resolve/6d11417ee2fbcc73783c502a238ac115097754fe';

async function rgba(url: string, crop: number[], w: number, h: number) {
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  const [x0, y0, x1, y1] = crop;
  g.drawImage(bmp, x0! * bmp.width, y0! * bmp.height, (x1! - x0!) * bmp.width, (y1! - y0!) * bmp.height, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function rng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function psnr(a: Float32Array, b: Float32Array) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2;
  return 10 * Math.log10(1 / (s / a.length));
}

async function run(url: string, ortBase: string, w = 768, h = 512, tile = 256, iso = 3200) {
  ort.env.wasm.wasmPaths = ortBase;
  ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency) : 1;
  const t0 = performance.now();
  const [graph, data] = await Promise.all([fetch(`${REV}/scunet_color_real_psnr.onnx`), fetch(`${REV}/scunet_color_real_psnr.onnx.data`)].map(async (p) => new Uint8Array(await (await p).arrayBuffer())));
  const t1 = performance.now();
  const session = await ort.InferenceSession.create(graph!, { executionProviders: ['wasm'], externalData: [{ path: 'scunet_color_real_psnr.onnx.data', data: data! }] });
  const t2 = performance.now();
  const px = await rgba(url, [0.16, 0.14, 0.785, 0.81], w, h);
  // Clean (planar, encoded 0..1) and noisy: shot + read noise in linear light, as a high ISO gives.
  const r = rng(7);
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const k = iso / 100;
  const clean = new Float32Array(3 * w * h);
  const noisy = new Float32Array(3 * w * h);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) {
      const v = px[i * 4 + c]! / 255;
      clean[c * w * h + i] = v;
      const l = lin(v) * 0.5; // a stop under, brightened below
      const n = l + gauss() * Math.sqrt(0.00002 * k * l + (0.0004 * k * 0.01) ** 2);
      noisy[c * w * h + i] = enc(Math.min(1, Math.max(0, n * 2)));
    }
  }
  // Tiles with a 16 px overlap, averaged where they meet... simply: run tile by tile, keep the centre.
  const pad = 16;
  const out = new Float32Array(3 * w * h);
  let runMs = 0;
  let tiles = 0;
  for (let ty = 0; ty < h; ty += tile - 2 * pad) {
    for (let tx = 0; tx < w; tx += tile - 2 * pad) {
      const x0 = Math.min(Math.max(0, tx - pad), Math.max(0, w - tile));
      const y0 = Math.min(Math.max(0, ty - pad), Math.max(0, h - tile));
      const tw = Math.min(tile, w);
      const th = Math.min(tile, h);
      const inp = new Float32Array(3 * tw * th);
      for (let c = 0; c < 3; c++) for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) inp[c * tw * th + y * tw + x] = noisy[c * w * h + (y0 + y) * w + x0 + x]!;
      const s = performance.now();
      const res = await session.run({ image: new ort.Tensor('float32', inp, [1, 3, th, tw]) });
      runMs += performance.now() - s;
      tiles++;
      const o = res.denoised!.data as Float32Array;
      const keepX0 = tx === 0 ? 0 : tx - x0;
      const keepY0 = ty === 0 ? 0 : ty - y0;
      for (let c = 0; c < 3; c++)
        for (let y = keepY0; y < th; y++)
          for (let x = keepX0; x < tw; x++) out[c * w * h + (y0 + y) * w + x0 + x] = Math.min(1, Math.max(0, o[c * tw * th + y * tw + x]!));
    }
  }
  const toPng = async (planar: Float32Array) => {
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d')!;
    const id = g.createImageData(w, h);
    for (let i = 0; i < w * h; i++) for (let ch = 0; ch < 3; ch++) id.data[i * 4 + ch] = Math.round(planar[ch * w * h + i]! * 255);
    for (let i = 0; i < w * h; i++) id.data[i * 4 + 3] = 255;
    g.putImageData(id, 0, 0);
    const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  return {
    threads: ort.env.wasm.numThreads,
    size: [w, h],
    tile,
    tiles,
    ms: { download: Math.round(t1 - t0), session: Math.round(t2 - t1), run: Math.round(runMs), perTile: Math.round(runMs / tiles) },
    psnr: { noisy: Math.round(psnr(noisy, clean) * 100) / 100, denoised: Math.round(psnr(out, clean) * 100) / 100 },
    noisyPng: await toPng(noisy),
    outPng: await toPng(out),
  };
}

(globalThis as { __run?: typeof run }).__run = run;
