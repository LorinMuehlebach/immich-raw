// The recipe, as agents see it: the parameter table, patches checked before they are applied,
// and an edit described by what differs from the photo's starting settings. Pure: no Immich,
// no browser.
import {
  ALL_PARAMS,
  ASPECTS,
  MAX_CUSTOM_RATIO,
  GROUPS,
  PROFILES,
  RECIPE_VERSION,
  applyPatch,
  canonicalJson,
  defaultRecipe,
  getPath,
  isNewerRecipe,
  normalizeRecipe,
  patchGroups,
  recipeHash,
  recipeVersionOf,
  type Recipe,
  type SettingsPatch,
} from '@immich-raw/recipe';
import { copiesIn, recipeKeyFor, storedEdit } from '../../../apps/editor/src/lib/immich/copies.ts';

/** Fields that say how an edit was saved, not what it looks like. */
const BOOKKEEPING = new Set(['schema', 'version', 'app', 'decoder', 'render', 'pending']);

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What `recipe` changes from `base`, as a patch (only the leaves that differ; arrays whole). */
export function recipeChanges(recipe: Recipe, base: Recipe): SettingsPatch {
  const diff = (a: unknown, b: unknown): unknown => {
    if (isObject(a) && isObject(b)) {
      const out: Record<string, unknown> = {};
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (a[k] === undefined && b[k] !== undefined) {
          out[k] = null;
          continue;
        }
        const d = diff(a[k], b[k]);
        if (d !== undefined) out[k] = d;
      }
      return Object.keys(out).length ? out : undefined;
    }
    return canonicalJson(a) === canonicalJson(b) ? undefined : a;
  };
  const out: SettingsPatch = {};
  for (const k of Object.keys(recipe)) {
    if (BOOKKEEPING.has(k)) continue;
    const d = diff((recipe as unknown as Record<string, unknown>)[k], (base as unknown as Record<string, unknown>)[k]);
    if (d !== undefined) out[k] = d;
  }
  return out;
}

/** Every leaf path of a patch ("basic.exposure"); arrays count as leaves. */
function leafPaths(v: unknown, prefix = ''): string[] {
  if (!isObject(v)) return prefix ? [prefix] : [];
  return Object.entries(v).flatMap(([k, x]) => leafPaths(x, prefix ? `${prefix}.${k}` : k));
}

const GROUP_PATHS = GROUPS.flatMap((g) => g.paths);

export interface PatchCheck {
  recipe: Recipe;
  /** Groups (as in Copy Settings) the patch touches. */
  groups: string[];
  /** Numbers outside their slider's range, and the value used instead. */
  clamped: { path: string; given: unknown; used: unknown }[];
  /** Paths no setting group knows: they do nothing. */
  ignored: string[];
}

/** Applies a patch onto `base` the way the editor does, and says what it changed or refused. */
export function checkPatch(patch: SettingsPatch, base: Recipe): PatchCheck {
  if (!isObject(patch)) throw new Error('patch: expected an object such as {"basic": {"exposure": 0.5}}');
  if ('version' in patch && patch.version !== RECIPE_VERSION) {
    throw new Error(`patch.version ${String(patch.version)}: this server edits version ${RECIPE_VERSION} recipes (list_params). Write the patch for that version.`);
  }
  const recipe = normalizeRecipe(applyPatch(structuredClone(base), patch));
  const clamped = ALL_PARAMS.flatMap((spec) => {
    const given = getPath(patch, spec.path);
    const used = getPath(recipe, spec.path);
    return given !== undefined && given !== used ? [{ path: spec.path, given, used }] : [];
  });
  const ignored = leafPaths(patch).filter((p) => p !== 'version' && !GROUP_PATHS.some((g) => p === g || p.startsWith(`${g}.`) || g.startsWith(`${p}.`)));
  return { recipe, groups: patchGroups(patch), clamped, ignored };
}

/** The parameter table agents edit with (list_params). */
export function paramTable() {
  return {
    recipeVersion: RECIPE_VERSION,
    patchFormat:
      'A patch is part of a recipe: {"basic": {"exposure": 0.7, "shadows": 30}, "wb": {"mode": "custom", "temp": 5200, "tint": 5}}. ' +
      'Only what it contains changes; objects merge, arrays (curve points, masks) are replaced whole. Numbers are clamped to the ranges below. ' +
      'White balance: temp/tint only apply with wb.mode "custom" (asShot = the camera\'s). Optional parts (lut, lensBlur) are removed with null. ' +
      'Read an edited photo with get_recipe to see the shape of curves, crop, masks and color grading.',
    params: ALL_PARAMS.map((p) => ({ path: p.path, label: p.label, min: p.min, max: p.max, default: p.default, step: p.step, ...(p.unit ? { unit: p.unit } : {}) })),
    groups: GROUPS.map((g) => ({ id: g.id, label: g.label, paths: g.paths })),
    profiles: PROFILES.map((p) => ({ id: p.id, label: p.label, group: p.group })),
    aspects: ASPECTS,
    customAspect: `crop.aspect also takes a ratio "W:H" (e.g. "65:24", "2.39:1"), the long side at most ${MAX_CUSTOM_RATIO} times the short; crop.portrait turns it.`,
    defaultRecipe: (() => {
      const r = defaultRecipe() as unknown as Record<string, unknown>;
      for (const k of BOOKKEEPING) delete r[k];
      return r;
    })(),
  };
}

export interface MetadataItem {
  key: string;
  value: unknown;
}

/** The value stored for an edit (the original's or a copy's), as a string to compare by. */
export function storedFingerprint(items: readonly MetadataItem[], copyId: string | null): string {
  const item = items.find((i) => i.key === recipeKeyFor(copyId));
  return item ? canonicalJson(item.value) : '';
}

/** What Immich holds of a photo's edits. */
export async function editState(items: readonly MetadataItem[], copyId: string | null) {
  const raw = items.find((i) => i.key === recipeKeyFor(copyId))?.value;
  const recipe = storedEdit(items, copyId);
  const render = recipe?.render ?? null;
  return {
    edited: !!recipe,
    copyId,
    /** The immich-raw edit version that saved it; older ones are converted on load. */
    savedVersion: raw === undefined ? null : recipeVersionOf(copyId && isObject(raw) ? raw.recipe : raw),
    newerThanThisServer: raw !== undefined && isNewerRecipe(copyId && isObject(raw) ? raw.recipe : raw),
    renderId: render?.assetId ?? null,
    /** The saved JPEG no longer matches the edit (it changed without a save, e.g. synced settings). */
    renderStale: !!recipe && (!render || render.recipeHash !== (await recipeHash(recipe))),
    copies: copiesIn(items).map((c) => ({ id: c.id, name: c.name, renderId: c.recipe.render?.assetId ?? null })),
    recipe,
  };
}
