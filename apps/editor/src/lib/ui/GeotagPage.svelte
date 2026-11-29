<script lang="ts">
  // The page Immich's "Geotag with immich-raw" button opens (?geotag=<key>): positions for the
  // photos selected in Immich from GPS tracks (GPX, KML, TCX), written to Immich. The tracks stay
  // in this tab; only the positions go to Immich.
  import { formatCorrection, formatOffset, mergeTracks, parseCorrection, parseTrack, type ClockSettings, type Track } from '@immich-raw/geo';
  import type { SelectionHandoff } from '@immich-raw/inject/handoff';
  import { updateAsset } from '@immich/sdk';
  import { onMount } from 'svelte';
  import { mapLimit } from '../export/album-plan.ts';
  import { assetsById } from '../export/album.ts';
  import { ZONE_OFFSETS, defaultZoneMinutes, geoAsset, osmUrl, planGeotag, thinPoints, type GeoAsset, type GeoRow } from '../geotag.ts';
  import { readHandoff } from '../handoff.ts';
  import { getSession, initApi } from '../immich/api.ts';

  const GAPS = [
    { sec: 60, label: '1 minute' },
    { sec: 300, label: '5 minutes' },
    { sec: 900, label: '15 minutes' },
    { sec: 3600, label: '1 hour' },
    { sec: 6 * 3600, label: '6 hours' },
  ];
  /** Rows shown in the table (all are written). */
  const SHOWN = 300;

  let status = $state<'loading' | 'auth' | 'ready' | 'error'>('loading');
  let handoff = $state.raw<SelectionHandoff | null>(null);
  let error = $state('');
  let assets = $state.raw<GeoAsset[]>([]);
  let tracks = $state.raw<Track[]>([]);
  let trackErrors = $state<string[]>([]);
  let mode = $state<ClockSettings['mode']>('photo');
  let zone = $state(0);
  let correctionText = $state('+0:00:00');
  let maxGapSec = $state(300);
  let overwrite = $state(false);
  let writing = $state<{ done: number; total: number } | null>(null);
  let result = $state<{ written: number; failed: string[] } | null>(null);
  let fileInput = $state<HTMLInputElement>();

  const backUrl = $derived(handoff?.returnPath ?? '/');
  const correction = $derived(parseCorrection(correctionText));
  const points = $derived(mergeTracks(tracks));
  const withZone = $derived(assets.filter((a) => a.zone).length);
  const plan = $derived(planGeotag(assets, points, { mode, fallbackMinutes: zone, correctionSec: correction ?? 0 }, { maxGapSec }, overwrite));

  onMount(async () => {
    document.title = 'Geotag · immich-raw';
    initApi();
    handoff = readHandoff(new URLSearchParams(location.search).get('geotag') ?? '');
    try {
      if (!(await getSession())) {
        status = 'auth';
        return;
      }
      if (!handoff?.ids.length) throw new Error('Nothing to geotag. Select photos in Immich and click the geotag button again.');
      assets = (await assetsById(handoff.ids, true)).map(geoAsset);
      if (!assets.length) throw new Error('The selected photos could not be read from Immich.');
      zone = defaultZoneMinutes(assets);
      status = 'ready';
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      status = 'error';
    }
  });

  async function addFiles(e: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    const errors: string[] = [];
    const added: Track[] = [];
    for (const f of files) {
      try {
        added.push(parseTrack(f.name, await f.text()));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    tracks = [...tracks.filter((t) => !added.some((a) => a.name === t.name)), ...added];
    trackErrors = errors;
    result = null;
  }

  function removeTrack(name: string) {
    tracks = tracks.filter((t) => t.name !== name);
    result = null;
  }

  async function write() {
    const rows = plan.rows.filter((r) => r.write && r.match);
    if (!rows.length || writing) return;
    writing = { done: 0, total: rows.length };
    const failed: string[] = [];
    const done = new Map<string, { lat: number; lon: number }>();
    let count = 0;
    await mapLimit(rows, 4, async (r) => {
      const at = { lat: r.match!.lat, lon: r.match!.lon };
      try {
        await updateAsset({ id: r.asset.id, updateAssetDto: { latitude: at.lat, longitude: at.lon } });
        done.set(r.asset.id, at);
      } catch (e) {
        failed.push(`${r.asset.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
      writing = { done: ++count, total: rows.length };
    });
    const written = done.size;
    // What Immich has now: written photos count as located.
    assets = assets.map((a) => (done.has(a.id) ? { ...a, lat: done.get(a.id)!.lat, lon: done.get(a.id)!.lon } : a));
    writing = null;
    result = { written, failed };
  }

  const fmtUtc = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const fmtLocal = (r: GeoRow) => (r.asset.local ? r.asset.local.replace('T', ' ').slice(0, 19) : '–');
  const STATUS_LABEL: Record<GeoRow['status'], string> = { match: 'New position', located: 'Has a position', 'no-time': 'No capture time', 'no-match': 'Not on the track' };

  // The sketch: the track and the matched photos, in an equirectangular view of their area.
  const sketch = $derived.by(() => {
    const pts = thinPoints(points, 2000);
    const hits = plan.rows.filter((r) => r.match).map((r) => ({ ...r.match!, write: r.write }));
    const all = [...pts, ...hits];
    if (!all.length) return null;
    const lats = all.map((p) => p.lat);
    const lons = all.map((p) => p.lon);
    const [la0, la1, lo0, lo1] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
    const k = Math.cos((((la0 + la1) / 2) * Math.PI) / 180);
    const w = Math.max((lo1 - lo0) * k, 1e-5);
    const h = Math.max(la1 - la0, 1e-5);
    const W = 600;
    const H = Math.round(Math.min(400, Math.max(160, (W * h) / w)));
    const s = Math.min((W - 20) / w, (H - 20) / h);
    const x = (lon: number) => 10 + ((lon - lo0) * k * s + (W - 20 - w * s) / 2);
    const y = (lat: number) => 10 + ((la1 - lat) * s + (H - 20 - h * s) / 2);
    return {
      W,
      H,
      line: pts.map((p) => `${x(p.lon).toFixed(1)},${y(p.lat).toFixed(1)}`).join(' '),
      hits: hits.map((p) => ({ x: x(p.lon), y: y(p.lat), write: p.write })),
    };
  });
</script>

<div class="page">
  <header>
    <a class="back" href={backUrl} title="Back to Immich">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z" /></svg>
    </a>
    <span class="name">immich-raw</span>
    <span class="dim">Geotag</span>
  </header>
  <main>
    {#if status === 'loading'}
      <p class="dim">Loading…</p>
    {:else if status === 'auth'}
      <div class="card">
        <h2>Log in to Immich first</h2>
        <p>Geotagging uses your Immich session. <a href="/auth/login">Open Immich</a>, log in, then select the photos again.</p>
      </div>
    {:else if status === 'error'}
      <div class="card">
        <h2>Can't geotag</h2>
        <p>{error}</p>
        <a class="button" href={backUrl}>Back to Immich</a>
      </div>
    {:else}
      <div class="card wide">
        <h2>Positions from GPS tracks for {assets.length} photo{assets.length === 1 ? '' : 's'}</h2>
        {#if handoff && handoff.expected > assets.length}
          <p class="note">{handoff.expected - assets.length} of the selected photos could not be read and are left out.</p>
        {/if}

        <section>
          <div class="row">
            <button onclick={() => fileInput?.click()}>Add tracks…</button>
            <span class="dim">GPX, KML (also Google's location history) or TCX. They stay in this tab.</span>
            <input bind:this={fileInput} type="file" accept=".gpx,.kml,.tcx,application/gpx+xml,application/vnd.google-earth.kml+xml" multiple hidden onchange={addFiles} />
          </div>
          {#each trackErrors as e (e)}<p class="warn">{e}</p>{/each}
          {#if tracks.length}
            <ul class="tracks">
              {#each tracks as t (t.name)}
                <li>
                  <span class="tname">{t.name}</span>
                  <span class="dim">{t.points.length} points, {fmtUtc(t.points[0]!.t)} to {fmtUtc(t.points.at(-1)!.t)}</span>
                  <button class="small" onclick={() => removeTrack(t.name)} aria-label="Remove {t.name}">✕</button>
                </li>
              {/each}
            </ul>
          {/if}
        </section>

        <section class="settings">
          <label>
            <span>Camera clock</span>
            <select bind:value={mode}>
              <option value="photo">The time zone each photo names ({withZone} of {assets.length}), else:</option>
              <option value="fixed">Set to one time zone for all photos:</option>
            </select>
            <select bind:value={zone} aria-label="Time zone">
              {#each ZONE_OFFSETS as m (m)}<option value={m}>UTC{formatOffset(m)}</option>{/each}
            </select>
          </label>
          <label>
            <span>Clock was off by</span>
            <input class="corr" class:bad={correction === null} bind:value={correctionText} title="Added to every capture time, h:mm:ss: +0:02:00 when the camera's clock was 2 minutes slow" />
            {#if correction !== null && correction !== 0}<span class="dim">{formatCorrection(correction)} added to every capture time</span>{/if}
          </label>
          <label>
            <span>Farthest from the track</span>
            <select bind:value={maxGapSec}>
              {#each GAPS as g (g.sec)}<option value={g.sec}>{g.label}</option>{/each}
            </select>
          </label>
          <label class="check">
            <input type="checkbox" bind:checked={overwrite} />
            Replace positions the photos already have
          </label>
        </section>

        {#if tracks.length}
          <section>
            <p>
              <b>{plan.counts.match}</b> new position{plan.counts.match === 1 ? '' : 's'}
              {#if plan.counts.located}· {plan.counts.located} already have one{/if}
              {#if plan.counts['no-match']}· {plan.counts['no-match']} not on the track{/if}
              {#if plan.counts['no-time']}· {plan.counts['no-time']} without a capture time{/if}
            </p>
            {#if plan.counts.match + plan.counts.located === 0 && plan.photoSpan && plan.trackSpan}
              <p class="warn">
                None of the photos is on the track. The photos were taken {fmtUtc(plan.photoSpan[0])} to {fmtUtc(plan.photoSpan[1])}, the track runs
                {fmtUtc(plan.trackSpan[0])} to {fmtUtc(plan.trackSpan[1])}. Check the camera's time zone and clock.
              </p>
            {/if}
            {#if sketch}
              <svg class="sketch" viewBox="0 0 {sketch.W} {sketch.H}" role="img" aria-label="The track and the photos on it">
                <polyline points={sketch.line} fill="none" stroke="var(--text-dim)" stroke-width="1.5" />
                {#each sketch.hits as h, i (i)}<circle cx={h.x} cy={h.y} r="3.5" fill={h.write ? 'var(--accent)' : 'var(--text-dim)'} />{/each}
              </svg>
            {/if}
            <div class="actions">
              <button class="primary" onclick={write} disabled={!plan.writes || !!writing}>
                {writing ? `Writing… ${writing.done} of ${writing.total}` : `Write ${plan.writes} position${plan.writes === 1 ? '' : 's'} to Immich`}
              </button>
              <a class="button" href={backUrl}>Back to Immich</a>
            </div>
            {#if result}
              <p class={result.failed.length ? 'warn' : 'ok'}>
                {result.written} position{result.written === 1 ? '' : 's'} written.{#if result.failed.length} {result.failed.length} failed:{/if}
              </p>
              {#if result.failed.length}<ul class="failed">{#each result.failed as f (f)}<li>{f}</li>{/each}</ul>{/if}
            {/if}
          </section>

          <table>
            <thead><tr><th>Photo</th><th>Camera time</th><th>Position</th><th></th></tr></thead>
            <tbody>
              {#each plan.rows.slice(0, SHOWN) as r (r.asset.id)}
                <tr class:dimrow={!r.write}>
                  <td class="tname">{r.asset.name}</td>
                  <td>{fmtLocal(r)}</td>
                  <td>
                    {#if r.match}
                      <a href={osmUrl(r.match.lat, r.match.lon)} target="_blank" rel="noreferrer">{r.match.lat.toFixed(5)}, {r.match.lon.toFixed(5)}</a>
                      <span class="dim">{r.match.interpolated ? '' : `${r.match.offsetSec} s from a point`}</span>
                    {:else}–{/if}
                  </td>
                  <td class="dim">{STATUS_LABEL[r.status]}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          {#if plan.rows.length > SHOWN}<p class="dim">And {plan.rows.length - SHOWN} more.</p>{/if}
        {/if}
      </div>
    {/if}
  </main>
</div>

<style>
  .page {
    height: 100%;
    overflow: auto;
    background: var(--bg-view);
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 48px;
    padding: 0 12px;
    background: var(--panel);
    border-bottom: 1px solid #111;
  }
  .back {
    display: inline-flex;
    padding: 6px;
    border-radius: 4px;
    color: var(--text);
  }
  .back:hover {
    background: var(--panel-2);
  }
  .name {
    color: var(--text-bright);
    font-weight: 600;
  }
  .dim {
    color: var(--text-dim);
  }
  main {
    display: flex;
    justify-content: center;
    padding: 32px 16px;
  }
  .card {
    width: 460px;
    max-width: 100%;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 16px 18px;
  }
  .card.wide {
    width: 760px;
  }
  .card h2 {
    margin: 0 0 8px;
    font-size: 14px;
    color: var(--text-bright);
  }
  section {
    margin-top: 14px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .tracks,
  .failed {
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
  }
  .tracks li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 0;
  }
  .tname {
    color: var(--text-bright);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 260px;
  }
  .settings label {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    min-height: 30px;
  }
  .settings label > span:first-child {
    width: 150px;
  }
  .settings .check {
    gap: 6px;
  }
  .corr {
    width: 90px;
  }
  .corr.bad {
    border-color: var(--danger);
  }
  .warn {
    color: var(--danger);
  }
  .ok {
    color: var(--ok);
  }
  .note {
    color: var(--text-dim);
  }
  .sketch {
    display: block;
    width: 100%;
    height: auto;
    margin: 8px 0;
    background: var(--bg-view);
    border: 1px solid var(--line);
    border-radius: 6px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 8px;
  }
  .primary {
    color: var(--text-bright);
    border-color: var(--accent);
  }
  table {
    width: 100%;
    margin-top: 14px;
    border-collapse: collapse;
    font-size: 11px;
  }
  th {
    text-align: left;
    color: var(--text-dim);
    font-weight: normal;
    border-bottom: 1px solid var(--line);
    padding: 4px 6px 4px 0;
  }
  td {
    padding: 3px 6px 3px 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    vertical-align: top;
  }
  .dimrow td {
    opacity: 0.6;
  }
  .small {
    padding: 1px 6px;
    font-size: 11px;
  }
  a {
    color: var(--accent);
  }
  .button {
    display: inline-block;
    padding: 4px 10px;
    border: 1px solid var(--line);
    border-radius: 4px;
    background: var(--panel-2);
    color: var(--text);
    text-decoration: none;
  }
  @media (max-width: 600px) {
    .settings label > span:first-child {
      width: 100%;
    }
    td:nth-child(2),
    th:nth-child(2) {
      display: none;
    }
  }
</style>
