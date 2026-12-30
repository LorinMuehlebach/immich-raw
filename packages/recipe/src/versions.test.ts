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
  migrateSettingsPatch,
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

describe('version 1 to 2: Whites and Blacks grow linearly past ±50', () => {
  // How far a tone at full weight moves, in stops per unit of gain: version 1 kept accelerating,
  // version 2 is linear past ±50 (toneStops() in @immich-raw/pipeline).
  const exponents = { whites: 3.37, blacks: 3.75 };
  const v1 = (a: number, e: number) => Math.sign(a) * 0.5 * (Math.abs(a) / 0.5) ** e;
  const v2 = (a: number, e: number) => (Math.abs(a) <= 0.5 ? v1(a, e) : a);
  const step = (basic: Record<string, number>, masks: Record<string, number>[] = []) =>
    RECIPE_MIGRATIONS[1]!({ version: 1, basic, masks: masks.map((adjust) => ({ adjust })) }) as { basic: Record<string, number>; masks: { adjust: Record<string, number> }[] };

  it('leaves values up to ±50 and the other sliders alone', () => {
    const basic = { whites: 50, blacks: -50, highlights: -100, shadows: 100, contrast: 80 };
    expect(step({ ...basic }).basic).toEqual(basic);
  });

  it('moves the tones as far as before, where ±100 still reaches', () => {
    for (const [key, e] of Object.entries(exponents)) {
      for (const v of [-60, -55, -51, 51, 55, 58]) {
        const out = step({ [key]: v }).basic[key]!;
        expect(Number.isInteger(out)).toBe(true);
        expect(Math.abs(out)).toBeLessThanOrEqual(100);
        // Within half a slider step (the value is rounded): under 0.01 of the gain.
        expect(Math.abs(v2(out / 100, e) - v1(v / 100, e))).toBeLessThan(0.006);
      }
    }
  });

  it('turns what ±100 can no longer reach into ±100', () => {
    const out = step({ whites: 80, blacks: -100 }, [{ whites: -90, blacks: 70, exposure: 0.5 }]);
    expect(out.basic).toEqual({ whites: 100, blacks: -100 });
    expect(out.masks[0]!.adjust).toEqual({ whites: -100, blacks: 100, exposure: 0.5 });
  });

  it('converts mask sliders and presets the same way', () => {
    expect(step({}, [{ blacks: -55 }]).masks[0]!.adjust.blacks).toBe(step({ blacks: -55 }).basic.blacks);
    const preset = { basic: { whites: 55 } };
    expect(migrateSettingsPatch(preset, 1)).toEqual({ basic: { whites: step({ whites: 55 }).basic.whites } });
    expect(preset.basic.whites).toBe(55);
    expect(migrateSettingsPatch(preset, RECIPE_VERSION)).toBe(preset);
    expect(migrateSettingsPatch({ lut: null }, 1)).toEqual({ lut: null });
  });
});
