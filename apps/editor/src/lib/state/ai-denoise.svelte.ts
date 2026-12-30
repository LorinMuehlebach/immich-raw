// AI Denoise for the open photo, for the Detail panel: the status as reactive state, everything
// else in DenoiseControl (denoise-control.ts).
import type { LinearImage, PhotoSession } from '@immich-raw/decoder';
import { denoisePhoto, readDenoised } from '../ai-denoise-run.ts';
import { DenoiseControl, type DenoiseStatus } from './denoise-control.ts';

export type { DenoiseStatus } from './denoise-control.ts';

export class AiDenoise {
  status = $state<DenoiseStatus>({ state: 'off' });
  private control: DenoiseControl;

  constructor(host: { photo(): { key: string; session: PhotoSession } | null; requestRender(): void }) {
    this.control = new DenoiseControl({
      photo: host.photo,
      requestRender: host.requestRender,
      status: (s) => (this.status = s),
      readKept: readDenoised,
      denoise: denoisePhoto,
    });
  }

  reset(): void {
    this.control.reset();
  }

  sources(amount: number, half: LinearImage, full: LinearImage | null): { half: LinearImage; full: LinearImage | null } {
    return this.control.sources(amount, half, full);
  }

  compute(): Promise<void> {
    return this.control.compute();
  }

  cancel(): void {
    this.control.cancel();
  }

  forExport(amount: number, full: LinearImage): Promise<{ full: LinearImage; half: LinearImage } | null> {
    return this.control.forExport(amount, full);
  }
}
