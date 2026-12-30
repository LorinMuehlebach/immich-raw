// Spike: RawNIND UtNet2 raw denoising (darktable's "raw denoise nind", GPL-3.0) in the browser
// with onnxruntime-web, next to today's AI Denoise (SCUNet on the rendered sRGB image).
//
// - bayer:  the sensor mosaic (black-subtracted, NOT white balanced), packed RGGB at half size,
//           in 512 x 512 tiles -> camera RGB at full size (denoise + demosaic in one pass).
// - linear: the editor's AHD decode, in linear Rec.2020 -> the same, denoised (darktable's path
//           for X-Trans and Foveon).
// Both models give their output at an arbitrary gain: it is matched to the input's mean (as
// darktable does). Tiles: 512, 64 of mirror-padded context on each side that is cut off again.
//
// synthetic(): a clean ISO 100 mosaic becomes a known half-size RGB "truth"; it is mosaicked
// again with shot and read noise for higher ISOs and written as a DNG with the camera's matrix,
// so LibRaw's AHD sees it like a real file. Scored against the truth: PSNR (sRGB) and SSIM (luma).
// real(): a crop of a real high-ISO RAW, side by side (no truth).
import * as ort from "onnxruntime-web/webgpu";
import { buildDng } from "../../packages/dng/src/index.ts";
import {
  decodeFull,
  readSensor,
  setLibRawUrl,
} from "../../packages/decoder/src/libraw.ts";
import type { RawMeta, SensorData } from "../../packages/decoder/src/types.ts";

interface Cfg {
  ortBase: string;
  libraw: string;
  ep: "wasm" | "webgpu";
  models: { bayer: string; linear: string; scunet: string; scunetData: string };
}

/** Planar image, c x h x w. */
interface Img {
  c: number;
  w: number;
  h: number;
  d: Float32Array;
}
const img = (c: number, w: number, h: number): Img => ({
  c,
  w,
  h,
  d: new Float32Array(c * w * h),
});

type Method = "ahd" | "scunet" | "bayer" | "linear";
const LABEL: Record<Method | "truth", string> = {
  truth: "truth (clean)",
  ahd: "AHD, no NR",
  scunet: "AHD + SCUNet (today)",
  bayer: "RawNIND Bayer",
  linear: "RawNIND linear",
};

let cfg: Cfg;
const sessions = new Map<string, Promise<ort.InferenceSession>>();
const timing: Record<string, { session: number; tiles: number[] }> = {};
let gpuInfo: unknown = null;

const bytesOf = async (url: string) =>
  new Uint8Array(await (await fetch(url)).arrayBuffer());

function session(
  name: "bayer" | "linear" | "scunet",
): Promise<ort.InferenceSession> {
  let s = sessions.get(name);
  if (!s) {
    s = (async () => {
      const graph = await bytesOf(cfg.models[name]);
      const externalData =
        name === "scunet"
          ? [
              {
                path: "scunet_color_real_psnr.onnx.data",
                data: await bytesOf(cfg.models.scunetData),
              },
            ]
          : undefined;
      const t0 = performance.now();
      const r = await ort.InferenceSession.create(graph, {
        executionProviders: [cfg.ep],
        graphOptimizationLevel: "all",
        externalData,
      });
      timing[name] = { session: Math.round(performance.now() - t0), tiles: [] };
      return r;
    })();
    sessions.set(name, s);
  }
  return s;
}

/** numpy 'reflect' padding: -1 -> 1, n -> n - 2. */
function refl(i: number, n: number): number {
  if (n === 1) return 0;
  const p = 2 * (n - 1);
  i = ((i % p) + p) % p;
  return i < n ? i : p - i;
}

