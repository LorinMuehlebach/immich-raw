// The edit recipe: everything needed to re-render a RAW. Stored on the RAW asset in
// Immich under RECIPE_KEY; the rendered JPEG carries RENDER_KEY pointing back to it.
import { normalizeSpots, type Spot } from './spots.ts';
import { sha256 } from '@noble/hashes/sha2.js';
import { normalizeMasks, type Mask } from './masks.ts';
import { ALL_PARAMS, CURVE_REFINE_SATURATION, LENS_BLUR_AMOUNT, LUT_AMOUNT, PARAMS, clampParam, getPath, setPath, type Band, type Wheel } from './params.ts';
import { profileIdOf, type ProfileId } from './profiles.ts';

export const RECIPE_SCHEMA = 1;

/**
 * The immich-raw edit version, saved in every recipe as `version` (recipes saved before the field
 * existed count as version 1). Bump it with every breaking change: any change that would render a
 * recipe saved by an older version differently (a slider's scale or default, a pipeline stage,
 * a renamed field). Each bump needs a step in RECIPE_MIGRATIONS that rewrites a recipe of the old
 * version so the new code renders it exactly as before, plus a fixture of the old version in
 * packages/recipe/src/fixtures/versions/ (see CLAUDE.md).
 */
export const RECIPE_VERSION = 2;

/** A stored recipe (plain JSON) as an older version wrote it. */
export type StoredRecipe = Record<string, unknown>;

/**
 * Migration steps: RECIPE_MIGRATIONS[n] turns a recipe of version n into one of version n + 1
 * that renders the same. Each step gets its own copy and returns plain JSON (normalizeRecipe
 * validates the result). Never change a step once released: saved recipes depend on it. Presets
 * run the same steps (migrateSettingsPatch), so a step must cope with fields that are missing.
 */
export const RECIPE_MIGRATIONS: Readonly<Record<number, (src: StoredRecipe) => StoredRecipe>> = {
  1: (src) => {
    // 2: Whites and Blacks grow linearly past ±50 (TONE_WINDOWS.knee in @immich-raw/pipeline):
    // ±100 is twice ±50 instead of about seven times. Up to ±50 nothing changes. A value past ±50
    // is raised, to a whole number, to the one that moves the tones as far on the new scale; one
    // that would need more than ±100 (past about ±60) becomes ±100 and looks gentler than before.
    // The global sliders and each mask's are converted on their own (the renderer adds them before
    // the curve, so a pixel where both are past ±50 comes out a little different).
    const v1 = { whites: 3.37, blacks: 3.75 }; // the exponents version 1 used, frozen here
    const convert = (adjust: unknown) => {
      if (!adjust || typeof adjust !== 'object') return;
      const o = adjust as Record<string, unknown>;
      for (const [key, exponent] of Object.entries(v1)) {
        const v = o[key];
        if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) <= 50) continue;
        o[key] = Math.sign(v) * Math.min(100, Math.round(50 * (Math.abs(v) / 50) ** exponent));
      }
    };
    convert(src.basic);
    if (Array.isArray(src.masks)) for (const m of src.masks) if (m && typeof m === 'object') convert((m as Record<string, unknown>).adjust);
    return src;
  },
};

/**
 * Brings a settings patch (a preset, `SettingsPatch` in groups.ts) written for edit version `from`
 * up to RECIPE_VERSION with the same steps as recipes: a patch holds only some of a recipe's
 * fields, and every step leaves out what is missing.
 */
export function migrateSettingsPatch<T extends Record<string, unknown>>(patch: T, from: number): T {
  let out = patch;
  for (let v = Math.max(1, Math.floor(from) || 1); v < RECIPE_VERSION; v++) {
    const step = RECIPE_MIGRATIONS[v];
    if (!step) throw new Error(`No recipe migration from version ${v} to ${v + 1}`);
    out = step(structuredClone(out)) as T;
  }
  return out;
}
export const RECIPE_KEY = 'raw-editor.recipe';
export const RENDER_KEY = 'raw-editor.render';
export const HISTORY_KEY = 'raw-editor.history';

