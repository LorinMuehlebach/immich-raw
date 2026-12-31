// Editor state and actions. Components read the $state fields and call the methods;
// every change to the recipe goes through here so history and re-rendering stay in sync.
import {
  AssetFileType,
  deleteAssetMetadata,
  deleteAssets,
  downloadAssetFile,
  getAlbumInfo,
  getAssetInfo,
  getAssetMetadata,
  searchAssetFiles,
  updateAssetMetadata,
  updateStack,
  AssetTypeEnum,
  type AssetResponseDto,
  type UserAdminResponseDto,
} from '@immich/sdk';
import { RawSession, prewarmDecoder, readFujiCamera, readFujiFilmSim, startMeasure, type HeicFailure, type FujiFilmSim, type FujiSetting, type FujiTagValue, type LinearImage, type PhotoSession, type RawMeta } from '@immich-raw/decoder';
import { isRawFilename } from '@immich-raw/inject/raw';
import { estimateLateralCA, findCamera, lensDisplayName, searchLenses, type LensCorrection, type LensQuery, type LensfunDb } from '@immich-raw/lens';
import { dngLensFor, lensQueryFor, loadLensDb, pickLensProfile } from '../lens-profile.ts';
import { notRawExplanation, openImageSession, previewExplanation } from '../image-open.ts';
import { gridPath, isSafeReturnPath } from '@immich-raw/inject/routes';
import { crsToPatch, isLightroomSidecar, parseXmp, recipeToXmp } from '@immich-raw/xmp';
import {
  NO_LENS,
  Renderer,
  aspectRatioFor,
  AUTO_PARAM_SPECS,
  DEFAULT_AUTO_PARAMS,
  autoHdr,
  autoTone,
  bandWeights,
  normalizeAutoParams,
  autoWhiteBalance,
  cameraInfo,
  displayHue,
  cropToView,
  fitViewRect,
  isTransformActive,
  maxViewRect,
  quarterTurnsFromFlip,
  SCOPE_KINDS,
  SCOPE_SAMPLE_WIDTH,
  sampleSource,
  scopeOf,
  tempTintForNeutral,
  totalTurns,
  transformInverse,
  uprightMatrix,
  uprightSize,
  viewToCrop,
  withAspect,
  asImageData,
  cameraToRec2020,
  SRGB8,
  TONE_WINDOWS,
  type Affine,
  type AutoParams,
  type CameraInfo,
  type Histogram,
  type LensData,
  type MaskView,
  type OutputColor,
  type Pixels,
  type ProfileLooks,
  type ScopeData,
  type ScopeKind,
  type ViewRect,
} from '@immich-raw/pipeline';
import {
  APP_ID,
  BANDS,
  MAX_UPRIGHT_GUIDES,
  MAX_SPOTS,
  SPOT_MODE_LABELS,
  spotHasSource,
  SPOT_DEFAULTS,
  newSpot,
  normalizeSpot,
  type Spot,
  BAND_LABELS,
  BW_PARAMS,
  DEFAULT_GROUPS,
  GRADING_PARAMS,
  HISTORY_KEY,
  LUT_AMOUNT,
  LENS_BLUR_DEFAULT,
  PRESET_AMOUNT,
  blendRecipes,
  MIXER_PARAMS,
  PARAMS,
  WHEEL_LABELS,
  applyPatch,
  canonicalJson,
  clampParam,
  cloneRecipe,
  defaultRecipe,
  formatParam,
  getPath,
  normalizeRecipe,
  pickGroups,
  tidyToneCurve,
  CURVE_PRESETS,
  type CurvePresetName,
  recipeHash,
  setPath,
  type AspectId,
  type CropAspect,
  type CustomAspect,
  customAspect,
  customAspectSides,
  type CurveChannel,
  type CurvePoint,
  type GroupId,
  type MixerChannel,
  type ParamSpec,
  type ProfileId,
  profileInfo,
  type Recipe,
  type SettingsPatch,
  type Wheel,
  type WhiteBalance,
} from '@immich-raw/recipe';
import { apiUrl, authHeaders, getServerVersionInfo, getSession, initApi, serverVersionWarning, setApiKey } from '../immich/api.ts';
import { buildDng, LOSSY_QUALITY, type BuiltDng, type DngMode, type Verification } from '../dng/convert.ts';
import { hasDecoded, readDecoded, writeDecoded } from '../immich/decoded-cache.ts';
import { keepView, readView, type KeptView } from '../immich/view-cache.ts';
import { editStates } from '../immich/edit-state.ts';
import { DraftKeeper, canvasJpeg, thumbnailJpeg } from '../drafts/draft-keeper.ts';
import { draftKey, savedShows, withDraft, type Draft } from '../drafts/draft-store.ts';
import { drafts } from '../drafts/drafts.svelte.ts';
import { describeDraftsSaved, saveDraftPhoto, saveEach } from '../drafts/save-drafts.ts';
import { syncInto } from '../drafts/sync.ts';
import { RawRenderer } from '../export/raw-render.ts';
import { watchEmbeddedPreview } from '../immich/embedded-preview.ts';
import { draftSource, embeddedSource, isEditorLook, looks, previewSource, viewShows, viewSource, type LookHint } from '../immich/looks.ts';
import { downloadOriginal, hasOriginal, type DownloadProgress } from '../immich/download.ts';
import { pinPhoto, unpinPhotos } from '../immich/photo-cache.ts';
import { canPrefetch, decodeNeighbour, fetchNeighbour, resetPrefetch } from '../immich/prefetch.ts';
import { cacheDng, convertBlocked, replaceWithDng, type DeleteMode, type ReplaceStep } from '../immich/replace.ts';
import { buildHdr } from '../hdr/build.ts';
import { loadBracket, referenceShot, relativeEv, shotOf, type Shot } from '../hdr/brackets.ts';
import type { Deghost } from '../hdr/merge.ts';
import { HDR_KEY, saveHdr, type HdrSaveStep } from '../hdr/save.ts';
import { shotSettings } from '../immich/context.ts';
import { canEdit, errorMessage, readMetadata, saveRender, writeMetadata, type SaveStep } from '../immich/save.ts';
import { copiesIn, copyExportName, copyInfo, copyKey, copyValue, historyKeyFor, newCopy, parseCopy, storedEdit, type CopyInfo, type CopyMeta } from '../immich/copies.ts';
import { EDITABLE_KEYS, History, editable, editableJson, type HistoryEntries, type HistoryStep } from './history.ts';
import { packHistory, stepsKeyFor, unpackHistory } from './history-store.ts';
import {
  COPY_SHARE_PRESET,
  DEFAULT_EXPORT_SETTINGS,
  PRESET_LABELS,
  clipboardPreset,
  exportFilename,
  normalizeExportSettings,
  type ExportPreset,
  type ExportPresetId,
  type ExportSettings,
  type SaveSettings,
} from './export-settings.ts';
import { downloadBlob } from '../download.ts';
import { loadLogoBitmap } from './logos.ts';
import { captureDate } from '../export/metadata.ts';
import { finishExport, outputColor, type ExportFile } from '../export/output.ts';
import { parseContext } from '../immich/context.ts';
import { newId } from '../id.ts';
import { useDecoderFiles } from '../decoder-files.ts';
import { APP_NAME, STANDALONE, libraryUrl, localEditorUrl } from '../standalone/mode.ts';
import { saveEditLocally } from '../standalone/save-local.ts';
import { clampZoom, panBy, viewScale, visibleRect, zoomAnchored, zoomTo, type Frame, type ZoomState } from './zoom.ts';
import { AiDenoise, type DenoisedCrop, type PreviewCrop } from './ai-denoise.svelte.ts';
import { DENOISE_PATCH, DENOISE_PATCH_MARGIN, blendDenoise, cropRgb16, previewCropRect } from '../ai-denoise.ts';
import { AiMasks } from './ai-masks.svelte.ts';
import { SpotFills } from './spot-fills.svelte.ts';
import { MaskEditor, READ_ONLY_NOTICE, initialMaskUi, type MaskUi } from './mask-editor.ts';
import { aiClient, aiConsent, imageToMask } from '../ai.svelte.ts';
import { CANCELLED, previewSide, tileSide, upscaler, type Progress, type UpscaleScale, type UpscaleStyle, type UpscaleTask } from '@immich-raw/ai';
import { saveUpscaled, type UpscaleSaveStep } from '../immich/save-upscaled.ts';
import { PATCH, UpscaleState } from './upscale.svelte.ts';
import { UPSCALE_QUALITY, checkUpscale, formatDuration, runLabel, upscaledDownloadName, type UpscaleCheck } from './upscale.ts';
import { FUJI_DECLINED, fujiLooks } from '../fuji-looks.svelte.ts';
import { creativeLuts, type LutEntry } from '../luts.svelte.ts';
import { photoDefaults, type PhotoDefaults } from '../photo-defaults.ts';
import { OPEN_LABELS, beginStep, endStep, newOpenSteps, type OpenStep, type OpenStepId } from './open-progress.ts';
import {
  cameraKey,
  estimateDecodeMs,
  estimateCachedMs,
  estimateDownloadMs,
  estimateFullMs,
  estimateInfoMs,
  estimateReadMs,
  estimateShowMs,
  loadOpenTimes,
  recordFull,
  recordOpen,
  saveOpenTimes,
  type OpenSample,
  type OpenTimes,
} from './open-times.ts';

/** Opened by the MCP server for an agent (?agent): see the end of this file. */
const AGENT_PAGE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('agent');

export type Status = 'loading' | 'auth' | 'error' | 'ready';
/**
 * 'tat': Lightroom's targeted adjustment tool (drag on the photo to change the Color Mixer).
 * 'mask': the Masking panel with its on-image handles.
 * 'upright': Guided Upright, guides drawn on the whole (uncropped) photo.
 */
export type Tool = 'edit' | 'crop' | 'wb' | 'tat' | 'mask' | 'upscale' | 'denoise' | 'upright' | 'heal';

const BRUSH_KEY = 'raw-editor.brush';

/** Guide ends are stored with 5 decimals. */
const q5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** What the targeted adjustment tool changes. */
export type TatTarget = MixerChannel | 'bw';

export interface Snapshot {
  id: string;
  name: string;
  createdAt: string;
  /** Editable fields (profile, wb, basic, toneCurve, detail, crop) as JSON. */
  state: string;
}

/** Shown while a zoomed view waits for the full-resolution decode; cleared when it is there. */
const HALF_SIZE_NOTICE = 'Showing the half-size preview until the full-resolution decode finishes.';
const FULL_FAILED_NOTICE = 'The full-resolution decode failed, so zooming in shows the half-size preview.';
/** For estimates before Immich has said how big the RAW is. */
const TYPICAL_RAW_BYTES = 50e6;
/** The browser decodes a JPEG, PNG, ... in well under a second; roughly 20 MB/s plus the setup. */
const imageDecodeMs = (bytes: number) => 200 + bytes / 20e3;
/** Set once the warning about editing a photo that isn't a RAW was dismissed in this browser. */
const NOT_RAW_SEEN_KEY = 'raw-editor.non-raw-warning-seen';
/** Thrown inside an open when another photo was opened meanwhile; not an error. */
const SUPERSEDED = Symbol('superseded');

/** What the Lens Corrections panel shows. */
export interface LensInfo {
  searching: boolean;
  /** The profile in use, for display ("Lensfun: …", "Built into the DNG"), or null. */
  profile: string | null;
  /** The lens as the photo's EXIF names it. */
  lensName: string;
  /** Lensfun's automatic match, shown next to "Auto". */
  autoName: string;
  /** The photo is a DNG with lens shading (GainMap opcodes). */
  shading: boolean;
  /** Lenses that fit the camera, for choosing by hand. */
  candidates: { id: string; name: string }[];
  /** Result of the chromatic aberration measurement. */
  caText: string;
}

/** The Convert to DNG dialog. */
export interface DngDialog {
  phase: 'options' | 'building' | 'ready' | 'replacing' | 'error';
  mode: DngMode;
  deleteMode: DeleteMode;
  /** Why converting isn't possible right now, or null. */
  blocked: string | null;
  label: string;
  fraction: number;
  originalSize: number;
  dngSize: number;
  /** Mode the built DNG was made with. */
  builtMode: DngMode | null;
  verification: Verification | null;
  error: string | null;
}

/** One photo of the bracket in the Merge to HDR dialog. */
export interface HdrFrameRow {
  id: string;
  fileName: string;
  /** ISO, focal length, aperture, shutter. */
  settings: string;
  /** Stops relative to the bracket's middle exposure. */
  ev: number;
  include: boolean;
  /** The photo open in the editor. */
  current: boolean;
}

/** The Merge to HDR dialog. */
export interface HdrDialog {
  /** searching: looking for the bracket; single: none found; options: one found. */
  phase: 'searching' | 'single' | 'options' | 'building' | 'saving' | 'error';
  frames: HdrFrameRow[];
  align: boolean;
  deghost: Deghost;
  /** Why merging isn't possible right now, or null. */
  blocked: string | null;
  label: string;
  fraction: number;
  /** Shown with the single-photo option: why no bracket is offered. */
  searchNote: string;
  error: string | null;
}

const HDR_SAVE_LABEL: Record<HdrSaveStep, string> = {
  upload: 'Uploading the HDR',
  details: 'Copying albums, tags and details',
  stack: 'Stacking it with the bracket',
};

/**
 * HDR at the amount Auto picks for the photo, then Auto tone on top (one step, as Auto does).
 * Measured with `r`, which must show the photo the recipe is for.
 */
/** Long edge of the navigator, CSS pixels (App.svelte draws it at most this big). */
export const NAVIGATOR_SIZE = 200;

/**
 * The last fitted render, small, opaque inside the photo and clear outside it (see scopeImage).
 * Read at twice the size it shows at: scopeImage takes one sample per pixel, which shimmers at
 * this much reduction; the browser's smooth scaling of the canvas evens it out.
 */
function navigatorImage(r: Renderer, frame: { width: number; height: number }, dpr: number): ImageData | null {
  const aspect = frame.width / frame.height;
  const img = r.scopeImage(Math.round(NAVIGATOR_SIZE * dpr * 2 * Math.min(1, aspect)), 'navigator');
  if (!img) return null;
  const out = new ImageData(img.width, img.height);
  out.data.set(img.data);
  for (let i = 3; i < out.data.length; i += 4) out.data[i] = out.data[i]! < 128 ? 0 : 255;
  return out;
}

function withAutoHdr(r: Renderer, base: Recipe, params: AutoParams): Recipe {
  const recipe = cloneRecipe(base);
  const samples = r.toneSamples(recipe);
  const whitePoint = r.profileWhitePoint(recipe);
  recipe.basic.hdr = clampParam(PARAMS.hdr, autoHdr(samples, { whitePoint, params }));
  const auto = autoTone(samples, { whitePoint, params, hdr: recipe.basic.hdr });
  for (const spec of Editor.AUTO_SPECS) {
    const key = spec.path.split('.')[1] as keyof typeof auto;
    if (key in auto) setPath(recipe, spec.path, clampParam(spec, auto[key]));
  }
  return recipe;
}

const REPLACE_LABEL: Record<ReplaceStep, string> = {
  upload: 'Uploading the DNG',
  copy: 'Copying albums, tags and details',
  stack: 'Updating the stack',
  delete: 'Deleting the original',
};

/** Lightroom settings found in the RAW's XMP sidecar, waiting for the user's OK. */
export interface SidecarOffer {
  patch: SettingsPatch;
  applied: number;
  unmapped: number;
  warnings: string[];
}

/** Steps of rendering the edit to a JPEG, for saving and exporting. */
type RenderStep = 'decode' | 'denoise' | 'render' | 'resize' | 'sharpen' | 'encode';

const STEP_LABEL: Record<SaveStep | RenderStep, string> = {
  decode: 'Decoding full resolution',
  denoise: 'AI Denoise',
  render: 'Rendering',
  resize: 'Resizing',
  sharpen: 'Sharpening',
  encode: 'Encoding',
  prepare: 'Preparing',
  upload: 'Uploading',
  metadata: 'Copying date, location, albums and tags',
  stack: 'Stacking with the RAW',
  recipe: 'Saving edit settings',
  cleanup: 'Moving the previous version to trash',
};

/**
 * What Save did with the stack, from the RAW's stack front after saving. `source`: what the edit
 * was made from ("RAW", or "original" for a JPEG, PNG, ...).
 */
function savedNotice(front: string | undefined, rawId: string, renderId: string | null, saved = 'Saved', source = 'RAW'): string {
  if (front && front === renderId) return `${saved} to Immich, stacked on top of the ${source}.`;
  if (front === rawId) return `${saved} to Immich, in the ${source}'s stack behind the ${source}.`;
  return `${saved} to Immich, in the ${source}'s stack.`;
}

const UPSCALE_SAVE_LABEL: Record<UpscaleSaveStep, string> = {
  upload: 'Uploading',
  metadata: 'Copying date, location, albums and tags',
  stack: 'Stacking with the RAW',
};

const CHANNEL_LABEL: Record<MixerChannel, string> = { hue: 'Hue', saturation: 'Saturation', luminance: 'Luminance' };

/** History label for a slider change, e.g. "Exposure +0.50", "Saturation: Blue -30". */
function historyLabel(spec: ParamSpec, value: number): string {
  const v = formatParam(spec, value);
  const parts = spec.path.split('.');
  if (parts[0] === 'profileAmount') return `Profile Amount ${v}`;
  if (parts[0] === 'toneCurve') return `Tone Curve: ${spec.label} ${v}`;
  if (parts[0] === 'colorMixer') return `${CHANNEL_LABEL[parts[1] as MixerChannel]}: ${spec.label} ${v}`;
  if (parts[0] === 'bwMix') return `B&W: ${spec.label} ${v}`;
  if (parts[0] === 'transform') return `Transform: ${spec.label} ${v}`;
  if (parts[0] === 'effects') return `${parts[1]!.startsWith('grain') ? 'Grain' : 'Post-Crop Vignetting'}: ${spec.label} ${v}`;
  if (parts[0] === 'detail') {
    if (parts[1]!.startsWith('sharpen')) return `Sharpening: ${spec.label} ${v}`;
    const kind = parts[1]!.startsWith('nrColor') ? 'Color' : 'Luminance';
    return `Noise Reduction: ${spec.label === kind ? kind : `${kind} ${spec.label}`} ${v}`;
  }
  if (parts[0] === 'lens') return `Lens Corrections: ${parts[1]!.startsWith('profile') ? 'Profile ' : ''}${spec.label} ${v}`;
  if (parts[0] === 'colorGrading') return parts.length === 3 ? `Color Grading: ${WHEEL_LABELS[parts[1] as Wheel]} ${spec.label} ${v}` : `Color Grading: ${spec.label} ${v}`;
  if (parts[0] === 'calibration') {
    const primary = /^(red|green|blue)/.exec(parts[1]!)?.[1];
    return `Calibration: ${primary ? `${primary[0]!.toUpperCase()}${primary.slice(1)} Primary ` : 'Shadows '}${spec.label} ${v}`;
  }
  return `${spec.label} ${v}`;
}

const CLIPBOARD_KEY = 'raw-editor.clipboard';
const COLOR_FALLBACK = "The Fujifilm film look isn't downloaded in this browser, so it was rendered with Color.";
const LUT_FALLBACK = "The edit's creative LUT isn't in this browser, so it was rendered without it.";
const PREVIOUS_KEY = 'raw-editor.previous';
const AUTO_PARAMS_KEY = 'raw-editor.autoParams';
const EXPORT_KEY = 'raw-editor.export';
const SCOPE_KEY = 'raw-editor.scope';
/** The last crop ratio typed in (Crop › Aspect › Enter a ratio…), kept in this browser. */
const CUSTOM_ASPECT_KEY = 'raw-editor.crop.customAspect';

function storedCustomAspect(): CustomAspect | null {
  const sides = customAspectSides(storageGet<string>(CUSTOM_ASPECT_KEY));
  return sides ? customAspect(...sides) : null;
}

/** Snapshots stored under `key` in a metadata listing. */
/** The undo history stored with an edit (history-store.ts), or null. */
function storedHistory(items: readonly { key: string; value: unknown }[], copyId: string | null): Promise<HistoryEntries | null> {
  const value = items.find((i) => i.key === stepsKeyFor(copyId))?.value;
  return value === undefined ? Promise.resolve(null) : unpackHistory(value);
}

function snapshotsIn(items: readonly { key: string; value: unknown }[], key: string): Snapshot[] {
  const v = items.find((i) => i.key === key)?.value as { snapshots?: Snapshot[] } | undefined;
  return Array.isArray(v?.snapshots) ? v.snapshots.filter((s) => s && typeof s.state === 'string') : [];
}

function storageGet<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

function storageSet(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // private mode or blocked storage: copy/paste just won't survive a reload
  }
}

/** Alt-drag preview for each slider, as in Lightroom. */
export const ALT_VIEW: Partial<Record<string, MaskView>> = {
  [PARAMS.exposure.path]: 'highlights',
  [PARAMS.highlights.path]: 'highlights',
  [PARAMS.whites.path]: 'highlights',
  [PARAMS.shadows.path]: 'shadows',
  [PARAMS.blacks.path]: 'shadows',
  [PARAMS.sharpenAmount.path]: 'sharpenAmount',
  [PARAMS.sharpenRadius.path]: 'sharpenRadius',
  [PARAMS.sharpenDetail.path]: 'sharpenDetail',
  [PARAMS.sharpenMasking.path]: 'sharpenMask',
};

export class Editor {
  status = $state<Status>('loading');
  loadingText = $state('Loading…');
  /** The steps of opening the photo, for the loading screen (empty until the session is checked). */
  openSteps = $state<OpenStep[]>([]);
  /** The running full-resolution decode: when it started and how long it should take. */
  fullEta = $state<{ startedAt: number; estimateMs: number } | null>(null);
  error = $state<string | null>(null);
  warning = $state<string | null>(null);
  notice = $state<string | null>(null);

  asset = $state<AssetResponseDto | null>(null);
  me = $state<UserAdminResponseDto | null>(null);
  /** Without Immich (standalone/mode.ts): photos from this device, edits kept in this browser. */
  readonly standalone = STANDALONE;
  readOnly = $state(false);
  previewUrl = $state<string | null>(null);

