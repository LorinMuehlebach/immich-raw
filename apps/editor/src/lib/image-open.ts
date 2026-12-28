// Opens a developed photo (JPEG, PNG, WebP, HEIC, ...) for editing, and says what to warn about.
// HEIC goes to our own decoding first (heif.ts: the device's HEVC decoder, and libheif where the
// deployment allows it): full size, with its Display P3 colours, the same pixels in every browser.
// Everything else, and a HEIC those can't read, is decoded by the browser. A file the browser can't
// read either (TIFF, an HDR HEIC, a HEIC outside Safari on a device without HEVC, ...) is edited
// from Immich's full-size JPEG of it instead, which may be smaller than the original.
import { ImageSession, UnsupportedHeifError, heicSettings, isHeic, type HeicFailure } from '@immich-raw/decoder';
import { loadHeicSettings } from './heic-config.ts';
import type { AssetResponseDto } from '@immich/sdk';
import { downloadFullsizePreview } from './immich/download.ts';

type ImageAsset = Pick<AssetResponseDto, 'id' | 'originalFileName' | 'originalMimeType' | 'exifInfo'>;

export interface OpenedImage {
  session: ImageSession;
  /** Opened from Immich's JPEG of the photo: the browser can't read the original. */
  fromPreview: boolean;
  /** For a HEIC opened from Immich's JPEG: why it couldn't be decoded here (the note says so). */
  heicFailure?: HeicFailure;
}

/** A photo an export rendered from Immich's JPEG of it, not from the original (openImageSession). */
export interface PreviewFallback {
  fileName: string;
  /** The JPEG's size. */
  width: number;
  height: number;
  heicFailure?: HeicFailure;
}

/** Why the original couldn't be used, for export messages: "this device can't decode HEIC", ... */
function fallbackReason(f: Pick<PreviewFallback, 'fileName' | 'heicFailure'>): string {
  switch (f.heicFailure) {
    case 'no-hevc':
      return "this device can't decode HEIC";
    case 'download':
      return 'the HEIC decoder could not be downloaded';
    case 'hdr':
      return "HDR HEIC photos can't be decoded yet";
    case 'off':
      return 'HEIC decoding is turned off on this server';
    default:
      return `this browser can't read ${formatName(f.fileName)} files`;
  }
}

/** The warning for one photo saved or exported from Immich's JPEG: "IMG_1.HEIC was rendered from ...". */
export function fallbackWarning(f: PreviewFallback): string {
  return `${f.fileName} was rendered from Immich's ${f.width} × ${f.height} JPEG of it, not the original: ${fallbackReason(f)}.`;
}

/** The notes for a batch: one per reason, naming the first few photos. */
export function fallbackNotes(list: readonly PreviewFallback[]): string[] {
  const byReason = new Map<string, string[]>();
  for (const f of list) {
    const reason = fallbackReason(f);
    byReason.set(reason, [...(byReason.get(reason) ?? []), f.fileName]);
  }
  return [...byReason].map(([reason, names]) => {
    if (names.length === 1) return `${names[0]} was rendered from Immich's smaller JPEG of it, not the original: ${reason}.`;
    const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
    return `${names.length} photos were rendered from Immich's smaller JPEGs, not the originals (${shown}): ${reason}.`;
  });
}

/** The file format for messages: "JPEG", "HEIC", "PNG", ... ("Photo" without an extension). */
export function formatName(fileName: string | null | undefined): string {
  const name = fileName ?? '';
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toUpperCase() : '';
  if (ext === 'JPG' || ext === 'JPE' || ext === 'JFIF') return 'JPEG';
  if (ext === 'TIF') return 'TIFF';
  return ext || 'Photo';
}

export async function openImageSession(asset: ImageAsset, bytes: Uint8Array, signal?: AbortSignal): Promise<OpenedImage> {
  const exif = asset.exifInfo;
  let heicFailure: HeicFailure | undefined;
  if (isHeic(bytes)) {
    await loadHeicSettings();
    if (heicSettings().mode === 'off') heicFailure = 'off';
    else {
      try {
        return { session: await ImageSession.openHeic(bytes, exif, signal), fromPreview: false };
      } catch (e) {
        signal?.throwIfAborted();
        heicFailure = e instanceof UnsupportedHeifError ? e.reason : 'format';
        console.warn(`Can't decode ${asset.originalFileName} here; trying the browser`, e);
      }
    }
  }
  try {
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: asset.originalMimeType ?? '' });
    return { session: await ImageSession.open(blob, exif), fromPreview: false };
  } catch (e) {
    signal?.throwIfAborted();
    console.warn(`The browser can't read ${asset.originalFileName}; opening Immich's full-size JPEG of it`, e);
  }
  const preview = await downloadFullsizePreview(asset.id, signal);
  try {
    return { session: await ImageSession.open(new Blob([preview as Uint8Array<ArrayBuffer>]), exif), fromPreview: true, ...(heicFailure ? { heicFailure } : {}) };
  } catch (e) {
    signal?.throwIfAborted();
    console.warn('Immich\'s full-size JPEG could not be read either', e);
    throw new Error(`This browser can't read ${formatName(asset.originalFileName)} files, and Immich has no copy of this photo it can read.`);
  }
}

/** The tag next to the file name, e.g. "JPEG, not a RAW". */
export function notRawTag(fileName: string | null | undefined): string {
  return `${formatName(fileName)}, not a RAW`;
}

/** Why a photo that isn't a RAW won't edit as well (the title tag's tooltip, the banner). */
export function notRawExplanation(fileName: string | null | undefined): string {
  return (
    `You can edit this ${formatName(fileName)}, but it won't come out as well as a RAW: the camera has already set its ` +
    'white balance, contrast and sharpening and kept only 8 bits per colour, so big changes can show banding and blown-out highlights.'
  );
}

/**
 * The banner's extra lines when the editor works on Immich's JPEG of the photo. `heicFailure`:
 * why a HEIC couldn't be decoded here; `mode`: the deployment's HEIC_DECODER.
 */
export function previewExplanation(
  fileName: string | null | undefined,
  opened: { width: number; height: number },
  original?: { width?: number | null; height?: number | null },
  heicFailure?: HeicFailure,
  mode = heicSettings().mode,
): string {
  const size = `${opened.width} × ${opened.height}`;
  const orig = original?.width && original.height ? ` (the original is ${original.width} × ${original.height})` : '';
  const editing = `you are editing Immich's ${size} JPEG of it${orig}`;
  switch (heicFailure) {
    case 'no-hevc':
      return (
        `It has no HEVC decoder the browser can use, so ${editing}, with its colours reduced to sRGB. ` +
        'Safari, and Chrome or Edge on a computer or phone that decodes HEVC, open the original.' +
        (mode === 'device' ? ' Your administrator can also allow a downloaded HEIC decoder for this browser.' : '')
      );
    case 'download':
      return `The HEIC decoder could not be downloaded, so ${editing}. Check your internet connection, or ask your administrator.`;
    case 'hdr':
      return `HDR HEIC photos can't be decoded yet, so ${editing}.`;
    case 'off':
      return `HEIC decoding is turned off on this server, so ${editing}.`;
    default:
      return `This browser can't read ${formatName(fileName)} files, so ${editing}.`;
  }
}