/** Crop aspect presets. 'original' = the photo's own aspect; 'free' = unconstrained. */
export const ASPECTS = ['original', 'free', '1:1', '4:5', '5:7', '2:3', '3:4', '9:16'] as const;
export type AspectId = (typeof ASPECTS)[number];
/** A ratio the user typed, 'W:H' (e.g. '65:24'); like a preset, `portrait` turns it. */
export type CustomAspect = `${number}:${number}`;
/** What the crop tool keeps the box to: a preset or a ratio of the user's. */
export type CropAspect = AspectId | CustomAspect;

/** The longest a custom ratio's long side may be against its short side. */
export const MAX_CUSTOM_RATIO = 20;

/**
 * A custom ratio from its two sides, as the recipe keeps it ('65:24', '2.39:1'), or null when
 * either side isn't a positive number up to 10000 (3 decimals) or the ratio exceeds MAX_CUSTOM_RATIO.
 */
export function customAspect(a: number, b: number): CustomAspect | null {
  const side = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : NaN);
  const [x, y] = [side(a), side(b)];
  if (!(x > 0 && y > 0 && x <= 10000 && y <= 10000)) return null;
  if (Math.max(x, y) / Math.min(x, y) > MAX_CUSTOM_RATIO) return null;
  return `${x}:${y}`;
}

/** The two sides of a custom ratio, or null when `aspect` is a preset or not a valid ratio. */
export function customAspectSides(aspect: unknown): [number, number] | null {
  if (typeof aspect !== 'string' || (ASPECTS as readonly string[]).includes(aspect)) return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect);
  if (!m) return null;
  const canonical = customAspect(Number(m[1]), Number(m[2]));
  return canonical ? (canonical.split(':').map(Number) as [number, number]) : null;
}

export interface WhiteBalance {
  /** asShot = camera multipliers; custom = temp/tint below. */
  mode: 'asShot' | 'custom';
  /** Kelvin. Kept in sync with the as-shot value so switching to custom starts there. */
  temp: number;
  tint: number;
}

export interface BasicParams {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  /** HDR range compression, 0..100 (merged brackets, or a RAW with more range than the screen). */
  hdr: number;
  texture: number;
  clarity: number;
  dehaze: number;
  vibrance: number;
  saturation: number;
}

/** Point on a tone curve, in Lightroom's 0..255 units (input, output). */
export type CurvePoint = [number, number];
export type CurveChannel = 'master' | 'red' | 'green' | 'blue';
export const CURVE_CHANNELS: CurveChannel[] = ['master', 'red', 'green', 'blue'];

export interface ToneCurveParams {
  parametric: {
    highlights: number;
    lights: number;
    darks: number;
    shadows: number;
    shadowSplit: number;
    midtoneSplit: number;
    highlightSplit: number;
  };
  point: Record<CurveChannel, CurvePoint[]>;
  /**
   * Refine Saturation (Camera Raw's), 0..100: how much of the colour shift the master curve
   * brings is kept. 100 applies the master curve to each channel, as every edit did before this
   * setting; lower blends toward the master curve applied to brightness alone, which keeps hue and
   * saturation. Absent at 100 (tidyToneCurve), so older edits keep their hash.
   */
  refineSaturation?: number;
}

export const LINEAR_CURVE: CurvePoint[] = [
  [0, 0],
  [255, 255],
];

/** Lightroom's point curves (ToneCurveName2012): Linear, Medium Contrast, Strong Contrast. */
export const CURVE_PRESETS = {
  Linear: LINEAR_CURVE,
  'Medium Contrast': [
    [0, 0],
    [32, 22],
    [64, 56],
    [128, 128],
    [192, 196],
    [255, 255],
  ],
  'Strong Contrast': [
    [0, 0],
    [32, 16],
    [64, 50],
    [128, 128],
    [192, 202],
    [255, 255],
  ],
} as const satisfies Record<string, readonly CurvePoint[]>;
export type CurvePresetName = keyof typeof CURVE_PRESETS;

/** Which of Lightroom's point curves `points` is, or null for a curve of its own. */
export function curvePresetName(points: readonly CurvePoint[]): CurvePresetName | null {
  const same = (a: readonly CurvePoint[]) => a.length === points.length && a.every(([x, y], i) => points[i]![0] === x && points[i]![1] === y);
  return (Object.keys(CURVE_PRESETS) as CurvePresetName[]).find((n) => same(CURVE_PRESETS[n])) ?? null;
}

