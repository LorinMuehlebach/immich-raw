// The cull view's reading and writing of Immich: the selected photos with the other files of their
// stacks, the tags that matter (marks, keep, rejects), and what the keys do. Trashing goes to
// Immich's trash (restorable there for 30 days by default) and can be undone here.
import { deleteAssets, getAllTags, getStack, restoreAssets, searchAssets, tagAssets, untagAssets, upsertTags, type AssetResponseDto } from '@immich/sdk';
import { mapLimit } from '../export/album-plan.ts';
import { assetsById } from '../export/album.ts';
import { cullerStatus, lookupCull, makeBest, waitForRun, type CullerStatus } from '../immich/culler.ts';
import { applyFlag, immichFlags, type FlagAction } from '../immich/shot-flags.ts';
import { aiFromLookup, buildCaptures, captureTags, reviewTags, type Capture, type ReviewFile, type ReviewItem } from './review.ts';

const IDS_PER_SEARCH = 200;

export function reviewFile(a: AssetResponseDto): ReviewFile {
  return {
    id: a.id,
    name: a.originalFileName,
    taken: Date.parse(a.fileCreatedAt) || Date.parse(a.localDateTime) || 0,
    stackId: a.stack?.id ?? null,
    rating: a.exifInfo?.rating && a.exifInfo.rating > 0 ? a.exifInfo.rating : null,
    favorite: a.isFavorite,
    camera: [a.exifInfo?.make, a.exifInfo?.model].filter(Boolean).join(' '),
  };
}

/** The culler, when it works for this user (null: the page works without the AI). */
export async function cullerFor(): Promise<CullerStatus | null> {
  const s = await cullerStatus(true).catch(() => null);
  return s?.ok ? s : null;
}

/** The selected photos and the other files of their stacks (Immich shows a stack as one photo). */
async function loadFiles(ids: string[]): Promise<AssetResponseDto[]> {
  const assets = await assetsById(ids, true);
  const seen = new Set(assets.map((a) => a.id));
  const stacks = [...new Set(assets.filter((a) => a.stack && a.stack.assetCount > 1).map((a) => a.stack!.id))];
  const members = await mapLimit(stacks, 4, (id) => getStack({ id }).catch(() => null));
  const missing = members.flatMap((s) => s?.assets ?? []).filter((a) => !a.isTrashed && !seen.has(a.id) && seen.add(a.id));
  return [...assets, ...(missing.length ? await assetsById(missing.map((a) => a.id), true) : [])];
}

/** Which of `ids` carry the tag (a search by tag, in chunks of ids). */
async function filesWithTag(ids: string[], tagId: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += IDS_PER_SEARCH) {
    const chunk = ids.slice(i, i + IDS_PER_SEARCH);
    // With `filter`, Immich 3.3.6+ rejects the old `page` field: page with `cursor`.
    let cursor: string | undefined;
    do {
      const res = await searchAssets({
        metadataSearchDto: { filter: { tagIds: { any: [tagId] }, or: chunk.map((id) => ({ id: { eq: id } })) }, size: 1000, ...(cursor ? { cursor } : {}) },
      });
      for (const a of res.assets.items) out.add(a.id);
      cursor = res.assets.nextCursor ?? undefined;
    } while (cursor);
  }
  return out;
}

export interface Loaded {
  root: string;
  items: ReviewItem[];
  culler: CullerStatus | null;
  /** How many of the selected photos were found. */
  found: number;
}

