// The cull view (?review=<key>): the photos selected in Immich, one item per capture (a RAW, its
// camera JPEG and the editor's JPEGs of it), with what was decided about each: stars, pick, reject,
// keep, and marks for deletion (the culler's `<root>/Delete?/…` tags, or the user's own
// `<root>/Delete?`). Pure, so it can be tested; reading and writing Immich is in immich.ts.
import { isRawFilename } from '@immich-raw/inject/raw';
import { isPartialChain, type CullInfo, type CullMetrics, type PartialItem, type PartialPhoto, type ReportGroup, type RunEdits, type RunReport } from '../immich/culler.ts';

export type MarkReason = 'dark' | 'bright' | 'unsharp';
export const MARK_REASONS: readonly MarkReason[] = ['dark', 'bright', 'unsharp'];
const MARK_SUFFIX: Record<MarkReason, string> = { dark: 'Too dark', bright: 'Too bright', unsharp: 'Unsharp' };
export const MARK_LABEL: Record<MarkReason | 'user', string> = { dark: 'Too dark', bright: 'Too bright', unsharp: 'Unsharp', user: 'Marked by you' };

/** The tags the view reads and writes, under the culler's tag root. */
export function reviewTags(root: string) {
  return {
    /** The culler's marks, by reason (marks.py). */
    marks: Object.fromEntries(MARK_REASONS.map((r) => [r, `${root}/Delete?/${MARK_SUFFIX[r]}`])) as Record<MarkReason, string>,
    /** The user's own mark (D): the culler never removes it. */
    userMark: `${root}/Delete?`,
    /** The user keeps the photo (K): the culler never marks it again. */
    keep: `${root}/Keep`,
    /** The user's reject (X), and the culler's rejects under it. */
    reject: `${root}/Rejected`,
  };
}

export interface ReviewFile {
  id: string;
  name: string;
  /** Capture time, ms (Immich's fileCreatedAt). */
  taken: number;
  stackId: string | null;
  rating: number | null;
  favorite: boolean;
  /** The camera, to keep RAW + JPEG pairs of different cameras apart. */
  camera: string;
}

export interface Capture {
  /** The RAW's id, else the camera JPEG's, else the first file's: stable. */
  id: string;
  name: string;
  taken: number;
  /** Every file of the capture: what flags, keep, marks and the trash act on. */
  fileIds: string[];
  /** The file shown: the editor's JPEG, else the camera JPEG, else the RAW. */
  showId: string;
  /** `showId` is the editor's JPEG (maybe cropped): not the framing the culler measured. */
  edited?: boolean;
  rawId: string | null;
  stackId: string | null;
  rating: number | null;
  favorite: boolean;
}

/** What is known of a capture's tags (any of its files). */
export interface CaptureTags {
  /** Rejected: by you (X) or set aside by the culler (`<root>/Rejected/…`). */
  rejected: boolean;
  /** Rejected by you (X): `<root>/Rejected` itself. */
  ownReject?: boolean;
  kept: boolean;
  userMark: boolean;
  /** The culler's mark, if any. */
  mark: MarkReason | null;
}

export const NO_TAGS: CaptureTags = { rejected: false, ownReject: false, kept: false, userMark: false, mark: null };

const stemOf = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase();
/** The editor's JPEGs of a RAW are named `<stem>.edit.jpg`, `<stem>.edit-2.jpg`, … */
const baseStem = (name: string) => stemOf(name).replace(/\.edit(-\d+)?$/, '');
const isEdit = (name: string) => /\.edit(-\d+)?$/i.test(stemOf(name));

/** RAW + JPEG of one press of the shutter: the same name, camera, and at most this far apart. */
const PAIR_MS = 2000;

/** Two files' cameras can be one camera: the same, or one of them unknown (a JPEG without EXIF). */
const sameCamera = (a: string, b: string) => a === b || !a || !b;