/** Refine Saturation as the recipe keeps it: clamped and whole, and absent at 100. */
export function tidyToneCurve(c: ToneCurveParams): void {
  if (!('refineSaturation' in c)) return;
  const v = c.refineSaturation;
  const r = typeof v === 'number' && Number.isFinite(v) ? clampParam(CURVE_REFINE_SATURATION, v) : 100;
  if (r === 100) delete c.refineSaturation;
  else c.refineSaturation = r;
}

/** Color Mixer (HSL): per hue band, -100..100. */
export interface ColorMixerParams {
  hue: Record<Band, number>;
  saturation: Record<Band, number>;
  luminance: Record<Band, number>;
}

/** B&W mix (monochrome profile): brightness of each hue band, -100..100. */
export type BwMixParams = Record<Band, number>;

export interface GradingWheel {
  /** 0..359, Lightroom's hue angle (0 red, 120 green, 240 blue). */
  hue: number;
  /** 0..100 */
  sat: number;
  /** -100..100 */
  lum: number;
}

export type ColorGradingParams = Record<Wheel, GradingWheel> & {
  /** How far the shadow and highlight ranges overlap, 0..100 (Lightroom default 50). */
  blending: number;
  /** Moves the shadows/highlights split, -100..100. */
  balance: number;
};

export interface CalibrationParams {
  shadowTint: number;
  redHue: number;
  redSaturation: number;
  greenHue: number;
  greenSaturation: number;
  blueHue: number;
  blueSaturation: number;
}

/** Lightroom's Lens Corrections panel. */
export interface LensParams {
  /** Apply the lens profile (Lensfun, or the correction a DNG carries). */
  profile: boolean;
  /** Lensfun lens chosen by hand; '' = found automatically from the photo's EXIF. */
  lensId: string;
  /** Profile strength, 0..200 % (Lightroom's Distortion / Vignetting amounts). */
  profileDistortion: number;
  profileVignetting: number;
  /** Measure and remove lateral chromatic aberration from the photo itself. */
  removeCA: boolean;
  /**
   * Apply the lens shading a DNG carries (GainMap opcodes; phones, drones) with the profile.
   * Absent = off: edits saved before immich-raw applied it keep rendering as they were saved.
   */
  shading?: true;
  /** Manual: -100 (barrel) .. 100 (pincushion) correction. */
  distortion: number;
  /** Manual vignetting: -100 darkens .. 100 lightens the corners; midpoint 0..100. */
  vignetting: number;
  vignetteMidpoint: number;
  /** Defringe: amount 0..20 and hue range (degrees) for purple and green fringes. */
  defringePurple: number;
  defringePurpleLo: number;
  defringePurpleHi: number;
  defringeGreen: number;
  defringeGreenLo: number;
  defringeGreenHi: number;
}

/** Guides of Guided Upright (Lightroom's), at most this many. */
export const MAX_UPRIGHT_GUIDES = 4;

/**
 * Lightroom's Guided Upright: lines drawn along edges that should be vertical or horizontal.
 * The correction is worked out from them on every render (pipeline/upright.ts).
 */
export interface UprightParams {
  /**
   * Each guide as [x0, y0, x1, y1] in the mask frame (the lens-corrected image in sensor
   * orientation, longer side 1), so it stays on the content when the photo is turned or cropped.
   */
  guides: [number, number, number, number][];
  /** 35 mm-equivalent focal length the correction assumes (from the photo when the first guide is drawn). */
  focal35: number;
}

/** Lightroom's Transform panel (manual perspective, and Guided Upright). */
export interface TransformParams {
  /** -100..100: keystone around the horizontal axis (negative widens the top). */
  vertical: number;
  /** -100..100: keystone around the vertical axis (negative widens the left side). */
  horizontal: number;
  /** Degrees, -10..10, clockwise. */
  rotate: number;
  /** -100..100: negative stretches horizontally, positive vertically. */
  aspect: number;
  /** 50..150 % */
  scale: number;
  /** -100..100: moves the image (percent of half its width/height). */
  offsetX: number;
  offsetY: number;
  /** Keep the crop inside the transformed image (no blank areas). */
  constrain: boolean;
  /** Guided Upright; absent = none. The sliders apply on top of it. */
  upright?: UprightParams;
}

