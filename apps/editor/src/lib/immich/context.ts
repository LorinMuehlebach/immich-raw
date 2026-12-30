// Filmstrip: the photos around the one being edited, from the place it was opened from. A RAW
// and its camera JPEG are one cell (the RAW); the editor's own JPEGs aren't listed.
// The inject script passes ctx as album:<id>, person:<id> or timeline. An album or person shows
// all its photos (up to FILMSTRIP_LIMIT around the open one); the timeline shows the library
// around the open photo, TIMELINE_PAGE on either side, and goes on a page at a time
// (extendFilmstrip) as the strip nears either end.
import { AssetOrder, AssetTypeEnum, AssetVisibility, SearchOrderField, searchAssets, type AssetResponseDto, type ExifResponseDto, type SearchFilter } from '@immich/sdk';
import { captureBaseName, isRawFilename } from '@immich-raw/inject/raw';

export const FILMSTRIP_LIMIT = 300;
/** Timeline: photos loaded on either side of the open one at first, and with each extension. */
export const TIMELINE_PAGE = 150;
const PAGE_SIZE = 1000; // Immich's maximum
const MAX_PAGES = 5;
/** At most this many photos go to the cull view from the filmstrip. */
export const CULL_LIMIT = PAGE_SIZE * MAX_PAGES;
const SAME_DAY_MS = 12 * 3600 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type FilmstripContext = { kind: 'album'; id: string } | { kind: 'person'; id: string } | { kind: 'timeline' };

export function parseContext(ctx: string | null | undefined): FilmstripContext {
  const m = /^(album|person):(.+)$/.exec(ctx ?? '');
  if (m && UUID.test(m[2]!)) return { kind: m[1] as 'album' | 'person', id: m[2]!.toLowerCase() };
  return { kind: 'timeline' };
}

/** Capture time used for ordering: EXIF date, else Immich's local date, else file date. */
export function captureTime(a: Pick<AssetResponseDto, 'localDateTime' | 'fileCreatedAt' | 'exifInfo'>): number {
  const t = Date.parse(a.localDateTime ?? '') || Date.parse(a.exifInfo?.dateTimeOriginal ?? '') || Date.parse(a.fileCreatedAt ?? '');
  return Number.isFinite(t) ? t : 0;
}

/** Camera settings of a shot: ISO, focal length, aperture, shutter. */
export function shotSettings(x: Pick<ExifResponseDto, 'iso' | 'focalLength' | 'fNumber' | 'exposureTime'> | null | undefined): string[] {
  if (!x) return [];
  const parts: string[] = [];
  if (x.iso) parts.push(`ISO ${x.iso}`);
  if (x.focalLength) parts.push(`${Math.round(x.focalLength)} mm`);
  if (x.fNumber) parts.push(`ƒ/${x.fNumber}`);
  if (x.exposureTime) parts.push(`${x.exposureTime} s`);
  return parts;
}

/**
 * Structured search filter (flat fields are deprecated since Immich 3.2). Unlike the flat
 * search, `filter` also returns trashed assets, so trash is excluded explicitly.
 * `originalFileName.endsWith` is case-insensitive.
 */
export function filmstripFilter(ctx: FilmstripContext, current: Pick<AssetResponseDto, 'fileCreatedAt'>): SearchFilter {
  const filter = photosFilter(ctx.kind === 'timeline');
  if (ctx.kind === 'album') filter.albumIds = { any: [ctx.id] };
  else if (ctx.kind === 'person') filter.personIds = { any: [ctx.id] };
  else {
    const t = Date.parse(current.fileCreatedAt);
    if (Number.isFinite(t)) {
      filter.takenAt = { gte: new Date(t - SAME_DAY_MS).toISOString(), lte: new Date(t + SAME_DAY_MS).toISOString() };
    }
  }
  return filter;
}

/**
 * Every photo the filmstrip may show: images, not trashed, hidden or locked. From the timeline
 * also not archived, as Immich's timeline leaves them out; its albums and people's pages show them.
 */
