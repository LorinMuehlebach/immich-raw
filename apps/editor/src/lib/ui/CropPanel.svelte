<script lang="ts">
  import { ASPECTS, MAX_CUSTOM_RATIO, PARAMS, customAspectSides, type AspectId, type CropAspect } from '@immich-raw/recipe';
  import { editor } from '../state/editor.svelte.ts';
  import Section from './Section.svelte';
  import Slider from './Slider.svelte';

  /** The list's entry that opens the ratio fields. */
  const ENTER = 'enter';

  const LABEL: Record<AspectId, string> = {
    original: 'Original',
    free: 'Custom (free)',
    '1:1': '1 × 1',
    '4:5': '4 × 5 / 8 × 10',
    '5:7': '5 × 7',
    '2:3': '2 × 3 / 4 × 6',
    '3:4': '3 × 4',
    '9:16': '9 × 16',
  };

  const label = (a: CropAspect) => {
    const sides = customAspectSides(a);
    return sides ? `${sides[0]} × ${sides[1]}` : LABEL[a as AspectId];
  };
  // Ratios of the user's in the list: the one typed in last, and this edit's own if it is another.
  const customs = $derived([...new Set([editor.lastCustomAspect, editor.recipe.crop.aspect].filter((a): a is CropAspect => !!customAspectSides(a)))]);

  // Enter a ratio…: two fields, starting from this edit's ratio, the last one, or 16 × 9.
  let entering = $state(false);
  let width = $state(16);
  let height = $state(9);
  let invalid = $state(false);
  let select: HTMLSelectElement;

  function onAspect(value: string) {
    if (value !== ENTER) return editor.setAspect(value as CropAspect);
    select.value = editor.recipe.crop.aspect; // the list keeps showing the ratio in use
    [width, height] = customAspectSides(editor.recipe.crop.aspect) ?? customAspectSides(editor.lastCustomAspect) ?? [16, 9];
    invalid = false;
    entering = true;
  }

  function apply() {
    invalid = !editor.setCustomAspect(width, height);
    if (!invalid) entering = false;
  }

  function onFieldKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      apply();
    } else if (e.key === 'Escape') {
      // Closes the fields, not the crop tool.
      e.stopPropagation();
      entering = false;
    }
  }

  function autofocus(node: HTMLInputElement) {
    queueMicrotask(() => node.select());
  }
</script>

<Section title="Crop & Straighten">
  {#snippet actions()}
    <button class="small" onclick={() => editor.resetCrop()}>Reset</button>
  {/snippet}
  <div class="line">
    <span class="lbl">Aspect</span>
    <select bind:this={select} value={editor.recipe.crop.aspect} onchange={(e) => onAspect(e.currentTarget.value)}>
      {#each ASPECTS as a (a)}<option value={a}>{LABEL[a]}</option>{/each}
      {#each customs as a (a)}<option value={a}>{label(a)}</option>{/each}
      <option value={ENTER}>Enter a ratio…</option>
    </select>
    <button class="icon" title="Swap portrait/landscape (X)" aria-label="Swap orientation" disabled={editor.recipe.crop.aspect === 'free'} onclick={() => editor.togglePortrait()}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 4h8a2 2 0 0 1 2 2v3h-2V6H8v12h3v2H8a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm7 9h5v7h-9v-5h2v3h5v-3h-3z"/></svg>
    </button>
  </div>
  {#if entering}
    <div class="line ratio">
      <span class="lbl">Ratio</span>
      <input type="number" min="0.1" step="any" bind:value={width} onkeydown={onFieldKey} aria-label="Ratio width" use:autofocus />
      <span>×</span>
      <input type="number" min="0.1" step="any" bind:value={height} onkeydown={onFieldKey} aria-label="Ratio height" />
      <button class="small" onclick={apply}>Apply</button>
    </div>
    {#if invalid}<p class="hint err">Two numbers above 0, the long side at most {MAX_CUSTOM_RATIO} times the short one.</p>{/if}
  {/if}
  <Slider
    spec={PARAMS.angle}
    value={editor.recipe.crop.angle}
    onchange={(v) => editor.setParam(PARAMS.angle, v)}
    oncommit={() => editor.commit()}
    onreset={() => editor.resetParam(PARAMS.angle)}
  />
  <div class="line buttons">
    <button onclick={() => editor.rotate90(-1)} title="Rotate left (Ctrl+[)">⟲ Rotate left</button>
    <button onclick={() => editor.rotate90(1)} title="Rotate right (Ctrl+])">⟳ Rotate right</button>
  </div>
  <p class="hint">Drag the corners or edges to crop, drag inside to move. <kbd>Enter</kbd> or <kbd>R</kbd> when done.</p>
  <button class="primary done" onclick={() => editor.setTool('edit')}>Done</button>
</Section>

<style>
  .line {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 30px;
  }
  .lbl {
    width: 88px;
  }
  .line select {
    flex: 1;
  }
  .ratio input {
    width: 0;
    flex: 1;
    min-width: 0;
  }
  .err {
    color: var(--danger);
  }
  .buttons button {
    flex: 1;
  }
  .small {
    padding: 2px 8px;
    font-size: 11px;
  }
  .hint {
    color: var(--text-dim);
    font-size: 11px;
    margin: 10px 0;
  }
  .done {
    width: 100%;
  }
</style>
