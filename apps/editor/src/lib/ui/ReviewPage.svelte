<script lang="ts">
  // The cull view Immich's "Cull with immich-raw" button opens (?review=<key>; ?cull=<key>, the old
  // auto-stack page, opens it on Stacks): the selected photos, one item per capture (RAW, camera
  // JPEG and edits together), in a grid, one large (loupe) or two side by side (compare). Keys as
  // in the editor's filmstrip (P pick, X reject, U neither, 0-5 stars) plus K keep, D mark for
  // deletion, Delete to trash. With the culler (AI), "Stacks" stacks bursts and picks the best
  // (auto-stack), and its verdicts show on every photo: the stack, best / runner-up / set aside and
  // why, close calls, and the marks for deletion (too dark, too bright, unsharp).
  import type { SelectionHandoff } from '@immich-raw/inject/handoff';
  import { onMount, tick } from 'svelte';
  import { readHandoff } from '../handoff.ts';
  import { apiUrl, getSession, initApi } from '../immich/api.ts';
  import type { FlagAction } from '../immich/shot-flags.ts';
  import { badgeFor, describeMetrics } from '../immich/cull-view.ts';
  import type { CullerStatus, CullRun } from '../immich/culler.ts';
  import { loadReview, makeBestOf, ReviewActions } from '../review/immich.ts';
  import {
    collapseStacks,
    counts,
    FILTERS,
    fromReport,
    MARK_LABEL,
    markDetail,
    markOf,
    nextUnreviewed,
    stackMarks,
    visible,
    type Capture,
    type ReviewFilter,
    type ReviewItem,
  } from '../review/review.ts';
  import AutoStackPanel from './AutoStackPanel.svelte';
  import { previewUrl, thumbUrl } from './images.ts';

  type View = 'grid' | 'loupe' | 'compare' | 'stacks';

  const params = new URLSearchParams(location.search);
  const handoffKey = params.get('review') ?? params.get('cull') ?? '';

  let status = $state<'loading' | 'auth' | 'ready' | 'error'>('loading');
  let handoff = $state.raw<SelectionHandoff | null>(null);
  let error = $state('');
  let root = $state('Culling');
  /** How many of the selected photos could be read. */
  let found = $state(0);
  let items = $state.raw<ReviewItem[]>([]);
  let filter = $state<ReviewFilter>('all');
  let currentId = $state<string | null>(null);
  let view = $state<View>(params.has('cull') ? 'stacks' : 'grid');
  let culler = $state.raw<CullerStatus | null>(null);
  /** Only the shot in front of each stack (S). */
  let collapsed = $state(false);
  let zoomed = $state(false);
  let origin = $state<[number, number]>([0.5, 0.5]);
  let clipping = $state(false);
  let notice = $state('');
  let busy = $state(false);
  let confirmAsk = $state<{ text: string; button: string; run: () => Promise<void> } | null>(null);
  let lastTrash = $state.raw<{ ids: string[]; items: ReviewItem[] } | null>(null);
  let grid = $state<HTMLElement>();
  let actions: ReviewActions | null = null;

  const backUrl = $derived(handoff?.returnPath ?? '/');
  const marks = $derived(stackMarks(items));
  const shown = $derived(collapsed ? collapseStacks(visible(items, filter), marks) : visible(items, filter));
  const tally = $derived(counts(items));
  const index = $derived(Math.max(0, shown.findIndex((i) => i.capture.id === currentId)));
  const current = $derived(shown[index] ?? null);
  const partner = $derived(shown[index + 1] ?? null);
  const markedShown = $derived(filter === 'marked' ? shown : []);

  onMount(async () => {
    document.title = 'Cull · immich-raw';
    initApi();
    handoff = readHandoff(handoffKey);
    try {
      if (!(await getSession())) {
        status = 'auth';
        return;
      }
      if (!handoff?.ids.length) throw new Error('Nothing to cull. Select photos in Immich and click the cull button again.');
      const loaded = await loadReview(handoff.ids);
      if (!loaded.items.length) throw new Error('The selected photos could not be read from Immich.');
      root = loaded.root;
      items = loaded.items;
      culler = loaded.culler;
      found = loaded.found;
      if (view === 'stacks' && !culler) view = 'grid';
      actions = new ReviewActions(root, (id) => items.find((i) => i.capture.id === id)?.capture);
      currentId = items[0]!.capture.id;
      status = 'ready';
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      status = 'error';
    }
  });

  // ---- what the keys do -------------------------------------------------------------------------

  function update(ids: string[], change: (i: ReviewItem) => ReviewItem) {
    const set = new Set(ids);
    items = items.map((i) => (set.has(i.capture.id) ? change(i) : i));
  }

  /** Runs an Immich change; on failure the photos are read again so the screen shows the truth. */
  async function act(label: string, work: () => Promise<void>) {
    busy = true;
    try {
      await work();
      notice = label;
    } catch (e) {
      notice = `${label} failed: ${e instanceof Error ? e.message : String(e)}`;
      if (handoff) items = (await loadReview(handoff.ids).catch(() => ({ items }))).items;
    } finally {
      busy = false;
    }
  }

  function flag(target: ReviewItem[], action: FlagAction) {
    const ids = target.map((i) => i.capture.id);
    update(ids, (i) => {
      const c: Capture = { ...i.capture };
      const tags = { ...i.tags };
      if (action.kind === 'rate') c.rating = action.rating > 0 ? action.rating : null;
      // Pick and U take every reject tag off, the culler's too.
      if (action.kind === 'pick') [c.favorite, tags.rejected, tags.ownReject] = [true, false, false];
      if (action.kind === 'reject') [c.favorite, tags.rejected, tags.ownReject] = [false, true, true];
      if (action.kind === 'clear') [c.favorite, tags.rejected, tags.ownReject] = [false, false, false];
      return { ...i, capture: c, tags };
    });
    const label = action.kind === 'rate' ? (action.rating ? `${action.rating} ★` : 'Stars off') : action.kind === 'pick' ? 'Picked' : action.kind === 'reject' ? 'Rejected' : 'Neither picked nor rejected';
    void act(label, () => actions!.flag(target.map((i) => i.capture), action));
  }

  function keep(target: ReviewItem[]) {
    const on = !target.every((i) => i.tags.kept);
    update(
      target.map((i) => i.capture.id),
      (i) => (on ? { ...i, tags: { ...i.tags, kept: true, userMark: false, mark: null }, suggested: null } : { ...i, tags: { ...i.tags, kept: false } }),
    );
    void act(on ? 'Kept: never marked for deletion again' : 'Keep taken off', () => actions!.keep(target.map((i) => i.capture), on));
  }

  function mark(target: ReviewItem[]) {
    const on = !target.every((i) => markOf(i) !== null);
    update(
      target.map((i) => i.capture.id),
      (i) => (on ? { ...i, tags: { ...i.tags, userMark: true, kept: false } } : { ...i, tags: { ...i.tags, userMark: false, mark: null }, suggested: null }),
    );
    void act(on ? 'Marked for deletion' : 'Mark taken off', () => actions!.mark(target.map((i) => i.capture), on));
  }

  function askTrash(target: ReviewItem[]) {
    if (!target.length) return;
    const files = target.reduce((n, i) => n + i.capture.fileIds.length, 0);
    const what = target.length === 1 ? `"${target[0]!.capture.name}"` : `${target.length} photos`;
    confirmAsk = {
      text: `Move ${what} to Immich's trash (${files} file${files === 1 ? '' : 's'}: RAW, camera JPEG and edits)? You can undo it here, or restore from Immich's trash.`,
      button: 'Move to trash',
      run: async () => {
        const gone = new Set(target.map((i) => i.capture.id));
        const nextId = shown.slice(index).find((i) => !gone.has(i.capture.id))?.capture.id ?? shown.findLast((i) => !gone.has(i.capture.id))?.capture.id ?? null;
        await act(`Moved ${what} to the trash`, async () => {
          const ids = await actions!.trash(target.map((i) => i.capture));
          lastTrash = { ids, items: target };
          items = items.filter((i) => !gone.has(i.capture.id));
          currentId = nextId;
          if (!items.length) view = 'grid';
        });
      },
    };
  }

  async function undoTrash() {
    const t = lastTrash;
    if (!t) return;
    await act('Brought back from the trash', async () => {
      await actions!.restore(t.ids);
      items = [...items, ...t.items].sort((a, b) => a.capture.taken - b.capture.taken);
      lastTrash = null;
      currentId = t.items[0]!.capture.id;
    });
  }

  /** Reads the photos again (after the culler changed stacks, tags or marks), keeping the place. */
  async function refresh() {
    if (!handoff) return;
    const loaded = await loadReview(handoff.ids).catch(() => null);
    if (!loaded) return;
    items = loaded.items;
    culler = loaded.culler;
    if (!items.some((i) => i.capture.id === currentId)) currentId = items[0]?.capture.id ?? null;
  }

  /** A result of the Stacks view: a preview shows on the photos as suggestions; an applied run is read back from Immich. */
  function onRun(run: CullRun | null, stacked: boolean) {
    if (!run || stacked) {
      void refresh();
      return;
    }
    const { ai, marks: found } = fromReport(run.report, true);
    items = items.map((i) => ({
      ...i,
      ai: i.capture.fileIds.map((id) => ai.get(id)).find(Boolean) ?? i.ai ?? null,
      suggested: i.capture.fileIds.map((id) => found.get(id)).find(Boolean) ?? null,
    }));
    const n = items.filter((i) => i.suggested && !i.tags.mark && !i.tags.userMark && !i.tags.kept).length;
    const toDelete = n ? `, and ${n} more photo${n === 1 ? '' : 's'} to delete,` : '';
    notice = `Preview: the proposed stacks and best shots${toDelete} show on the photos (dashed). Nothing changed in Immich yet.`;
  }

  /** B: this shot goes in front of its stack. */
  function makeBest(i: ReviewItem | null) {
    const ai = i?.ai;
    if (!i || !ai || ai.preview || ai.role === 'best') return;
    void act('Made the best of its stack', async () => {
      await makeBestOf(ai.groupId, i.capture);
      await refresh();
    });
  }

  function setFilter(f: ReviewFilter) {
    filter = f;
    const list = visible(items, f);
    if (!list.some((i) => i.capture.id === currentId)) currentId = list[0]?.capture.id ?? null;
  }

  async function go(to: number) {
    if (!shown.length) return;
    const i = Math.max(0, Math.min(shown.length - 1, to));
    currentId = shown[i]!.capture.id;
    zoomed = false;
    await tick();
    grid?.querySelector<HTMLElement>(`[data-id="${currentId}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function columns(): number {
    const first = grid?.querySelector<HTMLElement>('.cell');
    if (!grid || !first) return 1;
    return Math.max(1, Math.round(grid.clientWidth / first.offsetWidth));
  }

  function onKey(e: KeyboardEvent) {
    if (status !== 'ready' || view === 'stacks' || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement)?.closest('input, select, textarea')) return;
    if (confirmAsk) {
      if (e.key === 'Escape') confirmAsk = null;
      return;
    }
    const cur = current ? [current] : [];
    const k = e.key;
    let handled = true;
    if (k === 'ArrowRight') void go(index + 1);
    else if (k === 'ArrowLeft') void go(index - 1);
    else if (k === 'ArrowDown') void go(index + (view === 'grid' ? columns() : 1));
    else if (k === 'ArrowUp') void go(index - (view === 'grid' ? columns() : 1));
    else if (k === 'Home') void go(0);
    else if (k === 'End') void go(shown.length - 1);
    else if (k === 'Tab') void go(nextUnreviewed(shown, index));
    else if (k === ' ' || k === 'Enter') view = view === 'grid' ? 'loupe' : 'grid';
    else if (k === 'Escape') {
      if (zoomed) zoomed = false;
      else view = 'grid';
    } else if (k === 'g' || k === 'G') view = 'grid';
    else if (k === 'c' || k === 'C') view = view === 'compare' ? 'loupe' : 'compare';
    else if (k === 'z' || k === 'Z') {
      if (view === 'grid') view = 'loupe';
      zoomed = !zoomed;
    } else if (k === 'j' || k === 'J') clipping = !clipping;
    else if (/^[0-5]$/.test(k)) flag(cur, { kind: 'rate', rating: Number(k) });
    else if (k === 'p' || k === 'P') flag(cur, { kind: 'pick' });
    else if (k === 'x' || k === 'X') flag(cur, { kind: 'reject' });
    else if (k === 'u' || k === 'U') flag(cur, { kind: 'clear' });
    else if (k === 'k' || k === 'K') keep(cur);
    else if (k === 'b' || k === 'B') makeBest(current);
    else if (k === 's' || k === 'S') collapsed = !collapsed;
    else if (k === 'd' || k === 'D') mark(cur);
    else if (k === 'Delete' || k === 'Backspace') askTrash(cur);
    else handled = false;
    if (handled) e.preventDefault();
  }

  function zoomAt(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    origin = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    zoomed = !zoomed;
  }

  // ---- histogram and clipping of the photo in the loupe --------------------------------------------

  let histogram = $state<number[] | null>(null);
  let clipCanvas = $state<HTMLCanvasElement>();
  let analysed: string | null = null;

  $effect(() => {
    const id = view !== 'grid' ? current?.capture.showId : null;
    if (!id || id === analysed) return;
    analysed = id;
    histogram = null;
    void analyse(id);
  });

  async function analyse(id: string) {
    try {
      const blob = await (await fetch(previewUrl(id), { credentials: 'same-origin' })).blob();
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d')!;
      g.drawImage(bmp, 0, 0, w, h);
      const px = g.getImageData(0, 0, w, h);
      if (analysed !== id) return;
      const bins = new Array(64).fill(0);
      const over = new ImageData(w, h);
      for (let i = 0; i < px.data.length; i += 4) {
        const [r, gg, b] = [px.data[i]!, px.data[i + 1]!, px.data[i + 2]!];
        bins[Math.min(63, Math.floor((0.2126 * r + 0.7152 * gg + 0.0722 * b) / 4))]++;
        if (Math.max(r, gg, b) >= 250) over.data.set([255, 40, 40, 200], i);
        else if (Math.max(r, gg, b) <= 4) over.data.set([40, 120, 255, 200], i);
      }
      const peak = Math.max(...bins);
      histogram = bins.map((v) => v / peak);
      await tick();
      if (clipCanvas) {
        clipCanvas.width = w;
        clipCanvas.height = h;
        clipCanvas.getContext('2d')!.putImageData(over, 0, 0);
      }
    } catch {
      histogram = null;
    }
  }

  const fullUrl = (id: string) => apiUrl(`/assets/${id}/thumbnail?size=fullsize`);

  function stars(n: number | null) {
    return n ? '★'.repeat(n) : '';
  }
</script>

<svelte:window onkeydown={onKey} />

{#snippet badges(i: ReviewItem)}
  {@const m = markOf(i)}
  {@const ai = i.ai ? badgeFor(i.ai) : null}
  {@const st = marks.get(i.capture.id)}
  <span class="badges">
    {#if st}<span class="b stack" style:--hue={st.hue} title={collapsed ? `Stack of ${st.size} (S shows all)` : `Shot ${st.index} of ${st.size} in this stack`}>{collapsed ? `▣ ${st.size}` : `${st.index}/${st.size}`}</span>{/if}
    {#if ai}<span class="b ai {ai.tone}" class:suggested={i.ai?.preview} title={`AI: ${ai.label}${i.ai?.preview ? ' (preview)' : ''}`}>{ai.icon}</span>{/if}
    {#if i.capture.favorite}<span class="b pick" title="Picked">♥</span>{/if}
    {#if i.tags.ownReject || (i.tags.rejected && i.ai?.role !== 'rejected')}<span class="b reject" title={i.tags.ownReject ? 'Rejected by you' : 'Rejected'}>✕</span>{/if}
    {#if i.capture.rating}<span class="b stars" title="{i.capture.rating} stars">{stars(i.capture.rating)}</span>{/if}
    {#if i.tags.kept}<span class="b keep" title="Kept: never marked for deletion">✓</span>{/if}
    {#if m}<span class="b mark" class:suggested={!i.tags.userMark && !i.tags.mark} title={m === 'user' ? MARK_LABEL.user : `${MARK_LABEL[m]}: ${markDetail(m, i.suggested?.metrics)}${!i.tags.mark ? ' (suggested, not tagged yet)' : ''}`}>🗑 {MARK_LABEL[m]}</span>{/if}
  </span>
{/snippet}

{#snippet photo(i: ReviewItem)}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="frame" onclick={zoomAt} title="Click to zoom (Z)">
    <img
      src={zoomed ? fullUrl(i.capture.showId) : previewUrl(i.capture.showId)}
      alt={i.capture.name}
      draggable="false"
      style:transform={zoomed ? 'scale(3)' : 'none'}
      style:transform-origin={`${origin[0] * 100}% ${origin[1] * 100}%`}
    />
    {#if clipping && i === current && !zoomed}<canvas class="clip" bind:this={clipCanvas}></canvas>{/if}
  </div>
  <div class="caption">
    <span class="fname">{i.capture.name}</span>
    {#if i.capture.fileIds.length > 1}<span class="dim">+{i.capture.fileIds.length - 1} file{i.capture.fileIds.length > 2 ? 's' : ''}</span>{/if}
    {@render badges(i)}
  </div>
{/snippet}

<div class="page">
  <header>
    <a class="back" href={backUrl} title="Back to Immich">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z" /></svg>
    </a>
    <span class="name">immich-raw</span>
    <span class="dim">Cull</span>
    {#if status === 'ready'}
      <nav class="filters" aria-label="Show">
        {#each FILTERS.filter((f) => !f.ai || culler) as f (f.id)}
          <button class:active={filter === f.id} onclick={() => setFilter(f.id)} disabled={f.id !== 'all' && !tally[f.id] && filter !== f.id}>{f.label} <span class="n">{tally[f.id]}</span></button>
        {/each}
      </nav>
      <span class="spacer"></span>
      <button class="collapse" class:active={collapsed} onclick={() => (collapsed = !collapsed)} title="Show only the shot in front of each stack (S)">Collapse stacks</button>
      <div class="views" role="group" aria-label="View">
        <button class:active={view === 'grid'} onclick={() => (view = 'grid')} title="Grid (G)">Grid</button>
        <button class:active={view === 'loupe'} onclick={() => (view = 'loupe')} title="One photo (Space)">Loupe</button>
        <button class:active={view === 'compare'} onclick={() => (view = 'compare')} title="This photo and the next side by side (C)">Compare</button>
        {#if culler}
          <button class:active={view === 'stacks'} onclick={() => (view = 'stacks')} title="AI: stack bursts and re-takes, pick the best of each, mark photos to delete (auto-stack)">✦ Stacks</button>
        {/if}
      </div>
    {/if}
  </header>

  {#if status === 'loading'}
    <main class="center"><p class="dim">Loading…</p></main>
  {:else if status === 'auth'}
    <main class="center">
      <div class="card">
        <h2>Log in to Immich first</h2>
        <p>The cull view uses your Immich session. <a href="/auth/login">Open Immich</a>, log in, then select the photos again.</p>
      </div>
    </main>
  {:else if status === 'error'}
    <main class="center">
      <div class="card">
        <h2>Can't cull</h2>
        <p>{error}</p>
        <a class="button" href={backUrl}>Back to Immich</a>
      </div>
    </main>
  {:else}
    <div class="bar">
      <span class="dim">{shown.length ? `${index + 1} of ${shown.length}` : 'Nothing here'} · {tally.all - tally.unreviewed} of {tally.all} decided</span>
      {#if handoff && handoff.expected > found}<span class="dim">· {handoff.expected - found} selected photos could not be read</span>{/if}
      {#if notice}<span class="notice" role="status">{notice}</span>{/if}
      {#if lastTrash}<button class="small" onclick={undoTrash} disabled={busy}>Undo trash</button>{/if}
      <span class="spacer"></span>
      {#if markedShown.length}
        <button class="danger" onclick={() => askTrash(markedShown)} disabled={busy}>Move all {markedShown.length} shown to trash…</button>
      {/if}
      <span class="keys dim">P pick · X reject · U neither · 0–5 stars · K keep · D mark · Del trash · Tab next undecided · Z zoom · J clipping</span>
    </div>

    {#if view === 'stacks' && culler && handoff}
      <main class="stacks-view">
        <AutoStackPanel {handoff} {handoffKey} {culler} {onRun} />
      </main>
    {:else if !shown.length}
      <main class="center"><p class="dim">No photos {filter === 'all' ? 'left' : `in "${FILTERS.find((f) => f.id === filter)?.label}"`}.</p></main>
    {:else if view === 'grid'}
      <main class="grid" bind:this={grid}>
        {#each shown as i, n (i.capture.id)}
          {@const st = marks.get(i.capture.id)}
          <button class="cell" class:current={i.capture.id === currentId} class:dimmed={i.tags.rejected || i.ai?.role === 'rejected'} class:stacked={!!st} style:--hue={st?.hue} data-id={i.capture.id} onclick={() => (currentId = i.capture.id)} ondblclick={() => ((currentId = i.capture.id), (view = 'loupe'))} aria-label={`${n + 1}: ${i.capture.name}`}>
            <img src={thumbUrl(i.capture.showId)} alt="" loading="lazy" draggable="false" />
            {@render badges(i)}
          </button>
        {/each}
      </main>
    {:else}
      <main class="stage" class:two={view === 'compare' && partner}>
        {#if current}
          <section class="pane">{@render photo(current)}</section>
        {/if}
        {#if view === 'compare' && partner}
          <section class="pane">{@render photo(partner)}</section>
        {/if}
        {#if current}
          {@const m = markOf(current)}
          <aside class="info">
            {#if histogram}
              <div class="histo" title="Brightness of the preview (J shows clipped parts: red blown, blue black)">
                {#each histogram as v, k (k)}<span style:height={`${Math.max(1, v * 100)}%`} class:edge={k === 0 || k === 63}></span>{/each}
              </div>
            {/if}
            {#if current.ai}
              {@const ab = badgeFor(current.ai)}
              <div class="ai-info">
                <p class="ai-head">{ab?.icon} AI: {ab?.label}{current.ai.groupSize ? ` (${current.ai.rank} of ${current.ai.groupSize})` : ''}{current.ai.preview ? ' · preview' : ''}</p>
                {#each describeMetrics(current.ai) as line (line)}<p class="dim small">{line}</p>{/each}
                {#if !current.ai.preview && current.ai.role !== 'best' && current.ai.role !== 'bracket'}
                  <button onclick={() => makeBest(current)} title="Put this shot in front of its stack (B)">★ Make best</button>
                {/if}
              </div>
            {/if}
            {#if m}
              <p class="why">🗑 {MARK_LABEL[m]}{m !== 'user' ? `: ${markDetail(m, current.suggested?.metrics)}` : ''}{m !== 'user' && !current.tags.mark ? ' (suggested)' : ''}</p>
            {/if}
            <div class="acts">
              <button onclick={() => flag([current], { kind: 'pick' })} title="Pick (P)">♥ Pick</button>
              <button onclick={() => flag([current], { kind: 'reject' })} title="Reject (X)">✕ Reject</button>
              <button onclick={() => keep([current])} class:active={current.tags.kept} title="Keep: never marked for deletion (K)">✓ Keep</button>
              <button onclick={() => mark([current])} class:active={!!m} title="Mark for deletion, or take the mark off (D)">🗑 Mark</button>
              <button class="danger" onclick={() => askTrash([current])} title="Move to Immich's trash (Delete)">Trash…</button>
            </div>
          </aside>
        {/if}
      </main>
    {/if}
  {/if}

  {#if confirmAsk}
    <div class="scrim">
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-text">
        <p id="confirm-text">{confirmAsk.text}</p>
        <div class="row">
          <button onclick={() => (confirmAsk = null)}>Cancel</button>
          <button
            class="danger"
            onclick={() => {
              const a = confirmAsk!;
              confirmAsk = null;
              void a.run();
            }}>{confirmAsk.button}</button
          >
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .page {
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--bg-view);
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    padding: 0 12px;
    background: var(--panel);
    border-bottom: 1px solid #111;
    flex-wrap: wrap;
  }
  .back {
    display: inline-flex;
    padding: 6px;
    border-radius: 4px;
    color: var(--text);
  }
  .back:hover {
    background: var(--panel-2);
  }
  .name {
    color: var(--text-bright);
    font-weight: 600;
  }
  .dim {
    color: var(--text-dim);
  }
  .spacer {
    flex: 1;
  }
  .filters,
  .views {
    display: flex;
    gap: 2px;
    flex-wrap: wrap;
  }
  .filters button,
  .views button {
    background: transparent;
    border: 1px solid transparent;
  }
  .filters button.active,
  .views button.active,
  .acts button.active {
    border-color: var(--accent, #4a90d9);
    color: var(--text-bright);
  }
  .n {
    color: var(--text-dim);
    margin-left: 2px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--line);
    flex-wrap: wrap;
    min-height: 34px;
  }
  .notice {
    color: var(--text-bright);
  }
  .keys {
    font-size: 11px;
  }
  main {
    flex: 1;
    min-height: 0;
  }
  .center {
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 32px 16px;
  }
  .card {
    width: 460px;
    max-width: 100%;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 16px 18px;
  }
  .card h2 {
    margin: 0 0 8px;
    font-size: 14px;
    color: var(--text-bright);
  }
  .grid {
    overflow: auto;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 6px;
    padding: 8px;
    align-content: start;
  }
  .cell {
    position: relative;
    aspect-ratio: 3 / 2;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 4px;
    background: #000;
    overflow: hidden;
  }
  .cell img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .cell.current {
    border-color: var(--accent, #4a90d9);
  }
  .cell.dimmed img {
    opacity: 0.45;
  }
  .cell .badges {
    position: absolute;
    left: 4px;
    bottom: 4px;
    right: 4px;
  }
  .badges {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    font-size: 11px;
  }
  .b {
    background: rgba(0, 0, 0, 0.7);
    border-radius: 3px;
    padding: 0 4px;
    color: #fff;
  }
  .b.pick {
    color: #ff6b8a;
  }
  .b.reject {
    color: #ff8080;
  }
  .b.stars {
    color: #ffd24a;
  }
  .b.keep {
    color: #7ddc7d;
  }
  .b.stack {
    background: hsl(var(--hue) 55% 32%);
  }
  .b.ai.best {
    color: #ffd54a;
  }
  .b.ai.rejected {
    background: rgba(200, 50, 50, 0.85);
  }
  .b.ai.suggested {
    outline: 1px dashed #ccc;
  }
  .cell.stacked {
    border-top: 3px solid hsl(var(--hue) 60% 50%);
  }
  .cell.stacked.current {
    border-color: var(--accent, #4a90d9);
    border-top-color: hsl(var(--hue) 60% 50%);
  }
  .stacks-view {
    overflow: auto;
    display: flex;
    justify-content: center;
    padding: 24px 16px;
  }
  .ai-info p {
    margin: 2px 0;
  }
  .ai-head {
    color: var(--text-bright);
  }
  .small {
    font-size: 12px;
  }
  .b.mark {
    background: #8a1f1f;
  }
  .b.mark.suggested {
    background: rgba(138, 31, 31, 0.55);
    outline: 1px dashed #e88;
  }
  .stage {
    display: grid;
    grid-template-columns: 1fr 240px;
    gap: 8px;
    padding: 8px;
    min-height: 0;
  }
  .stage.two {
    grid-template-columns: 1fr 1fr 240px;
  }
  .pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .frame {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background: #000;
    cursor: zoom-in;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .frame img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    transition: transform 0.08s;
  }
  .clip {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
  }
  .caption {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 4px 2px;
    flex-wrap: wrap;
  }
  .fname {
    color: var(--text-bright);
  }
  .info {
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow: auto;
  }
  .histo {
    display: flex;
    align-items: flex-end;
    height: 70px;
    gap: 1px;
    background: #111;
    padding: 2px;
    border-radius: 3px;
  }
  .histo span {
    flex: 1;
    background: #9aa;
  }
  .histo span.edge {
    background: #e66;
  }
  .why {
    margin: 0;
    color: #f0a0a0;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .danger {
    background: #7a1f1f;
    color: #fff;
  }
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10;
  }
  .dialog {
    width: 420px;
    max-width: calc(100% - 32px);
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 16px;
  }
  .dialog .row {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  @media (max-width: 800px) {
    .stage,
    .stage.two {
      grid-template-columns: 1fr;
    }
    .keys {
      display: none;
    }
  }
</style>
