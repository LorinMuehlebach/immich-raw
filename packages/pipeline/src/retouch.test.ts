import { describe, expect, it } from 'vitest';
import type { SourceImage } from './renderer.ts';
import { applySpot, applySpots, dirtyRegions, fillFromResult, fillRequest, pickSource, restorePatches, spotsFor, writePatch, type PixelSpot } from './retouch.ts';

const W = 200;
const H = 120;

/** An image from a function of the pixel position, per channel. */
function image(f: (x: number, y: number, c: number) => number): SourceImage {
  const data = new Uint16Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) data[(y * W + x) * 3 + c] = Math.round(Math.min(65535, Math.max(0, f(x, y, c))));
  return { width: W, height: H, data };
}
const at = (img: SourceImage, x: number, y: number, c = 1) => img.data[(y * W + x) * 3 + c]!;
const spot = (o: Partial<PixelSpot> = {}): PixelSpot => ({ mode: 'heal', cx: 60, cy: 60, r: 12, sx: 120, sy: 60, feather: 0, opacity: 1, ...o });
// A little texture, the same everywhere: a dust spot sits on top of it.
const texture = (x: number, y: number) => 600 * Math.sin(x * 0.9) * Math.cos(y * 0.7);

describe('applySpot', () => {
  it('clone copies the source as it is', () => {
    const img = image((x, y, c) => 1000 + x * 50 + y * 7 + c * 100);
    applySpot(img, spot({ mode: 'clone' }));
    for (const [x, y] of [[60, 60], [55, 64], [70, 58]] as const) for (let c = 0; c < 3; c++) expect(at(img, x, y, c)).toBe(1000 + (x + 60) * 50 + y * 7 + c * 100);
    // Outside the disc nothing changes.
    expect(at(img, 60, 80)).toBe(1000 + 60 * 50 + 80 * 7 + 100);
  });

  it('heal removes a dust spot', () => {
    const clean = (x: number, y: number) => 20000 + texture(x, y);
    const img = image((x, y) => clean(x, y) - (Math.hypot(x - 60, y - 60) < 6 ? 15000 : 0));
    applySpot(img, spot());
    // The texture comes from elsewhere, so not pixel for pixel: no dark spot left, the same level.
    let min = Infinity;
    let sum = 0;
    let n = 0;
    for (let y = 50; y <= 70; y++)
      for (let x = 50; x <= 70; x++) {
        min = Math.min(min, at(img, x, y));
        sum += at(img, x, y);
        n++;
      }
    expect(min).toBeGreaterThan(20000 - 600 - 300);
    expect(Math.abs(sum / n - 20000)).toBeLessThan(150);
  });

  it('heal matches the brightness around the spot; clone does not', () => {
    // The source is in a part twice as bright: heal brings it down, clone leaves a bright disc.
    const f = (x: number, y: number) => (x < 90 ? 10000 : 20000) + texture(x, y) * (x < 90 ? 1 : 2);
    const healed = image(f);
    const cloned = image(f);
    applySpot(healed, spot());
    applySpot(cloned, spot({ mode: 'clone' }));
    expect(Math.abs(at(healed, 60, 60) - f(60, 60))).toBeLessThan(800);
    expect(at(cloned, 60, 60) - f(60, 60)).toBeGreaterThan(5000);
  });

  it('fades over the feather and follows the opacity', () => {
    const both = image((x) => (x > 100 ? 30000 : 10000));
    applySpot(both, spot({ mode: 'clone', feather: 1, opacity: 0.5 }));
    // Centre: half way (opacity 0.5); near the edge: hardly changed.
    expect(at(both, 60, 60)).toBe(20000);
    expect(at(both, 71, 60)).toBeLessThan(10500);
  });

  it('puts the image back exactly', () => {
    const img = image((x, y, c) => 5000 + texture(x, y) + c * 10);
    const before = img.data.slice();
    const patches = applySpots(img, [spot(), spot({ cx: 66, cy: 62, mode: 'clone' }), spot({ cx: 199, cy: 0, r: 30 })]);
    expect(patches).toHaveLength(3);
    expect(img.data).not.toEqual(before);
    restorePatches(img, patches);
    expect(img.data).toEqual(before);
  });

  it('leaves out spots off the image or without effect', () => {
    const img = image(() => 1000);
    expect(applySpot(img, spot({ cx: -50 }))).toBeNull();
    expect(applySpot(img, spot({ opacity: 0 }))).toBeNull();
    expect(applySpot(img, spot({ r: 0.2 }))).toBeNull();
  });
});

