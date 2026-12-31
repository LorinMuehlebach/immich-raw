<script lang="ts">
  // Keyboard shortcuts (? or the keyboard button in the header), by what they do. They used to be
  // listed under the panels, where they took the room of a panel and more.
  interface Props {
    /** Without Immich: E and G go back to the photo list. */
    standalone: boolean;
    onClose: () => void;
  }

  let { standalone, onClose }: Props = $props();

  /** Keys, then what they do; "+" joins keys pressed together, "/" separates alternatives. */
  type Row = [keys: string, what: string];
  const groups: { title: string; rows: Row[] }[] = $derived([
    {
      title: 'Photos',
      rows: [
        ...(standalone
          ? ([['E / G', 'back to your photos']] as Row[])
          : ([
              ['G', 'Immich grid'],
              ['E', 'Immich photo'],
            ] as Row[])),
        ['← / →', 'previous / next photo'],
        ['↑ / ↓', 'previous / next stack'],
        ['C', 'compare'],
        ['Ctrl+click / ⇧+click', 'select in the filmstrip'],
        ['0 – 5', 'stars'],
        ['P / X / U', 'pick / reject / neither'],
      ],
    },
    {
      title: 'View',
      rows: [
        ['\\', 'before / after'],
        ['J', 'clipping'],
        ['Alt+drag a slider', 'clipping while dragging'],
        ['Z / double-click', 'zoom 1:1'],
        ['Ctrl+wheel', 'zoom'],
      ],
    },
    {
      title: 'Tools',
      rows: [
        ['R', 'crop'],
        ['⇧+T', 'Guided Upright'],
        ['Q', 'spot removal'],
        ['W', 'white balance picker'],
        ['⇧+W', 'masking'],
        ['M / ⇧+M', 'linear / radial gradient'],
        ['K', 'brush'],
        ['⇧+K', 'polygon'],
        ['[ / ]', 'brush size'],
      ],
    },
    {
      title: 'Edit',
      rows: [
        ['Ctrl+Z', 'undo'],
        ['Ctrl+⇧+Z / Ctrl+Y', 'redo'],
        ['Ctrl+S', 'save'],
        ["Ctrl+'", 'virtual copy'],
        ['Ctrl+⇧+C', 'copy settings'],
        ['Ctrl+⇧+V', 'paste settings'],
        ['Ctrl+U', 'auto tone'],
        ['Ctrl+⇧+U', 'auto white balance'],
      ],
    },
  ]);

  /** "Ctrl+⇧+Z / Ctrl+Y" as key caps with the joins between them. */
  const parts = (keys: string) => keys.split(/( \/ |\+| – )/).filter(Boolean);
  const isJoin = (p: string) => p === '+' || p === ' / ' || p === ' – ';
  /** "click", "double-click", "wheel", "drag a slider": mouse actions, not keys. */
  const isWord = (p: string) => /^[a-z][a-z -]+$/.test(p);

  function onKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === '?') {
      e.preventDefault();
      onClose();
    }
  }

  function autofocus(node: HTMLElement) {
    queueMicrotask(() => node.focus());
  }
</script>

<div class="backdrop" role="presentation" onclick={onClose} onkeydown={onKey}>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="keys-title" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={onKey} use:autofocus>
    <header>
      <h2 id="keys-title">Keyboard shortcuts</h2>
      <button class="close" onclick={onClose} aria-label="Close">✕</button>
    </header>
    <div class="groups">
      {#each groups as g (g.title)}
        <section>
          <h3>{g.title}</h3>
          <dl>
            {#each g.rows as [keys, what] (keys)}
              <dt>
                {#each parts(keys) as p, i (i)}
                  {#if isJoin(p)}<span class="join">{p.trim()}</span>{:else if isWord(p)}<span class="word">{p}</span>{:else}<kbd>{p}</kbd>{/if}
                {/each}
              </dt>
              <dd>{what}</dd>
            {/each}
          </dl>
        </section>
      {/each}
    </div>
    <p class="note">On a Mac, Ctrl is ⌘ and Alt is ⌥.</p>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 110;
    background: rgba(0, 0, 0, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog {
    width: 720px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 32px);
    overflow: auto;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 14px 18px 16px;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
    outline: none;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }
  h2 {
    margin: 0;
    font-size: 14px;
    color: var(--text-bright);
  }
  .close {
    padding: 2px 8px;
    background: none;
    border-color: transparent;
  }
  .groups {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 6px 28px;
  }
  h3 {
    margin: 10px 0 6px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-dim);
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 5px 14px;
    margin: 0;
    align-items: center;
  }
  dt {
    display: flex;
    align-items: center;
    gap: 3px;
    white-space: nowrap;
  }
  dd {
    margin: 0;
    color: var(--text);
  }
  .join,
  .word {
    color: var(--text-dim);
    font-size: 11px;
  }
  .note {
    margin: 14px 0 0;
    color: var(--text-dim);
    font-size: 11px;
  }
</style>
