// HEIC/HEIF photos (iPhones, many Android phones), decoded with libheif in WebAssembly, so they
// open at full size in every browser, not only Safari. The colours stay as the file has them:
// iPhones save Display P3, which the browser's own decoder (Safari) squeezes into 8-bit sRGB. Here
// the pixels go in as linear values in the file's own primaries, and the "camera matrix" takes
// them to sRGB, as for a RAW: the editor works in ProPhoto, so nothing outside sRGB is lost.
//
// libheif itself does no colour management, so the colour comes from the file's `colr` box: an
// ICC profile (Apple) or an nclx code (most others). Only matrix/TRC ICC profiles and SDR nclx
// transfers are understood; anything else (PQ or HLG HDR, a LUT profile) is refused, and the
// editor falls back to Immich's JPEG of the photo.
//
// Two decoders do the HEVC: the device's own (VideoDecoder, heif-device.ts), which comes with the
// device's HEVC licence, and, only where the deployment allows it, libheif, which immich-raw
// doesn't ship: it is downloaded when needed (HeicSettings). Both give the same linear image.
import { HeifFile, fourcc, readColourAndBits, type HeifColour, type HeifTransform } from './heif-container.ts';
import type { DecoderInfo } from './types.ts';

export type { HeifColour, HeifTransform } from './heif-container.ts';

/** libheif-js's version; also the HEIF decoder's version in saved edits. */
export const LIBHEIF_VERSION = '1.23.5';
export const HEIF_DECODER: DecoderInfo = { name: 'libheif', version: LIBHEIF_VERSION, libraw: '', demosaic: 'none' };
/** The device's HEVC decoder through WebCodecs (heif-device.ts). */
export const HEIF_DEVICE_DECODER: DecoderInfo = { name: 'webcodecs-hevc', version: '1', libraw: '', demosaic: 'none' };

type Mat3 = [[number, number, number], [number, number, number], [number, number, number]];

export interface HeifInfo {
  colour: HeifColour | null;
  /** Bits per channel from the `pixi` box, or null when the file doesn't say. */
  bits: number | null;
}

/** How to turn the decoded codes into linear values, and those into linear sRGB. */
export interface HeifColourSpace {
  /** Per channel: code / maxCode (0..1) -> linear 0..1. */
  toLinear: [(v: number) => number, (v: number) => number, (v: number) => number];
  /** Linear file RGB -> linear sRGB (D65). Identity for sRGB files. */
  toSrgb: Mat3;
  /** For messages: "sRGB", "Display P3", "BT.2020", "ICC". */
  name: string;
}

/** A decoded HEIF image: linear RGB in the file's primaries, upright (irot/imir applied). */
export interface HeifImage {
  width: number;
  height: number;
  /** Interleaved RGB, linear, 0..65535. */
  data: Uint16Array;
  toSrgb: Mat3;
  space: string;
  /** Bits per channel the image was decoded with (8, 10, 12). */
  bits: number;
}

/**
 * Why a HEIC couldn't be decoded, for the editor's note: 'no-hevc' the device has no HEVC decoder
 * (and libheif isn't allowed), 'download' libheif couldn't be downloaded or wasn't the expected
 * file, 'hdr' an HDR photo, 'off' HEIC decoding is turned off, 'format' something in the file.
 */
export type HeicFailure = 'no-hevc' | 'download' | 'hdr' | 'off' | 'format';

export class UnsupportedHeifError extends Error {
  override name = 'UnsupportedHeifError';
  readonly reason: HeicFailure;
  constructor(message: string, reason: HeicFailure = 'format') {
    super(message);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------- file type

/** HEVC-coded HEIF brands. AVIF (also HEIF) is left to the browser, which reads it everywhere. */
const HEVC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx']);

/** True for a HEIC file (HEIF with HEVC images), from its `ftyp` box. */
export function isHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || fourcc(bytes, 4) !== 'ftyp') return false;
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  const end = Math.min(size, bytes.length);
  if (HEVC_BRANDS.has(fourcc(bytes, 8))) return true;
  for (let p = 16; p + 4 <= end; p += 4) if (HEVC_BRANDS.has(fourcc(bytes, p))) return true;
  return false;
}

