import { describe, expect, it, vi } from 'vitest';
import { PARAMS } from './params.ts';
import { FUJI_PROFILE_IDS, PROFILES, isProfileId, profileIdOf, profileInfo } from './profiles.ts';
import { applyPatch, pickGroups } from './groups.ts';
import { CURVE_PRESETS, canonicalJson, curvePresetName, customAspect, customAspectSides, defaultRecipe, isDefaultRecipe, normalizeRecipe, recipeHash, tidyToneCurve } from './recipe.ts';

describe('defaultRecipe', () => {
  it('uses Lightroom defaults for sharpening and color noise reduction', () => {
    const r = defaultRecipe();
    expect(r.detail.sharpenAmount).toBe(40);
    expect(r.detail.sharpenRadius).toBe(1);
    expect(r.detail.sharpenDetail).toBe(25);
    expect(r.detail.nrColor).toBe(25);
    expect(r.basic.exposure).toBe(0);
    expect(r.wb.mode).toBe('asShot');
  });
});

describe('normalizeRecipe', () => {
  it('applies DNG lens shading in new edits only (older ones were saved without it)', () => {
    expect(defaultRecipe().lens.shading).toBe(true);
    expect(normalizeRecipe({}).lens.shading).toBe(true);
    const old = normalizeRecipe({ schema: 1, lens: { profile: true, removeCA: true } });
    expect(old.lens.profile).toBe(true);
    expect('shading' in old.lens).toBe(false);
    expect(normalizeRecipe({ schema: 1 }).lens.shading).toBeUndefined();
    expect(normalizeRecipe({ schema: 1, lens: { profile: true, shading: true } }).lens.shading).toBe(true);
    expect('shading' in normalizeRecipe({ schema: 1, lens: { profile: true, shading: 'yes' } }).lens).toBe(false);
  });

  it('fills missing fields and clamps out-of-range numbers', () => {
    const r = normalizeRecipe({ basic: { exposure: 9, shadows: -40 }, profile: 'nope', crop: { w: 2, rotate90: 5 } });
    expect(r.basic.exposure).toBe(PARAMS.exposure.max);
    expect(r.basic.shadows).toBe(-40);
    expect(r.basic.contrast).toBe(0);
    expect(r.profile).toBe('color');
    expect(r.crop.w).toBe(1);
    expect(r.crop.rotate90).toBe(0);
  });

  it('keeps render and pending references', () => {
    const r = normalizeRecipe({ render: { assetId: 'a', recipeHash: 'h', checksum: 'c', renderedAt: 't' }, pending: { recipeHash: 'h2', startedAt: 's' } });
    expect(r.render?.assetId).toBe('a');
    expect(r.pending?.recipeHash).toBe('h2');
  });

  it('gives older recipes Lightroom defaults for noise reduction and effects, and checks the vignette style', () => {
    const r = normalizeRecipe({ detail: { nrLuminance: 20 } });
    expect(r.detail).toMatchObject({ nrLuminance: 20, nrLuminanceDetail: 50, nrLuminanceContrast: 0, nrColor: 25, nrColorDetail: 50, nrColorSmoothness: 50 });
    expect(r.effects).toEqual({ vignetteStyle: 'highlight', vignetteAmount: 0, vignetteMidpoint: 50, vignetteRoundness: 0, vignetteFeather: 50, vignetteHighlights: 0, grainAmount: 0, grainSize: 25, grainRoughness: 50 });
    expect(normalizeRecipe({ effects: { vignetteStyle: 'paint', vignetteAmount: -300 } }).effects).toMatchObject({ vignetteStyle: 'paint', vignetteAmount: -100 });
    expect(normalizeRecipe({ effects: { vignetteStyle: 'sepia' } }).effects.vignetteStyle).toBe('highlight');
  });

  it('survives garbage', () => {
    expect(normalizeRecipe(null)).toEqual(defaultRecipe());
    expect(normalizeRecipe('x')).toEqual(defaultRecipe());
  });
});

describe('recipeHash', () => {
  it('ignores key order and the render/pending bookkeeping', async () => {
    const a = defaultRecipe();
    const b = normalizeRecipe(JSON.parse(JSON.stringify(a)));
    b.render = { assetId: 'x', recipeHash: '', checksum: '', renderedAt: '' };
    expect(await recipeHash(a)).toBe(await recipeHash(b));
  });

  it('changes when a slider changes', async () => {
    const a = defaultRecipe();
    const b = defaultRecipe();
    b.basic.exposure = 0.5;
    expect(await recipeHash(a)).not.toBe(await recipeHash(b));
  });

  it('is the same without WebCrypto (plain HTTP pages)', async () => {
    const r = defaultRecipe();
    r.basic.exposure = 0.73;
    r.crop.angle = -1.25;
    const expected = await recipeHash(r); // WebCrypto
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
    vi.stubGlobal('crypto', undefined);
    try {
      expect(globalThis.crypto).toBeUndefined();
      expect(await recipeHash(r)).toBe(expected);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('canonicalJson', () => {
  it('sorts keys recursively', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 1, e: 0 }] } })).toBe('{"a":{"c":[3,{"e":0,"f":1}],"d":2},"b":1}');
  });
});

