// loadContextIds: what the filmstrip's Cull… button hands to the cull view. Immich's search is
// faked: pages of 1000 with a cursor, as Immich answers.
import type { AssetResponseDto } from '@immich/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pages: AssetResponseDto[][] = [];
const calls: unknown[] = [];

vi.mock('@immich/sdk', async (original) => ({
  ...(await original<typeof import('@immich/sdk')>()),
  searchAssets: vi.fn(async (req: { metadataSearchDto: { cursor?: string } }) => {
    calls.push(req.metadataSearchDto);
    const i = Number(req.metadataSearchDto.cursor ?? 0);
    return { assets: { items: pages[i] ?? [], nextCursor: i + 1 < pages.length ? String(i + 1) : null } };
  }),
}));

const { CULL_LIMIT, loadContextIds } = await import('./context.ts');

const asset = (id: string, extra: Partial<AssetResponseDto> = {}) =>
  ({ id, originalFileName: `${id}.jpg`, localDateTime: '2024-01-01T10:00:00Z', fileCreatedAt: '2024-01-01T10:00:00Z', isTrashed: false, ...extra }) as AssetResponseDto;

const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => asset(`a${from + i}`));

beforeEach(() => {
  pages.length = 0;
  calls.length = 0;
});

describe('loadContextIds', () => {
  it('takes every photo of the album, the open one first, over several pages', async () => {
    pages.push(page(0, 1000), page(1000, 1000), page(2000, 500));
    const cur = asset('a1500');
    const { ids, capped } = await loadContextIds('album:11111111-2222-4333-8444-555555555555', cur);
    expect(ids).toHaveLength(2500);
    expect(ids[0]).toBe('a1500');
    expect(new Set(ids).size).toBe(2500);
    expect(capped).toBe(false);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({ filter: { albumIds: { any: ['11111111-2222-4333-8444-555555555555'] } } });
  });

  it('leaves out the trash and stops at the limit', async () => {
    for (let p = 0; p < 6; p++) pages.push(page(p * 1000, 1000));
    pages[0]![1] = asset('gone', { isTrashed: true });
    const { ids, capped } = await loadContextIds('timeline', asset('a0'));
    expect(ids).not.toContain('gone');
    expect(ids.length).toBeLessThanOrEqual(CULL_LIMIT);
    expect(capped).toBe(true);
    expect(calls).toHaveLength(5);
  });
});
