// The standalone editor's stand-in for Immich's API, called through the real SDK and the editor's
// own Immich code (filmstrip, flags, saving), so the routes match the requests they make.
import { defaults, getAssetInfo, getAssetMetadata, getMyUser, isHttpError, updateAssetMetadata, uploadAsset } from '@immich/sdk';
import { RECIPE_KEY, defaultRecipe } from '@immich-raw/recipe';
import { beforeEach, describe, expect, it } from 'vitest';
import { copiesIn, newCopy, storedEdit } from '../immich/copies.ts';
import { loadFilmstrip, loadTagged } from '../immich/context.ts';
import { downloadUncached } from '../immich/download.ts';
import { applyFlag, immichFlags, rejectTagIds } from '../immich/shot-flags.ts';
import { NO_FACTS } from '../immich/strip-view.ts';
import { localAsset } from './import.ts';
import { LOCAL_USER_ID, NOT_STANDALONE, createLocalApi, matchesFilter, searchLocal } from './local-api.ts';
import { saveEditLocally } from './save-local.ts';
import { MemoryLocalStore } from './store.ts';

const BASE = 'http://editor.test/api';
let store: MemoryLocalStore;

/** A photo taken `minute` minutes into 2024. */
function photo(n: number, minute = n, name = `DSC0${n}.ARW`) {
  const at = new Date(Date.UTC(2024, 0, 1) + minute * 60_000);
  const stamp = at.toISOString().replace(/-/g, ':').replace('T', ' ').slice(0, 19);
  return localAsset({ id: `id-${n}`, name, size: 1000 + n, checksum: `sum-${n}`, lastModified: 0, now: '2025-01-01T00:00:00.000Z', exif: { make: 'SONY', model: 'ILCE-7RM5', dateTimeOriginal: stamp }, raw: null, width: 6000, height: 4000 });
}

async function add(...assets: ReturnType<typeof photo>[]) {
  for (const asset of assets) await store.addPhoto({ asset, original: new Blob([new Uint8Array([1, 2, 3, asset.id.length])]), thumbnail: null, preview: new Blob(['jpeg'], { type: 'image/jpeg' }) });
}

beforeEach(() => {
  store = new MemoryLocalStore();
  const api = createLocalApi(store, () => '2025-02-02T00:00:00.000Z');
  // What install.ts does with the page's fetch, for the SDK only.
  defaults.baseUrl = BASE;
  defaults.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    return api(init?.method ?? 'GET', url.pathname.slice('/api'.length), url.searchParams, typeof init?.body === 'string' ? JSON.parse(init.body) : null);
  };
});

describe('the local API through the SDK', () => {
  it('has one user, who owns every photo', async () => {
    await add(photo(1));
    expect((await getMyUser()).id).toBe(LOCAL_USER_ID);
    const a = await getAssetInfo({ id: 'id-1' });
    expect(a.ownerId).toBe(LOCAL_USER_ID);
    expect(a.originalFileName).toBe('DSC01.ARW');
  });

  it('keeps metadata: put, list, replace, delete', async () => {
    await add(photo(1));
    await updateAssetMetadata({ id: 'id-1', assetMetadataUpsertDto: { items: [{ key: 'a', value: { n: 1 } }, { key: 'b', value: { n: 2 } }] } });
    await updateAssetMetadata({ id: 'id-1', assetMetadataUpsertDto: { items: [{ key: 'a', value: { n: 3 } }] } });
    const items = await getAssetMetadata({ id: 'id-1' });
    expect(Object.fromEntries(items.map((i) => [i.key, i.value]))).toEqual({ a: { n: 3 }, b: { n: 2 } });
    const { deleteAssetMetadata } = await import('@immich/sdk');
    await deleteAssetMetadata({ id: 'id-1', key: 'b' });
    expect((await getAssetMetadata({ id: 'id-1' })).map((i) => i.key)).toEqual(['a']);
  });

  it('answers 404 for a photo it does not have, 501 for what needs Immich', async () => {
    const status = (e: unknown) => (isHttpError(e) ? e.status : -1);
    expect(await getAssetInfo({ id: 'nope' }).then(() => 0, status)).toBe(404);
    const upload = uploadAsset({ assetMediaCreateDto: { assetData: new Blob(['x']), fileCreatedAt: '', fileModifiedAt: '' } });
    const err = await upload.then(() => null, (e: unknown) => e);
    expect(status(err)).toBe(501);
    expect(JSON.stringify((err as { data?: unknown }).data)).toContain(NOT_STANDALONE);
  });
});