describe('pickSource', () => {
  it('takes a place that looks like the surroundings', () => {
    // Dark on the left, bright on the right: a spot in the dark part near the border keeps to the dark.
    const img = image((x, y) => (x < 100 ? 4000 : 40000) + texture(x, y));
    const [x, y] = pickSource(img, 70, 60, 8);
    expect(x + 8 * 1.4).toBeLessThan(100);
    expect(Math.hypot(x - 70, y - 60)).toBeGreaterThan(8 * 2);
  });

  it('finds another place when asked to avoid the one in use', () => {
    const img = image((x, y) => 20000 + texture(x, y));
    const first = pickSource(img, 100, 60, 8);
    const second = pickSource(img, 100, 60, 8, first);
    expect(Math.hypot(second[0] - first[0], second[1] - first[1])).toBeGreaterThanOrEqual(8);
  });

  it('stays on the image', () => {
    const img = image(() => 1000);
    const [x, y] = pickSource(img, 5, 5, 10);
    expect(x - 10).toBeGreaterThanOrEqual(0);
    expect(y - 10).toBeGreaterThanOrEqual(0);
  });
});

describe('spotsFor', () => {
  const s = (cx: number, sx: number): PixelSpot => ({ mode: 'clone', cx, cy: 50, r: 5, sx, sy: 50, feather: 0, opacity: 1 });

  it('takes the spots that reach the region, and the ones their sources depend on', () => {
    const a = s(500, 520); // far away, but b takes its pixels from where a put them
    const b = s(100, 500);
    const c = s(900, 950); // nothing to do with the region
    expect(spotsFor([a, b, c], { x: 80, y: 40, w: 40, h: 20 })).toEqual([a, b]);
    expect(spotsFor([a, b, c], null)).toEqual([a, b, c]);
  });

  it('heals a region the same as the whole image does', () => {
    const spots = [spot({ cx: 150, sx: 100, cy: 60, sy: 60 }), spot({ cx: 60, sx: 150, sy: 62 })];
    const whole = image((x, y, c) => 3000 + texture(x, y) * 2 + x * 30 + c);
    const part = image((x, y, c) => 3000 + texture(x, y) * 2 + x * 30 + c);
    applySpots(whole, spots);
    const region = { x: 40, y: 40, w: 40, h: 40 };
    applySpots(part, spotsFor(spots, region));
    for (let y = region.y; y < region.y + region.h; y++) for (let x = region.x; x < region.x + region.w; x++) expect(at(part, x, y)).toBe(at(whole, x, y));
  });
});

describe('Remove (AI) fills', () => {
  const field = (x: number, y: number, c: number) => 8000 + texture(x, y) + c * 500;
  const withDot = () => image((x, y, c) => field(x, y, c) - (Math.hypot(x - 100, y - 60) < 8 ? 6000 : 0));

  it('hands the model a crop around the spot with the disc to fill', () => {
    const req = fillRequest(withDot(), 100, 60, 8);
    expect(req.w).toBe(128);
    expect(req.h).toBe(120);
    expect(req.x).toBe(36);
    expect(req.y).toBe(0);
    const m = (x: number, y: number) => req.mask[(y - req.y) * req.w + x - req.x];
    expect(m(100, 60)).toBe(0);
    expect(m(108, 60)).toBe(0);
    expect(m(112, 60)).toBe(255);
    expect(req.rgba[3]).toBe(255);
  });

  it('reads the answer back in camera values (8 bits and a gamma, near enough)', () => {
    const img = image(field);
    const req = fillRequest(img, 100, 60, 8);
    const f = fillFromResult(req, req.rgba);
    const k = ((60 - req.y) * req.w + 100 - req.x) * 3 + 1;
    expect(Math.abs(f.data[k]! - at(img, 100, 60)) / at(img, 100, 60)).toBeLessThan(0.02);
    expect(f.u0).toBeCloseTo(36 / W);
    expect(f.u1).toBeCloseTo(164 / W);
  });

  it('a remove spot takes its pixels from the fill, matched to the edge', () => {
    // The spot a little bigger than the dot, as one is drawn.
    const img = withDot();
    const req = fillRequest(img, 100, 60, 10);
    // A model that paints the plain field, but a little too bright.
    const clean = image((x, y, c) => field(x, y, c) * 1.1);
    const answer = fillRequest(clean, 100, 60, 10);
    const s: PixelSpot = { mode: 'remove', cx: 100, cy: 60, r: 10, sx: 100, sy: 60, feather: 0, opacity: 1, fill: fillFromResult({ ...req, peak: answer.peak }, answer.rgba) };
    expect(applySpot(img, s)).not.toBeNull();
    const want = field(100, 60, 1);
    expect(Math.abs(at(img, 100, 60) - want) / want).toBeLessThan(0.04);
  });

  it('a remove spot without its fill leaves the photo alone', () => {
    const img = withDot();
    const before = at(img, 100, 60);
    expect(applySpot(img, { mode: 'remove', cx: 100, cy: 60, r: 8, sx: 100, sy: 60, feather: 0, opacity: 1 })).toBeNull();
    expect(at(img, 100, 60)).toBe(before);
  });
});

