// Adds photos from this device to the standalone editor (mode.ts): each file goes into this
// browser's store (store.ts) with the asset record Immich would make of it (its EXIF: camera,
// lens, exposure, capture time and place) and two pictures for the filmstrip and the loading
// screen: the camera's own JPEG in a RAW, the photo itself otherwise. Nothing leaves the device.
import type { AssetResponseDto } from '@immich/sdk';
import { readRafPreview, readRawInfo, type RawFileInfo } from '@immich-raw/decoder';
import { RAW_EXTENSIONS, isRawFilename } from '@immich-raw/inject/raw';
import { sha1Base64 } from '../immich/upload.ts';
import { captureTimes, exposureText, readExif, type PhotoExif } from './exif.ts';
import { LOCAL_USER, LOCAL_USER_ID } from './local-api.ts';
import type { LocalStore } from './store.ts';

/** Developed photos the browser (or the editor's HEIC decoder) can open. */
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.heic', '.heif'] as const;

/** For the file picker's accept attribute. */
export const ACCEPT = [...RAW_EXTENSIONS, ...IMAGE_EXTENSIONS].join(',');

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.heic': 'image/heic', '.heif': 'image/heif' };

const extension = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
};

/** Whether the editor can open a file of this name. */
export function canOpen(name: string): boolean {
  return isRawFilename(name) || (IMAGE_EXTENSIONS as readonly string[]).includes(extension(name));
}

/** The long side of the pictures made of each photo, pixels. */
export const THUMBNAIL_SIZE = 480;
export const PREVIEW_SIZE = 1440;

export interface LocalAssetInput {
  id: string;
  name: string;
  size: number;
  checksum: string;
  /** The file's own date (ms), for a photo without a capture date. */
  lastModified: number;
  /** When it was added (ISO). */
  now: string;
  exif: PhotoExif | null;
  raw: Omit<RawFileInfo, 'thumbnail'> | null;
  /** The photo's size as it shows, when known. */
  width: number | null;
  height: number | null;
}

const round = (v: number | undefined, per: number): number | null => (v ? Math.round(v * per) / per : null);

/** LibRaw's flip as an EXIF orientation. */
const FLIP_ORIENTATION: Record<number, number> = { 3: 3, 5: 8, 6: 6 };

/** The asset record of a photo added from this device, as Immich would describe the file. */
export function localAsset(i: LocalAssetInput): AssetResponseDto {
  const e = i.exif ?? {};
  const r = i.raw;
  const isRaw = isRawFilename(i.name);
  const times = captureTimes(e.dateTimeOriginal, e.offsetTimeOriginal) ?? (r?.takenAt ? { local: r.takenAt, utc: r.takenAt, timeZone: null } : null);
  const fileDate = new Date(Number.isFinite(i.lastModified) && i.lastModified > 0 ? i.lastModified : Date.parse(i.now)).toISOString();
  const orientation = e.orientation ?? (r ? FLIP_ORIENTATION[r.flip] : undefined);
  return {
    id: i.id,
    checksum: i.checksum,
    originalFileName: i.name,
    originalMimeType: isRaw ? 'image/x-raw' : (MIME[extension(i.name)] ?? 'application/octet-stream'),
    originalPath: i.name,
    type: 'IMAGE' as AssetResponseDto['type'],
    visibility: 'timeline' as AssetResponseDto['visibility'],
    ownerId: LOCAL_USER_ID,
    owner: { id: LOCAL_USER.id, name: LOCAL_USER.name, email: LOCAL_USER.email, avatarColor: LOCAL_USER.avatarColor, profileChangedAt: LOCAL_USER.profileChangedAt, profileImagePath: '' },
    createdAt: i.now,
    updatedAt: i.now,
    fileCreatedAt: times?.utc ?? fileDate,
    fileModifiedAt: fileDate,
    localDateTime: times?.local ?? fileDate,
    width: i.width ?? r?.width ?? null,
    height: i.height ?? r?.height ?? null,
    duration: null,
    thumbhash: null,
    hasMetadata: true,
    isArchived: false,
    isEdited: false,
    isFavorite: false,
    isOffline: false,
    isTrashed: false,
    stack: null,
    tags: [],
    people: [],
    exifInfo: {
      make: e.make || r?.make || null,
      model: e.model || r?.model || null,
      lensModel: e.lensModel || r?.lens || null,
      iso: e.iso || r?.iso || null,
      // LibRaw's are 32-bit floats (5.6 is 5.5999999...): rounded as Immich shows them.
      fNumber: round(e.fNumber || r?.aperture, 10),
      exposureTime: exposureText(e.exposureTime || r?.shutter),
      focalLength: round(e.focalLength || r?.focalLength, 100),
      dateTimeOriginal: times?.utc ?? null,
      timeZone: times?.timeZone ?? null,
      latitude: e.latitude ?? null,
      longitude: e.longitude ?? null,
      description: e.description ?? null,
      orientation: orientation ? String(orientation) : null,
      exifImageWidth: i.width ?? r?.width ?? null,
      exifImageHeight: i.height ?? r?.height ?? null,
      fileSizeInByte: i.size,
      rating: null,
    },
  };
}

