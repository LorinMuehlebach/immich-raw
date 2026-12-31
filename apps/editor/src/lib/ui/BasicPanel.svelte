<script lang="ts">
  import { EDITABLE_KEYS } from '../state/history.ts';
  import { AUTO_PARAM_SPECS, FUJI_LOOKS_SOURCE, sliderToTemp, tempToSlider } from '@immich-raw/pipeline';
  import { LUT_AMOUNT, PARAMS, PROFILE_GROUPS, PROFILES, profileInfo, type ParamSpec, type ProfileId } from '@immich-raw/recipe';
  import { fujiLooks } from '../fuji-looks.svelte.ts';
  import { creativeLuts } from '../luts.svelte.ts';
  import { ALT_VIEW, Editor, editor } from '../state/editor.svelte.ts';
  import Section from './Section.svelte';
  import Slider from './Slider.svelte';

  /** What this panel sets (its dot); its Reset resets the whole edit (Reset all). */
  const BASIC_KEYS = ['profile', 'profileAmount', 'lut', 'wb', 'basic'];
  const TEMP_TRACK = 'linear-gradient(90deg, #3d6fd6, #d8d8d8 45%, #e0b43a)';
  const TINT_TRACK = 'linear-gradient(90deg, #3fae49, #d8d8d8 50%, #c44fc4)';

  const tone: ParamSpec[] = [PARAMS.exposure, PARAMS.contrast, PARAMS.highlights, PARAMS.shadows, PARAMS.whites, PARAMS.blacks, PARAMS.hdr];
  const presence: ParamSpec[] = [PARAMS.texture, PARAMS.clarity, PARAMS.dehaze, PARAMS.vibrance, PARAMS.saturation];

  const set = (spec: ParamSpec) => (v: number) => editor.setParam(spec, v);
  const alt = (spec: ParamSpec) => {
    const view = ALT_VIEW[spec.path];
    return view ? (on: boolean) => editor.setMaskView(on ? view : 'none') : undefined;
  };
  const roundTemp = (p: number) => Math.round(sliderToTemp(p) / 10) * 10;
  let autoOpen = $state(false);

  const profile = $derived(profileInfo(editor.recipe.profile));
  const looksHere = $derived(fujiLooks.status === 'ready');

  const IMPORT = '__import';
  let lutInput = $state<HTMLInputElement>();
  const lut = $derived(editor.recipe.lut);
  // Only once the library is read (version > 0), so it doesn't flash while loading.
  const lutMissing = $derived(!!lut && creativeLuts.version > 0 && !creativeLuts.list.some((l) => l.id === lut.id));

  function pickLut(e: Event & { currentTarget: HTMLSelectElement }) {
    const el = e.currentTarget;
    const v = el.value;
    el.value = editor.recipe.lut?.id ?? '';
    if (v === IMPORT) {
      lutInput?.click();
      return;
    }
    const entry = creativeLuts.list.find((l) => l.id === v);
    if (v === '' || entry) editor.setCreativeLut(entry ?? null);
  }

  function onLutFiles(e: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    if (files.length) void editor.importCreativeLuts(files);
  }

  function removeLut() {
    if (!lut || !confirm(`Remove the LUT "${lut.name}" from this browser? Edits that use it then show without it until it is imported again.`)) return;
    void editor.removeCreativeLut(lut.id);
  }

  function pickProfile(e: Event & { currentTarget: HTMLSelectElement }) {
    const el = e.currentTarget;
    // A film look that isn't downloaded asks first; if declined, the select goes back.
    void editor.setProfile(el.value as ProfileId).finally(() => (el.value = editor.recipe.profile));
  }
</script>

<Section
  title="Basic"
  changed={editor.changedFrom(BASIC_KEYS)}
  onreset={() => editor.resetAll()}
  resetShown={editor.changedFrom(EDITABLE_KEYS)}
  resetLabel="Reset all"
  resetTitle="Reset every setting of this photo to how it started"
  disabled={editor.readOnly}
