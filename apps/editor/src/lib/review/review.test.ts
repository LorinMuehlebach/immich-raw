import { describe, expect, it } from 'vitest';
import type { CullInfo } from '../immich/culler.ts';
import { NO_TAGS, aiFromLookup, buildCaptures, buildEntries, captureTags, counts, markDetail, markOf, mergeEdits, nextUnreviewed, previewItems, reviewTags, stackEdits, visible, withLiveStacks, withMeasured, type ReviewFile, type ReviewItem } from './review.ts';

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

  it('pairs a camera JPEG without EXIF with its RAW', () => {
    expect(buildCaptures([file('r', 'B0.DNG', 0), file('j', 'B0.JPG', 0, { camera: '' })])).toHaveLength(1);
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
    expect(captureTags(cap!, { [t.reject]: new Set(['j']) }, root)).toEqual({ ...NO_TAGS, rejected: true, ownReject: true });
    expect(captureTags(cap!, { [t.userMark]: new Set(['r']) }, root).userMark).toBe(true);
  });

  const item = (tags = NO_TAGS, extra: Partial<ReviewItem> = {}, id = 'r'): ReviewItem => ({ capture: { ...cap!, id }, tags, ...extra });

  it('puts the user before the culler, and keep before both', () => {
    expect(markOf(item({ ...NO_TAGS, mark: 'dark', userMark: true }))).toBe('user');
    expect(markOf(item({ ...NO_TAGS, mark: 'dark', kept: true }))).toBeNull();
    expect(markOf(item({ ...NO_TAGS, mark: 'unsharp' }))).toBe('unsharp');
  });

  it("doesn't count the AI's set-asides as your decisions", () => {
    expect(counts([item({ ...NO_TAGS, rejected: true })]).unreviewed).toBe(1);
    expect(counts([item({ ...NO_TAGS, rejected: true, ownReject: true })]).unreviewed).toBe(0);
  });

  it('filters and counts', () => {
    const items = [
      item(NO_TAGS, {}, 'a'),
      item({ ...NO_TAGS, mark: 'unsharp' }, {}, 'b'),
      item({ ...NO_TAGS, userMark: true }, {}, 'c'),
      item({ ...NO_TAGS, mark: 'dark' }, {}, 'd'),
      item({ ...NO_TAGS, kept: true, mark: 'dark' }, {}, 'e'),
    ];
    expect(counts(items)).toEqual({ all: 5, unreviewed: 3, picked: 0, rejected: 0, marked: 3, kept: 1, closeCalls: 0, setAside: 0 });
    // Marked: by reason, the user's first.
    expect(visible(items, 'marked').map((i) => i.capture.id)).toEqual(['c', 'd', 'b']);
    expect(nextUnreviewed(items, 0)).toBe(1);
    expect(nextUnreviewed(items, 3)).toBe(0);
  });
});

describe('the culler', () => {
  it('says what a mark was measured as', () => {
    expect(markDetail('dark', { high: -10, fromRaw: true })).toBe('brightest 1 %: 0.1 % of white (RAW)');
    expect(markDetail('bright', { clipHi: 0.934 })).toBe('93 % clipped');
    expect(markDetail('unsharp', { fine: 0.0021 })).toBe('fine detail 0.0021 (sharp photos 0.04–0.10)');
  });
});

