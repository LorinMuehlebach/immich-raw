// Where standalone photos live (mode.ts): in this browser's IndexedDB, nowhere else. Each photo
// is its original file, two pictures of it (thumbnail and preview, made when it was added), its
// asset record as Immich would describe it, and its metadata (the saved edit, its virtual copies,
// snapshots and history, under the same keys as on an Immich asset). Tags hold the rejects.
import type { AssetMetadataResponseDto, AssetResponseDto, TagResponseDto } from '@immich/sdk';

export type LocalFileKind = 'original' | 'thumbnail' | 'preview';

export interface LocalPhoto {
  asset: AssetResponseDto;
  original: Blob;
  thumbnail: Blob | null;
  preview: Blob | null;
}

export interface LocalStore {
  listAssets(): Promise<AssetResponseDto[]>;
  getAsset(id: string): Promise<AssetResponseDto | undefined>;
  putAsset(asset: AssetResponseDto): Promise<void>;
  addPhoto(photo: LocalPhoto): Promise<void>;
  /** The photo, its pictures and its metadata. */
  removePhoto(id: string): Promise<void>;
  getFile(id: string, kind: LocalFileKind): Promise<Blob | undefined>;
  putFile(id: string, kind: LocalFileKind, blob: Blob): Promise<void>;
  getMetadata(id: string): Promise<AssetMetadataResponseDto[]>;
  setMetadata(id: string, items: AssetMetadataResponseDto[]): Promise<void>;
  listTags(): Promise<TagResponseDto[]>;
  putTag(tag: TagResponseDto): Promise<void>;
}

export class MemoryLocalStore implements LocalStore {
  private assets = new Map<string, AssetResponseDto>();
  private files = new Map<string, Blob>();
  private meta = new Map<string, AssetMetadataResponseDto[]>();
  private tags = new Map<string, TagResponseDto>();

  async listAssets() {
    return [...this.assets.values()].map((a) => structuredClone(a));
  }
  async getAsset(id: string) {
    const a = this.assets.get(id);
    return a && structuredClone(a);
  }
  async putAsset(asset: AssetResponseDto) {
    this.assets.set(asset.id, structuredClone(asset));
  }
  async addPhoto(p: LocalPhoto) {
    await this.putAsset(p.asset);
    this.files.set(`${p.asset.id}:original`, p.original);
    if (p.thumbnail) this.files.set(`${p.asset.id}:thumbnail`, p.thumbnail);
    if (p.preview) this.files.set(`${p.asset.id}:preview`, p.preview);
  }
  async removePhoto(id: string) {
    this.assets.delete(id);
    this.meta.delete(id);
    for (const k of ['original', 'thumbnail', 'preview']) this.files.delete(`${id}:${k}`);
  }
  async getFile(id: string, kind: LocalFileKind) {
    return this.files.get(`${id}:${kind}`);
  }
  async putFile(id: string, kind: LocalFileKind, blob: Blob) {
    this.files.set(`${id}:${kind}`, blob);
  }
  async getMetadata(id: string) {
    return structuredClone(this.meta.get(id) ?? []);
  }
  async setMetadata(id: string, items: AssetMetadataResponseDto[]) {
    this.meta.set(id, structuredClone(items));
  }
  async listTags() {
    return [...this.tags.values()].map((t) => structuredClone(t));
  }
  async putTag(tag: TagResponseDto) {
    this.tags.set(tag.id, structuredClone(tag));
  }
}

const DB_NAME = 'immich-raw-local';
const STORES = ['assets', 'files', 'metadata', 'tags'] as const;
type StoreName = (typeof STORES)[number];

/** The store in this browser's IndexedDB. */
export class IndexedDbLocalStore implements LocalStore {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly name = DB_NAME) {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('This browser has no IndexedDB, so it cannot keep photos.'));
      const req = indexedDB.open(this.name, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        if (!db.objectStoreNames.contains('metadata')) db.createObjectStore('metadata');
        if (!db.objectStoreNames.contains('tags')) db.createObjectStore('tags', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB is blocked by another tab of the editor; close it and try again.'));
    });
    return this.db;
  }

  /** Runs `op` in one transaction over `stores`; resolves with its result once committed. */
  private async tx<T>(stores: StoreName[], mode: IDBTransactionMode, op: (s: Record<StoreName, IDBObjectStore>) => IDBRequest<T> | void): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const s = Object.fromEntries(stores.map((n) => [n, tx.objectStore(n)])) as Record<StoreName, IDBObjectStore>;
      const req = op(s);
      tx.oncomplete = () => resolve(req ? req.result : (undefined as T));
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted (is the disk full?)'));
    });
  }

  listAssets() {
    return this.tx(['assets'], 'readonly', (s) => s.assets.getAll() as IDBRequest<AssetResponseDto[]>);
  }
  getAsset(id: string) {
    return this.tx(['assets'], 'readonly', (s) => s.assets.get(id) as IDBRequest<AssetResponseDto | undefined>);
  }
  async putAsset(asset: AssetResponseDto) {
    await this.tx(['assets'], 'readwrite', (s) => s.assets.put(asset));
  }
  async addPhoto(p: LocalPhoto) {
    await this.tx(['assets', 'files'], 'readwrite', (s) => {
      s.files.put(p.original, `${p.asset.id}:original`);
      if (p.thumbnail) s.files.put(p.thumbnail, `${p.asset.id}:thumbnail`);
      if (p.preview) s.files.put(p.preview, `${p.asset.id}:preview`);
      s.assets.put(p.asset);
    });
  }
  async removePhoto(id: string) {
    await this.tx(['assets', 'files', 'metadata'], 'readwrite', (s) => {
      s.assets.delete(id);
      s.metadata.delete(id);
      for (const k of ['original', 'thumbnail', 'preview']) s.files.delete(`${id}:${k}`);
    });
  }
  getFile(id: string, kind: LocalFileKind) {
    return this.tx(['files'], 'readonly', (s) => s.files.get(`${id}:${kind}`) as IDBRequest<Blob | undefined>);
  }
  async putFile(id: string, kind: LocalFileKind, blob: Blob) {
    await this.tx(['files'], 'readwrite', (s) => s.files.put(blob, `${id}:${kind}`));
  }
  async getMetadata(id: string) {
    return (await this.tx(['metadata'], 'readonly', (s) => s.metadata.get(id) as IDBRequest<AssetMetadataResponseDto[] | undefined>)) ?? [];
  }
  async setMetadata(id: string, items: AssetMetadataResponseDto[]) {
    await this.tx(['metadata'], 'readwrite', (s) => s.metadata.put(items, id));
  }
  listTags() {
    return this.tx(['tags'], 'readonly', (s) => s.tags.getAll() as IDBRequest<TagResponseDto[]>);
  }
  async putTag(tag: TagResponseDto) {
    await this.tx(['tags'], 'readwrite', (s) => s.tags.put(tag));
  }
}

let shared: LocalStore | null = null;

/** This browser's store (one per page). */
export function localStore(): LocalStore {
  shared ??= new IndexedDbLocalStore();
  return shared;
}
