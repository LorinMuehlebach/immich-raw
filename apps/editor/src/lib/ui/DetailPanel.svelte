<script lang="ts">
  import { onMount } from 'svelte';
  import { PARAMS, type ParamSpec } from '@immich-raw/recipe';
  import { denoiseSeconds } from '../ai-denoise.ts';
  import { aiConsent } from '../ai.svelte.ts';
  import { ALT_VIEW, editor } from '../state/editor.svelte.ts';
  import { formatDuration } from '../state/upscale.ts';
  import Section from './Section.svelte';
  import Slider from './Slider.svelte';

  const sharpening: ParamSpec[] = [PARAMS.sharpenAmount, PARAMS.sharpenRadius, PARAMS.sharpenDetail, PARAMS.sharpenMasking];
  const noise: ParamSpec[] = [PARAMS.nrLuminance, PARAMS.nrLuminanceDetail, PARAMS.nrLuminanceContrast, PARAMS.nrColor, PARAMS.nrColorDetail, PARAMS.nrColorSmoothness];

  // Like Lightroom, the refining sliders only do something once their main slider is up.
  const inactive = (spec: ParamSpec) =>
    ((spec === PARAMS.nrLuminanceDetail || spec === PARAMS.nrLuminanceContrast) && editor.recipe.detail.nrLuminance === 0) ||
    ((spec === PARAMS.nrColorDetail || spec === PARAMS.nrColorSmoothness) && editor.recipe.detail.nrColor === 0);

  const slider = (spec: ParamSpec) => {
    const view = ALT_VIEW[spec.path];
    return {
      spec,
      value: editor.value(spec),
      onchange: (v: number) => editor.setParam(spec, v),
      oncommit: () => editor.commit(),
      onreset: () => editor.resetParam(spec),
      onalt: view ? (on: boolean) => editor.setMaskView(on ? view : 'none') : undefined,
      disabled: editor.readOnly || inactive(spec),
    };
  };

  const denoise = $derived(editor.denoise.status);
  const amount = $derived(editor.recipe.detail.aiDenoise);
  const backend = $derived(editor.upscale.backend);
  const estimate = $derived(
    editor.camera && backend ? `About ${formatDuration(denoiseSeconds(editor.camera.fullWidth, editor.camera.fullHeight, backend)).replace(/^about /, '')} on the ${backend.gpu ? 'GPU' : 'CPU'}` : '',
  );

  onMount(() => {
    void editor.upscale.loadBackend();
  });

  const previewing = $derived(editor.tool === 'denoise');

  /**
   * AI Denoise slider: turning it on (letting go above 0) on a photo it isn't computed for shows a
   * detail with it first; Compute does the whole photo.
   */
  const aiSlider = $derived({
    ...slider(PARAMS.aiDenoise),
    oncommit: () => {
      editor.commit();
      const s = editor.denoise.status.state;
      if (editor.recipe.detail.aiDenoise > 0 && s !== 'ready' && s !== 'working' && editor.tool !== 'denoise') togglePreview();
    },
  });

  function togglePreview() {
    if (editor.tool === 'denoise') return editor.setTool('edit');
    // An earlier "Not now" for the download shouldn't block a preview the user asks for.
    aiConsent.again();
    editor.setTool('denoise');
  }

  function compute() {
    if (editor.tool === 'denoise') editor.setTool('edit');
    // An earlier "Not now" for the download shouldn't block a Compute the user asks for.
    aiConsent.again();
    void editor.denoise.compute();
  }
</script>

<Section title="Detail" open={false} changed={editor.changedFrom(['detail'])}>
  <div class="sub">Sharpening</div>
  {#each sharpening as spec (spec.path)}
    <Slider {...slider(spec)} />
  {/each}
  <div class="sub">Noise Reduction</div>
  <Slider {...aiSlider} />
  {#if amount > 0 || denoise.state === 'working' || previewing}
    <div class="ai" role="status">
      {#if denoise.state === 'working'}
        <span>
          {denoise.label}{#if denoise.total > 0}: {denoise.label.startsWith('Downloading') ? `${Math.round(denoise.done / 1e6)} of ${Math.round(denoise.total / 1e6)} MB` : `${Math.round((100 * denoise.done) / denoise.total)} %`}{/if}
        </span>
        {#if denoise.total > 0}<progress max={denoise.total} value={denoise.done}></progress>{/if}
        <button onclick={() => editor.denoise.cancel()}>Cancel</button>
      {:else if denoise.state === 'looking'}
        <span>Looking for AI Denoise in this browser…</span>
      {:else if denoise.state === 'missing' || denoise.state === 'off'}
        <span>{previewing ? 'Drag the square on the photo to see another detail. ' : ''}Not computed for the whole photo yet: it shows without AI Denoise.{estimate ? ` ${estimate}.` : ''}</span>
        <button class:active={previewing} aria-pressed={previewing} onclick={togglePreview} title="Before and after of a detail, without computing the whole photo; drag the square on the photo">{previewing ? 'Hide preview' : 'Preview a detail'}</button>
        <button onclick={compute} title="Denoise the whole photo">Compute</button>
      {:else if denoise.state === 'failed'}
        <span class="error">AI Denoise failed: {denoise.message}</span>
        <button onclick={togglePreview}>{previewing ? 'Hide preview' : 'Preview a detail'}</button>
        <button onclick={compute}>Try again</button>
      {:else if denoise.state === 'ready'}
        <span>AI Denoise works on the photo as decoded, before every other edit: changing the edit never makes it out of date.</span>
        {#if previewing}<button class="active" aria-pressed="true" onclick={togglePreview}>Hide preview</button>{/if}
      {/if}
    </div>
  {/if}
  {#each noise as spec (spec.path)}
    <Slider {...slider(spec)} />
  {/each}
  <p class="hint">
    AI Denoise runs darktable's RawNIND model in this browser (the photo isn't uploaded) and keeps the result here. Turned on, it first shows a detail;
    Compute does the whole photo. With it on, turn Luminance down.
    Sharpening and noise reduction act at full resolution: double-click the photo to see them at 100 %. Alt-drag a sharpening slider to see what it does.
  </p>
</Section>

<style>
  .sub {
    color: var(--text-dim);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin: 6px 0 2px;
  }
  .hint {
    color: var(--text-dim);
    font-size: 11px;
    margin: 8px 0 0;
  }
  .ai {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    color: var(--text-dim);
    font-size: 11px;
    margin: 0 0 6px;
  }
  .ai span {
    flex: 1 1 100%;
  }
  .ai progress {
    flex: 1 1 auto;
    height: 6px;
  }
  .ai .error {
    color: var(--danger, #e66);
  }
</style>