/** Tiled inference: T x T windows with O of context on each side; only the core is kept. */
async function tiled(
  name: "bayer" | "linear" | "scunet",
  inp: Img,
  T: number,
  O: number,
  S: number,
): Promise<Img> {
  const s = await session(name);
  const { c: C, w, h } = inp;
  const step = T - 2 * O;
  const ny = Math.ceil(h / step);
  const nx = Math.ceil(w / step);
  let out: Img | null = null;
  const tile = new Float32Array(C * T * T);
  for (let ty = 0; ty < ny; ty++) {
    for (let tx = 0; tx < nx; tx++) {
      const cy = ty * step;
      const cx = tx * step;
      for (let c = 0; c < C; c++)
        for (let y = 0; y < T; y++) {
          const row = c * h * w + refl(cy - O + y, h) * w;
          for (let x = 0; x < T; x++)
            tile[c * T * T + y * T + x] = inp.d[row + refl(cx - O + x, w)]!;
        }
      const t0 = performance.now();
      const res = await s.run({
        [s.inputNames[0]!]: new ort.Tensor("float32", tile, [1, C, T, T]),
      });
      const t = res[s.outputNames[0]!]!;
      const o = (await t.getData()) as Float32Array;
      timing[name]!.tiles.push(performance.now() - t0);
      const Co = t.dims[1]!;
      const TS = T * S;
      out ??= img(Co, w * S, h * S);
      const coreH = Math.min(step, h - cy) * S;
      const coreW = Math.min(step, w - cx) * S;
      for (let c = 0; c < Co; c++)
        for (let y = 0; y < coreH; y++) {
          const src = c * TS * TS + (O * S + y) * TS + O * S;
          out.d.set(
            o.subarray(src, src + coreW),
            c * out.w * out.h + (cy * S + y) * out.w + cx * S,
          );
        }
    }
  }
  return out!;
}

const mean = (a: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]!;
  return s / a.length;
};

/**
 * Scales `out` so its mean matches `anchor`'s (darktable's match_gain). `weights`: per output
 * channel, so a packed [R, G1, G2, B] anchor is compared with (R + 2G + B) / 4 of the output,
 * not (R + G + B) / 3 as darktable's demo does (unbalanced green is the brightest channel, so
 * that makes the result too bright).
 */
function matchGain(out: Img, anchor: Img, weights?: number[]): number {
  const n = out.w * out.h;
  const outMean = weights
    ? weights.reduce(
        (s, wt, c) => s + wt * mean(out.d.subarray(c * n, (c + 1) * n)),
        0,
      )
    : mean(out.d);
  const g = mean(anchor.d) / outMean;
  for (let i = 0; i < out.d.length; i++) out.d[i]! *= g;
  return g;
}

// ------------------------------------------------------------------ colour

const SRGB_TO_REC2020 = [
  0.6274039, 0.329283, 0.0433131, 0.0690973, 0.9195404, 0.0113623, 0.0163914,
  0.0880133, 0.8955953,
];
const REC2020_TO_SRGB = [
  1.660491, -0.5876411, -0.0728499, -0.1245505, 1.1328999, -0.0083494,
  -0.0181508, -0.1005789, 1.1187297,
];

function mat3(a: Img, m: number[], clip01 = false): Img {
  const o = img(3, a.w, a.h);
  const n = a.w * a.h;
  for (let i = 0; i < n; i++) {
    const r = a.d[i]!;
    const g = a.d[n + i]!;
    const b = a.d[2 * n + i]!;
    for (let k = 0; k < 3; k++) {
      const v = m[3 * k]! * r + m[3 * k + 1]! * g + m[3 * k + 2]! * b;
      o.d[k * n + i] = clip01 ? Math.min(1, Math.max(0, v)) : v;
    }
  }
  return o;
}

/** LibRaw's camera (white balanced) -> linear sRGB, 3 x 3 out of rgb_cam. */
const camToSrgb = (meta: RawMeta) =>
  [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => meta.rgbCam[i]![j]!));

const enc = (v: number) =>
  v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;

/** Linear sRGB -> encoded sRGB 0..1 after `gain`. */
function display(linSrgb: Img, gain: number): Img {
  const o = img(3, linSrgb.w, linSrgb.h);
  for (let i = 0; i < o.d.length; i++)
    o.d[i] = enc(Math.min(1, Math.max(0, linSrgb.d[i]! * gain)));
  return o;
}

/** A display gain that puts the median luminance at 0.18 (1..16x). */
function autoGain(linSrgb: Img): number {
  const n = linSrgb.w * linSrgb.h;
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++)
    y[i] =
      0.2126 * linSrgb.d[i]! +
      0.7152 * linSrgb.d[n + i]! +
      0.0722 * linSrgb.d[2 * n + i]!;
  y.sort();
  return Math.min(16, Math.max(1, 0.18 / Math.max(1e-4, y[n >> 1]!)));
}