describe('isDefaultRecipe', () => {
  it('is true for a fresh recipe and false after an edit', () => {
    const r = defaultRecipe();
    expect(isDefaultRecipe(r)).toBe(true);
    r.basic.shadows = 10;
    expect(isDefaultRecipe(r)).toBe(false);
  });
});

describe('tone curve', () => {
  it('defaults to linear curves and sanitises stored points', () => {
    const r = normalizeRecipe({ toneCurve: { point: { master: [[255, 240], [0, 10], [128, 128], [128, 140], ['x', 3]] } } });
    expect(r.toneCurve.point.master).toEqual([[0, 10], [128, 128], [255, 240]]);
    expect(r.toneCurve.point.red).toEqual([[0, 0], [255, 255]]);
    expect(r.toneCurve.parametric.midtoneSplit).toBe(50);
  });
});

describe('profiles', () => {
  it('lists every profile once, in its group', () => {
    const ids = PROFILES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(PROFILES.filter((p) => p.group === 'fuji').map((p) => p.id)).toEqual([...FUJI_PROFILE_IDS]);
    expect(PROFILES.filter((p) => p.group === 'basic').map((p) => p.id)).toEqual(['color', 'standard', 'vivid', 'portrait', 'landscape', 'neutral', 'monochrome', 'linear']);
    expect(isProfileId('fuji-classic-chrome')).toBe(true);
    expect(isProfileId('fuji-acros')).toBe(false);
    expect(isProfileId(3)).toBe(false);
  });

  it('gives an Amount to the looks only', () => {
    expect(PROFILES.filter((p) => p.amount).map((p) => p.id)).toEqual(['vivid', 'portrait', 'landscape', ...FUJI_PROFILE_IDS]);
    expect(profileInfo('fuji-provia')).toMatchObject({ label: 'Provia/Standard', download: true });
    // Color and Standard are built in and have no Amount.
    expect(profileInfo('color')).toMatchObject({ label: 'Color', download: false, amount: false });
    expect(profileInfo('standard')).toMatchObject({ label: 'Standard', download: false, amount: false });
  });

  it('reads the names an earlier version stored for Color and Standard', () => {
    expect(profileIdOf('adobe-color')).toBe('color');
    expect(profileIdOf('adobe-standard')).toBe('standard');
    expect(profileIdOf('fuji-acros')).toBeNull();
    expect(normalizeRecipe({ profile: 'adobe-standard' }).profile).toBe('standard');
  });

  it('keeps every known profile when normalising, and defaults the Amount to 100', () => {
    for (const p of PROFILES) expect(normalizeRecipe({ profile: p.id }).profile).toBe(p.id);
    expect(defaultRecipe().profileAmount).toBe(100);
    // Saved before profiles had an Amount.
    expect(normalizeRecipe({ schema: 1, profile: 'neutral' }).profileAmount).toBe(100);
    expect(normalizeRecipe({ profileAmount: 500 }).profileAmount).toBe(200);
    expect(normalizeRecipe({ profileAmount: -5 }).profileAmount).toBe(0);
    expect(normalizeRecipe({ profileAmount: 140 }).profileAmount).toBe(140);
  });
});

describe('creative LUT', () => {
  const id = 'a'.repeat(64);

  it('is absent by default and keeps older recipes hashing as before', async () => {
    const r = defaultRecipe();
    expect(r.lut).toBeUndefined();
    expect(canonicalJson(r)).not.toContain('lut');
    expect(isDefaultRecipe(r)).toBe(true);
  });

  it('is kept when valid, clamped and trimmed', () => {
    expect(normalizeRecipe({ lut: { id, name: '  Teal & Orange.cube ', amount: 140 } }).lut).toEqual({ id, name: 'Teal & Orange.cube', amount: 100 });
    expect(normalizeRecipe({ lut: { id, amount: 40 } }).lut).toEqual({ id, name: 'LUT', amount: 40 });
    expect(normalizeRecipe({ lut: { id } }).lut?.amount).toBe(100);
  });

  it('is dropped without a proper id', () => {
    expect(normalizeRecipe({ lut: { id: 'x', name: 'a' } }).lut).toBeUndefined();
    expect(normalizeRecipe({ lut: null }).lut).toBeUndefined();
    expect(normalizeRecipe({ lut: { id: id.toUpperCase() } }).lut).toBeUndefined();
  });

  it('makes a recipe not default', () => {
    expect(isDefaultRecipe(normalizeRecipe({ lut: { id } }))).toBe(false);
  });
});