export interface ImportResult {
  /** The photos added, and those that were already here, in the order given. */
  ids: string[];
  /** How many of them are new. */
  added: number;
  skipped: { name: string; reason: string }[];
}

/**
 * Adds these files to `store`. A file already there (the same bytes) isn't added again; one the
 * editor can't open is skipped with the reason. `onProgress` is called before each file.
 */
export async function importPhotos(files: readonly File[], store: LocalStore, onProgress?: (index: number, total: number, name: string) => void): Promise<ImportResult> {
  const result: ImportResult = { ids: [], added: 0, skipped: [] };
  const known = new Map((await store.listAssets()).map((a) => [a.checksum, a.id]));
  // Ask the browser not to clear the photos when the disk runs low (best effort).
  void navigator.storage?.persist?.().catch(() => false);
  for (const [index, file] of files.entries()) {
    onProgress?.(index, files.length, file.name);
    if (!canOpen(file.name)) {
      result.skipped.push({ name: file.name, reason: 'not a RAW or a photo the editor opens' });
      continue;
    }
    try {
      const checksum = await sha1Base64(file);
      const existing = known.get(checksum);
      if (existing) {
        result.ids.push(existing);
        continue;
      }
      const asset = await addPhoto(file, checksum, store);
      known.set(checksum, asset.id);
      result.ids.push(asset.id);
      result.added++;
    } catch (e) {
      console.error(e);
      result.skipped.push({ name: file.name, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return result;
}

async function addPhoto(file: File, checksum: string, store: LocalStore): Promise<AssetResponseDto> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isRaw = isRawFilename(file.name);
  let exif = readExif(bytes);
  let raw: RawFileInfo | null = null;
  let source: { bitmap: ImageBitmap; turn: number } | null = null;
  if (isRaw) {
    // A RAF's EXIF is in its JPEG.
    if (!exif && extension(file.name) === '.raf') {
      const jpeg = readRafPreview(bytes);
      if (jpeg) exif = readExif(jpeg);
    }
    raw = await readRawInfo(bytes).catch((e: unknown) => {
      throw new Error(`LibRaw can't read it (${e instanceof Error ? e.message : String(e)})`);
    });
    source = await embeddedPicture(raw).catch(() => null);
  } else {
    // The browser turns it as its EXIF says. A HEIC it can't read gets no pictures (the editor
    // decodes it itself).
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (bitmap) source = { bitmap, turn: 0 };
  }
  let pictures: { thumbnail: Blob; preview: Blob } | null = null;
  if (source) {
    try {
      pictures = { thumbnail: await picture(source.bitmap, source.turn, THUMBNAIL_SIZE, 0.8), preview: await picture(source.bitmap, source.turn, PREVIEW_SIZE, 0.85) };
    } finally {
      source.bitmap.close();
    }
  }
  const shown = source ? (source.turn % 180 ? { width: source.bitmap.height, height: source.bitmap.width } : null) : null;
  const asset = localAsset({
    id: crypto.randomUUID(),
    name: file.name,
    size: file.size,
    checksum,
    lastModified: file.lastModified,
    now: new Date().toISOString(),
    exif,
    raw,
    width: raw ? null : (shown?.width ?? source?.bitmap.width ?? null),
    height: raw ? null : (shown?.height ?? source?.bitmap.height ?? null),
  });
  await store.addPhoto({ asset, original: file, thumbnail: pictures?.thumbnail ?? null, preview: pictures?.preview ?? null });
  return asset;
}

/** The camera's picture in a RAW, and how far to turn it to show upright (degrees clockwise). */
async function embeddedPicture(info: RawFileInfo): Promise<{ bitmap: ImageBitmap; turn: number } | null> {
  const t = info.thumbnail;
  if (!t) return null;
  const turn = info.flip === 3 ? 180 : info.flip === 6 ? 90 : info.flip === 5 ? 270 : 0;
  if (t.format === 'jpeg') {
    // As stored: LibRaw's flip says how to turn it.
    const bitmap = await createImageBitmap(new Blob([t.data as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), { imageOrientation: 'none' });
    return { bitmap, turn };
  }
  if (t.data.length < t.width * t.height * 3) return null;
  const rgba = new ImageData(t.width, t.height);
  for (let i = 0, j = 0; i < t.width * t.height; i++, j += 3) {
    rgba.data[i * 4] = t.data[j]!;
    rgba.data[i * 4 + 1] = t.data[j + 1]!;
    rgba.data[i * 4 + 2] = t.data[j + 2]!;
    rgba.data[i * 4 + 3] = 255;
  }
  return { bitmap: await createImageBitmap(rgba), turn };
}

/** A JPEG of `bitmap`, turned `turn` degrees clockwise, its long side at most `size`. */
async function picture(bitmap: ImageBitmap, turn: number, size: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const sideways = turn % 180 !== 0;
  const canvas = new OffscreenCanvas(sideways ? h : w, sideways ? w : h);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}
