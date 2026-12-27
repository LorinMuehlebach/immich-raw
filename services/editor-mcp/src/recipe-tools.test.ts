import { RECIPE_KEY, RECIPE_VERSION, defaultRecipe, recipeHash } from '@immich-raw/recipe';
import { describe, expect, it } from 'vitest';
import { checkPatch, editState, paramTable, recipeChanges, storedFingerprint } from './recipe-tools.ts';

describe('checkPatch', () => {
  it('applies a patch like the editor and reports clamped and unknown values', () => {
    const c = checkPatch({ basic: { exposure: 9, shadows: 30 }, nonsense: { x: 1 } }, defaultRecipe());
    expect(c.recipe.basic.exposure).toBe(5);
    expect(c.recipe.basic.shadows).toBe(30);
    expect(c.clamped).toEqual([{ path: 'basic.exposure', given: 9, used: 5 }]);
    expect(c.ignored).toEqual(['nonsense.x']);
    expect(c.groups).toContain('tone');
  });

  it('refuses a patch written for another edit version', () => {
    expect(() => checkPatch({ version: RECIPE_VERSION + 1, basic: { exposure: 1 } }, defaultRecipe())).toThrow(/version/);
    expect(checkPatch({ version: RECIPE_VERSION, basic: { exposure: 1 } }, defaultRecipe()).ignored).toEqual([]);
  });
});

describe('recipeChanges', () => {
  it('lists only what differs, without bookkeeping', () => {
    const base = defaultRecipe();
    const r = checkPatch({ basic: { contrast: 20 }, wb: { mode: 'custom', temp: 5000 } }, base).recipe;
    r.app = 'other';
    expect(recipeChanges(r, base)).toEqual({ basic: { contrast: 20 }, wb: { mode: 'custom', temp: 5000 } });
    expect(recipeChanges(base, base)).toEqual({});
  });
});

describe('editState', () => {
  it('reads the stored edit and whether its JPEG is current', async () => {
    const r = checkPatch({ basic: { exposure: 1 } }, defaultRecipe()).recipe;
    const fresh = { ...r, render: { assetId: 'jpg', recipeHash: await recipeHash(r), checksum: 'c', renderedAt: 'now' } };
    const s = await editState([{ key: RECIPE_KEY, value: fresh }], null);
    expect(s).toMatchObject({ edited: true, renderId: 'jpg', renderStale: false, savedVersion: RECIPE_VERSION, copies: [] });
    const stale = { ...fresh, basic: { ...fresh.basic, exposure: 2 } };
    expect((await editState([{ key: RECIPE_KEY, value: stale }], null)).renderStale).toBe(true);
    expect((await editState([], null)).edited).toBe(false);
  });

  it('fingerprints the stored value', () => {
    expect(storedFingerprint([], null)).toBe('');
    expect(storedFingerprint([{ key: RECIPE_KEY, value: { b: 1, a: 2 } }], null)).toBe(storedFingerprint([{ key: RECIPE_KEY, value: { a: 2, b: 1 } }], null));
  });
});

describe('paramTable', () => {
  it('lists every slider with its range', () => {
    const t = paramTable();
    expect(t.recipeVersion).toBe(RECIPE_VERSION);
    expect(t.params.find((p) => p.path === 'basic.exposure')).toMatchObject({ min: -5, max: 5, default: 0 });
    expect(t.defaultRecipe).not.toHaveProperty('version');
  });
});
