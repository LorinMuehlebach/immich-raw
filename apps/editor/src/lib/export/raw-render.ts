// Renders RAWs other than the open one (for batch exports) on a WebGL context of its own, so
// the photo on screen keeps its renderer. Several photos can download and decode at once (each
// decode runs in a worker of its own and needs up to ~2.4 GB at 61 MP); the GPU renders them one
// at a time. A JPEG, PNG, ... with a saved edit renders the same way (decoded by the browser).
import { RawSession, readFujiFilmSim, type PhotoSession } from '@immich-raw/decoder';
import { isRawFilename } from '@immich-raw/inject/raw';
import { estimateLateralCA } from '@immich-raw/lens';
import { Renderer, SRGB8, cameraInfo, type OutputColor, type Pixels } from '@immich-raw/pipeline';
import type { Recipe } from '@immich-raw/recipe';
import type { AssetResponseDto } from '@immich/sdk';
import { prepareAiMasks } from '../ai.svelte.ts';
import { denoisedSources, denoiseKey } from '../ai-denoise.ts';
import { denoisePhoto } from '../ai-denoise-run.ts';
import { prepareSpotFills } from '../state/spot-fills.svelte.ts';
import { fujiLooks } from '../fuji-looks.svelte.ts';
import { creativeLuts } from '../luts.svelte.ts';
import { photoDefaults } from '../photo-defaults.ts';
import { downloadOriginal } from '../immich/download.ts';
import { openImageSession, type PreviewFallback } from '../image-open.ts';
import { dngLensFor, lensQueryFor, loadLensDb, pickLensProfile } from '../lens-profile.ts';
import { oneAtATime } from './parallel.ts';

/** 'denoise': AI Denoise (kept from before, or computed now). 'queued': waiting for another photo to finish rendering. */
export type RawStep = 'download' | 'decode' | 'denoise' | 'queued' | 'render';

export class RawRenderer {
  private renderer: Renderer | null = null;
  private readonly gpu = oneAtATime();

  /**
   * The photo with `saved` applied at full resolution, as the editor would save it. Without a
   * saved edit it gets the photo's starting settings (a Fujifilm RAW its in-camera film look,
   * when the film looks are in this browser); a function makes the recipe from those. Rendered in
   * the colour space and bit depth `out`.
   * `onDecoder`: the decoder that read it, as a save records it in the recipe.
   * `onFallback`: called when a photo that isn't a RAW was rendered from Immich's JPEG of it, because
   * the original couldn't be decoded here (a HEIC on a device without HEVC, a TIFF, ...).
   */
  async render(
    asset: AssetResponseDto,
    saved: Recipe | null | ((defaults: Recipe) => Recipe),
    onStep: (step: RawStep, fraction?: number) => void,
    out: OutputColor = SRGB8,
    onDecoder?: (decoder: { name: string; version: string; demosaic: string }) => void,
    onFallback?: (fallback: PreviewFallback) => void,
  ): Promise<Pixels> {
    onStep('download', 0);
    const bytes = await downloadOriginal({ id: asset.id, checksum: asset.checksum }, (f) => onStep('download', f));
    onStep('decode');
    const isRaw = isRawFilename(asset.originalFileName);
    const sim = isRaw ? readFujiFilmSim(bytes) : null;
    let session: PhotoSession;
    if (isRaw) session = await RawSession.open(bytes);
    else {
      const opened = await openImageSession(asset, bytes);
      session = opened.session;
      if (opened.fromPreview) onFallback?.({ fileName: asset.originalFileName, width: session.meta.width, height: session.meta.height, ...(opened.heicFailure ? { heicFailure: opened.heicFailure } : {}) });
    }
    onDecoder?.({ name: session.decoder.name, version: session.decoder.version, demosaic: session.decoder.demosaic });
    const camera = cameraInfo(session.meta);
    // Never asks: the kept looks, or a download only if the user agreed to one before.
    const looks = await fujiLooks.quiet();
    const luts = await creativeLuts.load();
    const defaults = () => photoDefaults({ make: session.meta.make, sim, looksReady: !!looks, developed: !isRaw }).recipe;
    const recipe = typeof saved === 'function' ? saved(defaults()) : (saved ?? defaults());
    const dngLens = dngLensFor(asset.originalFileName, bytes, camera);
    const decoded = await session.full();
    session.close();
    // AI Denoise: the photo's kept result, or computed now (the same as the editor's).
    let full = decoded;
    // The preview source decides the photo's black and white point: with AI Denoise, its half too.
    let half = session.half;
    const amount = recipe.detail.aiDenoise;
    if (amount > 0) {
      onStep('denoise', 0);
      const key = denoiseKey(`${asset.id}:${asset.checksum}`, session.decoder, decoded.width, decoded.height);
      const den = await denoisePhoto(key, decoded, session.meta.rgbCam, (p) => p.kind === 'work' && onStep('denoise', p.done / p.total)).promise;
      ({ full, half } = denoisedSources(decoded, den, amount));
    }

    const query = lensQueryFor(session.meta, asset.exifInfo, camera);
    const { profile } = pickLensProfile(await loadLensDb(), query, dngLens, recipe.lens.lensId);
    const ca = recipe.lens.removeCA ? estimateLateralCA(decoded, { fullWidth: camera.fullWidth }).correction : null;
    onStep('queued');
    return this.gpu(async () => {
      const r = (this.renderer ??= new Renderer(document.createElement('canvas')));
      r.setSource(half, camera);
      r.setProfileLooks(looks ?? {});
      r.setCreativeLuts(luts);
      r.setLens({ profile, ca });
      onStep('render', 0);
      // AI masks are computed from this photo (the models run once per photo and are cached).
      await prepareAiMasks(r, `${asset.id}:${asset.checksum}`, recipe);
      await prepareSpotFills(r, recipe);
      return r.exportPixels(recipe, full, out, (done, total) => onStep('render', done / total));
    });
  }

  dispose(): void {
    this.renderer?.dispose();
    this.renderer = null;
  }
}