function photosFilter(timeline: boolean): SearchFilter {
  const hidden = [AssetVisibility.Locked, AssetVisibility.Hidden, ...(timeline ? [AssetVisibility.Archive] : [])];
  return {
    trashedAt: { eq: null },
    visibility: { notIn: hidden },
    type: { eq: AssetTypeEnum.Image },
  };
}

/** The editor's JPEGs of a photo: `<name>.edit.jpg` (`.edit-2.jpg`, … for copies). */
export const isEditorRender = (name: string): boolean => /\.edit(-\d+)?\.jpe?g$/i.test(name);

/** RAW + JPEG of one press of the shutter: the same name and camera, at most this far apart. */
const PAIR_MS = 2000;

const cameraOf = (a: Pick<AssetResponseDto, 'exifInfo'>) => `${a.exifInfo?.make ?? ''} ${a.exifInfo?.model ?? ''}`.trim().toLowerCase();

/** Two files are one capture: a RAW and a photo of the same name, the same camera (or an unknown one), close in time. */
function twins(raw: AssetResponseDto, other: AssetResponseDto): boolean {
  if (captureBaseName(raw.originalFileName) !== captureBaseName(other.originalFileName)) return false;
  const [a, b] = [cameraOf(raw), cameraOf(other)];
  return (a === b || !a || !b) && Math.abs(captureTime(raw) - captureTime(other)) <= PAIR_MS;
}

/**
 * One cell per capture: drops trash, duplicates and the editor's JPEGs; a RAW and its camera
 * JPEG show as the RAW (as the JPEG when that is the open photo). Sorted by capture time, with
 * `current` and a window around it.
 */
export function arrangeFilmstrip(items: AssetResponseDto[], current: AssetResponseDto, limit = FILMSTRIP_LIMIT): AssetResponseDto[] {
  const seen = new Set<string>();
  let list = items.filter((a) => {
    if (seen.has(a.id) || a.isTrashed || (a.id !== current.id && isEditorRender(a.originalFileName))) return false;
    seen.add(a.id);
    return true;
  });
  if (!seen.has(current.id)) list.push(current);
  const raws = list.filter((a) => isRawFilename(a.originalFileName));
  const currentIsTwin = !isRawFilename(current.originalFileName) && raws.find((r) => twins(r, current));
  list = list.filter((a) => {
    if (a.id === current.id) return true;
    if (isRawFilename(a.originalFileName)) return !(currentIsTwin && currentIsTwin.id === a.id);
    return !raws.some((r) => twins(r, a));
  });
  list.sort((a, b) => captureTime(a) - captureTime(b) || a.originalFileName.localeCompare(b.originalFileName));
  if (list.length <= limit) return list;
  const i = list.findIndex((a) => a.id === current.id);
  const start = Math.max(0, Math.min(list.length - limit, i - Math.floor(limit / 2)));
  return list.slice(start, start + limit);
}

/** Every asset the filter finds, up to `max` (and MAX_PAGES pages); with their EXIF (the stars are there). */
async function searchAll(filter: SearchFilter, max = FILMSTRIP_LIMIT * 3): Promise<AssetResponseDto[]> {
  const items: AssetResponseDto[] = [];
  // With `filter`/`orderBy`, Immich 3.3.6 rejects the old `page` field: page with `cursor`.
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const res = await searchAssets({
      metadataSearchDto: {
        filter,
        size: PAGE_SIZE,
        withExif: true,
        orderBy: { field: SearchOrderField.LocalDateTime, direction: AssetOrder.Asc },
        ...(cursor ? { cursor } : {}),
      },
    });
    items.push(...res.assets.items);
    cursor = res.assets.nextCursor ?? undefined;
    if (!cursor || items.length >= max) break;
  }
  return items;
}

/** Where the timeline goes on in one direction: the search and its next page (Immich's cursor). */
export interface TimelineEdge {
  dir: 'older' | 'newer';
  /** From the open photo's time on (inclusive: photos of the same second are on both sides). */
  from: string;
  cursor?: string;
}

export interface Filmstrip {
  /** The cells, in order (arrangeFilmstrip). */
  items: AssetResponseDto[];
  /** Everything found so far, before arranging. */
  found: AssetResponseDto[];
  /** More to load that way; null at the end, and always for an album or person. */
  older: TimelineEdge | null;
  newer: TimelineEdge | null;
}

