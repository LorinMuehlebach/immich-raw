// The cull view (?review=<key>): the photos selected in Immich, one item per capture (a RAW, its
// camera JPEG and the editor's JPEGs of it), with what was decided about each: stars, pick, reject,
// keep, and marks for deletion (the culler's `<root>/Delete?/…` tags, or the user's own
// `<root>/Delete?`). Pure, so it can be tested; reading and writing Immich is in immich.ts.
import { isRawFilename } from '@immich-raw/inject/raw';
import type { CullInfo, RunReport } from '../immich/culler.ts';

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

/** What the culler (AI) says about a shot: its stack, and its place in it. */
export interface AiVerdict extends CullInfo {
  /** From a preview (dry run): not in Immich yet. */
  preview: boolean;
}

export interface ReviewItem {
  capture: Capture;
  tags: CaptureTags;
  /** A mark the culler suggested in a dry run (not a tag yet). */
  suggested: { reason: MarkReason; metrics: Record<string, unknown> } | null;
  /** The culler's verdict, if it stacked the shot (or would, in a preview). */
  ai?: AiVerdict | null;
}

/** The culler's verdicts as applied (its lookup, by file id), per capture. */
export function aiFromLookup(c: Capture, info: Record<string, CullInfo>): AiVerdict | null {
  const found = c.fileIds.map((id) => info[id]).find((i) => i?.role);
  return found ? { ...found, preview: false } : null;
}

/** A run's verdicts and marks by file id: the preview's (or the applied run's) stacks. */
export function fromReport(report: RunReport | null | undefined, preview: boolean): { ai: Map<string, AiVerdict>; marks: ReturnType<typeof suggestedMarks> } {
  const ai = new Map<string, AiVerdict>();
  for (const g of report?.groups ?? []) {
    for (const f of g.frames) {
      const v: AiVerdict = {
        groupId: g.id,
        frameId: f.frameId,
        role: f.role,
        reason: f.reason,
        rank: f.rank,
        groupSize: g.frames.length,
        pinned: f.pinned,
        closeCall: !!g.closeCall,
        metrics: f.metrics,
        preview,
      };
      for (const id of f.assetIds) ai.set(id, v);
    }
  }
  return { ai, marks: suggestedMarks({ groups: report?.groups ?? [], singles: report?.singles ?? [] }) };
}

/** Why the item is up for deletion: the user's mark first, then the culler's tag, then a suggestion. */
export function markOf(i: ReviewItem): MarkReason | 'user' | null {
  if (i.tags.kept) return null;
  if (i.tags.userMark) return 'user';
  return i.tags.mark ?? i.suggested?.reason ?? null;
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

/** A stack's place in the grid: its colour and the shot's place in it ("2/5"). */
export interface StackMark {
  groupId: string;
  hue: number;
  index: number;
  size: number;
}

export function stackMarks(items: readonly ReviewItem[]): Map<string, StackMark> {
  const byGroup = new Map<string, ReviewItem[]>();
  for (const i of items) if (i.ai) byGroup.set(i.ai.groupId, [...(byGroup.get(i.ai.groupId) ?? []), i]);
  const out = new Map<string, StackMark>();
  let n = 0;
  for (const [groupId, members] of byGroup) {
    if (members.length < 2) continue;
    const hue = (n++ * 137) % 360;
    const ranked = [...members].sort((a, b) => (a.ai!.rank ?? 99) - (b.ai!.rank ?? 99));
    ranked.forEach((i, k) => out.set(i.capture.id, { groupId, hue, index: k + 1, size: members.length }));
  }
  return out;
}

/**
 * Stacks collapsed: only the shot in front of each stack (the best, or a bracket's first), where
 * the stack's first shot is. Shots in no stack stay.
 */
export function collapseStacks(items: readonly ReviewItem[], marks: Map<string, StackMark>): ReviewItem[] {
  const front = new Map<string, ReviewItem>();
  for (const i of items) {
    const m = marks.get(i.capture.id);
    if (m?.index === 1) front.set(m.groupId, i);
  }
  const done = new Set<string>();
  const out: ReviewItem[] = [];
  for (const i of items) {
    const m = marks.get(i.capture.id);
    if (!m) out.push(i);
    else if (!done.has(m.groupId)) {
      done.add(m.groupId);
      out.push(front.get(m.groupId) ?? i);
    }
  }
  return out;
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

/** The culler's dry-run report as suggested marks, by file id. */
export interface ReportMarks {
  groups: { frames: { assetIds: string[]; mark?: { reason: MarkReason; metrics: Record<string, unknown> } | null }[] }[];
  singles?: { assetIds: string[]; mark?: { reason: MarkReason; metrics: Record<string, unknown> } | null }[];
}

export function suggestedMarks(report: ReportMarks): Map<string, { reason: MarkReason; metrics: Record<string, unknown> }> {
  const out = new Map<string, { reason: MarkReason; metrics: Record<string, unknown> }>();
  for (const f of [...report.groups.flatMap((g) => g.frames), ...(report.singles ?? [])]) {
    if (!f.mark || !MARK_REASONS.includes(f.mark.reason)) continue;
    for (const id of f.assetIds) out.set(id, f.mark);
  }
  return out;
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