/**
 * One capture per press of the shutter, in the order taken. Files with the same name (apart from
 * the extension and `.edit`), the same camera (or an unknown one) and at most 2 s apart, or in the
 * same Immich stack, are one capture.
 */
export function buildCaptures(files: readonly ReviewFile[]): Capture[] {
  const groups: ReviewFile[][] = [];
  const byKey = new Map<string, ReviewFile[][]>();
  const sorted = [...files].sort((a, b) => a.taken - b.taken || a.name.localeCompare(b.name));
  for (const f of sorted) {
    const key = baseStem(f.name);
    const candidates = byKey.get(key) ?? [];
    const g = candidates.find((c) =>
      c.some((o) => sameCamera(o.camera, f.camera) && ((o.stackId && o.stackId === f.stackId) || Math.abs(o.taken - f.taken) <= PAIR_MS || isEdit(f.name))),
    );
    if (g) g.push(f);
    else {
      const n = [f];
      groups.push(n);
      byKey.set(key, [...candidates, n]);
    }
  }
  return groups.map((g) => {
    const raw = g.find((f) => isRawFilename(f.name)) ?? null;
    const edit = g.find((f) => isEdit(f.name));
    const jpeg = g.find((f) => !isRawFilename(f.name) && !isEdit(f.name));
    const main = raw ?? jpeg ?? g[0]!;
    return {
      id: main.id,
      name: main.name,
      taken: Math.min(...g.map((f) => f.taken)),
      fileIds: g.map((f) => f.id),
      showId: (edit ?? jpeg ?? main).id,
      ...(edit ? { edited: true } : {}),
      rawId: raw?.id ?? null,
      stackId: g.find((f) => f.stackId)?.stackId ?? null,
      rating: Math.max(0, ...g.map((f) => f.rating ?? 0)) || null,
      favorite: g.some((f) => f.favorite),
    };
  });
}

/** A capture's tags from the files that carry each tag (by tag value: sets of file ids). */
export function captureTags(c: Capture, tagged: Record<string, ReadonlySet<string>>, root: string): CaptureTags {
  const t = reviewTags(root);
  const has = (value: string) => c.fileIds.some((id) => tagged[value]?.has(id));
  const ownReject = has(t.reject);
  const rejected = ownReject || Object.entries(tagged).some(([v, ids]) => v.startsWith(`${t.reject}/`) && c.fileIds.some((id) => ids.has(id)));
  return { rejected, ownReject, kept: has(t.keep), userMark: has(t.userMark), mark: MARK_REASONS.find((r) => has(t.marks[r])) ?? null };
}

export interface ReviewItem {
  capture: Capture;
  tags: CaptureTags;
  /** The culler's verdict, if it stacked the shot: its stack, and its place in it. */
  ai?: CullInfo | null;
  /** The culler's mark for deletion: what it measured, and the shot's id for it. */
  cullMark?: { metrics: Record<string, unknown>; frameId: string } | null;
  /** While Auto cull runs: what it has measured of this shot so far (its own metrics, and the mark
   * it would get). Shown until the run's report replaces it; never acted on. */
  measured?: { metrics: CullMetrics; mark: { reason: MarkReason; metrics: Record<string, unknown> } | null } | null;
}

/** The culler's verdicts (its lookup, by file id), per capture. */
export function aiFromLookup(c: Capture, info: Record<string, CullInfo>): CullInfo | null {
  return c.fileIds.map((id) => info[id]).find((i) => i?.role) ?? null;
}

/**
 * The items as an Auto cull preview (a dry run's report) would leave them, before anything is saved
 * to Immich: its stacks and verdicts, the shots it sets aside counted as rejected, its marks for
 * deletion. `cullerStacked`: the captures in one of the culler's stacks in Immich now; one the
 * preview leaves out of every stack loses that stack (saving takes it apart). Immich stacks the
 * culler didn't make stay as they are.
 */