>

  <div class="line">
    <span class="lbl">Profile</span>
    <select value={editor.recipe.profile} onchange={pickProfile} disabled={editor.readOnly}>
      {#each PROFILE_GROUPS as g (g.id)}
        <optgroup label={g.label}>
          {#each PROFILES.filter((p) => p.group === g.id) as p (p.id)}
            <!-- A JPEG, PNG, ... starts with Linear: the photo as the camera developed it. -->
            <option value={p.id}>{p.id === 'linear' && !editor.isRaw ? 'None (as shot)' : p.label}{p.download && !looksHere ? ' (download)' : ''}</option>
          {/each}
        </optgroup>
      {/each}
    </select>
  </div>
  {#if profile.amount}
    <Slider
      spec={PARAMS.profileAmount}
      value={editor.value(PARAMS.profileAmount)}
      onchange={set(PARAMS.profileAmount)}
      oncommit={() => editor.commit()}
      onreset={() => editor.resetParam(PARAMS.profileAmount)}
      disabled={editor.readOnly}
    />
  {/if}
  {#if profile.download}
    <p class="note">
      {#if !looksHere}
        {#if fujiLooks.status === 'downloading'}
          Downloading the film looks… {Math.round(fujiLooks.progress * 100)} %
        {:else}
          Not downloaded in this browser, showing Color.
          <button class="small" onclick={() => editor.downloadFujiLooks()}>Download</button>
        {/if}
        <br />
      {/if}
      Community film look by <a href={FUJI_LOOKS_SOURCE.repo} target="_blank" rel="noreferrer">{FUJI_LOOKS_SOURCE.author}</a>,
      <a href={FUJI_LOOKS_SOURCE.licenceUrl} target="_blank" rel="noreferrer">{FUJI_LOOKS_SOURCE.licence}</a>.
    </p>
  {/if}

  <div class="line">
    <span class="lbl" title="A creative LUT (.cube) on top of the profile">LUT</span>
    <select value={lut?.id ?? ''} onchange={pickLut} disabled={editor.readOnly} aria-label="Creative LUT">
      <option value="">None</option>
      {#if lut && lutMissing}<option value={lut.id}>{lut.name} (not here)</option>{/if}
      {#each creativeLuts.list as l (l.id)}
        <option value={l.id}>{l.name}</option>
      {/each}
      <option value={IMPORT}>Import .cube…</option>
    </select>
    {#if lut && !lutMissing}
      <button class="small" onclick={removeLut} disabled={editor.readOnly} title="Remove this LUT from this browser's library" aria-label="Remove the LUT from this browser">✕</button>
    {/if}
    <input bind:this={lutInput} type="file" accept=".cube" multiple hidden onchange={onLutFiles} />
  </div>
  {#if lut}
    <Slider
      spec={LUT_AMOUNT}
      value={editor.value(LUT_AMOUNT)}
      onchange={set(LUT_AMOUNT)}
      oncommit={() => editor.commit()}
      onreset={() => editor.resetParam(LUT_AMOUNT)}
      disabled={editor.readOnly}
    />
  {/if}
  {#if lutMissing}
    <p class="note">This LUT isn't in this browser, so the photo shows without it. Import the same .cube file to use it again.</p>
  {/if}

  <div class="group">
    <div class="line">
      <span class="lbl">WB</span>
      <select value={editor.recipe.wb.mode} onchange={(e) => editor.setWbMode(e.currentTarget.value as 'asShot' | 'custom')} disabled={editor.readOnly}>
        <option value="asShot">As Shot</option>
        <option value="custom">Custom</option>
      </select>
      <button
        class="small auto"
        onclick={() => editor.autoWhiteBalance()}
        disabled={editor.readOnly}
        aria-label="Auto white balance"
        title="Auto white balance (Ctrl+Shift+U): sets Temp and Tint so the photo's near-grey surfaces come out grey"
      >Auto</button>
      <button
        class="icon picker"
        class:active={editor.tool === 'wb'}
        title="White balance selector (W): click something neutral"
        aria-label="White balance selector"
        disabled={editor.readOnly}
        onclick={() => editor.setTool(editor.tool === 'wb' ? 'edit' : 'wb')}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19.35 4.65a2.2 2.2 0 0 0-3.12 0l-2.83 2.83-1.06-1.06-1.41 1.41 1.06 1.06-7.08 7.08V20h4.04l7.08-7.08 1.06 1.06 1.41-1.41-1.06-1.06 2.83-2.83a2.2 2.2 0 0 0 0-3.12zM8.12 18H6v-2.12l6.99-7 2.12 2.13z"/></svg>
      </button>
    </div>
    <Slider
      spec={PARAMS.temp}
      value={editor.value(PARAMS.temp)}
      track={TEMP_TRACK}
      toPos={tempToSlider}
      fromPos={roundTemp}
      onchange={set(PARAMS.temp)}
      oncommit={() => editor.commit()}
      onreset={() => editor.resetParam(PARAMS.temp)}
      disabled={editor.readOnly}
    />
    <Slider
      spec={PARAMS.tint}
      value={editor.value(PARAMS.tint)}
      track={TINT_TRACK}
      onchange={set(PARAMS.tint)}
      oncommit={() => editor.commit()}
      onreset={() => editor.resetParam(PARAMS.tint)}
      disabled={editor.readOnly}
    />
  </div>

  <div class="group">
    <div class="sub tone">
      <span title="Alt-drag a slider to see what clips">Tone</span>
      <button
        class="small auto"
        onclick={() => editor.autoTone()}
        disabled={editor.readOnly}
        title="Auto (Ctrl+U): sets exposure, contrast, highlights, shadows, whites and blacks for this photo. Shift+double-click a slider name to set only that one."
      >Auto</button>
      <button
        class="small gear"
        class:active={autoOpen}
        onclick={() => (autoOpen = !autoOpen)}
        title="Auto settings: target brightness, headroom left above white for Highlights to recover, strength of Highlights, Shadows and Whites/Blacks, extra contrast"
        aria-label="Auto settings"
        aria-expanded={autoOpen}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.5L6.5 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.6 7.6 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7.6 7.6 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5A3.5 3.5 0 1 1 13 8.5a3.5 3.5 0 0 1 0 7z" /></svg>
      </button>
    </div>
    {#if autoOpen}
      <div class="auto-settings">
        <div class="auto-head">
          <span>Auto settings</span>
          <button class="small" onclick={() => editor.resetAutoParams()}>Defaults</button>
        </div>
        {#each AUTO_PARAM_SPECS as spec (spec.key)}
          <Slider
            {spec}
            value={editor.autoParams[spec.key]}
            onchange={(v) => editor.setAutoParam(spec.key, v)}
            oncommit={() => {}}
            onreset={() => editor.setAutoParam(spec.key, spec.default)}
          />
        {/each}
        <p class="note">
          {editor.autoLive ? 'Changes update this photo now (Auto was the last step).' : 'Used the next time you press Auto, on every photo.'}
        </p>
      </div>
    {/if}
    {#each tone as spec (spec.path)}
      <Slider
        {spec}
        value={editor.value(spec)}
        onchange={set(spec)}
        oncommit={() => editor.commit()}
        onreset={() => editor.resetParam(spec)}
        onalt={alt(spec)}
        onauto={Editor.AUTO_SPECS.includes(spec) ? () => editor.autoTone(spec) : spec === PARAMS.hdr ? () => editor.autoHdrAmount() : undefined}
        disabled={editor.readOnly}
      />
    {/each}
  </div>

  <div class="group">
    <div class="sub">Presence</div>
    {#each presence as spec (spec.path)}
      <Slider {spec} value={editor.value(spec)} onchange={set(spec)} oncommit={() => editor.commit()} onreset={() => editor.resetParam(spec)} disabled={editor.readOnly} />
    {/each}
  </div>
</Section>

<style>
  .line {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 28px;
  }
  .lbl {
    width: 88px;
    color: var(--text);
  }
  .line select {
    flex: 1;
    min-width: 0;
  }
  .group {
    margin-top: 10px;
  }
  .sub {
    color: var(--text-dim);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin: 4px 0 2px;
  }
  .sub.tone {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .auto {
    text-transform: none;
    letter-spacing: 0;
    padding: 1px 10px;
    color: var(--text-bright);
  }
  .small {
    padding: 2px 8px;
    font-size: 11px;
  }
  .gear {
    padding: 2px 5px;
    display: inline-flex;
    align-items: center;
  }
  .gear.active {
    color: var(--accent);
    border-color: var(--accent);
  }
  .auto-settings {
    margin: 4px 0 8px;
    padding: 6px 8px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.18);
  }
  .auto-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--text-bright);
    font-size: 11px;
    margin-bottom: 2px;
  }
  .note {
    margin: 4px 0 0;
    color: var(--text-dim);
    font-size: 11px;
  }
  .picker {
    padding: 3px 6px;
  }
</style>