// ------------------------------------------------------------------ metrics

function psnr(a: Img, b: Img): number {
  let s = 0;
  for (let i = 0; i < a.d.length; i++) s += (a.d[i]! - b.d[i]!) ** 2;
  return 10 * Math.log10(1 / (s / a.d.length));
}

function luma(a: Img): Float32Array {
  const n = a.w * a.h;
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++)
    y[i] = 0.2126 * a.d[i]! + 0.7152 * a.d[n + i]! + 0.0722 * a.d[2 * n + i]!;
  return y;
}

function gaussBlur(a: Float32Array, w: number, h: number): Float32Array {
  const k = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map((x) =>
    Math.exp(-(x * x) / (2 * 1.5 * 1.5)),
  );
  const ks = k.reduce((s, v) => s + v, 0);
  const t = new Float32Array(a.length);
  const o = new Float32Array(a.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = 0; j < 11; j++)
        s += k[j]! * a[y * w + Math.min(w - 1, Math.max(0, x + j - 5))]!;
      t[y * w + x] = s / ks;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = 0; j < 11; j++)
        s += k[j]! * t[Math.min(h - 1, Math.max(0, y + j - 5)) * w + x]!;
      o[y * w + x] = s / ks;
    }
  return o;
}

function ssim(a: Img, b: Img): number {
  const x = luma(a);
  const y = luma(b);
  const { w, h } = a;
  const mx = gaussBlur(x, w, h);
  const my = gaussBlur(y, w, h);
  const xx = gaussBlur(
    x.map((v) => v * v),
    w,
    h,
  );
  const yy = gaussBlur(
    y.map((v) => v * v),
    w,
    h,
  );
  const xy = gaussBlur(
    x.map((v, i) => v * y[i]!),
    w,
    h,
  );
  const C1 = 0.01 ** 2;
  const C2 = 0.03 ** 2;
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const vx = xx[i]! - mx[i]! ** 2;
    const vy = yy[i]! - my[i]! ** 2;
    const cxy = xy[i]! - mx[i]! * my[i]!;
    s +=
      ((2 * mx[i]! * my[i]! + C1) * (2 * cxy + C2)) /
      ((mx[i]! ** 2 + my[i]! ** 2 + C1) * (vx + vy + C2));
  }
  return s / x.length;
}

// ------------------------------------------------------------------ RAW helpers

/** Even offset (dy, dx) at which this 2x2 pattern reads R G / G B. */
function rggbOffset(s: SensorData): [number, number] {
  if (s.patternWidth !== 2) throw new Error("Not a Bayer sensor.");
  for (const [dy, dx] of [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ] as const) {
    const at = (y: number, x: number) =>
      s.pattern[((y + dy) % 2) * 2 + ((x + dx) % 2)];
    if (at(0, 0) === 0 && at(0, 1) === 1 && at(1, 0) === 1 && at(1, 1) === 2)
      return [dy, dx];
  }
  throw new Error(`Not an RGB Bayer pattern: ${s.pattern}`);
}

/** Crop (x0, y0, w, h) of the mosaic, black-subtracted and normalised to 0..1 per pattern position. */
function normalisedMosaic(
  s: SensorData,
  x0: number,
  y0: number,
  w: number,
  h: number,
  clip = true,
): Float32Array {
  const o = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = ((y0 + y) % 2) * 2 + ((x0 + x) % 2);
      const b = s.black[k]!;
      const v =
        (s.data[(y0 + y) * s.width + x0 + x]! - b) / Math.max(1, s.white - b);
      o[y * w + x] = clip ? Math.min(1, Math.max(0, v)) : v;
    }
  return o;
}

/** RGGB mosaic (starting with R) -> 4 x h/2 x w/2 [R, G1, G2, B]. */
function pack(m: Float32Array, w: number, h: number): Img {
  const o = img(4, w >> 1, h >> 1);
  const n = o.w * o.h;
  for (let y = 0; y < o.h; y++)
    for (let x = 0; x < o.w; x++) {
      const i = y * o.w + x;
      const s = 2 * y * w + 2 * x;
      o.d[i] = m[s]!;
      o.d[n + i] = m[s + 1]!;
      o.d[2 * n + i] = m[s + w]!;
      o.d[3 * n + i] = m[s + w + 1]!;
    }
  return o;
}

