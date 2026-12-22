// HEIC decoding with the device's own HEVC decoder, through WebCodecs: the tiles of the photo go
// to a VideoDecoder as key frames, the frames come back as YUV, and this file turns them into the
// same linear RGB as libheif would (heif.ts): tiles put together, cropped to the image size,
// rotated and mirrored. The HEVC decoding is the operating system's or the GPU's, which comes with
// the device's HEVC licence (Safari; Chrome and Edge where the hardware or OS decodes HEVC).
import { HeifFormatError, heicLayout, type HeifColour } from './heif-container.ts';
import { UnsupportedHeifError, applyTransforms, heifColourSpace, luts, type HeifImage } from './heif.ts';

/** The parts of WebCodecs used here; tests pass their own. */
export interface VideoCodecs {
  VideoDecoder: {
    new (init: { output: (frame: VideoFrameLike) => void; error: (e: Error) => void }): VideoDecoderLike;
    isConfigSupported(config: DecoderConfig): Promise<{ supported?: boolean }>;
  };
  EncodedVideoChunk: new (init: { type: 'key'; timestamp: number; data: Uint8Array }) => unknown;
}

interface DecoderConfig {
  codec: string;
  description: Uint8Array;
  codedWidth: number;
  codedHeight: number;
  optimizeForLatency?: boolean;
}

interface VideoDecoderLike {
  configure(config: DecoderConfig): void;
  decode(chunk: unknown): void;
  flush(): Promise<void>;
  close(): void;
  readonly state: string;
}

export interface VideoFrameLike {
  readonly format: string | null;
  readonly timestamp: number;
  readonly visibleRect: { x: number; y: number; width: number; height: number } | null;
  readonly colorSpace?: { matrix?: string | null; fullRange?: boolean | null } | null;
  allocationSize(): number;
  copyTo(dest: Uint8Array): Promise<{ offset: number; stride: number }[]>;
  close(): void;
}

/** Plane layouts WebCodecs uses for HEVC output: subsampling and bytes per sample. */
const FORMATS: Record<string, { sx: number; sy: number; bits: number; nv12?: boolean }> = {
  I420: { sx: 2, sy: 2, bits: 8 },
  I420P10: { sx: 2, sy: 2, bits: 10 },
  I420P12: { sx: 2, sy: 2, bits: 12 },
  I422: { sx: 2, sy: 1, bits: 8 },
  I422P10: { sx: 2, sy: 1, bits: 10 },
  I422P12: { sx: 2, sy: 1, bits: 12 },
  I444: { sx: 1, sy: 1, bits: 8 },
  I444P10: { sx: 1, sy: 1, bits: 10 },
  I444P12: { sx: 1, sy: 1, bits: 12 },
  NV12: { sx: 2, sy: 2, bits: 8, nv12: true },
};

/** Kr, Kb of the YCbCr matrix (ITU-T H.273 matrix_coefficients); null for GBR (0). */
function matrixFromNclx(code: number): [number, number] | null {
  switch (code) {
    case 0:
      return null;
    case 1:
      return [0.2126, 0.0722];
    case 9:
    case 10:
      return [0.2627, 0.0593];
    case 4:
      return [0.3, 0.11];
    case 7:
      return [0.212, 0.087];
    default:
      // 5, 6 (BT.601) and unspecified (2): libheif's default.
      return [0.299, 0.114];
  }
}

function matrixFromWebCodecs(name: string): [number, number] | null | undefined {
  switch (name) {
    case 'rgb':
      return null;
    case 'bt709':
      return [0.2126, 0.0722];
    case 'bt2020-ncl':
      return [0.2627, 0.0593];
    case 'bt470bg':
    case 'smpte170m':
      return [0.299, 0.114];
    default:
      return undefined;
  }
}

/**
 * The YCbCr matrix and range, in libheif's order: what the decoder read from the HEVC stream (its
 * VUI, which browsers report as the frame's colorSpace), else the file's nclx colour box, else
 * BT.601 full range.
 */
