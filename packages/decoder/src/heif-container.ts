// Reads the HEIF container (ISO/IEC 23008-12) of a HEIC file without decoding any HEVC: which
// item is the photo, its tiles and where their coded data is, the HEVC decoder configuration, the
// rotation, mirroring and crop to apply, and the colour and bit depth. The device decoder
// (heif-device.ts) hands the tiles to the browser's VideoDecoder with this.

export interface Box {
  type: string;
  /** First byte of the box's content (after the header). */
  body: number;
  end: number;
}

export function* boxes(dv: DataView, start: number, end: number): Generator<Box> {
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    const type = String.fromCharCode(dv.getUint8(p + 4), dv.getUint8(p + 5), dv.getUint8(p + 6), dv.getUint8(p + 7));
    let header = 8;
    if (size === 1) {
      if (p + 16 > end) return;
      size = Number(dv.getBigUint64(p + 8));
      header = 16;
    } else if (size === 0) size = end - p;
    if (size < header || p + size > end) return;
    yield { type, body: p + header, end: p + size };
    p += size;
  }
}

export const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);

/** The colour description of an item. */
export type HeifColour =
  | { kind: 'nclx'; primaries: number; transfer: number; matrix: number; fullRange: boolean }
  | { kind: 'icc'; profile: Uint8Array };

/** What to do to the decoded image, in order (as libheif applies them). */
export type HeifTransform =
  | { kind: 'rotate'; /** Counter-clockwise quarter turns, 1..3. */ turns: number }
  | { kind: 'mirror'; /** 'vertical': about a vertical axis (left and right swap); 'horizontal': top and bottom swap. */ axis: 'vertical' | 'horizontal' }
  | { kind: 'crop'; x: number; y: number; width: number; height: number };

export interface HeifTile {
  /** Position in the reconstructed image, before transforms (of the tile's cropped area). */
  x: number;
  y: number;
  /** Coded data: length-prefixed NAL units, as hvcC describes them. */
  data: Uint8Array;
}

export interface HeifLayout {
  /** Size of the reconstructed image (the grid's output size), before transforms. */
  width: number;
  height: number;
  /** Coded size of each tile (its ispe): the decoder's frame size. */
  tileWidth: number;
  tileHeight: number;
  /** The part of each decoded tile that goes into the image (a tile's own clap; else all of it). */
  tileCrop: { x: number; y: number; width: number; height: number };
  tiles: HeifTile[];
  /** The hvcC box's content: the VideoDecoder's `description`. */
  hvcC: Uint8Array;
  /** The VideoDecoder codec string, e.g. "hvc1.1.6.L93.B0". */
  codec: string;
  transforms: HeifTransform[];
  colour: HeifColour | null;
  /** Bits per channel from `pixi`, or null. */
  bits: number | null;
}

export class HeifFormatError extends Error {
  override name = 'HeifFormatError';
}

interface Item {
  type: string;
  props: Box[];
}

interface Extent {
  offset: number;
  length: number;
}

interface Location {
  method: number;
  base: number;
  extents: Extent[];
}

/** The parsed `meta` box of a HEIF file. */
export class HeifFile {
  readonly primary: number;
  private readonly items = new Map<number, Item>();
  private readonly locations = new Map<number, Location>();
  private readonly idat: Box | null;
  private readonly iref: Box | null;
  readonly bytes: Uint8Array;
  private readonly dv: DataView;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    const dv = (this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    let meta: Box | null = null;
    for (const b of boxes(dv, 0, dv.byteLength)) if (b.type === 'meta') meta = b;
    if (!meta) throw new HeifFormatError('No meta box.');
    // meta is a full box: 4 bytes of version and flags before its children.
    const kids = new Map<string, Box>();
    for (const b of boxes(dv, meta.body + 4, meta.end)) if (!kids.has(b.type)) kids.set(b.type, b);
    const pitm = kids.get('pitm');
    if (!pitm) throw new HeifFormatError('No primary item.');
    this.primary = dv.getUint8(pitm.body) === 0 ? dv.getUint16(pitm.body + 4) : dv.getUint32(pitm.body + 4);
    this.idat = kids.get('idat') ?? null;
    this.iref = kids.get('iref') ?? null;
    const iinf = kids.get('iinf');
    if (iinf) this.readItems(iinf);
    const iprp = kids.get('iprp');
    if (iprp) this.readProperties(iprp);
    const iloc = kids.get('iloc');
    if (iloc) this.readLocations(iloc);
  }

  itemType(id: number): string | null {
    return this.items.get(id)?.type ?? null;
  }

