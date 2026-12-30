// Immich's API as far as the editor page uses it, answered from this browser's store (store.ts)
// in standalone mode (mode.ts). install.ts routes the page's requests to /api here, so the
// editor's Immich code (the SDK and its own fetches) runs unchanged.
//
// Served: the user and server version; a photo's record, original, thumbnail and preview; its
// metadata (the saved edit, virtual copies, snapshots, history); the structured search (the
// filmstrip); stars, favourites and tags (pick, reject). Albums, people and stacks are empty.
// Anything else (uploads, deleting, stacking) answers 501: the editor hides what needs it.
import type { AssetMetadataResponseDto, AssetResponseDto, TagResponseDto, UserAdminResponseDto } from '@immich/sdk';
import type { LocalStore } from './store.ts';

/** The one user of a standalone editor: owns every photo kept in this browser. */
export const LOCAL_USER_ID = 'local';

export const LOCAL_USER: UserAdminResponseDto = {
  id: LOCAL_USER_ID,
  name: '',
  email: '',
  avatarColor: 'primary' as UserAdminResponseDto['avatarColor'],
  clusterGroupId: '',
  createdAt: new Date(0).toISOString(),
  deletedAt: null,
  isAdmin: false,
  license: null,
  oauthId: '',
  profileChangedAt: new Date(0).toISOString(),
  profileImagePath: '',
  quotaSizeInBytes: null,
  quotaUsageInBytes: null,
  shouldChangePassword: false,
  status: 'active' as UserAdminResponseDto['status'],
  storageLabel: null,
  updatedAt: new Date(0).toISOString(),
};

export const NOT_STANDALONE = 'This needs Immich: it is not available in the standalone editor.';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const empty = (status = 204) => new Response(null, { status });
const fail = (status: number, message: string) => json({ message, error: status === 404 ? 'Not Found' : status === 400 ? 'Bad Request' : 'Not Implemented', statusCode: status }, status);

type Cond = Record<string, unknown>;

/** A field of an asset as Immich's structured search names it. */
function field(a: AssetResponseDto, name: string): unknown {
  switch (name) {
    case 'id':
      return a.id;
    case 'type':
      return a.type;
    case 'visibility':
      return a.visibility;
    case 'trashedAt':
      return a.isTrashed ? a.updatedAt : null;
    case 'takenAt':
    case 'fileCreatedAt':
      return a.fileCreatedAt;
    case 'localDateTime':
      return a.localDateTime;
    case 'isFavorite':
      return a.isFavorite;
    case 'originalFileName':
      return a.originalFileName;
    case 'checksum':
      return a.checksum;
    case 'rating':
      return a.exifInfo?.rating ?? null;
    case 'tagIds':
      return (a.tags ?? []).map((t) => t.id);
    case 'albumIds':
    case 'personIds':
      return [];
    default:
      return undefined;
  }
}

/** One condition ({ eq }, { in }, { any }, { gte }, ...) on one value. */
function holds(value: unknown, cond: Cond): boolean {
  if (value === undefined) return false; // a field this store doesn't know: nothing matches
  for (const [op, want] of Object.entries(cond)) {
    const v = value as string | number | boolean | null;
    const text = typeof v === 'string' ? v.toLowerCase() : '';
    const w = typeof want === 'string' ? want.toLowerCase() : '';
    switch (op) {
      case 'eq':
        if (v !== want) return false;
        break;
      case 'ne':
        if (v === want) return false;
        break;
      case 'in':
        if (!(want as unknown[]).includes(v)) return false;
        break;
      case 'notIn':
        if ((want as unknown[]).includes(v)) return false;
        break;
      case 'any':
        if (!(value as unknown[]).some((x) => (want as unknown[]).includes(x))) return false;
        break;
      case 'all':
        if (!(want as unknown[]).every((x) => (value as unknown[]).includes(x))) return false;
        break;
      case 'gte':
      case 'gt':
      case 'lte':
      case 'lt': {
        if (v === null) return false;
        const [a, b] = typeof want === 'string' ? [Date.parse(String(v)), Date.parse(want)] : [Number(v), Number(want)];
        if (!(op === 'gte' ? a >= b : op === 'gt' ? a > b : op === 'lte' ? a <= b : a < b)) return false;
        break;
      }
      case 'startsWith':
        if (!text.startsWith(w)) return false;
        break;
      case 'endsWith':
        if (!text.endsWith(w)) return false;
        break;
      case 'contains':
      case 'like':
        if (!text.includes(w)) return false;
        break;
      default:
        return false;
    }
  }
  return true;
}

/** Whether an asset passes a structured search filter (every field, `and` and `or`). */
export function matchesFilter(a: AssetResponseDto, filter: Record<string, unknown> | undefined): boolean {
  if (!filter) return true;
  for (const [key, cond] of Object.entries(filter)) {
    if (cond === undefined) continue;
    if (key === 'or') {
      if (!(cond as Record<string, unknown>[]).some((f) => matchesFilter(a, f))) return false;
    } else if (key === 'and') {
      if (!(cond as Record<string, unknown>[]).every((f) => matchesFilter(a, f))) return false;
    } else if (!holds(field(a, key), cond as Cond)) return false;
  }
  return true;
}