function yuvParams(colour: HeifColour | null, frame: VideoFrameLike): { k: [number, number] | null; full: boolean } {
  const cs = frame.colorSpace;
  const nclx = colour?.kind === 'nclx' ? colour : null;
  const fromStream = cs?.matrix ? matrixFromWebCodecs(cs.matrix) : undefined;
  const k = fromStream !== undefined ? fromStream : nclx ? matrixFromNclx(nclx.matrix) : ([0.299, 0.114] as [number, number]);
  const full = typeof cs?.fullRange === 'boolean' ? cs.fullRange : (nclx?.fullRange ?? true);
  return { k, full };
}

/**
 * Decodes the primary image of a HEIC file with the device's HEVC decoder. Rejects with
 * UnsupportedHeifError when the device can't (no WebCodecs, no HEVC, a layout this doesn't read).
 */
export async function decodeHeicOnDevice(bytes: Uint8Array, codecs: VideoCodecs | null = webCodecs()): Promise<HeifImage> {
  if (!codecs) throw new UnsupportedHeifError('This browser has no video decoder (WebCodecs).', 'no-hevc');
  let layout;
  try {
    layout = heicLayout(bytes);
  } catch (e) {
    if (e instanceof HeifFormatError) throw new UnsupportedHeifError(e.message);
    throw e;
  }
  const space = heifColourSpace(layout.colour);
  const config: DecoderConfig = { codec: layout.codec, description: layout.hvcC, codedWidth: layout.tileWidth, codedHeight: layout.tileHeight, optimizeForLatency: true };
  const support = await codecs.VideoDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
  if (!support.supported) throw new UnsupportedHeifError(`This device can’t decode HEVC (${layout.codec}).`, 'no-hevc');

  const { width, height } = layout;
  const out = new Uint16Array(width * height * 3);
  let bits = 0;
  let tables: Uint16Array[] | null = null;
  let failure: Error | null = null;
  let pending = Promise.resolve();

  const place = async (frame: VideoFrameLike) => {
    try {
      const tile = layout.tiles[frame.timestamp];
      const fmt = frame.format && FORMATS[frame.format];
      if (!tile) throw new Error(`The decoder returned an unknown frame (${frame.timestamp}).`);
      if (!fmt) throw new UnsupportedHeifError(`The decoder’s frame format ${frame.format ?? '?'} isn’t supported.`, 'no-hevc');
      if (!tables || bits !== fmt.bits) {
        bits = fmt.bits;
        tables = luts(bits, space);
      }
      const buf = new Uint8Array(frame.allocationSize());
      const planes = await frame.copyTo(buf);
      const c = layout.tileCrop;
      writeTile(out, width, height, tile.x, tile.y, c, buf, planes, fmt, yuvParams(layout.colour, frame), tables);
    } catch (e) {
      failure ??= e instanceof Error ? e : new Error(String(e));
    } finally {
      frame.close();
    }
  };

  const decoder = new codecs.VideoDecoder({
    output: (frame) => {
      pending = pending.then(() => place(frame));
    },
    error: (e) => {
      failure ??= new UnsupportedHeifError(`The device’s HEVC decoder failed: ${e.message}`, 'no-hevc');
    },
  });
  try {
    decoder.configure(config);
    layout.tiles.forEach((t, i) => decoder.decode(new codecs.EncodedVideoChunk({ type: 'key', timestamp: i, data: t.data })));
    await decoder.flush().catch((e: Error) => {
      failure ??= new UnsupportedHeifError(`The device’s HEVC decoder failed: ${e.message}`, 'no-hevc');
    });
    await pending;
  } finally {
    if (decoder.state !== 'closed') decoder.close();
  }
  if (failure) throw failure;
  const img = applyTransforms({ width, height, data: out }, layout.transforms);
  return { ...img, toSrgb: space.toSrgb, space: space.name, bits };
}

function webCodecs(): VideoCodecs | null {
  const g = globalThis as unknown as Partial<VideoCodecs>;
  return g.VideoDecoder && g.EncodedVideoChunk ? (g as VideoCodecs) : null;
}

