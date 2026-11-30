import { describe, expect, it } from 'vitest';
import { blendRecipes } from './blend.ts';
import { defaultRecipe, type Recipe } from './recipe.ts';

function pair(): [Recipe, Recipe] {
  const a = defaultRecipe();
  const b = defaultRecipe();
  a.basic.exposure = 0;
  b.basic.exposure = 1;
  b.basic.contrast = 40;
  b.profile = 'vivid';
  b.toneCurve.point.master = [
    [0, 20],
    [255, 235],
  ];
  return [a, b];
}

describe('blendRecipes', () => {
  it('is the recipe before at 0 and the preset at 1', () => {
    const [a, b] = pair();
    expect(blendRecipes(a, b, 0)).toEqual(a);
    expect(blendRecipes(a, b, 1)).toEqual(b);
  });

  it('moves sliders part of the way, rounded to their steps', () => {
    const [a, b] = pair();
    const m = blendRecipes(a, b, 0.5);
    expect(m.basic.exposure).toBe(0.5);
    expect(m.basic.contrast).toBe(20);
    expect(blendRecipes(a, b, 1 / 3).basic.contrast).toBe(13);
  });

  it("takes the preset's other settings as soon as it applies at all", () => {
    const [a, b] = pair();
    const m = blendRecipes(a, b, 0.1);
    expect(m.profile).toBe('vivid');
    expect(m.toneCurve.point.master).toEqual(b.toneCurve.point.master);
  });

  it('turns grading hues the short way round, from the preset hue on an empty wheel', () => {
    const [a, b] = pair();
    a.colorGrading.shadows.hue = 350;
    a.colorGrading.shadows.sat = 20;
    b.colorGrading.shadows.hue = 30;
    b.colorGrading.shadows.sat = 40;
    a.colorGrading.highlights.hue = 100;
    a.colorGrading.highlights.sat = 0;
    b.colorGrading.highlights.hue = 200;
    b.colorGrading.highlights.sat = 30;
    const m = blendRecipes(a, b, 0.5);
    expect(m.colorGrading.shadows.hue).toBe(10);
    expect(m.colorGrading.shadows.sat).toBe(30);
    expect(m.colorGrading.highlights.hue).toBe(200);
    expect(m.colorGrading.highlights.sat).toBe(15);
  });

  it('keeps white balance whole when the mode changes', () => {
    const [a, b] = pair();
    b.wb = { mode: 'custom', temp: 3000, tint: 10 };
    expect(blendRecipes(a, b, 0.5).wb).toEqual(b.wb);
    a.wb = { mode: 'custom', temp: 5000, tint: 0 };
    expect(blendRecipes(a, b, 0.5).wb).toEqual({ mode: 'custom', temp: 4000, tint: 5 });
  });

  it('blends the amount of the same creative LUT', () => {
    const [a, b] = pair();
    const id = 'c'.repeat(64);
    a.lut = { id, name: 'x', amount: 20 };
    b.lut = { id, name: 'x', amount: 100 };
    expect(blendRecipes(a, b, 0.5).lut?.amount).toBe(60);
  });

  it('does not change its inputs', () => {
    const [a, b] = pair();
    const ja = JSON.stringify(a);
    const jb = JSON.stringify(b);
    blendRecipes(a, b, 0.4);
    expect(JSON.stringify(a)).toBe(ja);
    expect(JSON.stringify(b)).toBe(jb);
  });
});
