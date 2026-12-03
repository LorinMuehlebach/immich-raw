// How the filmstrip shows the culler's stacks. Pure, so it can be tested.
// - A stack's photos sit together where its first photo was taken, best first, then
//   runner-ups, then rejected ones (as the service ranked them).
// - A collapsed stack shows only its best photo (or the photo being edited) plus a "+N" count.
import type { CullInfo, CullMetrics, CullReason, CullRun, ReportFrame, ReportGroup, ReportSingle, RunCounts, RunEdits, RunReport } from './culler.ts';

export interface StripGroup {
  id: string;
  /** Photos of this stack in the filmstrip (all, also when collapsed). */
  size: number;
  /** Position of this cell among the stack's visible cells. */
  index: number;
  first: boolean;
  last: boolean;
  /** Photos hidden because the stack is collapsed (only on the visible cell). */
  hidden: number;
  collapsed: boolean;
}

export interface StripItem<T> {
  asset: T;
  info: CullInfo | null;
  group: StripGroup | null;
}

export function arrangeGroups<T extends { id: string }>(
  items: T[],
  info: Record<string, CullInfo>,
  collapsed: ReadonlySet<string>,
  currentId?: string,
): StripItem<T>[] {
  const members = new Map<string, T[]>();
  for (const a of items) {
    const gid = info[a.id]?.groupId;
    if (!gid) continue;
    members.set(gid, [...(members.get(gid) ?? []), a]);
  }
  const rank = (a: T) => info[a.id]?.rank ?? Number.MAX_SAFE_INTEGER;

  const out: StripItem<T>[] = [];
  const placed = new Set<string>();
  for (const a of items) {
    const gid = info[a.id]?.groupId;
    const group = gid ? members.get(gid)! : null;
    if (!gid || !group || group.length < 2) {
      out.push({ asset: a, info: info[a.id] ?? null, group: null });
      continue;
    }
    if (placed.has(gid)) continue;
    placed.add(gid);
    const sorted = [...group].sort((x, y) => rank(x) - rank(y));
    const isCollapsed = collapsed.has(gid);
    const visible = isCollapsed ? [sorted.find((x) => x.id === currentId) ?? sorted[0]!] : sorted;
    visible.forEach((v, i) =>
      out.push({
        asset: v,
        info: info[v.id] ?? null,
        group: {
          id: gid,
          size: sorted.length,
          index: i,
          first: i === 0,
          last: i === visible.length - 1,
          hidden: isCollapsed ? sorted.length - 1 : 0,
          collapsed: isCollapsed,
        },
      }),
    );
  }
  return out;
}

export interface Badge {
  icon: string;
  label: string;
  tone: 'best' | 'runner-up' | 'rejected' | 'bracket';
}

export function badgeFor(info: CullInfo | null): Badge | null {
  if (!info?.role) return null;
  if (info.role === 'best') {
    if (info.pinned) return { icon: '★', label: 'Best (your pick)', tone: 'best' };
    if (info.closeCall) return { icon: '★≈', label: 'Best (close call)', tone: 'best' };
    return { icon: '★', label: 'Best', tone: 'best' };
  }
  if (info.role === 'bracket') return { icon: '±', label: 'Bracket', tone: 'bracket' };
  if (info.role === 'runner-up') return { icon: '◐', label: 'Runner-up', tone: 'runner-up' };
  switch (info.reason) {
    case 'lighting':
      return { icon: '☀', label: 'Rejected: lighting', tone: 'rejected' };
    case 'blur':
      return { icon: '≋', label: 'Rejected: not sharp', tone: 'rejected' };
    case 'eyes':
      return { icon: '◉', label: 'Rejected: eyes (half) closed', tone: 'rejected' };
    case 'uninteresting':
      return { icon: '∅', label: 'Set aside: uninteresting', tone: 'rejected' };
    default:
      return { icon: '✕', label: 'Rejected', tone: 'rejected' };
  }
}