describe('Red eye', () => {
  // An eye on skin: a red pupil (radius 6) with a white catchlight, a blue-grey iris round it.
  const eye = (x: number, y: number, c: number) => {
    const d = Math.hypot(x - 100, y - 60);
    if (Math.hypot(x - 98, y - 58) < 1.5) return 60000; // catchlight
    if (d < 6) return [30000, 6000, 5000][c]!; // red pupil
    if (d < 10) return [9000, 11000, 13000][c]!; // iris
    return [26000, 17000, 13000][c]!; // skin
  };
  const red = (o: Partial<PixelSpot> = {}): PixelSpot => ({ mode: 'redeye', cx: 100, cy: 60, r: 14, sx: 100, sy: 60, feather: 0, opacity: 1, pupil: 0.5, darken: 0.5, ...o });

  it('turns the red pupil dark grey and leaves the iris, the catchlight and the skin', () => {
    const img = image(eye);
    const patch = applySpot(img, red());
    expect(patch).not.toBeNull();
    const [r, g, b] = [0, 1, 2].map((c) => at(img, 101, 61, c));
    expect(Math.abs(r! - g!)).toBeLessThan(50);
    expect(Math.abs(g! - b!)).toBeLessThan(50);
    // As bright as green and blue were, darkened.
    expect(g).toBeLessThan(5500);
    expect(g).toBeGreaterThan(1000);
    for (let c = 0; c < 3; c++) {
      expect(at(img, 98, 58, c)).toBe(60000);
      expect(at(img, 108, 60, c)).toBe(eye(108, 60, c));
      expect(at(img, 112, 60, c)).toBe(eye(112, 60, c));
    }
    restorePatches(img, [patch!]);
    expect(at(img, 101, 61, 0)).toBe(30000);
  });

  it('Darken decides how dark; Pupil Size takes in paler red', () => {
    const light = image(eye);
    const dark = image(eye);
    applySpot(light, red({ darken: 0 }));
    applySpot(dark, red({ darken: 1 }));
    expect(at(light, 101, 61)).toBeGreaterThan(at(dark, 101, 61) * 3);
    // A pale red (redness 0.4): left alone at Pupil Size 0, taken at 100.
    const pale = () => image((x, y, c) => (Math.hypot(x - 100, y - 60) < 6 ? [20000, 12000, 11000][c]! : 12000));
    const small = pale();
    const big = pale();
    applySpot(small, red({ pupil: 0 }));
    applySpot(big, red({ pupil: 1 }));
    expect(at(small, 100, 60, 0)).toBe(20000);
    expect(at(big, 100, 60, 0)).toBeLessThan(13000);
  });

  it('judges red in the working colours it is given', () => {
    // Decoded values whose red only shows after the matrix (red and green swapped).
    const swapped = image((x, y, c) => eye(x, y, [1, 0, 2][c]!));
    applySpot(swapped, red({ toWork: [0, 1, 0, 1, 0, 0, 0, 0, 1] }));
    expect(at(swapped, 101, 61, 1)).toBeLessThan(6000);
    expect(Math.abs(at(swapped, 101, 61, 0) - at(swapped, 101, 61, 1))).toBeLessThan(50);
  });
});

