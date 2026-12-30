<script lang="ts">
  // The standalone editor's first page (?local, standalone/mode.ts): the photos kept in this
  // browser, and Add photos (or a drop) to add RAWs and photos from this device. A photo opens in
  // the editor; its saved edit shows here once the editor has drawn it.
  import type { AssetResponseDto } from '@immich/sdk';
  import { setLibRawUrl } from '@immich-raw/decoder';
  import { onMount } from 'svelte';
  import { savedShows } from '../drafts/draft-store.ts';
  import { captureTime, shotSettings } from '../immich/context.ts';
  import { storedEdit } from '../immich/copies.ts';
  import { readView } from '../immich/view-cache.ts';
  import { MANUAL_URL } from '../manual.ts';
  import { ACCEPT, importPhotos } from '../standalone/import.ts';
  import { APP_NAME, STANDALONE_BUILD, localEditorUrl } from '../standalone/mode.ts';
  import { localStore } from '../standalone/store.ts';

  interface Item {
    asset: AssetResponseDto;
    /** The saved edit's look (the editor's last picture of it), else the photo's own preview. */
    url: string | null;
    /** Which picture `url` is: the saved edit's look or the photo's own. */
    look: 'edit' | 'photo';
    edited: boolean;
    copies: number;
  }

  const store = localStore();
  const LICENSES_URL = `${import.meta.env.BASE_URL}licenses.txt`;
  let items = $state<Item[]>([]);
  let status = $state<'loading' | 'ready' | 'error'>('loading');
  let error = $state('');
  let adding = $state<{ index: number; total: number; name: string } | null>(null);
  let note = $state('');
  let dragging = $state(false);
  let usage = $state('');
  let input: HTMLInputElement;
  const urls: string[] = [];

  async function itemOf(asset: AssetResponseDto): Promise<Item> {
    const meta = await store.getMetadata(asset.id).catch(() => []);
    const stored = storedEdit(meta, null);
    const view = stored ? await readView(asset.checksum).catch(() => null) : null;
    const kept = !!view && view.shows === savedShows(stored);
    const blob = kept ? view.image : await store.getFile(asset.id, 'thumbnail').catch(() => undefined);
    const url = blob ? URL.createObjectURL(blob) : null;
    if (url) urls.push(url);
    return { asset, url, look: kept ? 'edit' : 'photo', edited: !!stored, copies: meta.filter((m) => m.key.startsWith('raw-editor.copy.')).length };
  }

  async function refresh(): Promise<void> {
    const assets = (await store.listAssets()).sort((a, b) => captureTime(a) - captureTime(b) || a.originalFileName.localeCompare(b.originalFileName));
    for (const u of urls.splice(0)) URL.revokeObjectURL(u);
    items = await Promise.all(assets.map(itemOf));
    const est = await navigator.storage?.estimate?.().catch(() => null);
    usage = est?.usage ? `${formatBytes(est.usage)} of this browser's storage in use${est.quota ? ` (it allows about ${formatBytes(est.quota)})` : ''}.` : '';
  }

  onMount(() => {
    document.title = `Photos · ${APP_NAME}`;
    // Adding a RAW reads it with LibRaw, from where this site serves it (not always /immich-raw/).
    setLibRawUrl(`${import.meta.env.BASE_URL}libraw/index.js`);
    refresh()
      .then(() => {
        status = 'ready';
        // Back from the editor: show the photo that was open.
        const id = location.hash.slice(1);
        if (id) requestAnimationFrame(() => document.getElementById(`p-${id}`)?.scrollIntoView({ block: 'center' }));
      })
      .catch((e: unknown) => {
        error = e instanceof Error ? e.message : String(e);
        status = 'error';
      });
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
  });

  function formatBytes(n: number): string {
    if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
    if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
    return `${Math.max(1, Math.round(n / 1e3))} kB`;
  }

  async function add(files: File[]): Promise<void> {
    if (!files.length || adding) return;
    note = '';
    try {
      const result = await importPhotos(files, store, (index, total, name) => (adding = { index, total, name }));
      const skipped = result.skipped.map((s) => `${s.name}: ${s.reason}`);
      // One photo: straight into the editor.
      if (files.length === 1 && result.ids.length === 1) {
        location.href = localEditorUrl(result.ids[0]!);
        return;
      }
      const already = result.ids.length - result.added;
      note = [
        result.added ? `Added ${result.added} ${result.added === 1 ? 'photo' : 'photos'}.` : '',
        already ? `${already} ${already === 1 ? 'was' : 'were'} already here.` : '',
        skipped.length ? `Not added: ${skipped.join('; ')}.` : '',
      ]
        .filter(Boolean)
        .join(' ');
      await refresh();
    } catch (e) {
      note = `Adding failed: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      adding = null;
    }
  }

  function picked(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const files = [...(el.files ?? [])];
    el.value = '';
    void add(files);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    void add([...(e.dataTransfer?.files ?? [])]);
  }

  function onDragOver(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    dragging = true;
  }

  async function remove(item: Item) {
    const what = item.edited ? `${item.asset.originalFileName} and its edits` : item.asset.originalFileName;
    if (!confirm(`Remove ${what} from this browser? The file on your device stays.`)) return;
    try {
      await store.removePhoto(item.asset.id);
      await refresh();
    } catch (e) {
      note = `Removing failed: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  const stars = (a: AssetResponseDto) => {
    const r = a.exifInfo?.rating ?? 0;
    return r > 0 ? '★'.repeat(r) : '';
  };
</script>

<svelte:window ondragover={onDragOver} ondragleave={(e) => !e.relatedTarget && (dragging = false)} ondrop={onDrop} />

<div class="page" class:dragging>
  <header>
    <div class="title">
      <div class="name">{APP_NAME}</div>
      <div class="sub">Photos in this browser</div>
    </div>
    <div class="spacer"></div>
    {#if !STANDALONE_BUILD}
      <a class="link" href={import.meta.env.BASE_URL} title="The editor for photos in Immich">Use with Immich</a>
    {/if}
    <button class="primary" onclick={() => input.click()} disabled={!!adding}>Add photos…</button>
    <input bind:this={input} type="file" multiple accept={ACCEPT} onchange={picked} hidden />
    <a class="about" href={MANUAL_URL} target="_blank" rel="noopener" title="Manual: a guide for every feature, on GitHub" aria-label="Manual">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17v.5" /></svg>
    </a>
    <a class="about" href={LICENSES_URL} target="_blank" rel="noopener" title="immich-raw: licences and source code" aria-label="Licences and source code">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></svg>
    </a>
  </header>

  <main>
    {#if adding}
      <div class="bar">Adding {adding.index + 1} of {adding.total}: {adding.name}…</div>
    {:else if note}
      <div class="bar">
        <span>{note}</span>
        <button class="icon" aria-label="Dismiss" onclick={() => (note = '')}>✕</button>
      </div>
    {/if}

    {#if status === 'loading'}
      <p class="dim center">Loading…</p>
    {:else if status === 'error'}
      <div class="empty">
        <h2>This browser can't keep photos</h2>
        <p>{error}</p>
        <p class="dim">A private window, or blocked site data, stops the editor from storing photos.</p>
      </div>
    {:else if !items.length}
      <button class="empty drop" onclick={() => input.click()} disabled={!!adding}>
        <h2>Edit a RAW in your browser</h2>
        <p>Drop RAW files or photos here, or click to choose them.</p>
        <p class="dim">They stay on this device: the editor keeps them in this browser and uploads nothing. Export downloads the edited photo.</p>
        <p class="dim">RAWs from most cameras (ARW, CR2, CR3, NEF, RAF, ORF, RW2, DNG, …), and JPEG, PNG, WebP, AVIF and HEIC.</p>
      </button>
    {:else}
      <ul class="grid">
        {#each items as item (item.asset.id)}
          {@const a = item.asset}
          <li id="p-{a.id}">
            <a class="photo" href={localEditorUrl(a.id)} title="Edit {a.originalFileName}">
              {#if item.url}
                <img src={item.url} alt="" loading="lazy" data-look={item.look} />
              {:else}
                <span class="noimg">No preview</span>
              {/if}
            </a>
            <div class="meta">
              <div class="file" title={a.originalFileName}>{a.originalFileName}</div>
              <div class="dim shot">{[a.exifInfo?.model, ...shotSettings(a.exifInfo)].filter(Boolean).join(' · ')}</div>
              <div class="line">
                {#if item.edited}<span class="tag">edited</span>{/if}
                {#if item.copies}<span class="tag">+{item.copies} {item.copies === 1 ? 'copy' : 'copies'}</span>{/if}
                {#if a.isFavorite}<span class="pick" title="Pick">♥</span>{/if}
                {#if a.tags?.some((t) => /(^|\/)Rejected(\/|$)/.test(t.value))}<span class="reject" title="Rejected">✕</span>{/if}
                <span class="stars">{stars(a)}</span>
              </div>
            </div>
            <button class="icon remove" onclick={() => remove(item)} title="Remove from this browser" aria-label="Remove {a.originalFileName}">✕</button>
          </li>
        {/each}
      </ul>
      <p class="dim foot">
        {items.length} {items.length === 1 ? 'photo' : 'photos'} in this browser. {usage} Removing a photo here leaves the file on your device as it is. Clearing this site's data in the browser removes the photos and their edits.
      </p>
    {/if}
  </main>
  {#if dragging}<div class="dropzone">Drop to add the photos</div>{/if}
</div>

<style>
  .page {
    height: 100%;
    overflow: auto;
    background: var(--bg-view);
  }
  header {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 48px;
    padding: 0 12px;
    background: var(--panel);
    border-bottom: 1px solid #111;
  }
  .name {
    color: var(--text-bright);
    font-weight: 600;
  }
  .sub,
  .dim {
    color: var(--text-dim);
  }
  .spacer {
    flex: 1;
  }
  .link {
    color: var(--text-dim);
    text-decoration: none;
  }
  .link:hover {
    color: var(--text-bright);
  }
  .about {
    display: inline-flex;
    padding: 6px;
    border-radius: 4px;
    color: var(--text-dim);
  }
  .about:hover {
    color: var(--text-bright);
    background: var(--panel-2);
  }
  main {
    padding: 16px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 auto 12px;
    max-width: 900px;
    padding: 8px 12px;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 6px;
  }
  .bar span {
    flex: 1;
  }
  .center {
    text-align: center;
  }
  .empty {
    display: block;
    width: 560px;
    max-width: 100%;
    margin: 48px auto;
    padding: 32px 24px;
    text-align: center;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    font-size: 13px;
  }
  .empty.drop {
    border: 2px dashed var(--line);
  }
  .empty.drop:hover:not(:disabled) {
    border-color: var(--accent);
  }
  .empty h2 {
    margin: 0 0 12px;
    color: var(--text-bright);
    font-size: 18px;
    font-weight: 600;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 6px;
    overflow: hidden;
  }
  li:target {
    border-color: var(--accent);
  }
  .photo {
    display: flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 3 / 2;
    background: #0c0c0c;
  }
  .photo img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
  .noimg {
    color: var(--text-dim);
  }
  .meta {
    padding: 6px 8px 8px;
    min-width: 0;
  }
  .file,
  .shot {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .file {
    color: var(--text-bright);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .line {
    display: flex;
    gap: 6px;
    min-height: 17px;
    overflow: hidden;
    white-space: nowrap;
  }
  .tag {
    padding: 0 5px;
    border-radius: 3px;
    background: var(--panel-2);
    color: var(--text);
  }
  .pick {
    color: var(--ok);
  }
  .reject {
    color: var(--danger);
  }
  .stars {
    color: #f5c451;
  }
  .remove {
    position: absolute;
    top: 6px;
    right: 6px;
    padding: 2px 7px;
    opacity: 0;
    background: rgba(0, 0, 0, 0.6);
  }
  li:hover .remove,
  .remove:focus-visible {
    opacity: 1;
  }
  @media (pointer: coarse) {
    .remove {
      opacity: 1;
    }
  }
  .foot {
    margin: 16px 0 0;
  }
  .dropzone {
    position: fixed;
    inset: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 3px dashed var(--accent);
    border-radius: 12px;
    background: rgba(18, 18, 18, 0.85);
    color: var(--text-bright);
    font-size: 18px;
    pointer-events: none;
  }
</style>
