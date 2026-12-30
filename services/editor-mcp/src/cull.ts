// Culling for agents: the culler service (services/culler) for Auto cull, its preview, saving and
// undoing it, and changes to its stacks; Immich directly for the decisions the cull view makes
// itself (stars, pick, reject, keep, marks for deletion, trash), with the same tags.
import type { AssetResponseDto } from '@immich/sdk';
import { applyFlag, rejectTagIds, rejectTagValue, shotFileIds, type FlagAction, type FlagDeps } from '../../../apps/editor/src/lib/immich/shot-flags.ts';
import type { PhotoFacts } from '../../../apps/editor/src/lib/immich/strip-view.ts';
import { credentialHeaders, type Caller, type Immich } from './immich.ts';

export class CullerMissing extends Error {}

export type RunScope = { kind: 'day'; date: string } | { kind: 'album'; id: string } | { kind: 'assets'; ids: string[] };

/** The culler's settings sections, as a run's `options` carries them (culler.toml). */
export type RunSettings = Record<string, Record<string, boolean | number | string | string[]>>;

/** The cull view's ⚙ choices that agents are likely to want, as the culler's settings. */
export interface CullChoices {
  /** How alike two shots must be to share a stack (0.92 in the cull view; higher: only near-identical). */
  similarity?: number;
  /** Use the aesthetic model (TOPIQ) to help pick the best. */
  aesthetic?: boolean;
  /** Set aside photos the aesthetic model scores below minAesthetic. */
  autoSelect?: boolean;
  minAesthetic?: number;
  eyes?: boolean;
  smiles?: boolean;
  people?: boolean;
  brackets?: boolean;
}

/** As runOptions() in apps/editor/src/lib/immich/culler.ts, for the choices given; `extra` on top. */
export function cullSettings(c: CullChoices, extra: RunSettings = {}): RunSettings {
  const out: RunSettings = {};
  const put = (section: string, values: Record<string, boolean | number>) => (out[section] = { ...(out[section] ?? {}), ...values });
  if (c.similarity !== undefined) put('grouping', { link_similarity: Math.min(0.99, Math.max(0.5, c.similarity)) });
  for (const k of ['eyes', 'smiles', 'people', 'brackets'] as const) if (c[k] !== undefined) put(k, { enabled: c[k]! });
  if (c.aesthetic === false) put('aesthetic', { enabled: false });
  else if (c.autoSelect) put('aesthetic', { select: true, ...(c.minAesthetic !== undefined ? { min_score: c.minAesthetic } : {}) });
  for (const [section, values] of Object.entries(extra)) out[section] = { ...(out[section] ?? {}), ...values };
  return out;
}

interface CullRun {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'stopped';
  dryRun: boolean;
  phase: string | null;
  done: number;
  total: number;
  summary: Record<string, unknown> | null;
  error: string | null;
  undoneAt: string | null;
  report?: Record<string, unknown> | null;
  [k: string]: unknown;
}

export class Culler {
  private readonly base: string;
  private readonly caller: Pick<Caller, 'key' | 'header'>;

