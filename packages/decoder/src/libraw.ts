// libraw-wasm wrapper. Each decode runs in its own LibRaw instance (= its own worker),
// disposed afterwards: WASM memory never shrinks, so reusing a worker would keep the
// peak (up to ~1.5 GB at 61 MP) alive for the whole session.
import type LibRawType from '@immich-raw/libraw';
import { camXyzFromRgbCam, hasCamXyz } from './color.ts';
import { highlightModeEv } from './highlight.ts';
import { isJxlDng, librawBytes } from './jxl.ts';
import { startMeasure } from './timing.ts';
import type { DecoderInfo, LinearImage, PhotoSession, RawMeta, SensorData } from './types.ts';

// libraw-wasm (our single-threaded build in packages/libraw) is loaded unbundled from its own
// folder (the app copies packages/libraw/lib there). Its worker and libraw.wasm are found
// relative to that script at runtime, and libraw.wasm stays a separate, replaceable file (LGPL).
let librawUrl = '/immich-raw/libraw/index.js';
let librawModule: Promise<typeof LibRawType> | null = null;

/** Where to load libraw-wasm's index.js from. Call before the first decode. */
export function setLibRawUrl(url: string): void {
  librawUrl = url;
  librawModule = null;
  dropSpare();
}

function loadLibRaw(): Promise<typeof LibRawType> {
  librawModule ??= import(/* @vite-ignore */ librawUrl).then((m: { default: typeof LibRawType }) => m.default);
  return librawModule;
}

// A LibRaw instance started ahead of time. Its worker loads and instantiates the WebAssembly as
// soon as it exists, so the decode that takes it doesn't wait for that. It still serves one
// decode only and is disposed afterwards, like any other instance.
let spare: Promise<LibRawType> | null = null;

/**
 * Starts the next decode's worker now (e.g. while the photo downloads). Keeps at most one
 * waiting; the next decode takes it.
 */
export function prewarmDecoder(): void {
  if (spare) return;
  const started = loadLibRaw().then((LibRaw) => new LibRaw());
  spare = started;
  started.catch(() => {
    if (spare === started) spare = null;
  });
}

function dropSpare(): void {
  spare?.then((raw) => raw.dispose(), () => {});
  spare = null;
}

/** The waiting instance from prewarmDecoder(), or a new one. */
async function takeLibRaw(): Promise<LibRawType> {
  const waiting = spare;
  spare = null;
  if (waiting) {
    try {
      return await waiting;
    } catch {
      // fall through to a fresh instance
    }
  }
  const LibRaw = await loadLibRaw();
  return new LibRaw();
}

// Settings checked on Canon, Nikon, Sony, Fujifilm and Leica samples (docs/development.md, "Decoding"):
// - linear camera RGB, 16-bit, as-shot WB, no auto brightening, no rotation
// - highlight 1: WB multipliers are normalised by their maximum, so no channel clips;
//   channel c saturates at 65535 * mul_c / max(mul)
// - gamm must have 6 entries: the wrapper ignores shorter arrays
const BASE_SETTINGS = {
  outputColor: 0,
  outputBps: 16,
  gamm: [1, 1, 0, 0, 0, 0] as unknown as [number, number],
  noAutoBright: true,
  useCameraWb: true,
  userFlip: 0,
  highlight: 1,
};

/** AHD for Bayer sensors; quality 2 for X-Trans (3-pass Markesteijn takes ~33 s at 40 MP). */
const demosaicFor = (isXTrans: boolean) => (isXTrans ? { userQual: 2, name: 'markesteijn-1pass' } : { userQual: 3, name: 'AHD' });

// '+nothread': built without pthreads (packages/libraw/build), same pixels as the npm 1.6.0.
export const DECODER = { name: 'libraw-wasm', version: '1.6.0+nothread', libraw: '0.22.1' };

