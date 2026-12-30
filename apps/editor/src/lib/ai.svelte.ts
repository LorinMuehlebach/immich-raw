// AI masks, editor side: the worker (shared by the editor and the album export), asking before
// models are downloaded, and turning a recipe's AI components into maps for the renderer.
import {
  AiClient,
  ANALYSIS_IMAGE_VERSION,
  DEPTH_MAP_SPEC,
  MODELS,
  analysisRecipe,
  applyAffine,
  invertAffine,
  modelsFor,
  specFor,
  type Affine,
  type AiSpec,
  type ModelId,
  type RasterResult,
} from '@immich-raw/ai';
import { lensBlurOn, type AiMaskMap, type Renderer } from '@immich-raw/pipeline';
import { aiComponents, type AiComponent, type Recipe } from '@immich-raw/recipe';
import { keepMask, maskKey, readMask } from './mask-store.ts';

const BASE = import.meta.env.BASE_URL;

export const aiClient = new AiClient({
  createWorker: () => new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' }),
  ortBase: `${BASE}ort/`,
  mediapipeBase: `${BASE}mediapipe/`,
  // AI Denoise's model ships with the editor (scripts/fetch-rawnind.mjs).
  modelBase: `${BASE}models/`,
});

/** Size of all models together (shown when asking). */
export const ALL_MODEL_BYTES = Object.values(MODELS).reduce((n, m) => n + m.bytes + (m.data?.bytes ?? 0), 0);
/** Longer side of an AI map (like a brush map). */
const RASTER_SIDE = 2048;
/** Longer side of the image the models look at. */
const ANALYSIS_SIDE = 2048;
const CONSENT_KEY = 'raw-editor.aiDownloads';
export const DECLINED = 'The AI models were not downloaded.';

/** Asks once before AI models are downloaded (the photo itself never leaves the browser). */
class AiConsent {
  /** Set while the question is shown: bytes to download now. */
  asking = $state<{ bytes: number } | null>(null);
  private waiting: ((ok: boolean) => void)[] = [];
  private allowed = (() => {
    try {
      return localStorage.getItem(CONSENT_KEY) === 'yes';
    } catch {
      return false;
    }
  })();
  private declined = false;

  /** Resolves when the models `spec` needs may be downloaded (or are there); throws if not. */
  permit(spec: Pick<AiSpec, 'target' | 'box'>): Promise<void> {
    return this.permitModels(modelsFor(spec));
  }

  /** Resolves when these models may be downloaded (or are there); throws if not. */
  async permitModels(models: ModelId[]): Promise<void> {
    if (this.allowed) return;
    const bytes = await aiClient.missingBytes(models);
    if (!bytes) return;
    if (this.declined) throw new Error(DECLINED);
    const ok = await new Promise<boolean>((resolve) => {
      this.waiting.push(resolve);
      this.asking = { bytes: Math.max(this.asking?.bytes ?? 0, bytes) };
    });
    if (!ok) throw new Error(DECLINED);
  }

  answer(ok: boolean): void {
    if (ok) {
      this.allowed = true;
      try {
        localStorage.setItem(CONSENT_KEY, 'yes');
      } catch {
        // Not remembered: asked again next time.
      }
    } else this.declined = true;
    this.asking = null;
    for (const w of this.waiting.splice(0)) w(ok);
  }

  /** After "Not now": allow asking again (the user clicked Retry). */
  again(): void {
    this.declined = false;
  }
}

export const aiConsent = new AiConsent();

/** Where the image the models look at lies in one photo (known without rendering it). */
export interface AiFrame {
  key: string;
  /** Analysis image (0..1) -> decoded image (0..1), and back. */
  tToS: Affine;
  sToT: Affine;
  /** Mask frame scale (see the renderer's maskFrame). */
  frame: [number, number];
}

/** The image the models look at for one photo, and how it maps to the decoded image. */
export interface AiPhoto extends AiFrame {
  image: ImageData;
}

