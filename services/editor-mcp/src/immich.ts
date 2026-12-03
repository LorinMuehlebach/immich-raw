// Immich, as one caller: every request carries that caller's own API key, so the agent can do
// exactly what the key allows in Immich and nothing more. The SDK's global defaults are never
// set (several callers share this process); each call gets its options.
import * as sdk from '@immich/sdk';
import type { AssetResponseDto, MetadataSearchDto, Permission } from '@immich/sdk';

export interface Caller {
  /** The Immich API key (or a bearer session token). Never logged, never written to disk. */
  key: string;
  /** How Immich wants it: 'x-api-key' for API keys, 'authorization' for bearer tokens. */
  header: 'x-api-key' | 'authorization';
  userId: string;
  userName: string;
  email: string;
  /** The key's permissions; null when Immich didn't say (a session token, an older Immich). */
  permissions: Permission[] | null;
}

export class ImmichError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** A readable error for a failed SDK call. */
export function immichError(e: unknown, what: string): Error {
  if (sdk.isHttpError(e)) {
    const data = e.data as { message?: unknown } | undefined;
    const msg = typeof data?.message === 'string' ? data.message : Array.isArray(data?.message) ? data.message.join('; ') : `HTTP ${e.status}`;
    if (e.status === 401) return new ImmichError(401, `${what}: Immich did not accept the API key.`);
    if (e.status === 403) return new ImmichError(403, `${what}: the API key lacks a permission for this (${msg}).`);
    if (e.status === 404 || e.status === 400) return new ImmichError(e.status, `${what}: ${msg}`);
    return new ImmichError(e.status, `${what}: Immich answered ${e.status} (${msg}).`);
  }
  return e instanceof Error ? new Error(`${what}: ${e.message}`) : new Error(`${what}: ${String(e)}`);
}

export function credentialHeaders(key: string, header: Caller['header']): Record<string, string> {
  return header === 'x-api-key' ? { 'x-api-key': key } : { authorization: `Bearer ${key}` };
}

export class Immich {
  readonly opts: { baseUrl: string; headers: Record<string, string> };

  constructor(immichUrl: string, caller: Pick<Caller, 'key' | 'header'>) {
    this.opts = { baseUrl: `${immichUrl}/api`, headers: credentialHeaders(caller.key, caller.header) };
  }

  private async call<T>(what: string, f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      throw immichError(e, what);
    }
  }

  me = () => this.call('Reading the Immich user', () => sdk.getMyUser(this.opts));
  /** The key's own entry (permissions); throws for a session token. */
  myApiKey = () => sdk.getMyApiKey(this.opts);
  asset = (id: string) => this.call(`Reading photo ${id}`, () => sdk.getAssetInfo({ id }, this.opts));
  metadata = (id: string) => this.call(`Reading the edit of ${id}`, () => sdk.getAssetMetadata({ id }, this.opts));
  search = (dto: MetadataSearchDto) => this.call('Searching Immich', () => sdk.searchAssets({ metadataSearchDto: dto }, this.opts));
  stack = (id: string) => this.call(`Reading stack ${id}`, () => sdk.getStack({ id }, this.opts));
  updateAssets = (ids: string[], patch: { rating?: number | null; isFavorite?: boolean }) =>
    this.call('Changing the photos', () => sdk.updateAssets({ assetBulkUpdateDto: { ids, ...patch } }, this.opts));
  upsertTags = (tags: string[]) => this.call('Making the tags', () => sdk.upsertTags({ tagUpsertDto: { tags } }, this.opts));
  tags = () => this.call('Reading the tags', () => sdk.getAllTags(this.opts));
  tag = (id: string, ids: string[]) => this.call('Tagging the photos', () => sdk.tagAssets({ id, bulkIdsDto: { ids } }, this.opts));
  untag = (id: string, ids: string[]) => this.call('Untagging the photos', () => sdk.untagAssets({ id, bulkIdsDto: { ids } }, this.opts));
  trash = (ids: string[]) => this.call('Moving the photos to the trash', () => sdk.deleteAssets({ assetBulkDeleteDto: { ids, force: false } }, this.opts));
  restore = (ids: string[]) => this.call('Restoring the photos', () => sdk.restoreAssets({ bulkIdsDto: { ids } }, this.opts));
}

/** A short, JSON-friendly description of a photo for the agent. */
export function photoSummary(a: AssetResponseDto) {
  const x = a.exifInfo;
  return {
    id: a.id,
    file: a.originalFileName,
    type: a.type,
    taken: a.localDateTime ?? a.fileCreatedAt,
    ownerId: a.ownerId,
    width: x?.exifImageWidth ?? a.width ?? null,
    height: x?.exifImageHeight ?? a.height ?? null,
    camera: [x?.make, x?.model].filter(Boolean).join(' ') || null,
    lens: x?.lensModel ?? null,
    exposure: x ? { iso: x.iso ?? null, fNumber: x.fNumber ?? null, shutter: x.exposureTime ?? null, focalLength: x.focalLength ?? null } : null,
    rating: x?.rating ?? null,
    favorite: a.isFavorite,
    trashed: a.isTrashed,
    // Immich's search leaves the stack out: absent then, rather than a wrong "no stack".
    stackId: a.stack === undefined ? undefined : (a.stack?.id ?? null),
    tags: a.tags?.map((t) => t.value) ?? [],
    place: [x?.city, x?.country].filter(Boolean).join(', ') || null,
  };
}
