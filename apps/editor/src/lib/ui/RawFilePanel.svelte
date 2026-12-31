<script lang="ts">
  // RAW file: Merge to HDR (merges the photo's bracket into an HDR DNG, or brings out the range of
  // this photo alone when there is no bracket) and Convert to DNG (replaces the original RAW in
  // Immich with a smaller DNG).
  import { editor } from '../state/editor.svelte.ts';
  import Section from './Section.svelte';
</script>

<Section title="RAW file" remember="rawFile">
  <button class="merge" onclick={() => editor.openHdrDialog()} disabled={editor.status !== 'ready' || !!editor.saving} title="Merge the bracket around this photo into an HDR DNG">Merge to HDR…</button>
  <p class="note">Merges a bracket into one HDR DNG, or brings out the range of this photo alone.</p>
  <button class="convert" onclick={() => editor.openDngDialog()} disabled={editor.readOnly || !!editor.saving} title="Convert to DNG: replaces the original RAW with a smaller DNG">Convert to DNG…</button>
  <p class="note">Replaces the RAW in Immich with a smaller DNG.</p>
</Section>

<style>
  .merge,
  .convert {
    width: 100%;
  }
  .convert {
    margin-top: 10px;
  }
  .note {
    margin: 4px 0 0;
    color: var(--text-dim);
    font-size: 11px;
  }
</style>
