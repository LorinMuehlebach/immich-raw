// Client for the culler service (services/culler), served next to Immich at /immich-raw/culler/.
// The service is optional: when it isn't installed the proxy answers 404 or 502 with an HTML
// page, every call here returns null, and the editor hides its controls.
import { authHeaders } from './api.ts';
import { STANDALONE } from '../standalone/mode.ts';

const BASE = `${import.meta.env.BASE_URL}culler/api/v1`;
const ABSENT = new Set([404, 502, 503, 504]);

/** 'bracket': a shot of an exposure bracket, kept whole (none of it rejected). */
export type CullRole = 'best' | 'runner-up' | 'rejected' | 'bracket';
/** 'uninteresting': set aside by auto select (the aesthetic score), not by a check. */
export type CullReason = 'lighting' | 'blur' | 'eyes' | 'uninteresting';

export interface CullMetrics {
  evVsBest?: number;
  clipHiPct?: number;
  clipLoPct?: number;
  lighting?: number;
  sharpPct?: number | null;
  faces?: number;
  closed?: number;
  /** How open the eyes are, in %: the faces' average, and the least open face. */
  eyesOpen?: number;
  eyesLeast?: number;
  /** What the exposure was judged on first: the faces, the people, or only the whole photo. */
  judgedOn?: 'faces' | 'people' | 'photo';
  /** Brightness of those faces or people vs their ideal, in stops, and their own clipping. */
  subjectEv?: number;
  subjectClipHiPct?: number;
  subjectClipLoPct?: number;
  /** People found (also without a visible face). */
  people?: number;
  /** Smiling faces, of the faces whose smile could be read. */
  smiling?: number;
  smileFaces?: number;
  /** Faces with their eyes closed while laughing: they don't reject the shot (not counted in
   * `closed`, nor in `eyesLeast`). */
  laughing?: number;
  /** The faces the culler looked at, left to right, for the close-ups. */
  faceList?: CullFace[];
  /** The photo `faceList` was measured on (Immich's preview of this asset). */
  facesOn?: string;
  /** What sharpness was measured on: the eyes, the largest animal, or the sharpest areas. */
  sharpOn?: 'faces' | 'subject' | 'photo';
  /** The animal sharpness was measured on, as the detector names it ("bird", "dog"). */
  subjectLabel?: string;
  /** An exposure bracket: the camera settings' step from the shot in front, in stops. */
  bracketEv?: number;
  /** TOPIQ's aesthetic score (1-10, the AVA rating it expects), only for shots that passed every
   * check, and how far it is from the best shot's. */
  aesthetic?: number;
  aestheticVsBest?: number;
}

/** One face the culler looked at. Positions are shares (0-1) of the photo it was measured on. */
export interface CullFace {
  /** x, y, width, height. */
  box: [number, number, number, number];
  /** Between the eyes. */
  eyes?: [number, number];
  /** 'unknown': turned away too far to judge the eyes. */
  state: 'open' | 'closed' | 'unknown';
  /** How open the eyes are, in %. */
  open?: number;
  /** The smile, in % (a face counts as smiling from 40). */
  smile?: number;
  /** Eyes closed while laughing: not a blink. */
  laughing?: boolean;
}

/** What the service last decided for one photo. */
export interface CullInfo {
  /** The culler's stack; null for a photo in no stack that auto select set aside. */
  groupId: string | null;
  frameId: string;
  role: CullRole | null;
  reason: CullReason | null;
  rank: number | null;
  groupSize: number | null;
  pinned: boolean;
  /** The best and the next shot of its stack nearly tied: worth a look. */
  closeCall?: boolean;
  /** The best's lead over the next shot on the culler's 0-1 mix, in a close call or not. */
  margin?: number | null;
  metrics: CullMetrics;
  runId?: string | null;
}

export type RunScope = { kind: 'day'; date: string } | { kind: 'album'; id: string } | { kind: 'assets'; ids: string[] };

export interface RunCounts {
  photos: number;
  frames: number;
  groups: number;
  runnerUps: number;
  /** By reason; older culler versions leave out 'uninteresting'. */
  rejected: Partial<Record<CullReason, number>>;
  released: number;
  pending: number;
  excluded: number;
  /** Of the excluded: shots whose stack the user took apart in Immich (a run with force includes them). */
  takenApart?: number;
  /** Of the stacks: exposure brackets, and close calls. */
  brackets?: number;
  closeCalls?: number;
  /** Photos marked for deletion, by reason. */
  marked?: Partial<Record<'dark' | 'bright' | 'unsharp', number>>;
  changes: number;
  errors?: number;
}

