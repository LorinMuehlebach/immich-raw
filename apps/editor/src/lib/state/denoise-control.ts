// AI Denoise for the open photo: finds its denoised decode (kept in this browser, or computed on
// request), and gives the renderer the decode with the edit's Amount of it. It works on the photo
// as decoded, before every edit, so no edit ever makes it out of date. The model never runs on its
// own: turning AI Denoise on starts it, and a photo whose result isn't in this browser (another
// browser, or pushed out of the cache) shows without it until Compute is pressed. Reading a kept
// result does happen on its own (it needs the full-resolution decode, which then loads).
import type { Progress } from '@immich-raw/ai';
import type { LinearImage, PhotoSession } from '@immich-raw/decoder';
import { denoiseKey, denoisedSources } from '../ai-denoise.ts';

export type DenoiseStatus =
  /** AI Denoise is off. */
  | { state: 'off' }
  /** Loading the full-resolution decode and looking for a kept result. */
  | { state: 'looking' }
  /** On, but not computed for this photo in this browser: it shows without it. */
  | { state: 'missing' }
  | { state: 'working'; label: string; done: number; total: number }
  | { state: 'ready' }
  | { state: 'failed'; message: string };

export interface DenoiseRun {
  promise: Promise<Uint16Array>;
  cancel(): void;
}

export interface DenoiseHost {
  /** The open photo: its key and decoding session. */
  photo(): { key: string; session: Pick<PhotoSession, 'full' | 'decoder' | 'meta'> } | null;
  requestRender(): void;
  /** Where the status goes (the panel shows it). */
  status(s: DenoiseStatus): void;
  /** A kept denoised photo of this size, or null. */
  readKept(key: string, width: number, height: number): Promise<Uint16Array | null>;
  /** Computes (or reads the kept) denoised photo in the worker. */
  denoise(key: string, full: LinearImage, rgbCam: readonly (readonly number[])[], onProgress: (p: Progress) => void): DenoiseRun;
}

type Photo = NonNullable<ReturnType<DenoiseHost['photo']>>;

export const CANCELLED = 'Cancelled.';

export class DenoiseControl {
  private shown: DenoiseStatus = { state: 'off' };
  /** The photo the state below belongs to. */
  private key: string | null = null;
  /** The denoised full-size decode. */
  private result: { full: LinearImage; data: Uint16Array } | null = null;
  /** The last mix handed out (by Amount). */
  private mix: { amount: number; full: LinearImage; half: LinearImage } | null = null;
  /** The computation going on (Compute, or an export waiting for it), and its model run once started. */
  private job: { promise: Promise<void>; run: DenoiseRun | null; stopped: boolean } | null = null;
  private looked = false;

  constructor(private host: DenoiseHost) {}

  get status(): DenoiseStatus {
    return this.shown;
  }

  private set(status: DenoiseStatus): void {
    if (JSON.stringify(status) === JSON.stringify(this.shown)) return;
    this.shown = status;
    this.host.status(status);
  }

  /** A new photo was opened (or the open one closed). */
  reset(): void {
    if (this.job) {
      this.job.stopped = true;
      this.job.run?.cancel();
    }
    this.job = null;
    this.key = null;
    this.result = null;
    this.mix = null;
    this.looked = false;
    this.set({ state: 'off' });
  }

  /** The open photo; state of a photo left before is dropped. */
  private current(): Photo | null {
    const p = this.host.photo();
    if (!p) return null;
    if (p.key !== this.key) {
      this.reset();
      this.key = p.key;
    }
    return p;
  }

  private keyFor(photo: Photo, full: LinearImage): string {
    return denoiseKey(photo.key, photo.session.decoder, full.width, full.height);
  }

