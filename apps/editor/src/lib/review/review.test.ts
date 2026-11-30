import { describe, expect, it } from 'vitest';
import { NO_TAGS, buildCaptures, captureTags, counts, markDetail, markOf, nextUnreviewed, reviewTags, suggestedMarks, visible, type ReviewFile, type ReviewItem } from './review.ts';

const T = Date.parse('2024-05-01T10:00:00Z');
const file = (id: string, name: string, sec: number, extra: Partial<ReviewFile> = {}): ReviewFile => ({ id, name, taken: T + sec * 1000, stackId: null, rating: null, favorite: false, camera: 'Sony A7', ...extra });

describe('buildCaptures', () => {
  it('makes one capture of a RAW, its camera JPEG and its edits', () => {
    const caps = buildCaptures([
      file('j', 'DSC1.JPG', 0.5),
      file('r', 'DSC1.ARW', 0),
      file('e', 'DSC1.edit.jpg', 3600),
      file('r2', 'DSC2.ARW', 10),
    ]);
    expect(caps.map((c) => [c.id, c.fileIds, c.showId])).toEqual([
      ['r', ['r', 'j', 'e'], 'e'],
      ['r2', ['r2'], 'r2'],
    ]);
    expect(caps[0]!.rawId).toBe('r');
  });

  it('keeps shots of the same name apart when they are not one press of the shutter', () => {
    // Cameras restart their numbering; another camera can use the same name.
    const caps = buildCaptures([file('a', 'IMG_0001.JPG', 0), file('b', 'IMG_0001.JPG', 86400), file('c', 'IMG_0001.JPG', 1, { camera: 'Canon R5' })]);
    expect(caps).toHaveLength(3);
  });

  it('takes the stars and the pick of any file', () => {
    const [c] = buildCaptures([file('r', 'A.NEF', 0), file('j', 'A.JPG', 0, { rating: 3, favorite: true })]);
    expect([c!.rating, c!.favorite]).toEqual([3, true]);
  });
});

describe('tags', () => {
  const root = 'Culling';
  const t = reviewTags(root);
  const [cap] = buildCaptures([file('r', 'A.NEF', 0), file('j', 'A.JPG', 0)]);

  it("reads the culler's marks, the user's mark, keep and rejects of any file", () => {
    expect(captureTags(cap!, { [t.marks.dark]: new Set(['j']) }, root)).toEqual({ ...NO_TAGS, mark: 'dark' });
    expect(captureTags(cap!, { [`${t.reject}/Blur`]: new Set(['r']), [t.keep]: new Set(['r']) }, root)).toEqual({ ...NO_TAGS, rejected: true, kept: true });
    expect(captureTags(cap!, { [t.userMark]: new Set(['r']) }, root).userMark).toBe(true);
  });

  const item = (tags = NO_TAGS, extra: Partial<ReviewItem> = {}, id = 'r'): ReviewItem => ({ capture: { ...cap!, id }, tags, suggested: null, ...extra });

  it('puts the user before the culler, and keep before both', () => {
    expect(markOf(item({ ...NO_TAGS, mark: 'dark', userMark: true }))).toBe('user');
    expect(markOf(item({ ...NO_TAGS, mark: 'dark', kept: true }))).toBeNull();
    expect(markOf(item(NO_TAGS, { suggested: { reason: 'unsharp', metrics: {} } }))).toBe('unsharp');
  });

  it('filters and counts', () => {
    const items = [
      item(NO_TAGS, {}, 'a'),
      item({ ...NO_TAGS, mark: 'unsharp' }, {}, 'b'),
      item({ ...NO_TAGS, userMark: true }, {}, 'c'),
      item({ ...NO_TAGS, mark: 'dark' }, {}, 'd'),
      item({ ...NO_TAGS, kept: true, mark: 'dark' }, {}, 'e'),
    ];
    expect(counts(items)).toEqual({ all: 5, unreviewed: 3, picked: 0, rejected: 0, marked: 3, kept: 1 });
    // Marked: by reason, the user's first.
    expect(visible(items, 'marked').map((i) => i.capture.id)).toEqual(['c', 'd', 'b']);
    expect(nextUnreviewed(items, 0)).toBe(1);
    expect(nextUnreviewed(items, 3)).toBe(0);
  });
});

describe('the culler', () => {
  it("turns a dry run's marks into suggestions per file", () => {
    const m = suggestedMarks({
      groups: [{ frames: [{ assetIds: ['a', 'b'], mark: { reason: 'dark', metrics: { high: -11 } } }, { assetIds: ['c'], mark: null }] }],
      singles: [{ assetIds: ['d'], mark: { reason: 'unsharp', metrics: {} } }],
    });
    expect([...m.keys()]).toEqual(['a', 'b', 'd']);
  });

  it('says what a mark was measured as', () => {
    expect(markDetail('dark', { high: -10, fromRaw: true })).toBe('brightest 1 %: 0.1 % of white (RAW)');
    expect(markDetail('bright', { clipHi: 0.934 })).toBe('93 % clipped');
    expect(markDetail('unsharp', { fine: 0.0021 })).toBe('fine detail 0.0021 (sharp photos 0.04–0.10)');
  });
});