export interface DetailParams {
  sharpenAmount: number;
  sharpenRadius: number;
  sharpenDetail: number;
  sharpenMasking: number;
  /** Noise reduction, all 0..100: luminance strength, detail kept, contrast kept. */
  nrLuminance: number;
  nrLuminanceDetail: number;
  nrLuminanceContrast: number;
  /** Color noise reduction strength, colour edges kept, low-frequency mottling removed. */
  nrColor: number;
  nrColorDetail: number;
  nrColorSmoothness: number;
  /**
   * AI Denoise, 0..100: how much of the photo denoised by RawNIND (before every edit, computed in
   * the browser) replaces the decode. 0 = off.
   */
  aiDenoise: number;
}

/** Lightroom's post-crop vignette styles (crs:PostCropVignetteStyle 1, 2, 3). */
export type VignetteStyle = 'highlight' | 'color' | 'paint';
export const VIGNETTE_STYLES: { id: VignetteStyle; label: string }[] = [
  { id: 'highlight', label: 'Highlight Priority' },
  { id: 'color', label: 'Color Priority' },
  { id: 'paint', label: 'Paint Overlay' },
];

/** Lightroom's Effects panel: post-crop vignetting and grain. */
export interface EffectsParams {
  vignetteStyle: VignetteStyle;
  /** -100 darkens .. 100 lightens the corners of the crop. */
  vignetteAmount: number;
  vignetteMidpoint: number;
  /** -100 rounded rectangle .. 0 ellipse of the crop's aspect .. 100 circle. */
  vignetteRoundness: number;
  vignetteFeather: number;
  /** Highlight recovery inside a darkening vignette (priority styles only). */
  vignetteHighlights: number;
  grainAmount: number;
  /** Grain size and roughness, relative to the full-resolution image. */
  grainSize: number;
  grainRoughness: number;
}

/**
 * Crop in the frame of the upright image (camera orientation + rotate90 applied).
 * cx/cy/w/h are fractions of that image's width/height; the rectangle is axis-aligned
 * on screen, and the image is rotated by -angle underneath it (Lightroom's straighten).
 */
export interface CropParams {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angle: number;
  /** Extra clockwise quarter turns on top of the camera orientation. */
  rotate90: 0 | 1 | 2 | 3;
  aspect: CropAspect;
  /** When the aspect is not 'free' or 'original': true = portrait (swapped). */
  portrait: boolean;
}

export interface RenderRef {
  assetId: string;
  recipeHash: string;
  checksum: string;
  renderedAt: string;
}

/**
 * A creative LUT: a .cube file the user imported, applied in display sRGB after the profile and
 * before Color Grading. The file itself stays in the browser it was imported in (the editor's LUT
 * library); the recipe names it by the SHA-256 of its table, so the same table imported again,
 * on another computer too, is found again.
 */
export interface CreativeLut {
  /** SHA-256 (hex) of the table: LUT_3D_SIZE and every value, as float32 little-endian. */
  id: string;
  /** Its name when it was picked (the file name), shown when the table isn't here. */
  name: string;
  /** 0..100 %. */
  amount: number;
}

export const LUT_NAME_MAX = 120;

/** A valid creative LUT from stored JSON, or undefined. */
export function normalizeCreativeLut(input: unknown): CreativeLut | undefined {
  if (!isObject(input) || typeof input.id !== 'string' || !/^[0-9a-f]{64}$/.test(input.id)) return undefined;
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, LUT_NAME_MAX) : 'LUT';
  return { id: input.id, name, amount: clampParam(LUT_AMOUNT, typeof input.amount === 'number' ? input.amount : LUT_AMOUNT.default) };
}

/**
 * Lens Blur (Lightroom's): blur that grows with the distance from the in-focus depths, from the
 * depth the AI sees in the photo (the Depth Range model).
 */
