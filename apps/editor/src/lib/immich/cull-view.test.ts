import { describe, expect, it } from 'vitest';
import {
  arrangeGroups,
  badgeFor,
  describeMetrics,
  describeRun,
  metricRows,
  runPhase,
  shortWhy,
  tooltipFor,
  type MetricRow,
} from './cull-view.ts';
import type { CullInfo, CullRun, ReportFrame, ReportSingle } from './culler.ts';

const info = (groupId: string, rank: number, role: CullInfo['role'], reason: CullInfo['reason'] = null, metrics = {}): CullInfo => ({
  groupId,
  frameId: `f${rank}`,
  role,
  reason,
  rank,
  groupSize: 3,
  pinned: false,
  metrics,
});

// Time order: a1 x a2 b1 a3 b2 (two stacks interleaved with a loose photo x).
const items = ['a1', 'x', 'a2', 'b1', 'a3', 'b2'].map((id) => ({ id }));
const cull: Record<string, CullInfo> = {
  a1: info('A', 3, 'rejected', 'blur'),
  a2: info('A', 1, 'best'),
  a3: info('A', 2, 'runner-up'),
  b1: info('B', 2, 'rejected', 'lighting'),
  b2: info('B', 1, 'best'),
};

const ids = (s: { asset: { id: string } }[]) => s.map((x) => x.asset.id);

describe('arrangeGroups', () => {
  it('puts a stack together where it starts, best first', () => {
    const strip = arrangeGroups(items, cull, new Set());
    expect(ids(strip)).toEqual(['a2', 'a3', 'a1', 'x', 'b2', 'b1']);
    expect(strip.map((s) => s.group?.first ?? null)).toEqual([true, false, false, null, true, false]);
    expect(strip[2]!.group).toMatchObject({ last: true, size: 3 });
  });

  it('a collapsed stack shows its best photo with the hidden count', () => {
    const strip = arrangeGroups(items, cull, new Set(['A']));
    expect(ids(strip)).toEqual(['a2', 'x', 'b2', 'b1']);
    expect(strip[0]!.group).toMatchObject({ collapsed: true, hidden: 2, first: true, last: true });
  });

  it('a collapsed stack shows the photo being edited instead of the best', () => {
    expect(ids(arrangeGroups(items, cull, new Set(['A']), 'a1'))).toEqual(['a1', 'x', 'b2', 'b1']);
  });

  it('a stack with only one photo in the strip is shown as a plain photo', () => {
    const strip = arrangeGroups([{ id: 'a1' }, { id: 'x' }], cull, new Set());
    expect(strip.map((s) => s.group)).toEqual([null, null]);
    expect(strip[0]!.info?.reason).toBe('blur');
  });

  it('without culler data the order is unchanged', () => {
    expect(ids(arrangeGroups(items, {}, new Set()))).toEqual(['a1', 'x', 'a2', 'b1', 'a3', 'b2']);
  });
});

describe('badges and tooltips', () => {
  it('names the reason', () => {
    expect(badgeFor(cull.a2!)?.icon).toBe('★');
    expect(badgeFor(cull.a3!)?.tone).toBe('runner-up');
    expect(badgeFor(cull.a1!)?.label).toBe('Rejected: not sharp');
    expect(badgeFor(info('A', 2, 'rejected', 'eyes'))?.label).toBe('Rejected: eyes (half) closed');
    expect(badgeFor(null)).toBeNull();
  });

  it('explains the measurements', () => {
    const dark = info('A', 3, 'rejected', 'lighting', { evVsBest: -1.5, clipHiPct: 0, sharpPct: 98 });
    expect(describeMetrics(dark)).toEqual(['−1.5 EV vs best']);
    const soft = info('A', 3, 'rejected', 'blur', { evVsBest: 0.1, sharpPct: 54, faces: 3, closed: 0 });
    expect(describeMetrics(soft)).toEqual(['sharpness 54 % of best', '3 faces, eyes open']);
    const blink = info('A', 2, 'rejected', 'eyes', { faces: 3, closed: 2 });
    expect(describeMetrics(blink)).toEqual(['2 of 3 faces with eyes closed']);
    expect(tooltipFor('DSC1.ARW', soft)).toBe('DSC1.ARW\nRejected: not sharp (3 of 3)\nsharpness 54 % of best\n3 faces, eyes open');
    expect(tooltipFor('DSC1.ARW', null)).toBe('DSC1.ARW');
  });
});