/** Interleaved 16-bit RGB -> planar 0..1, cropped. */
function fromLinear(
  d: Uint16Array,
  W: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
): Img {
  const o = img(3, w, h);
  const n = w * h;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++)
        o.d[c * n + y * w + x] = d[((y0 + y) * W + x0 + x) * 3 + c]! / 65535;
  return o;
}

/**
 * The white balance multipliers that take normalised camera RGB to the editor's LinearImage
 * scale: LibRaw's mul / max(mul) (highlight mode 1), checked against the AHD decode's channel
 * means (those don't depend on the demosaic). Returns the multipliers and the measured ratios.
 */
function wbScale(
  meta: RawMeta,
  mosaic: Float32Array,
  w: number,
  h: number,
  ahd: Img,
) {
  const mul = meta.camMul.slice(0, 3);
  const mx = Math.max(...mul);
  const sums = [0, 0, 0];
  const counts = [0, 0, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = y % 2 === 0 ? (x % 2 === 0 ? 0 : 1) : x % 2 === 0 ? 1 : 2;
      sums[c] += mosaic[y * w + x]!;
      counts[c]++;
    }
  const n = ahd.w * ahd.h;
  const ratio = [0, 1, 2].map(
    (c) =>
      mean(ahd.d.subarray(c * n, (c + 1) * n)) /
      ((sums[c]! / counts[c]!) * (mul[c]! / mx)),
  );
  return { wb: [0, 1, 2].map((c) => (mul[c]! / mx) * ratio[c]!), ratio };
}

function scaleChannels(a: Img, k: number[]): Img {
  const n = a.w * a.h;
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < n; i++) a.d[c * n + i]! *= k[c]!;
  return a;
}

/** All methods on one crop. `mosaic`: normalised RGGB, w x h. `ahdCam`: the AHD decode (white balanced camera RGB), same crop. */
async function denoiseAll(
  meta: RawMeta,
  mosaic: Float32Array,
  w: number,
  h: number,
  ahdCam: Img,
  only: Method[],
) {
  const toSrgb = camToSrgb(meta);
  const { wb, ratio } = wbScale(meta, mosaic, w, h, ahdCam);
  const lin: Partial<Record<Method, Img>> = { ahd: mat3(ahdCam, toSrgb) };
  const gains: Record<string, number> = {};
  if (only.includes("bayer")) {
    const packed = pack(mosaic, w, h);
    const out = await tiled("bayer", packed, 512, 64, 2);
    gains.bayer = matchGain(out, packed, [0.25, 0.5, 0.25]);
    lin.bayer = mat3(scaleChannels(out, wb), toSrgb);
  }
  if (only.includes("linear")) {
    const rec = mat3(lin.ahd!, SRGB_TO_REC2020, true);
    const out = await tiled("linear", rec, 512, 64, 1);
    gains.linear = matchGain(out, rec);
    lin.linear = mat3(out, REC2020_TO_SRGB);
  }
  return { lin, wb, ratio, gains };
}

async function scunet(linSrgb: Img, gain: number): Promise<Img> {
  // As the editor: on the rendered (display-referred) image; 256 tiles, 32 of context.
  const out = await tiled("scunet", display(linSrgb, gain), 256, 32, 1);
  for (let i = 0; i < out.d.length; i++)
    out.d[i] = Math.min(1, Math.max(0, out.d[i]!));
  return out;
}

// ------------------------------------------------------------------ output

async function png(a: Img): Promise<string> {
  const c = new OffscreenCanvas(a.w, a.h);
  const g = c.getContext("2d")!;
  const id = g.createImageData(a.w, a.h);
  const n = a.w * a.h;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++)
      id.data[i * 4 + k] = Math.round(a.d[k * n + i]! * 255);
    id.data[i * 4 + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  return b64(await c.convertToBlob({ type: "image/png" }));
}