/** The culler's info of every file of these stacks (a report's or a run's live ones). */
function groupInfo(groups: readonly ReportGroup[]): Record<string, CullInfo> {
  const info: Record<string, CullInfo> = {};
  for (const g of groups) {
    for (const f of g.frames) {
      const ci: CullInfo = {
        groupId: g.id,
        frameId: f.frameId,
        role: f.role,
        reason: f.reason,
        rank: f.rank,
        groupSize: g.frames.length,
        pinned: f.pinned,
        closeCall: !!g.closeCall,
        margin: g.margin ?? null,
        metrics: f.metrics,
      };
      for (const id of f.assetIds) info[id] = ci;
    }
  }
  return info;
}

export function previewItems(items: readonly ReviewItem[], report: RunReport, cullerStacked: ReadonlySet<string>): ReviewItem[] {
  const info = groupInfo(report.groups ?? []);
  const marks: Record<string, { reason: MarkReason; metrics: Record<string, unknown>; frameId: string }> = {};
  for (const g of report.groups ?? []) {
    for (const f of g.frames) if (f.mark) for (const id of f.assetIds) marks[id] = { ...f.mark, frameId: f.frameId };
  }
  for (const s of report.singles ?? []) {
    if (s.mark) for (const id of s.assetIds) marks[id] = { ...s.mark, frameId: s.frameId };
    // Set aside by auto select: a verdict, in no stack.
    if (s.role) {
      const ci: CullInfo = { groupId: null, frameId: s.frameId, role: s.role, reason: s.reason ?? null, rank: null, groupSize: null, pinned: false, metrics: s.metrics ?? {} };
      for (const id of s.assetIds) info[id] = ci;
    }
  }
  return items.map((i) => {
    const ai = aiFromLookup(i.capture, info);
    const m = i.capture.fileIds.map((id) => marks[id]).find(Boolean) ?? null;
    const capture = !ai?.groupId && cullerStacked.has(i.capture.id) ? { ...i.capture, stackId: null } : i.capture;
    const tags = { ...i.tags, rejected: !!i.tags.ownReject || ai?.role === 'rejected', mark: m?.reason ?? null };
    return { ...i, capture, tags, ai, cullMark: m ? { metrics: m.metrics, frameId: m.frameId } : null, measured: null };
  });
}

/**
 * The items with the stacks a running Auto cull has made so far (its `partial` chains): the shots
 * of each finished chain move into their stacks with their verdicts, as a preview shows them; its
 * shots in no stack leave the culler's earlier stacks. Shots of chains not done yet stay as they
 * are. The run's report replaces it all (previewItems).
 */
export function withLiveStacks(items: readonly ReviewItem[], partial: readonly PartialItem[], cullerStacked: ReadonlySet<string>): ReviewItem[] {
  const chains = partial.filter(isPartialChain);
  if (!chains.length) return [...items];
  const judged = new Set(chains.flatMap((c) => c.chain.flatMap((f) => f.assetIds)));
  const info = groupInfo(chains.flatMap((c) => c.groups));
  return items.map((i) => {
    if (!i.capture.fileIds.some((id) => judged.has(id))) return i;
    const ai = aiFromLookup(i.capture, info);
    const capture = !ai?.groupId && cullerStacked.has(i.capture.id) ? { ...i.capture, stackId: null } : i.capture;
    return { ...i, capture, ai, tags: { ...i.tags, rejected: !!i.tags.ownReject || ai?.role === 'rejected' } };
  });
}

/** What was measured of a shot so far, shaped as the culler's info (no verdict yet), to show with
 * the same rows as a verdict's metrics. */
export function measuredInfo(m: NonNullable<ReviewItem['measured']>): CullInfo {
  return { groupId: null, frameId: '', role: null, reason: null, rank: null, groupSize: null, pinned: false, metrics: m.metrics };
}

/** The items with what a running Auto cull has measured so far (its `partial` items, in order):
 * each shot gets its own metrics and the mark it would get, a TOPIQ score is added to them. */
