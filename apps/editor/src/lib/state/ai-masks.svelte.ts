// The open photo's AI masks: computes the map of every AI component in the background, hands
// finished maps to the renderer, and tells the Masking panel how each one is doing. Maps are
// kept by what they select, so undo, redo and switching masks don't recompute anything, and
// finished maps are kept in the browser (mask-store.ts), so a photo opened again has its AI masks
// in its first frame (preload).
import { DEPTH_MAP_SPEC, specKey, type AiSpec, type PersonInfo, type Progress } from '@immich-raw/ai';
import { lensBlurOn, type AiMaskMap, type Renderer } from '@immich-raw/pipeline';
import { AI_TARGET_LABELS, aiComponents, type AiComponent, type Recipe } from '@immich-raw/recipe';
import { aiClient, aiConsent, analysisImage, componentSpec, photoFrame, rasterOut, type AiFrame, type AiPhoto } from '../ai.svelte.ts';
import { keepMask, maskKey, readMask } from '../mask-store.ts';

export type AiState = 'working' | 'ready' | 'empty' | 'failed';

export interface AiStatus {
  state: AiState;
  message?: string;
}

interface Raster extends AiMaskMap {
  empty: boolean;
}

/** The open photo's analysis image: where it lies, and the image once rendered (only to compute a map). */
interface PhotoState extends AiFrame {
  image: ImageData | null;
}

/** How long opening a photo waits for its kept maps (they normally take a few tens of ms). */
const PRELOAD_MS = 400;

/** Maps kept per photo (by what they select). */
const KEEP = 32;

const NOT_FOUND: Partial<Record<AiComponent['target'], string>> = {
  subject: 'No subject found.',
  background: 'No background found.',
  sky: 'No sky found.',
  people: 'No people found.',
  landscape: 'Nothing of this kind found.',
  object: 'No object found there.',
  depth: 'Nothing at these depths.',
};

export class AiMasks {
  /** Per component id. */
  status = $state<Record<string, AiStatus>>({});
  /** What the worker is doing (downloading a model, finding the sky…); null when idle. */
  progress = $state<Progress | null>(null);
  /** People found in the photo (for the People picker); null until asked for. */
  people = $state<PersonInfo[] | null>(null);
  peopleError = $state<string | null>(null);

  private photo: PhotoState | null = null;
  /** Reads of kept maps under way, by photo and spec key. */
  private reads = new Map<string, Promise<unknown>>();
  private rasters = new Map<string, Raster>();
  /** Maps being read or computed, by photo and spec key (jobKey). */
  private jobs = new Map<string, Promise<void>>();
  private failed = new Map<string, string>();
  /** What the renderer was last given (component id and map version). */
  private bound = '';
  private seq = 0;

  constructor(private host: { renderer(): Renderer | null; photoKey(): string | null; requestRender(): void }) {
    aiClient.onProgress = (p) => (this.progress = p);
  }

  /** A new photo was opened. */
  reset(): void {
    this.photo = null;
    this.rasters.clear();
    this.failed.clear();
    this.bound = '';
    this.status = {};
    this.depth = null;
    this.people = null;
    this.peopleError = null;
  }

  /** Where the open photo's analysis image lies (nothing rendered). */
  private frame(): PhotoState | null {
    const r = this.host.renderer();
    const key = this.host.photoKey();
    if (!r || !key) return null;
    if (!this.photo || !this.photo.key.startsWith(`${key}:`)) {
      this.photo = { ...photoFrame(r, key), image: null };
      this.rasters.clear();
      this.failed.clear();
    }
    return this.photo;
  }

  /** The analysis image of the open photo (rendered on first use), in the worker. */
  current(): AiPhoto | null {
    const photo = this.frame();
    const r = this.host.renderer();
    return photo && r ? this.withImage(photo, r) : null;
  }

  private withImage(photo: PhotoState, r: Renderer): AiPhoto {
    photo.image ??= analysisImage(r);
    if (!aiClient.hasPhoto(photo.key)) aiClient.setPhoto(photo.key, photo.image);
    return photo as AiPhoto;
  }