interface RawWasmMeta {
  width: number;
  height: number;
  /** The frame the visible area is cut from: never turned. */
  raw_width?: number;
  raw_height?: number;
  flip: number;
  camera_make: string;
  camera_model: string;
  iso_speed: number;
  shutter: number;
  aperture: number;
  focal_len: number;
  filters?: number;
  raw_inset_crops?: { cleft: number; ctop: number; cwidth: number; cheight: number }[];
  shootinginfo?: { BodySerial?: string };
  lens?: { Lens?: string; LensMake?: string; makernotes?: { Lens?: string } };
  color_data?: {
    black: number;
    maximum: number;
    cam_mul: number[];
    pre_mul: number[];
    rgb_cam: number[][];
    cam_xyz: number[][];
    dng_levels?: { baseline_exposure?: number };
  };
}

/**
 * The visible size in sensor orientation, as the decoded images are (userFlip 0). For a
 * quarter turn (flip 5 or 6) LibRaw reports it turned upright: taken as the sensor's, a
 * portrait's zoomed view came out stretched (its frame was turned twice).
 */
export function sensorSize(m: { width: number; height: number; flip?: number; raw_width?: number; raw_height?: number }): { width: number; height: number } {
  // Turned upright, one side is longer than the raw frame's (unless LibRaw left out the frame).
  const turned = ((m.flip ?? 0) & 4) !== 0 && (!m.raw_width || !m.raw_height || m.width > m.raw_width || m.height > m.raw_height);
  return turned ? { width: m.height, height: m.width } : { width: m.width, height: m.height };
}

/**
 * Meta of a photo whose half-size image is `half`, in sensor orientation: a decode kept in the
 * browser before sensorSize() has the size turned upright.
 */
export function sensorMeta(meta: RawMeta, half: { width: number; height: number }): RawMeta {
  if (!(meta.flip & 4) || meta.width === meta.height || meta.width > meta.height === half.width > half.height) return meta;
  return { ...meta, width: meta.height, height: meta.width };
}

function toMeta(m: RawWasmMeta): RawMeta {
  const c = m.color_data;
  const noColor = 'This RAW file has no color information the editor can use.';
  if (!c?.cam_mul || !c.rgb_cam) throw new Error(noColor);
  // Cameras missing from LibRaw's table (e.g. DNGs from new or unusual cameras) come with an
  // all-zero cam_xyz; rebuild it from the file's own matrix, which rgb_cam is made from.
  const camXyz = hasCamXyz(c.cam_xyz) ? c.cam_xyz : camXyzFromRgbCam(c.rgb_cam, c.pre_mul ?? []);
  if (!camXyz) throw new Error(noColor);
  return {
    ...sensorSize(m),
    flip: m.flip ?? 0,
    camMul: c.cam_mul,
    preMul: c.pre_mul,
    rgbCam: c.rgb_cam,
    camXyz,
    black: c.black,
    maximum: c.maximum,
    // LibRaw reports -999 when the file has no DNG BaselineExposure.
    baselineExposure: Math.abs(c.dng_levels?.baseline_exposure ?? 0) <= 10 ? (c.dng_levels?.baseline_exposure ?? 0) : 0,
    isXTrans: m.filters === 9,
    make: m.camera_make ?? '',
    model: m.camera_model ?? '',
    lens: m.lens?.Lens || m.lens?.makernotes?.Lens || '',
    iso: m.iso_speed ?? 0,
    shutter: m.shutter ?? 0,
    aperture: m.aperture ?? 0,
    focalLength: m.focal_len ?? 0,
  };
}

/**
 * A RAF shot at DR200/DR400 (and a Canon with Highlight Tone Priority, a Nikon with Active
 * D-Lighting) is under-exposed by 1 or 2 stops on purpose; the baseline exposure brings it back
 * (see highlightModeEv). Only when the file has none of its own, so applying it again to metadata
 * that already carries it (a cached decode) changes nothing.
 */