/** The colour box and bit depth of the primary image (or of its first tile, for a grid). */
export function readHeifInfo(bytes: Uint8Array): HeifInfo {
  try {
    return readColourAndBits(new HeifFile(bytes));
  } catch {
    return { colour: null, bits: null };
  }
}

// ---------------------------------------------------------------- colour

const mul3 = (a: Mat3, b: Mat3): Mat3 => {
  const row = (r: readonly number[]) => [0, 1, 2].map((j) => r[0]! * b[0][j] + r[1]! * b[1][j] + r[2]! * b[2][j]) as [number, number, number];
  return [row(a[0]), row(a[1]), row(a[2])];
};

function inv3(m: Mat3): Mat3 {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new UnsupportedHeifError('The photo’s colour profile has no usable matrix.');
  return [
    [A / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [C / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

const IDENTITY: Mat3 = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** Linear sRGB (D65) -> XYZ, as LibRaw has it (color.ts). */
const SRGB_TO_XYZ: Mat3 = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
];
const XYZ_TO_SRGB = inv3(SRGB_TO_XYZ);
/** Bradford adaptation, D50 -> D65 (ICC profiles are D50). */
const BRADFORD_D50_TO_D65: Mat3 = [
  [0.9555766, -0.0230393, 0.0631636],
  [-0.0282895, 1.0099416, 0.0210077],
  [0.0122982, -0.020483, 1.3299098],
];

/** RGB -> XYZ for primaries and white given as xy chromaticities. */
function rgbToXyz(r: [number, number], g: [number, number], b: [number, number], w: [number, number]): Mat3 {
  const col = ([x, y]: [number, number]) => [x / y, 1, (1 - x - y) / y];
  const [R, G, B] = [col(r), col(g), col(b)];
  const m: Mat3 = [
    [R[0]!, G[0]!, B[0]!],
    [R[1]!, G[1]!, B[1]!],
    [R[2]!, G[2]!, B[2]!],
  ];
  const W = col(w);
  const inv = inv3(m);
  const s = [0, 1, 2].map((i) => inv[i]![0]! * W[0]! + inv[i]![1]! * W[1]! + inv[i]![2]! * W[2]!);
  return m.map((row) => row.map((v, j) => v * s[j]!)) as Mat3;
}

const D65: [number, number] = [0.3127, 0.329];
/** nclx colour primaries (ITU-T H.273) with D65 white: RGB -> linear sRGB. */
const NCLX_PRIMARIES: Record<number, { name: string; toSrgb: Mat3 }> = {
  1: { name: 'sRGB', toSrgb: IDENTITY },
  2: { name: 'sRGB', toSrgb: IDENTITY }, // unspecified
  9: { name: 'BT.2020', toSrgb: mul3(XYZ_TO_SRGB, rgbToXyz([0.708, 0.292], [0.17, 0.797], [0.131, 0.046], D65)) },
  12: { name: 'Display P3', toSrgb: mul3(XYZ_TO_SRGB, rgbToXyz([0.68, 0.32], [0.265, 0.69], [0.15, 0.06], D65)) },
};

/** The sRGB curve, code (0..1) -> linear. */
export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** What the decoder makes of the file's colour box (null: none, read as sRGB). */
export function heifColourSpace(colour: HeifColour | null): HeifColourSpace {
  if (!colour) return { toLinear: [srgbToLinear, srgbToLinear, srgbToLinear], toSrgb: IDENTITY, name: 'sRGB' };
  if (colour.kind === 'icc') return iccColourSpace(colour.profile);
  const prim = NCLX_PRIMARIES[colour.primaries];
  if (!prim) throw new UnsupportedHeifError(`HEIF colour primaries ${colour.primaries} aren’t supported.`);
  let curve: (v: number) => number;
  switch (colour.transfer) {
    // sRGB, unspecified, and the BT.709 family (shown like sRGB, as browsers do).
    case 1:
    case 2:
    case 6:
    case 13:
    case 14:
    case 15:
      curve = srgbToLinear;
      break;
    case 8:
      curve = (v) => v;
      break;
    default:
      // 16 PQ, 18 HLG: HDR photos.
      throw new UnsupportedHeifError(`HEIF transfer characteristics ${colour.transfer} (HDR) aren’t supported.`, 'hdr');
  }
  return { toLinear: [curve, curve, curve], toSrgb: prim.toSrgb, name: prim.name };
}

/** A matrix/TRC ICC profile (the kind phones embed) as a colour space. */
export function iccColourSpace(profile: Uint8Array): HeifColourSpace {
  const dv = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  const fail = (why: string) => new UnsupportedHeifError(`The photo’s ICC profile can’t be used: ${why}.`);
  if (profile.length < 132 || fourcc(profile, 36) !== 'acsp') throw fail('not an ICC profile');
  if (fourcc(profile, 16) !== 'RGB ') throw fail('not RGB');
  const tags = new Map<string, { at: number; size: number }>();
  const count = dv.getUint32(128);
  for (let i = 0; i < count; i++) {
    const p = 132 + i * 12;
    if (p + 12 > profile.length) break;
    const at = dv.getUint32(p + 4);
    const size = dv.getUint32(p + 8);
    if (at + size <= profile.length) tags.set(fourcc(profile, p), { at, size });
  }
  const s15 = (p: number) => dv.getInt32(p) / 65536;
  const xyz = (sig: string): [number, number, number] => {
    const t = tags.get(sig);
    if (!t || t.size < 20 || fourcc(profile, t.at) !== 'XYZ ') throw fail(`no ${sig.trim()}`);
    return [s15(t.at + 8), s15(t.at + 12), s15(t.at + 16)];
  };
  const [r, g, b] = [xyz('rXYZ'), xyz('gXYZ'), xyz('bXYZ')];
  const toXyzD50: Mat3 = [
    [r[0], g[0], b[0]],
    [r[1], g[1], b[1]],
    [r[2], g[2], b[2]],
  ];
  const toSrgb = mul3(XYZ_TO_SRGB, mul3(BRADFORD_D50_TO_D65, toXyzD50));
  const trc = (sig: string) => {
    const t = tags.get(sig);
    if (!t) throw fail(`no ${sig}`);
    return readTrc(dv, t.at, t.size, fail);
  };
  return { toLinear: [trc('rTRC'), trc('gTRC'), trc('bTRC')], toSrgb: snapIdentity(toSrgb), name: iccName(profile, tags) ?? 'ICC' };
}

/** sRGB profiles round-trip through D50 with errors of ~1e-4: call those the identity. */
function snapIdentity(m: Mat3): Mat3 {
  const near = m.every((row, i) => row.every((v, j) => Math.abs(v - (i === j ? 1 : 0)) < 2e-3));
  return near ? IDENTITY : m;
}

function readTrc(dv: DataView, at: number, size: number, fail: (why: string) => Error): (v: number) => number {
  const type = String.fromCharCode(dv.getUint8(at), dv.getUint8(at + 1), dv.getUint8(at + 2), dv.getUint8(at + 3));
  if (type === 'curv') {
    const n = dv.getUint32(at + 8);
    if (n === 0) return (v) => v;
    if (n === 1) {
      const gamma = dv.getUint16(at + 12) / 256;
      return (v) => v ** gamma;
    }
    if (12 + n * 2 > size) throw fail('short curve');
    const table = Float64Array.from({ length: n }, (_, i) => dv.getUint16(at + 12 + i * 2) / 65535);
    return (v) => {
      const x = Math.min(Math.max(v, 0), 1) * (n - 1);
      const i = Math.min(Math.floor(x), n - 2);
      return table[i]! + (table[i + 1]! - table[i]!) * (x - i);
    };
  }
  if (type === 'para') {
    const fn = dv.getUint16(at + 8);
    const want = [1, 3, 4, 5, 7][fn];
    if (want === undefined || 12 + want * 4 > size) throw fail(`parametric curve type ${fn}`);
    const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: want }, (_, i) => dv.getInt32(at + 12 + i * 4) / 65536);
    const pow = (x: number) => (x > 0 ? x ** g! : 0);
    switch (fn) {
      case 0:
        return (v) => pow(v);
      case 1:
        return (v) => (v >= -b / a ? pow(a * v + b) : 0);
      case 2:
        return (v) => (v >= -b / a ? pow(a * v + b) + c : c);
      case 3:
        return (v) => (v >= d ? pow(a * v + b) : c * v);
      default:
        return (v) => (v >= d ? pow(a * v + b) + e : c * v + f);
    }
  }
  throw fail(`curve type ${type.trim()}`);
}

/** The profile's description ("Display P3"), if it has a plain one. */
function iccName(profile: Uint8Array, tags: Map<string, { at: number; size: number }>): string | null {
  const t = tags.get('desc');
  if (!t) return null;
  const dv = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  const type = fourcc(profile, t.at);
  if (type === 'mluc' && dv.getUint32(t.at + 8) > 0) {
    const len = dv.getUint32(t.at + 20);
    const off = dv.getUint32(t.at + 24);
    if (t.at + off + len > profile.length) return null;
    let s = '';
    for (let i = 0; i + 1 < len; i += 2) s += String.fromCharCode(dv.getUint16(t.at + off + i));
    return s.trim() || null;
  }
  if (type === 'desc') {
    const len = dv.getUint32(t.at + 8);
    if (t.at + 12 + len > profile.length) return null;
    return new TextDecoder().decode(profile.subarray(t.at + 12, t.at + 12 + len)).replace(/\0.*$/s, '').trim() || null;
  }
  return null;
}

// ---------------------------------------------------------------- decoding

/** The parts of libheif-js (its Embind API) used here. */
export interface LibHeif {
  HeifDecoder: new () => { decode(bytes: Uint8Array): LibHeifImage[] };
  heif_js_decode_image2(handle: unknown, colorspace: unknown, chroma: unknown): Promise<LibHeifDecoded>;
  heif_image_release(image: unknown): void;
  heif_colorspace: { heif_colorspace_RGB: unknown };
  heif_chroma: { heif_chroma_interleaved_RGB: unknown; heif_chroma_interleaved_RRGGBB_LE: unknown };
}

interface LibHeifImage {
  handle: unknown;
  is_primary(): boolean;
  free(): void;
}

interface LibHeifDecoded {
  code?: unknown;
  message?: string;
  image?: unknown;
  channels?: { width: number; height: number; stride: number; bits_per_pixel: number; data: Uint8Array }[];
}

/**
 * Decodes the primary image of a HEIC file with `lib`: linear RGB in the file's primaries, the
 * file's rotation and mirroring applied. Throws UnsupportedHeifError for colour it can't handle.
 */
export async function decodeHeic(lib: LibHeif, bytes: Uint8Array): Promise<HeifImage> {
  const info = readHeifInfo(bytes);
  const space = heifColourSpace(info.colour);
  const images = new lib.HeifDecoder().decode(bytes);
  if (!images.length) throw new Error('The HEIC file has no image libheif can read.');
  try {
    const primary = images.find((i) => i.is_primary()) ?? images[0]!;
    // 8-bit files decode to 8 bits (half the memory: 48 MP is 146 MB instead of 293 MB);
    // deeper ones, or files that don't say, to 16-bit words.
    const eight = info.bits === 8;
    const chroma = eight ? lib.heif_chroma.heif_chroma_interleaved_RGB : lib.heif_chroma.heif_chroma_interleaved_RRGGBB_LE;
    const decoded = await lib.heif_js_decode_image2(primary.handle, lib.heif_colorspace.heif_colorspace_RGB, chroma);
    try {
      const plane = decoded.channels?.[0];
      if (!plane || decoded.code) throw new Error(`libheif couldn’t decode the photo${decoded.message ? `: ${decoded.message}` : ''}.`);
      const bits = eight ? 8 : plane.bits_per_pixel;
      return { ...toLinear16(plane, eight, bits, space), toSrgb: space.toSrgb, space: space.name, bits };
    } finally {
      if (decoded.image) lib.heif_image_release(decoded.image);
    }
  } finally {
    for (const i of images) i.free();
  }
}

/** One look-up table per channel: code -> linear 0..65535. */
export function luts(bits: number, space: HeifColourSpace): Uint16Array[] {
  const max = (1 << bits) - 1;
  return space.toLinear.map((f) => {
    const lut = new Uint16Array(max + 1);
    for (let i = 0; i <= max; i++) lut[i] = Math.round(Math.min(Math.max(f(i / max), 0), 1) * 65535);
    return lut;
  });
}

function toLinear16(plane: { width: number; height: number; stride: number; data: Uint8Array }, eight: boolean, bits: number, space: HeifColourSpace) {
  const { width, height, stride, data } = plane;
  const [lr, lg, lb] = luts(bits, space) as [Uint16Array, Uint16Array, Uint16Array];
  const out = new Uint16Array(width * height * 3);
  const max = (1 << bits) - 1;
  if (eight) {
    for (let y = 0; y < height; y++) {
      let s = y * stride;
      let o = y * width * 3;
      for (let x = 0; x < width; x++, s += 3) {
        out[o++] = lr[data[s]!]!;
        out[o++] = lg[data[s + 1]!]!;
        out[o++] = lb[data[s + 2]!]!;
      }
    }
  } else {
    const words = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let y = 0; y < height; y++) {
      let s = y * stride;
      let o = y * width * 3;
      for (let x = 0; x < width; x++, s += 6) {
        out[o++] = lr[Math.min(words.getUint16(s, true), max)]!;
        out[o++] = lg[Math.min(words.getUint16(s + 2, true), max)]!;
        out[o++] = lb[Math.min(words.getUint16(s + 4, true), max)]!;
      }
    }
  }
  return { width, height, data: out };
}