  /** The item's properties, in the order its ipma lists them. */
  props(id: number): Box[] {
    return this.items.get(id)?.props ?? [];
  }

  prop(id: number, type: string): Box | null {
    return this.props(id).find((b) => b.type === type) ?? null;
  }

  /** The items `from` refers to with references of `type` (a grid's tiles: 'dimg'). */
  refs(type: string, from: number): number[] {
    const iref = this.iref;
    if (!iref) return [];
    const dv = this.dv;
    const wide = dv.getUint8(iref.body) !== 0;
    const w = wide ? 4 : 2;
    const id = (p: number) => (wide ? dv.getUint32(p) : dv.getUint16(p));
    for (const ref of boxes(dv, iref.body + 4, iref.end)) {
      if (ref.type !== type || id(ref.body) !== from) continue;
      const n = dv.getUint16(ref.body + w);
      return Array.from({ length: n }, (_, i) => id(ref.body + w + 2 + i * w));
    }
    return [];
  }

  /** The item's data, its extents joined. */
  data(id: number): Uint8Array {
    const loc = this.locations.get(id);
    if (!loc) throw new HeifFormatError(`Item ${id} has no location.`);
    let source: Uint8Array;
    let start: number;
    if (loc.method === 0) {
      source = this.bytes;
      start = loc.base;
    } else if (loc.method === 1 && this.idat) {
      source = this.bytes.subarray(this.idat.body, this.idat.end);
      start = loc.base;
    } else throw new HeifFormatError(`Item ${id}: construction method ${loc.method} isn't supported.`);
    const parts = loc.extents.map((e) => {
      const from = start + e.offset;
      const to = e.length ? from + e.length : source.length;
      if (from < 0 || to > source.length || from > to) throw new HeifFormatError(`Item ${id} lies outside the file.`);
      return source.subarray(from, to);
    });
    if (parts.length === 1) return parts[0]!;
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }

  private readItems(iinf: Box): void {
    const dv = this.dv;
    const skip = dv.getUint8(iinf.body) === 0 ? 6 : 8;
    for (const infe of boxes(dv, iinf.body + skip, iinf.end)) {
      if (infe.type !== 'infe') continue;
      const version = dv.getUint8(infe.body);
      if (version < 2) continue;
      const id = version === 2 ? dv.getUint16(infe.body + 4) : dv.getUint32(infe.body + 4);
      const at = infe.body + 4 + (version === 2 ? 2 : 4) + 2;
      this.items.set(id, { type: fourcc(this.bytes, at), props: [] });
    }
  }

  private readProperties(iprp: Box): void {
    const dv = this.dv;
    let ipco: Box | null = null;
    const ipmas: Box[] = [];
    for (const b of boxes(dv, iprp.body, iprp.end)) {
      if (b.type === 'ipco') ipco = b;
      else if (b.type === 'ipma') ipmas.push(b);
    }
    if (!ipco) return;
    const props = [...boxes(dv, ipco.body, ipco.end)];
    for (const ipma of ipmas) {
      const version = dv.getUint8(ipma.body);
      const flags = dv.getUint32(ipma.body) & 0xffffff;
      let p = ipma.body + 4;
      const count = dv.getUint32(p);
      p += 4;
      for (let i = 0; i < count && p < ipma.end; i++) {
        const id = version < 1 ? dv.getUint16(p) : dv.getUint32(p);
        p += version < 1 ? 2 : 4;
        const n = dv.getUint8(p++);
        const item = this.items.get(id) ?? { type: '', props: [] };
        this.items.set(id, item);
        for (let j = 0; j < n; j++) {
          let index: number;
          if (flags & 1) {
            index = dv.getUint16(p) & 0x7fff;
            p += 2;
          } else index = dv.getUint8(p++) & 0x7f;
          const prop = props[index - 1];
          if (prop) item.props.push(prop);
        }
      }
    }
  }

  private readLocations(iloc: Box): void {
    const dv = this.dv;
    const version = dv.getUint8(iloc.body);
    let p = iloc.body + 4;
    const sizes = dv.getUint8(p++);
    const offsetSize = sizes >> 4;
    const lengthSize = sizes & 15;
    const more = dv.getUint8(p++);
    const baseSize = more >> 4;
    const indexSize = version >= 1 ? more & 15 : 0;
    const read = (n: number) => {
      let v = 0;
      if (n === 4) v = dv.getUint32(p);
      else if (n === 8) v = Number(dv.getBigUint64(p));
      else if (n === 2) v = dv.getUint16(p);
      else if (n !== 0) throw new HeifFormatError(`iloc field size ${n}.`);
      p += n;
      return v;
    };
    const count = version < 2 ? read(2) : read(4);
    for (let i = 0; i < count && p < iloc.end; i++) {
      const id = version < 2 ? read(2) : read(4);
      const method = version >= 1 ? read(2) & 15 : 0;
      read(2); // data_reference_index
      const base = read(baseSize);
      const n = read(2);
      const extents: Extent[] = [];
      for (let j = 0; j < n; j++) {
        if (indexSize) read(indexSize);
        const offset = read(offsetSize);
        extents.push({ offset, length: read(lengthSize) });
      }
      this.locations.set(id, { method, base, extents });
    }
  }
}

