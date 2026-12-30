// DNG 1.7 raws whose raw image is JPEG XL (Compression 52546), as recent Samsung and Apple phones
// and Adobe's DNG Converter write them. LibRaw can't decode JPEG XL, so the file is rewritten for
// it: the tiles are decoded (by `decode`, the WebAssembly libjxl of packages/jxl) and appended
// uncompressed, and the raw IFD's tags are pointed at them. Every other byte stays as it was, so
// LibRaw develops the file as any other DNG (black and white levels, colour matrices, opcodes,
// crops, a linearisation table, a mosaic or linear image).
//
// Two kinds of payload (see packages/jxl/build/decode.c):
//  - lossless: the samples as the camera stored them, in the DNG's own units;
//  - lossy (XYB): colours already, decoded to linear sRGB. The camera's colour tags don't apply
//    to them, so they are overwritten in place to say "an sRGB camera, white balanced": the sRGB
//    matrix, a neutral white, no baseline exposure, black 0 and white 65535.
import { readDng, tagValue, tagValues, type DngEntry, type DngIfd, type ParsedDng } from './reader.ts';
import { TAG } from './tags.ts';

export const COMPRESSION_JXL = 52546;
const TAG_ROW_INTERLEAVE = 50975;
const TAG_COLUMN_INTERLEAVE = 52547;
const TAG_SUB_TILE_BLOCK = 50974;
const TAG_AS_SHOT_WHITE_XY = 50729;
const TAG_BLACK_DELTA_H = 50715;
const TAG_BLACK_DELTA_V = 50716;
const TAG_CAMERA_CALIBRATION_1 = 50723;
const TAG_CAMERA_CALIBRATION_2 = 50724;
const TAG_ANALOG_BALANCE = 50727;

/** One decoded codestream: interleaved samples, uint16 as stored (lossless) or linear sRGB (lossy). */
export interface JxlTile {
  width: number;
  height: number;
  channels: number;
  /** Lossy (XYB): linear sRGB, 1 = white; else the samples as stored. */
  colorimetric: boolean;
  data: Uint16Array | Float32Array;
}

/** Decodes codestreams in order; the result has one tile per codestream. */
export type DecodeJxlTiles = (codestreams: Uint8Array[]) => Promise<JxlTile[]>;

/** The DNG's raw IFD when its raw image is JPEG XL; null for any other file. */
export function jxlRawIfd(bytes: Uint8Array): { dng: ParsedDng; ifd: DngIfd } | null {
  // Only TIFF-based files can be one (II*\0, MM\0*).
  if (bytes.length < 8 || !((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 42) || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[3] === 42))) return null;
  let dng: ParsedDng;
  try {
    dng = readDng(bytes);
  } catch {
    return null;
  }
  const ifd = dng.raw;
  return ifd && tagValue(ifd, TAG.Compression) === COMPRESSION_JXL ? { dng, ifd } : null;
}

/** Why a JPEG XL DNG can't be rewritten (a layout this doesn't handle). */
export class UnsupportedJxlDng extends Error {}

const unsupported = (what: string): never => {
  throw new UnsupportedJxlDng(`This JPEG XL DNG isn't supported yet (${what}).`);
};

/** XYZ (D65) to linear sRGB: the ColorMatrix of an "sRGB camera". */
const XYZ_TO_SRGB = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252];
/** Linear sRGB to XYZ (D50, Bradford): its ForwardMatrix. */
const SRGB_TO_XYZ_D50 = [0.4360747, 0.3850649, 0.1430804, 0.2225045, 0.7168786, 0.0606169, 0.0139322, 0.0971045, 0.7141733];
const D65 = 21;

/** Writes into the copy of the file: tag values in place, at their own offsets. */
class Patcher {
  private readonly view: DataView;
  private readonly le: boolean;

  constructor(out: Uint8Array, le: boolean) {
    this.view = new DataView(out.buffer, out.byteOffset, out.byteLength);
    this.le = le;
  }

  /** Integer values (BYTE, SHORT, LONG); each must fit its type. */
  ints(e: DngEntry, values: readonly number[]): void {
    if (values.length !== e.count) throw new Error(`Tag ${e.tag}: ${values.length} values for ${e.count}`);
    const size = e.type === 3 ? 2 : e.type === 4 || e.type === 13 ? 4 : e.type === 1 ? 1 : 0;
    if (!size) unsupported(`tag ${e.tag} of type ${e.type}`);
    values.forEach((v, i) => {
      if (v < 0 || v >= 2 ** (8 * size)) unsupported(`tag ${e.tag} can't hold ${v}`);
      const at = e.valueOffset + i * size;
      if (size === 1) this.view.setUint8(at, v);
      else if (size === 2) this.view.setUint16(at, v, this.le);
      else this.view.setUint32(at, v, this.le);
    });
  }