  constructor(base: string, caller: Pick<Caller, 'key' | 'header'>) {
    this.base = base;
    this.caller = caller;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: {
          ...credentialHeaders(this.caller.key, this.caller.header),
          // The culler's changes need this header (it stops other sites' forms).
          'x-raw-editor': '1',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new CullerMissing(`The culler isn't reachable at ${this.base} (${e instanceof Error ? e.message : String(e)}). Auto cull needs it: docs/culler.md.`);
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    // Without the culler, Immich answers its path with its own web app (HTML, 200).
    if (res.ok && text && json === null) throw new CullerMissing(`The culler isn't installed (${this.base} is not the culler). Auto cull needs it: docs/culler.md.`);
    if (!res.ok) {
      if (json === null && [404, 502, 503, 504].includes(res.status))
        throw new CullerMissing(`The culler isn't installed or isn't running (${this.base} answered ${res.status}). Auto cull needs it: docs/culler.md.`);
      const msg = (json as { message?: string } | null)?.message ?? `HTTP ${res.status}`;
      throw new Error(`The culler: ${msg}`);
    }
    return json as T;
  }

  status = () => this.call<Record<string, unknown>>('GET', '/me');
  startRun = async (body: Record<string, unknown>) => (await this.call<{ runId: string }>('POST', '/runs', body)).runId;
  run = (id: string) => this.call<CullRun>('GET', `/runs/${encodeURIComponent(id)}`);
  runs = (limit: number) => this.call<{ runs: CullRun[] }>('GET', `/runs?limit=${limit}`);
  apply = async (id: string) => (await this.call<{ runId: string }>('POST', `/runs/${encodeURIComponent(id)}/apply`)).runId;
  undo = async (id: string) => (await this.call<{ runId: string }>('POST', `/runs/${encodeURIComponent(id)}/undo`)).runId;
  lookup = (ids: string[]) => this.call<{ items: Record<string, unknown>; marks: Record<string, unknown> }>('POST', '/assets/lookup', { ids });
  makeBest = async (groupId: string, assetId: string) => (await this.call<{ runId: string }>('POST', `/groups/${encodeURIComponent(groupId)}/best`, { assetId })).runId;
  recull = async (groupId: string) => (await this.call<{ runId: string }>('POST', `/groups/${encodeURIComponent(groupId)}/recull`)).runId;
  picks = () => this.call<Record<string, unknown>>('GET', '/picks');

  /** Waits for a run; a run still going after `timeoutMs` comes back as it is (status running). */
  async wait(id: string, timeoutMs: number): Promise<CullRun> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const run = await this.run(id);
      if (run.status === 'done' || run.status === 'failed' || run.status === 'stopped' || Date.now() >= until) return run;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

const METRIC_KEYS = [
  'sharpPct',
  'sharpOn',
  'evVsBest',
  'clipHiPct',
  'clipLoPct',
  'eyesOpen',
  'closed',
  'laughing',
  'faces',
  'smiling',
  'aesthetic',
  'aestheticVsBest',
  'bracketEv',
  'judgedOn',
  'subjectEv',
];

function pickMetrics(m: unknown): Record<string, unknown> | undefined {
  if (!m || typeof m !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const k of METRIC_KEYS) if ((m as Record<string, unknown>)[k] !== undefined && (m as Record<string, unknown>)[k] !== null) out[k] = (m as Record<string, unknown>)[k];
  return Object.keys(out).length ? out : undefined;
}

type Obj = Record<string, unknown>;
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);

/** A run for an agent: its stacks with each shot's verdict and the measurements behind it. */
export function compactRun(run: CullRun, maxGroups = 200) {
  const report = (run.report ?? {}) as Obj;
  const groups = arr(report.groups);
  const singles = arr(report.singles);
  return {
    runId: run.id,
    status: run.status,
    preview: run.dryRun,
    progress: run.status === 'running' || run.status === 'queued' ? { phase: run.phase, done: run.done, total: run.total } : undefined,
    error: run.error ?? undefined,
    undone: run.undoneAt ?? undefined,
    counts: report.counts ?? run.summary ?? undefined,
    stacks: groups.slice(0, maxGroups).map((g) => ({
      groupId: g.id,
      kind: g.kind ?? 'burst',
      closeCall: g.closeCall || undefined,
      margin: g.margin ?? undefined,
      shots: arr(g.frames).map((f) => ({
        frameId: f.frameId,
        name: f.name,
        assetIds: f.assetIds,
        showId: f.faceId,
        role: f.role,
        reason: f.reason ?? undefined,
        rank: f.rank,
        pinned: f.pinned || undefined,
        mark: (f.mark as Obj | null)?.reason ?? undefined,
        metrics: pickMetrics(f.metrics),
      })),
    })),
    moreStacks: groups.length > maxGroups ? groups.length - maxGroups : undefined,
    singles: singles.slice(0, maxGroups * 2).map((s) => ({
      frameId: s.frameId,
      name: s.name,
      assetIds: s.assetIds,
      leftAlone: s.leftAlone ?? undefined,
      setAside: s.role === 'rejected' ? (s.reason ?? 'rejected') : undefined,
      mark: (s.mark as Obj | null)?.reason ?? undefined,
      metrics: pickMetrics(s.metrics),
    })),
    moreSingles: singles.length > maxGroups * 2 ? singles.length - maxGroups * 2 : undefined,
    editsIgnored: arr((report.edits as Obj | undefined)?.ignored).length ? (report.edits as Obj).ignored : undefined,
    notes: report.notes ?? undefined,
    errors: arr(report.errors).length ? report.errors : undefined,
  };
}

/** The cull view's tags under the culler's tag root (reviewTags in apps/editor/src/lib/review/review.ts). */
export function cullTags(root: string) {
  return {
    marks: { dark: `${root}/Delete?/Too dark`, bright: `${root}/Delete?/Too bright`, unsharp: `${root}/Delete?/Unsharp` },
    userMark: `${root}/Delete?`,
    keep: `${root}/Keep`,
    reject: `${root}/Rejected`,
  };
}

/** Decisions on whole shots (a RAW, its camera JPEG and the editor's JPEGs), as the cull view makes them. */
export class CullDecisions {
  private readonly immich: Immich;
  private readonly root: string;