export function withHighlightBaseline(meta: RawMeta, bytes: Uint8Array): RawMeta {
  if (meta.baselineExposure !== 0) return meta;
  const ev = highlightModeEv(bytes);
  return ev ? { ...meta, baselineExposure: ev } : meta;
}

/**
 * `label` names the timing measures: `immich-raw:<label> open`, `… metadata`, `… imageData`.
 * `onWorking` is called once the worker has the long part (unpacking and processing): from then
 * on the page's thread can be busy without holding up the decode.
 */
async function decode(bytes: Uint8Array, settings: Record<string, unknown>, withMeta: boolean, label: string, onWorking?: () => void, signal?: AbortSignal) {
  const raw = await takeLibRaw();
  // Stopping ends the worker: whatever it was doing fails with "LibRaw disposed".
  if (signal?.aborted) raw.dispose();
  signal?.addEventListener('abort', () => raw.dispose(), { once: true });
  try {
    // open() transfers (detaches) the buffer it gets, so always hand it a copy. It also waits
    // for the worker's WebAssembly, unless the instance was started early.
    // A JPEG XL DNG is rewritten for LibRaw first (jxl.ts).
    const input = await librawBytes(bytes);
    let done = startMeasure(`${label} open`);
    await raw.open(input.slice(), settings as never);
    done();
    let meta: RawWasmMeta | undefined;
    if (withMeta) {
      done = startMeasure(`${label} metadata`);
      meta = (await raw.metadata(true)) as unknown as RawWasmMeta;
      done();
    }
    done = startMeasure(`${label} imageData`);
    const imgP = raw.imageData();
    onWorking?.();
    const img = await imgP;
    done();
    if (!img || !(img.data instanceof Uint16Array) || img.colors !== 3) {
      throw new Error('The decoder returned no 16-bit RGB image.');
    }
    return { meta, img: { width: img.width, height: img.height, data: img.data } };
  } finally {
    raw.dispose();
  }
}

type FullMeta = RawWasmMeta & { raw_width: number; raw_height: number; top_margin: number; left_margin: number };

/** Default crop (LibRaw reports it in raw-frame coordinates), lens make and body serial. */
function extraMeta(m: FullMeta, width: number, height: number): Pick<SensorData, 'defaultCrop' | 'lensMake' | 'bodySerial'> {
  const inset = m.raw_inset_crops?.[0];
  let defaultCrop: SensorData['defaultCrop'] = null;
  if (inset && inset.cwidth > 0 && inset.cheight > 0 && inset.cwidth < 65535) {
    const x = Math.max(0, inset.cleft - m.left_margin);
    const y = Math.max(0, inset.ctop - m.top_margin);
    const w = Math.min(inset.cwidth, width - x);
    const h = Math.min(inset.cheight, height - y);
    if (w > 16 && h > 16) defaultCrop = { x, y, width: w, height: h };
  }
  return { defaultCrop, lensMake: m.lens?.LensMake ?? '', bodySerial: m.shootinginfo?.BodySerial ?? '' };
}

/**
 * Reads the sensor mosaic for a lossless DNG. LibRaw's metadata doesn't report every black
 * level (per-channel and per-position blacks of Canon, Fuji and DNG files show up as 0), so
 * the colour pattern and the blacks are read off an undemosaiced, unscaled decode instead:
 * there each pixel holds raw - black in its own colour channel only.
 */