/** The `crop` part of one decoded tile (planar or NV12 YCbCr) into the linear RGB image at (x0, y0), clipped to its size. */
function writeTile(
  out: Uint16Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  crop: { x: number; y: number; width: number; height: number },
  buf: Uint8Array,
  planes: { offset: number; stride: number }[],
  fmt: { sx: number; sy: number; bits: number; nv12?: boolean },
  { k, full }: { k: [number, number] | null; full: boolean },
  tables: Uint16Array[],
): void {
  const wide = fmt.bits > 8;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const sample = wide ? (at: number) => dv.getUint16(at, true) : (at: number) => buf[at]!;
  const bpp = wide ? 2 : 1;
  const max = (1 << fmt.bits) - 1;
  const scale = 1 << (fmt.bits - 8);
  const [yOff, ySpan] = full ? [0, max] : [16 * scale, 219 * scale];
  const [cMid, cSpan] = full ? [1 << (fmt.bits - 1), max] : [128 * scale, 224 * scale];
  const [lr, lg, lb] = tables as [Uint16Array, Uint16Array, Uint16Array];
  const yPlane = planes[0]!;
  // Chroma samples of the whole coded tile: the crop is a window into it.
  const cw = Math.ceil((crop.x + crop.width) / fmt.sx);
  const ch = Math.ceil((crop.y + crop.height) / fmt.sy);

  // Chroma at a luma position, bilinear between the (centred) chroma samples.
  const chroma = (plane: number, cx: number, cy: number) => {
    if (fmt.nv12) {
      const p = planes[1]!;
      return sample(p.offset + cy * p.stride + cx * 2 + plane);
    }
    const p = planes[1 + plane]!;
    return sample(p.offset + cy * p.stride + cx * bpp);
  };
  const w = Math.min(crop.width, width - x0);
  const h = Math.min(crop.height, height - y0);
  const kr = k?.[0] ?? 0;
  const kb = k?.[1] ?? 0;
  const kg = 1 - kr - kb;
  for (let row = 0; row < h; row++) {
    const y = row + crop.y;
    const fy = fmt.sy === 1 ? y : Math.min(Math.max((y + 0.5) / fmt.sy - 0.5, 0), ch - 1);
    const cy0 = Math.floor(fy);
    const cy1 = Math.min(cy0 + 1, ch - 1);
    const wy = fy - cy0;
    let o = ((y0 + row) * width + x0) * 3;
    for (let col = 0; col < w; col++) {
      const x = col + crop.x;
      const fx = fmt.sx === 1 ? x : Math.min(Math.max((x + 0.5) / fmt.sx - 0.5, 0), cw - 1);
      const cx0 = Math.floor(fx);
      const cx1 = Math.min(cx0 + 1, cw - 1);
      const wx = fx - cx0;
      const bil = (plane: number) =>
        (chroma(plane, cx0, cy0) * (1 - wx) + chroma(plane, cx1, cy0) * wx) * (1 - wy) + (chroma(plane, cx0, cy1) * (1 - wx) + chroma(plane, cx1, cy1) * wx) * wy;
      const Y = (sample(yPlane.offset + y * yPlane.stride + x * bpp) - yOff) / ySpan;
      const cb = (bil(0) - cMid) / cSpan;
      const cr = (bil(1) - cMid) / cSpan;
      let r: number;
      let g: number;
      let b: number;
      if (k) {
        r = Y + 2 * (1 - kr) * cr;
        b = Y + 2 * (1 - kb) * cb;
        g = (Y - kr * r - kb * b) / kg;
      } else {
        // GBR: Y is G, Cb is B, Cr is R.
        g = Y;
        b = cb + 0.5;
        r = cr + 0.5;
      }
      out[o++] = lr[code(r, max)]!;
      out[o++] = lg[code(g, max)]!;
      out[o++] = lb[code(b, max)]!;
    }
  }
}

const code = (v: number, max: number) => Math.round(Math.min(Math.max(v, 0), 1) * max);