async function b64(blob: Blob): Promise<string> {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000)
    s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Side by side: the same (x, y, size) window of each image, 2x enlarged (nearest), labelled. */
async function sheet(
  items: { label: string; im: Img }[],
  x: number,
  y: number,
  size: number,
  zoom = 2,
): Promise<string> {
  const cell = size * zoom;
  const c = new OffscreenCanvas(
    cell * items.length + 8 * (items.length - 1),
    cell + 28,
  );
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingEnabled = false;
  for (const [i, { label, im }] of items.entries()) {
    const t = new OffscreenCanvas(size, size);
    const tg = t.getContext("2d")!;
    const id = tg.createImageData(size, size);
    const n = im.w * im.h;
    for (let yy = 0; yy < size; yy++)
      for (let xx = 0; xx < size; xx++) {
        const s = (y + yy) * im.w + x + xx;
        for (let k = 0; k < 3; k++)
          id.data[(yy * size + xx) * 4 + k] = Math.round(
            im.d[k * n + s]! * 255,
          );
        id.data[(yy * size + xx) * 4 + 3] = 255;
      }
    tg.putImageData(id, 0, 0);
    g.drawImage(t, i * (cell + 8), 28, cell, cell);
    g.fillStyle = "#000";
    g.font = "16px sans-serif";
    g.fillText(label, i * (cell + 8) + 4, 19);
  }
  return b64(await c.convertToBlob({ type: "image/png" }));
}

// ------------------------------------------------------------------ tests

function rng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Crop origin (even, RGGB-aligned) for a w x h window centred at fractions (fx, fy). */
function cropAt(
  s: SensorData,
  fx: number,
  fy: number,
  w: number,
  h: number,
): [number, number] {
  const [dy, dx] = rggbOffset(s);
  const x =
    Math.min(s.width - w - 2, Math.max(0, Math.round(fx * s.width - w / 2))) &
    ~1;
  const y =
    Math.min(s.height - h - 2, Math.max(0, Math.round(fy * s.height - h / 2))) &
    ~1;
  return [x + dx, y + dy];
}

const BLACK = 512;
const WHITE = 16383;

interface SynthOpts {
  raw: string;
  fx: number;
  fy: number;
  /** Size of the half-size truth (= the synthetic sensor). */
  w: number;
  h: number;
  isos: number[];
  /** Electrons at saturation at ISO 100, and read noise in electrons. */
  fullWell: number;
  readNoise: number;
  methods: Method[];
  view: { x: number; y: number; size: number };
}

