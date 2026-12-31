// AI Denoise for the open photo, for the Detail panel: the status as reactive state, everything
// else in DenoiseControl (denoise-control.ts). Also the preview of a detail (Editor.denoisePreview):
// the model on a small part of the photo only, before computing the whole photo.
import type { LinearImage, PhotoSession } from '@immich-raw/decoder';
import { denoisePhoto, readDenoised } from '../ai-denoise-run.ts';
import { DenoiseControl, type DenoiseStatus } from './denoise-control.ts';

export type { DenoiseStatus } from './denoise-control.ts';

export interface DenoisePreview {
  /** The square as rendered without AI Denoise, and with `amount` % of it. */
  before: ImageData;
  after: ImageData;
  amount: number;
}

/** The part of the decode under the preview square, as it is and denoised by the model. */
export interface DenoisedCrop {
  x: number;
  y: number;
  w: number;
  h: number;
  orig: Uint16Array;
  den: Uint16Array;
}

/** The preview's model run for one part of one decode (kept while the square stays there). */
export interface PreviewCrop {
  key: string;
  full: LinearImage;
  result: Promise<DenoisedCrop>;
  cancel(): void;
}

export class AiDenoise {
  status = $state<DenoiseStatus>({ state: 'off' });
  /** Centre of the preview square (frame coordinates 0..1). */
  patch = $state<[number, number]>([0.5, 0.5]);
  preview = $state<DenoisePreview | null>(null);
  previewStatus = $state<string | null>(null);
  previewError = $state<string | null>(null);
  previewCrop: PreviewCrop | null = null;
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
    this.clearPreview();
  }

  clearPreview(): void {
    this.previewCrop?.cancel();
    this.preview = null;
    this.previewStatus = null;
    this.previewError = null;
    this.previewCrop = null;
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