  /**
   * Gets the kept maps of `recipe` (and Lens Blur's depth map) ready for the first render of a
   * photo just opened; maps not kept start computing. Waits PRELOAD_MS at most.
   */
  async preload(recipe: Recipe): Promise<void> {
    this.sync(recipe);
    const prefix = this.photo ? `${this.photo.key}|` : '';
    const reads = [...this.reads].filter(([k]) => k.startsWith(prefix)).map(([, p]) => p);
    if (!reads.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.allSettled(reads), new Promise((resolve) => (timer = setTimeout(resolve, PRELOAD_MS)))]);
    clearTimeout(timer);
  }

  /** The open photo's maps being read or computed. */
  private photoJobs(): Promise<void>[] {
    const prefix = this.photo ? `${this.photo.key}|` : null;
    return prefix ? [...this.jobs].filter(([k]) => k.startsWith(prefix)).map(([, p]) => p) : [];
  }

  /** Lens Blur's depth map: null while Lens Blur is off. */
  depth = $state<AiStatus | null>(null);

  /** Lens Blur: binds the photo's depth map, or starts finding it. */
  private syncDepth(recipe: Recipe, r: Renderer): void {
    if (!lensBlurOn(recipe)) {
      if (this.depth) this.depth = null;
      return;
    }
    const photo = this.frame();
    if (!photo) return;
    const key = specKey(DEPTH_MAP_SPEC);
    const raster = this.rasters.get(key);
    let status: AiStatus;
    if (raster) {
      r.setDepthMap(raster);
      status = { state: 'ready' };
    } else if (this.failed.has(key)) {
      status = { state: 'failed', message: this.failed.get(key)! };
    } else {
      status = { state: 'working' };
      this.start(key, DEPTH_MAP_SPEC, photo, r);
    }
    if (JSON.stringify(status) !== JSON.stringify($state.snapshot(this.depth))) this.depth = status;
  }

  /** Called before every render: binds the ready maps and starts the missing ones. */
  sync(recipe: Recipe): void {
    const r = this.host.renderer();
    if (!r) return;
    this.syncDepth(recipe, r);
    const comps = aiComponents(recipe.masks);
    if (!comps.length) {
      if (this.bound) r.setAiMasks(new Map());
      this.bound = '';
      if (Object.keys(this.status).length) this.status = {};
      return;
    }
    const photo = this.frame();
    if (!photo) return;
    const maps = new Map<string, AiMaskMap>();
    const status: Record<string, AiStatus> = {};
    for (const c of comps) {
      const spec = componentSpec(c, photo, r, recipe);
      const key = specKey(spec);
      const raster = this.rasters.get(key);
      if (raster) {
        // Touch: most recently used last.
        this.rasters.delete(key);
        this.rasters.set(key, raster);
        maps.set(c.id, raster);
        status[c.id] = raster.empty ? { state: 'empty', message: NOT_FOUND[c.target] } : { state: 'ready' };
        continue;
      }
      const error = this.failed.get(key);
      if (error) {
        status[c.id] = { state: 'failed', message: error };
        continue;
      }
      status[c.id] = { state: 'working' };
      this.start(key, spec, photo, r);
    }
    const bound = [...maps].map(([id, m]) => `${id}:${m.version}`).join('|');
    if (bound !== this.bound) {
      r.setAiMasks(maps);
      this.bound = bound;
    }
    if (JSON.stringify(status) !== JSON.stringify($state.snapshot(this.status))) this.status = status;
  }

  private start(key: string, spec: AiSpec, photo: PhotoState, renderer: Renderer): void {
    // Per photo: a map still computing for the photo left doesn't hold up this one's.
    const jobKey = `${photo.key}|${key}`;
    if (this.jobs.has(jobKey)) return;
    const out = rasterOut(photo);
    const kept = maskKey(photo.key, spec, out);
    const read = readMask(kept);
    this.reads.set(jobKey, read);
    const job = (async () => {
      let res = await read;
      this.reads.delete(jobKey);
      if (!res) {
        await aiConsent.permit(spec);
        if (this.photo !== photo || this.host.renderer() !== renderer) return;
        const image = this.withImage(photo, renderer);
        res = await aiClient.raster(image.key, spec, out);
        // Kept even when another photo is open by now: it is ready for the next visit.
        void keepMask(kept, res);
      }
      if (this.photo !== photo || this.host.renderer() !== renderer) return;
      this.rasters.set(key, { width: res.width, height: res.height, data: res.data, version: `${++this.seq}`, empty: res.empty });
      while (this.rasters.size > KEEP) this.rasters.delete(this.rasters.keys().next().value!);
    })()
      .catch((e: unknown) => {
        if (this.photo === photo) this.failed.set(key, e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        this.reads.delete(jobKey);
        this.jobs.delete(jobKey);
        if (!this.jobs.size) this.progress = null;
        // A photo left meanwhile: nothing changes on screen.
        if (this.photo === photo) this.host.requestRender();
      });
    this.jobs.set(jobKey, job);
  }

  /** Tries the failed maps again (and asks again about downloads). */
  retry(): void {
    aiConsent.again();
    this.failed.clear();
    this.host.requestRender();
  }

  /** Waits until every AI map of `recipe` is ready (before saving or exporting). */
  async ready(recipe: Recipe): Promise<void> {
    for (;;) {
      this.sync(recipe);
      const comps = aiComponents(recipe.masks);
      const bad = comps.find((c) => this.status[c.id]?.state === 'failed');
      if (bad) throw new Error(`${AI_TARGET_LABELS[bad.target]} mask: ${this.status[bad.id]!.message}`);
      if (this.depth?.state === 'failed') throw new Error(`Lens Blur: ${this.depth.message}`);
      const jobs = this.photoJobs();
      if (!jobs.length) return;
      await Promise.allSettled(jobs);
    }
  }

  /** Finds the people in the photo, for the People picker. */
  async findPeople(): Promise<void> {
    if (this.people) return;
    this.peopleError = null;
    try {
      const photo = this.current();
      if (!photo) return;
      await aiConsent.permit({ target: 'people' });
      const people = await aiClient.people(photo.key);
      if (this.photo === photo) this.people = people;
    } catch (e) {
      this.peopleError = e instanceof Error ? e.message : String(e);
    } finally {
      if (!this.jobs.size) this.progress = null;
    }
  }
}