describe('saving in this browser', () => {
  it('stores the edit where the editor looks for it', async () => {
    await add(photo(1));
    const recipe = defaultRecipe();
    recipe.basic.exposure = 0.7;
    recipe.render = { assetId: 'x', recipeHash: 'h', checksum: 'c', renderedAt: '' };
    await saveEditLocally('id-1', recipe);
    const saved = storedEdit(await getAssetMetadata({ id: 'id-1' }), null)!;
    expect(saved.basic.exposure).toBe(0.7);
    expect(saved.render).toBeUndefined();
    expect((await getAssetMetadata({ id: 'id-1' })).map((i) => i.key)).toEqual([RECIPE_KEY]);
  });

  it('stores a virtual copy under its own key, keeping its name', async () => {
    await add(photo(1));
    const copy = newCopy([], defaultRecipe());
    const recipe = defaultRecipe();
    recipe.basic.contrast = 20;
    await saveEditLocally('id-1', recipe, { ...copy, name: 'Black and white' });
    const [stored] = copiesIn(await getAssetMetadata({ id: 'id-1' }));
    expect(stored).toMatchObject({ id: copy.id, name: 'Black and white' });
    expect(stored!.recipe.basic.contrast).toBe(20);
    expect(storedEdit(await getAssetMetadata({ id: 'id-1' }), null)).toBeNull();
  });
});

describe('the filmstrip over the photos in this browser', () => {
  it('lists every photo in capture order, from the timeline search', async () => {
    await add(photo(3), photo(1), photo(2, 60 * 24 * 40), photo(4, -60 * 24 * 300));
    const f = await loadFilmstrip(null, await getAssetInfo({ id: 'id-1' }));
    expect(f.items.map((a) => a.id)).toEqual(['id-4', 'id-1', 'id-3', 'id-2']);
  });

  it('pages with the cursor', () => {
    const assets = [1, 2, 3, 4, 5].map((n) => photo(n));
    const first = searchLocal(assets, { size: 2, orderBy: { field: 'FileCreatedAt', direction: 'asc' } }).assets;
    expect(first.items.map((a) => a.id)).toEqual(['id-1', 'id-2']);
    const next = searchLocal(assets, { size: 2, cursor: first.nextCursor!, orderBy: { field: 'FileCreatedAt', direction: 'asc' } }).assets;
    expect(next.items.map((a) => a.id)).toEqual(['id-3', 'id-4']);
    expect(searchLocal(assets, { size: 2, cursor: '4' }).assets.nextCursor).toBeNull();
  });

  it('filters as Immich does, and matches nothing on a field it does not know', () => {
    const a = photo(1);
    expect(matchesFilter(a, { trashedAt: { eq: null }, visibility: { notIn: ['locked', 'hidden'] }, type: { eq: 'IMAGE' } })).toBe(true);
    expect(matchesFilter(a, { takenAt: { gte: '2024-01-01T00:02:00.000Z' } })).toBe(false);
    expect(matchesFilter(a, { or: [{ id: { eq: 'x' } }, { id: { eq: 'id-1' } }] })).toBe(true);
    expect(matchesFilter(a, { albumIds: { any: ['album'] } })).toBe(false);
    expect(matchesFilter(a, { somethingNew: { eq: 1 } })).toBe(false);
    expect(searchLocal([a], { checksum: 'sum-1', withDeleted: true }).assets.items).toHaveLength(1);
  });
});

describe('flags on photos in this browser', () => {
  it('rates, picks and rejects with the editor’s own flag code', async () => {
    await add(photo(1), photo(2));
    const flags = immichFlags(() => 'Culling');
    await applyFlag(['id-1'], { kind: 'rate', rating: 4 }, () => NO_FACTS, flags);
    await applyFlag(['id-2'], { kind: 'reject' }, () => NO_FACTS, flags);
    expect((await getAssetInfo({ id: 'id-1' })).exifInfo?.rating).toBe(4);
    const rejected = await getAssetInfo({ id: 'id-2' });
    expect(rejected.tags?.map((t) => t.value)).toEqual(['Culling/Rejected']);
    expect(rejectTagIds('Culling', await store.listTags())).toHaveLength(1);
    // The filmstrip finds rejects by their tag.
    const tagged = await loadTagged(null, rejected, rejectTagIds('Culling', await store.listTags()), [await getAssetInfo({ id: 'id-1' }), rejected]);
    expect([...tagged]).toEqual(['id-2']);
    await applyFlag(['id-2'], { kind: 'pick' }, () => NO_FACTS, flags);
    const picked = await getAssetInfo({ id: 'id-2' });
    expect(picked.isFavorite).toBe(true);
    expect(picked.tags).toEqual([]);
    await applyFlag(['id-1'], { kind: 'rate', rating: 0 }, () => NO_FACTS, flags);
    expect((await getAssetInfo({ id: 'id-1' })).exifInfo?.rating).toBeNull();
  });
});

