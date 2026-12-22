import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { heicLayout, hevcCodecString } from './heif-container.ts';
import { decodeHeicOnDevice, type VideoCodecs, type VideoFrameLike } from './heif-device.ts';
import { UnsupportedHeifError, applyTransforms, decodeHeic, type LibHeif } from './heif.ts';

// The device decoder can't run here (no WebCodecs, no HEVC in Node), so these tests give it a
// stand-in VideoDecoder that decodes each tile with libheif (test-only dependency) into YCbCr
// planes, as a browser would hand them over. The result must match libheif's own decode of the
// file: same tiles in the same places, same crop, rotation and mirroring, same colours.

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/heif/${name}`, import.meta.url)));
let lib: Promise<LibHeif> | null = null;
const libheif = () => (lib ??= import('libheif-js/libheif-wasm/libheif-bundle.mjs' as string).then((m: { default: () => LibHeif }) => m.default()));

/** A box: size, type, content. */
const box = (type: string, ...parts: Uint8Array[]) => {
  const len = 8 + parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  new DataView(out.buffer).setUint32(0, len);
  out.set(new TextEncoder().encode(type), 4);
  let o = 8;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const u8 = (...v: number[]) => new Uint8Array(v);
const u16 = (v: number) => u8(v >> 8, v & 255);
const u32 = (v: number) => u8(v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255);
const str = (s: string) => new TextEncoder().encode(s);

/** A HEIF file holding one HEVC image: what a decoder needs to read one tile on its own. */
function singleImageHeif(hvcC: Uint8Array, width: number, height: number, data: Uint8Array): Uint8Array {
  const build = (mdatOffset: number) => {
    const ftyp = box('ftyp', str('heic'), u32(0), str('mif1heic'));
    const meta = box(
      'meta',
      u32(0),
      box('hdlr', u32(0), u32(0), str('pict'), new Uint8Array(12), u8(0)),
      box('pitm', u32(0), u16(1)),
      box('iinf', u32(0), u16(1), box('infe', u8(2, 0, 0, 0), u16(1), u16(0), str('hvc1'), u8(0))),
      box('iloc', u32(0), u8(0x44, 0x00), u16(1), u16(1), u16(0), u16(1), u32(mdatOffset), u32(data.length)),
      box('iprp', box('ipco', box('hvcC', hvcC), box('ispe', u32(0), u32(width), u32(height))), box('ipma', u32(0), u32(1), u16(1), u8(2, 0x81, 0x02))),
    );
    return { ftyp, meta };
  };
  const { ftyp, meta } = build(0);
  const offset = ftyp.length + meta.length + 8;
  const fixed = build(offset);
  const mdat = box('mdat', data);
  const out = new Uint8Array(fixed.ftyp.length + fixed.meta.length + mdat.length);
  out.set(fixed.ftyp, 0);
  out.set(fixed.meta, fixed.ftyp.length);
  out.set(mdat, fixed.ftyp.length + fixed.meta.length);
  return out;
}

interface FakeLibHeif extends LibHeif {
  heif_colorspace: LibHeif['heif_colorspace'] & { heif_colorspace_YCbCr: unknown };
  heif_chroma: LibHeif['heif_chroma'] & { heif_chroma_444: unknown; heif_chroma_420: unknown };
}

/** WebCodecs backed by libheif, giving I444 / I444P10 frames (the fixtures are 4:4:4). */
async function fakeCodecs(opts: { supported?: boolean; colorSpace?: { matrix: string; fullRange: boolean }; chroma420?: boolean } = {}): Promise<VideoCodecs & { configs: { codec: string }[] }> {
  const m = (await libheif()) as FakeLibHeif;
  const configs: { codec: string; description: Uint8Array; codedWidth: number; codedHeight: number }[] = [];
  class Chunk {
    constructor(readonly init: { timestamp: number; data: Uint8Array }) {}
  }
  class Decoder {
    state = 'unconfigured';
    private config: (typeof configs)[number] | null = null;
    private queue: Promise<void> = Promise.resolve();
    constructor(private readonly init: { output: (f: VideoFrameLike) => void; error: (e: Error) => void }) {}
    static isConfigSupported = async () => ({ supported: opts.supported ?? true });
    configure(c: (typeof configs)[number]) {
      this.config = c;
      configs.push(c);
      this.state = 'configured';
    }
    decode(chunk: Chunk) {
      const c = this.config!;
      this.queue = this.queue.then(async () => {
        const file = singleImageHeif(c.description, c.codedWidth, c.codedHeight, chunk.init.data);
        const [img] = new m.HeifDecoder().decode(file);
        const d = await m.heif_js_decode_image2(img!.handle, m.heif_colorspace.heif_colorspace_YCbCr, opts.chroma420 ? m.heif_chroma.heif_chroma_420 : m.heif_chroma.heif_chroma_444);
        const planes = d.channels!.slice(0, 3);
        const bits = planes[0]!.bits_per_pixel;
        const copies = planes.map((p) => p.data.slice());
        if (d.image) m.heif_image_release(d.image);
        img!.free();
        const sizes = copies.map((p) => p.length);
        this.init.output({
          format: `${opts.chroma420 ? 'I420' : 'I444'}${bits > 8 ? `P${bits}` : ''}`,
          timestamp: chunk.init.timestamp,
          visibleRect: { x: 0, y: 0, width: planes[0]!.width, height: planes[0]!.height },
          colorSpace: opts.colorSpace ?? null,
          allocationSize: () => sizes.reduce((a, b) => a + b, 0),
          copyTo: async (dest: Uint8Array) => {
            let o = 0;
            return copies.map((p, i) => {
              dest.set(p, o);
              const layout = { offset: o, stride: planes[i]!.stride };
              o += p.length;
              return layout;
            });
          },
          close: () => {},
        });
      });
    }
    flush() {
      return this.queue;
    }
    close() {
      this.state = 'closed';
    }
  }
  return { VideoDecoder: Decoder as unknown as VideoCodecs['VideoDecoder'], EncodedVideoChunk: Chunk as unknown as VideoCodecs['EncodedVideoChunk'], configs };
}

/** Largest difference between two linear images, in 8-bit sRGB-ish codes (of 255). */
function maxDiff(a: Uint16Array, b: Uint16Array): number {
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(Math.sqrt(a[i]! / 65535) - Math.sqrt(b[i]! / 65535)) * 255);
  return worst;
}

describe('heicLayout', () => {
  it('reads a single image: coded 64 x 64, cropped to 48 x 32', () => {
    const l = heicLayout(fixture('p3-icc-8bit.heic'));
    expect([l.width, l.height, l.tileWidth, l.tileHeight, l.tiles.length]).toEqual([64, 64, 64, 64, 1]);
    expect(l.transforms).toEqual([{ kind: 'crop', x: 0, y: 0, width: 48, height: 32 }]);
    expect(l.colour?.kind).toBe('icc');
    expect(l.codec).toMatch(/^hvc1\.[ABC]?\d+\.[0-9A-F]+\.[LH]\d+/);
  });

  it('reads a grid: 3 x 2 tiles coded 64 x 64 and cropped to 32, cut to 80 x 56, turned', () => {
    const l = heicLayout(fixture('grid-orient6-8bit.heic'));
    expect([l.width, l.height, l.tileWidth, l.tileHeight]).toEqual([80, 56, 64, 64]);
    expect(l.tileCrop).toEqual({ x: 0, y: 0, width: 32, height: 32 });
    expect(l.tiles.map((t) => [t.x, t.y])).toEqual([
      [0, 0],
      [32, 0],
      [64, 0],
      [0, 32],
      [32, 32],
      [64, 32],
    ]);
    expect(l.transforms).toEqual([{ kind: 'rotate', turns: 3 }]);
  });

  it('reads rotation and mirroring in order', () => {
    // EXIF orientation 2 swaps left and right: imir mode 1.
    expect(heicLayout(fixture('orient2-8bit.heic')).transforms).toEqual([
      { kind: 'crop', x: 0, y: 0, width: 40, height: 24 },
      { kind: 'mirror', axis: 'vertical' },
    ]);
    expect(heicLayout(fixture('orient5-8bit.heic')).transforms.map((t) => t.kind)).toEqual(['crop', 'rotate', 'mirror']);
  });
});

describe('hevcCodecString', () => {
  it('writes profile, compatibility, tier, level and constraints', () => {
    // Main profile, compatibility flags 0x60000000 (Main and Main 10), level 3.1, constraint 0x90.
    const hvcC = u8(1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93);
    expect(hevcCodecString(hvcC)).toBe('hvc1.1.6.L93.90');
    // Main Still Picture in the high tier, level 6.1.
    expect(hevcCodecString(u8(1, 0x23, 0x10, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, 183))).toBe('hvc1.3.8.H183.B0');
  });
});

describe('applyTransforms', () => {
  // 3 x 2, one value per pixel in the red channel: 0 1 2 / 3 4 5
  const img = () => ({ width: 3, height: 2, data: Uint16Array.from([0, 1, 2, 3, 4, 5].flatMap((v) => [v, 0, 0])) });
  const red = (r: { data: Uint16Array }) => [...r.data].filter((_, i) => i % 3 === 0);

  it('turns counter-clockwise and mirrors', () => {
    expect(red(applyTransforms(img(), [{ kind: 'rotate', turns: 1 }]))).toEqual([2, 5, 1, 4, 0, 3]);
    expect(red(applyTransforms(img(), [{ kind: 'rotate', turns: 2 }]))).toEqual([5, 4, 3, 2, 1, 0]);
    expect(red(applyTransforms(img(), [{ kind: 'rotate', turns: 3 }]))).toEqual([3, 0, 4, 1, 5, 2]);
    expect(red(applyTransforms(img(), [{ kind: 'mirror', axis: 'vertical' }]))).toEqual([2, 1, 0, 5, 4, 3]);
    expect(red(applyTransforms(img(), [{ kind: 'mirror', axis: 'horizontal' }]))).toEqual([3, 4, 5, 0, 1, 2]);
    expect(red(applyTransforms(img(), [{ kind: 'crop', x: 1, y: 0, width: 2, height: 2 }]))).toEqual([1, 2, 4, 5]);
  });
});

describe('decodeHeicOnDevice', () => {
  const cases = ['p3-icc-8bit.heic', 'bt2020-nclx-10bit.heic', 'srgb-nclx-8bit.heic', 'orient2-8bit.heic', 'orient5-8bit.heic', 'grid-orient6-8bit.heic'];
  for (const name of cases) {
    it(`gives the same image as libheif: ${name}`, async () => {
      const bytes = fixture(name);
      const want = await decodeHeic(await libheif(), bytes);
      const got = await decodeHeicOnDevice(bytes, await fakeCodecs());
      expect([got.width, got.height, got.bits, got.space]).toEqual([want.width, want.height, want.bits, want.space]);
      expect(got.toSrgb).toEqual(want.toSrgb);
      expect(maxDiff(got.data, want.data)).toBeLessThan(1.5);
    });
  }

  it('hands the decoder the file’s codec and configuration', async () => {
    const codecs = await fakeCodecs();
    await decodeHeicOnDevice(fixture('grid-orient6-8bit.heic'), codecs);
    expect(codecs.configs).toHaveLength(1);
    expect(codecs.configs[0]!.codec).toBe(heicLayout(fixture('grid-orient6-8bit.heic')).codec);
  });

  it('takes the YCbCr matrix from the stream (the frame’s colorSpace) before the colour box', async () => {
    const bytes = fixture('srgb-nclx-8bit.heic');
    const asFile = await decodeHeicOnDevice(bytes, await fakeCodecs());
    const asBt709 = await decodeHeicOnDevice(bytes, await fakeCodecs({ colorSpace: { matrix: 'bt709', fullRange: true } }));
    expect(maxDiff(asFile.data, asBt709.data)).toBeGreaterThan(5);
  });

  it('says so when the device has no HEVC decoder or no WebCodecs', async () => {
    await expect(decodeHeicOnDevice(fixture('p3-icc-8bit.heic'), await fakeCodecs({ supported: false }))).rejects.toBeInstanceOf(UnsupportedHeifError);
    await expect(decodeHeicOnDevice(fixture('p3-icc-8bit.heic'), null)).rejects.toBeInstanceOf(UnsupportedHeifError);
  });

  it('refuses HDR before decoding', async () => {
    await expect(decodeHeicOnDevice(fixture('pq-nclx-10bit.heic'), await fakeCodecs())).rejects.toBeInstanceOf(UnsupportedHeifError);
  });
});

// Photos from phones, not kept in the repository: HEIC_REAL=a.heic,b.heic npx vitest run heif-device
// They differ from libheif by rounding (a code here and there) and at sharp colour edges, where
// the chroma is upsampled a little differently.
const REAL = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.HEIC_REAL ?? '';
describe.skipIf(!REAL)('real files (HEIC_REAL=paths)', () => {
  for (const path of REAL.split(',').filter(Boolean)) {
    it(path, async () => {
      const bytes = new Uint8Array(readFileSync(path));
      const t0 = performance.now();
      const want = await decodeHeic(await libheif(), bytes);
      const t1 = performance.now();
      const got = await decodeHeicOnDevice(bytes, await fakeCodecs({ chroma420: true }));
      const t2 = performance.now();
      let sum = 0;
      for (let i = 0; i < got.data.length; i++) sum += Math.abs(Math.sqrt(got.data[i]! / 65535) - Math.sqrt(want.data[i]! / 65535)) * 255;
      console.log(path, [got.width, got.height], 'max', maxDiff(got.data, want.data).toFixed(2), 'mean', (sum / got.data.length).toFixed(3), `libheif ${(t1 - t0) | 0} ms, device path incl. fake decode ${(t2 - t1) | 0} ms`);
      expect([got.width, got.height]).toEqual([want.width, want.height]);
    });
  }
});