/** Where the analysis image of the photo loaded in `renderer` lies. key: asset id and checksum. */
export function photoFrame(renderer: Renderer, key: string): AiFrame {
  // The frame renderSmall() draws the analysis image in.
  const tToS = renderer.frameFor(analysisRecipe(), 'edit').tToS as Affine;
  return { key: `${key}:a${ANALYSIS_IMAGE_VERSION}`, tToS, sToT: invertAffine(tToS), frame: renderer.maskFrame() };
}

/** Renders the analysis image for the photo loaded in `renderer` (a GPU readback of up to 2048 px). */
export function analysisImage(renderer: Renderer): ImageData {
  return renderer.renderSmall(analysisRecipe(), ANALYSIS_SIDE).image;
}

/** Renders the analysis image for the photo loaded in `renderer`. key: asset id and checksum. */
export function preparePhoto(renderer: Renderer, key: string): AiPhoto {
  const { image, tToS } = renderer.renderSmall(analysisRecipe(), ANALYSIS_SIDE);
  return { key: `${key}:a${ANALYSIS_IMAGE_VERSION}`, image, tToS: tToS as Affine, sToT: invertAffine(tToS as Affine), frame: renderer.maskFrame() };
}

/** What the worker computes for component `c` of `recipe` (its points go through the lens corrections). */
export function componentSpec(c: AiComponent, photo: AiFrame, renderer: Renderer, recipe: Recipe): AiSpec {
  return specFor(c, (mx, my) => {
    const s = renderer.maskToSource(mx, my, recipe);
    return applyAffine(photo.sToT, s[0], s[1]);
  });
}

/** Analysis image point (0..1) -> mask frame (close enough for picking a person). */
export function imageToMask(photo: AiFrame, at: [number, number]): { x: number; y: number } {
  const s = applyAffine(photo.tToS, at[0], at[1]);
  return { x: Math.round(s[0] * photo.frame[0] * 1e5) / 1e5, y: Math.round(s[1] * photo.frame[1] * 1e5) / 1e5 };
}

export function rasterOut(photo: AiFrame): { width: number; height: number; sToT: Affine } {
  return { width: Math.max(1, Math.round(photo.frame[0] * RASTER_SIDE)), height: Math.max(1, Math.round(photo.frame[1] * RASTER_SIDE)), sToT: photo.sToT };
}

/**
 * Computes every AI map of `recipe` for the photo in `renderer` and hands them to it
 * (the album export, which renders photos that aren't open). Maps kept from an earlier open are
 * used as they are (mask-store.ts).
 */
export async function prepareAiMasks(renderer: Renderer, key: string, recipe: Recipe): Promise<void> {
  const frame = photoFrame(renderer, key);
  let image: ImageData | null = null;
  const map = async (spec: AiSpec): Promise<RasterResult> => {
    const out = rasterOut(frame);
    const kept = maskKey(frame.key, spec, out);
    const hit = await readMask(kept);
    if (hit) return hit;
    await aiConsent.permit(spec);
    image ??= analysisImage(renderer);
    if (!aiClient.hasPhoto(frame.key)) aiClient.setPhoto(frame.key, image);
    const r = await aiClient.raster(frame.key, spec, out);
    void keepMask(kept, r);
    return r;
  };
  const maps = new Map<string, AiMaskMap>();
  for (const c of aiComponents(recipe.masks)) {
    const r = await map(componentSpec(c, frame, renderer, recipe));
    maps.set(c.id, { width: r.width, height: r.height, data: r.data, version: `${frame.key}:${c.id}` });
  }
  renderer.setAiMasks(maps);
  // Lens Blur: the photo's depth map.
  if (lensBlurOn(recipe)) {
    const r = await map(DEPTH_MAP_SPEC);
    renderer.setDepthMap({ width: r.width, height: r.height, data: r.data, version: `${frame.key}:depth` });
  }
}