/** Colour and bit depth of the primary image (or its first tile, for a grid). */
export function readColourAndBits(file: HeifFile): { colour: HeifColour | null; bits: number | null } {
  const ids = [file.primary, ...file.refs('dimg', file.primary).slice(0, 1)];
  const find = (type: string) => {
    for (const id of ids) {
      const b = file.prop(id, type);
      if (b) return b;
    }
    return null;
  };
  const dv = new DataView(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
  const colr = find('colr');
  const pixi = find('pixi');
  let bits: number | null = null;
  if (pixi && pixi.end - pixi.body >= 6) {
    const n = Math.min(dv.getUint8(pixi.body + 4), pixi.end - pixi.body - 5);
    const depths = Array.from({ length: n }, (_, i) => dv.getUint8(pixi.body + 5 + i));
    bits = depths.length ? Math.max(...depths) : null;
  }
  return { colour: colr ? readColr(file.bytes, dv, colr) : null, bits };
}

function readColr(bytes: Uint8Array, dv: DataView, box: Box): HeifColour | null {
  const type = fourcc(bytes, box.body);
  if (type === 'nclx' && box.end - box.body >= 11) {
    return {
      kind: 'nclx',
      primaries: dv.getUint16(box.body + 4),
      transfer: dv.getUint16(box.body + 6),
      matrix: dv.getUint16(box.body + 8),
      fullRange: (dv.getUint8(box.body + 10) & 0x80) !== 0,
    };
  }
  if (type === 'prof' || type === 'rICC') return { kind: 'icc', profile: bytes.subarray(box.body + 4, box.end) };
  return null;
}

/**
 * The primary image as tiles for a video decoder: a single HEVC image ('hvc1') or a grid of them.
 * Throws HeifFormatError for anything else (an overlay, tiles with different configurations, ...).
 */
export function heicLayout(bytes: Uint8Array): HeifLayout {
  const file = new HeifFile(bytes);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const primary = file.primary;
  const type = file.itemType(primary);
  let width: number;
  let height: number;
  let tileIds: number[];
  let columns = 1;
  if (type === 'hvc1') {
    tileIds = [primary];
  } else if (type === 'grid') {
    const g = file.data(primary);
    if (g.length < 8) throw new HeifFormatError('Short grid description.');
    const gv = new DataView(g.buffer, g.byteOffset, g.byteLength);
    const wide = (gv.getUint8(1) & 1) !== 0;
    const rows = gv.getUint8(2) + 1;
    columns = gv.getUint8(3) + 1;
    width = wide ? gv.getUint32(4) : gv.getUint16(4);
    height = wide ? gv.getUint32(8) : gv.getUint16(6);
    tileIds = file.refs('dimg', primary);
    if (tileIds.length !== rows * columns) throw new HeifFormatError(`The grid has ${tileIds.length} tiles for ${rows} x ${columns}.`);
  } else throw new HeifFormatError(`The photo is a '${type ?? '?'}' item, not HEVC.`);

  const first = tileIds[0]!;
  if (file.itemType(first) !== 'hvc1') throw new HeifFormatError('A tile isn’t HEVC.');
  const hvcCBox = file.prop(first, 'hvcC');
  const ispe = file.prop(first, 'ispe');
  if (!hvcCBox || !ispe) throw new HeifFormatError('A tile has no hvcC or ispe.');
  const hvcC = bytes.subarray(hvcCBox.body, hvcCBox.end);
  const tileWidth = dv.getUint32(ispe.body + 4);
  const tileHeight = dv.getUint32(ispe.body + 8);
  // A grid's tiles may carry their own crop (libheif pads each tile to 64 x 64 and crops it back);
  // they must not turn or mirror. For a single image, its crop is one of the image's transforms.
  let tileCrop = { x: 0, y: 0, width: tileWidth, height: tileHeight };
  const tileKey = (id: number) => JSON.stringify(readTransforms(file, dv, id, tileWidth, tileHeight));
  if (type === 'grid') {
    const own = readTransforms(file, dv, first, tileWidth, tileHeight);
    if (own.some((t) => t.kind !== 'crop') || own.length > 1) throw new HeifFormatError('Grid tiles that turn or mirror aren’t supported.');
    if (own[0]?.kind === 'crop') tileCrop = { x: own[0].x, y: own[0].y, width: own[0].width, height: own[0].height };
  }
  const firstKey = tileKey(first);
  for (const id of tileIds) {
    const c = file.prop(id, 'hvcC');
    const e = file.prop(id, 'ispe');
    const same = c && e && sameBytes(bytes.subarray(c.body, c.end), hvcC) && dv.getUint32(e.body + 4) === tileWidth && dv.getUint32(e.body + 8) === tileHeight;
    if (file.itemType(id) !== 'hvc1' || !same || (type === 'grid' && tileKey(id) !== firstKey)) throw new HeifFormatError('The tiles aren’t coded alike.');
  }
  if (type === 'hvc1') {
    width = tileWidth;
    height = tileHeight;
  }
  const tiles = tileIds.map((id, i) => ({ x: (i % columns) * tileCrop.width, y: Math.floor(i / columns) * tileCrop.height, data: file.data(id) }));
  const transforms = readTransforms(file, dv, primary, width!, height!);
  return { width: width!, height: height!, tileWidth, tileHeight, tileCrop, tiles, hvcC, codec: hevcCodecString(hvcC), transforms, ...readColourAndBits(file) };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function readTransforms(file: HeifFile, dv: DataView, id: number, width: number, height: number): HeifTransform[] {
  const out: HeifTransform[] = [];
  let w = width;
  let h = height;
  for (const b of file.props(id)) {
    if (b.type === 'irot') {
      const turns = dv.getUint8(b.body) & 3;
      if (turns) out.push({ kind: 'rotate', turns });
      if (turns & 1) [w, h] = [h, w];
    } else if (b.type === 'imir') {
      // HEIF's second edition (and libheif): mode 0 swaps top and bottom, 1 left and right.
      out.push({ kind: 'mirror', axis: (dv.getUint8(b.body) & 1) === 1 ? 'vertical' : 'horizontal' });
    } else if (b.type === 'clap') {
      const frac = (at: number) => {
        const d = dv.getUint32(at + 4);
        return d ? dv.getInt32(at) / d : NaN;
      };
      const cw = frac(b.body);
      const ch = frac(b.body + 8);
      const ox = frac(b.body + 16);
      const oy = frac(b.body + 24);
      if (![cw, ch, ox, oy].every(Number.isFinite)) throw new HeifFormatError('Bad clean aperture.');
      // libheif's rounding: the centre is at (w - 1) / 2 + offset.
      const left = Math.max(0, Math.round((w - 1) / 2 + ox - (cw - 1) / 2));
      const top = Math.max(0, Math.round((h - 1) / 2 + oy - (ch - 1) / 2));
      const right = Math.min(w - 1, Math.round((w - 1) / 2 + ox + (cw - 1) / 2));
      const bottom = Math.min(h - 1, Math.round((h - 1) / 2 + oy + (ch - 1) / 2));
      if (right < left || bottom < top) throw new HeifFormatError('Empty clean aperture.');
      out.push({ kind: 'crop', x: left, y: top, width: right - left + 1, height: bottom - top + 1 });
      w = right - left + 1;
      h = bottom - top + 1;
    }
  }
  return out;
}

/** The WebCodecs codec string of an HEVC configuration (ISO/IEC 14496-15, annex E). */
export function hevcCodecString(hvcC: Uint8Array): string {
  if (hvcC.length < 13) throw new HeifFormatError('Short hvcC.');
  const profileSpace = hvcC[1]! >> 6;
  const tier = (hvcC[1]! >> 5) & 1;
  const profile = hvcC[1]! & 31;
  // The 32 compatibility flags, bit-reversed, in hex without leading zeros.
  const flags = ((hvcC[2]! << 24) | (hvcC[3]! << 16) | (hvcC[4]! << 8) | hvcC[5]!) >>> 0;
  let reversed = 0;
  for (let i = 0; i < 32; i++) if (flags & (1 << i)) reversed |= 1 << (31 - i);
  const level = hvcC[12]!;
  const constraints = [...hvcC.subarray(6, 12)];
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  const space = ['', 'A', 'B', 'C'][profileSpace]!;
  return [`hvc1`, `${space}${profile}`, (reversed >>> 0).toString(16).toUpperCase(), `${tier ? 'H' : 'L'}${level}`, ...constraints.map((c) => c.toString(16).toUpperCase())].join('.');
}

