// The undo history kept with a saved edit, so a later visit can step back past "Open (saved
// edit)", to the photo as it was before it was edited (Lightroom keeps it in its catalog).
// Stored on the RAW under `raw-editor.steps` (a virtual copy's under `raw-editor.steps.<copy
// id>`, next to its snapshots), written on Save.
//
// A step is stored as the change from the step before (a patch of the edit's JSON), and the list
// is gzipped: 500 whole steps of a few kB each would be MBs, and the filmstrip lists every photo's
// metadata. Past MAX_BYTES the oldest steps after the first one go; the first is the photo as it
// was opened before its first edit, and stays.
import { RECIPE_VERSION, canonicalJson, normalizeRecipe } from '@immich-raw/recipe';
import { editableJson, type HistoryEntries } from './history.ts';

export const STEPS_KEY = 'raw-editor.steps';

/** Where an edit's undo history is stored: the original edit's key, or its virtual copy's. */
export const stepsKeyFor = (copyId: string | null): string => (copyId ? `${STEPS_KEY}.${copyId}` : STEPS_KEY);

/** Largest stored value (base64 of the gzip), in bytes. */
export const MAX_BYTES = 128 * 1024;

export interface StoredSteps {
  schema: 1;
  /** The recipe version the steps were written in: older ones are migrated when read. */
  version: number;
  /** The step the saved edit is at; later ones were undone before saving (redo). */
  index: number;
  count: number;
  /** gzip, base64, of JSON [{ l: label, t: time, d: Patch from the step before }]. */
  gz: string;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

/** s: the new value; o: changed keys (r: removed ones); a: the new length, i: changed items. */
export type Patch = { s: Json } | { o: Record<string, Patch>; r?: string[] } | { a: number; i: Record<string, Patch> };

const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What turns `a` into `b`, or null when they are the same. */
export function diffJson(a: Json | undefined, b: Json): Patch | null {
  if (isObject(a) && isObject(b)) {
    const o: Record<string, Patch> = {};
    for (const k of Object.keys(b)) {
      const d = diffJson(a[k], b[k]!);
      if (d) o[k] = d;
    }
    const r = Object.keys(a).filter((k) => !(k in b));
    if (!Object.keys(o).length && !r.length) return null;
    return r.length ? { o, r } : { o };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const i: Record<string, Patch> = {};
    b.forEach((v, n) => {
      const d = diffJson(a[n], v);
      if (d) i[n] = d;
    });
    const changed = Object.keys(i).length;
    if (!changed && a.length === b.length) return null;
    const p = { a: b.length, i };
    // Items added at the end, or one changed: the patch is the smaller. An item taken out of the
    // middle shifts the rest: then the whole list may be.
    if (changed <= Math.max(0, b.length - a.length) + 1) return p;
    return JSON.stringify(p).length < JSON.stringify(b).length ? p : { s: b };
  }
  if (a === b) return null;
  return { s: b };
}

/**
 * `a` with the patch applied. Changes `a` in place (and may share parts of the patch). Keys stay
 * sorted, as canonicalJson() writes them, so JSON.stringify of the result is canonical.
 */
export function patchJson(a: Json | undefined, p: Patch): Json {
  if ('s' in p) return p.s;
  if ('o' in p) {
    const out = isObject(a) ? a : {};
    let added = false;
    for (const [k, d] of Object.entries(p.o)) {
      added ||= !(k in out);
      out[k] = patchJson(out[k], d);
    }
    for (const k of p.r ?? []) delete out[k];
    return added ? Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]!])) : out;
  }
  const out = Array.isArray(a) ? a : [];
  out.length = p.a;
  for (const [k, d] of Object.entries(p.i)) out[Number(k)] = patchJson(out[Number(k)], d);
  return out;
}

/**
 * The history to store with a save: null when there is nothing worth keeping (only the step the
 * edit opened with) or when even the saved step alone doesn't fit in maxBytes.
 */
export async function packHistory(h: HistoryEntries, maxBytes = MAX_BYTES): Promise<StoredSteps | null> {
  const n = h.steps.length;
  if (n < 2) return null;
  const states = h.steps.map((s) => JSON.parse(s.state) as Json);
  const diffs = new Map<string, Patch>();
  const diff = (from: number, to: number): Patch => {
    const key = `${from}>${to}`;
    let d = diffs.get(key);
    if (!d) diffs.set(key, (d = diffJson(from < 0 ? undefined : states[from], states[to]!) ?? { o: {} }));
    return d;
  };
  // Kept: the first step, then from..to-1. Too big: the oldest after the first go (never the saved
  // step), then the undone ones after it, then the first.
  let first = true;
  let from = 1;
  let to = n;
  for (;;) {
    const kept = [...(first ? [0] : []), ...range(from, to)];
    const list = kept.map((k, j) => ({ l: h.steps[k]!.label, t: h.steps[k]!.at, d: diff(j ? kept[j - 1]! : -1, k) }));
    const gz = await gzip(JSON.stringify(list));
    if (gz.length <= maxBytes) return { schema: 1, version: RECIPE_VERSION, index: kept.indexOf(h.index), count: kept.length, gz };
    const drop = Math.max(1, Math.ceil(kept.length * (1 - (maxBytes / gz.length) * 0.9)));
    if (from < h.index) from = Math.min(h.index, from + drop);
    else if (to > h.index + 1) to = Math.max(h.index + 1, to - drop);
    else if (first && h.index > 0) first = false;
    else return null;
  }
}

/** The stored history, its steps in the current recipe version; null if there is none or it can't be read. */
export async function unpackHistory(value: unknown): Promise<HistoryEntries | null> {
  try {
    if (!isObject(value) || value.schema !== 1 || typeof value.gz !== 'string') return null;
    const text = await gunzip(value.gz);
    const version = typeof value.version === 'number' ? value.version : 1;
    // Each step's edit, written as it is reached (patchJson changes the state in place).
    const build = (write: (state: Json) => string) => {
      const list = JSON.parse(text) as { l: string; t: string; d: Patch }[];
      let state: Json | undefined;
      const steps = list.map((e) => ({ label: String(e.l), at: String(e.t), state: write((state = patchJson(state, e.d))) }));
      return { steps, last: state };
    };
    // Older steps get the settings of this version, as a saved edit does when it opens. Steps of
    // this version were stored canonical and patchJson keeps them so: JSON.stringify (fast) is
    // canonicalJson, unless an object has integer keys (JavaScript puts those first). The last
    // step tells.
    let { steps, last } = build(version === RECIPE_VERSION ? (s) => JSON.stringify(s) : (s) => editableJson(normalizeRecipe({ ...(s as JsonObject), version })));
    if (version === RECIPE_VERSION && steps.length && steps.at(-1)!.state !== canonicalJson(last)) ({ steps } = build(canonicalJson));
    if (!steps.length) return null;
    const index = typeof value.index === 'number' && Number.isInteger(value.index) && value.index >= 0 && value.index < steps.length ? value.index : steps.length - 1;
    return { steps, index };
  } catch (e) {
    console.warn('The stored history could not be read', e);
    return null;
  }
}

const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);

async function gzip(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let k = 0; k < bytes.length; k += 0x8000) binary += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(binary);
}

async function gunzip(base64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