// ---------------------------------------------------------------- transforms

/** Applies irot / imir / clap to interleaved RGB, as libheif does (heif-container.ts). */
export function applyTransforms(img: { width: number; height: number; data: Uint16Array }, transforms: readonly HeifTransform[]): { width: number; height: number; data: Uint16Array } {
  let { width: w, height: h, data } = img;
  for (const t of transforms) {
    if (t.kind === 'crop') {
      const out = new Uint16Array(t.width * t.height * 3);
      for (let y = 0; y < t.height; y++) out.set(data.subarray(((t.y + y) * w + t.x) * 3, ((t.y + y) * w + t.x + t.width) * 3), y * t.width * 3);
      [w, h, data] = [t.width, t.height, out];
      continue;
    }
    const turns = t.kind === 'rotate' ? t.turns : 0;
    const nw = turns & 1 ? h : w;
    const nh = turns & 1 ? w : h;
    const out = new Uint16Array(data.length);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        // The source pixel of (x, y) in the result.
        let sx: number;
        let sy: number;
        if (t.kind === 'mirror') {
          sx = t.axis === 'vertical' ? w - 1 - x : x;
          sy = t.axis === 'vertical' ? y : h - 1 - y;
        } else if (turns === 1) {
          // 90° counter-clockwise
          sx = w - 1 - y;
          sy = x;
        } else if (turns === 2) {
          sx = w - 1 - x;
          sy = h - 1 - y;
        } else {
          sx = y;
          sy = h - 1 - x;
        }
        const s = (sy * w + sx) * 3;
        const o = (y * nw + x) * 3;
        out[o] = data[s]!;
        out[o + 1] = data[s + 1]!;
        out[o + 2] = data[s + 2]!;
      }
    }
    [w, h, data] = [nw, nh, out];
  }
  return { width: w, height: h, data };
}

