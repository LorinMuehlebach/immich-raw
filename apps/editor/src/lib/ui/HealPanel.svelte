<script lang="ts">
  // Spot removal (Q): Heal, Clone, Remove (AI) or Red Eye, and the size, feather and opacity of the selected
  // spot (or of the next one, with none selected); Red Eye adds Pupil Size and Darken.
  import { SPOT_DEFAULTS, SPOT_R_MAX, SPOT_R_MIN, spotHasSource, type ParamSpec } from '@immich-raw/recipe';
  import { editor } from '../state/editor.svelte.ts';
  import Section from './Section.svelte';
  import Slider from './Slider.svelte';

  // Size: the spot's width in % of the photo's longer side, on a log scale (small spots need fine steps).
  const SIZE: ParamSpec = { path: 'spot.size', label: 'Size', min: SPOT_R_MIN * 200, max: SPOT_R_MAX * 200, default: SPOT_DEFAULTS.r * 200, step: 0.1, decimals: 1, unit: '%' };
  const FEATHER: ParamSpec = { path: 'spot.feather', label: 'Feather', min: 0, max: 100, default: SPOT_DEFAULTS.feather, step: 1, decimals: 0 };
  const PUPIL: ParamSpec = { path: 'spot.pupil', label: 'Pupil Size', min: 0, max: 100, default: SPOT_DEFAULTS.pupil, step: 1, decimals: 0 };
  const DARKEN: ParamSpec = { path: 'spot.darken', label: 'Darken', min: 0, max: 100, default: SPOT_DEFAULTS.darken, step: 1, decimals: 0 };
  const OPACITY: ParamSpec = { path: 'spot.opacity', label: 'Opacity', min: 0, max: 100, default: SPOT_DEFAULTS.opacity, step: 1, decimals: 0 };
  const lo = Math.log(SIZE.min);
  const hi = Math.log(SIZE.max);
  const toPos = (v: number) => (Math.log(Math.max(SIZE.min, v)) - lo) / (hi - lo);
  const fromPos = (p: number) => Math.round(Math.exp(lo + p * (hi - lo)) * 10) / 10;

  const sel = $derived(editor.selectedSpot);
  const cur = $derived(sel ?? editor.spotDefaults);
  const count = $derived(editor.spots.length);
  const fill = $derived(sel ? editor.fills.status[sel.id] : undefined);
  const working = $derived(Object.values(editor.fills.status).filter((s) => s.state === 'working').length);
</script>

<Section title="Spot Removal">
  {#snippet actions()}
    <button class="small" onclick={() => editor.clearSpots()} disabled={!count || editor.readOnly} title="Remove every spot">Clear all</button>
  {/snippet}
  <div class="line modes" role="radiogroup" aria-label="Spot type">
    <button class:active={cur.mode === 'heal'} role="radio" aria-checked={cur.mode === 'heal'} onclick={() => editor.setSpotSetting({ mode: 'heal' }, true)} title="Heal: the pixels from the source take on the light and colour around the spot">Heal</button>
    <button class:active={cur.mode === 'clone'} role="radio" aria-checked={cur.mode === 'clone'} onclick={() => editor.setSpotSetting({ mode: 'clone' }, true)} title="Clone: the pixels from the source as they are">Clone</button>
    <button class:active={cur.mode === 'remove'} role="radio" aria-checked={cur.mode === 'remove'} onclick={() => editor.setSpotSetting({ mode: 'remove' }, true)} title="Remove (AI): an AI model paints what is likely behind the spot. Runs in this browser; the model is downloaded once (28 MB)">Remove (AI)</button>
    <button class:active={cur.mode === 'redeye'} role="radio" aria-checked={cur.mode === 'redeye'} onclick={() => editor.setSpotSetting({ mode: 'redeye' }, true)} title="Red Eye: draw the circle round an eye; the red pupil in it turns dark grey">Red Eye</button>
  </div>
  <Slider
    spec={SIZE}
    value={cur.r * 200}
    {toPos}
    {fromPos}
    onchange={(v) => editor.setSpotSetting({ r: v / 200 }, false)}
    oncommit={() => editor.commit()}
    onreset={() => editor.setSpotSetting({ r: SPOT_DEFAULTS.r }, true)}
  />
  <Slider spec={FEATHER} value={cur.feather} onchange={(v) => editor.setSpotSetting({ feather: v }, false)} oncommit={() => editor.commit()} onreset={() => editor.setSpotSetting({ feather: SPOT_DEFAULTS.feather }, true)} />
  {#if cur.mode === 'redeye'}
    <Slider spec={PUPIL} value={cur.pupil ?? SPOT_DEFAULTS.pupil} onchange={(v) => editor.setSpotSetting({ pupil: v }, false)} oncommit={() => editor.commit()} onreset={() => editor.setSpotSetting({ pupil: SPOT_DEFAULTS.pupil }, true)} />
    <Slider spec={DARKEN} value={cur.darken ?? SPOT_DEFAULTS.darken} onchange={(v) => editor.setSpotSetting({ darken: v }, false)} oncommit={() => editor.commit()} onreset={() => editor.setSpotSetting({ darken: SPOT_DEFAULTS.darken }, true)} />
  {/if}
  <Slider spec={OPACITY} value={cur.opacity} onchange={(v) => editor.setSpotSetting({ opacity: v }, false)} oncommit={() => editor.commit()} onreset={() => editor.setSpotSetting({ opacity: SPOT_DEFAULTS.opacity }, true)} />
  {#if sel}
    <div class="line buttons">
      {#if spotHasSource(sel.mode)}
        <button onclick={() => editor.newSpotSource()} disabled={editor.readOnly} title="Take the pixels from another place nearby (/)">New source</button>
      {/if}
      <button onclick={() => editor.removeSpot(sel.id)} disabled={editor.readOnly} title="Remove this spot (Delete)">Remove spot</button>
    </div>
  {/if}
  {#if fill?.state === 'failed'}
    <p class="error">Remove (AI) didn't work: {fill.message} <button class="small" onclick={() => editor.fills.retry()}>Try again</button></p>
  {:else if working}
    <p class="hint">Removing… ({working} {working === 1 ? 'spot' : 'spots'})</p>
  {/if}
  <p class="hint">
    {#if count}{`${count} ${count === 1 ? 'spot' : 'spots'}. `}{/if}Click a spot to remove it; the dashed circle is where its pixels come from (Remove (AI) and Red Eye have none). For Red Eye, click the middle of an eye. Drag either circle to move it,
    the handle on the edge to resize. [ and ] change the size.
  </p>
</Section>

<style>
  .line {
    display: flex;
    gap: 6px;
    align-items: center;
    margin: 4px 0 8px;
  }
  .modes {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
  .modes button {
    white-space: nowrap;
    padding-inline: 4px;
  }
  .modes button.active {
    background: var(--accent, #3d7bd9);
    color: #fff;
  }
  .buttons button {
    flex: 1;
  }
  .error {
    font-size: 12px;
    color: #ff8a80;
    margin: 6px 0 0;
  }
  .hint {
    font-size: 12px;
    opacity: 0.7;
    margin: 6px 0 0;
    line-height: 1.4;
  }
</style>