export function withMeasured(items: readonly ReviewItem[], partial: readonly PartialItem[]): ReviewItem[] {
  const photos = partial.filter((p): p is PartialPhoto => !isPartialChain(p));
  if (!photos.length) return [...items];
  const byFile = new Map<string, typeof photos>();
  for (const p of photos) for (const id of p.assetIds) byFile.set(id, [...(byFile.get(id) ?? []), p]);
  return items.map((i) => {
    const mine = [...new Set(i.capture.fileIds.flatMap((id) => byFile.get(id) ?? []))];
    if (!mine.length) return i;
    let measured = i.measured ?? { metrics: {}, mark: null };
    for (const p of mine) {
      measured = {
        metrics: { ...measured.metrics, ...p.metrics },
        mark: p.mark === undefined ? measured.mark : p.mark,
      };
    }
    return { ...i, measured };
  });
}

/** Two sets of stack edits as one, the later (`b`) winning: a shot it takes out leaves the stack it
 * joined before, and one it adds to a stack is no longer taken out. */
export function mergeEdits(a: RunEdits, b: RunEdits): RunEdits {
  const join: Record<string, string[]> = {};
  for (const [f, into] of Object.entries(a.join)) if (!b.remove.includes(f)) join[f] = into;
  Object.assign(join, b.join);
  const remove = [...new Set([...a.remove, ...b.remove])].filter((f) => !(f in b.join));
  return { remove, join };
}

/** The shot's id for the culler (its frame id): the RAW's, else the camera JPEG's, as the capture's. */
export const frameIdOf = (i: ReviewItem): string => i.ai?.frameId ?? i.cullMark?.frameId ?? i.capture.id;

/** Why the item is up for deletion: the user's mark before the culler's. */
export function markOf(i: ReviewItem): MarkReason | 'user' | null {
  if (i.tags.kept) return null;
  if (i.tags.userMark) return 'user';
  return i.tags.mark;
}

/** You decided something about it: stars, pick, reject, keep, or your own mark (not the AI's verdicts). */
export function decided(i: ReviewItem): boolean {
  return i.capture.favorite || (i.capture.rating ?? 0) > 0 || !!i.tags.ownReject || i.tags.kept || i.tags.userMark;
}

export type ReviewFilter = 'all' | 'unreviewed' | 'picked' | 'rejected' | 'marked' | 'kept' | 'closeCalls' | 'setAside';
export const FILTERS: { id: ReviewFilter; label: string; ai?: boolean }[] = [
  { id: 'all', label: 'All' },
  { id: 'unreviewed', label: 'Unreviewed' },
  { id: 'picked', label: 'Picked' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'marked', label: 'Marked for deletion' },
  { id: 'kept', label: 'Kept' },
  { id: 'closeCalls', label: 'Close calls', ai: true },
  { id: 'setAside', label: 'Set aside by AI', ai: true },
];

export function matches(i: ReviewItem, f: ReviewFilter): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'unreviewed':
      return !decided(i);
    case 'picked':
      return i.capture.favorite;
    case 'rejected':
      return i.tags.rejected;
    case 'marked':
      return markOf(i) !== null;
    case 'kept':
      return i.tags.kept;
    case 'closeCalls':
      return !!i.ai?.closeCall;
    case 'setAside':
      return i.ai?.role === 'rejected';
  }
}

/**
 * One place in the cull view: a stack (the culler's, or an Immich stack of several captures) or a
 * single shot. ← → go from one to the next, ↑ ↓ through a stack's shots.
 */
export interface Entry {
  /** `g:<culler group>`, `s:<Immich stack>`, or the capture's id. */
  key: string;
  /** The stack's shots: the culler's ranking (best first), else in the order taken. */
  shots: ReviewItem[];
  /** The culler's stack. */
  groupId: string | null;
  /** An Immich stack of several captures the culler didn't make. */
  stackId: string | null;
  /** The stack's colour (null: a single shot). */
  hue: number | null;
}

const keyOf = (i: ReviewItem, immichStacks: ReadonlySet<string>) =>
  i.ai?.groupId ? `g:${i.ai.groupId}` : i.capture.stackId && immichStacks.has(i.capture.stackId) ? `s:${i.capture.stackId}` : i.capture.id;