describe('dirtyRegions', () => {
  const photo = () => image((x, y, c) => 20000 + texture(x, y) + x * 40 + c * 500 - (Math.hypot(x - 60, y - 60) < 5 ? 9000 : 0));
  /** The photo healed by `spots`, all of it. */
  const healed = (spots: PixelSpot[]) => {
    const img = photo();
    applySpots(img, spots);
    return img;
  };
  /** The photo healed by `prev`, then only the dirty boxes healed again for `next` (as the renderer does). */
  const patched = (prev: PixelSpot[], next: PixelSpot[]) => {
    const out = healed(prev);
    const boxes = dirtyRegions(prev, next, W, H);
    expect(boxes).not.toBeNull();
    for (const b of boxes!) {
      const img = photo();
      applySpots(img, spotsFor(next, b));
      for (let y = b.y; y < b.y + b.h; y++) out.data.set(img.data.subarray((y * W + b.x) * 3, (y * W + b.x + b.w) * 3), (y * W + b.x) * 3);
    }
    return { out, boxes: boxes! };
  };
  const a = spot({ id: 'a', cx: 60, cy: 60, r: 8, sx: 80, sy: 60 });
  // b takes its pixels from where a is: moving a changes b too.
  const b = spot({ id: 'b', cx: 140, cy: 80, r: 8, sx: 62, sy: 62, mode: 'clone' });
  const c = spot({ id: 'c', cx: 160, cy: 30, r: 6, sx: 175, sy: 30 });

  it('moving a spot heals the same as healing it all again, in a small part of the photo', () => {
    const prev = [a, b, c];
    const next = [{ ...a, cx: 64, sx: 84 }, b, c];
    const { out, boxes } = patched(prev, next);
    expect(out.data).toEqual(healed(next).data);
    // a's old and new place, and b, which reads from there; not c.
    expect(boxes.some((x) => x.x <= 140 && x.x + x.w >= 140 && x.y <= 80 && x.y + x.h >= 80)).toBe(true);
    expect(boxes.some((x) => x.x <= 160 && x.x + x.w >= 160 && x.y <= 30 && x.y + x.h >= 30)).toBe(false);
  });

  it('adding and removing spots too; nothing changed, nothing to do', () => {
    for (const [prev, next] of [
      [[a, c], [a, b, c]],
      [[a, b, c], [b, c]],
      [[a, b], [{ ...a, opacity: 0.5 }, b]],
    ] as PixelSpot[][][]) expect(patched(prev!, next!).out.data).toEqual(healed(next!).data);
    expect(dirtyRegions([a, b, c], [{ ...a }, { ...b }, { ...c }], W, H)).toEqual([]);
  });

  it('heals it all again when the order changed or most of the photo did', () => {
    expect(dirtyRegions([a, c], [c, a], W, H)).toBeNull();
    expect(dirtyRegions([a], [{ ...a, r: 80 }], W, H)).toBeNull();
    expect(dirtyRegions([{ ...a, id: undefined }], [a], W, H)).toBeNull();
  });
});

describe('writePatch', () => {
  const image = (w: number, h: number) => ({ width: w, height: h, data: Uint16Array.from({ length: w * h * 3 }, (_, i) => i) });

  it('writes the patch, and restorePatches puts the pixels back', () => {
    const img = image(6, 5);
    const before = img.data.slice();
    const patch = { x: 1, y: 2, w: 3, h: 2, data: new Uint16Array(3 * 2 * 3).fill(60000) };
    const covered = writePatch(img, patch)!;
    expect(covered).toMatchObject({ x: 1, y: 2, w: 3, h: 2 });
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < 6; x++) {
        const inside = x >= 1 && x < 4 && y >= 2 && y < 4;
        const at = (y * 6 + x) * 3;
        expect([...img.data.subarray(at, at + 3)]).toEqual(inside ? [60000, 60000, 60000] : [...before.subarray(at, at + 3)]);
      }
    restorePatches(img, [covered]);
    expect(img.data).toEqual(before);
  });

  it('clips a patch that reaches past the image', () => {
    const img = image(4, 4);
    const before = img.data.slice();
    // 3 x 3, its top left at (-1, 2): covers x 0..1, y 2..3, from the patch's column 1, rows 0..1.
    const data = Uint16Array.from({ length: 27 }, (_, i) => 1000 + i);
    const covered = writePatch(img, { x: -1, y: 2, w: 3, h: 3, data })!;
    expect(covered).toMatchObject({ x: 0, y: 2, w: 2, h: 2 });
    expect([...img.data.subarray((2 * 4 + 0) * 3, (2 * 4 + 0) * 3 + 3)]).toEqual([1003, 1004, 1005]);
    expect([...img.data.subarray((3 * 4 + 1) * 3, (3 * 4 + 1) * 3 + 3)]).toEqual([1015, 1016, 1017]);
    restorePatches(img, [covered]);
    expect(img.data).toEqual(before);
    expect(writePatch(img, { x: 4, y: 0, w: 2, h: 2, data: new Uint16Array(12) })).toBeNull();
  });
});