  recipe = $state<Recipe>(defaultRecipe());
  private savedJson = $state<string>(editableJson(defaultRecipe()));
  tool = $state<Tool>('edit');
  before = $state(false);
  clipping = $state(false);
  maskView = $state<MaskView>('none');
  histogram = $state<Histogram | null>(null);
  /** Which scope shows above the panels (kept in this browser), and its data when it isn't the histogram. */
  scope = $state<ScopeKind>(SCOPE_KINDS.find((k) => k === storageGet<string>(SCOPE_KEY)) ?? 'histogram');
  scopeData = $state<ScopeData | null>(null);
  fullStatus = $state<'idle' | 'decoding' | 'ready' | 'error'>('idle');
  /** A save, export or upscale in progress; `cancel` when it can be stopped. */
  saving = $state<{ label: string; fraction: number; cancel?: () => void } | null>(null);
  canUndo = $state(false);
  canRedo = $state(false);
  historySteps = $state<HistoryStep[]>([]);
  historyIndex = $state(0);
  snapshots = $state<Snapshot[]>([]);
  /** The virtual copy being edited; null = the original edit. */
  copyId = $state<string | null>(null);
  /** The RAW's virtual copies (Lightroom's), in the order they were made. */
  copies = $state<CopyInfo[]>([]);
  hasClipboard = $state(false);
  hasPrevious = $state(false);
  sidecarOffer = $state<SidecarOffer | null>(null);
  /**
   * Offer to download the Fujifilm film looks: 'camera' to start from the film simulation set
   * in the camera, 'edit' because the saved edit uses one. label: the look's name.
   */
  fujiOffer = $state<{ reason: 'camera' | 'edit'; label: string } | null>(null);
  /** Size of the last fitted frame, for laying out the canvas. */
  frame = $state<{ width: number; height: number }>({ width: 3, height: 2 });
  /** The whole edited photo, small, for the navigator a zoomed view shows (null when not zoomed). */
  navigatorImage = $state.raw<ImageData | null>(null);
  zoom = $state<ZoomState>({ on: false, cx: 0.5, cy: 0.5, scale: 1 });
  /** Stage size in CSS pixels and the device pixel ratio (set by the app layout). */
  viewport = { width: 800, height: 600, dpr: 1 };
  /** Crop tool: true until the user resizes the box by hand; then straightening only shrinks it. */
  cropAuto = $state(true);
  /** Which Color Mixer sliders the targeted adjustment tool drives. */
  tatTarget = $state<TatTarget>('saturation');
  /** The crop ratio typed in last (in any photo), offered in the Aspect list. */
  lastCustomAspect = $state<CustomAspect | null>(storedCustomAspect());
  /** How Auto behaves (the user's taste, kept in this browser). */
  autoParams = $state<AutoParams>(normalizeAutoParams(storageGet(AUTO_PARAMS_KEY)));
  /** Export presets and the one Save uses for the Immich copy (kept in this browser). */
  exportSettings = $state<ExportSettings>(normalizeExportSettings(storageGet(EXPORT_KEY)));
  /** Masking panel state (selection, armed draft, AI picker, overlay, brush); see MaskEditor. */
  private maskUi = $state<MaskUi>(initialMaskUi(storageGet(BRUSH_KEY)));
  /** Bumped after every render, so on-image handles follow zoom, pan and crop. */
  viewVersion = $state(0);
  lensInfo = $state<LensInfo>({ searching: false, profile: null, lensName: '', autoName: '', shading: false, candidates: [], caText: '' });
  dngDialog = $state<DngDialog | null>(null);
  hdrDialog = $state<HdrDialog | null>(null);

  camera: CameraInfo | null = null;
  session: PhotoSession | null = null;
  /** The open photo is a RAW (false: a JPEG, PNG, ... the camera developed already). */
  isRaw = $state(true);
  /** The banner about editing a photo that isn't a RAW (null: none, or dismissed). */
  notRawNote = $state<{ title: string; text: string } | null>(null);
  fullImage: LinearImage | null = null;
  renderer: Renderer | null = null;
  /** AI masks of the open photo (computed in a worker). */
  ai = new AiMasks({
    renderer: () => this.renderer,
    photoKey: () => (this.asset ? `${this.asset.id}:${this.asset.checksum}` : null),
    requestRender: () => this.requestRender(),
  });
  /** AI Denoise of the open photo (Detail panel; computed in a worker on request). */
  denoise = new AiDenoise({
    photo: () => (this.asset && this.session ? { key: `${this.asset.id}:${this.asset.checksum}`, session: this.session } : null),
    requestRender: () => this.requestRender(),
  });
  /** The decoded pixels the renderer was last given (the decode's, or with AI Denoise). */
  private shownSource: LinearImage | null = null;
  /** Remove (AI) spots' fills (computed in a worker). */
  fills = new SpotFills({ renderer: () => this.renderer, requestRender: () => this.requestRender() });
  /** Masking: the panel's state and everything it and the on-image handles do to the masks. */
  masking = new MaskEditor(this.maskUi, {
    recipe: () => this.recipe,
    readOnly: () => this.readOnly,
    toolActive: () => this.tool === 'mask',
    openTool: () => this.setTool('mask'),
    changed: (commit, label) => this.changed(commit, label),
    render: () => this.requestRender(),
    notify: (message) => (this.notice = message),
    saveBrush: (brush) => storageSet(BRUSH_KEY, brush),
    findPeople: () => void this.ai.findPeople(),
    personPoint: (index) => {
      const who = index >= 0 ? this.ai.people?.[index] : null;
      const photo = who ? this.ai.current() : null;
      return who && photo ? imageToMask(photo, who.at) : null;
    },
  });
  /** AI Upscale: settings, where it runs, the preview patch. */
  upscale = new UpscaleState();
  private history = new History();
  private pendingLabel = 'Edit';
  private previewRecipe: Recipe | null = null;
  private renderQueued = false;
  private lastHistogram = 0;
  private histogramTimer: ReturnType<typeof setTimeout> | null = null;
  private tatDrag: { specs: ParamSpec[]; weights: number[]; start: number[] } | null = null;
  /** The recipe right after the last full Auto, so new Auto settings can re-apply it in place. */
  private autoApplied = $state<string | null>(null);
  private autoSamples: { key: string; samples: Float32Array } | null = null;
  /**
   * The preset applied last: the recipe before and after it, and what the photo shows now
   * (`shows`, editableJson). Its Amount slider stays while the photo still shows that.
   */
  private presetApplied = $state.raw<{ name: string; before: Recipe; after: Recipe; amount: number; shows: string } | null>(null);
  // Lens corrections: the Lensfun database, the DNG's own correction, the measured CA.
  private lensDb: LensfunDb | null = null;
  private lensQuery: LensQuery | null = null;
  private dngLens: LensCorrection | null = null;
  private lensData: LensData = NO_LENS;
  /** lensId the current profile was looked up for (null = not yet). */
  private lensFor: string | null = null;
  private caFrom: 'half' | 'full' | null = null;
  /** The DNG built in the Convert to DNG dialog, waiting for the user's OK. */
  private dngBuilt: BuiltDng | null = null;
  /** The bracket found for the Merge to HDR dialog. */
  private hdrAssets: AssetResponseDto[] = [];
  private hdrStop: AbortController | null = null;
  /** The open photo is a merged HDR (it starts from Auto with HDR). */
  private mergedHdr = false;
  returnPath: string | null = null;
  ctx: string | null = null;
  /** The photo's starting settings (its in-camera film look for a Fujifilm RAW). */
  private defaults: PhotoDefaults = { recipe: defaultRecipe(), wanted: null, simLabel: null };
  private fujiSim: FujiFilmSim | null = null;
  /** What the camera wrote about the shot (a Fujifilm RAF's maker note): the settings to read, and every tag by number. */
  cameraSettings = $state<FujiSetting[]>([]);
  cameraTags: ReadonlyMap<number, FujiTagValue> = new Map();
  /** The RAW had a saved edit when it was opened (or, standalone, has one since a save). */
  private storedEdit = $state(false);
  /** Renders this RAW had before (the page Immich returns to may show one of them). */
  private pastRenders = new Set<string>();
  /** The render made by a save in this session (Immich may still be making its preview). */
  private savedRenderId: string | null = null;
  /** Standalone: the edit was saved in this session (the filmstrip's state of it is out of date). */
  private savedHere = false;
  /** How long opens took in this browser (for the loading screen's estimates). */
  private openTimes: OpenTimes = { cameras: {} };
  /** The open photo's camera (open-times.ts) and the size of its RAW file. */
  private cameraKey = '';
  private fileBytes = 0;
  /** Photos next to this one to get ready in the background, and those already done. */
  private prefetchWanted: string[] = [];
  /** Photos whose download was tried, and the checksums of those fetched (to decode next). */
  private prefetchTried = new Set<string>();
  private prefetchFetched = new Map<string, string>();
  private prefetchDecodeTried = new Set<string>();
  private prefetchMayDecode = false;
  private fetching = false;
  private decoding = false;
  /** A neighbour's decode is running right now (decoding stays on while the loop waits out a save). */
  private decodingNeighbour = false;
  /** The open photo's half-size image is in the cache (or won't be): neighbours come after it. */
  private decodedKept: Promise<void> = Promise.resolve();
  /** When the download's progress was last shown. */
  private lastBytesShown = 0;
  /** The canvas the renderer draws on; the renderer is made once and kept for every photo. */
  private canvas: HTMLCanvasElement | null = null;
  /** Counts the photos opened in this page: an open that isn't the latest stops (SUPERSEDED). */
  private photoGen = 0;
  /** Stops the running open's download and half-size decode when another photo is opened. */
  private openStop = new AbortController();
  /** The photo and saved state whose look was last kept for the loading screen (keepViewIfPlain). */
  private viewKept = '';
  /** Which picture `previewUrl` shows (looks.ts), so the same one isn't fetched and swapped in again. */
  private previewSource = $state<string | null>(null);
  /**
   * The picture shown while the photo opens is the editor's own (a kept view or a draft's
   * picture): it shows without the loading screen, and stays over the photo until the photo is
   * fully drawn (covered).
   */
  keptLook = $derived(isEditorLook(this.previewSource));
  /**
   * The photo is open but the editor's picture of it still stands in: its AI masks, lens profile
   * or spot fills are on their way, so the canvas would show it half drawn. Ends once it is fully
   * drawn, or as soon as the edit or the view changes (uncover).
   */
  covered = $state(false);
  /** The edit the cover shows. */
  private coverJson = '';
  /** The open photo's draft, kept in this browser while it has unsaved changes (drafts/). */
  private draftKeeper = new DraftKeeper(
    {
      current: () => (this.status === 'ready' && this.asset ? { assetId: this.asset.id, checksum: this.asset.checksum, copyId: this.copyId } : null),
      dirty: () => this.dirty,
      blocked: () => this.readOnly || !!this.saving,
      recipe: () => $state.snapshot(this.recipe) as Recipe,
      savedBase: () => (this.storedEdit || this.savedRenderId ? this.savedJson : 'unedited'),
      plainCanvas: () => {
        if (!this.canvas || !this.plainView()) return null;
        this.renderNow();
        return this.canvas;
      },
    },
    { store: drafts, snapshot: canvasJpeg, thumbnail: thumbnailJpeg },
  );
  /** The photo opened with a draft made before its saved edit changed (saved in another tab or browser). */
  draftConflict = $state<{ at: number } | null>(null);
  /** Undo histories of the edits opened in this page, by draftKey(), with the state each ends on. */
  private histories = new Map<string, { history: History; json: string }>();
  /** The same for the background work on the photos around it. */
  private prefetchStop = new AbortController();

  dirty = $derived(editableJson(this.recipe) !== this.savedJson);
  /** What is shown is the saved edit: with Immich, saved with its JPEG; standalone, kept in this browser. */
  saved = $derived(!this.dirty && (this.standalone ? this.storedEdit : !!this.recipe.render));

  // ---------------------------------------------------------------- loading

  async load(canvas: HTMLCanvasElement): Promise<void> {
    this.canvas = canvas;
    const assetId = this.readUrl();
    this.hasClipboard = !!storageGet(CLIPBOARD_KEY);
    this.hasPrevious = !!storageGet(PREVIOUS_KEY);
    useDecoderFiles();
    initApi();

    try {
      // From navigating here until the app runs (loading the page and its scripts).
      try {
        performance.measure('immich-raw:page start', { start: 0, end: performance.now() });
      } catch {
        // no User Timing: nothing to show in DevTools
      }
      const doneSession = startMeasure('session');
      this.me = await getSession();
      doneSession();
      if (!this.me) {
        this.status = 'auth';
        return;
      }
      if (!assetId) throw new Error('No photo selected. Open a RAW in Immich and click "Edit RAW".');
      getServerVersionInfo()
        .then((v) => (this.warning = serverVersionWarning(v)))
        .catch(() => {});
      await this.openPhoto(assetId, this.photoGen);
    } catch (e) {
      if (e !== SUPERSEDED) this.fail(e);
    }
  }

  /** The photo, context and return path in the address bar; the photo's id. */
  private readUrl(): string | null {
    const params = new URLSearchParams(location.search);
    const ret = params.get('return');
    this.returnPath = ret && isSafeReturnPath(ret) ? ret : null;
    this.ctx = params.get('ctx');
    return params.get('asset');
  }

  /**
   * Opens another photo in this page: the filmstrip, the arrow keys, and the browser's Back and
   * Forward. The page, the renderer with its compiled shaders, the filmstrip and the decoder stay.
   * `url`: 'push' adds the photo to the browser's history; 'none' when the address already
   * changed (Back and Forward). `hint`: what the filmstrip has of the photo (looks.ts), shown
   * before anything is asked of Immich.
   */
  async switchPhoto(id: string, url: 'push' | 'none' = 'push', hint: LookHint = {}): Promise<void> {
    if (this.saving) return;
    if (url === 'push') history.pushState(null, '', this.urlFor(id));
    this.readUrl();
    const kept = this.draftKeeper.keep();
    this.forgetChangedLook(kept);
    this.keepHistory();
    this.closePhoto();
    // The filmstrip moves on at once (and ← → count from this photo), its look shows.
    if (hint.asset?.id === id) this.asset = hint.asset;
    if (hint.look) {
      this.previewUrl = URL.createObjectURL(hint.look.image);
      this.previewSource = hint.look.source;
    }
    const gen = ++this.photoGen;
    // This photo's step timings only (DevTools, the probes).
    performance.clearMeasures?.();
    try {
      await this.openPhoto(id, gen);
    } catch (e) {
      if (e !== SUPERSEDED && gen === this.photoGen) this.fail(e);
    }
  }

  /**
   * The photo being left looks different from what the filmstrip got ready for it, if it was
   * saved here (its stored edit changed) or the editor kept a new look of it (view-cache.ts).
   */
  private forgetChangedLook(draftKept: Promise<void>): void {
    const id = this.asset?.id;
    if (!id) return;
    if (this.savedRenderId || this.savedHere) editStates.forget(id);
    if (this.savedRenderId || this.savedHere || this.viewKept) looks.forget(id);
    // Its draft (and the picture of it) is being written: forget the look once it is.
    if (this.dirty) void draftKept.finally(() => looks.forget(id));
  }

  /** Keeps the undo history of the edit being left, for when it is opened again in this page. */
  private keepHistory(): void {
    if (this.status !== 'ready' || !this.asset) return;
    const key = draftKey(this.asset.id, this.copyId);
    this.histories.delete(key);
    this.histories.set(key, { history: this.history, json: editableJson(this.recipe) });
    // The oldest go: up to 500 steps of a few kB each per edit.
    if (this.histories.size > 20) this.histories.delete(this.histories.keys().next().value!);
    this.history = new History();
  }

  /**
   * Starts the undo history of the edit just opened: the one it had earlier in this page if that
   * ends where the edit is now, else the history stored with the saved edit (`stored`, see
   * history-store.ts) or the saved state alone (`saved`), with the draft as one step on top.
   */
  private startHistory(saved: Recipe, label: string, draft: Draft | null, stored: HistoryEntries | null): void {
    const key = this.asset ? draftKey(this.asset.id, this.copyId) : '';
    const kept = this.histories.get(key);
    const now = $state.snapshot(this.recipe) as Recipe;
    if (kept && kept.json === editableJson(now)) {
      this.history = kept.history;
    } else {
      this.history.reset(saved, label);
      // A stored history that doesn't end on the saved edit (saved without it, by an older
      // version or elsewhere) gets the saved edit as its last step.
      if (stored) {
        this.history.restore(stored);
        this.history.commit(saved, label);
      }
      if (draft) this.history.commit(now, 'Draft');
    }
    this.draftKeeper.opened(draft ? now : null);
  }

  /**
   * Puts away the open photo before the next one opens: stops its background work (the
   * full-resolution decode is cancelled; what else finishes later finds it gone) and resets
   * everything that belongs to it.
   */
  private closePhoto(): void {
    this.openStop.abort();
    this.session?.close();
    this.session = null;
    this.fullImage = null;
    this.camera = null;
    this.status = 'loading';
    this.error = null;
    this.notice = null;
    this.fullStatus = 'idle';
    this.fullEta = null;
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = null;
    this.previewSource = null;
    this.covered = false;
    this.draftConflict = null;
    this.draftKeeper.opened(null);
    this.recipe = defaultRecipe();
    this.savedJson = editableJson(this.recipe);
    this.history.reset($state.snapshot(this.recipe) as Recipe, 'Open');
    this.syncHistory();
    this.snapshots = [];
    this.copies = [];
    this.copyId = null;
    this.sidecarOffer = null;
    this.fujiOffer = null;
    this.notRawNote = null;
    this.isRaw = true;
    this.dngDialog = null;
    this.dngBuilt = null;
    this.hdrStop?.abort();
    this.hdrStop = null;
    this.hdrDialog = null;
    this.hdrAssets = [];
    this.mergedHdr = false;
    this.exportDialog = null;
    this.tool = 'edit';
    this.before = false;
    this.maskView = 'none';
    this.histogram = null;
    this.scopeData = null;
    this.uprightSel = null;
    this.spotSel = null;
    if (this.histogramTimer) clearTimeout(this.histogramTimer);
    this.histogramTimer = null;
    this.zoom = { on: false, cx: 0.5, cy: 0.5, scale: 1 };
    this.navigatorImage = null;
    this.cropAuto = true;
    this.masking.reset();
    this.lensInfo = { searching: false, profile: null, lensName: '', autoName: '', shading: false, candidates: [], caText: '' };
    this.lensQuery = null;
    this.dngLens = null;
    this.lensData = NO_LENS;
    this.lensFor = null;
    this.caFrom = null;
    this.pendingLabel = 'Edit';
    this.previewRecipe = null;
    this.tatDrag = null;
    this.autoApplied = null;
    this.autoSamples = null;
    this.presetApplied = null;
    this.defaults = { recipe: defaultRecipe(), wanted: null, simLabel: null };
    this.fujiSim = null;
    this.cameraSettings = [];
    this.cameraTags = new Map();
    this.storedEdit = false;
    this.pastRenders = new Set();
    this.savedRenderId = null;
    this.savedHere = false;
    this.decodedKept = Promise.resolve();
    this.viewKept = '';
    this.previewRun++;
    this.denoisePreviewRun++;
    this.upscale.preview = null;
    this.upscale.previewStatus = null;
    this.upscale.previewError = null;
    this.ai.reset();
    this.fills.reset();
    this.denoise.reset();
    this.renderer?.releaseZoom();
    this.renderer?.setLens(NO_LENS);
    // The photos around the new one get pinned and fetched afresh. A download or decode still
    // running stops: the new photo may need the network and the processor (it may even be that photo).
    this.prefetchStop.abort();
    this.prefetchStop = new AbortController();
    this.prefetchWanted = [];
    this.prefetchTried.clear();
    this.prefetchFetched.clear();
    this.prefetchDecodeTried.clear();
    this.prefetchMayDecode = false;
    resetPrefetch();
  }