  constructor(immich: Immich, root: string) {
    this.immich = immich;
    this.root = root;
  }

  /** Every file of the shot each asset belongs to. */
  async shotFiles(assetIds: string[]): Promise<{ files: string[]; assets: Map<string, AssetResponseDto> }> {
    const assets = new Map<string, AssetResponseDto>();
    const files = new Set<string>();
    for (const id of assetIds) {
      const a = await this.immich.asset(id);
      assets.set(id, a);
      if (!a.stack) {
        files.add(a.id);
        continue;
      }
      const stack = await this.immich.stack(a.stack.id);
      for (const f of shotFileIds(a, stack.assets)) files.add(f);
    }
    return { files: [...files], assets };
  }

  private async tagId(value: string): Promise<string> {
    const tags = await this.immich.upsertTags([value]);
    const tag = tags.find((t) => t.value === value) ?? tags.at(-1);
    if (!tag) throw new Error(`Immich made no "${value}" tag`);
    return tag.id;
  }

  private async untagValues(values: string[], ids: string[]): Promise<void> {
    const all = await this.immich.tags();
    for (const t of all) if (values.includes(t.value)) await this.immich.untag(t.id, ids);
  }

  /** Stars (rate), pick (favourite), reject, or clear, on whole shots. */
  async flag(assetIds: string[], action: FlagAction): Promise<void> {
    const { assets } = await this.shotFiles(assetIds);
    const deps: FlagDeps = {
      files: async (id) => (await this.shotFiles([id])).files,
      update: (ids, patch) => this.immich.updateAssets(ids, patch),
      rejectTag: () => this.tagId(rejectTagValue(this.root)),
      rejectTags: async () => rejectTagIds(this.root, await this.immich.tags()),
      tag: async (tagId, ids) => void (await this.immich.tag(tagId, ids)),
      untag: async (tagId, ids) => void (await this.immich.untag(tagId, ids)),
    };
    const facts = (id: string): PhotoFacts => ({ rating: assets.get(id)?.exifInfo?.rating ?? null, favorite: false, rejected: false, edited: null, draft: false });
    await applyFlag(assetIds, action, facts, deps);
  }

  /** Keep: never marked for deletion (its marks go). */
  async keep(assetIds: string[], on: boolean): Promise<string[]> {
    const { files } = await this.shotFiles(assetIds);
    const t = cullTags(this.root);
    if (on) {
      await this.immich.tag(await this.tagId(t.keep), files);
      await this.untagValues([t.userMark, ...Object.values(t.marks)], files);
    } else await this.untagValues([t.keep], files);
    return files;
  }

  /** Your own mark for deletion; off also takes the culler's marks off for good. */
  async mark(assetIds: string[], on: boolean): Promise<string[]> {
    const { files } = await this.shotFiles(assetIds);
    const t = cullTags(this.root);
    if (on) {
      await this.immich.tag(await this.tagId(t.userMark), files);
      await this.untagValues([t.keep], files);
    } else await this.untagValues([t.userMark, ...Object.values(t.marks)], files);
    return files;
  }

  /** Every file of the shots to Immich's trash (restorable). */
  async trash(assetIds: string[]): Promise<string[]> {
    const { files } = await this.shotFiles(assetIds);
    if (files.length) await this.immich.trash(files);
    return files;
  }
}