export async function readSensor(bytes: Uint8Array): Promise<SensorData> {
  const raw = await takeLibRaw();
  try {
    await raw.open((await librawBytes(bytes)).slice(), { ...BASE_SETTINGS, noInterpolation: true, noAutoScale: true } as never);
    const m = (await raw.metadata(true)) as unknown as FullMeta;
    // imageData() must come first: after rawImageData() it returns an empty image.
    const img = await raw.imageData();
    const sensor = await raw.rawImageData();
    if (!img || !(img.data instanceof Uint16Array) || img.colors !== 3 || !sensor) throw new Error('The decoder returned no sensor data.');
    const { width, height } = img;
    if (sensor.width < width || sensor.height < height) throw new Error('Unexpected sensor size.');
    const meta = withHighlightBaseline(toMeta(m), bytes);
    const pw = meta.isXTrans ? 6 : 2;
    const ph = pw;
    const at = (x: number, y: number) => sensor.data[(sensor.top_margin + y) * sensor.raw_width + sensor.left_margin + x]!;
    // Per pattern position: the colour seen there and how often each black value occurs.
    const colour: number[] = new Array(pw * ph).fill(-1);
    const blacks: Map<number, number>[] = Array.from({ length: pw * ph }, () => new Map());
    const stepY = Math.max(1, Math.floor(height / 400 / ph)) * ph;
    const stepX = Math.max(1, Math.floor(width / 400 / pw)) * pw;
    for (let by = ph; by + ph < height; by += stepY) {
      for (let bx = pw; bx + pw < width; bx += stepX) {
        for (let dy = 0; dy < ph; dy++) {
          for (let dx = 0; dx < pw; dx++) {
            const x = bx + dx;
            const y = by + dy;
            const o = (y * width + x) * 3;
            const v = [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!];
            const lit = v.filter((c) => c > 0).length;
            if (lit !== 1) continue;
            const c = v.findIndex((c) => c > 0);
            const k = (y % ph) * pw + (x % pw);
            if (colour[k] === -1) colour[k] = c;
            else if (colour[k] !== c) throw new Error('The colour filter pattern of this file could not be read.');
            const b = at(x, y) - v[c]!;
            blacks[k]!.set(b, (blacks[k]!.get(b) ?? 0) + 1);
          }
        }
      }
    }
    if (colour.some((c) => c < 0)) throw new Error('The colour filter pattern of this file could not be read (image too dark?).');
    const black = blacks.map((counts) => {
      let best = 0;
      let n = -1;
      for (const [b, c] of counts) if (c > n) [best, n] = [b, c];
      return best;
    });
    // Copy out the visible area.
    const data = new Uint16Array(width * height);
    for (let y = 0; y < height; y++) {
      const start = (sensor.top_margin + y) * sensor.raw_width + sensor.left_margin;
      data.set(sensor.data.subarray(start, start + width), y * width);
    }
    return {
      width,
      height,
      data,
      patternWidth: pw,
      patternHeight: ph,
      pattern: colour,
      black,
      white: m.color_data?.maximum ?? 65535,
      meta,
      ...extraMeta(m, width, height),
    };
  } finally {
    raw.dispose();
  }
}

/**
 * A LibRaw instance with the file open for its metadata (and embedded preview). A JPEG XL DNG is
 * tried as it is first, which needs no decode; only if LibRaw refuses it is it rewritten.
 */
async function openForMeta(bytes: Uint8Array): Promise<LibRawType> {
  const settings = { ...BASE_SETTINGS, halfSize: true } as never;
  let raw = await takeLibRaw();
  try {
    await raw.open(bytes.slice(), settings);
    return raw;
  } catch (e) {
    raw.dispose();
    if (!isJxlDng(bytes)) throw e;
  }
  raw = await takeLibRaw();
  try {
    await raw.open((await librawBytes(bytes)).slice(), settings);
    return raw;
  } catch (e) {
    raw.dispose();
    throw e;
  }
}

/** Default crop, lens make and body serial without decoding the image. */
export async function readExtraMeta(bytes: Uint8Array): Promise<Pick<SensorData, 'defaultCrop' | 'lensMake' | 'bodySerial'>> {
  const raw = await openForMeta(bytes);
  try {
    const m = (await raw.metadata(true)) as unknown as FullMeta;
    const { width, height } = sensorSize(m);
    return extraMeta(m, width, height);
  } finally {
    raw.dispose();
  }
}