export async function loadReview(ids: string[]): Promise<Loaded> {
  const [files, culler, tags] = await Promise.all([loadFiles(ids), cullerFor(), getAllTags()]);
  const root = culler?.tagRoot ?? 'Culling';
  const t = reviewTags(root);
  const wanted = new Set([...Object.values(t.marks), t.userMark, t.keep, t.reject]);
  const relevant = tags.filter((tag) => wanted.has(tag.value) || tag.value.startsWith(`${t.reject}/`));
  const fileIds = files.map((f) => f.id);
  const tagged: Record<string, Set<string>> = {};
  for (const tag of relevant) tagged[tag.value] = await filesWithTag(fileIds, tag.id);
  // Immich's tag search includes the tags under it: `<root>/Delete?` also finds the culler's
  // `<root>/Delete?/Too dark`. The user's own mark is what is left without one of those.
  const userMarked = tagged[t.userMark];
  if (userMarked) for (const v of Object.values(t.marks)) for (const id of tagged[v] ?? []) userMarked.delete(id);
  // The same for `<root>/Rejected`: your own reject is what is left without one of the culler's.
  const ownRejects = tagged[t.reject];
  if (ownRejects) for (const [v, ids] of Object.entries(tagged)) if (v.startsWith(`${t.reject}/`)) for (const id of ids) ownRejects.delete(id);
  // The culler's stacks and verdicts, as applied.
  const info = culler ? ((await lookupCull(fileIds).catch(() => null)) ?? {}) : {};
  const items = buildCaptures(files.map(reviewFile)).map((capture) => ({ capture, tags: captureTags(capture, tagged, root), suggested: null, ai: aiFromLookup(capture, info) }));
  const selected = new Set(ids);
  return { root, items, culler, found: files.filter((f) => selected.has(f.id)).length };
}

async function tagId(value: string): Promise<string> {
  const tags = await upsertTags({ tagUpsertDto: { tags: [value] } });
  const tag = tags.find((x) => x.value === value) ?? tags.at(-1);
  if (!tag) throw new Error(`Immich made no "${value}" tag`);
  return tag.id;
}

async function untagValues(values: string[], ids: string[]): Promise<void> {
  const all = await getAllTags();
  for (const tag of all.filter((x) => values.includes(x.value))) await untagAssets({ id: tag.id, bulkIdsDto: { ids } });
}

export class ReviewActions {
  private flags;

  constructor(
    private root: string,
    private captureOf: (id: string) => Capture | undefined,
  ) {
    this.flags = { ...immichFlags(() => this.root), files: async (id: string) => this.captureOf(id)?.fileIds ?? [id] };
  }

  /** Stars (0 takes them off), pick, reject or neither, on whole captures (as the filmstrip's keys). */
  async flag(captures: Capture[], action: FlagAction): Promise<void> {
    const byId = new Map(captures.map((c) => [c.id, c]));
    await applyFlag(
      captures.map((c) => c.id),
      action,
      (id) => ({ rating: byId.get(id)?.rating ?? null, favorite: !!byId.get(id)?.favorite, rejected: false, edited: false, draft: false }),
      this.flags,
    );
  }

  /** Keep: the culler never marks it again; its marks go. */
  async keep(captures: Capture[], on: boolean): Promise<void> {
    const ids = captures.flatMap((c) => c.fileIds);
    const t = reviewTags(this.root);
    if (on) {
      await tagAssets({ id: await tagId(t.keep), bulkIdsDto: { ids } });
      await untagValues([t.userMark, ...Object.values(t.marks)], ids);
    } else await untagValues([t.keep], ids);
  }

  /** The user's own mark for deletion. Taking a mark off also takes the culler's off (it then never comes back). */
  async mark(captures: Capture[], on: boolean): Promise<void> {
    const ids = captures.flatMap((c) => c.fileIds);
    const t = reviewTags(this.root);
    if (on) {
      await tagAssets({ id: await tagId(t.userMark), bulkIdsDto: { ids } });
      await untagValues([t.keep], ids);
    } else await untagValues([t.userMark, ...Object.values(t.marks)], ids);
  }

  /** Moves every file of the captures to Immich's trash. */
  async trash(captures: Capture[]): Promise<string[]> {
    const ids = captures.flatMap((c) => c.fileIds);
    if (ids.length) await deleteAssets({ assetBulkDeleteDto: { ids } });
    return ids;
  }

  async restore(ids: string[]): Promise<void> {
    if (ids.length) await restoreAssets({ bulkIdsDto: { ids } });
  }
}

/** Puts this shot in front of its stack (the culler keeps the choice); resolves when done. */
export async function makeBestOf(groupId: string, c: Capture): Promise<void> {
  const run = await waitForRun(await makeBest(groupId, c.showId));
  if (run.status !== 'done') throw new Error(run.error ?? 'The culler could not change the stack.');
}
