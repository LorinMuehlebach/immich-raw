<script lang="ts">
  // AI Upscale preview: the detail under the square upscaled, plain enlargement on the left and the
  // AI model on the right, at the result's own pixels.
  import { editor } from '../state/editor.svelte.ts';
  import { PATCH } from '../state/upscale.svelte.ts';
  import PatchLoupe from './PatchLoupe.svelte';

  let { width, height }: { width: number; height: number } = $props();

  const up = editor.upscale;
  const loupe = $derived(up.preview ? up.preview.after.width / (window.devicePixelRatio || 1) : PATCH * up.settings.scale);
</script>

<PatchLoupe
  {width}
  {height}
  target={up}
  before={up.preview?.before ?? null}
  after={up.preview?.after ?? null}
  label={`AI ${up.preview?.scale ?? up.settings.scale}×`}
  side={PATCH}
  {loupe}
  run={() => void editor.upscalePreview()}
  watch={() => {
    // A new model, scale or edit.
    void up.settings.style;
    void up.settings.scale;
    void editor.historyIndex;
    void editor.historySteps.length;
  }}
/>
