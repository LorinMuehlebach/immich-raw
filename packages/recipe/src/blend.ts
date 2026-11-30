// A preset's Amount (Lightroom's preset Amount slider): the recipe from before the preset blended
// toward the one after it. Sliders move part of the way; settings that aren't numbers (the
// profile, curve points, masks, the crop, switches) come from the preset as soon as the
// Amount is above 0, as in Lightroom.
import { ALL_PARAMS, GRADING_PARAMS, WHEELS, clampParam, getPath, setPath } from './params.ts';
import { cloneRecipe, type Recipe } from './recipe.ts';

const GRADING_HUES = new Set(WHEELS.map((w) => GRADING_PARAMS[w].hue.path));

/** Hue (degrees) a fraction `t` of the short way from `a` to `b`. */
function mixHue(a: number, b: number, t: number): number {
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return (((a + d * t) % 360) + 360) % 360;
}

/** `before` blended toward `after` by `t` (0..1): `before` at 0, `after` at 1. */
export function blendRecipes(before: Recipe, after: Recipe, t: number): Recipe {
  const k = Math.min(1, Math.max(0, t));
  if (k === 0) return cloneRecipe(before);
  const out = cloneRecipe(after);
  if (k === 1) return out;
  // White balance from As Shot to Custom (or back) has no "before" temperature to start from.
  const wbAlike = before.wb.mode === after.wb.mode;
  for (const spec of ALL_PARAMS) {
    if (!wbAlike && spec.path.startsWith('wb.')) continue;
    const a = getPath(before, spec.path);
    const b = getPath(after, spec.path);
    if (typeof a !== 'number' || typeof b !== 'number' || a === b) continue;
    let v: number;
    if (GRADING_HUES.has(spec.path)) {
      // A wheel without saturation has no colour yet: its hue starts at the preset's.
      const wheel = spec.path.slice(0, spec.path.lastIndexOf('.'));
      v = getPath(before, `${wheel}.sat`) === 0 ? b : mixHue(a, b, k);
    } else {
      v = a + (b - a) * k;
    }
    // Rounded like a slider would leave it, so the history and the hash stay tidy.
    const q = 10 ** Math.max(spec.decimals, 0) * (spec.step < 1 ? 10 : 1);
    setPath(out, spec.path, clampParam(spec, Math.round(v * q) / q));
  }
  if (before.lut && after.lut && before.lut.id === after.lut.id) {
    out.lut = { ...after.lut, amount: Math.round(before.lut.amount + (after.lut.amount - before.lut.amount) * k) };
  }
  return out;
}