export interface LensBlur {
  /** 0..100: the strongest blur, at most about 1 % of the photo's diagonal. */
  amount: number;
  /** In-focus depths, 0 (nearest) .. 100 (farthest), lo <= hi. */
  focus: [number, number];
  /** Shape of out-of-focus highlights. */
  bokeh: 'circle' | 'hexagon';
}

export const LENS_BLUR_DEFAULT: LensBlur = { amount: 50, focus: [0, 20], bokeh: 'circle' };

/** A valid Lens Blur from stored JSON, or undefined (off). */
export function normalizeLensBlur(input: unknown): LensBlur | undefined {
  if (!isObject(input)) return undefined;
  const amount = clampParam(LENS_BLUR_AMOUNT, typeof input.amount === 'number' ? input.amount : LENS_BLUR_DEFAULT.amount);
  const f = Array.isArray(input.focus) && input.focus.length === 2 && input.focus.every((v) => typeof v === 'number' && Number.isFinite(v)) ? (input.focus as number[]) : LENS_BLUR_DEFAULT.focus;
  const q = (v: number) => Math.round(Math.min(100, Math.max(0, v)) * 2) / 2;
  const [a, b] = [q(f[0]!), q(f[1]!)];
  return { amount, focus: [Math.min(a, b), Math.max(a, b)], bokeh: input.bokeh === 'hexagon' ? 'hexagon' : 'circle' };
}

export interface PendingSave {
  recipeHash: string;
  checksum?: string;
  startedAt: string;
}

export interface Recipe {
  schema: typeof RECIPE_SCHEMA;
  /** immich-raw edit version that wrote it (RECIPE_VERSION); older ones are migrated on load. */
  version: number;
  app: string;
  decoder?: { name: string; version: string; demosaic: string };
  profile: ProfileId;
  /** Profile Amount in % (0..200): how strongly a look-based profile applies. */
  profileAmount: number;
  /** A creative LUT on top of the profile; absent when none (older recipes hash as before). */
  lut?: CreativeLut;
  /** Lens Blur; absent when off. */
  lensBlur?: LensBlur;
  /** Spot removal (heal and clone), in order; absent when none. */
  spots?: Spot[];
  wb: WhiteBalance;
  basic: BasicParams;
  toneCurve: ToneCurveParams;
  colorMixer: ColorMixerParams;
  bwMix: BwMixParams;
  colorGrading: ColorGradingParams;
  detail: DetailParams;
  effects: EffectsParams;
  calibration: CalibrationParams;
  lens: LensParams;
  transform: TransformParams;
  crop: CropParams;
  masks: Mask[];
  render?: RenderRef;
  pending?: PendingSave;
}

export const APP_ID = 'immich-raw@0.1.0';

