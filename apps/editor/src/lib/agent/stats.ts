// Numbers about a rendered preview, for agents that edit without looking only at the picture:
// how bright it is (in stops from middle grey), what is clipped, whether it has a colour cast.
// Measured on the sRGB 8-bit pixels the preview shows.

export interface ImageStats {
  width: number;
  height: number;
  /** Luma (Rec. 709 weights on sRGB values, 0..255) percentiles. */
  luma: { p1: number; p5: number; p50: number; p95: number; p99: number; mean: number };
  /** The median's brightness in stops from middle grey (18 % linear): 0 = middle grey. */
  medianEv: number;
  /** Fraction (0..1) of pixels with any channel at 255 / every channel at 0..2. */
  clipped: { highlights: number; shadows: number; red: number; green: number; blue: number };
  /** Mean saturation (HSV, 0..1). */
  saturation: number;
  /**
   * Mean of R - G and B - G over the midtones (luma 40..215), -255..255. Clearly above 0 on a
   * scene that should be neutral: a red / blue cast (warm when red > 0 and blue < 0).
   */
  cast: { redMinusGreen: number; blueMinusGreen: number };
  /** 32-bin luma histogram, fractions of the pixel count. */
  histogram: number[];
}

const BINS = 32;

function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function percentile(counts: Uint32Array, total: number, q: number): number {
  const target = q * total;
  let seen = 0;
  for (let i = 0; i < counts.length; i++) {
    seen += counts[i]!;
    if (seen >= target) return i;
  }
  return counts.length - 1;
}

/** Statistics of RGBA pixels (alpha ignored). */
export function imageStats(data: Uint8ClampedArray | Uint8Array, width: number, height: number): ImageStats {
  const n = width * height;
  const counts = new Uint32Array(256);
  let sum = 0;
  let satSum = 0;
  let hi = 0;
  let lo = 0;
  const ch = [0, 0, 0];
  let castN = 0;
  let rg = 0;
  let bg = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4]!;
    const g = data[i * 4 + 1]!;
    const b = data[i * 4 + 2]!;
    const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    counts[y]!++;
    sum += y;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    satSum += max === 0 ? 0 : (max - min) / max;
    if (max === 255) hi++;
    if (max <= 2) lo++;
    if (r === 255) ch[0]!++;
    if (g === 255) ch[1]!++;
    if (b === 255) ch[2]!++;
    if (y >= 40 && y <= 215) {
      castN++;
      rg += r - g;
      bg += b - g;
    }
  }
  const total = Math.max(1, n);
  const histogram = new Array<number>(BINS).fill(0);
  for (let v = 0; v < 256; v++) histogram[Math.floor((v * BINS) / 256)]! += counts[v]! / total;
  const p50 = percentile(counts, total, 0.5);
  const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    width,
    height,
    luma: {
      p1: percentile(counts, total, 0.01),
      p5: percentile(counts, total, 0.05),
      p50,
      p95: percentile(counts, total, 0.95),
      p99: percentile(counts, total, 0.99),
      mean: round(sum / total, 1),
    },
    medianEv: round(Math.log2(Math.max(srgbToLinear(p50 / 255), 1e-4) / 0.18), 2),
    clipped: {
      highlights: round(hi / total),
      shadows: round(lo / total),
      red: round(ch[0]! / total),
      green: round(ch[1]! / total),
      blue: round(ch[2]! / total),
    },
    saturation: round(satSum / total, 3),
    cast: { redMinusGreen: round(castN ? rg / castN : 0, 1), blueMinusGreen: round(castN ? bg / castN : 0, 1) },
    histogram: histogram.map((v) => round(v)),
  };
}
