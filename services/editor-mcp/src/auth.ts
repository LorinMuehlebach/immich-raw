// Who is calling: an Immich API key (x-api-key, or Authorization: Bearer), checked with Immich
// itself. The server keeps no key of its own and no list of users: whatever key Immich accepts
// works, as the user it belongs to.
import { createHash } from 'node:crypto';
import type { Permission } from '@immich/sdk';
import { Immich, ImmichError, type Caller } from './immich.ts';

const CACHE_MS = 60_000;

/** The key a request carries, or null. API keys go as x-api-key; a Bearer token as it came. */
export function keyFromHeaders(headers: Record<string, string | string[] | undefined>): { key: string; header: Caller['header'] } | null {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
  const apiKey = one(headers['x-api-key']);
  if (apiKey) return { key: apiKey, header: 'x-api-key' };
  const auth = one(headers.authorization);
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  if (!m) return null;
  // Immich API keys are sent as x-api-key; a session token (from a login) as a bearer token. Both
  // come as Bearer here (MCP clients only know that header): try the key form first.
  return { key: m[1]!.trim(), header: 'x-api-key' };
}

export const keyId = (key: string): string => createHash('sha256').update(key).digest('hex');

/** Checks keys with Immich and remembers the answer for a minute. */
export class Authenticator {
  private cache = new Map<string, { caller: Caller; until: number }>();
  private readonly immichUrl: string;

  constructor(immichUrl: string) {
    this.immichUrl = immichUrl;
  }

  async verify(cred: { key: string; header: Caller['header'] }): Promise<Caller> {
    const id = `${cred.header}:${keyId(cred.key)}`;
    const hit = this.cache.get(id);
    if (hit && hit.until > Date.now()) return hit.caller;
    let caller: Caller;
    try {
      caller = await this.check(cred);
    } catch (e) {
      // A bearer value that isn't an API key may be a session token.
      if (cred.header === 'x-api-key' && e instanceof ImmichError && e.status === 401) caller = await this.check({ ...cred, header: 'authorization' });
      else throw e;
    }
    if (this.cache.size > 1000) this.cache.clear();
    this.cache.set(id, { caller, until: Date.now() + CACHE_MS });
    return caller;
  }

  private async check(cred: { key: string; header: Caller['header'] }): Promise<Caller> {
    const immich = new Immich(this.immichUrl, cred);
    const me = await immich.me();
    let permissions: Permission[] | null = null;
    if (cred.header === 'x-api-key')
      permissions = await immich.myApiKey().then(
        (k) => k.permissions,
        () => null,
      );
    return { ...cred, userId: me.id, userName: me.name, email: me.email, permissions };
  }
}

/** What a caller may do, by its key's permissions (null permissions: unknown, so everything). */
export interface Capabilities {
  read: boolean;
  /** Save edits to Immich: upload the JPEG, stack it, store the recipe. */
  save: boolean;
  /** Stars, pick, reject, keep, marks: ratings, favourites and tags. */
  flag: boolean;
  trash: boolean;
  /**
   * Save or undo Auto cull, change its stacks. The culler changes Immich with its own key and
   * only checks that the caller is its owner, so the caller's key must allow these changes itself.
   */
  cull: boolean;
  missing: { read: string[]; save: string[]; flag: string[]; trash: string[]; cull: string[] };
}

export const NEEDS = {
  read: ['user.read', 'asset.read', 'asset.view', 'asset.download'],
  save: ['asset.upload', 'asset.update', 'stack.create', 'stack.update'],
  flag: ['asset.update', 'tag.read', 'tag.create', 'tag.asset'],
  trash: ['asset.delete'],
  cull: ['asset.update', 'stack.create', 'stack.update', 'stack.delete', 'tag.read', 'tag.create', 'tag.asset'],
} as const satisfies Record<string, readonly string[]>;

export function capabilities(permissions: readonly string[] | null): Capabilities {
  const has = (p: string) => permissions === null || permissions.includes('all') || permissions.includes(p);
  const missing = (list: readonly string[]) => list.filter((p) => !has(p));
  const m = { read: missing(NEEDS.read), save: missing(NEEDS.save), flag: missing(NEEDS.flag), trash: missing(NEEDS.trash), cull: missing(NEEDS.cull) };
  return { read: !m.read.length, save: !m.read.length && !m.save.length, flag: !m.flag.length, trash: !m.trash.length, cull: !m.cull.length, missing: m };
}