/** One page of the timeline from an edge, and the edge after it (null at the end). */
async function timelinePage(edge: TimelineEdge): Promise<{ items: AssetResponseDto[]; next: TimelineEdge | null }> {
  const res = await searchAssets({
    metadataSearchDto: {
      filter: { ...photosFilter(true), takenAt: edge.dir === 'older' ? { lte: edge.from } : { gte: edge.from } },
      size: TIMELINE_PAGE,
      withExif: true,
      orderBy: { field: SearchOrderField.FileCreatedAt, direction: edge.dir === 'older' ? AssetOrder.Desc : AssetOrder.Asc },
      ...(edge.cursor ? { cursor: edge.cursor } : {}),
    },
  });
  const cursor = res.assets.nextCursor;
  return { items: res.assets.items, next: cursor && res.assets.items.length ? { ...edge, cursor } : null };
}

export async function loadFilmstrip(ctx: string | null, current: AssetResponseDto): Promise<Filmstrip> {
  try {
    const c = parseContext(ctx);
    if (c.kind !== 'timeline') {
      const found = await searchAll(filmstripFilter(c, current));
      return { items: arrangeFilmstrip(found, current), found, older: null, newer: null };
    }
    const from = current.fileCreatedAt;
    const [older, newer] = await Promise.all([timelinePage({ dir: 'older', from }), timelinePage({ dir: 'newer', from })]);
    const found = [...older.items, ...newer.items];
    return { items: arrangeFilmstrip(found, current, Infinity), found, older: older.next, newer: newer.next };
  } catch (e) {
    console.warn('Filmstrip: search failed', e);
    return { items: [current], found: [current], older: null, newer: null };
  }
}

/** The timeline's next page that way (the strip neared its end); the new photos come back as `added`. */
export async function extendFilmstrip(strip: Filmstrip, dir: 'older' | 'newer', current: AssetResponseDto): Promise<Filmstrip & { added: AssetResponseDto[] }> {
  const edge = strip[dir];
  if (!edge) return { ...strip, added: [] };
  const known = new Set(strip.found.map((a) => a.id));
  const page = await timelinePage(edge);
  const added = page.items.filter((a) => !known.has(a.id));
  const found = [...strip.found, ...added];
  return { ...strip, [dir]: page.next, items: arrangeFilmstrip(found, current, Infinity), found, added };
}

/**
 * Which of these photos carry one of these tags (the reject tags), as ids. One search over the
 * filmstrip's album or person, or over the time the photos span on the timeline.
 */
export async function loadTagged(ctx: string | null, current: AssetResponseDto, tagIds: string[], photos: readonly AssetResponseDto[]): Promise<Set<string>> {
  if (!tagIds.length || !photos.length) return new Set();
  const c = parseContext(ctx);
  let filter: SearchFilter;
  if (c.kind === 'timeline') {
    const times = photos.map((a) => Date.parse(a.fileCreatedAt)).filter(Number.isFinite);
    if (!times.length) return new Set();
    filter = { ...photosFilter(true), takenAt: { gte: new Date(Math.min(...times)).toISOString(), lte: new Date(Math.max(...times)).toISOString() } };
  } else filter = filmstripFilter(c, current);
  const ids = new Set(photos.map((a) => a.id));
  const found = await searchAll({ ...filter, tagIds: { any: tagIds } }, CULL_LIMIT);
  return new Set(found.filter((a) => ids.has(a.id)).map((a) => a.id));
}

/**
 * Every photo of the filmstrip's album, person or day (not only the window it shows), for the cull
 * view: the open photo first among them, up to CULL_LIMIT. `capped` when there were more.
 */
export async function loadContextIds(ctx: string | null, current: AssetResponseDto): Promise<{ ids: string[]; capped: boolean }> {
  const found = await searchAll(filmstripFilter(parseContext(ctx), current), CULL_LIMIT);
  const ids = [...new Set([current.id, ...found.filter((a) => !a.isTrashed).map((a) => a.id)])].slice(0, CULL_LIMIT);
  return { ids, capped: found.length >= CULL_LIMIT };
}