export function defaultRecipe(): Recipe {
  const r = {
    schema: RECIPE_SCHEMA,
    version: RECIPE_VERSION,
    app: APP_ID,
    profile: 'color',
    wb: { mode: 'asShot', temp: PARAMS.temp.default, tint: PARAMS.tint.default },
    basic: {},
    toneCurve: {
      parametric: {},
      point: { master: [...LINEAR_CURVE], red: [...LINEAR_CURVE], green: [...LINEAR_CURVE], blue: [...LINEAR_CURVE] },
    },
    detail: {},
    effects: { vignetteStyle: 'highlight' },
    lens: { profile: true, lensId: '', removeCA: true, shading: true },
    transform: { constrain: false },
    crop: { cx: 0.5, cy: 0.5, w: 1, h: 1, angle: 0, rotate90: 0, aspect: 'original', portrait: false },
    masks: [],
  } as unknown as Recipe;
  for (const spec of ALL_PARAMS) {
    if (getPath(r, spec.path) === undefined) setPath(r, spec.path, spec.default);
  }
  return r;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Guided Upright from stored JSON; undefined when there are no usable guides. */
export function normalizeUpright(input: unknown): UprightParams | undefined {
  if (!isObject(input) || !Array.isArray(input.guides)) return undefined;
  const q = (v: number) => Math.round(Math.min(3, Math.max(-2, v)) * 1e5) / 1e5;
  const guides: [number, number, number, number][] = [];
  for (const g of input.guides) {
    if (guides.length >= MAX_UPRIGHT_GUIDES) break;
    if (!Array.isArray(g) || g.length !== 4 || !g.every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
    const [x0, y0, x1, y1] = (g as number[]).map(q) as [number, number, number, number];
    // A guide needs a direction.
    if (Math.hypot(x1 - x0, y1 - y0) < 1e-3) continue;
    guides.push([x0, y0, x1, y1]);
  }
  if (!guides.length) return undefined;
  const f = input.focal35;
  const focal35 = typeof f === 'number' && Number.isFinite(f) ? Math.round(Math.min(800, Math.max(8, f)) * 10) / 10 : 35;
  return { guides, focal35 };
}

/**
 * Turns anything (stored JSON, an older schema, a hand-edited value) into a valid Recipe:
 * unknown fields are dropped, missing ones get defaults, numbers are clamped.
 */
export function normalizeRecipe(input: unknown): Recipe {
  const src = isObject(input) ? migrate(input) : {};
  const r = defaultRecipe();

  for (const spec of ALL_PARAMS) {
    const v = getPath(src, spec.path);
    if (typeof v === 'number') setPath(r, spec.path, clampParam(spec, v));
  }

  r.profile = profileIdOf(src.profile) ?? r.profile;
  const lut = normalizeCreativeLut(src.lut);
  if (lut) r.lut = lut;
  const blur = normalizeLensBlur(src.lensBlur);
  if (blur) r.lensBlur = blur;
  const spots = normalizeSpots(src.spots);
  if (spots) r.spots = spots;
  const wb = isObject(src.wb) ? src.wb : {};
  if (wb.mode === 'custom' || wb.mode === 'asShot') r.wb.mode = wb.mode;

  const lens = isObject(src.lens) ? src.lens : {};
  if (isObject(src.lens)) {
    r.lens.profile = lens.profile === true;
    r.lens.removeCA = lens.removeCA === true;
    if (lens.shading !== true) delete r.lens.shading;
  } else if (typeof src.schema === 'number') {
    // Saved before lens corrections existed: keep rendering it the way it was saved.
    r.lens.profile = false;
    r.lens.removeCA = false;
    delete r.lens.shading;
  }
  r.lens.lensId = typeof lens.lensId === 'string' ? lens.lensId.slice(0, 200) : '';

  const effects = isObject(src.effects) ? src.effects : {};
  if (VIGNETTE_STYLES.some((s) => s.id === effects.vignetteStyle)) r.effects.vignetteStyle = effects.vignetteStyle as VignetteStyle;

  r.transform.constrain = isObject(src.transform) && src.transform.constrain === true;
  const upright = normalizeUpright(isObject(src.transform) ? src.transform.upright : undefined);
  if (upright) r.transform.upright = upright;
  r.masks = normalizeMasks(src.masks);

  const crop = isObject(src.crop) ? src.crop : {};
  const frac = (v: unknown, def: number, min = 0, max = 1) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  r.crop.w = frac(crop.w, 1, 0.01);
  r.crop.h = frac(crop.h, 1, 0.01);
  r.crop.cx = frac(crop.cx, 0.5);
  r.crop.cy = frac(crop.cy, 0.5);
  if (crop.rotate90 === 1 || crop.rotate90 === 2 || crop.rotate90 === 3) r.crop.rotate90 = crop.rotate90;
  if (typeof crop.aspect === 'string' && (ASPECTS as readonly string[]).includes(crop.aspect)) r.crop.aspect = crop.aspect as AspectId;
  const sides = customAspectSides(crop.aspect);
  if (sides) r.crop.aspect = customAspect(...sides)!;
  r.crop.portrait = crop.portrait === true;

  const point = isObject(src.toneCurve) && isObject(src.toneCurve.point) ? src.toneCurve.point : {};
  for (const ch of CURVE_CHANNELS) r.toneCurve.point[ch] = normalizeCurve(point[ch]);
  if (isObject(src.toneCurve) && typeof src.toneCurve.refineSaturation === 'number') r.toneCurve.refineSaturation = src.toneCurve.refineSaturation;
  tidyToneCurve(r.toneCurve);

  if (isObject(src.decoder)) {
    const d = src.decoder;
    r.decoder = { name: String(d.name ?? ''), version: String(d.version ?? ''), demosaic: String(d.demosaic ?? '') };
  }
  if (isObject(src.render) && typeof src.render.assetId === 'string') {
    r.render = {
      assetId: src.render.assetId,
      recipeHash: String(src.render.recipeHash ?? ''),
      checksum: String(src.render.checksum ?? ''),
      renderedAt: String(src.render.renderedAt ?? ''),
    };
  }
  if (isObject(src.pending) && typeof src.pending.recipeHash === 'string') {
    r.pending = {
      recipeHash: src.pending.recipeHash,
      checksum: typeof src.pending.checksum === 'string' ? src.pending.checksum : undefined,
      startedAt: String(src.pending.startedAt ?? ''),
    };
  }
  return r;
}

/**
 * Valid point curve: numbers clamped to 0..255, sorted by input, inputs unique,
 * at least two points. Anything unusable becomes the linear curve.
 */
export function normalizeCurve(input: unknown): CurvePoint[] {
  if (!Array.isArray(input)) return LINEAR_CURVE.map((p) => [...p] as CurvePoint);
  const pts: CurvePoint[] = [];
  for (const item of input) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const [x, y] = item.map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    pts.push([Math.min(255, Math.max(0, x!)), Math.min(255, Math.max(0, y!))]);
  }
  pts.sort((a, b) => a[0] - b[0]);
  const unique = pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1]![0]);
  return unique.length >= 2 ? unique : LINEAR_CURVE.map((p) => [...p] as CurvePoint);
}