/** The items as entries, each where its first shot is in `items`. */
export function buildEntries(items: readonly ReviewItem[]): Entry[] {
  const perStack = new Map<string, number>();
  for (const i of items) if (!i.ai?.groupId && i.capture.stackId) perStack.set(i.capture.stackId, (perStack.get(i.capture.stackId) ?? 0) + 1);
  const immichStacks = new Set([...perStack].filter(([, n]) => n > 1).map(([id]) => id));
  const byKey = new Map<string, Entry>();
  const out: Entry[] = [];
  for (const i of items) {
    const key = keyOf(i, immichStacks);
    let e = byKey.get(key);
    if (!e) {
      e = { key, shots: [], groupId: i.ai?.groupId ?? null, stackId: key.startsWith('s:') ? i.capture.stackId : null, hue: null };
      byKey.set(key, e);
      out.push(e);
    }
    e.shots.push(i);
  }
  let n = 0;
  for (const e of out) {
    if (e.shots.length < 2) continue;
    e.hue = (n++ * 137) % 360;
    if (e.groupId) e.shots.sort((a, b) => (a.ai!.rank ?? 99) - (b.ai!.rank ?? 99));
  }
  return out;
}

/** The entries become one stack: the culler's first one takes in the others; else all join each other. */
export function stackEdits(entries: Entry[]): RunEdits {
  const target = entries.find((e) => e.groupId) ?? null;
  const all = entries.flatMap((e) => e.shots.map(frameIdOf));
  if (target) {
    const into = target.shots.map(frameIdOf);
    return { remove: [], join: Object.fromEntries(all.filter((f) => !into.includes(f)).map((f) => [f, into])) };
  }
  return { remove: [], join: Object.fromEntries(all.map((f) => [f, all.filter((x) => x !== f)])) };
}

const REASON_ORDER: Record<MarkReason | 'user', number> = { user: 0, dark: 1, bright: 2, unsharp: 3 };

/** The items a filter shows: in the order taken; marked ones grouped by reason. */
export function visible(items: readonly ReviewItem[], f: ReviewFilter): ReviewItem[] {
  const shown = items.filter((i) => matches(i, f));
  if (f !== 'marked') return shown;
  return [...shown].sort((a, b) => REASON_ORDER[markOf(a)!] - REASON_ORDER[markOf(b)!] || a.capture.taken - b.capture.taken);
}

export function counts(items: readonly ReviewItem[]): Record<ReviewFilter, number> {
  return Object.fromEntries(FILTERS.map(({ id }) => [id, items.filter((i) => matches(i, id)).length])) as Record<ReviewFilter, number>;
}

/** The measurement behind a mark, in words. */
export function markDetail(reason: MarkReason, metrics: Record<string, unknown> | undefined): string {
  const n = (k: string) => (typeof metrics?.[k] === 'number' ? (metrics[k] as number) : null);
  switch (reason) {
    case 'dark': {
      const high = n('high');
      return high === null ? 'nearly black' : `brightest 1 %: ${Math.round(2 ** high * 1000) / 10} % of white${metrics?.fromRaw ? ' (RAW)' : ''}`;
    }
    case 'bright': {
      const clip = n('clipHi');
      return clip === null ? 'nearly white' : `${Math.round(clip * 100)} % clipped`;
    }
    case 'unsharp': {
      const fine = n('fine');
      return fine === null ? 'no fine detail' : `fine detail ${fine.toFixed(4)} (sharp photos 0.04–0.10)`;
    }
  }
}

/** Index of the next item to look at after `from`: the next undecided one, else the next. */
export function nextUnreviewed(items: readonly ReviewItem[], from: number): number {
  for (let k = 1; k <= items.length; k++) {
    const j = (from + k) % items.length;
    if (!decided(items[j]!)) return j;
  }
  return Math.min(from + 1, items.length - 1);
}
