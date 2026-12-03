// Spot removal (Lightroom's Heal and Clone): each spot replaces a disc of the photo with pixels
// from another place. Positions are in the mask frame (masks.ts: the lens-corrected image in
// sensor orientation, longer side 1), so a spot stays on what it covers when the photo is cropped,
// straightened or turned.
import { shortId } from './masks.ts';

export type SpotMode = 'heal' | 'clone';

export interface Spot {
  id: string;
  mode: SpotMode;
  /** Centre of the area replaced. */
  x: number;
  y: number;
  /** Radius, in units of the longer side. */
  r: number;
  /** Centre of the area the pixels come from (same radius). */
  sx: number;
  sy: number;
  /** How much of the radius fades out, 0..100. */
  feather: number;
  /** 0..100. */
  opacity: number;
}

export const MAX_SPOTS = 300;
/** Radius limits, in units of the longer side. */
export const SPOT_R_MIN = 0.0015;
export const SPOT_R_MAX = 0.25;
export const SPOT_DEFAULTS = { mode: 'heal' as SpotMode, r: 0.015, feather: 20, opacity: 100 };

const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
/** Positions at 5 decimals: about 1/20 of a pixel of a 60 MP photo, and short JSON. */
const q5 = (v: number) => Math.round(v * 1e5) / 1e5;

export function newSpot(x: number, y: number, sx: number, sy: number, o: Partial<Pick<Spot, 'mode' | 'r' | 'feather' | 'opacity'>> = {}): Spot {
  return normalizeSpot({ id: shortId(), ...SPOT_DEFAULTS, ...o, x, y, sx, sy })!;
}

/** A spot from anything, or null when it isn't one. */
export function normalizeSpot(v: unknown): Spot | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const pos = (k: string) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? q5(Math.min(2, Math.max(-1, o[k] as number))) : null);
  const [x, y, sx, sy] = [pos('x'), pos('y'), pos('sx'), pos('sy')];
  if (x === null || y === null || sx === null || sy === null) return null;
  return {
    id: typeof o.id === 'string' && o.id ? o.id.slice(0, 16) : shortId(),
    mode: o.mode === 'clone' ? 'clone' : 'heal',
    x,
    y,
    r: q5(num(o.r, SPOT_R_MIN, SPOT_R_MAX, SPOT_DEFAULTS.r)),
    sx,
    sy,
    feather: Math.round(num(o.feather, 0, 100, SPOT_DEFAULTS.feather)),
    opacity: Math.round(num(o.opacity, 0, 100, SPOT_DEFAULTS.opacity)),
  };
}

/** The spots of a recipe, in order; undefined when there are none (the field stays absent). */
export function normalizeSpots(v: unknown): Spot[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.map(normalizeSpot).filter((s): s is Spot => !!s).slice(0, MAX_SPOTS);
  return out.length ? out : undefined;
}
