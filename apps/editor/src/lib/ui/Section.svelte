<script lang="ts">
  // Collapsible panel section, like Lightroom's right-hand panels. With `changed`, a dot after the
  // title says the section's settings differ from the photo's starting ones, and `onreset`'s Reset
  // shows only then (or when `resetShown` says so): an untouched panel has no Reset to read past.
  import type { Snippet } from 'svelte';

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
  }

  let { title, open = $bindable(true), children, actions, changed = false, onreset, resetShown, resetLabel = 'Reset', resetTitle, disabled = false }: Props = $props();
  const showReset = $derived(!!onreset && (resetShown ?? changed));
</script>

<section>
  <header>
    <button class="toggle" onclick={() => (open = !open)} aria-expanded={open}>
      <span class="tri" class:open>▸</span>
      {title}{#if changed}<span class="dot" title="Changed from the photo's starting settings"></span>{/if}
    </button>
    {#if actions || showReset}
      <div class="actions">
        {#if actions}{@render actions()}{/if}
        {#if showReset}<button class="reset" onclick={onreset} {disabled} title={resetTitle ?? `${resetLabel} ${title}`}>{resetLabel}</button>{/if}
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
  .reset {
    padding: 2px 8px;
    font-size: 11px;
    color: var(--text-dim);
    background: none;
    border-color: transparent;
  }
  .reset:hover:not(:disabled) {
    color: var(--text-bright);
    border-color: var(--line);
  }
  @media (pointer: coarse) {
    .toggle {
      padding: 12px 12px;
      font-size: 13px;
    }
  }
</style>
