// Spot removal on the decoded image (camera RGB, 16 bits, as decoded): each spot replaces a disc
// with pixels from another place of the photo. Clone copies them as they are; heal also matches
// them to the spot's surroundings: the ratio between the spot's edge and the source's edge is
// spread smoothly over the disc (a membrane, solved in log space so it scales light, not adds it).
//
// It runs on the CPU, before the image goes to the GPU, so the preview, the zoomed view and every
// export tile read the same healed pixels, wherever a source lies. Each spot keeps the pixels it
// replaced (a patch), so the image can be put back and healed again when the spots change.
import type { SourceImage } from './renderer.ts';

/**
 * Remove (AI)'s pixels for one spot: what the inpainting model made of a crop around it, back in
 * camera RGB (0..65535), over the box u0..u1, v0..v1 of the decoded image (normalised, so it
 * fits a decode of any size).
 */
export interface SpotFill {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  width: number;
  height: number;
  /** Interleaved RGB. */
  data: Float32Array;
}

/** A spot in pixels of the image it is applied to. */
export interface PixelSpot {
  /** Remove: the pixels come from `fill` (heal's edge matching on top), not from another place. */
  mode: 'heal' | 'clone' | 'remove';
  fill?: SpotFill;
  /** Centre and radius of the area replaced. */
  cx: number;
  cy: number;
  r: number;
  /** Centre of the area the pixels come from (same radius). */
  sx: number;
  sy: number;
  /** 0..1: how much of the radius fades out (0: a hard edge). */
  feather: number;
  /** 0..1. */
  opacity: number;
}

/** Pixels a spot replaced, to put back. */
export interface Patch {
  x: number;
  y: number;
  w: number;
  h: number;
  data: Uint16Array;
}

/** Keeps log(0) away; about 1/1000 of the range (the decode is max-normalised). */
const EPS = 64;
/** The membrane's grid, at most this many cells across. */
const GRID = 48;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Copies a box out of the image. */
function savePatch(img: SourceImage, x: number, y: number, w: number, h: number): Patch {
  const data = new Uint16Array(w * h * 3);
  for (let j = 0; j < h; j++) data.set(img.data.subarray(((y + j) * img.width + x) * 3, ((y + j) * img.width + x + w) * 3), j * w * 3);
  return { x, y, w, h, data };
}

/** Puts patches back, last first (later spots may cover earlier ones). */
export function restorePatches(img: SourceImage, patches: readonly Patch[]): void {
  for (let i = patches.length - 1; i >= 0; i--) {
    const p = patches[i]!;
    for (let j = 0; j < p.h; j++) img.data.set(p.data.subarray(j * p.w * 3, (j + 1) * p.w * 3), ((p.y + j) * img.width + p.x) * 3);
  }
}

/** The value of channel c at (x, y), clamped to the image, bilinear. */
function sample(img: SourceImage, x: number, y: number, c: number): number {
  const W = img.width;
  const H = img.height;
  const fx = Math.min(W - 1, Math.max(0, x));
  const fy = Math.min(H - 1, Math.max(0, y));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(W - 1, x0 + 1);
  const y1 = Math.min(H - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const d = img.data;
  const a = d[(y0 * W + x0) * 3 + c]!;
  const b = d[(y0 * W + x1) * 3 + c]!;
  const e = d[(y1 * W + x0) * 3 + c]!;
  const f = d[(y1 * W + x1) * 3 + c]!;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (e * (1 - tx) + f * tx) * ty;
}

/** Mean of channel c over a small box around (x, y): an edge value that noise doesn't decide. */
function boxMean(img: SourceImage, x: number, y: number, c: number, rad: number): number {
  return boxMeanOf((px, py, ch) => sample(img, px, py, ch), x, y, c, rad);
}

type Sampler = (x: number, y: number, c: number) => number;

function boxMeanOf(f: Sampler, x: number, y: number, c: number, rad: number): number {
  let s = 0;
  let n = 0;
  for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++, n++) s += f(x + i, y + j, c);
  return s / n;
}