describe('metricRows', () => {
  const row = (rows: MetricRow[], label: string) => rows.find((r) => r.label === label);

  it('the best shot is the reference', () => {
    const rows = metricRows({ ...info('A', 1, 'best', null, { evVsBest: 0, sharpPct: 100, clipHiPct: 0.4, clipLoPct: 2, lighting: 0.12, faces: 2, closed: 0 }), pinned: true });
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Verdict', '★ Best of 3 (your pick)'],
      ['Sharpness', 'reference'],
      ['Exposure', 'reference'],
      ['Exposure error', '0.12 (0 = ideal)'],
      ['Blown highlights', '0.4 %'],
      ['Crushed shadows', '2 %'],
      ['Eyes', '2 faces, eyes open'],
    ]);
    expect(rows.some((r) => r.bad)).toBe(false);
  });

  it('shows every measurement of a runner-up, not only the deciding ones', () => {
    const rows = metricRows(info('A', 2, 'runner-up', null, { evVsBest: 0.1, sharpPct: 97, faces: 0 }));
    expect(row(rows, 'Verdict')?.value).toBe('◐ Runner-up · 2 of 3');
    expect(row(rows, 'Exposure')?.value).toBe('+0.1 EV vs best');
    expect(row(metricRows(info('A', 2, 'runner-up', null, { evVsBest: 0.03 })), 'Exposure')?.value).toBe('±0.0 EV vs best');
    expect(row(rows, 'Sharpness')?.value).toBe('97 % of best');
    expect(row(rows, 'Eyes')?.value).toBe('no faces found');
  });

  it('marks the measurement a shot was rejected for', () => {
    const bad = (reason: 'blur' | 'lighting' | 'eyes') =>
      metricRows(info('A', 3, 'rejected', reason, { evVsBest: -1.5, lighting: 0.9, sharpPct: 54, faces: 3, closed: 1 }))
        .filter((r) => r.bad)
        .map((r) => r.label);
    expect(bad('blur')).toEqual(['Verdict', 'Sharpness']);
    expect(bad('lighting')).toEqual(['Verdict', 'Exposure', 'Exposure error']);
    expect(bad('eyes')).toEqual(['Verdict', 'Eyes']);
    expect(metricRows(info('A', 3, 'rejected', 'eyes', { faces: 3, closed: 1 })).at(-1)?.value).toBe('1 of 3 faces with eyes closed');
    expect(metricRows(info('A', 3, 'rejected', 'lighting', { evVsBest: -1.5 }))[1]?.value).toBe('−1.5 EV vs best');
  });

  it("shows the aesthetic score, and a runner-up's gap to the best", () => {
    expect(row(metricRows(info('A', 1, 'best', null, { aesthetic: 5.43, aestheticVsBest: 0 })), 'Aesthetic')?.value).toBe('5.4 of 10');
    const runnerUp = info('A', 2, 'runner-up', null, { sharpPct: 98, evVsBest: 0, aesthetic: 5.1, aestheticVsBest: -0.33 });
    expect(row(metricRows(runnerUp), 'Aesthetic')?.value).toBe('5.1 of 10 · −0.3 vs best');
    expect(shortWhy(runnerUp)).toBe('runner-up · aesthetic −0.3');
    expect(describeMetrics(runnerUp)).toContain('aesthetic −0.3 vs best');
    expect(row(metricRows(info('A', 3, 'rejected', 'blur', { sharpPct: 50 })), 'Aesthetic')).toBeUndefined();
  });

  it('explains a photo auto select set aside', () => {
    const dull = info('A', 1, 'rejected', 'uninteresting', { aesthetic: 4.12 });
    expect(badgeFor(dull)?.label).toBe('Set aside: uninteresting');
    expect(shortWhy(dull)).toBe('uninteresting · 4.1');
    expect(describeMetrics(dull)).toEqual(['aesthetic 4.1 of 10: likely uninteresting']);
    expect(row(metricRows(dull), 'Aesthetic')).toMatchObject({ value: '4.1 of 10', bad: true });
    expect(describeRun({ groups: 1, photos: 5, rejected: { lighting: 1, uninteresting: 3 } })).toBe('1 stack from 5 photos · 4 set aside (1 lighting, 3 uninteresting)');
  });
});

