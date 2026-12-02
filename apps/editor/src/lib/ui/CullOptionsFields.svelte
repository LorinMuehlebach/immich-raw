<script lang="ts">
  // What a culler run takes into account: the checkboxes of the Auto-stack panel and page, and how
  // alike shots must look to stack. A choice whose model the service doesn't have is shown off and
  // greyed out.
  import { AESTHETIC_RANGE, DEFAULT_CULL_OPTIONS, SIMILARITY_RANGE, type CullerStatus, type CullFlag, type CullOptions } from '../immich/culler.ts';

  interface Props {
    options: CullOptions;
    status: CullerStatus | null;
    disabled?: boolean;
    onChange: (options: CullOptions) => void;
  }

  let { options, status, disabled = false, onChange }: Props = $props();
  /** A slider's value while it is dragged: only letting go changes the options (and drops a preview). */
  let dragging = $state<number | null>(null);
  let draggingBar = $state<number | null>(null);
  /** The service has no aesthetic model (a culler without it says nothing: then it's offered). */
  const noAesthetic = $derived(status?.aesthetic === false);
  /** Auto select needs the aesthetic score. */
  const noSelect = $derived(noAesthetic || !options.aesthetic);

  type Flag = Exclude<CullFlag, 'autoSelect' | 'aesthetic'>;
  const CHOICES: { key: Flag; label: string; title: string }[] = [
    { key: 'peopleFirst', label: "People's exposure counts most", title: 'Judge the exposure on the faces, or else on the people, before the rest of the photo' },
    {
      key: 'previewExposure',
      label: "Faster: RAW exposure from Immich's preview",
      title:
        "Don't download the RAW files (about 1.5 s less per RAW). Less exact: Immich brightens RAW previews automatically, so a darker or brighter shot in a burst looks normal, RAW exposure brackets aren't found and a RAW is hardly ever marked too dark",
    },
    { key: 'people', label: 'Find people without a visible face', title: 'Also people seen from the side, from behind or far away' },
    { key: 'smiles', label: 'Prefer the most smiles', title: 'Among the good shots, the one with the most smiling faces is the best' },
    { key: 'eyes', label: 'Set aside closed eyes', title: 'Shots with more closed eyes than the best one, or clearly less open eyes (a half-blink), are rejected' },
    { key: 'brackets', label: 'Keep exposure brackets together', title: 'Shots seconds apart whose exposure steps (for example −2, 0, +2 EV) get a stack of their own, none of them set aside' },
    { key: 'moments', label: 'One stack per moment', title: 'A new pose after a pause gets a stack of its own instead of joining the scene; a re-take of the same pose stays' },
  ];
  const unavailable = (key: Flag) =>
    (key === 'people' && status?.people === false) || ((key === 'eyes' || key === 'smiles') && status?.eyes === false);
</script>

<fieldset class="choices" {disabled}>
  <label
    class="similarity"
    title="How alike two shots must look to go in one stack. Higher: only near-identical shots stack (the same framing). Lower: also the same scene from another angle. Default {DEFAULT_CULL_OPTIONS.similarity.toFixed(2)}"
  >
    <span>Stack shots alike from</span>
    <input
      type="range"
      min={SIMILARITY_RANGE.min}
      max={SIMILARITY_RANGE.max}
      step={SIMILARITY_RANGE.step}
      value={options.similarity}
      aria-label="Similarity to stack"
      oninput={(e) => (dragging = Number(e.currentTarget.value))}
      onchange={(e) => {
        dragging = null;
        onChange({ ...options, similarity: Number(e.currentTarget.value) });
      }}
    />
    <output>{(dragging ?? options.similarity).toFixed(2)}</output>
  </label>
  {#each CHOICES as c (c.key)}
    <label title={c.title} class:off={unavailable(c.key)}>
      <input
        type="checkbox"
        checked={options[c.key] && !unavailable(c.key)}
        disabled={unavailable(c.key)}
        onchange={(e) => onChange({ ...options, [c.key]: e.currentTarget.checked })}
      />
      {c.label}
    </label>
  {/each}
  <label
    class:off={noAesthetic}
    title="The aesthetic model (TOPIQ) scores the good shots of each stack and helps pick the best among them; it never sets a shot aside. The slowest step on a small server (about 1.7 s a photo, once: scores are kept). Off: the best is picked on exposure, sharpness, eyes and smiles alone, and Auto select is off."
  >
    <input
      type="checkbox"
      checked={options.aesthetic && !noAesthetic}
      disabled={noAesthetic}
      onchange={(e) => onChange({ ...options, aesthetic: e.currentTarget.checked })}
    />
    Aesthetic score (TOPIQ) helps pick the best
  </label>
  <label
    class:off={noSelect}
    title="Auto select: the aesthetic model (TOPIQ) scores each stack's best shot and every single photo. Below the score set here, a stack is set aside whole and a photo on its own too, as likely uninteresting. Never a favourite, a photo with stars or one you keep. Pick (P) or U takes it back."
  >
    <input
      type="checkbox"
      checked={options.autoSelect && !noSelect}
      disabled={noSelect}
      onchange={(e) => onChange({ ...options, autoSelect: e.currentTarget.checked })}
    />
    Auto select: set aside uninteresting photos
  </label>
  <label class="similarity indent" class:off={!options.autoSelect || noSelect} title="Below this aesthetic score (of 10) a photo is set aside. Most photos score between 4 and 6; raise it to set aside more.">
    <span>Below score</span>
    <input
      type="range"
      min={AESTHETIC_RANGE.min}
      max={AESTHETIC_RANGE.max}
      step={AESTHETIC_RANGE.step}
      value={options.minAesthetic}
      disabled={!options.autoSelect || noSelect}
      aria-label="Auto select: below this aesthetic score"
      oninput={(e) => (draggingBar = Number(e.currentTarget.value))}
      onchange={(e) => {
        draggingBar = null;
        onChange({ ...options, minAesthetic: Number(e.currentTarget.value) });
      }}
    />
    <output>{(draggingBar ?? options.minAesthetic).toFixed(1)}</output>
  </label>
</fieldset>

<style>
  .choices {
    border: none;
    margin: 6px 0;
    padding: 0;
    display: grid;
    gap: 3px;
  }
  .choices label {
    display: flex;
    gap: 6px;
    align-items: center;
    cursor: pointer;
  }
  .choices label.off {
    color: var(--text-dim);
    cursor: default;
  }
  .choices input {
    accent-color: var(--accent);
    margin: 0;
  }
  .choices .similarity input {
    flex: 1;
    min-width: 80px;
  }
  .choices .indent {
    padding-left: 20px;
  }
  .choices .similarity output {
    font-variant-numeric: tabular-nums;
    min-width: 2.5em;
    text-align: right;
  }
  @media (pointer: coarse) {
    .choices label {
      min-height: 32px;
    }
  }
</style>
