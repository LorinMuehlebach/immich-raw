import { describe, expect, it } from 'vitest';
import { defaultRecipe, normalizeRecipe, recipeHash } from './recipe.ts';
import { MAX_SPOTS, newSpot, normalizeSpot, normalizeSpots, SPOT_R_MAX } from './spots.ts';

describe('spots', () => {
  it('are absent from a recipe without them, so older edits hash as before', async () => {
    const r = normalizeRecipe(defaultRecipe());
    expect('spots' in r).toBe(false);
    expect(normalizeRecipe({ ...defaultRecipe(), spots: [] }).spots).toBeUndefined();
    expect(await recipeHash(normalizeRecipe({ ...defaultRecipe(), spots: [] }))).toBe(await recipeHash(r));
  });

  it('keep valid spots in order and clamp their values', () => {
    const spots = normalizeSpots([
      { id: 'a', mode: 'clone', x: 0.2, y: 0.3, r: 0.9, sx: 0.25, sy: 0.3, feather: 150, opacity: -5 },
      { x: 'no' },
      { id: 'b', x: 0.123456789, y: 0.1, sx: 0.2, sy: 0.1 },
    ])!;
    expect(spots.map((s) => s.id)).toEqual(['a', 'b']);
    expect(spots[0]).toMatchObject({ mode: 'clone', r: SPOT_R_MAX, feather: 100, opacity: 0 });
    expect(spots[1]).toMatchObject({ mode: 'heal', x: 0.12346, r: 0.015, feather: 20, opacity: 100 });
  });

  it('keep at most MAX_SPOTS', () => {
    const many = Array.from({ length: MAX_SPOTS + 5 }, (_, i) => newSpot(i / 1000, 0.5, 0.5, 0.5));
    expect(normalizeSpots(many)).toHaveLength(MAX_SPOTS);
  });

  it('go into a normalized recipe', () => {
    const s = newSpot(0.4, 0.3, 0.45, 0.3, { mode: 'clone', r: 0.02 });
    expect(normalizeRecipe({ ...defaultRecipe(), spots: [s] }).spots).toEqual([s]);
  });

  it('red eye has no source, and Pupil Size and Darken only it keeps', () => {
    const s = normalizeSpot({ id: 'e', mode: 'redeye', x: 0.3, y: 0.2, sx: 0.9, sy: 0.9, pupil: 140, darken: 20.4 })!;
    expect(s).toMatchObject({ mode: 'redeye', sx: 0.3, sy: 0.2, pupil: 100, darken: 20 });
    expect(normalizeSpot({ id: 'e', mode: 'redeye', x: 0.3, y: 0.2 })).toMatchObject({ pupil: 50, darken: 50 });
    const h = normalizeSpot({ id: 'h', mode: 'heal', x: 0.3, y: 0.2, sx: 0.4, sy: 0.2, pupil: 30, darken: 30 })!;
    expect('pupil' in h || 'darken' in h).toBe(false);
  });

  it('remove (AI) has no source: it is the spot itself', () => {
    const s = normalizeSpot({ id: 'r', mode: 'remove', x: 0.3, y: 0.2, sx: 0.9, sy: 0.9 })!;
    expect(s).toMatchObject({ mode: 'remove', sx: 0.3, sy: 0.2 });
    expect(normalizeSpot({ id: 'r', mode: 'remove', x: 0.3, y: 0.2 })).toMatchObject({ sx: 0.3, sy: 0.2 });
  });
});