/** What a RAW says about itself without decoding its image (readRawInfo). */
export interface RawFileInfo {
  make: string;
  model: string;
  lens: string;
  iso: number;
  /** Seconds. */
  shutter: number;
  aperture: number;
  focalLength: number;
  /** The camera's clock at the shot, read as UTC (LibRaw knows no time zone); null when unknown. */
  takenAt: string | null;
  /** The photo's size as it shows, turned upright. */
  width: number;
  height: number;
  /** LibRaw flip: 0 none, 3 = 180°, 5 = 90° counter-clockwise, 6 = 90° clockwise. */
  flip: number;
  /** The camera's own picture in the file (JPEG bytes, or 8-bit RGB for a bitmap), if it has one. */
  thumbnail: { format: 'jpeg' | 'bitmap'; data: Uint8Array; width: number; height: number } | null;
}

/** EXIF-like facts and the embedded preview of a RAW, without decoding its image. */
export async function readRawInfo(bytes: Uint8Array): Promise<RawFileInfo> {
  const raw = await openForMeta(bytes);
  try {
    const m = (await raw.metadata(true)) as unknown as FullMeta & { timestamp?: Date | number };
    let thumb: Awaited<ReturnType<LibRawType['thumbnailData']>> | undefined;
    try {
      thumb = await raw.thumbnailData();
    } catch {
      thumb = undefined;
    }
    const { width, height } = sensorSize(m);
    const turned = ((m.flip ?? 0) & 4) !== 0;
    // LibRaw makes a time_t of the camera's clock with the C library's mktime, which in the
    // browser uses the browser's time zone: the Date's local fields are the camera's clock.
    const t = m.timestamp instanceof Date ? m.timestamp : typeof m.timestamp === 'number' && m.timestamp > 0 ? new Date(m.timestamp * 1000) : null;
    const takenAt = t && Number.isFinite(t.getTime()) && t.getTime() > 0 ? new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate(), t.getHours(), t.getMinutes(), t.getSeconds())).toISOString() : null;
    return {
      make: m.camera_make ?? '',
      model: m.camera_model ?? '',
      lens: m.lens?.Lens || m.lens?.makernotes?.Lens || '',
      iso: m.iso_speed ?? 0,
      shutter: m.shutter ?? 0,
      aperture: m.aperture ?? 0,
      focalLength: m.focal_len ?? 0,
      takenAt,
      width: turned ? height : width,
      height: turned ? width : height,
      flip: m.flip ?? 0,
      thumbnail: thumb && thumb.data?.length && (thumb.format === 'jpeg' || thumb.format === 'bitmap') ? { format: thumb.format, data: thumb.data, width: thumb.width, height: thumb.height } : null,
    };
  } finally {
    raw.dispose();
  }
}

/**
 * Best-quality demosaic for a lossy DNG of an X-Trans file (3-pass Markesteijn): the result
 * is kept for good, so it's worth the extra time. Same normalisation as full(). (Bayer
 * files use the editor's AHD decode: DHT needs ~1.7 GB at 61 MP, too close to the 2 GB
 * limit of the WebAssembly build.)
 */
export async function decodeBest(bytes: Uint8Array): Promise<{ image: LinearImage } & Pick<SensorData, 'defaultCrop' | 'lensMake' | 'bodySerial'>> {
  const { img, meta } = await decode(bytes, { ...BASE_SETTINGS, userQual: 3 }, true, 'best decode');
  return { image: { ...img, halfSize: false }, ...extraMeta(meta as FullMeta, img.width, img.height) };
}

/**
 * Full-resolution decode with the editor's demosaic (as RawSession.full()), without a session:
 * one frame of an HDR merge. `isXTrans` comes from an earlier open of the same file.
 */
export async function decodeFull(bytes: Uint8Array, isXTrans: boolean, signal?: AbortSignal): Promise<LinearImage> {
  const { userQual } = demosaicFor(isXTrans);
  const { img } = await decode(bytes, { ...BASE_SETTINGS, userQual }, false, 'full decode', undefined, signal);
  return { ...img, halfSize: false };
}

