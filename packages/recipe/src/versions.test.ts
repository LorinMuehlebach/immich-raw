// Recipes saved by every immich-raw edit version must still load, and come out at the current
// version. That they also *render* as before is checked on real pixels by
// e2e/probe-versions.mjs (WebGL), against goldens rendered by the version that saved them.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RECIPE_MIGRATIONS,
  RECIPE_VERSION,
  canonicalJson,
  defaultRecipe,
  isNewerRecipe,
  migrateRecipe,
  normalizeRecipe,
  recipeHash,
  recipeVersionOf,
  renderRelevant,
  type Recipe,
} from './recipe.ts';

const dir = new URL('./fixtures/versions/', import.meta.url);
const fixtures = (v: number): Record<string, Record<string, unknown>> => JSON.parse(readFileSync(new URL(`v${v}.json`, dir), 'utf8'));
const versions = Array.from({ length: RECIPE_VERSION }, (_, i) => i + 1);

describe('edit version', () => {
  it('is saved in new recipes', () => {
    expect(defaultRecipe().version).toBe(RECIPE_VERSION);
    expect(JSON.parse(JSON.stringify(normalizeRecipe({}))).version).toBe(RECIPE_VERSION);
  });

  it('counts recipes without one as version 1', () => {
    expect(recipeVersionOf({ schema: 1 })).toBe(1);
    expect(recipeVersionOf({ version: 'x' })).toBe(1);
    expect(recipeVersionOf(null)).toBe(1);
    expect(recipeVersionOf({ version: RECIPE_VERSION + 1 })).toBe(RECIPE_VERSION + 1);
    expect(isNewerRecipe({ version: RECIPE_VERSION + 1 })).toBe(true);
    expect(isNewerRecipe({ version: RECIPE_VERSION })).toBe(false);
  });

  it('does not change the recipe hash (existing renders stay valid)', async () => {
    const r = defaultRecipe();
    const before = await recipeHash(r);
    r.version = RECIPE_VERSION + 5;
    expect(await recipeHash(r)).toBe(before);
    expect('version' in renderRelevant(r)).toBe(false);
  });

  it('has a migration step from every older version', () => {
    for (let v = 1; v < RECIPE_VERSION; v++) expect(RECIPE_MIGRATIONS[v], `migration ${v} -> ${v + 1}`).toBeTypeOf('function');
  });

  it('has a fixture file for every version, and no more', () => {
    const files = readdirSync(dir, 'utf8').filter((f) => /^v\d+\.json$/.test(f));
    expect(files.sort()).toEqual(versions.map((v) => `v${v}.json`).sort());
  });

  it('migrates without touching the stored input', () => {
    const src = fixtures(1).basic!;
    const copy = structuredClone(src);
    migrateRecipe(src);
    expect(src).toEqual(copy);
  });
});

describe.each(versions)('recipes saved by version %i', (v) => {
  const set = fixtures(v);

  it.each(Object.keys(set))('%s loads at the current version', (name) => {
    const stored = set[name]!;
    if (name !== 'legacyNoVersion') expect(recipeVersionOf(stored)).toBe(v);
    const r = normalizeRecipe(stored);
    expect(r.version).toBe(RECIPE_VERSION);
    // Loading is stable: a migrated recipe saved again and reloaded is unchanged.
    expect(canonicalJson(normalizeRecipe(JSON.parse(JSON.stringify(r))))).toBe(canonicalJson(r));
    // Recipes of the current version load exactly as saved.
    if (v === RECIPE_VERSION && name !== 'legacyNoVersion') expect(canonicalJson(renderRelevant(r))).toBe(canonicalJson(renderRelevant(stored as unknown as Recipe)));
  });
});