  /**
   * The pixels to render with AI Denoise at `amount` (0..100): the decode's own (`half`, `full`)
   * while it is off or not there, else the mix. Called before every render; with AI Denoise on it
   * looks for a kept result once.
   */
  sources(amount: number, half: LinearImage, full: LinearImage | null): { half: LinearImage; full: LinearImage | null } {
    const photo = this.current();
    if (!photo || amount <= 0) {
      if (!this.job && this.shown.state !== 'failed') this.set({ state: 'off' });
      return { half, full };
    }
    if (!this.result) {
      if (this.shown.state === 'off') this.look(photo);
      return { half, full };
    }
    this.set({ state: 'ready' });
    if (this.mix?.amount !== amount) this.mix = { amount, ...denoisedSources(this.result.full, this.result.data, amount) };
    return { half: this.mix.half, full: this.mix.full };
  }

  /** Loads the full decode and reads a kept result (once per photo); without one, it needs computing. */
  private look(photo: Photo): void {
    if (this.looked) {
      this.set({ state: 'missing' });
      return;
    }
    this.looked = true;
    this.set({ state: 'looking' });
    void (async () => {
      const full = await photo.session.full().catch(() => null);
      const data = full && (await this.host.readKept(this.keyFor(photo, full), full.width, full.height));
      if (this.key !== photo.key || this.result) return;
      if (full && data) {
        this.result = { full, data };
        this.set({ state: 'ready' });
        this.host.requestRender();
      } else if (this.shown.state === 'looking') this.set({ state: 'missing' });
    })();
  }

  /** Computes (or reads the kept) denoised photo: AI Denoise turned on, or Compute pressed. */
  compute(): Promise<void> {
    const photo = this.current();
    if (!photo || this.result) return Promise.resolve();
    if (this.job) return this.job.promise;
    const job: NonNullable<DenoiseControl['job']> = { promise: Promise.resolve(), run: null, stopped: false };
    job.promise = this.computeFor(photo, job).finally(() => {
      if (this.job === job) this.job = null;
    });
    this.job = job;
    return job.promise;
  }

  private async computeFor(photo: Photo, job: NonNullable<DenoiseControl['job']>): Promise<void> {
    this.set({ state: 'working', label: 'Loading full resolution', done: 0, total: 0 });
    try {
      const full = await photo.session.full();
      if (job.stopped) return;
      job.run = this.host.denoise(this.keyFor(photo, full), full, photo.session.meta.rgbCam, (p) => {
        if (job.stopped) return;
        if (p.kind === 'work') this.set({ state: 'working', label: p.label, done: p.done, total: p.total });
        else if (p.kind === 'download') this.set({ state: 'working', label: `Downloading the ${p.label}`, done: p.loaded, total: p.total });
        else this.set({ state: 'working', label: p.label, done: 0, total: 0 });
      });
      this.set({ state: 'working', label: 'AI Denoise', done: 0, total: 0 });
      const data = await job.run.promise;
      if (job.stopped) return;
      this.result = { full, data };
      this.mix = null;
      this.set({ state: 'ready' });
      this.host.requestRender();
    } catch (e) {
      if (job.stopped) return;
      const message = e instanceof Error ? e.message : String(e);
      this.set(message === CANCELLED ? { state: 'missing' } : { state: 'failed', message });
    }
  }

  /** Stops the computation going on (also while the full decode loads); the photo shows without AI Denoise. */
  cancel(): void {
    const job = this.job;
    if (!job) return;
    job.stopped = true;
    job.run?.cancel();
    this.job = null;
    this.set({ state: 'missing' });
  }

  /**
   * The decode with AI Denoise at `amount` for an export (full size, and the half the preview
   * source must be): computed now, with progress, if this browser doesn't have it yet. Null at 0.
   */
  async forExport(amount: number, full: LinearImage): Promise<{ full: LinearImage; half: LinearImage } | null> {
    if (amount <= 0) return null;
    if (!this.result) await this.compute();
    if (!this.result) throw new Error(this.shown.state === 'failed' ? `AI Denoise: ${this.shown.message}` : 'AI Denoise was stopped.');
    const s = this.sources(amount, full, full);
    return { full: s.full ?? full, half: s.half };
  }
}