/** A fill's value at pixel (x, y) of an image `w` x `h` (bilinear, clamped to the fill). */
function fillAt(f: SpotFill, w: number, h: number, x: number, y: number, c: number): number {
  const fx = Math.min(f.width - 1, Math.max(0, (((x + 0.5) / w - f.u0) / (f.u1 - f.u0)) * f.width - 0.5));
  const fy = Math.min(f.height - 1, Math.max(0, (((y + 0.5) / h - f.v0) / (f.v1 - f.v0)) * f.height - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(f.width - 1, x0 + 1);
  const y1 = Math.min(f.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const d = f.data;
  const at = (xx: number, yy: number) => d[(yy * f.width + xx) * 3 + c]!;
  return (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
}

/** Where a spot's pixels come from, by the pixel they go to. */
function sourceOf(img: SourceImage, s: PixelSpot): Sampler | null {
  if (s.mode === 'remove') {
    const f = s.fill;
    return f ? (x, y, c) => fillAt(f, img.width, img.height, x, y, c) : null;
  }
  const dx = s.sx - s.cx;
  const dy = s.sy - s.cy;
  return (x, y, c) => sample(img, x + dx, y + dy, c);
}

/**
 * The heal correction over the disc: log(target / source) on its edge, spread smoothly inside
 * (Laplace's equation on a coarse grid, by over-relaxation). Per channel, GRID x GRID.
 */
function membrane(img: SourceImage, s: PixelSpot, src: Sampler): { grid: Float32Array[]; n: number; h: number } {
  const n = Math.max(5, Math.min(GRID, Math.ceil(s.r) * 2 + 1));
  const h = (2 * s.r) / (n - 1);
  const ring = Math.max(24, Math.min(256, Math.round(2 * Math.PI * s.r)));
  const rad = Math.max(1, Math.min(3, Math.round(s.r / 12)));
  const grid: Float32Array[] = [];
  for (let c = 0; c < 3; c++) {
    // The edge, sampled just outside the disc.
    const edge = new Float32Array(ring);
    for (let k = 0; k < ring; k++) {
      const a = (2 * Math.PI * k) / ring;
      const ox = Math.cos(a) * (s.r + 1);
      const oy = Math.sin(a) * (s.r + 1);
      const t = boxMean(img, s.cx + ox, s.cy + oy, c, rad);
      const from = boxMeanOf(src, s.cx + ox, s.cy + oy, c, rad);
      edge[k] = Math.log((t + EPS) / (from + EPS));
    }
    const g = new Float32Array(n * n);
    const fixed = new Uint8Array(n * n);
    let mean = 0;
    for (const v of edge) mean += v;
    mean /= ring;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = i * h - s.r;
        const y = j * h - s.r;
        if (Math.hypot(x, y) >= s.r - h * 0.5) {
          const a = (Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI);
          const f = (a / (2 * Math.PI)) * ring;
          const k0 = Math.floor(f) % ring;
          const t = f - Math.floor(f);
          g[j * n + i] = edge[k0]! * (1 - t) + edge[(k0 + 1) % ring]! * t;
          fixed[j * n + i] = 1;
        } else g[j * n + i] = mean;
      }
    const omega = 2 / (1 + Math.sin(Math.PI / n));
    for (let it = 0; it < n * 3; it++)
      for (let j = 1; j < n - 1; j++)
        for (let i = 1; i < n - 1; i++) {
          const k = j * n + i;
          if (fixed[k]) continue;
          const avg = (g[k - 1]! + g[k + 1]! + g[k - n]! + g[k + n]!) / 4;
          g[k] = g[k]! + omega * (avg - g[k]!);
        }
    grid.push(g);
  }
  return { grid, n, h };
}

/** Bilinear lookup in the membrane grid at (x, y) relative to the spot's centre. */
function gridAt(g: Float32Array, n: number, h: number, r: number, x: number, y: number): number {
  const fx = Math.min(n - 1, Math.max(0, (x + r) / h));
  const fy = Math.min(n - 1, Math.max(0, (y + r) / h));
  const i0 = Math.min(n - 2, Math.floor(fx));
  const j0 = Math.min(n - 2, Math.floor(fy));
  const tx = fx - i0;
  const ty = fy - j0;
  const k = j0 * n + i0;
  return (g[k]! * (1 - tx) + g[k + 1]! * tx) * (1 - ty) + (g[k + n]! * (1 - tx) + g[k + n + 1]! * tx) * ty;
}

/**
 * Applies one spot to the image, in place. Returns the pixels it replaced (null when the spot is
 * off the image or too small to change a pixel).
 */
export function applySpot(img: SourceImage, s: PixelSpot): Patch | null {
  if (!(s.r >= 0.5) || !(s.opacity > 0)) return null;
  const x0 = Math.max(0, Math.floor(s.cx - s.r));
  const y0 = Math.max(0, Math.floor(s.cy - s.r));
  const x1 = Math.min(img.width, Math.ceil(s.cx + s.r) + 1);
  const y1 = Math.min(img.height, Math.ceil(s.cy + s.r) + 1);
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0;
  const h = y1 - y0;
  const from = sourceOf(img, s);
  if (!from) return null;
  // Remove matches its edge like heal: the model works in 8 bits and its own colours.
  const heal = s.mode === 'clone' ? null : membrane(img, s, from);
  // Read every source pixel before writing any: the source may overlap the spot.
  const src = new Float32Array(w * h * 3);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) for (let c = 0; c < 3; c++) src[(j * w + i) * 3 + c] = from(x0 + i, y0 + j, c);
  const patch = savePatch(img, x0, y0, w, h);
  const inner = 1 - Math.min(1, Math.max(0, s.feather));
  const d = img.data;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      // Pixel centres sit on whole coordinates, as in sample().
      const x = x0 + i - s.cx;
      const y = y0 + j - s.cy;
      const dist = Math.hypot(x, y) / s.r;
      if (dist >= 1) continue;
      const a = (inner >= 1 ? 1 : 1 - smoothstep(inner, 1, dist)) * s.opacity;
      if (a <= 0) continue;
      const o = ((y0 + j) * img.width + x0 + i) * 3;
      for (let c = 0; c < 3; c++) {
        let v = src[(j * w + i) * 3 + c]!;
        if (heal) v = (v + EPS) * Math.exp(gridAt(heal.grid[c]!, heal.n, heal.h, s.r, x, y)) - EPS;
        const t = d[o + c]!;
        d[o + c] = Math.round(Math.min(65535, Math.max(0, t + a * (v - t))));
      }
    }
  return patch;
}

/** Applies spots in order; the patches to put the image back with restorePatches(). */
export function applySpots(img: SourceImage, spots: readonly PixelSpot[]): Patch[] {
  const out: Patch[] = [];
  for (const s of spots) {
    const p = applySpot(img, s);
    if (p) out.push(p);
  }
  return out;
}

/**
 * Where to take a new spot's pixels from: of the places around it (2 to 3 radii away, fully on the
 * image), the one whose surroundings look most like the spot's own surroundings, not within a radius
 * of `avoid`. Pixels.
 */
export function pickSource(img: SourceImage, cx: number, cy: number, r: number, avoid?: [number, number]): [number, number] {
  const ring = 32;
  const rad = Math.max(1, Math.min(3, Math.round(r / 12)));
  const lum = (x: number, y: number) => Math.log(boxMean(img, x, y, 0, rad) + boxMean(img, x, y, 1, rad) * 2 + boxMean(img, x, y, 2, rad) + EPS);
  // The spot's surroundings: two rings just outside it.
  const around = (x: number, y: number) => {
    const v: number[] = [];
    for (const f of [1.15, 1.4]) for (let k = 0; k < ring; k++) v.push(lum(x + Math.cos((2 * Math.PI * k) / ring) * r * f, y + Math.sin((2 * Math.PI * k) / ring) * r * f));
    return v;
  };
  const target = around(cx, cy);
  const tMean = target.reduce((a, b) => a + b, 0) / target.length;
  let best: [number, number] | null = null;
  let bestScore = Infinity;
  for (const dist of [2.2, 3]) {
    for (let k = 0; k < 16; k++) {
      const a = (2 * Math.PI * k) / 16;
      const x = cx + Math.cos(a) * r * dist;
      const y = cy + Math.sin(a) * r * dist;
      if (x - r * 1.4 < 0 || y - r * 1.4 < 0 || x + r * 1.4 > img.width || y + r * 1.4 > img.height) continue;
      // "New source": somewhere else than the one in use.
      if (avoid && Math.hypot(x - avoid[0], y - avoid[1]) < r) continue;
      const cand = around(x, y);
      const cMean = cand.reduce((s, v) => s + v, 0) / cand.length;
      // Texture and brightness both count; nearer places win a tie.
      let score = 0;
      for (let i = 0; i < cand.length; i++) score += (cand[i]! - cMean - (target[i]! - tMean)) ** 2;
      score += cand.length * (cMean - tMean) ** 2 * 0.5 + dist * 1e-3;
      if (score < bestScore) {
        bestScore = score;
        best = [x, y];
      }
    }
  }
  if (best) return best;
  // Nowhere fully on the image (a big spot near a corner): towards the middle.
  const mx = img.width / 2 - cx;
  const my = img.height / 2 - cy;
  const len = Math.hypot(mx, my) || 1;
  return [cx + (mx / len) * r * 2.2, cy + (my / len) * r * 2.2];
}

/** A box in pixels. */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const discMeets = (cx: number, cy: number, r: number, b: Box) => cx + r >= b.x && cx - r <= b.x + b.w && cy + r >= b.y && cy - r <= b.y + b.h;

/**
 * The spots a region of the image needs, in order: those that change it, and (going back) those
 * that change where an included spot takes its pixels from. Without a region: all of them.
 */
export function spotsFor(spots: readonly PixelSpot[], region: Box | null): PixelSpot[] {
  if (!region) return [...spots];
  // Heal also reads a ring just outside the source and the spot.
  const pad = (s: PixelSpot) => s.r + 4;
  const needed: Box[] = [region];
  const keep = new Array<boolean>(spots.length).fill(false);
  for (let i = spots.length - 1; i >= 0; i--) {
    const s = spots[i]!;
    if (!needed.some((b) => discMeets(s.cx, s.cy, pad(s), b))) continue;
    keep[i] = true;
    needed.push({ x: s.sx - pad(s), y: s.sy - pad(s), w: 2 * pad(s), h: 2 * pad(s) });
    if (s.mode === 'heal') needed.push({ x: s.cx - pad(s), y: s.cy - pad(s), w: 2 * pad(s), h: 2 * pad(s) });
  }
  return spots.filter((_, i) => keep[i]);
}

/** What Remove (AI) hands the inpainting model for one spot, and how to read its answer back. */
export interface FillRequest {
  /** The crop, in pixels of the image it was taken from. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The image's size. */
  imageWidth: number;
  imageHeight: number;
  /** Camera value that became 1 before the gamma (the crop's own exposure). */
  peak: number;
  /** The crop for the model: 8 bits with a gamma, RGBA. */
  rgba: Uint8ClampedArray;
  /** 255 = keep, 0 = fill (the disc and a pixel more). */
  mask: Uint8Array;
}

const GAMMA = 2.2;

/**
 * The crop around a spot (about six radii across, at least 128 px, on the image) as the model takes
 * it: brought to 8 bits with its own exposure (the 99.8th percentile is white) and a gamma.
 */
export function fillRequest(img: SourceImage, cx: number, cy: number, r: number): FillRequest {
  const side = Math.round(Math.min(1536, Math.max(128, r * 6)));
  const w = Math.min(img.width, side);
  const h = Math.min(img.height, side);
  const x = Math.round(Math.min(img.width - w, Math.max(0, cx - w / 2)));
  const y = Math.round(Math.min(img.height - h, Math.max(0, cy - h / 2)));
  const maxes = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const o = ((y + j) * img.width + x + i) * 3;
      maxes[j * w + i] = Math.max(img.data[o]!, img.data[o + 1]!, img.data[o + 2]!);
    }
  const sorted = maxes.slice().sort();
  const peak = Math.max(64, sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.998))]!);
  const rgba = new Uint8ClampedArray(w * h * 4);
  const mask = new Uint8Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const o = ((y + j) * img.width + x + i) * 3;
      const k = j * w + i;
      for (let c = 0; c < 3; c++) rgba[k * 4 + c] = Math.round(255 * Math.min(1, img.data[o + c]! / peak) ** (1 / GAMMA));
      rgba[k * 4 + 3] = 255;
      mask[k] = Math.hypot(x + i - cx, y + j - cy) <= r + 1.5 ? 0 : 255;
    }
  return { x, y, w, h, imageWidth: img.width, imageHeight: img.height, peak, rgba, mask };
}

/** The model's answer to `req` (RGBA, same size) back in camera RGB, as a fill for any decode size. */
export function fillFromResult(req: FillRequest, rgba: Uint8ClampedArray): SpotFill {
  const n = req.w * req.h;
  const data = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) data[k * 3 + c] = (rgba[k * 4 + c]! / 255) ** GAMMA * req.peak;
  return { u0: req.x / req.imageWidth, v0: req.y / req.imageHeight, u1: (req.x + req.w) / req.imageWidth, v1: (req.y + req.h) / req.imageHeight, width: req.w, height: req.h, data };
}