describe('stacks', () => {
  const caps = buildCaptures([
    file('r1', 'A1.ARW', 0),
    file('j1', 'A1.JPG', 0),
    file('r2', 'A2.ARW', 1),
    file('r3', 'A3.ARW', 2),
    file('r4', 'B.ARW', 600),
    file('m1', 'C1.JPG', 900, { stackId: 's9' }),
    file('m2', 'C2.JPG', 901, { stackId: 's9' }),
  ]);
  const v = (frameId: string, rank: number, role: CullInfo['role']): CullInfo => ({ groupId: 'g1', frameId, role, reason: null, rank, groupSize: 3, pinned: false, closeCall: true, metrics: {} });
  const info: Record<string, CullInfo> = { j1: v('r1', 2, 'runner-up'), r2: v('r2', 1, 'best'), r3: v('r3', 3, 'rejected') };
  const items: ReviewItem[] = caps.map((capture) => ({ capture, tags: NO_TAGS, ai: aiFromLookup(capture, info) }));

  it("reads the culler's verdicts of any file", () => {
    expect(items.map((i) => i.ai?.role ?? null)).toEqual(['runner-up', 'best', 'rejected', null, null, null]);
    expect(counts(items)).toMatchObject({ closeCalls: 3, setAside: 1 });
  });

  it("makes one place per stack, the culler's best first; an Immich stack of several captures too", () => {
    const entries = buildEntries(items);
    expect(entries.map((e) => [e.key, e.shots.map((i) => i.capture.id)])).toEqual([
      ['g:g1', ['r2', 'r1', 'r3']],
      ['r4', ['r4']],
      ['s:s9', ['m1', 'm2']],
    ]);
    expect(entries.map((e) => e.hue)).toEqual([0, null, 137]);
    // A filter showing one shot of a stack: a place of its own, no stack colour.
    expect(buildEntries(visible(items, 'setAside')).map((e) => [e.key, e.shots.length, e.hue])).toEqual([['g:g1', 1, null]]);
  });

  it("stacks by hand: into the culler's stack, else all together", () => {
    const [g, single, immich] = buildEntries(items);
    expect(stackEdits([single!, g!])).toEqual({ remove: [], join: { r4: ['r2', 'r1', 'r3'] } });
    expect(stackEdits([single!, immich!])).toEqual({ remove: [], join: { r4: ['m1', 'm2'], m1: ['r4', 'm2'], m2: ['r4', 'm1'] } });
  });
});