  /** The steps of opening one photo, up to its first render; background work starts at the end. */
  private async openPhoto(assetId: string, gen: number): Promise<void> {
    const live = () => {
      if (gen !== this.photoGen) throw SUPERSEDED;
    };
    const canvas = this.canvas!;
    const stop = (this.openStop = new AbortController());
    {
      // The decoder's worker loads its WebAssembly while the photo info and the original arrive.
      prewarmDecoder();
      const now = () => performance.now();
      const times = (this.openTimes = loadOpenTimes());
      this.openSteps = newOpenSteps({
        info: estimateInfoMs(times),
        original: estimateDownloadMs(times, TYPICAL_RAW_BYTES),
        decode: estimateDecodeMs(times, '', TYPICAL_RAW_BYTES),
        show: estimateShowMs(times, ''),
      });

      beginStep(this.openSteps, 'info', now());
      let done = startMeasure('asset info');
      const asset = await getAssetInfo({ id: assetId });
      done();
      live();
      endStep(this.openSteps, 'info', now());
      const isRaw = isRawFilename(asset.originalFileName);
      if (!isRaw && asset.type !== AssetTypeEnum.Image) throw new Error(`${asset.originalFileName} is not a photo: the editor opens photos only.`);
      this.isRaw = isRaw;
      this.asset = asset;
      this.readOnly = !canEdit(asset, this.me!);
      document.title = `${asset.originalFileName} · ${APP_NAME}`;
      // What the photo looked like here last time; whether it still applies depends on the saved edit.
      const viewP = readView(asset.checksum);
      // Unsaved changes kept in this browser (drafts/), for the edit in the address bar.
      const urlCopy = new URLSearchParams(location.search).get('copy');
      const draftP = this.readOnly ? Promise.resolve(null) : drafts.get(asset.id, urlCopy);
      // The cache never pushes out the photo being edited while it is open.
      unpinPhotos();
      pinPhoto(asset.checksum);
      const camera = (this.cameraKey = cameraKey(asset.exifInfo?.make, asset.exifInfo?.model, asset.originalFileName));
      this.fileBytes = asset.exifInfo?.fileSizeInByte ?? 0;
      const sizeGuess = this.fileBytes || TYPICAL_RAW_BYTES;
      this.estimateStep('original', estimateDownloadMs(times, sizeGuess));
      if (isRaw) this.estimateStep('decode', estimateDecodeMs(times, camera, sizeGuess));
      else {
        this.estimateStep('decode', imageDecodeMs(sizeGuess));
        const s = this.openSteps.find((x) => x.id === 'decode');
        if (s) s.label = OPEN_LABELS.decodeImage;
      }
      this.estimateStep('show', estimateShowMs(times, camera));

      // The original downloads (or comes from this browser's cache) while the saved edit, the
      // snapshots and a decoded copy of the photo kept from an earlier open load.
      beginStep(this.openSteps, 'original', now());
      const doneDownload = startMeasure('download');
      const original = { from: null as DownloadProgress['from'] | null, endedAt: 0 };
      // The camera's own JPEG is in the start of a RAF: it can show before the rest has arrived.
      const embedded = watchEmbeddedPreview();
      const bytesP = downloadOriginal({ id: asset.id, checksum: asset.checksum }, (_f, got) => {
        if (gen !== this.photoGen) return;
        // Standalone: read from this browser, like a cached original (open-times.ts).
        const p: DownloadProgress = this.standalone ? { ...got, from: 'cache' } : got;
        original.from = p.from;
        if (p.received >= p.total && p.total > 0) original.endedAt = now();
        this.originalProgress(p);
      }, stop.signal, isRaw ? embedded.onData : undefined);
      if (!isRaw) embedded.onData(new Uint8Array(0), true);
      bytesP.then(doneDownload, () => {});
      const doneCacheRead = startMeasure('decoded cache read');
      const cacheReadStarted = now();
      let cachedMs: number | undefined;
      // A developed photo decodes faster than the cache reads.
      const decodedP = (isRaw ? readDecoded(asset.checksum) : Promise.resolve(null)).then((photo) => {
        if (photo) {
          doneCacheRead();
          cachedMs = now() - cacheReadStarted;
        }
        return photo;
      });
      const decodedKept = isRaw ? hasDecoded(asset.checksum) : Promise.resolve(false);
      decodedKept.then((kept) => {
        if (gen !== this.photoGen) return;
        // Say so before the step starts: it takes a fraction of a decode.
        const s = this.openSteps.find((x) => x.id === 'decode');
        if (kept && s && s.startedAt === null) Object.assign(s, { label: OPEN_LABELS.decodeCached, estimateMs: estimateCachedMs(times, camera, sizeGuess) });
      });
      const bothKept = Promise.all([decodedKept, hasOriginal(asset.checksum)]).then(([d, o]) => d && o);
      done = startMeasure('recipe and snapshots');
      // One listing holds the edit, its snapshots and the virtual copies.
      const listed = await getAssetMetadata({ id: asset.id }).catch(() => null);
      done();
      live();
      // The filmstrip's looks and badges go by the same listing.
      if (listed) editStates.remember(asset.id, listed);
      const items = listed ?? [];
      this.mergedHdr = items.some((i) => i.key === HDR_KEY);
      this.copies = copiesIn(items).map(copyInfo);
      let copyId = new URLSearchParams(location.search).get('copy');
      if (copyId && !this.copies.some((c) => c.id === copyId)) {
        this.notice = 'That virtual copy no longer exists; the original edit is open.';
        copyId = null;
        this.setUrlCopy(null);
      }
      this.copyId = copyId;
      const stored = storedEdit(items, copyId);
      const stepsP = stored ? storedHistory(items, copyId) : Promise.resolve(null);
      const draft = this.readOnly ? null : copyId === urlCopy ? await draftP : await drafts.get(asset.id, copyId);
      live();
      void this.showPreview(asset, stored, viewP, gen, draft, embedded.ready);
      this.snapshots = snapshotsIn(items, historyKeyFor(copyId));
      this.storedEdit = !!stored;
      // Synced settings (draft.patch) go on whatever is saved; a draft from the editor may be older than the save.
      if (draft && !draft.patch && draft.base !== savedShows(stored)) this.draftConflict = { at: draft.updatedAt };
      // Film looks kept in this browser (never downloads here).
      const looksP = fujiLooks.load();
      const lutsP = creativeLuts.load();
      if (stored) {
        this.recipe = draft ? withDraft(stored, draft) : stored;
        this.savedJson = editableJson(stored);
        if (stored.render?.assetId) this.pastRenders.add(stored.render.assetId);
      }

      // The shaders compile while this thread would otherwise wait: during the decode (in its
      // worker), or, when both are cached, while the original and the kept decode are read. Not
      // during a download: its chunks are read on this thread, and compiling blocks it.
      // Made once, for the first photo of the page; later photos reuse it.
      let renderer: Renderer | null = this.renderer;
      let compiledAt = 0;
      const makeRenderer = async (): Promise<Renderer> => {
        // The pause lets the promise chains started just before go on first.
        await new Promise((resolve) => setTimeout(resolve, 0));
        done = startMeasure('renderer');
        const r = new Renderer(canvas);
        r.onContextLost = () => (this.error = 'The graphics context was lost. Reload the page to continue.');
        done();
        compiledAt = now();
        return r;
      };
      try {
        if (!renderer && (await bothKept)) renderer = await makeRenderer();
        const bytes = await bytesP;
        live();
        endStep(this.openSteps, 'original', now());
        this.fileBytes = bytes.length;
        // The film simulation set in the camera (Fujifilm maker note); null for other files.
        this.fujiSim = isRaw ? readFujiFilmSim(bytes) : null;
        const fujiCamera = isRaw ? readFujiCamera(bytes) : null;
        this.cameraSettings = fujiCamera?.settings ?? [];
        this.cameraTags = fujiCamera?.tags ?? new Map();
        const cached = await decodedP;
        live();
        let session: PhotoSession;
        let decodeMs: number | undefined;
        let fromPreview = false;
        let heicFailure: HeicFailure | undefined;
        if (!isRaw) {
          beginStep(this.openSteps, 'decode', now(), { label: OPEN_LABELS.decodeImage, estimateMs: imageDecodeMs(bytes.length) });
          const opened = await openImageSession(asset, bytes, stop.signal);
          live();
          session = opened.session;
          fromPreview = opened.fromPreview;
          heicFailure = opened.heicFailure;
        } else if (cached) {
          beginStep(this.openSteps, 'decode', now(), { label: OPEN_LABELS.decodeCached, estimateMs: estimateCachedMs(times, camera, bytes.length) });
          session = RawSession.restore(bytes, cached.meta, cached.half);
        } else {
          const started = now();
          beginStep(this.openSteps, 'decode', started, { estimateMs: estimateDecodeMs(times, camera, bytes.length) });
          const doneDecode = startMeasure('half decode');
          // The decode takes several round trips to its worker. Compile once the worker has the
          // long one (unpacking), or a round trip waits for the compile.
          let working!: () => void;
          const workerBusy = new Promise<void>((resolve) => (working = resolve));
          const sessionP = RawSession.open(bytes, () => working(), stop.signal).then((opened) => {
            doneDecode();
            // Right after a long compile (a new browser profile: seconds), the result waited for
            // this thread, so the time says more about the compile than the decode.
            if (now() - compiledAt > 30) decodeMs = now() - started;
            return opened;
          });
          const settled = sessionP.then(
            () => {},
            () => {},
          ); // the decode's error is thrown below, after the shaders
          await Promise.race([workerBusy, settled]);
          renderer ??= await makeRenderer();
          session = await sessionP;
          live();
        }
        renderer ??= await makeRenderer();
        live();
        endStep(this.openSteps, 'decode', now());
        const showStarted = now();
        beginStep(this.openSteps, 'show', showStarted);
        this.session = session;
        this.camera = cameraInfo(session.meta);
        const looks = await looksP;
        live();
        this.defaults = photoDefaults({ make: session.meta.make, sim: this.fujiSim, looksReady: !!looks, developed: !isRaw });
        let saved = stored ?? cloneRecipe(this.defaults.recipe);
        if (!stored) {
          this.recipe = draft ? withDraft(saved, draft) : cloneRecipe(saved);
          this.savedJson = editableJson(saved);
        }

        this.renderer = renderer;
        this.renderer.setSource(session.half, this.camera);
        this.shownSource = session.half;
        this.renderer.setProfileLooks(looks ?? {});
        this.renderer.setCreativeLuts(await lutsP);
        if (this.mergedHdr) {
          // A merged HDR starts from Auto with HDR, measured on the photo (so after setSource).
          this.defaults = { ...this.defaults, recipe: withAutoHdr(renderer, this.defaults.recipe, $state.snapshot(this.autoParams) as AutoParams) };
          if (!stored) {
            saved = cloneRecipe(this.defaults.recipe);
            this.recipe = draft ? withDraft(saved, draft) : cloneRecipe(saved);
            this.savedJson = editableJson(saved);
          }
        }
        this.renderer.setPhotoDefaults(this.defaults.recipe);
        this.ai.reset();
        this.fills.reset();
        this.denoise.reset();
        const steps = await stepsP;
        live();
        this.startHistory(saved, stored ? 'Open (saved edit)' : 'Open', draft, steps);
        this.loadLens(bytes);
        this.syncHistory();
        // The AI maps kept from the last visit go into the first frame (a few tens of ms).
        await this.ai.preload(this.currentRecipe());
        live();
        this.covered = this.keptLook && !!this.previewUrl;
        this.coverJson = editableJson(this.recipe);
        this.status = 'ready';
        done = startMeasure('first render');
        this.renderNow();
        done();
        endStep(this.openSteps, 'show', now());
        this.learnOpen(original, { camera, bytes: bytes.length, decodeMs, cachedMs, showMs: now() - showStarted });
        if (!cached && session instanceof RawSession) this.keepDecoded(asset.checksum, session);
        if (!isRaw) this.showNotRawNote(asset, session, fromPreview, heicFailure);
      } catch (e) {
        if (renderer && this.renderer !== renderer) renderer.dispose();
        throw e;
      }
      // Full resolution is needed for saving and 1:1 zoom; start it in the background.
      this.startFullDecode();
      // Lightroom's settings for a JPEG assume another starting point than a RAW's.
      if (!stored && !draft && isRaw) this.checkSidecar(asset.id);
      this.offerFujiLooks();
    }
  }

  private estimateStep(id: OpenStepId, ms: number): void {
    const s = this.openSteps.find((x) => x.id === id);
    if (s && s.startedAt === null) s.estimateMs = ms;
  }

  /** Shows where the original comes from and how much of it has arrived (at most every 50 ms). */
  private originalProgress(p: DownloadProgress): void {
    const s = this.openSteps.find((x) => x.id === 'original');
    if (!s || s.endedAt !== null) return;
    if (p.from === 'cache') {
      s.label = this.standalone ? OPEN_LABELS.originalLocal : OPEN_LABELS.originalCached;
      s.estimateMs = estimateReadMs(this.openTimes, p.total);
      return;
    }
    const t = performance.now();
    const last = p.total > 0 && p.received >= p.total;
    if (!last && t - this.lastBytesShown < 50) return;
    this.lastBytesShown = t;
    const total = p.total || this.fileBytes;
    s.label = OPEN_LABELS.download;
    s.bytes = { received: p.received, total };
    if (total) s.estimateMs = estimateDownloadMs(this.openTimes, total);
  }

  /** Adds this open's step times to the averages the next open's estimates come from. */
  private learnOpen(original: { from: DownloadProgress['from'] | null; endedAt: number }, sample: Omit<OpenSample, 'infoMs' | 'download' | 'read'>): void {
    const info = this.openSteps.find((x) => x.id === 'info');
    const orig = this.openSteps.find((x) => x.id === 'original');
    const s: OpenSample = { ...sample };
    if (info?.startedAt != null && info.endedAt != null) s.infoMs = info.endedAt - info.startedAt;
    if (orig?.startedAt != null && original.endedAt > orig.startedAt) {
      const part = { bytes: sample.bytes, ms: original.endedAt - orig.startedAt };
      if (original.from === 'network') s.download = part;
      else if (original.from === 'cache') s.read = part;
    }
    // Read again: another tab may have added an open since this one started.
    this.openTimes = recordOpen(loadOpenTimes(), s);
    saveOpenTimes(this.openTimes);
  }

  /**
   * The warning for a photo that isn't a RAW: the first time in this browser, and every time it
   * opens from Immich's JPEG (the browser can't read the original), which is worth knowing per photo.
   */
  private showNotRawNote(asset: AssetResponseDto, session: PhotoSession, fromPreview: boolean, heicFailure?: HeicFailure): void {
    const seen = storageGet<boolean>(NOT_RAW_SEEN_KEY) === true;
    if (seen && !fromPreview) return;
    const text = [notRawExplanation(asset.originalFileName)];
    if (fromPreview) text.unshift(previewExplanation(asset.originalFileName, session.meta, { width: asset.width, height: asset.height }, heicFailure));
    const title = heicFailure === 'no-hevc' ? 'This device can’t decode HEIC.' : fromPreview ? 'Not the original file.' : 'Not a RAW file.';
    this.notRawNote = { title, text: text.join(' ') };
  }

  dismissNotRawNote(): void {
    this.notRawNote = null;
    storageSet(NOT_RAW_SEEN_KEY, true);
  }

  /** What an edit is made from, for messages: "RAW", or "original" for a JPEG, PNG, ... */
  get sourceWord(): string {
    return this.isRaw ? 'RAW' : 'original';
  }

  /** Keeps the half-size image for the next open of this photo, once the browser has a moment. */
  private keepDecoded(checksum: string, session: RawSession): void {
    this.decodedKept = new Promise<void>((resolve) => {
      const write = () => {
        const done = startMeasure('decoded cache write');
        void writeDecoded(checksum, session.meta, session.half).then(done).finally(resolve);
      };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(write, { timeout: 2000 });
      else setTimeout(write, 500);
    });
  }

  /**
   * Gets the photos around this one ready to open, nearest first (`ids`: the filmstrip's next and
   * previous, then two either way; no further). Their originals download now, one at a time; they
   * are decoded at half size once `decode` is true (the open photo's full-resolution decode is
   * done: two decodes at once would slow it down and need more memory).
   */
  prefetch(ids: string[], decode: boolean): void {
    // An agent's page (?agent) works on one photo: downloading its neighbours only costs time.
    if (AGENT_PAGE) return;
    this.prefetchWanted = ids.filter((id) => id !== this.asset?.id).slice(0, 4);
    if (decode) this.prefetchMayDecode = true;
    if (!canPrefetch()) return;
    this.fetchMore();
    this.decodeNeighbours();
  }

  private fetchMore(): void {
    if (this.fetching) return;
    this.fetching = true;
    void this.fetchNeighbours().finally(() => {
      this.fetching = false;
      // Photos asked for while the last one was finishing.
      if (this.prefetchWanted.some((x) => !this.prefetchTried.has(x))) this.fetchMore();
    });
  }

