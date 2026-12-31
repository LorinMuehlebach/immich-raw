<script lang="ts">
  // AI Denoise preview: the detail under the square without AI Denoise on the left and with the
  // slider's amount of it on the right, enlarged 2x with square pixels, so the noise shows.
  import { DENOISE_PATCH } from '../ai-denoise.ts';
  import { editor } from '../state/editor.svelte.ts';
  import PatchLoupe from './PatchLoupe.svelte';

  let { width, height }: { width: number; height: number } = $props();

  const dn = editor.denoise;
</script>

<PatchLoupe
  {width}
  {height}
  target={dn}
  before={dn.preview?.before ?? null}
  after={dn.preview?.after ?? null}
  label={`AI Denoise ${dn.preview?.amount ?? 100} %`}
  side={DENOISE_PATCH}
  loupe={DENOISE_PATCH * 2}
  pixelated
  run={() => void editor.denoisePreview()}
  watch={() => {
    // A new edit, or the amount moved.
    void editor.historyIndex;
    void editor.historySteps.length;
    void editor.recipe.detail.aiDenoise;
  }}
/>
