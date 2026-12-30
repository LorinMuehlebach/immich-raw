// The timeline filmstrip: the library around the open photo, a page each way at first, then a
// page more that way as the strip nears an end. Immich's search is faked over a library of photos
// a minute apart, filtered by takenAt and ordered as asked, with a cursor per page.
import type { AssetResponseDto, SearchFilter } from '@immich/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const library: AssetResponseDto[] = [];
const calls: { filter: SearchFilter; orderBy?: { direction: string }; cursor?: string; size: number }[] = [];

vi.mock('@immich/sdk', async (original) => ({
  ...(await original<typeof import('@immich/sdk')>()),
  searchAssets: vi.fn(async (req: { metadataSearchDto: (typeof calls)[number] }) => {
    const q = req.metadataSearchDto;
    calls.push(q);
    const t = q.filter.takenAt ?? {};
    const tagged = q.filter.tagIds ? library.filter((a) => a.tags?.length) : library;
    let hits = tagged.filter((a) => (!t.gte || a.fileCreatedAt >= t.gte) && (!t.lte || a.fileCreatedAt <= t.lte));
    if (q.orderBy?.direction === 'desc') hits = [...hits].reverse();
    const from = Number(q.cursor ?? 0);
    const items = hits.slice(from, from + q.size);
    return { assets: { items, nextCursor: from + q.size < hits.length ? String(from + q.size) : null } };
  }),
}));

const { TIMELINE_PAGE, extendFilmstrip, loadFilmstrip, loadTagged } = await import('./context.ts');

const at = (k: number) => new Date(Date.UTC(2024, 0, 1) + k * 60_000).toISOString();
const asset = (k: number) => ({ id: `p${k}`, originalFileName: `p${k}.jpg`, localDateTime: at(k), fileCreatedAt: at(k), isTrashed: false }) as AssetResponseDto;
const ids = (list: AssetResponseDto[]) => list.map((a) => a.id);

beforeEach(() => {
  calls.length = 0;
  library.length = 0;
  for (let k = 0; k < 1000; k++) library.push(asset(k));
});

describe('timeline filmstrip', () => {
  it('starts with a page on either side of the open photo, past its day', async () => {
    const f = await loadFilmstrip('timeline', library[500]!);
    expect(f.items).toHaveLength(2 * TIMELINE_PAGE - 1); // the open photo is on both sides
    expect(f.items[0]!.id).toBe(`p${501 - TIMELINE_PAGE}`);
    expect(f.items.at(-1)!.id).toBe(`p${499 + TIMELINE_PAGE}`);
    expect(f.older && f.newer).toBeTruthy();
    expect(calls.map((c) => c.filter.takenAt)).toEqual([{ lte: at(500) }, { gte: at(500) }]);
  });

  it('leaves archived photos out, as Immich\'s timeline does', async () => {
    const f = await loadFilmstrip('timeline', library[500]!);
    await extendFilmstrip(f, 'newer', library[500]!);
    for (const c of calls) expect(c.filter.visibility).toEqual({ notIn: ['locked', 'hidden', 'archive'] });
  });

  it('goes on a page at a time each way, to the ends of the library', async () => {
    let f = await loadFilmstrip('timeline', library[500]!);
    const cur = library[500]!;
    const more = await extendFilmstrip(f, 'newer', cur);
    expect(ids(more.added)).toEqual(ids(library.slice(500 + TIMELINE_PAGE, 500 + 2 * TIMELINE_PAGE)));
    f = more;
    for (let n = 0; n < 10 && f.older; n++) f = await extendFilmstrip(f, 'older', cur);
    for (let n = 0; n < 10 && f.newer; n++) f = await extendFilmstrip(f, 'newer', cur);
    expect(f.older).toBeNull();
    expect(f.newer).toBeNull();
    expect(ids(f.items)).toEqual(ids(library));
    const again = await extendFilmstrip(f, 'newer', cur);
    expect(again.added).toEqual([]);
  });

  it('stops at once at the newest photo', async () => {
    const f = await loadFilmstrip('timeline', library[999]!);
    expect(f.newer).toBeNull();
    expect(f.items.at(-1)!.id).toBe('p999');
  });

  it('an album shows the album, and does not go on', async () => {
    const f = await loadFilmstrip('album:11111111-2222-4333-8444-555555555555', library[500]!);
    expect(f.older).toBeNull();
    expect(f.newer).toBeNull();
    expect(calls[0]!.filter.albumIds).toEqual({ any: ['11111111-2222-4333-8444-555555555555'] });
  });

  it('reads the reject tags over the time the loaded photos span', async () => {
    library[10]!.tags = [{ id: 't' } as never];
    library[600]!.tags = [{ id: 't' } as never];
    const some = library.slice(550, 650);
    const tagged = await loadTagged('timeline', library[600]!, ['t'], some);
    expect([...tagged]).toEqual(['p600']);
    expect(calls.at(-1)!.filter.takenAt).toEqual({ gte: at(550), lte: at(649) });
  });
});