describe('people and smiles', () => {
  const people = { evVsBest: -0.3, sharpPct: 92, faces: 2, closed: 0, judgedOn: 'faces' as const, subjectEv: -2.45, subjectClipHiPct: 3.4, subjectClipLoPct: 0, people: 2, smiling: 1, smileFaces: 2 };

  it('shows what the exposure was judged on, smiles and people', () => {
    const rows = metricRows(info('A', 2, 'runner-up', null, people));
    const value = (label: string) => rows.find((r) => r.label === label)?.value;
    expect(value("Faces' exposure")).toBe('−2.5 EV vs ideal · 3 % blown');
    expect(value('Smiles')).toBe('1 of 2 smiling');
    expect(value('People')).toBe('2 found');
    expect(rows.map((r) => r.label)).toEqual(['Verdict', 'Sharpness', 'Exposure', "Faces' exposure", 'Eyes', 'Smiles', 'People']);
  });

  it("marks the people's exposure when a shot lost for lighting", () => {
    const rows = metricRows(info('A', 3, 'rejected', 'lighting', { ...people, judgedOn: 'people', subjectEv: 1.2, subjectClipHiPct: 0 }));
    expect(rows.find((r) => r.label === "People's exposure")).toEqual({ label: "People's exposure", value: '+1.2 EV vs ideal', bad: true });
    expect(describeMetrics(info('A', 3, 'rejected', 'lighting', { ...people, judgedOn: 'people', subjectEv: 1.2 }))).toContain('people +1.2 EV vs ideal');
  });

  it('judged on the whole photo: no extra row; one face: smiling or not', () => {
    const rows = metricRows(info('A', 2, 'runner-up', null, { judgedOn: 'photo', faces: 1, smiling: 0, smileFaces: 1 }));
    expect(rows.some((r) => r.label.endsWith("' exposure"))).toBe(false);
    expect(rows.find((r) => r.label === 'Smiles')?.value).toBe('not smiling');
  });
});

describe('how open the eyes are', () => {
  const eyesOf = (metrics: Record<string, number>, reason: 'eyes' | null = null) =>
    metricRows(info('A', 2, reason ? 'rejected' : 'runner-up', reason, metrics)).find((r) => r.label === 'Eyes');

  it('shows the openness of one face or several', () => {
    expect(eyesOf({ faces: 1, closed: 0, eyesOpen: 92, eyesLeast: 92 })?.value).toBe('eyes 92 % open');
    expect(eyesOf({ faces: 3, closed: 0, eyesOpen: 85, eyesLeast: 40 }, 'eyes')).toEqual({
      label: 'Eyes',
      value: '3 faces, eyes 85 % open (least 40 %)',
      bad: true,
    });
    expect(eyesOf({ faces: 3, closed: 1, eyesOpen: 60, eyesLeast: 5 })?.value).toBe('3 faces, eyes 60 % open (least 5 %), 1 closed');
  });

  it('says apart eyes shut while laughing', () => {
    // One face, laughing with its eyes shut: no least (it isn't judged for half-blinks).
    expect(eyesOf({ faces: 1, closed: 0, eyesOpen: 8, laughing: 1 })?.value).toBe('eyes 8 % open, laughing (not a blink)');
    expect(eyesOf({ faces: 3, closed: 0, eyesOpen: 64, eyesLeast: 90, laughing: 1 })?.value).toBe(
      '3 faces, eyes 64 % open (least 90 %), 1 laughing (not a blink)',
    );
    // Older results: the closed count without the openness.
    expect(eyesOf({ faces: 2, closed: 0, laughing: 2 })?.value).toBe('2 faces, 2 laughing (not a blink)');
  });

  it('older results without the openness keep their wording', () => {
    expect(eyesOf({ faces: 2, closed: 0 })?.value).toBe('2 faces, eyes open');
    expect(describeMetrics(info('A', 2, 'rejected', 'eyes', { faces: 1, closed: 0, eyesOpen: 45, eyesLeast: 45 }))).toContain('eyes 45 % open');
  });
});

describe('runs in words', () => {
  it('sums up what a run found', () => {
    expect(describeRun({ groups: 3, photos: 37, runnerUps: 4, rejected: { lighting: 1, blur: 2, eyes: 0 }, pending: 2 })).toBe(
      "3 stacks from 37 photos · 4 runner-ups · 3 set aside (1 lighting, 2 not sharp) · 2 still waiting for Immich's preview",
    );
    expect(describeRun({ groups: 1, photos: 3, runnerUps: 1 })).toBe('1 stack from 3 photos · 1 runner-up');
    expect(describeRun({ groups: 0, photos: 27, excluded: 23, takenApart: 23 })).toBe(
      '0 stacks from 27 photos · 23 left alone (taken out of stacks in Immich before)',
    );
    expect(describeRun(null)).toBe('nothing to do');
  });

  it('says where a running run is', () => {
    const at = (r: Partial<CullRun>) => runPhase({ status: 'running', phase: null, done: 0, total: 0, ...r } as CullRun);
    expect(runPhase(null)).toBe('starting…');
    expect(at({ status: 'queued' })).toBe('waiting for another run…');
    expect(at({ phase: 'measuring', done: 12, total: 37 })).toBe('measuring 12/37');
    expect(at({ phase: null })).toBe('working…');
  });
});