async function synthetic(o: SynthOpts) {
  const src = await readSensor(await bytesOf(o.raw));
  const [x0, y0] = cropAt(src, o.fx, o.fy, 2 * o.w, 2 * o.h);
  const m = normalisedMosaic(src, x0, y0, 2 * o.w, 2 * o.h, false);
  // Truth: one RGB pixel per 2x2 quad (R, mean of the greens, B), camera RGB, not balanced.
  const { w, h } = o;
  const truth = img(3, w, h);
  const n = w * h;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = 2 * y * (2 * w) + 2 * x;
      truth.d[y * w + x] = Math.max(0, m[s]!);
      truth.d[n + y * w + x] = Math.max(0, (m[s + 1]! + m[s + 2 * w]!) / 2);
      truth.d[2 * n + y * w + x] = Math.max(0, m[s + 2 * w + 1]!);
    }
  const mul = src.meta.camMul;
  const meta = {
    make: src.meta.make,
    model: src.meta.model,
    uniqueCameraModel: `${src.meta.make} ${src.meta.model}`,
    software: "immich-raw raw-denoise spike",
    orientation: 1,
    colorMatrix1: src.meta.camXyz.slice(0, 3).flat(),
    calibrationIlluminant1: 21,
    asShotNeutral: [mul[1]! / mul[0]!, 1, mul[1]! / mul[2]!] as [
      number,
      number,
      number,
    ],
  };
  const results: Record<string, unknown>[] = [];
  const sheets: Record<string, string> = {};
  for (const iso of o.isos) {
    const r = rng(iso);
    const gauss = () =>
      Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    const eFull = (o.fullWell * 100) / iso; // electrons at saturation at this ISO
    const data = new Uint16Array(n);
    const mosaic = new Float32Array(n);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const c = y % 2 === 0 ? (x % 2 === 0 ? 0 : 1) : x % 2 === 0 ? 1 : 2;
        const e = Math.min(1, truth.d[c * n + y * w + x]!) * eFull;
        let shot: number;
        if (e < 30) {
          // Poisson (Knuth) for few electrons
          const L = Math.exp(-e);
          let k = 0;
          let p = 1;
          do {
            k++;
            p *= r();
          } while (p > L);
          shot = k - 1;
        } else shot = e + Math.sqrt(e) * gauss();
        const v = (shot + o.readNoise * gauss()) / eFull;
        const q = Math.min(
          65535,
          Math.max(0, Math.round(BLACK + v * (WHITE - BLACK))),
        );
        data[y * w + x] = q;
        mosaic[y * w + x] = Math.min(
          1,
          Math.max(0, (q - BLACK) / (WHITE - BLACK)),
        );
      }
    const dng = await buildDng(
      { ...meta, exif: { iso, exposureTime: 1 / 250, fNumber: 4 } },
      {
        kind: "cfa",
        width: w,
        height: h,
        data,
        patternWidth: 2,
        patternHeight: 2,
        pattern: [0, 1, 1, 2],
        black: [BLACK, BLACK, BLACK, BLACK],
        white: WHITE,
      },
    );
    const dmeta = (await readSensor(dng)).meta;
    const ahdImg = await decodeFull(dng, false);
    const ahd = fromLinear(ahdImg.data, ahdImg.width, 0, 0, w, h);
    const t0 = performance.now();
    const { lin, wb, ratio, gains } = await denoiseAll(
      dmeta,
      mosaic,
      w,
      h,
      ahd,
      o.methods,
    );
    const truthLin = mat3(
      scaleChannels({ ...truth, d: truth.d.slice() }, wb),
      camToSrgb(dmeta),
    );
    const gain = autoGain(truthLin);
    const shown: Partial<Record<Method | "truth", Img>> = {
      truth: display(truthLin, gain),
    };
    for (const k of Object.keys(lin) as Method[])
      shown[k] = display(lin[k]!, gain);
    if (o.methods.includes("scunet"))
      shown.scunet = await scunet(lin.ahd!, gain);
    const scores: Record<
      string,
      { psnr: number; ssim: number; meanVsTruth?: number[] }
    > = {};
    // Colour/brightness: each channel's mean (linear sRGB) over the truth's.
    const chMean = (a: Img, c: number) =>
      mean(a.d.subarray(c * n, (c + 1) * n));
    for (const k of o.methods) {
      const ch =
        k === "scunet"
          ? null
          : [0, 1, 2].map(
              (c) => +(chMean(lin[k]!, c) / chMean(truthLin, c)).toFixed(3),
            );
      scores[k] = {
        psnr: +psnr(shown[k]!, shown.truth!).toFixed(2),
        ssim: +ssim(shown[k]!, shown.truth!).toFixed(4),
        ...(ch ? { meanVsTruth: ch } : {}),
      };
    }
    // Alignment: PSNR (inner area) with the result shifted by up to a pixel; best should be 0, 0.
    const shifted = (a: Img, b: Img, dx: number, dy: number) => {
      let s = 0;
      let cnt = 0;
      for (let c = 0; c < 3; c++)
        for (let y = 4; y < h - 4; y++)
          for (let x = 4; x < w - 4; x++) {
            s +=
              (a.d[c * n + (y + dy) * w + x + dx]! - b.d[c * n + y * w + x]!) **
              2;
            cnt++;
          }
      return 10 * Math.log10(cnt / s);
    };
    const bestShift: Record<string, [number, number]> = {};
    for (const k of o.methods) {
      let best: [number, number, number] = [0, 0, -Infinity];
      for (const dy of [-1, 0, 1])
        for (const dx of [-1, 0, 1]) {
          const p = shifted(shown[k]!, shown.truth!, dx, dy);
          if (p > best[2]) best = [dx, dy, p];
        }
      bestShift[k] = [best[0], best[1]];
    }
    results.push({
      iso,
      electronsAtWhite: Math.round(eFull),
      wbCheck: ratio.map((v) => +v.toFixed(4)),
      modelGain: gains,
      displayGain: +gain.toFixed(2),
      ms: Math.round(performance.now() - t0),
      scores,
      bestShift,
    });
    sheets[`synthetic-iso${iso}`] = await sheet(
      (["truth", ...o.methods] as const).map((k) => ({
        label: LABEL[k],
        im: shown[k]!,
      })),
      o.view.x,
      o.view.y,
      o.view.size,
    );
    sheets[`synthetic-iso${iso}-full-bayer`] = shown.bayer
      ? await png(shown.bayer)
      : "";
  }
  return {
    source: {
      file: o.raw.split("/").pop(),
      crop: [x0, y0, 2 * w, 2 * h],
      camera: `${src.meta.make} ${src.meta.model}`,
    },
    results,
    sheets,
  };
}

