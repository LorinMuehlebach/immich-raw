// Remove (AI) spots: asks the inpainting model for what is likely behind each one and hands the
// result to the renderer. Fills are kept by where the spot is (spotFillKey), so undo, redo and
// changing feather or opacity don't run the model again. Kept in memory for the open photo only.
import { fillFromResult, type Renderer } from '@immich-raw/pipeline';
import type { Recipe, Spot } from '@immich-raw/recipe';
import { aiClient, aiConsent } from '../ai.svelte.ts';

export type FillState = 'working' | 'failed';

/** Runs Remove spots' fills for one renderer: the editor's, or the album export's. */
export async function prepareSpotFills(renderer: Renderer, recipe: Recipe): Promise<void> {
  for (const s of removeSpots(recipe)) {
    const key = renderer.spotFillKey(s, recipe);
    if (renderer.hasSpotFill(key)) continue;
    await runFill(renderer, s, recipe, key);
  }
}

function removeSpots(recipe: Recipe): Spot[] {
  return (recipe.spots ?? []).filter((s) => s.mode === 'remove');
}

async function runFill(renderer: Renderer, s: Spot, recipe: Recipe, key: string): Promise<void> {
  const req = renderer.spotFillRequest(s, recipe);
  if (!req) return;
  await aiConsent.permitModels(['inpaint']);
  const out = await aiClient.inpaint({ width: req.w, height: req.h, data: req.rgba }, req.mask);
  renderer.setSpotFill(key, fillFromResult(req, out.data));
}

export class SpotFills {
  /** Per spot id: whether its fill is being made, or why it couldn't be. */
  status = $state<Record<string, { state: FillState; message?: string }>>({});

  private jobs = new Map<string, Promise<void>>();
  private failed = new Map<string, string>();
  private seq = 0;

  constructor(private host: { renderer(): Renderer | null; requestRender(): void }) {}

  /** A new photo was opened (the renderer dropped its fills with the old photo). */
  reset(): void {
    this.seq++;
    this.jobs.clear();
    this.failed.clear();
    this.status = {};
  }

  get working(): boolean {
    return this.jobs.size > 0;
  }

  /** Starts the fills `recipe` still needs; called before each render. */
  sync(recipe: Recipe): void {
    const r = this.host.renderer();
    if (!r) return;
    const spots = removeSpots(recipe);
    const keys = new Set(spots.map((s) => r.spotFillKey(s, recipe)));
    r.keepSpotFills(keys);
    const status: Record<string, { state: FillState; message?: string }> = {};
    for (const s of spots) {
      const key = r.spotFillKey(s, recipe);
      if (r.hasSpotFill(key)) continue;
      const error = this.failed.get(key);
      if (error) {
        status[s.id] = { state: 'failed', message: error };
        continue;
      }
      status[s.id] = { state: 'working' };
      if (this.jobs.has(key)) continue;
      const seq = this.seq;
      const job = runFill(r, s, recipe, key)
        .catch((e: unknown) => {
          if (seq === this.seq) this.failed.set(key, e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (seq !== this.seq) return;
          this.jobs.delete(key);
          this.host.requestRender();
        });
      this.jobs.set(key, job);
    }
    if (JSON.stringify(status) !== JSON.stringify(this.status)) this.status = status;
  }

  /** Tries the failed fills again (and asks again about the download). */
  retry(): void {
    aiConsent.again();
    this.failed.clear();
    this.host.requestRender();
  }

  /** Waits until every Remove spot of `recipe` has its fill (before saving or exporting). */
  async ready(recipe: Recipe): Promise<void> {
    for (;;) {
      this.sync(recipe);
      const bad = Object.values(this.status).find((s) => s.state === 'failed');
      if (bad) throw new Error(`Remove (AI): ${bad.message}`);
      if (!this.jobs.size) return;
      await Promise.allSettled([...this.jobs.values()]);
    }
  }
}