describe('an Auto cull preview', () => {
  const caps = buildCaptures([file('a', 'A.ARW', 0), file('b', 'B.ARW', 1), file('c', 'C.ARW', 2), file('d', 'D.ARW', 60, { stackId: 'old' }), file('e', 'E.ARW', 61, { stackId: 'old' })]);
  // d and e: one of the culler's stacks in Immich now, with a reject the culler set.
  const before: ReviewItem[] = caps.map((capture) => ({ capture, tags: capture.id === 'e' ? { ...NO_TAGS, rejected: true } : NO_TAGS, ai: null }));
  const frame = (id: string, role: 'best' | 'runner-up' | 'rejected', rank: number, extra = {}) => ({
    frameId: id,
    name: `${id.toUpperCase()}.ARW`,
    assetIds: [id],
    faceId: id,
    taken: null,
    role,
    reason: role === 'rejected' ? ('blur' as const) : null,
    rank,
    pinned: false,
    metrics: { sharpPct: 100 },
    ...extra,
  });
  const report = {
    groups: [{ id: 'g1', primaryId: 'b', closeCall: true, margin: 0.01, frames: [frame('b', 'best', 1), frame('a', 'runner-up', 2), frame('c', 'rejected', 3)] }],
    singles: [
      { frameId: 'd', name: 'D.ARW', assetIds: ['d'], faceId: 'd', taken: null, leftAlone: null, pending: false, mark: { reason: 'unsharp' as const, metrics: { fine: 0.001 } } },
      { frameId: 'e', name: 'E.ARW', assetIds: ['e'], faceId: 'e', taken: null, leftAlone: null, pending: false, role: 'rejected' as const, reason: 'uninteresting' as const, metrics: { aesthetic: 4.1 } },
    ],
  };
  const shown = previewItems(before, report, new Set(['d', 'e']));
  const byId = Object.fromEntries(shown.map((i) => [i.capture.id, i]));

  it("shows the preview's stack, verdicts and close call", () => {
    expect(buildEntries(shown).map((e) => e.shots.map((i) => i.capture.id))).toEqual([['b', 'a', 'c'], ['d'], ['e']]);
    expect(byId.b!.ai).toMatchObject({ groupId: 'g1', role: 'best', rank: 1, groupSize: 3, closeCall: true, margin: 0.01 });
    expect(byId.c!.tags.rejected).toBe(true);
    expect(counts(shown)).toMatchObject({ closeCalls: 3, setAside: 2, marked: 1 });
  });

  it("takes apart the culler's stack it leaves out, and shows its marks", () => {
    expect(byId.d!.capture.stackId).toBeNull();
    expect(byId.d!.tags.rejected).toBe(false);
    expect(markOf(byId.d!)).toBe('unsharp');
    expect(byId.d!.cullMark).toEqual({ metrics: { fine: 0.001 }, frameId: 'd' });
  });

  it('shows a single photo auto select set aside, in no stack', () => {
    expect(byId.e!.ai).toMatchObject({ groupId: null, role: 'rejected', reason: 'uninteresting', metrics: { aesthetic: 4.1 } });
    expect(byId.e!.tags.rejected).toBe(true);
    expect(byId.e!.capture.stackId).toBeNull();
  });

  it("keeps an Immich stack the culler didn't make, and your own reject", () => {
    const own = before.map((i) => (i.capture.id === 'e' ? { ...i, tags: { ...NO_TAGS, rejected: true, ownReject: true } } : i));
    const again = previewItems(own, report, new Set());
    expect(again.find((i) => i.capture.id === 'd')!.capture.stackId).toBe('old');
    expect(again.find((i) => i.capture.id === 'e')!.tags.rejected).toBe(true);
  });

  it('shows what a running Auto cull measured so far, until its report replaces it', () => {
    const live = withMeasured(before, [
      { frameId: 'a', assetIds: ['a'], metrics: { faces: 2, closed: 0, clipHiPct: 1.5 }, mark: null },
      { frameId: 'd', assetIds: ['d'], metrics: { faces: 0, closed: 0 }, mark: { reason: 'unsharp', metrics: { fine: 0.001 } } },
      { frameId: 'a', assetIds: ['a'], metrics: { aesthetic: 5.1 } },
    ]);
    const by = Object.fromEntries(live.map((i) => [i.capture.id, i]));
    expect(by.a!.measured).toEqual({ metrics: { faces: 2, closed: 0, clipHiPct: 1.5, aesthetic: 5.1 }, mark: null });
    expect(by.d!.measured?.mark?.reason).toBe('unsharp');
    expect(by.b!.measured).toBeUndefined();
    // Only shown: not a mark, a reject or a verdict yet.
    expect(markOf(by.d!)).toBeNull();
    expect(by.d!.ai).toBeNull();
    expect(previewItems(live, report, new Set()).every((i) => !i.measured)).toBe(true);
  });

  it('moves the shots of each finished chain into their stacks while Auto cull still runs', () => {
    // Chain a-b-c is done: b best, a runner-up, c rejected. d is done too, in no stack (it leaves
    // the culler's old stack with e). e's chain isn't done yet: it stays as it was.
    const g = { id: 'live:b', primaryId: null, closeCall: false, margin: 0.2, frames: [frame('b', 'best', 1), frame('a', 'runner-up', 2), frame('c', 'rejected', 3)] };
    const partial = [
      { chain: ['a', 'b', 'c'].map((id) => ({ frameId: id, assetIds: [id] })), groups: [g] },
      { chain: [{ frameId: 'd', assetIds: ['d'] }], groups: [] },
    ];
    const live = withLiveStacks(before, partial, new Set(['d', 'e']));
    const by = Object.fromEntries(live.map((i) => [i.capture.id, i]));
    expect(by.b!.ai).toMatchObject({ groupId: 'live:b', role: 'best', rank: 1, groupSize: 3 });
    expect(by.c!.ai?.role).toBe('rejected');
    expect(by.c!.tags.rejected).toBe(true);
    expect(by.d!.ai).toBeNull();
    expect(by.d!.capture.stackId).toBeNull();
    expect(by.e).toBe(before.find((i) => i.capture.id === 'e'));
    expect(buildEntries(live).map((e) => e.shots.map((i) => i.capture.id))).toEqual([['b', 'a', 'c'], ['d'], ['e']]);
  });
});

describe('stack edits in a preview', () => {
  it('adds up, the later one winning', () => {
    const a = { remove: ['x'], join: { y: ['p', 'q'] } };
    expect(mergeEdits(a, { remove: ['z'], join: {} })).toEqual({ remove: ['x', 'z'], join: { y: ['p', 'q'] } });
    // Taking out a shot that joined a stack before; adding one taken out before.
    expect(mergeEdits(a, { remove: ['y'], join: { x: ['p'] } })).toEqual({ remove: ['y'], join: { x: ['p'] } });
  });
});