describe('Lens Blur', () => {
  it('is off by default and normalised when stored', async () => {
    const { normalizeLensBlur } = await import('./recipe.ts');
    expect(defaultRecipe().lensBlur).toBeUndefined();
    expect(normalizeRecipe({ lensBlur: { amount: 150, focus: [60, 20.2], bokeh: 'star' } }).lensBlur).toEqual({ amount: 100, focus: [20, 60], bokeh: 'circle' });
    expect(normalizeLensBlur({ bokeh: 'hexagon' })).toEqual({ amount: 50, focus: [0, 20], bokeh: 'hexagon' });
    expect(normalizeLensBlur(null)).toBeUndefined();
  });

  it('is reset with the Effects group', async () => {
    const { applyPatch, pickGroups } = await import('./groups.ts');
    const r = defaultRecipe();
    r.lensBlur = { amount: 80, focus: [10, 30], bokeh: 'circle' };
    expect('lensBlur' in applyPatch(r, pickGroups(defaultRecipe(), ['effects']))).toBe(false);
    const withBlur = pickGroups({ ...defaultRecipe(), lensBlur: { amount: 80, focus: [10, 30], bokeh: 'hexagon' } }, ['effects']);
    expect(applyPatch(defaultRecipe(), withBlur).lensBlur).toEqual({ amount: 80, focus: [10, 30], bokeh: 'hexagon' });
  });
});

describe('Refine Saturation', () => {
  it('is absent at 100, so edits made before it keep their hash', async () => {
    const r = defaultRecipe();
    expect('refineSaturation' in r.toneCurve).toBe(false);
    const before = await recipeHash(r);
    const loaded = normalizeRecipe({ ...JSON.parse(JSON.stringify(r)), toneCurve: { ...r.toneCurve, refineSaturation: 100 } });
    expect('refineSaturation' in loaded.toneCurve).toBe(false);
    expect(await recipeHash(loaded)).toBe(before);
  });

  it('keeps another value, whole and clamped', () => {
    const at = (v: unknown) => normalizeRecipe({ toneCurve: { refineSaturation: v } }).toneCurve.refineSaturation;
    expect(at(40)).toBe(40);
    expect(at(-5)).toBe(0);
    expect(at(140)).toBeUndefined(); // clamped to 100: none
    expect(at('50')).toBeUndefined();
  });

  it('comes along with the curve in presets and copy/paste, also at 100', () => {
    const src = defaultRecipe();
    const target = defaultRecipe();
    target.toneCurve.refineSaturation = 30;
    const patch = pickGroups(src, ['toneCurve']);
    expect((patch.toneCurve as { refineSaturation?: number }).refineSaturation).toBe(100);
    const out = applyPatch(target, patch);
    tidyToneCurve(out.toneCurve);
    expect(out.toneCurve.refineSaturation).toBeUndefined();
    // A patch of only part of the curve leaves it alone.
    const other = defaultRecipe();
    other.toneCurve.refineSaturation = 30;
    const partial = applyPatch(other, { toneCurve: { parametric: { shadows: 10 } } });
    expect(partial.toneCurve.refineSaturation).toBe(30);
  });
});

describe('point curve presets', () => {
  it("names Lightroom's curves, and nothing else", () => {
    expect(curvePresetName(defaultRecipe().toneCurve.point.master)).toBe('Linear');
    expect(curvePresetName(CURVE_PRESETS['Medium Contrast'].map(([x, y]) => [x, y]))).toBe('Medium Contrast');
    expect(curvePresetName([[0, 0], [32, 22], [255, 255]])).toBeNull();
  });
});

describe('custom crop ratios', () => {
  it('keeps a ratio of the user’s, in one spelling', () => {
    expect(customAspect(65, 24)).toBe('65:24');
    expect(customAspect(2.39, 1)).toBe('2.39:1');
    expect(customAspect(1.23456, 1)).toBe('1.235:1');
    const crop = (aspect: unknown) => normalizeRecipe({ crop: { aspect } }).crop.aspect;
    expect(crop('65:24')).toBe('65:24');
    expect(crop(' 65.0 : 24 ')).toBe('65:24');
    expect(crop('4:5')).toBe('4:5');
    expect(customAspectSides('65:24')).toEqual([65, 24]);
    expect(customAspectSides('4:5')).toBeNull(); // a preset
  });

  it('refuses what is not a ratio, or too long a one', () => {
    for (const bad of [0, -1, NaN, Infinity]) expect(customAspect(bad, 1)).toBeNull();
    expect(customAspect(21, 1)).toBeNull();
    expect(customAspect(20, 1)).toBe('20:1');
    const crop = (aspect: unknown) => normalizeRecipe({ crop: { aspect } }).crop.aspect;
    for (const bad of ['0:1', '1:0', '21:1', 'wide', '1:2:3', '-1:2', 42]) expect(crop(bad)).toBe('original');
  });

  it('leaves the hash of an edit without one as it was', async () => {
    const r = defaultRecipe();
    const before = await recipeHash(r);
    expect(await recipeHash(normalizeRecipe(JSON.parse(JSON.stringify(r))))).toBe(before);
  });
});