/** One shot of a stack in a run's report. */
export interface ReportFrame {
  frameId: string;
  name: string;
  /** Every file of the shot (RAW, camera JPEG, edits). */
  assetIds: string[];
  /** The file Immich shows for it: the newest edit, else the camera JPEG, else the RAW. */
  faceId: string;
  taken: string | null;
  role: CullRole;
  reason: CullReason | null;
  rank: number;
  pinned: boolean;
  metrics: CullMetrics;
  /** The user added it to this stack. */
  joined?: boolean;
  /** Marked for deletion on its own (too dark, too bright, unsharp); see docs/culler.md. */
  mark?: ReportMark | null;
}

/** A mark for deletion in a run's report. */
export interface ReportMark {
  reason: 'dark' | 'bright' | 'unsharp';
  metrics: Record<string, unknown>;
}

/** A shot of the run's photos that is in no stack. */
export interface ReportSingle {
  frameId: string;
  name: string;
  assetIds: string[];
  faceId: string;
  taken: string | null;
  /** Why the culler leaves it alone (taken out of a stack before), or null. */
  leftAlone: string | null;
  /** Immich hasn't made its preview yet. */
  pending: boolean;
  mark?: ReportMark | null;
  /** Set aside by auto select ('rejected', 'uninteresting'), with its aesthetic score. */
  role?: 'rejected';
  reason?: 'uninteresting';
  metrics?: CullMetrics;
}

/** The user's own changes to the stacks: shots taken out of their stack, shots added to one (by the
 * frame ids of the stack it joins). The culler remembers them for later runs. */
export interface RunEdits {
  remove: string[];
  join: Record<string, string[]>;
}

/** A stack the run made (or, in a preview, would make). */
export interface ReportGroup {
  id: string;
  primaryId: string | null;
  /** 'bracket': an exposure bracket, kept whole. */
  kind?: 'burst' | 'bracket';
  /** The best and the next shot nearly tied. */
  closeCall?: boolean;
  /** The best's lead over the next shot (0-1 mix); left out by older culler versions. */
  margin?: number | null;
  frames: ReportFrame[];
}

export interface RunReport {
  counts?: Partial<RunCounts>;
  groups?: ReportGroup[];
  singles?: ReportSingle[];
  /** Edits the run couldn't follow, and why. */
  edits?: { ignored: { frameId: string; edit: 'remove' | 'join'; why: string }[] };
  errors?: string[];
  notes?: string[];
  /** Photos whose cached measurements a run with `forget` dropped. */
  forgotten?: number;
}

export interface CullRun {
  id: string;
  origin: string;
  scope: Record<string, unknown>;
  dryRun: boolean;
  /** Also stacks the shots whose stack the user took apart. */
  force?: boolean;
  edits?: RunEdits | null;
  /** stopped: asked to stop (Stop), or its page was closed while it was watched. */
  status: 'queued' | 'running' | 'done' | 'failed' | 'stopped';
  phase: string | null;
  done: number;
  total: number;
  summary: (Partial<RunCounts> & { notes?: string[] }) | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  undoneAt: string | null;
  sourceRun: string | null;
  /** Only when asked for one run (getRun), not in the list. */
  report?: RunReport | null;
  /** While it runs (getRun with `since`): the photos measured or scored since then. */
  partial?: { items: PartialItem[]; next: number };
}

/** One photo's own results, as soon as the run has them: once measured (its metrics, and its mark
 * for deletion or null), and again once TOPIQ scored it (`metrics.aesthetic` only, no `mark`). */
export interface PartialPhoto {
  frameId: string;
  assetIds: string[];
  metrics: CullMetrics;
  mark?: { reason: 'dark' | 'bright' | 'unsharp'; metrics: Record<string, unknown> } | null;
}

/** A chain of shots (no stack reaches past it) once all of it is measured and scored: its stacks,
 * ranked, as the report will have them (`groups`, with provisional ids), and every shot of it
 * (`chain`; the ones in no group are in no stack). */
export interface PartialChain {
  chain: { frameId: string; assetIds: string[] }[];
  groups: ReportGroup[];
}

/** What a run hands out while it runs; only a glimpse: the report has the final word. */
export type PartialItem = PartialPhoto | PartialChain;
export const isPartialChain = (p: PartialItem): p is PartialChain => 'chain' in p;