/** The measurements that explain the decision, in words. */
export function describeMetrics(info: CullInfo): string[] {
  const m: CullMetrics = info.metrics ?? {};
  const lines: string[] = [];
  if (info.role === 'bracket') {
    if (m.bracketEv) lines.push(`bracket ${signed(m.bracketEv, 1)} EV`);
    if ((m.clipHiPct ?? 0) >= 1) lines.push(`${Math.round(m.clipHiPct!)} % blown highlights`);
    if ((m.clipLoPct ?? 0) >= 5) lines.push(`${Math.round(m.clipLoPct!)} % crushed shadows`);
    return lines;
  }
  if (info.role === 'best') return info.closeCall ? ['close call: the next shot is nearly as good'] : lines;
  if (info.reason === 'uninteresting') return m.aesthetic != null ? [`aesthetic ${m.aesthetic.toFixed(1)} of 10: likely uninteresting`] : ['likely uninteresting'];
  const ev = m.evVsBest ?? 0;
  if (info.reason === 'lighting' || Math.abs(ev) >= 0.3) lines.push(`${ev > 0 ? '+' : ev < 0 ? '−' : '±'}${Math.abs(ev).toFixed(1)} EV vs best`);
  if ((m.clipHiPct ?? 0) >= 1) lines.push(`${Math.round(m.clipHiPct!)} % blown highlights`);
  if ((m.clipLoPct ?? 0) >= 5) lines.push(`${Math.round(m.clipLoPct!)} % crushed shadows`);
  if (m.sharpPct != null && (info.reason === 'blur' || m.sharpPct < 90)) {
    lines.push(`sharpness ${m.sharpPct} % of best${m.sharpOn === 'subject' ? ` (the ${m.subjectLabel ?? 'animal'})` : ''}`);
  }
  if (info.reason === 'lighting' && m.subjectEv != null && (m.judgedOn === 'faces' || m.judgedOn === 'people')) {
    lines.push(`${m.judgedOn} ${signed(m.subjectEv, 1)} EV vs ideal`);
  }
  if (m.faces) lines.push(eyesText(m));
  if (m.smileFaces) lines.push(smilesText(m.smiling ?? 0, m.smileFaces));
  if (m.aestheticVsBest != null && m.aestheticVsBest <= -0.1) lines.push(`aesthetic ${signed(m.aestheticVsBest, 1)} vs best`);
  return lines;
}

/**
 * "2 of 3 faces with eyes closed", or with the openness: "eyes 92 % open", "3 faces, eyes 85 % open
 * (least 40 %)"; eyes shut while laughing are said apart: "eyes 8 % open, laughing (not a blink)".
 */
export function eyesText(m: CullMetrics): string {
  const faces = m.faces ?? 0;
  const laughing = m.laughing ? (faces === 1 ? 'laughing (not a blink)' : `${m.laughing} laughing (not a blink)`) : '';
  const closed = m.closed ? `${m.closed} of ${faces} faces with eyes closed` : '';
  let text: string;
  if (m.eyesOpen == null) text = closed || (laughing ? `${faces} ${faces === 1 ? 'face' : 'faces'}` : `${faces} ${faces === 1 ? 'face' : 'faces'}, eyes open`);
  else {
    const least = m.eyesLeast != null && faces > 1 ? ` (least ${m.eyesLeast} %)` : '';
    const open = faces === 1 ? `eyes ${m.eyesOpen} % open` : `${faces} faces, eyes ${m.eyesOpen} % open${least}`;
    text = closed ? `${open}, ${m.closed} closed` : open;
  }
  return laughing ? `${text}, ${laughing}` : text;
}

function smilesText(smiling: number, faces: number): string {
  if (faces === 1) return smiling ? 'smiling' : 'not smiling';
  return `${smiling} of ${faces} smiling`;
}

/** "3 % blown" / "8 % crushed", only when there is some. */
function clipText(hi: number | undefined, lo: number | undefined): string {
  const parts = [];
  if ((hi ?? 0) >= 1) parts.push(`${Math.round(hi!)} % blown`);
  if ((lo ?? 0) >= 5) parts.push(`${Math.round(lo!)} % crushed`);
  return parts.length ? ` · ${parts.join(', ')}` : '';
}

export interface MetricRow {
  label: string;
  value: string;
  /** The measurement this photo was rejected for. */
  bad?: boolean;
}

