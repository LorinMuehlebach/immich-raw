// Creative LUTs: .cube files imported by the user, kept in this browser (IndexedDB, a database
// of their own like the watermark logos). A recipe names one by the SHA-256 of its table
// (recipe.lut.id), so importing the same table again, in another browser too, finds it again.
// Without IndexedDB they are kept for this session only.
import { parseCubeLut, type CubeLut } from '@immich-raw/pipeline';
import { LUT_NAME_MAX } from '@immich-raw/recipe';
import { sha256 } from '@noble/hashes/sha2.js';

export interface StoredLut {
  /** creativeLutId of the table. */
  id: string;
  /** The file name, without .cube. */
  name: string;
  size: number;
  /** RGB per node, red fastest (the .cube order). */
  data: Float32Array;
  addedAt: number;
}

export interface LutStorage {
  list(): Promise<StoredLut[]>;
  put(lut: StoredLut): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Bigger files are refused (a 65-point .cube is about 7 MB of text). */
export const LUT_MAX_BYTES = 32 * 1024 * 1024;

/**
 * The id a recipe names a LUT by: SHA-256 (hex) of its size (uint32) and values (float32), both
 * little-endian. Formatting, comments and the TITLE line don't change it.
 */
export function creativeLutId(cube: CubeLut): string {
  const bytes = new Uint8Array(4 + cube.data.length * 4);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, cube.size, true);
  for (let i = 0; i < cube.data.length; i++) view.setFloat32(4 + i * 4, cube.data[i]!, true);
  return [...sha256(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** "Teal Orange" from "C:\\luts\\Teal Orange.cube". */
export function lutName(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.cube$/i, '').trim();
  return (base || 'LUT').slice(0, LUT_NAME_MAX);
}

/** Parses a picked .cube file's text into a library entry. Throws with a readable message. */
export function parseLutFile(fileName: string, text: string, now = Date.now()): StoredLut {
  let cube: CubeLut;
  try {
    cube = parseCubeLut(text);
  } catch (e) {
    throw new Error(`${fileName} is not a 3D .cube LUT this editor can use: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!cube.data.every(Number.isFinite)) throw new Error(`${fileName} has values that are not numbers.`);
  return { id: creativeLutId(cube), name: lutName(fileName), size: cube.size, data: cube.data, addedAt: now };
}

/** Checks a stored entry (IndexedDB data can be anything); null when unusable. */
export function validStoredLut(v: unknown): StoredLut | null {
  if (!v || typeof v !== 'object') return null;
  const x = v as Partial<StoredLut>;
  if (typeof x.id !== 'string' || !/^[0-9a-f]{64}$/.test(x.id) || typeof x.name !== 'string') return null;
  if (typeof x.size !== 'number' || !Number.isInteger(x.size) || x.size < 2 || x.size > 128) return null;
  if (!(x.data instanceof Float32Array) || x.data.length !== x.size ** 3 * 3) return null;
  return { id: x.id, name: x.name, size: x.size, data: x.data, addedAt: typeof x.addedAt === 'number' ? x.addedAt : 0 };
}

export class MemoryLutStorage implements LutStorage {
  private items = new Map<string, StoredLut>();

  async list(): Promise<StoredLut[]> {
    return [...this.items.values()];
  }

  async put(lut: StoredLut): Promise<void> {
    this.items.set(lut.id, lut);
  }

  async delete(id: string): Promise<void> {
    this.items.delete(id);
  }
}

/** IndexedDB storage; if IndexedDB is missing or fails it quietly keeps LUTs in memory. */
export class IndexedDbLutStorage implements LutStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private fallback: MemoryLutStorage | null = null;

  constructor(
    private readonly dbName = 'raw-editor-luts',
    private readonly storeName = 'luts',
  ) {}

  private open(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(this.storeName)) req.result.createObjectStore(this.storeName, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
    return this.dbPromise;
  }

  private async run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(this.storeName, mode);
      const req = op(tx.objectStore(this.storeName));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? req.error ?? new Error('IndexedDB request failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  }

  private async withFallback<T>(idb: () => Promise<T>, mem: (m: MemoryLutStorage) => Promise<T>): Promise<T> {
    if (this.fallback) return mem(this.fallback);
    try {
      if (typeof indexedDB === 'undefined') throw new Error('no IndexedDB');
      return await idb();
    } catch (e) {
      console.warn('Creative LUTs: IndexedDB unavailable, keeping LUTs for this session only.', e);
      this.fallback = new MemoryLutStorage();
      return mem(this.fallback);
    }
  }

  async list(): Promise<StoredLut[]> {
    const all = await this.withFallback(
      () => this.run('readonly', (s) => s.getAll() as IDBRequest<unknown[]>),
      (m) => m.list(),
    );
    return all.map(validStoredLut).filter((l): l is StoredLut => l !== null);
  }

  put(lut: StoredLut): Promise<void> {
    return this.withFallback(
      async () => {
        await this.run('readwrite', (s) => s.put(lut));
      },
      (m) => m.put(lut),
    );
  }

  delete(id: string): Promise<void> {
    return this.withFallback(
      async () => {
        await this.run('readwrite', (s) => s.delete(id));
      },
      (m) => m.delete(id),
    );
  }
}