  /** Every value of a numeric tag set to `v` (integers, (S)RATIONAL, FLOAT, DOUBLE). */
  fill(e: DngEntry | undefined, v: number): void {
    if (e) this.reals(e, new Array<number>(e.count).fill(v));
  }

  /** Real values: (S)RATIONAL as value / 1e6 (or whole numbers / 1), FLOAT, DOUBLE, or integers. */
  reals(e: DngEntry, values: readonly number[]): void {
    if (values.length !== e.count) unsupported(`tag ${e.tag} with ${e.count} values`);
    if (e.type === 5 || e.type === 10) {
      values.forEach((v, i) => {
        const whole = Number.isInteger(v);
        const den = whole ? 1 : 1e6;
        const at = e.valueOffset + i * 8;
        if (e.type === 10) this.view.setInt32(at, Math.round(v * den), this.le);
        else if (v < 0) unsupported(`a negative value in tag ${e.tag}`);
        else this.view.setUint32(at, Math.round(v * den), this.le);
        this.view.setUint32(at + 4, den, this.le);
      });
    } else if (e.type === 11) values.forEach((v, i) => this.view.setFloat32(e.valueOffset + i * 4, v, this.le));
    else if (e.type === 12) values.forEach((v, i) => this.view.setFloat64(e.valueOffset + i * 8, v, this.le));
    else this.ints(e, values.map(Math.round));
  }
}

/**
 * Places a decoded tile's rows and columns where they belong. With interleave factors (DNG's
 * RowInterleaveFactor and, since 1.7, ColumnInterleaveFactor), a tile stores its rows field by
 * field: rows 0, N, 2N, ... first, then 1, N + 1, ...; columns likewise. Returns the index in the
 * stored tile of the sample at (x, y).
 */
export function interleavedIndex(x: number, y: number, w: number, h: number, rowFactor: number, colFactor: number): number {
  const sy = rowFactor > 1 ? fieldStart(y % rowFactor, h, rowFactor) + Math.floor(y / rowFactor) : y;
  const sx = colFactor > 1 ? fieldStart(x % colFactor, w, colFactor) + Math.floor(x / colFactor) : x;
  return sy * w + sx;
}

/** Where field `f` of `n` starts among `size` rows (or columns): the fields before it, each ceil((size - k) / n) long. */
function fieldStart(f: number, size: number, n: number): number {
  let start = 0;
  for (let k = 0; k < f; k++) start += Math.ceil((size - k) / n);
  return start;
}

/** How many codestreams go to the decoder at once (the decoded tiles of a 48 MP photo are ~290 MB). */
const BATCH = 32;

/**
 * The file rewritten without JPEG XL (see the top of this file), or `bytes` itself when its raw
 * image isn't JPEG XL. Throws UnsupportedJxlDng for a layout it doesn't handle.
 */