interface SearchBody {
  filter?: Record<string, unknown>;
  size?: number;
  page?: number;
  cursor?: string;
  withDeleted?: boolean;
  orderBy?: { field?: string; direction?: string };
  order?: string;
  // The flat search's fields the editor uses.
  checksum?: string;
  id?: string;
  isFavorite?: boolean;
  originalFileName?: string;
}

/** Immich's POST /search/metadata over the store's assets. The cursor is where the next page starts. */
export function searchLocal(assets: AssetResponseDto[], body: SearchBody) {
  let found = assets.filter((a) => {
    if (!body.withDeleted && !body.filter && a.isTrashed) return false;
    if (body.checksum !== undefined && a.checksum !== body.checksum) return false;
    if (body.id !== undefined && a.id !== body.id) return false;
    if (body.isFavorite !== undefined && a.isFavorite !== body.isFavorite) return false;
    if (body.originalFileName !== undefined && !a.originalFileName.toLowerCase().includes(body.originalFileName.toLowerCase())) return false;
    return matchesFilter(a, body.filter);
  });
  const by = body.orderBy?.field === 'LocalDateTime' ? 'localDateTime' : 'fileCreatedAt';
  const desc = (body.orderBy?.direction ?? body.order ?? 'desc').toLowerCase() === 'desc';
  found = found.sort((x, y) => (Date.parse(x[by]) - Date.parse(y[by]) || x.originalFileName.localeCompare(y.originalFileName) || x.id.localeCompare(y.id)) * (desc ? -1 : 1));
  const size = Math.max(1, Math.min(1000, body.size ?? 250));
  const start = body.cursor ? Math.max(0, Number(body.cursor) || 0) : body.page ? (body.page - 1) * size : 0;
  const items = found.slice(start, start + size);
  const more = start + size < found.length;
  return {
    albums: { count: 0, facets: [], items: [], total: 0 },
    assets: { count: items.length, facets: [], items, total: found.length, nextCursor: more ? String(start + size) : null, nextPage: more ? String(Math.floor(start / size) + 2) : null },
  };
}

/** The tag of `value`, made (with its parents) if it isn't there; every tag touched comes back. */
async function upsertTag(store: LocalStore, value: string, now: string): Promise<TagResponseDto[]> {
  const tags = await store.listTags();
  const out: TagResponseDto[] = [];
  let parentId: string | undefined;
  const parts = value.split('/').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const v = parts.slice(0, i + 1).join('/');
    let tag = tags.find((t) => t.value === v);
    if (!tag) {
      tag = { id: crypto.randomUUID(), name: parts[i]!, value: v, createdAt: now, updatedAt: now, ...(parentId ? { parentId } : {}) };
      tags.push(tag);
      await store.putTag(tag);
    }
    parentId = tag.id;
    out.push(tag);
  }
  return out;
}

/** Puts a tag on (or with `on` false, takes it off) these assets; the ids it changed. */
async function tagEach(store: LocalStore, tagId: string, ids: string[], on: boolean): Promise<{ id: string; success: boolean; error?: string }[]> {
  const tag = (await store.listTags()).find((t) => t.id === tagId);
  if (!tag) return ids.map((id) => ({ id, success: false, error: 'not_found' }));
  const out = [];
  for (const id of ids) {
    const a = await store.getAsset(id);
    if (!a) {
      out.push({ id, success: false, error: 'not_found' });
      continue;
    }
    const tags = (a.tags ?? []).filter((t) => t.id !== tagId);
    if (on) tags.push(tag);
    await store.putAsset({ ...a, tags });
    out.push({ id, success: true });
  }
  return out;
}

/** What PUT /assets/:id and PUT /assets change on a standalone photo. */
function updated(a: AssetResponseDto, dto: Record<string, unknown>, now: string): AssetResponseDto {
  const next: AssetResponseDto = { ...a, exifInfo: { ...a.exifInfo }, updatedAt: now };
  if (typeof dto.isFavorite === 'boolean') next.isFavorite = dto.isFavorite;
  if ('rating' in dto) next.exifInfo!.rating = typeof dto.rating === 'number' && dto.rating !== 0 ? dto.rating : null;
  if (typeof dto.description === 'string') next.exifInfo!.description = dto.description;
  if (typeof dto.latitude === 'number' && typeof dto.longitude === 'number') Object.assign(next.exifInfo!, { latitude: dto.latitude, longitude: dto.longitude });
  if (typeof dto.visibility === 'string') next.visibility = dto.visibility as AssetResponseDto['visibility'];
  return next;
}

export type LocalApi = (method: string, path: string, query: URLSearchParams, body: unknown) => Promise<Response>;

/**
 * The API over `store`. `path` is the part after /api, e.g. "/assets/<id>/metadata". Changes run
 * one at a time, each reading and writing what it changes, as Immich's server does: two at once
 * (3 and X pressed quickly) would otherwise each write back what the other is changing.
 */