describe('brackets, close calls and where sharpness was measured', () => {
  const row = (rows: MetricRow[], label: string) => rows.find((r) => r.label === label)?.value;

  it('a bracket is kept whole: its own badge, its exposure step, no verdict in red', () => {
    const front = { ...info('D', 1, 'bracket', null, { evVsBest: 0, bracketEv: 0, clipHiPct: 0.2, clipLoPct: 1 }) };
    const dark = info('D', 2, 'bracket', null, { evVsBest: -1.8, bracketEv: -2, clipHiPct: 0, clipLoPct: 12 });
    expect(badgeFor(dark)).toEqual({ icon: '±', label: 'Bracket', tone: 'bracket' });
    expect(describeMetrics(dark)).toEqual(['bracket −2.0 EV', '12 % crushed shadows']);
    expect(describeMetrics(front)).toEqual([]);
    expect(metricRows(front).map((r) => [r.label, r.value])).toEqual([
      ['Verdict', '± Exposure bracket · 1 of 3 (in front)'],
      ['Exposure step', 'reference'],
      ['Exposure', 'reference'],
      ['Blown highlights', '0.2 %'],
      ['Crushed shadows', '1 %'],
    ]);
    expect(row(metricRows(dark), 'Exposure step')).toBe('−2.0 EV (camera settings)');
    expect(metricRows(dark).some((r) => r.bad)).toBe(false);
  });

  it('a close call is marked on the best and the next shot', () => {
    const best = { ...info('A', 1, 'best', null, { sharpPct: 100 }), closeCall: true, margin: 0.012 };
    const next = { ...info('A', 2, 'runner-up', null, { sharpPct: 97 }), closeCall: true, margin: 0.012 };
    const third = { ...info('A', 3, 'runner-up'), closeCall: true, margin: 0.012 };
    expect(badgeFor(best)).toEqual({ icon: '★≈', label: 'Best (close call)', tone: 'best' });
    expect(badgeFor({ ...best, pinned: true })?.label).toBe('Best (your pick)');
    expect(describeMetrics(best)).toEqual(['close call: the next shot is nearly as good']);
    expect(row(metricRows(best), 'Close call')).toBe('the next shot is nearly as good (1.2 points apart)');
    expect(row(metricRows(next), 'Close call')).toBe('nearly as good as the best (1.2 points apart)');
    expect(row(metricRows(third), 'Close call')).toBeUndefined();
  });

  it('says where sharpness was measured', () => {
    const bird = info('A', 2, 'rejected', 'blur', { sharpPct: 50, sharpOn: 'subject', subjectLabel: 'bird' });
    expect(row(metricRows(bird), 'Sharpness')).toBe('50 % of best (bird)');
    expect(describeMetrics(bird)).toEqual(['sharpness 50 % of best (the bird)']);
    expect(row(metricRows(info('A', 1, 'best', null, { sharpPct: 100, sharpOn: 'faces' })), 'Sharpness')).toBe('reference (eyes)');
    expect(row(metricRows(info('A', 2, 'runner-up', null, { sharpPct: 95, sharpOn: 'photo' })), 'Sharpness')).toBe('95 % of best (sharpest areas)');
  });

  it('counts close calls and brackets in a run', () => {
    expect(describeRun({ groups: 4, photos: 20, runnerUps: 2, closeCalls: 1, brackets: 2 })).toBe(
      '4 stacks from 20 photos · 2 runner-ups · 1 close call · 2 exposure brackets (kept whole)',
    );
  });
});

describe('why a shot was not the best, for the grid', () => {
  const v = (role: CullInfo['role'], reason: CullInfo['reason'], metrics: CullInfo['metrics']): CullInfo => ({ groupId: 'g', frameId: 'f', role, reason, rank: 2, groupSize: 3, pinned: false, metrics });
  it('names the reason and the measurement behind it', () => {
    expect(shortWhy(v('best', null, {}))).toBe('');
    expect(shortWhy(v('rejected', 'blur', { sharpPct: 39 }))).toBe('not sharp · 39 %');
    expect(shortWhy(v('rejected', 'lighting', { evVsBest: -1.5 }))).toBe('lighting · −1.5 EV');
    expect(shortWhy(v('rejected', 'lighting', { evVsBest: 0.1, judgedOn: 'faces', subjectEv: -1.2 }))).toBe('lighting · faces −1.2 EV');
    expect(shortWhy(v('rejected', 'eyes', { faces: 3, closed: 1 }))).toBe('eyes closed (1 of 3)');
    expect(shortWhy(v('runner-up', null, { sharpPct: 82, evVsBest: -0.5 }))).toBe('runner-up · sharp 82 %');
    expect(shortWhy(v('runner-up', null, { sharpPct: 97 }))).toBe('runner-up');
    expect(shortWhy(v('bracket', null, { bracketEv: -2 }))).toBe('bracket −2.0 EV');
  });
});