export async function decompressJxlDng(bytes: Uint8Array, decode: DecodeJxlTiles): Promise<Uint8Array> {
  const found = jxlRawIfd(bytes);
  if (!found) return bytes;
  const { dng, ifd } = found;
  const e = (tag: number) => ifd.entries.get(tag);
  const width = tagValue(ifd, TAG.ImageWidth) ?? 0;
  const height = tagValue(ifd, TAG.ImageLength) ?? 0;
  const spp = tagValue(ifd, TAG.SamplesPerPixel) ?? 1;
  if ((tagValue(ifd, TAG.PlanarConfiguration) ?? 1) !== 1) unsupported('planar samples');
  if ((tagValues(ifd, TAG_SUB_TILE_BLOCK) ?? [1, 1]).some((v) => v !== 1)) unsupported('sub-tile blocks');
  const tiled = ifd.entries.has(TAG.TileOffsets);
  const tw = tiled ? (tagValue(ifd, TAG.TileWidth) ?? 0) : width;
  const th = tiled ? (tagValue(ifd, TAG.TileLength) ?? 0) : Math.min(height, tagValue(ifd, TAG.RowsPerStrip) ?? height);
  const offsetsEntry = e(tiled ? TAG.TileOffsets : TAG.StripOffsets);
  const countsEntry = e(tiled ? TAG.TileByteCounts : TAG.StripByteCounts);
  if (!width || !height || !tw || !th || !offsetsEntry || !countsEntry) unsupported('no image size or tiles');
  const across = Math.ceil(width / tw);
  const down = Math.ceil(height / th);
  const offsets = offsetsEntry!.values;
  const counts = countsEntry!.values;
  if (offsets.length !== across * down || counts.length !== offsets.length) unsupported(`${offsets.length} tiles for ${across} × ${down}`);
  const rowFactor = tagValue(ifd, TAG_ROW_INTERLEAVE) ?? 1;
  const colFactor = tagValue(ifd, TAG_COLUMN_INTERLEAVE) ?? 1;

  // The decoded tiles go after the file, 16-bit, in the file's byte order; strips are as tall as
  // they are (the last one may be shorter).
  const rowsOf = (i: number) => (tiled ? th : Math.min(th, height - Math.floor(i / across) * th));
  const tileBytes = (i: number) => tw * rowsOf(i) * spp * 2;
  const base = bytes.length + (bytes.length % 2);
  let total = base;
  const newOffsets = offsets.map((_, i) => {
    const at = total;
    total += tileBytes(i);
    return at;
  });
  const out = new Uint8Array(total);
  out.set(bytes);
  const view = new DataView(out.buffer);
  const le = dng.littleEndian;

  let colorimetric: boolean | null = null;
  for (let first = 0; first < offsets.length; first += BATCH) {
    const ids = offsets.slice(first, first + BATCH).map((_, k) => first + k);
    const tiles = await decode(ids.map((i) => bytes.subarray(offsets[i]!, offsets[i]! + counts[i]!)));
    tiles.forEach((t, k) => {
      const i = ids[k]!;
      const rows = rowsOf(i);
      if (t.channels !== spp) unsupported(`${t.channels} channels in a tile of ${spp} samples per pixel`);
      if (t.width > tw || t.height > rows) unsupported(`a ${t.width} × ${t.height} tile in ${tw} × ${rows}`);
      colorimetric ??= t.colorimetric;
      if (t.colorimetric !== colorimetric) unsupported('lossless and lossy tiles mixed');
      // A tile smaller than the grid (the right or bottom edge) leaves the rest at 0.
      for (let y = 0; y < t.height; y++) {
        for (let x = 0; x < t.width; x++) {
          const src = interleavedIndex(x, y, t.width, t.height, rowFactor, colFactor) * spp;
          const dst = newOffsets[i]! + (y * tw + x) * spp * 2;
          for (let c = 0; c < spp; c++) {
            const v = t.data[src + c]!;
            view.setUint16(dst + c * 2, t.colorimetric ? Math.round(Math.min(1, Math.max(0, v)) * 65535) : v, le);
          }
        }
      }
    });
  }

  const p = new Patcher(out, le);
  p.ints(e(TAG.Compression)!, [1]);
  const bits = e(TAG.BitsPerSample);
  if (bits) p.ints(bits, new Array<number>(bits.count).fill(16));
  p.ints(offsetsEntry!, newOffsets);
  p.ints(countsEntry!, offsets.map((_, i) => tileBytes(i)));
  for (const tag of [TAG_ROW_INTERLEAVE, TAG_COLUMN_INTERLEAVE]) {
    const f = e(tag);
    if (f) p.ints(f, new Array<number>(f.count).fill(1));
  }
  if (colorimetric) neutralColour(dng, ifd, p);
  return out;
}

/**
 * The colour tags of a lossy (XYB) file, whose samples are linear sRGB already: an "sRGB camera",
 * white balanced, without baseline exposure, black 0 and white 65535.
 */
function neutralColour(dng: ParsedDng, ifd: DngIfd, p: Patcher): void {
  if (ifd.entries.has(TAG.LinearizationTable)) unsupported('a linearisation table with lossy JPEG XL');
  const at = (tag: number) => ifd.entries.get(tag) ?? dng.ifd0.entries.get(tag);
  for (const tag of [TAG.ColorMatrix1, TAG.ColorMatrix2]) {
    const m = at(tag);
    if (m) p.reals(m, m.count === 9 ? XYZ_TO_SRGB : unsupported(`a ${m.count}-value colour matrix`));
  }
  for (const tag of [TAG.ForwardMatrix1, TAG.ForwardMatrix2]) {
    const m = at(tag);
    if (m) p.reals(m, m.count === 9 ? SRGB_TO_XYZ_D50 : unsupported(`a ${m.count}-value forward matrix`));
  }
  for (const tag of [TAG.CalibrationIlluminant1, TAG.CalibrationIlluminant2]) {
    const c = at(tag);
    if (c) p.ints(c, [D65]);
  }
  for (const tag of [TAG_CAMERA_CALIBRATION_1, TAG_CAMERA_CALIBRATION_2]) {
    const m = at(tag);
    if (m) p.reals(m, m.count === 9 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : unsupported(`a ${m.count}-value camera calibration`));
  }
  p.fill(at(TAG_ANALOG_BALANCE), 1);
  p.fill(at(TAG.AsShotNeutral), 1);
  const xy = at(TAG_AS_SHOT_WHITE_XY);
  if (xy) p.reals(xy, [0.3127, 0.329]);
  p.fill(at(TAG.BaselineExposure), 0);
  p.fill(at(TAG.BlackLevel), 0);
  p.fill(at(TAG_BLACK_DELTA_H), 0);
  p.fill(at(TAG_BLACK_DELTA_V), 0);
  p.fill(at(TAG.WhiteLevel), 65535);
}
