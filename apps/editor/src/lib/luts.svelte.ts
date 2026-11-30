// The creative LUT library of this browser, for the Basic panel and the renderers.
import type { CubeLut } from '@immich-raw/pipeline';
import { IndexedDbLutStorage, LUT_MAX_BYTES, parseLutFile, type LutStorage, type StoredLut } from './state/luts.ts';

export interface LutEntry {
  id: string;
  name: string;
  size: number;
}

class CreativeLuts {
  /** The library, sorted by name. */
  list = $state<LutEntry[]>([]);
  /** Bumps when the library changes. */
  version = $state(0);
  /** The tables by id (large typed arrays, so not reactive). */
  map: ReadonlyMap<string, CubeLut> = new Map();
  private loading: Promise<ReadonlyMap<string, CubeLut>> | null = null;

  constructor(private readonly storage: LutStorage) {}

  private use(stored: StoredLut[]): void {
    const map = new Map<string, CubeLut>();
    for (const l of stored) map.set(l.id, { size: l.size, data: l.data });
    this.map = map;
    this.list = stored.map(({ id, name, size }) => ({ id, name, size })).sort((a, b) => a.name.localeCompare(b.name));
    this.version++;
  }

  /** The library (read once per page). */
  load(): Promise<ReadonlyMap<string, CubeLut>> {
    this.loading ??= this.storage
      .list()
      .then((stored) => {
        this.use(stored);
        return this.map;
      })
      .catch((e) => {
        console.warn('Could not read the creative LUTs', e);
        return this.map;
      });
    return this.loading;
  }

  /** Imports a .cube file; the same table imported again keeps its first name. */
  async importFile(file: File): Promise<LutEntry> {
    if (file.size > LUT_MAX_BYTES) throw new Error(`${file.name} is larger than ${LUT_MAX_BYTES / 1024 / 1024} MB.`);
    const lut = parseLutFile(file.name, await file.text());
    await this.load();
    const have = this.list.find((l) => l.id === lut.id);
    if (have) return have;
    await this.storage.put(lut);
    await this.reload();
    return { id: lut.id, name: lut.name, size: lut.size };
  }

  /** Removes a LUT from this browser (edits that use it then render without it). */
  async remove(id: string): Promise<void> {
    await this.storage.delete(id);
    await this.reload();
  }

  private async reload(): Promise<void> {
    this.loading = null;
    await this.load();
  }
}

export const creativeLuts = new CreativeLuts(new IndexedDbLutStorage());