export function isLinearCurve(points: CurvePoint[]): boolean {
  return points.every(([x, y]) => x === y) && points.length >= 2;
}

/**
 * The edit version a stored recipe was saved with: its `version`, or 1 for recipes saved before
 * the field existed. Anything unusable counts as 1 too.
 */
export function recipeVersionOf(input: unknown): number {
  const v = isObject(input) ? input.version : undefined;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1;
}

/** True when the stored recipe was saved by a newer immich-raw than this one (it can't be migrated down). */
export function isNewerRecipe(input: unknown): boolean {
  return recipeVersionOf(input) > RECIPE_VERSION;
}

/**
 * Brings a stored recipe up to RECIPE_VERSION by running every migration step from its version
 * on. A recipe from a newer version is taken as it is (unknown fields get dropped later).
 */
export function migrateRecipe(src: StoredRecipe): StoredRecipe {
  let out = src;
  for (let v = recipeVersionOf(src); v < RECIPE_VERSION; v++) {
    const step = RECIPE_MIGRATIONS[v];
    if (!step) throw new Error(`No recipe migration from version ${v} to ${v + 1}`);
    out = step(structuredClone(out));
  }
  return out;
}

function migrate(src: StoredRecipe): StoredRecipe {
  return migrateRecipe(src);
}

/**
 * The parts of the recipe that change the rendered pixels. `version` is left out: a migrated
 * recipe renders the same, so its hash (and an existing render) stays valid.
 */
export function renderRelevant(r: Recipe): Omit<Recipe, 'render' | 'pending' | 'app' | 'version'> {
  const { render: _render, pending: _pending, app: _app, version: _version, ...rest } = r;
  return rest;
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 (hex) of the render-relevant recipe; equal hashes mean identical renders. */
export async function recipeHash(r: Recipe): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(renderRelevant(r)));
  // WebCrypto exists only on secure pages (HTTPS, localhost); on plain HTTP the JS SHA-256
  // gives the same hash.
  const digest = globalThis.crypto?.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)) : sha256(bytes);
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function cloneRecipe(r: Recipe): Recipe {
  return structuredClone(r);
}

/** True when the recipe renders the same as a fresh default (ignoring as-shot temp/tint). */
export function isDefaultRecipe(r: Recipe): boolean {
  const a = renderRelevant(r);
  const b = renderRelevant(defaultRecipe());
  if (a.wb.mode === 'asShot') {
    a.wb = b.wb;
  }
  delete (a as { decoder?: unknown }).decoder;
  return canonicalJson(a) === canonicalJson(b);
}