  /** Waits while a save runs: it renders at full size and needs the memory and the processor. */
  private async notWhileSaving(): Promise<void> {
    while (this.saving) await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  private async fetchNeighbours(): Promise<void> {
    await this.decodedKept;
    for (;;) {
      const id = this.prefetchWanted.find((x) => !this.prefetchTried.has(x));
      if (!id) return;
      this.prefetchTried.add(id);
      await this.notWhileSaving();
      const done = startMeasure('prefetch download');
      const signal = this.prefetchStop.signal;
      try {
        const checksum = await fetchNeighbour(id, signal);
        if (checksum) {
          done();
          this.prefetchFetched.set(id, checksum);
          this.decodeNeighbours();
        }
      } catch (e) {
        if (!signal.aborted) console.warn('Could not download a photo nearby ahead of time', e);
      }
    }
  }

  /** Decodes the fetched photos, nearest first, one at a time (once that is allowed). */
  private decodeNeighbours(): void {
    if (this.decoding || !this.prefetchMayDecode) return;
    this.decoding = true;
    void (async () => {
      for (;;) {
        const id = this.prefetchWanted.find((x) => this.prefetchFetched.has(x) && !this.prefetchDecodeTried.has(x));
        if (!id) return;
        this.prefetchDecodeTried.add(id);
        await this.notWhileSaving();
        const done = startMeasure('prefetch');
        const signal = this.prefetchStop.signal;
        this.decodingNeighbour = true;
        try {
          if (await decodeNeighbour(this.prefetchFetched.get(id)!, signal)) done();
        } catch (e) {
          if (!signal.aborted) console.warn('Could not decode a photo nearby ahead of time', e);
        } finally {
          this.decodingNeighbour = false;
        }
      }
    })().finally(() => {
      this.decoding = false;
      if (this.prefetchWanted.some((x) => this.prefetchFetched.has(x) && !this.prefetchDecodeTried.has(x))) this.decodeNeighbours();
    });
  }

  /** Offers the Fujifilm film looks when the photo or its saved edit would use them. */
  private offerFujiLooks(): void {
    const recipe = $state.snapshot(this.recipe) as Recipe;
    if (this.renderer?.profileMissing(recipe)) {
      this.fujiOffer = { reason: 'edit', label: profileInfo(recipe.profile).label };
      return;
    }
    const wanted = this.defaults.wanted;
    if (!wanted || this.storedEdit || this.readOnly) return;
    // Agreed to before (the browser dropped them since): fetch them again without asking.
    if (fujiLooks.consent === 'yes') void this.acceptFujiOffer();
    else if (fujiLooks.consent === 'ask') this.fujiOffer = { reason: 'camera', label: this.defaults.simLabel ?? profileInfo(wanted).label };
  }

  /** Downloads the Fujifilm film looks (the user agreed) and starts from the in-camera one. */
  async acceptFujiOffer(): Promise<void> {
    this.fujiOffer = null;
    const busy = 'Downloading the Fujifilm film looks…';
    this.notice = busy;
    try {
      this.looksArrived(await fujiLooks.download());
      if (this.notice === busy) this.notice = null;
    } catch {
      this.notice = fujiLooks.error;
    }
  }

  /** The Download button next to a film look that isn't here (asks first, like picking one). */
  async downloadFujiLooks(): Promise<void> {
    const looks = await fujiLooks.request();
    if (looks) this.looksArrived(looks);
    else this.notice = fujiLooks.error ?? FUJI_DECLINED;
  }

  dismissFujiOffer(never = false): void {
    this.fujiOffer = null;
    if (never) fujiLooks.never();
  }

  /** The film looks are here: render with them, and start an untouched photo from its in-camera look. */
  private looksArrived(looks: ProfileLooks): void {
    if (!this.renderer || !this.session) return;
    this.renderer.setProfileLooks(looks);
    this.fujiOffer = null;
    const wanted = this.defaults.wanted;
    this.defaults = photoDefaults({ make: this.session.meta.make, sim: this.fujiSim, looksReady: true, developed: !!this.session.meta.rendered });
    if (this.mergedHdr) this.defaults = { ...this.defaults, recipe: withAutoHdr(this.renderer, this.defaults.recipe, $state.snapshot(this.autoParams) as AutoParams) };
    this.renderer.setPhotoDefaults(this.defaults.recipe);
    const untouched = !this.storedEdit && !this.dirty && this.historySteps.length <= 1;
    if (wanted && untouched && !this.readOnly) {
      this.recipe = cloneRecipe(this.defaults.recipe);
      this.savedJson = editableJson(this.recipe);
      this.history.reset($state.snapshot(this.recipe) as Recipe, 'Open');
      this.syncHistory();
    }
    this.autoSamples = null;
    this.requestRender();
  }

  /**
   * The picture that stands in for the photo while it loads, the first of:
   * - the picture of its draft (drafts/), when it has one;
   * - what the editor showed last time, if the saved edit is still the same (keepViewIfPlain);
   * - the saved JPEG's preview in Immich, for a photo with a saved edit;
   * - the camera's own JPEG inside the RAW (Fujifilm RAF), which comes with the first megabytes of the file;
   * - Immich's preview of the RAW (its own conversion: brighter, more saturated, without the edit).
   * The filmstrip's look of it (switchPhoto) may show already: the same picture isn't fetched again.
   */
  private async showPreview(asset: AssetResponseDto, stored: Recipe | null, viewP: Promise<KeptView | null>, gen: number, draft: Draft | null, embedded: Promise<Blob | null>): Promise<void> {
    const show = (b: Blob, source: string) => {
      if (gen !== this.photoGen || this.status === 'ready' || source === this.previewSource) return;
      if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = URL.createObjectURL(b);
      this.previewSource = source;
    };
    if (draft?.look) return show(draft.look, draftSource(draft.recipe));
    const view = await viewP;
    const shows = viewShows(stored);
    if (view && view.shows === shows) return show(view.image, viewSource(shows));
    for (const id of [stored?.render?.assetId, asset.id]) {
      if (!id || gen !== this.photoGen) continue;
      if (id === asset.id) {
        // The camera's JPEG replaces Immich's conversion of the RAW, which the filmstrip may have put up already (not an edit's look).
        const camera = await embedded;
        if (camera && gen === this.photoGen && (this.previewSource === null || this.previewSource === previewSource(id))) return show(camera, embeddedSource(asset.checksum));
        if (gen !== this.photoGen) return;
      }
      if (this.previewSource === previewSource(id)) return;
      const b = await fetch(apiUrl(`/assets/${id}/thumbnail?size=preview`), { headers: authHeaders(), credentials: 'same-origin' })
        .then((r) => (r.ok ? r.blob() : null))
        .catch(() => null);
      // The saved JPEG may be gone (deleted in Immich): then the RAW's preview.
      if (b) return show(b, previewSource(id));
    }
  }

  /**
   * Keeps what the photo looks like for the loading screen of its next open. Called right after
   * a render, while the canvas still holds it (it is cleared once shown). Only a plain view of the
   * saved edit counts, with the lens profile and any AI masks in place, and only once per state.
   */
  private keepViewIfPlain(): void {
    const a = this.asset;
    const canvas = this.canvas;
    if (!a || !canvas || this.dirty || !this.plainView()) return;
    const key = `${a.checksum}|${this.savedJson}`;
    if (key === this.viewKept) return;
    this.viewKept = key;
    const shows = this.storedEdit || this.savedRenderId ? this.savedJson : 'unedited';
    const checksum = a.checksum;
    canvas.toBlob((b) => b && void keepView(checksum, shows, b), 'image/jpeg', 0.85);
  }

  /** The cover goes once the photo is fully drawn, or the edit shown changed. */
  private uncoverIfDrawn(): void {
    if (!this.covered) return;
    if (editableJson(this.currentRecipe()) !== this.coverJson || this.drawn()) this.covered = false;
  }

  /** The view changed (a tool, Before, zoom…): the photo shows as it is now, cover or not. */
  uncover(): void {
    this.covered = false;
  }

  /** Nothing the photo needs is still on its way: AI maps, Lens Blur's depth, lens profile, spot fills. */
  private drawn(): boolean {
    return !this.lensInfo.searching && !this.fills.working && this.ai.depth?.state !== 'working' && !Object.values(this.ai.status).some((s) => s.state === 'working');
  }

  /** What the photo still waits for while covered, for the note under it. */
  get finishing(): string {
    if (Object.values(this.ai.status).some((s) => s.state === 'working') || this.ai.depth?.state === 'working') {
      const p = this.ai.progress;
      return p?.kind === 'download' && p.total > 0 ? `${p.label} ${Math.round((p.loaded / p.total) * 100)} %` : (p?.label ?? 'Applying AI masks…');
    }
    if (this.lensInfo.searching) return 'Looking up the lens profile…';
    if (this.fills.working) return 'Removing spots…';
    return 'Drawing the photo…';
  }

  /** The canvas shows the whole photo as edited: no before view, overlay, zoom, or work still to come in. */
  private plainView(): boolean {
    if (this.previewRecipe || this.before || this.clipping || this.maskView !== 'none') return false;
    if (this.masking.overlayMask || this.wholeView || this.zoom.on) return false;
    return !this.lensInfo.searching && !this.fills.working && !Object.values(this.ai.status).some((s) => s.state === 'working');
  }

  // ---------------------------------------------------------------- drafts

  /** Writes the open edit's draft now (leaving it, or the page); resolves once it is stored. */
  keepDraft(): Promise<void> {
    return this.draftKeeper.keep();
  }

  /** Back to the saved edit (or the photo's defaults): the draft goes. */
  discardDraft(): void {
    this.draftConflict = null;
    if (this.dirty) {
      this.applyEditable(JSON.parse(this.savedJson) as ReturnType<typeof editable>);
      this.pendingLabel = 'Discard draft';
      this.commit();
    }
    void this.draftKeeper.drop();
  }

  /** The draft stays, though the saved edit changed since it was made (draftConflict). */
  keepOlderDraft(): void {
    this.draftConflict = null;
    void this.draftKeeper.rewrite();
  }

  /**
   * Sync Settings: the chosen groups of the open edit's settings go onto these other photos as
   * drafts (drafts/sync.ts); Save drafts puts them in Immich.
   */
  async syncSettings(assetIds: readonly string[], groups: GroupId[]): Promise<void> {
    const open = this.asset?.id;
    const targets = assetIds.filter((id) => id !== open);
    if (!targets.length || !groups.length || this.readOnly) return;
    this.commit();
    const patch = pickGroups($state.snapshot(this.recipe) as Recipe, groups);
    const deps = { draft: (id: string) => drafts.get(id, null), put: (d: Omit<Draft, 'key'>) => drafts.put(d) };
    let synced = 0;
    const failed: string[] = [];
    for (const id of targets) {
      try {
        await syncInto(id, patch, deps);
        looks.forget(id);
        synced++;
      } catch (e) {
        failed.push(errorMessage(e));
      }
    }
    const photos = (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`;
    this.notice = `Settings synced to ${photos(synced)} as drafts; Save drafts in the filmstrip puts them in Immich.${failed.length ? ` ${photos(failed.length)} failed: ${failed[0]}` : ''}`;
  }

  /**
   * Saves the drafts of these photos to Immich: the open photo's with save(), the others one at a
   * time like an album export, while the editor waits (each needs a full-resolution decode).
   * True when every one of them was saved.
   */
  async saveDrafts(assetIds: ReadonlySet<string>): Promise<boolean> {
    if (this.saving) return false;
    // A photo still opening: once it is open (or failed), so its decode and the saves don't overlap.
    while (this.status === 'loading') await new Promise((resolve) => setTimeout(resolve, 250));
    await this.keepDraft();
    const open = this.status === 'ready' ? this.asset?.id : undefined;
    if (open && assetIds.has(open) && this.dirty && !this.readOnly && !(await this.save())) return false;
    const others = (await drafts.list()).filter((d) => assetIds.has(d.assetId) && !(d.assetId === open && d.copyId === this.copyId));
    if (!others.length) return true;
    const stop = new AbortController();
    const cancel = () => stop.abort();
    const total = others.length;
    let at = 0;
    let name = '';
    const show = (label: string, fraction: number) => (this.saving = { label: `Saving drafts, ${at + 1} of ${total}: ${name}${label ? ` (${label})` : ''}`, fraction: (at + fraction) / total, cancel });
    show('', 0);
    const raws = new RawRenderer();
    try {
      // Never two big decodes at once: the open photo's full resolution and the neighbours' first.
      // Only a neighbour decode that runs: the next one waits for the save (notWhileSaving), and
      // waiting for it here would wait forever.
      while (this.fullStatus === 'decoding' || this.decodingNeighbour) await new Promise((resolve) => setTimeout(resolve, 500));
      const preset = structuredClone($state.snapshot(this.exportSettings.presets[this.exportSettings.immichPreset]) as ExportPreset);
      const settings = $state.snapshot(this.exportSettings.save) as SaveSettings;
      const result = await saveEach(
        others,
        async (draft, i) => {
          at = i;
          name = '';
          const warnings = await saveDraftPhoto(draft, {
            raws,
            preset,
            settings,
            copyright: this.exportSettings.copyright,
            fallbackOwner: this.ownerName(),
            local: this.standalone,
            historyFor: (d) => {
              const kept = this.histories.get(d.key);
              return kept && kept.json === editableJson(d.recipe) ? kept.history.entries() : null;
            },
            onStep: (s, f, n) => {
              name = n;
              show(STEP_LABEL[s as keyof typeof STEP_LABEL] ?? '', s === 'download' || s === 'queued' ? 0 : f);
            },
          });
          await drafts.remove(draft.assetId, draft.copyId);
          editStates.forget(draft.assetId);
          looks.forget(draft.assetId);
          return warnings;
        },
        stop.signal,
      );
      this.notice = describeDraftsSaved(result, this.standalone ? 'in this browser' : 'to Immich');
      return !result.cancelled && !result.failed.length;
    } finally {
      raws.dispose();
      this.saving = null;
    }
  }

  private startFullDecode(): void {
    if (!this.session || this.fullStatus === 'decoding' || this.fullStatus === 'ready') return;
    this.fullStatus = 'decoding';
    const session = this.session;
    const started = performance.now();
    // A linear DNG's full image comes with the half-size decode: nothing to time.
    const timed = !this.session.fullStarted;
    this.fullEta = { startedAt: started, estimateMs: estimateFullMs(this.openTimes, this.cameraKey, this.fileBytes) };
    session
      .full()
      .then((img) => {
        // Another photo is open now (this decode was stopped, or finished just before).
        if (this.session !== session) return;
        this.fullImage = img;
        this.fullStatus = 'ready';
        this.fullEta = null;
        if (timed) {
          this.openTimes = recordFull(loadOpenTimes(), this.cameraKey, this.fileBytes, performance.now() - started);
          saveOpenTimes(this.openTimes);
        }
        if (this.notice === HALF_SIZE_NOTICE) this.notice = null;
        // Fringes are a pixel or two wide: measure them again at full resolution.
        this.measureCA();
        if (this.zoom.on) this.requestRender();
      })
      .catch((e) => {
        if (this.session !== session) return;
        console.error('Full-resolution decode failed', e);
        this.fullStatus = 'error';
        this.fullEta = null;
        if (this.notice === HALF_SIZE_NOTICE) this.notice = FULL_FAILED_NOTICE;
      });
  }

  /** Offers the RAW's Lightroom settings (XMP sidecar), if Immich has one with crs: data. */
  private async checkSidecar(assetId: string): Promise<void> {
    if (this.standalone) return;
    try {
      const files = await searchAssetFiles({ assetId, $type: AssetFileType.Sidecar });
      const file = files[0];
      if (!file) return;
      const text = await (await downloadAssetFile({ id: file.id })).text();
      // Another photo was opened meanwhile.
      if (this.asset?.id !== assetId) return;
      if (!isLightroomSidecar(text)) return;
      const crs = parseXmp(text);
      if (!crs) return;
      const result = crsToPatch(crs, this.cropContext() ?? undefined);
      if (!result.applied.length) return;
      this.sidecarOffer = {
        patch: result.patch,
        applied: result.applied.length,
        unmapped: result.unmapped.length,
        warnings: result.warnings,
      };
    } catch (e) {
      console.warn('Sidecar check failed', e);
    }
  }

  /** Image size after the camera orientation only (what Lightroom crop import/export expects). */
  cropContext(): { flip: number; uprightWidth: number; uprightHeight: number } | null {
    const r = this.renderer;
    if (!r || !this.camera) return null;
    const { w, h } = uprightSize(r.proxyWidth, r.proxyHeight, quarterTurnsFromFlip(this.camera.flip));
    return { flip: this.camera.flip, uprightWidth: w, uprightHeight: h };
  }

  /** Turns a Lightroom .xmp preset into a settings patch (for the Presets panel import). */
  parseXmpPreset(text: string, filename: string): { name: string; patch: SettingsPatch } | null {
    const crs = parseXmp(text);
    if (!crs) return null;
    const result = crsToPatch(crs, this.cropContext() ?? undefined);
    if (!result.applied.length) return null;
    return { name: crs.name ?? filename.replace(/\.xmp$/i, ''), patch: result.patch };
  }

  applySidecar(): void {
    const offer = this.sidecarOffer;
    this.sidecarOffer = null;
    if (offer) this.applyPatch(offer.patch, 'Lightroom settings');
  }

  dismissSidecar(): void {
    this.sidecarOffer = null;
  }

  useApiKey(key: string): void {
    setApiKey(key.trim() || null);
    location.reload();
  }

  private fail(e: unknown): void {
    console.error(e);
    this.error = e instanceof Error ? e.message : String(e);
    this.status = 'error';
  }

  // ---------------------------------------------------------------- rendering

  requestRender(): void {
    this.draftKeeper.changed();
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.renderNow();
    });
  }

  private currentRecipe(): Recipe {
    return this.previewRecipe ?? ($state.snapshot(this.recipe) as Recipe);
  }

  private renderNow(): void {
    const renderer = this.renderer;
    if (!renderer || this.status !== 'ready') return;
    try {
      this.syncLens();
      const recipe = this.currentRecipe();
      this.ai.sync(recipe);
      this.fills.sync(recipe);
      // AI Denoise: the decode with the Amount of its denoised version (or the decode as it is).
      const px = this.session ? this.denoise.sources(recipe.detail.aiDenoise, this.session.half, this.fullImage) : null;
      if (px && px.half !== this.shownSource) {
        renderer.replaceSourcePixels(px.half);
        this.shownSource = px.half;
      }
      const opts = { before: this.before, clipping: this.clipping, maskView: this.maskView, maskOverlay: this.masking.overlayMask };
      if (this.zoom.on && !this.wholeView && this.session) {
        const vp = this.viewport;
        // Up to 50 % the half-size decode has a pixel for every screen pixel, and it is a
        // quarter of the full image to upload. (Further out the renderer uses its preview.)
        const source = this.zoom.scale <= 0.5 || !px?.full ? px!.half : px.full;
        renderer.renderZoom(recipe, source, {
          cx: this.zoom.cx,
          cy: this.zoom.cy,
          scale: this.zoom.scale,
          width: Math.max(1, Math.round(vp.width * vp.dpr)),
          height: Math.max(1, Math.round(vp.height * vp.dpr)),
        }, opts);
      } else {
        const f = renderer.render(recipe, { mode: this.wholeView ? 'crop' : 'edit', ...opts });
        if (f.width !== this.frame.width || f.height !== this.frame.height) this.frame = { width: f.width, height: f.height };
        this.keepViewIfPlain();
      }
      this.uncoverIfDrawn();
      this.viewVersion++;
      this.scheduleHistogram();
    } catch (e) {
      this.fail(e);
    }
  }

  private scheduleHistogram(): void {
    if (this.histogramTimer) return;
    const wait = Math.max(0, 120 - (performance.now() - this.lastHistogram));
    this.histogramTimer = setTimeout(() => {
      this.histogramTimer = null;
      this.lastHistogram = performance.now();
      const r = this.renderer;
      if (!r || this.status !== 'ready') return;
      // While zoomed the canvas shows a region; the histogram is of the whole image.
      if (this.zoom.on && !this.wholeView) {
        r.render(this.currentRecipe(), { mode: 'edit', before: this.before, present: false });
        this.navigatorImage = navigatorImage(r, this.frame, this.viewport.dpr);
      } else if (this.masking.overlayMask) r.render(this.currentRecipe(), { mode: 'edit', before: this.before, present: false });
      if (this.scope === 'histogram') {
        this.histogram = r.histogram();
      } else {
        const img = r.scopeImage(SCOPE_SAMPLE_WIDTH[this.scope]);
        this.scopeData = img && scopeOf(this.scope, img);
      }
    }, wait);
  }

  setScope(kind: ScopeKind): void {
    if (this.scope === kind) return;
    this.scope = kind;
    this.scopeData = null;
    storageSet(SCOPE_KEY, kind);
    this.scheduleHistogram();
  }

  // ---------------------------------------------------------------- editing

  private syncHistory(): void {
    const { steps, index } = this.history.list();
    this.historySteps = steps;
    this.historyIndex = index;
    this.canUndo = this.history.canUndo;
    this.canRedo = this.history.canRedo;
  }

  private changed(commit: boolean, label?: string): void {
    // Refine Saturation 100 (set, pasted or from a preset) is no setting at all: as saved.
    tidyToneCurve(this.recipe.toneCurve);
    if (label) this.pendingLabel = label;
    if (commit) this.commit();
    this.requestRender();
  }

  /** Call when a gesture ends (slider released, key up, menu choice). */
  commit(): void {
    this.history.commit($state.snapshot(this.recipe) as Recipe, this.pendingLabel);
    this.syncHistory();
  }

  private applyEditable(state: ReturnType<typeof editable> | null): void {
    if (!state) return;
    // A step without an optional field (a LUT, Lens Blur, spots) had none: take it off.
    for (const k of EDITABLE_KEYS) if (!(k in state)) delete (this.recipe as unknown as Record<string, unknown>)[k];
    Object.assign(this.recipe, structuredClone(state));
    this.syncHistory();
    this.requestRender();
  }

  value(spec: ParamSpec): number {
    if ((spec === PARAMS.temp || spec === PARAMS.tint) && this.recipe.wb.mode === 'asShot' && this.camera) {
      return spec === PARAMS.temp ? this.camera.asShot.temp : this.camera.asShot.tint;
    }
    // An optional setting that isn't there is at its default (Refine Saturation).
    return (getPath(this.recipe, spec.path) as number | undefined) ?? spec.default;
  }

  setParam(spec: ParamSpec, value: number, commit = false): void {
    if (this.readOnlyGuard()) return;
    if ((spec === PARAMS.temp || spec === PARAMS.tint) && this.recipe.wb.mode === 'asShot') {
      this.recipe.wb.mode = 'custom';
      if (this.camera) {
        this.recipe.wb.temp = this.camera.asShot.temp;
        this.recipe.wb.tint = this.camera.asShot.tint;
      }
    }
    const v = clampParam(spec, value);
    setPath(this.recipe, spec.path, v);
    if (spec === PARAMS.angle) this.fitCropAfterRotate();
    else if (spec.path.startsWith('transform.') && this.recipe.transform.constrain) this.constrainCrop();
    this.changed(commit, historyLabel(spec, v));
  }

  /** The tone sliders Auto sets, in Lightroom's order. */
  static readonly AUTO_SPECS: ParamSpec[] = [PARAMS.exposure, PARAMS.contrast, PARAMS.highlights, PARAMS.shadows, PARAMS.whites, PARAMS.blacks];

  /**
   * Lightroom's Auto: measures the photo and sets Exposure, Contrast, Highlights, Shadows,
   * Whites and Blacks (one history step). With `only`, sets just that slider (Shift+double-click).
   * `amend` replaces the previous Auto step (used when the Auto settings change).
   */
  autoTone(only?: ParamSpec, amend = false): void {
    if (this.readOnlyGuard() || !this.renderer || this.status !== 'ready') return;
    const recipe = $state.snapshot(this.recipe) as Recipe;
    const auto = autoTone(this.toneSamples(recipe), {
      whitePoint: this.renderer.profileWhitePoint(recipe),
      params: $state.snapshot(this.autoParams) as AutoParams,
      hdr: recipe.basic.hdr,
    });
    const specs = only ? [only] : Editor.AUTO_SPECS;
    for (const spec of specs) {
      const key = spec.path.split('.')[1] as keyof typeof auto;
      if (key in auto) setPath(this.recipe, spec.path, clampParam(spec, auto[key]));
    }
    const label = only ? `Auto ${historyLabel(only, getPath(this.recipe, only.path) as number)}` : 'Auto Tone';
    const after = $state.snapshot(this.recipe) as Recipe;
    if (amend) {
      this.pendingLabel = label;
      this.history.amend(after, label);
      this.syncHistory();
      this.requestRender();
    } else {
      this.changed(true, label);
    }
    this.autoApplied = only ? null : editableJson(after);
  }

  /** Auto for the HDR slider alone (Shift+double-click): the amount that fits the photo's range. */
  autoHdrAmount(): void {
    if (this.readOnlyGuard() || !this.renderer || this.status !== 'ready') return;
    const recipe = $state.snapshot(this.recipe) as Recipe;
    const v = clampParam(PARAMS.hdr, autoHdr(this.toneSamples(recipe), { whitePoint: this.renderer.profileWhitePoint(recipe), params: $state.snapshot(this.autoParams) as AutoParams }));
    setPath(this.recipe, PARAMS.hdr.path, v);
    this.changed(true, `Auto ${historyLabel(PARAMS.hdr, v)}`);
  }

  /** What Auto measures. Cached: only white balance, crop, profile and calibration change it. */
  private toneSamples(recipe: Recipe): Float32Array {
    const key = canonicalJson({ ...editable(recipe), basic: undefined, toneCurve: undefined, detail: undefined, looks: fujiLooks.version });
    if (this.autoSamples?.key !== key) this.autoSamples = { key, samples: this.renderer!.toneSamples(recipe) };
    return this.autoSamples.samples;
  }

  /** Changes one Auto setting; re-applies Auto right away if it was the last thing done. */
  setAutoParam(key: keyof AutoParams, value: number): void {
    const spec = AUTO_PARAM_SPECS.find((s) => s.key === key);
    if (!spec) return;
    this.autoParams[key] = clampParam(spec, value);
    this.autoParamsChanged();
  }

  resetAutoParams(): void {
    Object.assign(this.autoParams, DEFAULT_AUTO_PARAMS);
    this.autoParamsChanged();
  }

  private autoParamsChanged(): void {
    storageSet(AUTO_PARAMS_KEY, $state.snapshot(this.autoParams));
    if (this.autoApplied && this.autoApplied === editableJson($state.snapshot(this.recipe) as Recipe)) this.autoTone(undefined, true);
  }

  /** True while the last step is a full Auto, so changing the Auto settings updates the photo. */
  get autoLive(): boolean {
    return !!this.autoApplied && this.autoApplied === editableJson(this.recipe);
  }

  /** Resets a set of sliders (a panel section) as one history step. */
  resetParams(specs: ParamSpec[], label: string): void {
    if (this.readOnlyGuard()) return;
    for (const s of specs) setPath(this.recipe, s.path, s.default);
    this.changed(true, label);
  }

  /** Color Grading wheel drag: hue and saturation change together. */
  setWheel(wheel: Wheel, hue: number, sat: number, commit = false): void {
    if (this.readOnlyGuard()) return;
    const w = this.recipe.colorGrading[wheel];
    w.hue = Math.round(clampParam(GRADING_PARAMS[wheel].hue, ((hue % 360) + 360) % 360)) % 360;
    w.sat = Math.round(clampParam(GRADING_PARAMS[wheel].sat, sat));
    this.changed(commit, `Color Grading: ${WHEEL_LABELS[wheel]} ${w.hue}° / ${w.sat}`);
  }

  // ---------------------------------------------------------------- targeted adjustment

  setTatTarget(target: TatTarget): void {
    this.tatTarget = target;
  }

  private tatSpecs(): ParamSpec[] {
    const t = this.recipe.profile === 'monochrome' ? 'bw' : this.tatTarget === 'bw' ? 'saturation' : this.tatTarget;
    const table = t === 'bw' ? BW_PARAMS : MIXER_PARAMS[t];
    return BANDS.map((b) => table[b]);
  }

  /**
   * Starts a targeted adjustment at a point of the view (0..1): the colour under the
   * pointer decides which bands move, and by how much (Lightroom's TAT).
   */
  beginTargeted(x: number, y: number): boolean {
    if (this.readOnlyGuard() || !this.renderer) return false;
    const rgb = this.renderer.sampleDisplay(x, y);
    if (!rgb) return false;
    const specs = this.tatSpecs();
    const weights = bandWeights(displayHue(rgb));
    this.tatDrag = { specs, weights, start: specs.map((s) => getPath(this.recipe, s.path) as number) };
    return true;
  }

  /** dy: CSS pixels moved since the start (up is negative = increase). */
  dragTargeted(dy: number): void {
    const d = this.tatDrag;
    if (!d) return;
    const amount = -dy * 0.5;
    const top = Math.max(...d.weights);
    let main = 0;
    d.specs.forEach((s, i) => {
      if (d.weights[i]! < 0.01) return;
      setPath(this.recipe, s.path, Math.round(clampParam(s, d.start[i]! + (amount * d.weights[i]!) / top)));
      if (d.weights[i]! > d.weights[main]!) main = i;
    });
    const s = d.specs[main]!;
    this.changed(false, `${historyLabel(s, getPath(this.recipe, s.path) as number)} (targeted)`);
  }

  endTargeted(): void {
    if (!this.tatDrag) return;
    this.tatDrag = null;
    this.commit();
  }

  /** Names of the bands the colour at (x, y) belongs to, for the tool's hint. */
  bandsAt(x: number, y: number): string | null {
    const rgb = this.renderer?.sampleDisplay(x, y);
    if (!rgb) return null;
    const w = bandWeights(displayHue(rgb));
    return BANDS.filter((_, i) => w[i]! >= 0.2).map((b) => BAND_LABELS[b]).join(' / ');
  }

  resetParam(spec: ParamSpec): void {
    if (spec === PARAMS.temp || spec === PARAMS.tint) return this.setWbMode('asShot');
    // The photo's own starting value (a JPEG starts without sharpening, ...).
    const start = getPath(this.defaults.recipe, spec.path);
    this.setParam(spec, typeof start === 'number' ? start : spec.default, true);
  }

  /** Lens Blur on (with its defaults) or off. */
  setLensBlurOn(on: boolean): void {
    if (this.readOnlyGuard() || on === !!this.recipe.lensBlur) return;
    if (on) this.recipe.lensBlur = structuredClone(LENS_BLUR_DEFAULT);
    else delete this.recipe.lensBlur;
    this.changed(true, on ? 'Lens Blur: On' : 'Lens Blur: Off');
  }

  /** Lens Blur's in-focus depths (0 near .. 100 far), kept in order. */
  setLensBlurFocus(lo: number, hi: number, commit = false): void {
    const lb = this.recipe.lensBlur;
    if (!lb || this.readOnlyGuard()) return;
    const q = (v: number) => Math.round(Math.min(100, Math.max(0, v)) * 2) / 2;
    lb.focus = [q(Math.min(lo, hi)), q(Math.max(lo, hi))];
    this.changed(commit, `Lens Blur: Focus ${Math.round(lb.focus[0])}–${Math.round(lb.focus[1])}`);
  }

  setLensBlurBokeh(bokeh: 'circle' | 'hexagon'): void {
    const lb = this.recipe.lensBlur;
    if (!lb || this.readOnlyGuard() || lb.bokeh === bokeh) return;
    lb.bokeh = bokeh;
    this.changed(true, `Lens Blur: ${bokeh === 'hexagon' ? 'Hexagon' : 'Circle'}`);
  }

  /** Puts a creative LUT from this browser's library on the photo, or takes it off (null). */
  setCreativeLut(entry: LutEntry | null): void {
    if (this.readOnlyGuard()) return;
    if (!entry) {
      if (!this.recipe.lut) return;
      delete this.recipe.lut;
      this.changed(true, 'Creative LUT: None');
      return;
    }
    if (this.recipe.lut?.id === entry.id) return;
    this.recipe.lut = { id: entry.id, name: entry.name, amount: this.recipe.lut?.amount ?? LUT_AMOUNT.default };
    this.changed(true, `Creative LUT: ${entry.name}`);
  }

  /** Imports .cube files into the library; the last one goes on the photo. */
  async importCreativeLuts(files: Iterable<File>): Promise<void> {
    let last: LutEntry | null = null;
    const problems: string[] = [];
    for (const f of files) {
      try {
        last = await creativeLuts.importFile(f);
      } catch (e) {
        problems.push(e instanceof Error ? e.message : String(e));
      }
    }
    this.creativeLutsChanged();
    if (last && !this.readOnly) this.setCreativeLut(last);
    if (problems.length) this.notice = problems.join(' ');
  }

  /** Removes a LUT from this browser's library (the photo keeps naming it). */
  async removeCreativeLut(id: string): Promise<void> {
    try {
      await creativeLuts.remove(id);
    } catch (e) {
      this.notice = `The LUT could not be removed: ${e instanceof Error ? e.message : String(e)}`;
    }
    this.creativeLutsChanged();
  }

  /** The library changed: render with what it has now. */
  private creativeLutsChanged(): void {
    this.renderer?.setCreativeLuts(creativeLuts.map);
    this.requestRender();
  }

  async setProfile(id: ProfileId): Promise<void> {
    if (this.readOnlyGuard()) return;
    if (profileInfo(id).download && !fujiLooks.looks) {
      const looks = await fujiLooks.request();
      if (!looks) {
        this.notice = fujiLooks.error ?? FUJI_DECLINED;
        return;
      }
      this.looksArrived(looks);
    }
    this.recipe.profile = id;
    // The offer was about the edit's film look, which is gone now.
    if (this.fujiOffer?.reason === 'edit' && !profileInfo(id).download) this.fujiOffer = null;
    this.changed(true, `Profile: ${profileInfo(id).label}`);
  }

  setWbMode(mode: 'asShot' | 'custom'): void {
    if (this.readOnlyGuard()) return;
    if (mode === 'custom' && this.recipe.wb.mode === 'asShot' && this.camera) {
      this.recipe.wb.temp = this.camera.asShot.temp;
      this.recipe.wb.tint = this.camera.asShot.tint;
    }
    this.recipe.wb.mode = mode;
    this.changed(true, mode === 'asShot' ? 'White Balance: As Shot' : 'White Balance: Custom');
  }

  /** White-balance picker: make the clicked point (0..1 in the view) neutral. */
  pickWhiteBalance(x: number, y: number): void {
    const s = this.renderer?.previewToSource(x, y, $state.snapshot(this.recipe) as Recipe);
    const half = this.session?.half;
    if (!s || !half || !this.camera) return;
    const rgb = sampleSource(half, s, 2);
    if (!rgb) return;
    const tt = tempTintForNeutral(rgb, this.camera);
    this.recipe.wb.mode = 'custom';
    this.recipe.wb.temp = Math.round(clampParam(PARAMS.temp, tt.temp));
    this.recipe.wb.tint = Math.round(clampParam(PARAMS.tint, tt.tint));
    this.tool = 'edit';
    this.changed(true, `White Balance: ${this.recipe.wb.temp} K / ${formatParam(PARAMS.tint, this.recipe.wb.tint)}`);
  }

  /** Auto white balance (Ctrl+Shift+U): Temp and Tint of the light the photo was taken in, from its grey surfaces. */
  autoWhiteBalance(): void {
    if (this.readOnlyGuard() || this.status !== 'ready') return;
    const half = this.session?.half;
    if (!half || !this.camera) return;
    const tt = autoWhiteBalance(half, this.camera);
    if (!tt) {
      this.notice = 'Auto white balance found nothing to go by: the photo is all clipped or black.';
      return;
    }
    this.recipe.wb.mode = 'custom';
    this.recipe.wb.temp = Math.round(clampParam(PARAMS.temp, tt.temp) / 10) * 10;
    this.recipe.wb.tint = Math.round(clampParam(PARAMS.tint, tt.tint));
    this.changed(true, `Auto White Balance: ${this.recipe.wb.temp} K / ${formatParam(PARAMS.tint, this.recipe.wb.tint)}`);
  }

  setCurvePoints(channel: CurveChannel, points: CurvePoint[], commit = false): void {
    if (this.readOnlyGuard()) return;
    this.recipe.toneCurve.point[channel] = points.map((p) => [Math.round(p[0]), Math.round(p[1])] as CurvePoint);
    this.changed(commit, channel === 'master' ? 'Tone Curve' : `Tone Curve: ${channel[0]!.toUpperCase()}${channel.slice(1)}`);
  }

  /** One of Lightroom's point curves (Linear, Medium Contrast, Strong Contrast) as the master curve. */
  setCurvePreset(name: CurvePresetName): void {
    if (this.readOnlyGuard()) return;
    this.recipe.toneCurve.point.master = CURVE_PRESETS[name].map(([x, y]) => [x, y] as CurvePoint);
    this.changed(true, `Tone Curve: ${name}`);
  }

  resetToneCurve(): void {
    if (this.readOnlyGuard()) return;
    this.recipe.toneCurve = defaultRecipe().toneCurve;
    this.changed(true, 'Reset Tone Curve');
  }

  resetAll(): void {
    if (this.readOnlyGuard()) return;
    const fresh = cloneRecipe(this.defaults.recipe);
    Object.assign(this.recipe, editable(fresh));
    this.cropAuto = true;
    this.changed(true, 'Reset');
  }

  /** The photo's starting settings (Reset goes back to these): what "unedited" means for it. */
  startingRecipe(): Recipe {
    return cloneRecipe(this.defaults.recipe);
  }

  /**
   * Whether these parts of the edit differ from the photo's starting settings: a panel's dot and
   * its Reset (Section). White balance As Shot counts as unchanged, whatever Temp and Tint hold.
   */
  changedFrom(keys: readonly string[]): boolean {
    const now = this.recipe as unknown as Record<string, unknown>;
    const start = this.defaults.recipe as unknown as Record<string, unknown>;
    const plain = (k: string, v: unknown) => (k === 'wb' && (v as WhiteBalance | undefined)?.mode === 'asShot' ? 'asShot' : canonicalJson(v ?? null));
    return keys.some((k) => plain(k, now[k]) !== plain(k, start[k]));
  }

  /** Applies a preset / pasted settings / Lightroom import as one history step. */
  applyPatch(patch: SettingsPatch, label: string): void {
    if (this.readOnlyGuard()) return;
    this.previewRecipe = null;
    // Patches often come from $state (presets list, sidecar offer): structuredClone can't
    // copy those proxies, so take a plain snapshot. normalizeRecipe clamps imported values.
    const plain = $state.snapshot(patch) as SettingsPatch;
    const next = normalizeRecipe(applyPatch($state.snapshot(this.recipe) as Recipe, plain));
    Object.assign(this.recipe, editable(next));
    this.changed(true, label);
  }

  /** Applies a preset; its Amount can then be turned down until something else changes. */
  applyPreset(patch: SettingsPatch, name: string): void {
    if (this.readOnlyGuard()) return;
    const before = $state.snapshot(this.recipe) as Recipe;
    this.applyPatch(patch, `Preset: ${name}`);
    const after = $state.snapshot(this.recipe) as Recipe;
    this.presetApplied = { name, before, after, amount: PRESET_AMOUNT.default, shows: editableJson(after) };
  }

  /** The preset applied last, while the photo still shows it at its Amount (for the slider). */
  get presetAmount(): { name: string; amount: number } | null {
    const p = this.presetApplied;
    return p && p.shows === editableJson(this.recipe) ? { name: p.name, amount: p.amount } : null;
  }

  /** Moves the Amount of the preset applied last (live; commit with commitPresetAmount). */
  setPresetAmount(value: number): void {
    const p = this.presetApplied;
    if (!p || this.readOnlyGuard() || p.shows !== editableJson($state.snapshot(this.recipe) as Recipe)) return;
    const amount = clampParam(PRESET_AMOUNT, Math.round(value));
    const next = blendRecipes(p.before, p.after, amount / 100);
    Object.assign(this.recipe, editable(next));
    // Raw state: replaced, not changed in place (the recipes inside stay plain for structuredClone).
    this.presetApplied = { ...p, amount, shows: editableJson(next) };
    this.requestRender();
  }

  /** The Amount slider was let go: the preset's history step now has this Amount. */
  commitPresetAmount(): void {
    const p = this.presetApplied;
    if (!p) return;
    const label = p.amount === 100 ? `Preset: ${p.name}` : `Preset: ${p.name} (${p.amount} %)`;
    this.history.amend($state.snapshot(this.recipe) as Recipe, label);
    this.syncHistory();
  }

  /** Live preview of a patch (preset hover); null ends the preview. */
  previewPatch(patch: SettingsPatch | null): void {
    this.previewRecipe = patch ? normalizeRecipe(applyPatch($state.snapshot(this.recipe) as Recipe, $state.snapshot(patch) as SettingsPatch)) : null;
    this.requestRender();
  }

  undo(): void {
    this.applyEditable(this.history.undo($state.snapshot(this.recipe) as Recipe, this.pendingLabel));
  }

  redo(): void {
    this.applyEditable(this.history.redo());
  }

  jumpToHistory(index: number): void {
    this.history.commit($state.snapshot(this.recipe) as Recipe, this.pendingLabel);
    this.applyEditable(this.history.jump(index));
  }

  // ---------------------------------------------------------------- copy / paste / snapshots

  copySettings(groups: GroupId[]): void {
    storageSet(CLIPBOARD_KEY, pickGroups($state.snapshot(this.recipe) as Recipe, groups));
    this.hasClipboard = true;
    this.notice = 'Settings copied.';
  }

  pasteSettings(): void {
    const patch = storageGet<SettingsPatch>(CLIPBOARD_KEY);
    if (patch) this.applyPatch(patch, 'Paste Settings');
  }

  /** Lightroom's "Paste from previous": the settings of the last photo saved in this browser. */
  pastePrevious(): void {
    const patch = storageGet<SettingsPatch>(PREVIOUS_KEY);
    if (patch) this.applyPatch(patch, 'Paste from Previous');
  }

  private async storeSnapshots(): Promise<void> {
    if (!this.asset || this.readOnly) return;
    try {
      await updateAssetMetadata({
        id: this.asset.id,
        assetMetadataUpsertDto: { items: [{ key: historyKeyFor(this.copyId), value: { schema: 1, snapshots: $state.snapshot(this.snapshots) } }] },
      });
    } catch (e) {
      this.notice = `Couldn't store snapshots: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  createSnapshot(name: string): void {
    if (this.readOnlyGuard()) return;
    this.snapshots = [
      { id: newId(), name: name.trim() || new Date().toLocaleString(), createdAt: new Date().toISOString(), state: editableJson($state.snapshot(this.recipe) as Recipe) },
      ...this.snapshots,
    ];
    this.storeSnapshots();
  }

  applySnapshot(id: string): void {
    const s = this.snapshots.find((x) => x.id === id);
    if (!s || this.readOnlyGuard()) return;
    // Older snapshots lack newer settings; those come back as defaults.
    Object.assign(this.recipe, editable(normalizeRecipe(JSON.parse(s.state))));
    this.changed(true, `Snapshot: ${s.name}`);
  }

  renameSnapshot(id: string, name: string): void {
    this.snapshots = this.snapshots.map((s) => (s.id === id ? { ...s, name } : s));
    this.storeSnapshots();
  }

  deleteSnapshot(id: string): void {
    this.snapshots = this.snapshots.filter((s) => s.id !== id);
    this.storeSnapshots();
  }

  // ---------------------------------------------------------------- lens corrections

  /** Finds the lens profile (DNG opcodes, Lensfun) and measures CA; runs once after opening. */
  private async loadLens(bytes: Uint8Array): Promise<void> {
    const session = this.session;
    const cam = this.camera;
    if (!session || !cam) return;
    this.lensQuery = lensQueryFor(session.meta, this.asset?.exifInfo, cam);
    this.lensInfo = { ...this.lensInfo, searching: true, lensName: this.lensQuery.lens };
    this.measureCA();
    try {
      this.dngLens = dngLensFor(this.asset?.originalFileName, bytes, cam);
    } catch (e) {
      console.warn('Lens profile lookup failed', e);
    }
    this.lensDb = await loadLensDb();
    if (this.session !== session) return;
    this.lensInfo.searching = false;
    this.syncLens(true);
    this.requestRender();
  }

  /** Looks up the profile again when the chosen lens changed (picked, undone, pasted). */
  private syncLens(force = false): void {
    const r = this.renderer;
    const q = this.lensQuery;
    if (!r || !q || this.lensInfo.searching) return;
    const id = this.recipe.lens.lensId;
    if (!force && id === this.lensFor) return;
    this.lensFor = id;
    const db = this.lensDb;
    const { profile, label, auto, chosen } = pickLensProfile(db, q, this.dngLens, id);
    let candidates: LensInfo['candidates'] = [];
    if (db) {
      const camera = findCamera(db, q.cameraMake, q.cameraModel)?.camera ?? null;
      const fits = (l: { minFocal: number; maxFocal: number }) => !q.focalLength || !l.minFocal || (q.focalLength >= l.minFocal - 0.5 && q.focalLength <= (l.maxFocal || l.minFocal) + 0.5);
      candidates = searchLenses(db, camera, '', 2000)
        .filter((c) => fits(c.lens))
        .map((c) => ({ id: c.lens.id, name: lensDisplayName(c.lens) + (c.lens.id.includes('@') ? ` (crop ${c.lens.cropFactor})` : '') }))
        .sort((a, b) => a.name.localeCompare(b.name));
      if (id && !candidates.some((c) => c.id === id) && chosen) candidates.unshift({ id, name: chosen.lens });
    }
    this.lensInfo = { ...this.lensInfo, profile: label, autoName: auto?.lens ?? (this.dngLens ? 'built into the DNG' : ''), shading: !!profile?.shading, candidates };
    this.lensData = { ...this.lensData, profile };
    r.setLens(this.lensData);
  }

  /** Remove Chromatic Aberration: measures the fringes on the decoded image (half, then full size). */
  private measureCA(): void {
    const session = this.session;
    const r = this.renderer;
    if (!session || !r || !this.camera || !this.recipe.lens.removeCA) return;
    const from = this.fullImage ? 'full' : 'half';
    if (this.caFrom === 'full' || this.caFrom === from) return;
    try {
      const est = estimateLateralCA(this.fullImage ?? session.half, { fullWidth: this.camera.fullWidth });
      this.caFrom = from;
      this.lensData = { ...this.lensData, ca: est.correction };
      r.setLens(this.lensData);
      const px = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
      this.lensInfo.caText = est.correction
        ? `Measured at the corners: red ${px(est.redShiftPx)} px, blue ${px(est.blueShiftPx)} px.`
        : est.samples < 20
          ? 'Not enough sharp edges to measure color fringes.'
          : 'No noticeable color fringes measured.';
      this.requestRender();
    } catch (e) {
      console.warn('CA measurement failed', e);
      this.lensInfo.caText = 'Could not measure color fringes.';
    }
  }

  setLensFlag(key: 'profile' | 'removeCA' | 'shading', on: boolean): void {
    if (this.readOnlyGuard()) return;
    if (key === 'shading') {
      if (on) this.recipe.lens.shading = true;
      else delete this.recipe.lens.shading;
    } else this.recipe.lens[key] = on;
    if (key === 'removeCA' && on) this.measureCA();
    const name = { profile: 'Profile Corrections', removeCA: 'Remove Chromatic Aberration', shading: 'Lens Shading' }[key];
    this.changed(true, `Lens Corrections: ${name} ${on ? 'On' : 'Off'}`);
  }

  /** Chooses the lens profile by hand ('' = automatic). */
  chooseLens(id: string): void {
    if (this.readOnlyGuard()) return;
    this.recipe.lens.lensId = id;
    this.syncLens();
    const name = this.lensInfo.candidates.find((c) => c.id === id)?.name;
    this.changed(true, `Lens Profile: ${name ?? 'Auto'}`);
  }

  resetLens(): void {
    if (this.readOnlyGuard()) return;
    this.recipe.lens = defaultRecipe().lens;
    this.syncLens();
    this.measureCA();
    this.changed(true, 'Reset Lens Corrections');
  }

  // ---------------------------------------------------------------- view coordinates (masking: see MaskEditor)

  /** Point of the photo view (0..1) -> mask frame, and back. */
  viewToMask(x: number, y: number): [number, number] | null {
    return this.renderer?.viewToMask(x, y) ?? null;
  }

  /** Point of the view (0..1) -> frame coordinates (0..1) of the cropped photo. */
  viewToFrame(x: number, y: number): [number, number] | null {
    return this.renderer?.previewToFrame(x, y) ?? null;
  }

  /** Frame coordinates (0..1) -> point of the view (0..1, may lie outside). */
  frameToView(x: number, y: number): [number, number] | null {
    return this.renderer?.frameToPreview(x, y) ?? null;
  }

  maskToView(p: [number, number]): [number, number] | null {
    return this.renderer?.maskToView(p[0], p[1]) ?? null;
  }

  // ---------------------------------------------------------------- view

  setTool(tool: Tool): void {
    // The upscale and denoise previews change nothing, so they work on photos only shared with you.
    if (tool !== 'edit' && tool !== 'upscale' && tool !== 'denoise' && this.readOnly) return;
    this.endTargeted();
    this.masking.toolChanged(tool === 'mask');
    this.tool = tool;
    if (tool !== 'upright') this.uprightSel = null;
    if (tool !== 'heal') this.spotSel = null;
    if (this.wholeView) {
      this.before = false;
      this.setZoom(false);
    }
    this.requestRender();
  }

  /** The view shows the whole transformed photo, not the crop (Crop, Guided Upright); no zoom there. */
  get wholeView(): boolean {
    return this.tool === 'crop' || this.tool === 'upright';
  }

  toggleBefore(): void {
    this.before = !this.before;
    this.requestRender();
  }

  toggleClipping(): void {
    this.clipping = !this.clipping;
    this.requestRender();
  }

  setMaskView(view: MaskView): void {
    if (this.maskView === view) return;
    this.maskView = view;
    this.requestRender();
  }

  /** Zoom to 1:1 around a point of the current view (0..1), or back to fit. */
  toggleZoom(x = 0.5, y = 0.5): void {
    if (this.zoom.on) return this.setZoom(false);
    const frame = this.editFrame();
    if (!frame) return;
    this.zoom = zoomTo(this.renderer?.previewToFrame(x, y) ?? [0.5, 0.5], 1, frame, this.viewport);
    this.noteHalfSize();
    this.requestRender();
  }

  /**
   * Zooms by `factor` (Ctrl + mouse wheel, trackpad pinch), keeping the photo point under the
   * cursor in place: (x, y) is the cursor in the current view (0..1), `at` the same point in CSS
   * pixels from the stage's top left. Zooming out past the fitted size returns to fit.
   */
  zoomBy(factor: number, x: number, y: number, at: [number, number]): void {
    const anchor = this.zoomAnchor(x, y);
    if (anchor) this.zoomFrom(anchor, factor, at);
  }

  /**
   * The zoom scale now (the fitted one when not zoomed) and the photo point (frame coordinates
   * 0..1) at view point (x, y) (0..1). A touch pinch keeps this from its start, because during the
   * gesture the last render lags behind the fingers.
   */
  zoomAnchor(x: number, y: number): { scale: number; p: [number, number] } | null {
    const frame = this.zoomableFrame();
    if (!frame) return null;
    return { scale: viewScale(this.zoom, frame, this.viewport), p: this.renderer!.previewToFrame(x, y) ?? [0.5, 0.5] };
  }

  /**
   * Zooms to `anchor.scale * factor` with the anchor's photo point under the stage point `at`
   * (CSS pixels from the stage's top left). At or below the fitted size it returns to fit.
   */
  zoomFrom(anchor: { scale: number; p: [number, number] }, factor: number, at: [number, number]): void {
    const frame = this.zoomableFrame();
    if (!frame) return;
    const current = viewScale(this.zoom, frame, this.viewport);
    const next = zoomAnchored(anchor, factor, at, frame, this.viewport);
    if (!next) return this.setZoom(false);
    this.zoom = next;
    if (next.scale > 0.5 && current <= 0.5) this.noteHalfSize();
    this.requestRender();
  }

  /** Says so when a zoomed view has to make do with the half-size decode. */
  private noteHalfSize(): void {
    if (this.fullImage) return;
    if (this.fullStatus === 'decoding') this.notice = HALF_SIZE_NOTICE;
    else if (this.fullStatus === 'error') this.notice = FULL_FAILED_NOTICE;
  }

  setZoom(on: boolean): void {
    if (!on && this.zoom.on) {
      this.zoom = { ...this.zoom, on: false };
      this.navigatorImage = null;
      this.renderer?.releaseZoom();
      this.requestRender();
    }
  }

  /** The part of the photo a zoomed view shows, as fractions of the frame (for the navigator); null when not zoomed. */
  get visibleRect(): { x: number; y: number; w: number; h: number } | null {
    const frame = this.zoom.on ? this.zoomableFrame() : null;
    return frame && visibleRect(this.zoom, frame, this.viewport);
  }

  /** Moves a zoomed view so frame point (x, y) (0..1) is in the middle, as far as the edges allow (navigator). */
  panTo(x: number, y: number): void {
    const frame = this.editFrame();
    if (!this.zoom.on || !frame) return;
    this.zoom = clampZoom({ ...this.zoom, cx: x, cy: y }, frame, this.viewport);
    this.requestRender();
  }

  /** Pans the zoomed view by a drag of (dx, dy) CSS pixels. */
  pan(dx: number, dy: number): void {
    const frame = this.editFrame();
    if (!this.zoom.on || !frame) return;
    this.zoom = panBy(this.zoom, dx, dy, frame, this.viewport);
    this.requestRender();
  }

  setViewport(width: number, height: number, dpr: number): void {
    this.viewport = { width, height, dpr };
    const frame = this.editFrame();
    if (this.zoom.on && frame) {
      this.zoom = clampZoom(this.zoom, frame, this.viewport);
      this.requestRender();
    }
  }

  /** The edit frame in full-resolution pixels, once a photo is open. */
  private editFrame(): Frame | null {
    const r = this.renderer;
    if (!r || !this.camera) return null;
    return r.frameFor(this.recipe, 'edit', this.camera.fullWidth, this.camera.fullHeight);
  }

  /** The edit frame, when the view can be zoomed now (a photo is ready and neither Crop nor Guided Upright is open). */
  private zoomableFrame(): Frame | null {
    if (this.wholeView || this.status !== 'ready') return null;
    return this.editFrame();
  }

  private readOnlyGuard(): boolean {
    if (this.readOnly) this.notice = READ_ONLY_NOTICE;
    return this.readOnly;
  }

  // ---------------------------------------------------------------- crop

  /** Upright image size in proxy pixels (only the aspect matters for the crop maths). */
  uprightProxySize(): { w: number; h: number } {
    const r = this.renderer;
    if (!r || !this.camera) return { w: 3, h: 2 };
    return uprightSize(r.proxyWidth, r.proxyHeight, totalTurns(this.camera.flip, this.recipe.crop));
  }

  cropView(): ViewRect {
    const { w, h } = this.uprightProxySize();
    return cropToView(this.recipe.crop, w, h);
  }

  /** Sets the crop box from a rectangle in crop-view coordinates. */
  setCropView(view: ViewRect, opts: { commit?: boolean; manual?: boolean } = {}): void {
    if (this.readOnlyGuard()) return;
    const { w, h } = this.uprightProxySize();
    const fitted = fitViewRect(view, this.recipe.crop.angle, w, h, this.cropLimit());
    Object.assign(this.recipe.crop, viewToCrop(fitted, this.recipe.crop.angle, w, h));
    if (opts.manual) this.cropAuto = false;
    this.changed(opts.commit ?? false, 'Crop');
  }

  cropAspect(): number | null {
    const { w, h } = this.uprightProxySize();
    return aspectRatioFor(this.recipe.crop, w, h);
  }

  /** Keeps the crop to a ratio typed in, W:H; false when it isn't one (see customAspect). */
  setCustomAspect(width: number, height: number): boolean {
    const aspect = customAspect(width, height);
    if (!aspect) return false;
    this.lastCustomAspect = aspect;
    storageSet(CUSTOM_ASPECT_KEY, aspect);
    this.setAspect(aspect);
    return true;
  }

  setAspect(aspect: CropAspect): void {
    if (this.readOnlyGuard()) return;
    const { w, h } = this.uprightProxySize();
    this.recipe.crop.aspect = aspect;
    this.recipe.crop.portrait = h > w;
    const view = this.cropAuto
      ? maxViewRect(aspectRatioFor(this.recipe.crop, w, h), this.recipe.crop.angle, w, h, this.cropLimit())
      : withAspect(this.cropView(), aspectRatioFor(this.recipe.crop, w, h), this.recipe.crop.angle, w, h, this.cropLimit());
    Object.assign(this.recipe.crop, viewToCrop(view, this.recipe.crop.angle, w, h));
    this.changed(true, `Crop Aspect: ${aspect}`);
  }

  togglePortrait(): void {
    if (this.readOnlyGuard() || this.recipe.crop.aspect === 'free') return;
    const { w, h } = this.uprightProxySize();
    this.recipe.crop.portrait = !this.recipe.crop.portrait;
    const view = withAspect(this.cropView(), aspectRatioFor(this.recipe.crop, w, h), this.recipe.crop.angle, w, h, this.cropLimit());
    Object.assign(this.recipe.crop, viewToCrop(view, this.recipe.crop.angle, w, h));
    this.changed(true, 'Crop Orientation');
  }

  rotate90(dir: 1 | -1): void {
    if (this.readOnlyGuard()) return;
    const c = this.recipe.crop;
    c.rotate90 = ((((c.rotate90 + dir) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
    c.angle = 0;
    const { w, h } = this.uprightProxySize();
    c.portrait = h > w;
    Object.assign(c, viewToCrop(maxViewRect(aspectRatioFor(c, w, h), 0, w, h, this.cropLimit()), 0, w, h));
    this.cropAuto = true;
    this.setZoom(false);
    this.changed(true, dir > 0 ? 'Rotate Right' : 'Rotate Left');
  }

  resetCrop(): void {
    if (this.readOnlyGuard()) return;
    this.recipe.crop = defaultRecipe().crop;
    this.cropAuto = true;
    this.changed(true, 'Reset Crop');
  }

  private fitCropAfterRotate(): void {
    const { w, h } = this.uprightProxySize();
    const c = this.recipe.crop;
    const limit = this.cropLimit();
    const view = this.cropAuto ? maxViewRect(aspectRatioFor(c, w, h), c.angle, w, h, limit) : fitViewRect(this.cropView(), c.angle, w, h, limit);
    Object.assign(c, viewToCrop(view, c.angle, w, h));
  }

  // ---------------------------------------------------------------- transform

  /** With Constrain Crop on: the inverse transform the crop must stay inside of. */
  cropLimit(): Affine | undefined {
    const t = this.recipe.transform;
    if (!t.constrain || !isTransformActive(t)) return undefined;
    const { w, h } = this.uprightProxySize();
    return transformInverse(t, w, h, this.uprightNow());
  }

  /** Guided Upright's correction for the current guides (null: none, or guides that ask too much). */
  private uprightNow(): Affine | null {
    const r = this.renderer;
    if (!r || !this.camera) return null;
    return uprightMatrix(this.recipe.transform, totalTurns(this.camera.flip, this.recipe.crop), r.proxyWidth, r.proxyHeight);
  }

  // ---- Guided Upright

  /** The selected guide (Delete removes it). */
  // ---- Spot removal (Q) -----------------------------------------------------------------------

  /** The spot selected in the Heal tool (its id). */
  spotSel = $state<string | null>(null);
  /** What a new spot gets: the Heal panel's settings while no spot is selected. */
  spotDefaults = $state({ mode: SPOT_DEFAULTS.mode, r: SPOT_DEFAULTS.r, feather: SPOT_DEFAULTS.feather, opacity: SPOT_DEFAULTS.opacity, pupil: SPOT_DEFAULTS.pupil, darken: SPOT_DEFAULTS.darken });

  get spots(): Spot[] {
    return this.recipe.spots ?? [];
  }

  get selectedSpot(): Spot | null {
    return this.spots.find((s) => s.id === this.spotSel) ?? null;
  }

  private setSpots(spots: Spot[], commit: boolean, label: string): void {
    if (spots.length) this.recipe.spots = spots;
    else delete this.recipe.spots;
    this.changed(commit, label);
  }

  /** A new spot at (x, y) in the mask frame, its source picked from the photo nearby. */
  addSpot(x: number, y: number): void {
    if (this.readOnlyGuard() || !this.renderer) return;
    if (this.spots.length >= MAX_SPOTS) {
      this.notice = `Up to ${MAX_SPOTS} spots.`;
      return;
    }
    const d = this.spotDefaults;
    const [sx, sy] = spotHasSource(d.mode) ? this.renderer.suggestSpotSource(x, y, d.r, $state.snapshot(this.recipe) as Recipe) : [x, y];
    const s = newSpot(x, y, sx, sy, d);
    this.setSpots([...this.spots, s], true, `${SPOT_MODE_LABELS[d.mode]}: Add Spot`);
    this.spotSel = s.id;
  }

  /** Moves or changes a spot; live while dragging (commit when the drag ends). */
  updateSpot(id: string, patch: Partial<Omit<Spot, 'id'>>, commit: boolean, label = 'Spot Removal: Change Spot'): void {
    if (this.readOnlyGuard()) return;
    const spots = this.spots.map((s) => {
      if (s.id !== id) return s;
      // From Remove or Red Eye to Heal or Clone: the spot needs a source now.
      const from = !spotHasSource(s.mode) && patch.mode && spotHasSource(patch.mode) && this.renderer ? this.renderer.suggestSpotSource(s.x, s.y, s.r, $state.snapshot(this.recipe) as Recipe) : null;
      return normalizeSpot({ ...s, ...(from ? { sx: from[0], sy: from[1] } : {}), ...patch }) ?? s;
    });
    this.setSpots(spots, commit, label);
    const s = spots.find((x) => x.id === id);
    if (s && (['mode', 'r', 'feather', 'opacity', 'pupil', 'darken'] as const).some((k) => patch[k] !== undefined))
      this.spotDefaults = { mode: s.mode, r: s.r, feather: s.feather, opacity: s.opacity, pupil: s.pupil ?? this.spotDefaults.pupil, darken: s.darken ?? this.spotDefaults.darken };
  }

  /** The Heal panel's settings: on the selected spot, else for the next new one. */
  setSpotSetting(patch: Partial<Pick<Spot, 'mode' | 'r' | 'feather' | 'opacity' | 'pupil' | 'darken'>>, commit: boolean): void {
    const sel = this.selectedSpot;
    if (sel) this.updateSpot(sel.id, patch, commit, patch.mode ? `Spot Removal: ${SPOT_MODE_LABELS[patch.mode]}` : 'Spot Removal: Change Spot');
    else this.spotDefaults = { ...this.spotDefaults, ...patch };
  }

  /** Picks a new source for the selected spot (the next best place around it). */
  newSpotSource(): void {
    const s = this.selectedSpot;
    if (!s || !spotHasSource(s.mode) || !this.renderer || this.readOnlyGuard()) return;
    // The photo as decoded decides (spots are healed only on the way to the screen); not the same place again.
    const [sx, sy] = this.renderer.suggestSpotSource(s.x, s.y, s.r, $state.snapshot(this.recipe) as Recipe, [s.sx, s.sy]);
    this.updateSpot(s.id, { sx, sy }, true, 'Spot Removal: New Source');
  }

  removeSpot(id: string): void {
    if (this.readOnlyGuard() || !this.spots.some((s) => s.id === id)) return;
    this.setSpots(this.spots.filter((s) => s.id !== id), true, 'Spot Removal: Remove Spot');
    if (this.spotSel === id) this.spotSel = null;
  }

  clearSpots(): void {
    if (this.readOnlyGuard() || !this.spots.length) return;
    this.setSpots([], true, 'Spot Removal: Clear All');
    this.spotSel = null;
  }

  uprightSel = $state<number | null>(null);

  /** Guided Upright's guides, [x0, y0, x1, y1] in the mask frame. */
  get uprightGuides(): [number, number, number, number][] {
    return this.recipe.transform.upright?.guides ?? [];
  }

  /** There are guides, but they would turn the photo too far, so they do nothing. */
  get uprightFailed(): boolean {
    void this.viewVersion;
    return this.uprightGuides.length > 0 && !this.uprightNow();
  }

  addUprightGuide(g: [number, number, number, number]): void {
    const guides = this.uprightGuides;
    if (guides.length >= MAX_UPRIGHT_GUIDES) {
      this.notice = `Up to ${MAX_UPRIGHT_GUIDES} guides.`;
      return;
    }
    if (this.setUprightGuides([...guides, g], 'Guided Upright: Add Guide')) this.uprightSel = guides.length;
  }

  moveUprightGuide(index: number, g: [number, number, number, number]): void {
    this.setUprightGuides(this.uprightGuides.map((x, i) => (i === index ? g : x)), 'Guided Upright: Move Guide');
  }

  removeUprightGuide(index: number): void {
    if (index < 0 || index >= this.uprightGuides.length) return;
    if (this.setUprightGuides(this.uprightGuides.filter((_, i) => i !== index), 'Guided Upright: Remove Guide')) this.uprightSel = null;
  }

  clearUprightGuides(): void {
    if (this.uprightGuides.length && this.setUprightGuides([], 'Guided Upright: Clear Guides')) this.uprightSel = null;
  }

  /** Sets the guides; none = Guided Upright off. With Constrain Crop the crop follows. */
  private setUprightGuides(guides: [number, number, number, number][], label: string): boolean {
    if (this.readOnlyGuard()) return false;
    const t = this.recipe.transform;
    if (!guides.length) delete t.upright;
    else t.upright = { guides: guides.map((g) => g.map(q5) as [number, number, number, number]), focal35: t.upright?.focal35 ?? this.focal35() };
    if (t.constrain) this.constrainCrop();
    this.changed(true, label);
    return true;
  }

  /** 35 mm-equivalent focal length: EXIF focal length times the camera's crop factor (Lensfun); 35 when unknown. */
  private focal35(): number {
    const q = this.lensQuery;
    const crop = this.lensDb && q ? findCamera(this.lensDb, q.cameraMake, q.cameraModel)?.camera.cropFactor : undefined;
    return q?.focalLength && crop ? Math.round(q.focalLength * crop * 10) / 10 : 35;
  }

  /** Keeps the crop inside the transformed image (largest box when the crop wasn't set by hand). */
  private constrainCrop(): void {
    this.fitCropAfterRotate();
  }

  setConstrainCrop(on: boolean): void {
    if (this.readOnlyGuard()) return;
    this.recipe.transform.constrain = on;
    if (on) {
      this.cropAuto = true;
      this.constrainCrop();
    }
    this.changed(true, `Transform: Constrain Crop ${on ? 'On' : 'Off'}`);
  }

  resetTransform(): void {
    if (this.readOnlyGuard()) return;
    this.recipe.transform = defaultRecipe().transform;
    this.changed(true, 'Reset Transform');
  }

  // ---------------------------------------------------------------- virtual copies

  /** The edit's name: "Original", or the copy's. */
  get editName(): string {
    return this.copyId ? (this.copies.find((c) => c.id === this.copyId)?.name ?? 'Copy') : 'Original';
  }

  private currentCopy(): CopyMeta | null {
    const c = this.copyId ? this.copies.find((x) => x.id === this.copyId) : null;
    return c ? { id: c.id, name: c.name, index: c.index, createdAt: c.createdAt } : null;
  }

  /** Keeps `copy` in the editor's address, so a reload opens the same edit. */
  private setUrlCopy(copyId: string | null): void {
    const q = new URLSearchParams(location.search);
    if (copyId) q.set('copy', copyId);
    else q.delete('copy');
    history.replaceState(history.state, '', `${location.pathname}?${q}`);
  }

  /**
   * Puts the original edit or a virtual copy in the editor, with its draft if it has one; the photo
   * stays decoded.
   */
  private enterEdit(copyId: string | null, stored: Recipe | null, snapshots: Snapshot[], draft: Draft | null = null, steps: HistoryEntries | null = null): void {
    this.keepHistory();
    this.endTargeted();
    this.masking.reset();
    this.previewRecipe = null;
    this.autoApplied = null;
    this.copyId = copyId;
    this.setUrlCopy(copyId);
    const saved = stored ?? cloneRecipe(this.defaults!.recipe);
    this.recipe = draft ? withDraft(saved, draft) : saved;
    this.savedJson = editableJson(saved);
    this.storedEdit = !!stored;
    this.snapshots = snapshots;
    this.draftConflict = draft && !draft.patch && draft.base !== savedShows(stored) ? { at: draft.updatedAt } : null;
    // "Back" may lead to any of this RAW's JPEGs; it goes to the one of the edit open last.
    if (stored?.render?.assetId) this.pastRenders.add(stored.render.assetId);
    this.startHistory(saved, stored ? 'Open (saved edit)' : 'Open', draft, stored ? steps : null);
    this.syncHistory();
    this.syncLens();
    this.requestRender();
  }

  /**
   * Opens the original edit (null) or a virtual copy, with its draft if it has one. The edit being
   * left keeps its unsaved changes as a draft.
   */
  async openEdit(copyId: string | null): Promise<void> {
    const asset = this.asset;
    if (!asset || this.status !== 'ready' || copyId === this.copyId) return;
    void this.draftKeeper.keep();
    let items: { key: string; value: unknown }[];
    try {
      items = await getAssetMetadata({ id: asset.id });
    } catch (e) {
      this.error = `Couldn't open the edit: ${errorMessage(e)}`;
      return;
    }
    this.copies = copiesIn(items).map(copyInfo);
    if (copyId && !this.copies.some((c) => c.id === copyId)) {
      this.notice = 'That virtual copy no longer exists.';
      return;
    }
    const draft = this.readOnly ? null : await drafts.get(asset.id, copyId);
    const steps = await storedHistory(items, copyId);
    if (this.asset !== asset || this.status !== 'ready') return;
    this.enterEdit(copyId, storedEdit(items, copyId), snapshotsIn(items, historyKeyFor(copyId)), draft, steps);
  }

  /**
   * Lightroom's Create Virtual Copy (Ctrl+'): a new copy holding the current settings, opened
   * right away. Unsaved changes go with it; the edit it was made from keeps its saved state.
   */
  async newVirtualCopy(): Promise<void> {
    const asset = this.asset;
    if (!asset || this.readOnlyGuard() || this.status !== 'ready' || this.saving) return;
    this.commit();
    const from = this.editName;
    const changed = this.dirty;
    const c = newCopy(this.copies, $state.snapshot(this.recipe) as Recipe);
    try {
      await writeMetadata(asset.id, copyKey(c.id), copyValue(c));
    } catch (e) {
      this.error = `Couldn't make the virtual copy: ${errorMessage(e)}`;
      return;
    }
    this.copies = [...this.copies, copyInfo(c)];
    // The unsaved changes went into the copy: the edit it was made from has no draft any more.
    void this.draftKeeper.drop();
    this.enterEdit(c.id, c.recipe, []);
    this.notice = `${c.name} made from ${changed ? `the current settings; ${from} keeps its last saved state` : from}. Save it to put its own JPEG in the stack.`;
  }

  async renameCopy(id: string, name: string): Promise<void> {
    const asset = this.asset;
    const n = name.trim().slice(0, 60);
    if (!asset || !n || this.readOnlyGuard()) return;
    try {
      const c = parseCopy(copyKey(id), await readMetadata(asset.id, copyKey(id)));
      if (!c) throw new Error('it no longer exists');
      await writeMetadata(asset.id, copyKey(id), copyValue({ ...c, name: n }));
      this.copies = this.copies.map((x) => (x.id === id ? { ...x, name: n } : x));
    } catch (e) {
      this.error = `Couldn't rename the copy: ${errorMessage(e)}`;
    }
  }

  /**
   * Deletes a virtual copy: its settings and snapshots, and its JPEG (to Immich's trash). The
   * original opens if the copy was open; unsaved changes of the copy are dropped.
   */
  async deleteCopy(id: string): Promise<void> {
    const asset = this.asset;
    const copy = this.copies.find((c) => c.id === id);
    if (!asset || !copy || this.readOnlyGuard()) return;
    try {
      const items = await getAssetMetadata({ id: asset.id });
      const renderId = storedEdit(items, id)?.render?.assetId ?? null;
      if (renderId) await this.leaveFront(asset.id, renderId, storedEdit(items, null)?.render?.assetId ?? null);
      await deleteAssetMetadata({ id: asset.id, key: copyKey(id) });
      await deleteAssetMetadata({ id: asset.id, key: historyKeyFor(id) }).catch(() => {});
      await deleteAssetMetadata({ id: asset.id, key: stepsKeyFor(id) }).catch(() => {});
      if (renderId) await deleteAssets({ assetBulkDeleteDto: { ids: [renderId] } }).catch((e) => console.warn('Could not move the copy to trash', e));
      this.copies = this.copies.filter((c) => c.id !== id);
      if (this.copyId === id) await this.openEdit(null);
      void drafts.remove(asset.id, id);
      this.notice = `${copy.name} deleted${renderId ? "; its JPEG is in Immich's trash" : ''}.`;
    } catch (e) {
      this.error = `Couldn't delete the copy: ${errorMessage(e)}`;
    }
  }

  /** Before a JPEG leaves the stack: if it is in front, the original's JPEG (else the RAW) takes over. */
  private async leaveFront(rawId: string, renderId: string, originalRenderId: string | null): Promise<void> {
    const raw = await getAssetInfo({ id: rawId });
    if (!raw.stack || raw.stack.primaryAssetId !== renderId) return;
    const next = originalRenderId && originalRenderId !== renderId ? originalRenderId : rawId;
    await updateStack({ id: raw.stack.id, stackUpdateDto: { primaryAssetId: next } }).catch((e) => console.warn('Could not change the front of the stack', e));
  }

  /** Puts this edit's JPEG in front of the RAW's stack in Immich. */
  async showInFront(): Promise<void> {
    const asset = this.asset;
    const renderId = this.recipe.render?.assetId;
    if (!asset || !renderId || this.readOnlyGuard()) return;
    try {
      const raw = await getAssetInfo({ id: asset.id });
      if (!raw.stack) throw new Error('the RAW is not in a stack');
      if (raw.stack.primaryAssetId !== renderId) await updateStack({ id: raw.stack.id, stackUpdateDto: { primaryAssetId: renderId } });
      this.notice = `${this.editName} is now in front of the stack in Immich.`;
    } catch (e) {
      this.error = `Couldn't change the front of the stack: ${errorMessage(e)}`;
    }
  }

  // ---------------------------------------------------------------- saving

  async save(): Promise<boolean> {
    if (this.standalone) return this.saveHere();
    const asset = this.asset;
    const session = this.session;
    const renderer = this.renderer;
    if (!asset || !session || !renderer || this.saving || this.readOnly) return false;
    this.commit();
    this.previewRecipe = null;
    const step = (s: keyof typeof STEP_LABEL, fraction = 0) => (this.saving = { label: s === 'stack' ? `Stacking with the ${this.sourceWord}` : STEP_LABEL[s], fraction });
    try {
      // The Immich copy uses the preset chosen in Export; changing it only takes effect here.
      const preset = structuredClone($state.snapshot(this.exportSettings.presets[this.exportSettings.immichPreset]) as ExportPreset);
      const settings = $state.snapshot(this.exportSettings.save) as SaveSettings;
      // Tags, rating or favourite may have changed in Immich since the editor opened.
      const raw = await getAssetInfo({ id: asset.id }).catch(() => asset);
      const { recipe, file, fallback, lutMissing } = await this.renderExport(raw, session, renderer, preset, step, true);
      const copy = this.currentCopy();
      const warnings: string[] = [];
      const saved = await saveRender({
        raw,
        recipe,
        jpeg: new Blob([file.bytes as BlobPart], { type: 'image/jpeg' }),
        copy,
        settings,
        onProgress: (s, f) => step(s, f),
        onWarning: (w) => warnings.push(w),
      });
      await this.storeHistory(asset.id, copy?.id ?? null, this.history.entries(), warnings);
      if (copy) this.copies = this.copies.map((c) => (c.id === copy.id ? { ...c, renderId: saved.render?.assetId ?? null } : c));
      if (this.recipe.render?.assetId) this.pastRenders.add(this.recipe.render.assetId);
      this.recipe.render = saved.render;
      this.savedRenderId = saved.render?.assetId ?? null;
      // Read the RAW again before the way back is updated: it follows the stack's new front.
      this.asset = await getAssetInfo({ id: asset.id }).catch(() => raw);
      this.syncReturnPath();
      this.recipe.decoder = saved.decoder;
      delete this.recipe.pending;
      this.savedJson = editableJson(saved);
      this.draftConflict = null;
      void this.draftKeeper.drop();
      // A render now keeps the saved look for the next open's loading screen.
      this.requestRender();
      storageSet(PREVIOUS_KEY, pickGroups(saved, DEFAULT_GROUPS));
      this.hasPrevious = true;
      this.notice = [savedNotice(this.asset.stack?.primaryAssetId, asset.id, this.savedRenderId, copy ? `Saved ${copy.name}` : 'Saved', this.sourceWord), ...warnings, fallback ? COLOR_FALLBACK : '', lutMissing ? LUT_FALLBACK : '']
        .filter(Boolean)
        .join(' ');
      this.requestRender();
      return true;
    } catch (e) {
      console.error(e);
      this.notice = null;
      this.error = `Saving failed: ${e instanceof Error ? e.message : String(e)}`;
      return false;
    } finally {
      this.saving = null;
    }
  }

  /**
   * Save without Immich (standalone/mode.ts): the edit's settings and history are kept with the
   * photo in this browser. No JPEG: Export makes one.
   */
  private async saveHere(): Promise<boolean> {
    const asset = this.asset;
    const session = this.session;
    if (!asset || !session || this.saving || this.readOnly) return false;
    this.commit();
    this.previewRecipe = null;
    this.saving = { label: STEP_LABEL.recipe, fraction: 0 };
    try {
      const copy = this.currentCopy();
      const recipe = cloneRecipe($state.snapshot(this.recipe) as Recipe);
      recipe.decoder = { name: session.decoder.name, version: session.decoder.version, demosaic: session.decoder.demosaic };
      const saved = await saveEditLocally(asset.id, recipe, copy);
      const warnings: string[] = [];
      await this.storeHistory(asset.id, copy?.id ?? null, this.history.entries(), warnings);
      this.recipe.decoder = saved.decoder;
      this.recipe.app = saved.app;
      delete this.recipe.pending;
      this.savedJson = editableJson(saved);
      this.storedEdit = true;
      this.savedHere = true;
      this.draftConflict = null;
      void this.draftKeeper.drop();
      // A render now keeps the saved look for the next open and the photo list.
      this.requestRender();
      storageSet(PREVIOUS_KEY, pickGroups(saved, DEFAULT_GROUPS));
      this.hasPrevious = true;
      this.notice = [`${copy ? `Saved ${copy.name}` : 'Saved'} in this browser. Export downloads the photo.`, ...warnings].join(' ');
      return true;
    } catch (e) {
      console.error(e);
      this.notice = null;
      this.error = `Saving failed: ${e instanceof Error ? e.message : String(e)}`;
      return false;
    } finally {
      this.saving = null;
    }
  }

  /** Keeps the undo history with the edit just saved (history-store.ts); a failure is a warning. */
  private async storeHistory(assetId: string, copyId: string | null, entries: HistoryEntries, warnings: string[]): Promise<void> {
    try {
      const packed = await packHistory(entries);
      if (packed) await writeMetadata(assetId, stepsKeyFor(copyId), packed as unknown as Record<string, unknown>);
    } catch (e) {
      warnings.push(`Its history couldn't be kept: ${errorMessage(e)}.`);
    }
  }

  /** Renders the current edit at full resolution and makes the file the preset describes. */
  private async renderExport(
    asset: AssetResponseDto,
    session: PhotoSession,
    renderer: Renderer,
    preset: ExportPreset,
    step: (s: RenderStep, fraction?: number) => void,
    forImmich = false,
  ): Promise<{ recipe: Recipe; file: ExportFile; fallback: boolean; lutMissing: boolean }> {
    const { recipe, image, fallback, lutMissing } = await this.renderFull(session, renderer, step, outputColor(preset, forImmich));
    const file = await this.finish(image, asset, preset, step, forImmich);
    return { recipe, file, fallback, lutMissing };
  }

  /**
   * The current edit rendered at full resolution (in the colour space and bit depth `out`), and
   * the recipe it was rendered from.
   * fallback: the recipe's film look isn't in this browser, so it rendered with Color.
   */
  private async renderFull(
    session: PhotoSession,
    renderer: Renderer,
    step: (s: RenderStep, fraction?: number) => void,
    out: OutputColor = SRGB8,
  ): Promise<{ recipe: Recipe; image: Pixels; fallback: boolean; lutMissing: boolean }> {
    step('decode');
    this.startFullDecode();
    const full = await session.full();
    const recipe = cloneRecipe($state.snapshot(this.recipe) as Recipe);
    if (renderer.profileMissing(recipe)) {
      // A Fujifilm film look that isn't in this browser: ask, else it renders as Color.
      const looks = await fujiLooks.request();
      if (looks) this.looksArrived(looks);
    }
    const fallback = renderer.profileMissing(recipe);
    const lutMissing = renderer.creativeLutMissing(recipe);
    // AI masks are computed in the background: the export needs every one of them.
    await this.ai.ready(recipe);
    await this.fills.ready(recipe);
    // AI Denoise: computed now if this browser doesn't have it yet.
    if (recipe.detail.aiDenoise > 0) step('denoise');
    const denoised = await this.denoise.forExport(recipe.detail.aiDenoise, full);
    // The preview source decides the photo's black and white point: the export's must match.
    if (denoised && denoised.half !== this.shownSource) {
      renderer.replaceSourcePixels(denoised.half);
      this.shownSource = denoised.half;
    }
    const source = denoised?.full ?? full;
    recipe.app = APP_ID;
    recipe.decoder = { name: session.decoder.name, version: session.decoder.version, demosaic: session.decoder.demosaic };
    step('render');
    const image = await renderer.exportPixels(recipe, source, out, (done, total) => step('render', done / total));
    return { recipe, image, fallback, lutMissing };
  }

  /** A rendered image made into the file `preset` describes. */
  private async finish(image: Pixels | ImageData, asset: AssetResponseDto, preset: ExportPreset, step: (s: RenderStep) => void, forImmich = false): Promise<ExportFile> {
    const wm = preset.watermark;
    const logo = !forImmich && wm.enabled && wm.kind === 'image' ? await loadLogoBitmap(wm.imageId) : null;
    try {
      return await finishExport(image, asset, preset, {
        copyright: this.exportSettings.copyright,
        owner: this.ownerName(asset),
        forImmich,
        logo,
        onStep: (s) => step(s),
      });
    } finally {
      logo?.close();
    }
  }

  /** The photographer, for the copyright line: the asset owner's Immich name. */
  ownerName(asset: AssetResponseDto | null = this.asset): string {
    if (!asset) return '';
    if (asset.owner?.name) return asset.owner.name;
    return this.me && asset.ownerId === this.me.id ? this.me.name : '';
  }

  // ---------------------------------------------------------------- export

  /** Settings dialog or album export, open over the editor (keys go to the dialog). */
  exportDialog = $state<'settings' | 'album' | null>(null);
  private albumName: Promise<string> | null = null;

  /** Name of the album the editor was opened from ('' for a day or a person), for {album}. */
  contextAlbumName(): Promise<string> {
    const ctx = parseContext(this.ctx);
    if (ctx.kind !== 'album') return Promise.resolve('');
    this.albumName ??= getAlbumInfo({ id: ctx.id })
      .then((a) => a.albumName)
      .catch(() => '');
    return this.albumName;
  }

  /**
   * The current edit (saved or not) as a file of one of the export presets, `adapt` changing the
   * preset first (Copy makes it a PNG). Shows the steps as `what`; null when the editor is busy.
   */
  private async exportFile(
    id: ExportPresetId,
    what: string,
    adapt: (p: ExportPreset) => ExportPreset = (p) => p,
  ): Promise<{ file: ExportFile; name: string; notes: string[] } | null> {
    const asset = this.asset;
    const session = this.session;
    const renderer = this.renderer;
    if (!asset || !session || !renderer || this.saving || this.status !== 'ready') return null;
    const step = (s: RenderStep, fraction = 0) => (this.saving = { label: `${what}: ${STEP_LABEL[s]}`, fraction });
    try {
      const preset = adapt(structuredClone($state.snapshot(this.exportSettings.presets[id]) as ExportPreset));
      const { file, fallback, lutMissing } = await this.renderExport(asset, session, renderer, preset, step);
      const name = exportFilename(preset, {
        originalFileName: asset.originalFileName,
        preset: id,
        date: captureDate(asset),
        album: await this.contextAlbumName(),
        owner: this.ownerName(asset),
      });
      const notes = [...file.notes, fallback ? COLOR_FALLBACK : '', lutMissing ? LUT_FALLBACK : ''].filter(Boolean);
      return { file, name, notes };
    } finally {
      this.saving = null;
    }
  }

  private exportFailed(what: string, e: unknown): void {
    console.error(e);
    this.notice = null;
    this.error = `${what} failed: ${e instanceof Error ? e.message : String(e)}`;
  }

  /**
   * The current edit (saved or not) as a file of an export preset, for the agent bridge
   * (agent/bridge.svelte.ts), which hands the bytes to the MCP server instead of downloading them.
   */
  async exportForAgent(id: ExportPresetId): Promise<{ file: ExportFile; name: string; notes: string[] } | null> {
    return this.exportFile(id, `Exporting ${PRESET_LABELS[id].name}`);
  }

  /**
   * Downloads the edit's settings as shown (saved or not): `xmp`, a Lightroom sidecar next to the
   * RAW's name (the global settings and the crop: Lightroom, Camera Raw and darktable read it), or
   * `json`, the whole edit as the editor stores it (masks, spot removal and the rest too).
   */
  downloadSettings(kind: 'xmp' | 'json'): void {
    const asset = this.asset;
    if (!asset || this.status !== 'ready') return;
    const copy = this.currentCopy();
    const name = copy ? copyExportName(asset.originalFileName, copy.index) : asset.originalFileName;
    const base = name.replace(/\.[^.]+$/, '') || name;
    const recipe = cloneRecipe($state.snapshot(this.recipe) as Recipe);
    // Immich's ids of its saved JPEG mean nothing outside this server.
    delete recipe.render;
    delete recipe.pending;
    if (kind === 'json') {
      downloadBlob(new Blob([`${JSON.stringify(recipe, null, 2)}\n`], { type: 'application/json' }), `${base}.edit.json`);
      return;
    }
    const xmp = recipeToXmp(recipe, { crop: this.cropContext() ?? undefined });
    downloadBlob(new Blob([xmp], { type: 'application/rdf+xml' }), `${base}.xmp`);
    const left = [recipe.masks.length ? 'masks' : '', this.spots.length ? 'spot removal' : ''].filter(Boolean);
    if (left.length) this.notice = `The XMP has the global settings and the crop; Lightroom won't see the ${left.join(' or the ')}. The JSON download keeps the whole edit.`;
  }

  /** Downloads the current edit (saved or not) with one of the export presets. */
  async exportPhoto(id: ExportPresetId): Promise<boolean> {
    try {
      const out = await this.exportFile(id, `Exporting ${PRESET_LABELS[id].name}`);
      if (!out) return false;
      downloadBlob(new Blob([out.file.bytes as BlobPart], { type: out.file.mime }), out.name);
      this.error = null;
      this.notice = [`Exported ${out.name} (${out.file.width} × ${out.file.height}).`, ...out.notes].join(' ');
      return true;
    } catch (e) {
      this.exportFailed('Export', e);
      return false;
    }
  }

  /** Copy image: browsers copy images as PNG only, and only on HTTPS (or localhost). */
  get canCopyImage(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.clipboard?.write && typeof ClipboardItem !== 'undefined';
  }

  /** Share: the system's share sheet (phones, tablets, Windows, macOS), with a file. */
  get canShare(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
  }

  /**
   * Copies the current edit to the clipboard as a PNG (the preset's size, sharpening and
   * watermark, in sRGB). The clipboard is written at once with the image to come, since
   * browsers only allow it right after the click.
   */
  async copyImage(id: ExportPresetId = COPY_SHARE_PRESET): Promise<boolean> {
    if (!this.canCopyImage) {
      this.error = 'Copying images needs HTTPS (or localhost) and a browser that supports it.';
      return false;
    }
    let done: { notes: string[]; width: number; height: number } | null = null;
    const png = this.exportFile(id, 'Copying', clipboardPreset).then((out) => {
      if (!out) throw new Error('The editor is busy.');
      done = { notes: out.notes, width: out.file.width, height: out.file.height };
      return new Blob([out.file.bytes as BlobPart], { type: 'image/png' });
    });
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      const d = done as { notes: string[]; width: number; height: number } | null;
      this.error = null;
      this.notice = [`Copied the photo (${d?.width ?? '?'} × ${d?.height ?? '?'}, PNG).`, ...(d?.notes ?? [])].join(' ');
      return true;
    } catch (e) {
      // The render's own error says more than the clipboard's.
      this.exportFailed('Copy', await png.then(() => e, (renderError: unknown) => renderError));
      return false;
    }
  }

  /** A rendered file waiting for a second tap on Share (the first one's permission ran out while rendering). */
  shareReady = $state.raw<File | null>(null);

  /** Renders the current edit with a preset and opens the share sheet with it. */
  async share(id: ExportPresetId = COPY_SHARE_PRESET): Promise<boolean> {
    if (!this.canShare) {
      this.error = "This browser can't share files.";
      return false;
    }
    this.shareReady = null;
    let file: File;
    let notes: string[];
    try {
      const out = await this.exportFile(id, 'Preparing to share');
      if (!out) return false;
      file = new File([out.file.bytes as BlobPart], out.name, { type: out.file.mime });
      notes = out.notes;
    } catch (e) {
      this.exportFailed('Share', e);
      return false;
    }
    if (!navigator.canShare({ files: [file] })) {
      this.error = `This browser can't share ${file.type.replace('image/', '').toUpperCase()} files; pick JPEG for ${PRESET_LABELS[id].name} in the Export settings.`;
      return false;
    }
    if (notes.length) this.notice = notes.join(' ');
    return this.shareNow(file);
  }

  /** Opens the share sheet with a rendered file (also the second tap, see shareReady). */
  async shareNow(file: File | null = this.shareReady): Promise<boolean> {
    if (!file) return false;
    try {
      await navigator.share({ files: [file], title: file.name });
      this.shareReady = null;
      return true;
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      if (name === 'AbortError') {
        // Closed without sharing.
        this.shareReady = null;
        return false;
      }
      if (name === 'NotAllowedError') {
        // Rendering took longer than the browser lets a click count: one more tap shares it.
        this.shareReady = file;
        this.error = null;
        return false;
      }
      this.shareReady = null;
      this.exportFailed('Share', e);
      return false;
    }
  }

  // ---------------------------------------------------------------- AI Upscale

  /** Size of the full-resolution image an export renders (the cropped photo). */
  exportSize(): { width: number; height: number } | null {
    const r = this.renderer;
    if (!r || !this.camera || this.status !== 'ready') return null;
    return r.exportSize(this.recipe);
  }

  /** Result size, time and whether the current setting can run on the whole photo here. */
  upscaleCheck(): UpscaleCheck | null {
    const r = this.renderer;
    if (!r || !this.camera || this.status !== 'ready') return null;
    const { width, height } = r.exportSize(this.recipe);
    const s = this.upscale.settings;
    return checkUpscale({
      width,
      height,
      style: s.style,
      scale: s.scale,
      backend: this.upscale.backend,
      rate: this.upscale.rate(),
      maxPixels: this.upscale.maxPixels(),
    });
  }

  /** AI Upscale of the current edit (saved or not): downloads it, or saves a copy to Immich in the RAW's stack. */
  async upscalePhoto(target: 'download' | 'immich'): Promise<boolean> {
    const asset = this.asset;
    const session = this.session;
    const renderer = this.renderer;
    if (!asset || !session || !renderer || this.saving || this.status !== 'ready') return false;
    if (target === 'immich' && this.readOnly) return false;
    const s = { ...this.upscale.settings };
    let task: UpscaleTask | null = null;
    let cancelled = false;
    // Until the model is done: encoding and uploading are not stopped halfway.
    let cancellable = true;
    const cancel = () => {
      cancelled = true;
      task?.cancel();
    };
    const show = (label: string, fraction = 0) =>
      (this.saving = { label: `${runLabel(s)}: ${label}`, fraction, cancel: cancellable ? cancel : undefined });
    try {
      show('Preparing');
      const backend = await this.upscale.loadBackend();
      const check = this.upscaleCheck();
      if (check?.blocked) throw new Error(check.blocked);
      aiConsent.again();
      await aiConsent.permitModels([upscaler(s.style, s.scale).model]);
      const { recipe, image } = await this.renderFull(session, renderer, (st, f) => show(STEP_LABEL[st], f));
      if (cancelled) throw new Error(CANCELLED);
      const big = await this.runUpscale(asImageData(image), s.style, s.scale, backend.gpu, (t) => (task = t), show);
      cancellable = false;
      const high = $state.snapshot(this.exportSettings.presets.high) as ExportPreset;
      const preset: ExportPreset = {
        ...structuredClone(high),
        format: s.format,
        // The upscaler works on 8-bit sRGB.
        color: SRGB8,
        quality: { ...high.quality, jpeg: UPSCALE_QUALITY },
        size: { mode: 'full', value: 0, unit: 'px' },
        // The model sharpens already.
        sharpen: { for: 'none', amount: high.sharpen.amount },
      };
      const file = await this.finish(big, asset, preset, (st) => show(STEP_LABEL[st]), target === 'immich');
      if (target === 'download') {
        const name = upscaledDownloadName(asset.originalFileName, s.scale, s.format);
        downloadBlob(new Blob([file.bytes as BlobPart], { type: file.mime }), name);
        this.notice = [`Exported ${name} (${file.width} × ${file.height}).`, ...file.notes].join(' ');
      } else {
        await saveUpscaled({
          raw: asset,
          jpeg: new Blob([file.bytes as BlobPart], { type: 'image/jpeg' }),
          info: { scale: s.scale, style: s.style, recipeHash: await recipeHash(recipe), copyId: this.copyId },
          onProgress: (st, f) => show(st === 'stack' ? `Stacking with the ${this.sourceWord}` : UPSCALE_SAVE_LABEL[st], f),
        });
        this.notice = `Saved the ${s.scale}× copy to Immich (${file.width} × ${file.height}), stacked with the ${this.sourceWord}.`;
      }
      this.error = null;
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (cancelled || msg === CANCELLED) {
        this.notice = `${runLabel(s)} cancelled.`;
        return false;
      }
      console.error(e);
      this.notice = null;
      this.error = `${runLabel(s)} failed: ${msg}`;
      return false;
    } finally {
      this.saving = null;
    }
  }

  /** Runs the model over `image` with progress in the saving overlay, and times it for the estimates. */
  private async runUpscale(
    image: ImageData,
    style: UpscaleStyle,
    scale: UpscaleScale,
    gpu: boolean,
    started: (t: UpscaleTask) => void,
    show: (label: string, fraction?: number) => void,
  ): Promise<ImageData> {
    const side = tileSide(upscaler(style, scale), gpu);
    let first = 0;
    let tiles = 0;
    // The rendered image isn't needed afterwards: hand it over instead of copying ~4 bytes a pixel.
    const task = aiClient.upscale({ style, scale, side, image, transfer: true }, (p: Progress) => {
      if (p.kind === 'download') show(`Downloading the ${p.label}`, p.total ? p.loaded / p.total : 0);
      else if (p.kind === 'work') {
        const now = performance.now();
        if (p.done === 1) first = now;
        tiles = p.done;
        const left = p.done > 1 ? (((now - first) / (p.done - 1)) * (p.total - p.done)) / 1000 : null;
        show(left === null ? 'Upscaling' : `Upscaling, ${formatDuration(left)} left`, p.done / p.total);
      } else show(p.label);
    });
    started(task);
    const r = await task.promise;
    // The first tile includes loading the model, so timing starts after it.
    if (tiles > 1) this.upscale.record(style, (performance.now() - first) / 1000, tiles - 1, side);
    return new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height);
  }

  private previewRun = 0;
  private previewsRunning = 0;

  /** Upscales the preview patch of the AI Upscale tool (before and after). The latest call wins. */
  async upscalePreview(): Promise<void> {
    const session = this.session;
    const renderer = this.renderer;
    if (!session || !renderer || this.status !== 'ready' || this.tool !== 'upscale') return;
    const run = ++this.previewRun;
    const up = this.upscale;
    const stale = () => run !== this.previewRun || this.tool !== 'upscale';
    const s = { ...up.settings };
    up.previewError = null;
    this.previewsRunning++;
    const alone = this.previewsRunning === 1;
    try {
      const backend = await up.loadBackend();
      const u = upscaler(s.style, s.scale);
      const side = previewSide(u, PATCH);
      const seconds = (side * side * up.rate(s.style)) / 1e6;
      if (!backend.gpu && seconds > 60) throw new Error(`Without a GPU the ${s.style} preview would take ${formatDuration(seconds)}. Try Sharp, or open the editor over HTTPS or on localhost.`);
      up.previewStatus = this.fullImage ? 'Rendering…' : 'Loading full resolution…';
      this.startFullDecode();
      const full = await session.full();
      if (stale()) return;
      const recipe = cloneRecipe($state.snapshot(this.recipe) as Recipe);
      await this.ai.ready(recipe);
    await this.fills.ready(recipe);
      if (stale()) return;
      const { width: W, height: H } = renderer.exportSize(recipe);
      const p = Math.min(PATCH, W, H);
      const x = Math.round(Math.max(0, Math.min(W - p, up.patch[0] * W - p / 2)));
      const y = Math.round(Math.max(0, Math.min(H - p, up.patch[1] * H - p / 2)));
      up.previewStatus = 'Rendering…';
      // With AI Denoise as on screen (never started for a preview).
      const before = await renderer.exportRegion(recipe, this.denoise.sources(recipe.detail.aiDenoise, full, full).full ?? full, { x, y, w: p, h: p });
      if (stale()) return;
      await aiConsent.permitModels([u.model]);
      up.previewStatus = 'Upscaling…';
      const t0 = performance.now();
      const task = aiClient.upscale({ style: s.style, scale: s.scale, side, image: before }, (pr) => {
        if (pr.kind === 'download') up.previewStatus = `Downloading the ${pr.label}: ${Math.round(pr.loaded / 1e6)} of ${Math.round(pr.total / 1e6)} MB`;
      });
      const r = await task.promise;
      // Timed only when nothing else ran meanwhile, and not the first run (it loads the model).
      if (alone && this.previewsRunning === 1 && up.warm.has(s.style)) up.record(s.style, (performance.now() - t0) / 1000, 1, side);
      up.warm.add(s.style);
      if (stale()) return;
      up.preview = { before, after: new ImageData(r.data as Uint8ClampedArray<ArrayBuffer>, r.width, r.height), scale: s.scale };
      up.previewStatus = null;
    } catch (e) {
      if (stale()) return;
      up.previewStatus = null;
      up.previewError = e instanceof Error ? e.message : String(e);
    } finally {
      this.previewsRunning--;
    }
  }

  private denoisePreviewRun = 0;

  /**
   * AI Denoise's preview of a detail: the square of the denoise tool rendered without AI Denoise
   * and with the slider's amount of it (all of it while the slider is at 0). The model runs on the
   * part of the decode under the square only, and that result is kept while the square stays, so
   * a change of the edit or the amount renders again without the model. The latest call wins.
   */
  async denoisePreview(): Promise<void> {
    const session = this.session;
    const renderer = this.renderer;
    if (!session || !renderer || this.status !== 'ready' || this.tool !== 'denoise') return;
    const run = ++this.denoisePreviewRun;
    const dn = this.denoise;
    const stale = () => run !== this.denoisePreviewRun || this.tool !== 'denoise';
    dn.previewError = null;
    let entry: PreviewCrop | null = null;
    try {
      dn.previewStatus = this.fullImage ? 'Rendering…' : 'Loading full resolution…';
      this.startFullDecode();
      const full = await session.full();
      if (stale()) return;
      const recipe = cloneRecipe($state.snapshot(this.recipe) as Recipe);
      await this.ai.ready(recipe);
      await this.fills.ready(recipe);
      if (stale()) return;
      const { width: W, height: H } = renderer.exportSize(recipe);
      const p = Math.min(DENOISE_PATCH, W, H);
      const x = Math.round(Math.max(0, Math.min(W - p, dn.patch[0] * W - p / 2)));
      const y = Math.round(Math.max(0, Math.min(H - p, dn.patch[1] * H - p / 2)));
      const rect = { x, y, w: p, h: p };
      const want = previewCropRect(renderer.regionSource(recipe, full, rect, DENOISE_PATCH_MARGIN), full.width, full.height);
      const key = `${want.x},${want.y},${want.w},${want.h}`;
      if (dn.previewCrop?.key !== key || dn.previewCrop.full !== full) {
        dn.previewCrop?.cancel();
        dn.previewCrop = this.denoiseCrop(full, want, key, session.meta.rgbCam, (status) => {
          if (!stale()) dn.previewStatus = status;
        });
      }
      entry = dn.previewCrop!;
      const crop = await entry.result;
      if (stale()) return;
      const amount = recipe.detail.aiDenoise > 0 ? recipe.detail.aiDenoise : 100;
      const before = await renderer.exportRegion(recipe, full, rect);
      if (stale()) return;
      const after = await renderer.exportRegion(recipe, full, rect, { x: crop.x, y: crop.y, w: crop.w, h: crop.h, data: blendDenoise(crop.orig, crop.den, amount) });
      if (stale()) return;
      dn.preview = { before, after, amount };
      dn.previewStatus = null;
    } catch (e) {
      // A failed run isn't kept: Retry runs the model again.
      if (entry && dn.previewCrop === entry) dn.previewCrop = null;
      if (stale()) return;
      dn.previewStatus = null;
      dn.previewError = e instanceof Error ? e.message : String(e);
    }
  }

  /** Runs the model on the part `rect` of the decode, for the preview (after asking about the download). */
  private denoiseCrop(full: LinearImage, rect: { x: number; y: number; w: number; h: number }, key: string, rgbCam: readonly (readonly number[])[], status: (s: string) => void): PreviewCrop {
    let cancelled = false;
    let cancelTask: (() => void) | null = null;
    const result = (async (): Promise<DenoisedCrop> => {
      await aiConsent.permitModels(['denoise']);
      if (cancelled) throw new Error(CANCELLED);
      status('Denoising this detail…');
      const orig = cropRgb16(full, rect);
      const task = aiClient.denoise({ width: rect.w, height: rect.h, data: orig }, cameraToRec2020(rgbCam), (pr) => {
        if (pr.kind === 'download') status(`Downloading the ${pr.label}: ${Math.round(pr.loaded / 1e6)} of ${Math.round(pr.total / 1e6)} MB`);
      });
      cancelTask = task.cancel;
      const den = await task.promise;
      status('Rendering…');
      return { ...rect, orig, den };
    })();
    // Nobody may wait for a run that was replaced: its failure isn't an error.
    result.catch(() => {});
    return {
      key,
      full,
      result,
      cancel: () => {
        cancelled = true;
        cancelTask?.();
      },
    };
  }

  /** Replaces one preset's options (nested groups are replaced whole). */
  setExportPreset(id: ExportPresetId, patch: Partial<ExportPreset>): void {
    const current = $state.snapshot(this.exportSettings) as ExportSettings;
    this.storeExportSettings({ ...current, presets: { ...current.presets, [id]: { ...current.presets[id], ...patch } } });
  }

  /** Which preset Save uses for the Immich copy. Takes effect on the next save. */
  setImmichPreset(id: ExportPresetId): void {
    this.storeExportSettings({ ...($state.snapshot(this.exportSettings) as ExportSettings), immichPreset: id });
  }

  setExportCopyright(text: string): void {
    this.storeExportSettings({ ...($state.snapshot(this.exportSettings) as ExportSettings), copyright: text });
  }

  /** How Save puts the edit into Immich (stack front, favourite). Takes effect on the next save. */
  setSaveSettings(patch: Partial<SaveSettings>): void {
    const current = $state.snapshot(this.exportSettings) as ExportSettings;
    this.storeExportSettings({ ...current, save: { ...current.save, ...patch } });
  }

  /** Puts one preset back to its defaults. */
  resetExportPreset(id: ExportPresetId): void {
    const current = $state.snapshot(this.exportSettings) as ExportSettings;
    this.storeExportSettings({ ...current, presets: { ...current.presets, [id]: structuredClone(DEFAULT_EXPORT_SETTINGS.presets[id]) } });
  }

  resetExportSettings(): void {
    this.storeExportSettings(structuredClone(DEFAULT_EXPORT_SETTINGS));
  }

  private storeExportSettings(next: ExportSettings): void {
    const value = normalizeExportSettings(next);
    this.exportSettings = value;
    storageSet(EXPORT_KEY, value);
  }

  // ---------------------------------------------------------------- convert to DNG

  openDngDialog(): void {
    const a = this.asset;
    if (!a || this.status !== 'ready') return;
    let blocked = convertBlocked(a, this.me);
    if (!blocked && this.dirty) blocked = 'Save or undo your changes first: the DNG takes over the saved edit.';
    if (!blocked && this.saving) blocked = 'Wait until saving has finished.';
    this.dngBuilt = null;
    this.dngDialog = {
      phase: 'options',
      mode: 'lossy',
      deleteMode: 'permanent',
      blocked,
      label: '',
      fraction: 0,
      originalSize: a.exifInfo?.fileSizeInByte ?? 0,
      dngSize: 0,
      builtMode: null,
      verification: null,
      error: null,
    };
  }

  closeDngDialog(): void {
    const d = this.dngDialog;
    if (!d || d.phase === 'building' || d.phase === 'replacing') return;
    this.dngDialog = null;
    this.dngBuilt = null;
  }

  setDngOptions(patch: Partial<Pick<DngDialog, 'mode' | 'deleteMode'>>): void {
    const d = this.dngDialog;
    if (!d || d.phase === 'building' || d.phase === 'replacing') return;
    Object.assign(d, patch);
    // A DNG built with the other compression no longer matches the choice.
    if (d.builtMode && d.builtMode !== d.mode) {
      this.dngBuilt = null;
      d.builtMode = null;
      d.verification = null;
      d.dngSize = 0;
      d.phase = 'options';
    }
  }

  private dngProgress(label: string, fraction: number): void {
    if (!this.dngDialog) return;
    this.dngDialog.label = label;
    this.dngDialog.fraction = fraction;
  }

  /** Builds and checks the DNG (nothing is uploaded or deleted yet). */
  async createDng(): Promise<void> {
    const d = this.dngDialog;
    const a = this.asset;
    const s = this.session;
    if (!d || !a || !s || !this.renderer || !this.camera || d.blocked || d.phase === 'building' || d.phase === 'replacing') return;
    d.phase = 'building';
    d.error = null;
    d.verification = null;
    this.dngBuilt = null;
    try {
      // Two big decodes at once can run LibRaw out of memory: let the editor's own finish first.
      if (this.fullStatus === 'decoding') {
        this.dngProgress('Waiting for the full-resolution decode', 0);
        await s.full().catch(() => {});
      }
      const bytes = await downloadOriginal({ id: a.id, checksum: a.checksum }, (f) => this.dngProgress('Reading the original', f));
      d.originalSize = bytes.length;
      const built = await buildDng({
        bytes,
        fileName: a.originalFileName,
        mode: d.mode,
        exif: a.exifInfo,
        software: APP_ID,
        preview: () => this.renderDngPreview(),
        reference: { image: s.half, meta: s.meta },
        full: () => s.full(),
        onProgress: (label, f) => this.dngProgress(label, f),
      });
      if (this.dngDialog !== d) return;
      this.dngBuilt = built;
      d.dngSize = built.bytes.length;
      d.builtMode = d.mode;
      d.verification = built.verification;
      d.phase = 'ready';
    } catch (e) {
      console.error(e);
      d.phase = 'error';
      d.error = `The DNG could not be made: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  /** The default look in sensor orientation (DNG previews are stored like the raw data). */
  private renderDngPreview(): Promise<ImageData> {
    const recipe = cloneRecipe(this.defaults.recipe);
    recipe.crop.rotate90 = ((4 - quarterTurnsFromFlip(this.camera!.flip)) % 4) as Recipe['crop']['rotate90'];
    return this.renderer!.exportImage(recipe, this.session!.half);
  }

  /** Uploads the checked DNG, moves everything over to it and deletes the original. */
  async replaceWithDng(): Promise<void> {
    const d = this.dngDialog;
    const built = this.dngBuilt;
    const a = this.asset;
    if (!d || !built || !a || d.phase !== 'ready' || !d.verification?.ok || this.dirty) return;
    d.phase = 'replacing';
    try {
      const id = await replaceWithDng({
        raw: a,
        dng: { bytes: built.bytes, fileName: built.fileName },
        deleteMode: d.deleteMode,
        conversion: {
          app: APP_ID,
          mode: d.mode,
          ...(d.mode === 'lossy' ? { quality: LOSSY_QUALITY } : {}),
          originalSize: d.originalSize,
          dngSize: built.bytes.length,
          deleted: d.deleteMode,
        },
        onProgress: (step, f) => this.dngProgress(REPLACE_LABEL[step], f),
      });
      this.dngProgress('Opening the DNG', 1);
      await cacheDng(id, built.bytes);
      location.replace(this.urlFor(id));
    } catch (e) {
      console.error(e);
      d.phase = 'error';
      d.error = e instanceof Error ? e.message : String(e);
    }
  }

  // ---------------------------------------------------------------- merge to HDR

  /** Opens Merge to HDR and looks for the photo's bracket in Immich. */
  async openHdrDialog(): Promise<void> {
    const a = this.asset;
    if (!a || this.status !== 'ready' || this.hdrDialog) return;
    this.hdrDialog = {
      phase: 'searching',
      frames: [],
      align: true,
      deghost: 'off',
      blocked: this.saving ? 'Wait until saving has finished.' : null,
      label: '',
      fraction: 0,
      searchNote: '',
      error: null,
    };
    // The state's proxy, not the object above: changes must go through it to show, and the
    // check after the search compares with what this.hdrDialog holds.
    const d = this.hdrDialog;
    this.hdrAssets = [];
    let bracket: AssetResponseDto[] = [];
    try {
      bracket = await loadBracket(a);
    } catch (e) {
      console.warn('HDR: looking for the bracket failed', e);
      d.searchNote = `Looking for a bracket failed: ${errorMessage(e)}`;
    }
    if (this.hdrDialog !== d) return;
    const shots = bracket.map(shotOf).filter((x): x is Shot => !!x);
    if (shots.length < 2) {
      d.searchNote ||= 'No bracket found: no photos from the same camera taken right before or after this one at other exposures.';
      d.phase = 'single';
      return;
    }
    this.hdrAssets = bracket;
    const ref = referenceShot(shots);
    d.frames = bracket.map((b, i) => ({
      id: b.id,
      fileName: b.originalFileName,
      settings: shotSettings(b.exifInfo).join(' · '),
      ev: Math.round(relativeEv(shots[i]!, ref) * 10) / 10,
      include: true,
      current: b.id === a.id,
    }));
    d.phase = 'options';
  }

  closeHdrDialog(): void {
    const d = this.hdrDialog;
    if (!d || d.phase === 'saving') return;
    this.hdrStop?.abort();
    this.hdrStop = null;
    this.hdrDialog = null;
    this.hdrAssets = [];
  }

  setHdrOptions(patch: Partial<Pick<HdrDialog, 'align' | 'deghost'>>): void {
    const d = this.hdrDialog;
    if (d?.phase === 'options' || d?.phase === 'error') Object.assign(d, patch);
  }

  /** Leaves a frame out of the merge or takes it back (at least two stay in). */
  toggleHdrFrame(id: string): void {
    const d = this.hdrDialog;
    if (!d || (d.phase !== 'options' && d.phase !== 'error')) return;
    const row = d.frames.find((f) => f.id === id);
    if (!row) return;
    if (row.include && d.frames.filter((f) => f.include).length <= 2) return;
    row.include = !row.include;
  }

  private hdrProgress(label: string, fraction: number): void {
    if (!this.hdrDialog) return;
    this.hdrDialog.label = label;
    this.hdrDialog.fraction = fraction;
  }

  /** Merges the chosen frames, uploads the HDR DNG, stacks it with the bracket and opens it. */
  async mergeHdr(): Promise<void> {
    const d = this.hdrDialog;
    const a = this.asset;
    const s = this.session;
    if (!d || !a || !s || !this.camera || d.blocked || (d.phase !== 'options' && d.phase !== 'error')) return;
    const chosen = new Set(d.frames.filter((f) => f.include).map((f) => f.id));
    const frames = this.hdrAssets.filter((f) => chosen.has(f.id));
    if (frames.length < 2) return;
    const stop = new AbortController();
    this.hdrStop = stop;
    d.phase = 'building';
    d.error = null;
    try {
      // Two big decodes at once can run LibRaw out of memory: let the editor's own finish first.
      if (this.fullStatus === 'decoding') {
        this.hdrProgress('Waiting for the full-resolution decode', 0);
        await s.full().catch(() => {});
      }
      const built = await buildHdr({
        frames: frames.map((asset) => ({ asset, session: asset.id === a.id && s instanceof RawSession ? s : null })),
        align: d.align,
        deghost: d.deghost,
        software: APP_ID,
        download: (asset, onProgress, signal) => downloadOriginal({ id: asset.id, checksum: asset.checksum }, (f) => onProgress(f), signal),
        preview: (half, meta) => this.renderHdrPreview(half, meta),
        onProgress: (label, f) => this.hdrProgress(label, f),
        signal: stop.signal,
      });
      if (this.hdrDialog !== d) return;
      if (!built.verification.ok) throw new Error(built.verification.text);
      d.phase = 'saving';
      const id = await saveHdr({ built, frames, align: d.align, deghost: d.deghost, onProgress: (step, f) => this.hdrProgress(HDR_SAVE_LABEL[step], f) });
      this.hdrProgress('Opening the HDR', 1);
      await cacheDng(id, built.bytes);
      this.hdrStop = null;
      this.hdrDialog = null;
      this.hdrAssets = [];
      await this.switchPhoto(id);
    } catch (e) {
      if (this.hdrDialog !== d) return;
      this.hdrStop = null;
      if (stop.signal.aborted) {
        d.phase = 'options';
        return;
      }
      console.error(e);
      d.phase = 'error';
      d.error = e instanceof Error ? e.message : String(e);
    }
  }

  /** Stops a running merge (nothing has been uploaded until it finishes). */
  stopHdr(): void {
    if (this.hdrDialog?.phase === 'building') this.hdrStop?.abort();
  }

  /**
   * The merged photo with its starting settings, for the DNG's previews: rendered on a renderer
   * of its own (the editor's keeps showing the open photo, its masks and caches).
   */
  private async renderHdrPreview(half: LinearImage, meta: RawMeta): Promise<ImageData> {
    const r = new Renderer(document.createElement('canvas'));
    try {
      const camera = cameraInfo(meta);
      r.setSource(half, camera);
      r.setProfileLooks((await fujiLooks.quiet()) ?? {});
      const recipe = withAutoHdr(r, defaultRecipe(), $state.snapshot(this.autoParams) as AutoParams);
      recipe.crop.rotate90 = ((4 - quarterTurnsFromFlip(camera.flip)) % 4) as Recipe['crop']['rotate90'];
      return await r.exportImage(recipe, half);
    } finally {
      r.dispose();
    }
  }

  /**
   * HDR from this photo alone, when there is no bracket: a RAW holds more range than the screen
   * shows, so HDR at Auto's amount with Auto tone on top brings it out (one history step).
   */
  hdrFromPhoto(): void {
    if (this.readOnlyGuard() || !this.renderer || this.status !== 'ready') return;
    const recipe = withAutoHdr(this.renderer, $state.snapshot(this.recipe) as Recipe, $state.snapshot(this.autoParams) as AutoParams);
    this.recipe.basic = recipe.basic;
    this.hdrDialog = null;
    this.hdrAssets = [];
    this.changed(true, `HDR ${recipe.basic.hdr}`);
    this.autoApplied = null;
  }

  /** Where "back" goes: the page the user came from, pointing at the stack's front photo if saved. */
  backUrl(): string {
    if (this.standalone) return libraryUrl(this.asset?.id);
    const renderId = this.recipe.render?.assetId;
    const rawId = this.asset?.id;
    let path = this.returnPath ?? (rawId ? `/photos/${rawId}` : '/photos');
    // The editor may have been opened from the RAW or from an earlier render (the top of
    // the stack); either way, come back to the current render, or to the RAW when Save
    // keeps the RAW in front.
    const target = rawId && renderId && this.asset?.stack?.primaryAssetId === rawId ? rawId : renderId;
    if (target) {
      for (const id of [rawId, renderId, ...this.pastRenders]) {
        if (id && id !== target && path.includes(id)) path = path.replaceAll(id, target);
      }
    }
    return path;
  }

  /**
   * Immich's grid the photo was opened from (timeline, album, person, search…), scrolled to it:
   * G, Lightroom's Library grid. backUrl is the photo itself (E, Lightroom's Loupe).
   */
  gridUrl(): string {
    if (this.standalone) return libraryUrl(this.asset?.id);
    const renderId = this.recipe.render?.assetId;
    const rawId = this.asset?.id ?? null;
    return gridPath(this.backUrl(), rawId && renderId && this.asset?.stack?.primaryAssetId !== rawId ? renderId : rawId);
  }

  /** Keeps the editor's own address in step after a save: its way back names the new render. */
  private syncReturnPath(): void {
    const back = this.backUrl();
    if (!isSafeReturnPath(back)) return;
    this.returnPath = back;
    const q = new URLSearchParams(location.search);
    q.set('return', back);
    history.replaceState(history.state, '', `${location.pathname}?${q}`);
  }

  /**
   * After a save in this session, waits (up to 20 s) until Immich has made the new render's
   * preview, so the photo shows up right away when going back instead of an old or empty one.
   */
  async waitForRender(): Promise<void> {
    const id = this.savedRenderId;
    if (!id || id !== this.recipe.render?.assetId) return;
    this.saving = { label: 'Waiting for Immich to prepare the photo', fraction: 1 };
    try {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        try {
          const res = await fetch(apiUrl(`/assets/${id}/thumbnail?size=preview`), { headers: authHeaders(), credentials: 'same-origin', cache: 'no-store' });
          if (res.ok) return;
        } catch {
          // keep trying until the deadline
        }
        await new Promise((r) => setTimeout(r, 700));
      }
    } finally {
      this.saving = null;
    }
  }

  /** Editor URL for another asset with the same context and return path (filmstrip). */
  urlFor(assetId: string): string {
    if (this.standalone) return localEditorUrl(assetId);
    const q = new URLSearchParams({ asset: assetId });
    if (this.ctx) q.set('ctx', this.ctx);
    if (this.returnPath) q.set('return', this.returnPath.replace(this.asset?.id ?? '\u0000', assetId));
    return `${import.meta.env.BASE_URL}?${q}`;
  }
}

export const editor = new Editor();

// `?agent`: the page the MCP server (services/editor-mcp) drives headless. It exposes a small
// typed bridge, globalThis.__rawAgent, over this editor.
if (AGENT_PAGE) void import('../agent/bridge.svelte.ts').then((m) => m.installAgentBridge(editor));

// `?debug` exposes the editor for inspection from the console and tests.
if (new URLSearchParams(location.search).has('debug')) {
  (globalThis as { __editor?: Editor }).__editor = editor;
  // The fitted tone windows, to try other values against Lightroom's exports.
  (globalThis as { __toneWindows?: unknown }).__toneWindows = TONE_WINDOWS;
}