// ---------------------------------------------------------------- settings and worker

/**
 * How HEIC photos are decoded (the deployment's HEIC_DECODER):
 * - 'device': the browser's VideoDecoder, i.e. the HEVC decoder of the device (licensed with it);
 *   where it has none, the browser's own image decoder (Safari), else Immich's JPEG.
 * - 'libheif': as 'device', then libheif, downloaded from `libheifUrl` when first needed. It is
 *   not part of immich-raw: HEVC is patented in many countries, and whoever enables this decides.
 * - 'off': no HEIC decoding of our own: the browser's image decoder, else Immich's JPEG.
 */
export type HeicMode = 'device' | 'libheif' | 'off';

/** libheif-js's ES module bundle (the .wasm inside), on jsDelivr. */
export const LIBHEIF_CDN_URL = `https://cdn.jsdelivr.net/npm/libheif-js@${LIBHEIF_VERSION}/libheif-wasm/libheif-bundle.mjs`;
/** SHA-256 of that file: a download that differs is refused (a mirror must serve the same file). */
export const LIBHEIF_SHA256 = '095194187be00d3e36335b8ad7f5552d70655e5e2159486d7d36cd4daa47bba9';

export interface HeicSettings {
  mode: HeicMode;
  libheifUrl: string;
}

let settings: HeicSettings = { mode: 'device', libheifUrl: LIBHEIF_CDN_URL };