export interface CullerStatus {
  ok: boolean;
  tagRoot: string;
  eyes: boolean | null;
  /** The people model is there (null until the service's first run). */
  people?: boolean | null;
  /** The aesthetic model is there (null until the first run; left out by culler versions without it). */
  aesthetic?: boolean | null;
  owner?: string | null;
  watcher?: { enabled: boolean; autoApply: boolean };
}

export class CullerError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
let fetchImpl: FetchLike = (input, init) => fetch(input, init);

/** Tests swap in a fake fetch. */
export function setCullerFetch(f: FetchLike): void {
  fetchImpl = f;
  status = null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T | null> {
  const headers: Record<string, string> = { Accept: 'application/json', ...authHeaders() };
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-Raw-Editor'] = '1';
  }
  let res: Response;
  try {
    res = await fetchImpl(`${BASE}${path}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return null; // network error: treat like a missing service
  }
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
  if (!res.ok) {
    if (ABSENT.has(res.status) && !isJson) return null;
    const message = isJson ? (((await res.json()) as { message?: string }).message ?? res.statusText) : res.statusText;
    throw new CullerError(res.status, message);
  }
  return isJson ? ((await res.json()) as T) : null;
}

let status: Promise<CullerStatus | null> | null = null;

/** The service's state for the logged-in user, or null when it isn't installed (cached). */
export function cullerStatus(refresh = false): Promise<CullerStatus | null> {
  // The culler works on Immich's photos: none in the standalone editor.
  if (STANDALONE) return Promise.resolve(null);
  if (!status || refresh) {
    status = call<CullerStatus>('GET', '/me').catch((e) => {
      console.warn('Culler: not available', e);
      return null;
    });
  }
  return status;
}

/** A mark for deletion as the culler keeps it (its lookup), by file id. */
export interface CullMark {
  reason: 'dark' | 'bright' | 'unsharp';
  metrics: Record<string, unknown>;
  frameId: string;
}

/** The culler's verdicts of these files (those in a stack it made) and its marks for deletion. */
export async function lookupCullAll(ids: string[]): Promise<{ items: Record<string, CullInfo>; marks: Record<string, CullMark> } | null> {
  const out = { items: {} as Record<string, CullInfo>, marks: {} as Record<string, CullMark> };
  for (let i = 0; i < ids.length; i += 2000) {
    const res = await call<{ items: Record<string, CullInfo>; marks?: Record<string, CullMark> }>('POST', '/assets/lookup', { ids: ids.slice(i, i + 2000) });
    if (!res) return null;
    Object.assign(out.items, res.items);
    Object.assign(out.marks, res.marks ?? {});
  }
  return out;
}

export async function lookupCull(ids: string[]): Promise<Record<string, CullInfo> | null> {
  if (!ids.length) return {};
  return (await lookupCullAll(ids))?.items ?? null;
}

const runId = (r: { runId: string } | null): string => {
  if (!r) throw new CullerError(502, 'the culler service is not reachable');
  return r.runId;
};

/** What a run started from the editor takes into account (the Auto-stack panel's checkboxes). */
export interface CullOptions {
  /** The exposure of the faces, or else of the people, counts most. */
  peopleFirst: boolean;
  /** Also find people without a visible face. */
  people: boolean;
  /** Among the good shots, the one with the most smiles is the best. */
  smiles: boolean;
  /** Set aside shots with closed eyes. */
  eyes: boolean;
  /** Measure the exposure of RAW files on Immich's preview: no RAW download, but less exact. */
  previewExposure: boolean;
  /** Keep exposure brackets together in a stack of their own. */
  brackets: boolean;
  /** One stack per moment (a new pose after a pause), instead of one per scene. */
  moments: boolean;
  /** TOPIQ's aesthetic score helps pick the best among the good shots (slow on a small server). */
  aesthetic: boolean;
  /** Auto select: set aside the stacks (judged by their best) and single photos the aesthetic model scores low. */
  autoSelect: boolean;
  /** Auto select's bar: below this aesthetic score (1-10) a photo is set aside. */
  minAesthetic: number;
  /** How alike two shots must look (CLIP, 0-1) to go in one stack: the service's link_similarity. */
  similarity: number;
}

/** The similarity slider's range: below 0.80 different scenes start to stack, above 0.98 hardly anything does. */
export const SIMILARITY_RANGE = { min: 0.8, max: 0.98, step: 0.01 } as const;

/** Auto select's bar: AVA scores of real photos mostly lie between 4 and 6. */
export const AESTHETIC_RANGE = { min: 3, max: 6.5, step: 0.1 } as const;

export const DEFAULT_CULL_OPTIONS: CullOptions = {
  peopleFirst: true,
  previewExposure: false,
  people: true,
  smiles: true,
  eyes: true,
  brackets: true,
  moments: true,
  similarity: 0.92,
  aesthetic: true,
  autoSelect: false,
  minAesthetic: 4.5,
};

/** The options that are on/off choices. */
export type CullFlag = { [K in keyof CullOptions]: CullOptions[K] extends boolean ? K : never }[keyof CullOptions];

/** Stored or partial options, with the defaults for anything missing or of the wrong type. */
export function parseCullOptions(value: unknown): CullOptions {
  const o = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const flag = (k: CullFlag) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_CULL_OPTIONS[k]);
  const num = (k: 'similarity' | 'minAesthetic', range: { min: number; max: number }, digits: number) => {
    const v = typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : DEFAULT_CULL_OPTIONS[k];
    const f = 10 ** digits;
    return Math.round(Math.min(range.max, Math.max(range.min, v)) * f) / f;
  };
  return {
    peopleFirst: flag('peopleFirst'),
    previewExposure: flag('previewExposure'),
    people: flag('people'),
    smiles: flag('smiles'),
    eyes: flag('eyes'),
    brackets: flag('brackets'),
    moments: flag('moments'),
    similarity: num('similarity', SIMILARITY_RANGE, 2),
    aesthetic: flag('aesthetic'),
    autoSelect: flag('autoSelect'),
    minAesthetic: num('minAesthetic', AESTHETIC_RANGE, 1),
  };
}

const OPTIONS_KEY = 'raw-editor.cull.options';

/** The choices last made in this browser (the Auto-stack panel and page share them). */
export function loadCullOptions(): CullOptions {
  try {
    return parseCullOptions(JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? 'null'));
  } catch {
    return parseCullOptions(null);
  }
}

export function saveCullOptions(o: CullOptions): void {
  try {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(o));
  } catch {
    // storage blocked: the choice holds while the page is open
  }
}

/** The service's settings sections, as a run's `options` and a suggestion's carry them. */
export type RunSettings = Record<string, Record<string, boolean | number | string | string[]>>;

/** The service's `options` (its settings sections) for these choices. */
export function runOptions(o: CullOptions): RunSettings {
  const out: RunSettings = {
    lighting: { people_first: o.peopleFirst, raw_source: o.previewExposure ? 'preview' : 'file' },
    people: { enabled: o.people },
    smiles: { enabled: o.smiles },
    eyes: { enabled: o.eyes },
    brackets: { enabled: o.brackets },
  };
  out.grouping = { link_similarity: o.similarity };
  if (!o.moments) out.grouping.moment_similarity = 0; // on: the service's own threshold
  // Only when it differs from the service's default: a culler without the aesthetic section (older
  // than auto select) refuses it. Auto select needs the score.
  if (!o.aesthetic) out.aesthetic = { enabled: false };
  else if (o.autoSelect) out.aesthetic = { select: true, min_score: o.minAesthetic };
  return out;
}

/** `extra` on top of `base`, section by section. */
export function mergeSettings(base: RunSettings, extra: RunSettings | undefined): RunSettings {
  const out: RunSettings = { ...base };
  for (const [section, values] of Object.entries(extra ?? {})) out[section] = { ...(out[section] ?? {}), ...values };
  return out;
}

export interface RunExtras {
  options?: CullOptions;
  /** Settings on top of the options' (a suggestion to preview). */
  settings?: RunSettings;
  /** Also stack the shots whose stack the user took apart (a preview forgets nothing). */
  force?: boolean;
  edits?: RunEdits;
  /** Take every stack and verdict of the culler on these photos apart (marks for deletion stay). */
  release?: boolean;
  /** With release: also forget what the culler measured of them, so the next run measures again. */
  forget?: boolean;
  /** The page keeps asking about the run (watchRun); the culler stops it 30 s after the page is gone. */
  watched?: boolean;
}

export async function startRun(scope: RunScope, dryRun: boolean, { options, settings, force, edits, release, forget, watched }: RunExtras = {}): Promise<string> {
  const body: Record<string, unknown> = { scope, dryRun };
  if (release) body.release = true;
  if (watched) body.watched = true;
  if (forget) body.forget = true;
  if (options || settings) body.options = mergeSettings(options ? runOptions(options) : {}, settings);
  if (force) body.force = true;
  if (edits && (edits.remove.length || Object.keys(edits.join).length)) body.edits = edits;
  return runId(await call('POST', '/runs', body));
}
export const applyRun = async (id: string): Promise<string> => runId(await call('POST', `/runs/${encodeURIComponent(id)}/apply`));
export const undoRun = async (id: string): Promise<string> => runId(await call('POST', `/runs/${encodeURIComponent(id)}/undo`));
/** Stops a queued or running run (not while it saves to Immich); waitForRun then ends with status stopped. */
export const stopRun = async (id: string): Promise<void> => {
  await call('POST', `/runs/${encodeURIComponent(id)}/stop`);
};

/** How often the page tells the culler it still watches a run (the culler gives up after 30 s). */
const WATCH_MS = 10_000;

/**
 * Keeps telling the culler this page watches the run (started with `watched`), from a worker:
 * a background tab's own timers may fire only once a minute. Returns the function that ends it.
 */
export function watchRun(id: string): () => void {
  let worker: Worker | null = null;
  try {
    const url = new URL(`${BASE}/runs/${encodeURIComponent(id)}`, location.href).href;
    const headers = { Accept: 'application/json', ...authHeaders() };
    worker = new Worker(new URL('./run-watch.worker.ts', import.meta.url), { type: 'module' });
    worker.postMessage({ url, headers, everyMs: WATCH_MS });
  } catch {
    worker = null; // no workers: waitForRun's polling still counts while the tab is in front
  }
  return () => worker?.terminate();
}
export const makeBest = async (groupId: string, assetId: string): Promise<string> =>
  runId(await call('POST', `/groups/${encodeURIComponent(groupId)}/best`, { assetId }));
/** Sorts the group again, e.g. after photos of it were trashed (a group of one is taken apart). */
export const recullGroup = async (groupId: string): Promise<string> => runId(await call('POST', `/groups/${encodeURIComponent(groupId)}/recull`));

/** A setting change that would have agreed with the user's picks (services/culler/src/culler/suggest.py). */
export interface PickSuggestion {
  section: string;
  changes: { key: string; from: number; to: number }[];
  /** How many of the user's picks it would have followed, of how many of that kind. */
  fixes: number;
  of: number;
  why: string;
  /** The run options to preview it with. */
  options: RunSettings;
  /** The culler.toml lines to keep it. */
  toml: string;
}

/** How often the user chose another best than the culler, and why. */
export interface PicksSummary {
  stacks: number;
  overruled: number;
  bySource: { you: number; favourite: number };
  byReason: { lighting: number; blur: number; eyes: number; 'runner-up': number };
  minPicks: number;
  suggestions: PickSuggestion[];
}

export async function getPicks(): Promise<PicksSummary | null> {
  return call<PicksSummary>('GET', '/picks');
}

export async function getRun(id: string, since?: number): Promise<CullRun | null> {
  return call<CullRun>('GET', `/runs/${encodeURIComponent(id)}${since === undefined ? '' : `?since=${since}`}`);
}

export async function listRuns(limit = 20): Promise<CullRun[]> {
  return (await call<{ runs: CullRun[] }>('GET', `/runs?limit=${limit}`))?.runs ?? [];
}

/** The newest applied run that changed something and can still be undone. */
export async function lastUndoableRun(): Promise<CullRun | null> {
  const runs = await listRuns(50);
  return runs.find((r) => !r.dryRun && r.status === 'done' && !r.undoneAt && r.origin !== 'undo' && (r.summary?.changes ?? 0) > 0) ?? null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls until the run has finished; reports progress on the way, each time with the photos
 * measured since the last time (`run.partial.items`). */
export async function waitForRun(id: string, onProgress?: (run: CullRun) => void, signal?: AbortSignal, intervalMs = 1000): Promise<CullRun> {
  let since = 0;
  for (;;) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const run = await getRun(id, onProgress ? since : undefined);
    if (!run) throw new CullerError(502, 'the culler service is not reachable');
    if (run.partial) since = run.partial.next;
    onProgress?.(run);
    if (run.status === 'done' || run.status === 'failed' || run.status === 'stopped') return run;
    await sleep(intervalMs);
  }
}
