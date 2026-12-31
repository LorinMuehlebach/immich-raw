<script lang="ts">
  // Collapsible panel section, like Lightroom's right-hand panels. With `changed`, a dot after the
  // title says the section's settings differ from the photo's starting ones, and `onreset`'s Reset
  // shows only then (or when `resetShown` says so): an untouched panel has no Reset to read past.
  // `count` shows how many entries a list section holds, so a closed one still says it has some;
  // with `remember`, the section opens or stays closed as the user last left it (in this browser).
  // Header buttons with class `small` take the quiet look of Reset.
  import { untrack, type Snippet } from 'svelte';

  const OPEN_KEY = 'raw-editor.openSections';

  function remembered(): Record<string, boolean> {
    try {
      const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null') as unknown;
      return v && typeof v === 'object' ? (v as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  }

  interface Props {
    title: string;
    open?: boolean;
    children: Snippet;
    actions?: Snippet;
    changed?: boolean;
    onreset?: () => void;
    /** Show Reset (default: when changed). */
    resetShown?: boolean;
    resetLabel?: string;
    resetTitle?: string;
    disabled?: boolean;
    /** Entries in the section, shown after the title when there are any. */
    count?: number;
    /** Keeps the open state in this browser under this name. */
    remember?: string;
  }

  let { title, open = $bindable(true), children, actions, changed = false, onreset, resetShown, resetLabel = 'Reset', resetTitle, disabled = false, count = 0, remember }: Props = $props();
  const showReset = $derived(!!onreset && (resetShown ?? changed));

  // A section's name doesn't change: its kept state is read once.
  untrack(() => {
    const kept = remember ? remembered()[remember] : undefined;
    if (typeof kept === 'boolean') open = kept;
  });

  function toggle() {
    open = !open;
    if (!remember) return;
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify({ ...remembered(), [remember]: open }));
    } catch {
      // Private mode or full storage: the section just doesn't remember.
    }
  }
</script>

<section>
  <header>
    <button class="toggle" onclick={toggle} aria-expanded={open}>
      <span class="tri" class:open>▸</span>
      {title}{#if count > 0}<span class="count">{count}</span>{/if}{#if changed}<span class="dot" title="Changed from the photo's starting settings"></span>{/if}
    </button>
    {#if actions || showReset}
      <div class="actions">
        {#if actions}{@render actions()}{/if}
        {#if showReset}<button class="small reset" onclick={onreset} {disabled} title={resetTitle ?? `${resetLabel} ${title}`}>{resetLabel}</button>{/if}
      </div>
    {/if}
  </header>
  {#if open}
    <div class="body">{@render children()}</div>
  {/if}
</section>

<style>
  section {
    border-bottom: 1px solid #111;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: var(--panel-2);
    padding: 0 8px 0 0;
  }
  .toggle {
    flex: 1;
    text-align: left;
    background: none;
    border: none;
    padding: 7px 10px;
    font-size: 12px;
    letter-spacing: 0.02em;
    color: var(--text-bright);
  }
  .tri {
    display: inline-block;
    width: 12px;
    color: var(--text-dim);
    transition: transform 0.12s;
  }
  .tri.open {
    transform: rotate(90deg);
  }
  .body {
    padding: 8px 12px 12px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 7px;
    border-radius: 50%;
    background: var(--accent);
    vertical-align: middle;
  }
  .count {
    margin-left: 7px;
    color: var(--text-dim);
    font-size: 11px;
  }
  /* Header buttons: quiet until hovered, so the titles lead. */
  .actions :global(button.small) {
    font-size: 11px;
    color: var(--text-dim);
    background: none;
    border-color: transparent;
  }
  .actions :global(button.small:hover:not(:disabled)) {
    color: var(--text-bright);
    border-color: var(--line);
  }
  .actions :global(button.small.active) {
    color: var(--accent);
    border-color: var(--accent);
  }
  @media not (pointer: coarse) {
    .actions :global(button.small:not(.icon)) {
      padding: 2px 8px;
    }
  }
  /* + (new preset, new snapshot): a glyph, not a word. */
  .actions :global(button.small.add) {
    font-size: 16px;
    line-height: 16px;
    padding-top: 0;
    padding-bottom: 0;
  }
  @media (pointer: coarse) {
    .toggle {
      padding: 12px 12px;
      font-size: 13px;
    }
  }
</style>