interface RealOpts {
  raw: string;
  fx: number;
  fy: number;
  w: number;
  h: number;
  methods: Method[];
  view: { x: number; y: number; size: number };
  gain?: number;
}

async function real(o: RealOpts) {
  const bytes = await bytesOf(o.raw);
  const s = await readSensor(bytes);
  const [x0, y0] = cropAt(s, o.fx, o.fy, o.w, o.h);
  const mosaic = normalisedMosaic(s, x0, y0, o.w, o.h);
  const full = await decodeFull(bytes, false);
  const ahd = fromLinear(full.data, full.width, x0, y0, o.w, o.h);
  const t0 = performance.now();
  const { lin, ratio, gains } = await denoiseAll(
    s.meta,
    mosaic,
    o.w,
    o.h,
    ahd,
    o.methods,
  );
  const gain = o.gain ?? autoGain(lin.ahd!);
  const shown: Partial<Record<Method, Img>> = {};
  for (const k of Object.keys(lin) as Method[])
    shown[k] = display(lin[k]!, gain);
  if (o.methods.includes("scunet")) shown.scunet = await scunet(lin.ahd!, gain);
  const sheets: Record<string, string> = {};
  const name = o.raw
    .split("/")
    .pop()!
    .replace(/\.\w+$/, "");
  sheets[`${name}`] = await sheet(
    o.methods.map((k) => ({ label: LABEL[k], im: shown[k]! })),
    o.view.x,
    o.view.y,
    o.view.size,
  );
  for (const k of o.methods) sheets[`${name}-full-${k}`] = await png(shown[k]!);
  return {
    source: {
      file: o.raw.split("/").pop(),
      camera: `${s.meta.make} ${s.meta.model}`,
      iso: s.meta.iso,
      sensor: [s.width, s.height],
      crop: [x0, y0, o.w, o.h],
    },
    wbCheck: ratio.map((v) => +v.toFixed(4)),
    modelGain: gains,
    displayGain: +gain.toFixed(2),
    ms: Math.round(performance.now() - t0),
    sheets,
  };
}

async function setup(c: Cfg) {
  cfg = c;
  ort.env.wasm.wasmPaths = c.ortBase;
  ort.env.wasm.numThreads = crossOriginIsolated
    ? Math.min(4, navigator.hardwareConcurrency)
    : 1;
  ort.env.logLevel = "error";
  setLibRawUrl(c.libraw);
  if (c.ep === "webgpu") {
    const a = await navigator.gpu?.requestAdapter({
      powerPreference: "high-performance",
    });
    if (!a) throw new Error("No WebGPU adapter.");
    gpuInfo = {
      vendor: a.info?.vendor,
      architecture: a.info?.architecture,
      description: a.info?.description,
    };
  }
  return { threads: ort.env.wasm.numThreads, gpu: gpuInfo };
}

function report() {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(timing)) {
    const t = [...v.tiles].sort((a, b) => a - b);
    // the first run of a session warms up (shader compilation on WebGPU)
    out[k] = {
      session: v.session,
      tiles: t.length,
      first: Math.round(v.tiles[0] ?? 0),
      median: Math.round(t[t.length >> 1] ?? 0),
    };
  }
  return out;
}

Object.assign(globalThis, {
  __setup: setup,
  __synthetic: synthetic,
  __real: real,
  __report: report,
});