describe('changes at the same moment', () => {
  it('each keeps what the other changed (3 and X pressed quickly)', async () => {
    await add(photo(1));
    const api = createLocalApi(store);
    const put = (dto: Record<string, unknown>) => api('PUT', '/assets', new URLSearchParams(), { ids: ['id-1'], ...dto });
    await Promise.all([put({ rating: 3 }), put({ isFavorite: true }), api('PUT', '/assets/id-1/metadata', new URLSearchParams(), { items: [{ key: 'a', value: {} }] }), api('PUT', '/assets/id-1/metadata', new URLSearchParams(), { items: [{ key: 'b', value: {} }] })]);
    const a = (await store.getAsset('id-1'))!;
    expect(a.exifInfo?.rating).toBe(3);
    expect(a.isFavorite).toBe(true);
    expect((await store.getMetadata('id-1')).map((i) => i.key).sort()).toEqual(['a', 'b']);
  });
});

describe('the original', () => {
  it('comes back byte for byte with its size, as the editor downloads it', async () => {
    await add(photo(1));
    const api = createLocalApi(store);
    const res = await api('GET', '/assets/id-1/original', new URLSearchParams(), null);
    expect(res.headers.get('Content-Length')).toBe('4');
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    const thumb = await api('GET', '/assets/id-1/thumbnail', new URLSearchParams({ size: 'thumbnail' }), null);
    expect(await thumb.text()).toBe('jpeg'); // the preview stands in for a missing thumbnail
    expect((await api('GET', '/assets/id-1/thumbnail', new URLSearchParams({ size: 'fullsize' }), null)).status).toBe(404);
  });

  it('is what downloadUncached reads through the page fetch', async () => {
    await add(photo(1));
    const api = createLocalApi(store);
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'http://editor.test');
      return api('GET', url.pathname.replace(/^\/api/, ''), url.searchParams, null);
    }) as typeof fetch;
    try {
      // download.ts uses a window timer for its stall timeout.
      (globalThis as { window?: unknown }).window ??= globalThis;
      expect([...(await downloadUncached('id-1'))]).toEqual([1, 2, 3, 4]);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('localAsset', () => {
  it('describes the file as Immich would', () => {
    const a = localAsset({
      id: 'x',
      name: 'DSCF0001.RAF',
      size: 42,
      checksum: 'c',
      lastModified: Date.UTC(2023, 0, 1),
      now: '2025-01-01T00:00:00.000Z',
      exif: { dateTimeOriginal: '2024:06:01 18:30:05', offsetTimeOriginal: '+02:00', fNumber: 2 },
      raw: { make: 'FUJIFILM', model: 'X-T5', lens: 'XF33', iso: 125, shutter: 1 / 500, aperture: 2.8, focalLength: 33, takenAt: null, width: 7728, height: 5152, flip: 6 },
      width: null,
      height: null,
    });
    expect(a).toMatchObject({ ownerId: LOCAL_USER_ID, fileCreatedAt: '2024-06-01T16:30:05.000Z', localDateTime: '2024-06-01T18:30:05.000Z', width: 7728, height: 5152, isTrashed: false, stack: null });
    expect(a.exifInfo).toMatchObject({ make: 'FUJIFILM', model: 'X-T5', lensModel: 'XF33', iso: 125, fNumber: 2, exposureTime: '1/500', timeZone: 'UTC+02:00', orientation: '6', fileSizeInByte: 42 });
  });

  it("falls back to LibRaw's clock, then to the file's date", () => {
    const base = { id: 'x', name: 'a.CR3', size: 1, checksum: 'c', now: '2025-01-01T00:00:00.000Z', exif: null, width: null, height: null };
    const raw = { make: 'Canon', model: 'EOS R5', lens: '', iso: 100, shutter: 0.01, aperture: 4, focalLength: 50, takenAt: '2024-03-03T10:00:00.000Z', width: 8192, height: 5464, flip: 0 };
    expect(localAsset({ ...base, lastModified: 0, raw }).fileCreatedAt).toBe('2024-03-03T10:00:00.000Z');
    expect(localAsset({ ...base, lastModified: Date.UTC(2022, 4, 5), raw: { ...raw, takenAt: null } }).fileCreatedAt).toBe('2022-05-05T00:00:00.000Z');
    // LibRaw's 32-bit floats, rounded as Immich shows them.
    expect(localAsset({ ...base, lastModified: 0, raw: { ...raw, aperture: 5.599999904632568, focalLength: 24.000000953674316 } }).exifInfo).toMatchObject({ fNumber: 5.6, focalLength: 24 });
  });
});