/** 2x2 box downscale of an RGB16 image. */
export function halve(img: { width: number; height: number; data: Uint16Array }): LinearImage {
  const w = Math.max(1, img.width >> 1);
  const h = Math.max(1, img.height >> 1);
  const out = new Uint16Array(w * h * 3);
  const src = img.data;
  const W = img.width;
  for (let y = 0; y < h; y++) {
    const r0 = 2 * y * W;
    const r1 = Math.min(2 * y + 1, img.height - 1) * W;
    for (let x = 0; x < w; x++) {
      const a = (r0 + 2 * x) * 3;
      const b = a + (2 * x + 1 < W ? 3 : 0);
      const c = (r1 + 2 * x) * 3;
      const d = c + (2 * x + 1 < W ? 3 : 0);
      const o = (y * w + x) * 3;
      for (let k = 0; k < 3; k++) out[o + k] = (src[a + k]! + src[b + k]! + src[c + k]! + src[d + k]! + 2) >> 2;
    }
  }
  return { width: w, height: h, data: out, halfSize: true };
}

export class RawSession implements PhotoSession {
  readonly meta: RawMeta;
  readonly half: LinearImage;
  readonly decoder: DecoderInfo;
  private bytes: Uint8Array | null;
  private fullPromise: Promise<LinearImage> | null = null;
  private readonly stop = new AbortController();

  private constructor(bytes: Uint8Array, meta: RawMeta, half: LinearImage) {
    this.bytes = bytes;
    this.meta = meta;
    this.half = half;
    this.decoder = { ...DECODER, demosaic: demosaicFor(meta.isXTrans).name };
  }

  /**
   * Decodes at half size (no demosaic, ~2 s) so editing can start right away. `onWorking`: called
   * when the worker starts the long part of the decode (see decode()). `signal` stops it.
   */
  static async open(bytes: Uint8Array, onWorking?: () => void, signal?: AbortSignal): Promise<RawSession> {
    const { meta, img } = await decode(bytes, { ...BASE_SETTINGS, halfSize: true }, true, 'half decode', onWorking, signal);
    const m = withHighlightBaseline(toMeta(meta!), bytes);
    // LibRaw only shrinks mosaic images; a demosaiced (linear, e.g. lossy) DNG comes back at
    // full size. Keep it as the full image and halve it for editing.
    if (img.width > m.width * 0.75) {
      const session = new RawSession(bytes, m, halve(img));
      session.fullPromise = Promise.resolve({ ...img, halfSize: false });
      return session;
    }
    return new RawSession(bytes, m, { ...img, halfSize: true });
  }

  /**
   * A session from an earlier open() of the same file (e.g. its half image kept in the
   * browser's storage), so the half-size decode is skipped. full() decodes as usual.
   */
  static restore(bytes: Uint8Array, meta: RawMeta, half: LinearImage): RawSession {
    // The cached meta may predate the dynamic-range baseline.
    return new RawSession(bytes, withHighlightBaseline(sensorMeta(meta, half), bytes), { ...half, halfSize: true });
  }

  /** Full-resolution decode (5-10 s, X-Trans ~17 s). Started once, shared by all callers. */
  full(): Promise<LinearImage> {
    if (!this.fullPromise) {
      const bytes = this.bytes;
      if (!bytes) return Promise.reject(new Error('Session closed'));
      const { userQual } = demosaicFor(this.meta.isXTrans);
      this.fullPromise = decode(bytes, { ...BASE_SETTINGS, userQual }, false, 'full decode', undefined, this.stop.signal).then(({ img }) => ({ ...img, halfSize: false }));
      this.fullPromise.catch(() => (this.fullPromise = null));
    }
    return this.fullPromise;
  }

  get fullStarted(): boolean {
    return this.fullPromise !== null;
  }

  /** Drops the file bytes and stops a running full-resolution decode; the half image stays usable. */
  close(): void {
    this.bytes = null;
    this.stop.abort();
  }
}
