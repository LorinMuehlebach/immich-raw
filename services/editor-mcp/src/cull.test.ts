import { describe, expect, it } from 'vitest';
import { reviewTags } from '../../../apps/editor/src/lib/review/review.ts';
import { compactRun, cullSettings, cullTags } from './cull.ts';

describe('cullTags', () => {
  it('names the tags exactly as the cull view does', () => {
    expect(cullTags('Culling')).toEqual(reviewTags('Culling'));
    expect(cullTags('My/Root')).toEqual(reviewTags('My/Root'));
  });
});

describe('cullSettings', () => {
  it('maps the cull view choices to culler settings', () => {
    expect(cullSettings({})).toEqual({});
    expect(cullSettings({ similarity: 0.95, aesthetic: false, eyes: false })).toEqual({
      grouping: { link_similarity: 0.95 },
      aesthetic: { enabled: false },
      eyes: { enabled: false },
    });
    expect(cullSettings({ autoSelect: true, minAesthetic: 4.5 }, { grouping: { moment_similarity: 0 } })).toEqual({
      aesthetic: { select: true, min_score: 4.5 },
      grouping: { moment_similarity: 0 },
    });
  });
});

describe('compactRun', () => {
  it('keeps the verdicts and the measurements behind them', () => {
    const c = compactRun({
      id: 'r1',
      status: 'done',
      dryRun: true,
      phase: null,
      done: 3,
      total: 3,
      summary: null,
      error: null,
      undoneAt: null,
      report: {
        counts: { photos: 3, groups: 1 },
        groups: [
          {
            id: 'g1',
            frames: [
              { name: 'A.ARW', assetIds: ['a'], faceId: 'a', role: 'best', reason: null, rank: 1, pinned: false, metrics: { sharpPct: 100, faceList: [{}] } },
              { name: 'B.ARW', assetIds: ['b'], faceId: 'b', role: 'rejected', reason: 'blur', rank: 2, pinned: false, metrics: { sharpPct: 39 }, mark: { reason: 'unsharp' } },
            ],
          },
        ],
        singles: [{ frameId: 'f3', name: 'C.ARW', assetIds: ['c'], leftAlone: null, mark: null }],
      },
    });
    expect(c.preview).toBe(true);
    expect(c.stacks[0]!.shots[1]).toMatchObject({ role: 'rejected', reason: 'blur', mark: 'unsharp', metrics: { sharpPct: 39 } });
    expect(c.stacks[0]!.shots[0]!.metrics).toEqual({ sharpPct: 100 });
    expect(c.singles).toEqual([{ frameId: 'f3', name: 'C.ARW', assetIds: ['c'] }]);
  });
});