export function createLocalApi(store: LocalStore, now = () => new Date().toISOString()): LocalApi {
  const route = routes(store, now);
  let writes: Promise<unknown> = Promise.resolve();
  return (method, path, query, body) => {
    const m = method.toUpperCase();
    if (m === 'GET' || m === 'HEAD') return route(m, path, query, body);
    const run = writes.then(() => route(m, path, query, body));
    writes = run.catch(() => {});
    return run;
  };
}

function routes(store: LocalStore, now: () => string): LocalApi {
  return async (m, path, query, body) => {
    const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
    const b = (body ?? {}) as Record<string, unknown>;
    const [a0, a1, a2, a3] = seg;

    if (m === 'GET' && a0 === 'users' && a1 === 'me' && seg.length === 2) return json(LOCAL_USER);
    if (m === 'GET' && a0 === 'server' && a1 === 'version') return json({ major: 3, minor: 4, patch: 0, prerelease: null, featureLevel: 0 });

    if (a0 === 'assets' && a1) {
      const asset = await store.getAsset(a1);
      if (!asset) return fail(404, 'Asset not found');
      if (seg.length === 2 && m === 'GET') return json(asset);
      if (seg.length === 2 && m === 'PUT') {
        const next = updated(asset, b, now());
        await store.putAsset(next);
        return json(next);
      }
      if (a2 === 'original' && m === 'GET') {
        const blob = await store.getFile(a1, 'original');
        if (!blob) return fail(404, 'The original is missing from this browser');
        return new Response(blob, { headers: { 'Content-Type': asset.originalMimeType || 'application/octet-stream', 'Content-Length': String(blob.size) } });
      }
      if (a2 === 'thumbnail' && m === 'GET') {
        const size = query.get('size');
        if (size === 'fullsize') return fail(404, 'No full-size preview in the standalone editor');
        const blob = (size === 'thumbnail' ? await store.getFile(a1, 'thumbnail') : null) ?? (await store.getFile(a1, 'preview')) ?? (await store.getFile(a1, 'thumbnail'));
        if (!blob) return fail(404, 'No preview of this photo');
        return new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg', 'Content-Length': String(blob.size) } });
      }
      if (a2 === 'metadata') {
        const items = await store.getMetadata(a1);
        if (m === 'GET' && seg.length === 3) return json(items);
        if (m === 'PUT' && seg.length === 3) {
          const upserts = (b.items as { key: string; value: Record<string, unknown> }[] | undefined) ?? [];
          const at = now();
          const written: AssetMetadataResponseDto[] = upserts.map((i) => ({ key: i.key, value: i.value, updatedAt: at }));
          const keys = new Set(written.map((i) => i.key));
          await store.setMetadata(a1, [...items.filter((i) => !keys.has(i.key)), ...written]);
          return json(written);
        }
        if (m === 'GET' && a3) {
          const item = items.find((i) => i.key === a3);
          return item ? json(item) : fail(400, 'Asset metadata not found');
        }
        if (m === 'DELETE' && a3) {
          await store.setMetadata(a1, items.filter((i) => i.key !== a3));
          return empty();
        }
      }
    }
    // Several at once (stars, favourite).
    if (a0 === 'assets' && seg.length === 1 && m === 'PUT') {
      const at = now();
      for (const id of (b.ids as string[] | undefined) ?? []) {
        const a = await store.getAsset(id);
        if (a) await store.putAsset(updated(a, b, at));
      }
      return empty();
    }

    if (a0 === 'search' && a1 === 'metadata' && m === 'POST') return json(searchLocal(await store.listAssets(), b as SearchBody));

    if (a0 === 'tags') {
      if (seg.length === 1 && m === 'GET') return json(await store.listTags());
      if (seg.length === 1 && m === 'PUT') {
        const out: TagResponseDto[] = [];
        for (const v of (b.tags as string[] | undefined) ?? []) for (const t of await upsertTag(store, v, now())) if (!out.some((o) => o.id === t.id)) out.push(t);
        return json(out);
      }
      if (a1 === 'assets' && seg.length === 2 && m === 'PUT') {
        let count = 0;
        for (const tagId of (b.tagIds as string[] | undefined) ?? []) count += (await tagEach(store, tagId, (b.assetIds as string[] | undefined) ?? [], true)).filter((r) => r.success).length;
        return json({ count });
      }
      if (a1 && a2 === 'assets' && (m === 'PUT' || m === 'DELETE')) return json(await tagEach(store, a1, (b.ids as string[] | undefined) ?? [], m === 'PUT'));
    }

    // Nothing is in an album, a stack or a person's photos.
    if (m === 'GET' && (a0 === 'albums' || a0 === 'stacks' || a0 === 'people')) return seg.length === 1 ? json(a0 === 'people' ? { people: [], total: 0, hidden: 0 } : []) : fail(404, `No ${a0} in the standalone editor`);

    return fail(501, NOT_STANDALONE);
  };
}