export function setHeicSettings(next: Partial<HeicSettings>): void {
  settings = { ...settings, ...next };
}

export function heicSettings(): HeicSettings {
  return settings;
}

export interface HeifWork {
  decoder: 'device' | 'libheif';
  bytes: Uint8Array;
  /** libheif only. */
  url?: string;
  sha256?: string;
}

export type HeifReply = { ok: true; image: HeifImage } | { ok: false; message: string; reason: HeicFailure | null };

/**
 * Decodes a HEIC file in a worker of its own, which ends afterwards (a decoder's memory grows to
 * the size of the photo and WebAssembly never gives it back). Rejects with UnsupportedHeifError
 * when this decoder can't do the photo (no HEVC on the device, HDR, ...).
 */
export function decodeHeicInWorker(decoder: 'device' | 'libheif', bytes: Uint8Array, signal?: AbortSignal): Promise<HeifImage> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./heif.worker.ts', import.meta.url), { type: 'module' });
    const done = () => {
      worker.terminate();
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      done();
      reject(signal!.reason);
    };
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = (e: MessageEvent<HeifReply>) => {
      done();
      const r = e.data;
      if (r.ok) resolve(r.image);
      else reject(r.reason ? new UnsupportedHeifError(r.message, r.reason) : new Error(r.message));
    };
    worker.onerror = (e) => {
      done();
      reject(new Error(e.message || 'The HEIC decoder stopped.'));
    };
    // A copy, so the caller keeps its bytes (they may be cached or decoded again).
    const copy = bytes.slice();
    const work: HeifWork =
      decoder === 'libheif' ? { decoder, bytes: copy, url: new URL(settings.libheifUrl, location.href).href, sha256: LIBHEIF_SHA256 } : { decoder, bytes: copy };
    worker.postMessage(work, [copy.buffer]);
  });
}

/** The decoders to try for a HEIC, in order, under the current settings. */
export function heicDecoders(): ('device' | 'libheif')[] {
  return settings.mode === 'off' ? [] : settings.mode === 'libheif' ? ['device', 'libheif'] : ['device'];
}