/** "+1.5", "−0.4", and "±0.0" for anything that rounds to zero. */
const signed = (n: number, digits: number) => {
  const r = Number(n.toFixed(digits));
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toFixed(digits)}`;
};

/** Where sharpness was measured: " (eyes)", " (bird)", " (sharpest areas)", or nothing when unknown. */
function sharpWhere(m: CullMetrics): string {
  if (m.sharpOn === 'faces') return ' (eyes)';
  if (m.sharpOn === 'subject') return ` (${m.subjectLabel ?? 'animal'})`;
  if (m.sharpOn === 'photo') return ' (sharpest areas)';
  return '';
}

/** The shots of an exposure bracket: the settings' step and what it gave. */
function bracketRows(info: CullInfo, badge: Badge): MetricRow[] {
  const m: CullMetrics = info.metrics ?? {};
  const front = info.rank === 1;
  const place = info.rank && info.groupSize ? ` · ${info.rank} of ${info.groupSize}` : '';
  const where = front ? (info.pinned ? ' (your pick)' : ' (in front)') : '';
  const rows: MetricRow[] = [{ label: 'Verdict', value: `${badge.icon} Exposure bracket${place}${where}` }];
  if (m.bracketEv != null) rows.push({ label: 'Exposure step', value: front ? 'reference' : `${signed(m.bracketEv, 1)} EV (camera settings)` });
  if (m.evVsBest != null) rows.push({ label: 'Exposure', value: front ? 'reference' : `${signed(m.evVsBest, 1)} EV measured` });
  if (m.clipHiPct != null) rows.push({ label: 'Blown highlights', value: `${m.clipHiPct} %` });
  if (m.clipLoPct != null) rows.push({ label: 'Crushed shadows', value: `${m.clipLoPct} %` });
  return rows;
}

/** Everything the culler measured for a photo, for the stack window (also what didn't decide). */
export function metricRows(info: CullInfo): MetricRow[] {
  const m: CullMetrics = info.metrics ?? {};
  const best = info.role === 'best';
  const rows: MetricRow[] = [];
  const badge = badgeFor(info);
  if (badge && info.role === 'bracket') return bracketRows(info, badge);
  if (badge && best) {
    rows.push({ label: 'Verdict', value: `${badge.icon} Best${info.groupSize ? ` of ${info.groupSize}` : ''}${info.pinned ? ' (your pick)' : ''}` });
  } else if (badge) {
    const place = info.rank && info.groupSize ? ` · ${info.rank} of ${info.groupSize}` : '';
    rows.push({ label: 'Verdict', value: `${badge.icon} ${badge.label}${place}`, bad: badge.tone === 'rejected' });
  }
  if (best && !info.closeCall && info.margin != null) rows.push({ label: 'Lead', value: `${(100 * info.margin).toFixed(1)} points over the next shot` });
  if (info.closeCall && (best || info.rank === 2)) {
    const points = info.margin != null ? ` (${(100 * info.margin).toFixed(1)} points apart)` : '';
    rows.push({ label: 'Close call', value: `${best ? 'the next shot is nearly as good' : 'nearly as good as the best'}${points}` });
  }
  if (m.sharpPct != null) {
    rows.push({ label: 'Sharpness', value: `${best ? 'reference' : `${m.sharpPct} % of best`}${sharpWhere(m)}`, bad: info.reason === 'blur' });
  }
  if (m.evVsBest != null) rows.push({ label: 'Exposure', value: best ? 'reference' : `${signed(m.evVsBest, 1)} EV vs best`, bad: info.reason === 'lighting' });
  if (m.subjectEv != null && (m.judgedOn === 'faces' || m.judgedOn === 'people')) {
    rows.push({
      label: m.judgedOn === 'faces' ? "Faces' exposure" : "People's exposure",
      value: `${signed(m.subjectEv, 1)} EV vs ideal${clipText(m.subjectClipHiPct, m.subjectClipLoPct)}`,
      bad: info.reason === 'lighting',
    });
  }
  if (m.lighting != null) rows.push({ label: 'Exposure error', value: `${m.lighting.toFixed(2)} (0 = ideal)`, bad: info.reason === 'lighting' });
  if (m.clipHiPct != null) rows.push({ label: 'Blown highlights', value: `${m.clipHiPct} %` });
  if (m.clipLoPct != null) rows.push({ label: 'Crushed shadows', value: `${m.clipLoPct} %` });
  if (m.faces != null) rows.push({ label: 'Eyes', value: m.faces ? eyesText(m) : 'no faces found', bad: info.reason === 'eyes' });
  if (m.smileFaces) rows.push({ label: 'Smiles', value: smilesText(m.smiling ?? 0, m.smileFaces) });
  if (m.people) rows.push({ label: 'People', value: `${m.people} found` });
  if (m.aesthetic != null) {
    const vs = !best && m.aestheticVsBest != null ? ` · ${signed(m.aestheticVsBest, 1)} vs best` : '';
    rows.push({ label: 'Aesthetic', value: `${m.aesthetic.toFixed(1)} of 10${vs}`, bad: info.reason === 'uninteresting' });
  }
  return rows;
}

/**
 * Why a shot wasn't the best, in a few words for the grid: "not sharp · 39 %", "lighting · −1.5 EV",
 * "eyes closed", "runner-up · −0.4 EV". Empty for the best.
 */
export function shortWhy(info: CullInfo | null): string {
  if (!info?.role || info.role === 'best') return '';
  const m: CullMetrics = info.metrics ?? {};
  const ev = m.evVsBest != null && Math.abs(m.evVsBest) >= 0.3 ? `${signed(m.evVsBest, 1)} EV` : '';
  const sharp = m.sharpPct != null && m.sharpPct < 90 ? `sharp ${m.sharpPct} %` : '';
  if (info.role === 'bracket') return m.bracketEv ? `bracket ${signed(m.bracketEv, 1)} EV` : 'bracket';
  const nicer = m.aestheticVsBest != null && m.aestheticVsBest <= -0.1 ? `aesthetic ${signed(m.aestheticVsBest, 1)}` : '';
  if (info.role === 'runner-up') return ['runner-up', sharp || ev || nicer].filter(Boolean).join(' · ');
  switch (info.reason) {
    case 'lighting': {
      const subject = m.subjectEv != null && (m.judgedOn === 'faces' || m.judgedOn === 'people') ? `${m.judgedOn} ${signed(m.subjectEv, 1)} EV` : '';
      return ['lighting', ev || subject].filter(Boolean).join(' · ');
    }
    case 'blur':
      return ['not sharp', m.sharpPct != null ? `${m.sharpPct} %` : ''].filter(Boolean).join(' · ');
    case 'eyes':
      return m.closed ? `eyes closed (${m.closed} of ${m.faces ?? m.closed})` : m.eyesOpen != null ? `eyes ${m.eyesOpen} % open` : 'eyes closed';
    case 'uninteresting':
      return ['uninteresting', m.aesthetic != null ? m.aesthetic.toFixed(1) : ''].filter(Boolean).join(' · ');
    default:
      return 'set aside';
  }
}

export function tooltipFor(title: string, info: CullInfo | null): string {
  const badge = badgeFor(info);
  if (!info || !badge) return title;
  const place = info.rank && info.groupSize ? ` (${info.rank} of ${info.groupSize})` : '';
  return [title, `${badge.label}${place}`, ...describeMetrics(info)].join('\n');
}

/** What a run found or did, in one line: "3 stacks from 37 photos · 4 runner-ups · …". */
export function describeRun(c: Partial<RunCounts> | null | undefined): string {
  if (!c) return 'nothing to do';
  const r = c.rejected ?? {};
  const [lighting, blur, eyes, dull] = [r.lighting ?? 0, r.blur ?? 0, r.eyes ?? 0, r.uninteresting ?? 0];
  const rejected = lighting + blur + eyes + dull;
  const parts = [`${c.groups ?? 0} ${c.groups === 1 ? 'stack' : 'stacks'} from ${c.photos ?? 0} photos`];
  if (c.runnerUps) parts.push(`${c.runnerUps} ${c.runnerUps === 1 ? 'runner-up' : 'runner-ups'}`);
  if (rejected) {
    const why = [lighting && `${lighting} lighting`, blur && `${blur} not sharp`, eyes && `${eyes} eyes closed`, dull && `${dull} uninteresting`].filter(Boolean);
    parts.push(`${rejected} set aside (${why.join(', ')})`);
  }
  if (c.closeCalls) parts.push(`${c.closeCalls} ${c.closeCalls === 1 ? 'close call' : 'close calls'}`);
  if (c.brackets) parts.push(`${c.brackets} exposure ${c.brackets === 1 ? 'bracket' : 'brackets'} (kept whole)`);
  const marked = Object.values(c.marked ?? {}).reduce((a, b) => a + (b ?? 0), 0);
  if (marked) parts.push(`${marked} marked for deletion`);
  if (c.pending) parts.push(`${c.pending} still waiting for Immich's preview`);
  if (c.takenApart) parts.push(`${c.takenApart} left alone (taken out of stacks in Immich before)`);
  return parts.join(' · ');
}

/** Where a running run is: "measuring 12/37". */
export function runPhase(r: CullRun | null): string {
  if (!r) return 'starting…';
  if (r.status === 'queued') return 'waiting for another run…';
  return `${r.phase ?? 'working'}${r.total ? ` ${r.done}/${r.total}` : '…'}`;
}
