<script lang="ts">
  // The cull view Immich's "Cull with immich-raw" button opens (?review=<key>; ?cull=<key> too, the
  // old auto-stack link): the selected photos, one item per capture (RAW, camera JPEG and edits
  // together), in a grid, one large (loupe) or two side by side (compare). A stack is one place:
  // ← → go from photo to photo, ↑ ↓ through the stack's shots (best first), shown in the stack
  // column. Keys as in the editor's filmstrip (P pick, X reject, U neither, 0-5 stars) plus K keep,
  // D mark for deletion, Delete to trash. "Auto cull" (the culler, AI) stacks the bursts, picks the
  // best of each, sets weak shots aside and marks the photos to delete, as a preview: nothing goes to
  // Immich until "Save to Immich". Its stacks can be taken apart (Ctrl+Shift+G), a shot taken out
  // (O), and photos stacked by hand (Ctrl+G), in the preview or, saved, in Immich.
  import type { SelectionHandoff } from '@immich-raw/inject/handoff';
  import { onMount, tick } from 'svelte';
  import { readHandoff } from '../handoff.ts';
  import { apiUrl, getSession, initApi } from '../immich/api.ts';
  import type { FlagAction } from '../immich/shot-flags.ts';
  import { badgeFor, describeMetrics, describeRun, metricRows, runPhase, shortWhy } from '../immich/cull-view.ts';
  import { listRuns, loadCullOptions, saveCullOptions, stopRun, type CullerStatus, type CullFace, type CullOptions, type CullRun, type RunEdits, type RunSettings } from '../immich/culler.ts';
  import { loadReview, makeBestOf, previewCull, removeAutoCullData, removeAutoStacks, ReviewActions, RunStoppedError, saveCull, stackEntries, takeOut, undoCull, unstackEntry, type StackChange } from '../review/immich.ts';
  import {
    buildEntries,
    counts,
    FILTERS,
    frameIdOf,
    MARK_LABEL,
    markDetail,
    markOf,
    measuredInfo,
    mergeEdits,
    nextUnreviewed,
    previewItems,
    stackEdits,
    visible,
    withLiveStacks,
    withMeasured,
    type Capture,
    type Entry,
    type ReviewFilter,
    type ReviewItem,
  } from '../review/review.ts';
  import CullOptionsFields from './CullOptionsFields.svelte';
  import FaceStrip from './FaceStrip.svelte';
  import { previewUrl, thumbUrl } from './images.ts';
  import { manualPage } from '../manual.ts';

  type View = 'grid' | 'loupe' | 'compare';

  const params = new URLSearchParams(location.search);
  const handoffKey = params.get('review') ?? params.get('cull') ?? '';
  const undoKey = `immich-raw.cull-undo.${handoffKey}`;

  let status = $state<'loading' | 'auth' | 'ready' | 'error'>('loading');
  let handoff = $state.raw<SelectionHandoff | null>(null);
  let error = $state('');
  let root = $state('Culling');
  /** How many of the selected photos could be read. */
  let found = $state(0);
  let items = $state.raw<ReviewItem[]>([]);
  let filter = $state<ReviewFilter>('all');
  let currentId = $state<string | null>(null);
  /** The shot last looked at in each stack (by entry key): the one the stack shows. */
  let front = $state.raw<Record<string, string>>({});
  /** Photos chosen with Ctrl/Shift-click (capture ids), to stack or flag together. */
  let selected = $state.raw<ReadonlySet<string>>(new Set());
  let view = $state<View>('grid');
  let culler = $state.raw<CullerStatus | null>(null);
  /** Every shot of every stack in the grid (S), instead of one place per stack. */
  let expanded = $state(false);
  let zoomed = $state(false);
  let origin = $state<[number, number]>([0.5, 0.5]);
  /** The face zoomed in on (F, or a click on its close-up): which shot, which face. */
  let faceAt = $state<{ id: string; k: number } | null>(null);
  let clipping = $state(false);
  let notice = $state('');
  let busy = $state(false);
  /** A culler run going on: where it is. */
  let running = $state<string | null>(null);
  /** The Auto cull preview going on (Stop stops it), and whether it still waits for another run. */
  let activeRun = $state.raw<{ id: string; queued: boolean } | null>(null);
  let stopping = $state(false);
  let options = $state<CullOptions>(loadCullOptions());
  /** Auto cull also stacks the shots taken out of a stack before. */
  let force = $state(false);
  let showOptions = $state(false);
  /** The culler runs of this page that can be undone, newest last. */
  let undoable = $state.raw<string[]>([]);
  /** A question with its button (and maybe a second choice besides Cancel). */
  let confirmAsk = $state<{ text: string; button: string; run: () => Promise<void>; danger?: boolean; alt?: { button: string; run: () => Promise<void> } } | null>(null);
  /**
   * An Auto cull not saved to Immich yet: its run (saving applies exactly it), the photos it ran
   * on, and the stacks changed by hand on top of it. While it is on, the stacks shown are its.
   */
  let preview = $state.raw<{ run: CullRun; ids: string[]; force: boolean; edits: RunEdits } | null>(null);
  /** The captures in one of the culler's stacks in Immich, as last read (for the preview). */
  let cullerStacked = $state.raw<ReadonlySet<string>>(new Set());
  let lastTrash = $state.raw<{ ids: string[]; items: ReviewItem[] } | null>(null);
  let grid = $state<HTMLElement>();
  let actions: ReviewActions | null = null;

  const backUrl = $derived(handoff?.returnPath ?? '/');
  /** Opened from the editor's filmstrip: back goes to the editor. */
  const backLabel = $derived(backUrl.startsWith(import.meta.env.BASE_URL) ? 'Back to the editor' : 'Back to Immich');
  const entries = $derived(buildEntries(visible(items, filter)));
  const entryOf = $derived(new Map(entries.flatMap((e) => e.shots.map((i) => [i.capture.id, e] as const))));
  /** The shot a stack shows: the one on show, else the one last looked at, else its best. */
  const frontOf = (e: Entry) => e.shots.find((i) => i.capture.id === currentId) ?? e.shots.find((i) => i.capture.id === front[e.key]) ?? e.shots[0]!;
  /** What the grid shows and ← → go through: one shot per stack, or every shot (S). */
  const seq = $derived(expanded ? entries.flatMap((e) => e.shots) : entries.map(frontOf));
  const tally = $derived(counts(items));
  const current = $derived((currentId ? entryOf.get(currentId)?.shots.find((i) => i.capture.id === currentId) : null) ?? seq[0] ?? null);
  const currentEntry = $derived(current ? (entryOf.get(current.capture.id) ?? null) : null);
  const index = $derived(Math.max(0, current ? seq.indexOf(current) : 0));
  const stackPos = $derived(currentEntry && current ? currentEntry.shots.indexOf(current) : -1);
  const inStack = $derived(!!currentEntry && currentEntry.shots.length > 1);
  /** Any stack on show: the stack column stays open, also on single photos. */
  const hasStacks = $derived(entries.some((e) => e.shots.length > 1));
  /** The shot compared against in a stack (R), by stack: its best when compare opens. */
  let refs = $state.raw<Record<string, string>>({});
  const reference = $derived(inStack && currentEntry ? (currentEntry.shots.find((i) => i.capture.id === refs[currentEntry.key]) ?? currentEntry.shots[0]!) : null);
  /** The stack's other shots, which ↑ ↓ go through on the right while comparing. */
  const others = $derived(inStack && currentEntry ? currentEntry.shots.filter((i) => i !== reference) : []);
  /**
   * Compare: in a stack the reference stays on the left and the shot on show (↑ ↓) is on the right
   * (the first of the others while the reference is on show); else this photo and the next.
   */
  const pair = $derived<[ReviewItem | null, ReviewItem | null]>(
    reference ? [reference, current !== reference ? current : (others[0] ?? null)] : [current, seq[index + 1] ?? null],
  );
  const chosenEntries = $derived(entries.filter((e) => e.shots.some((i) => selected.has(i.capture.id))));
  const markedShown = $derived(filter === 'marked' ? seq : []);

  /** Closing or reloading the page with a preview not saved: the browser asks. */
  function onBeforeUnload(e: BeforeUnloadEvent) {
    if (preview) e.preventDefault();
  }

  onMount(async () => {
    document.title = 'Cull · immich-raw';
    initApi();
    handoff = readHandoff(handoffKey);
    try {
      undoable = JSON.parse(sessionStorage.getItem(undoKey) ?? '[]') as string[];
    } catch {
      undoable = [];
    }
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
      cullerStacked = stackedByCuller(items);
      culler = loaded.culler;
      found = loaded.found;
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
      notice = e instanceof RunStoppedError ? `${label} stopped. ${e.message === 'Stopped' ? 'Nothing changed in Immich.' : e.message}` : `${label} failed: ${e instanceof Error ? e.message : String(e)}`;
      await refresh();
    } finally {
      busy = false;
      running = null;
      activeRun = null;
      stopping = false;
    }
  }

  /** What the keys act on: the photos chosen with Ctrl/Shift-click, else the one on show. */
  function targets(): ReviewItem[] {
    if (selected.size) return items.filter((i) => selected.has(i.capture.id));
    return current ? [current] : [];
  }

  function flag(target: ReviewItem[], action: FlagAction) {
    if (!target.length) return;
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
    if (!target.length) return;
    const on = !target.every((i) => i.tags.kept);
    update(
      target.map((i) => i.capture.id),
      (i) => (on ? { ...i, tags: { ...i.tags, kept: true, userMark: false, mark: null } } : { ...i, tags: { ...i.tags, kept: false } }),
    );
    void act(on ? 'Kept: never marked for deletion again' : 'Keep taken off', () => actions!.keep(target.map((i) => i.capture), on));
  }

  function mark(target: ReviewItem[]) {
    if (!target.length) return;
    const on = !target.every((i) => markOf(i) !== null);
    update(
      target.map((i) => i.capture.id),
      (i) => (on ? { ...i, tags: { ...i.tags, userMark: true, kept: false } } : { ...i, tags: { ...i.tags, userMark: false, mark: null } }),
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
        const nextId = seq.slice(index).find((i) => !gone.has(i.capture.id))?.capture.id ?? seq.findLast((i) => !gone.has(i.capture.id))?.capture.id ?? null;
        await act(`Moved ${what} to the trash`, async () => {
          const ids = await actions!.trash(target.map((i) => i.capture));
          lastTrash = { ids, items: target };
          items = items.filter((i) => !gone.has(i.capture.id));
          selected = new Set();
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

  const stackedByCuller = (list: readonly ReviewItem[]) => new Set(list.filter((i) => i.ai?.groupId).map((i) => i.capture.id));

  /** Reads the photos again (after the culler changed stacks, tags or marks), keeping the place. A
   * preview not saved yet is shown on top again. */
  async function refresh() {
    if (!handoff) return;
    const loaded = await loadReview(handoff.ids).catch(() => null);
    if (!loaded) return;
    cullerStacked = stackedByCuller(loaded.items);
    items = preview?.run.report ? previewItems(loaded.items, preview.run.report, cullerStacked) : loaded.items;
    culler = loaded.culler;
    if (!items.some((i) => i.capture.id === currentId)) currentId = items[0]?.capture.id ?? null;
  }

  // ---- the AI: auto cull, and the stacks ------------------------------------------------------------

  function remember(run: CullRun | null) {
    if (!run || !(run.summary?.changes ?? 0)) return;
    undoable = [...undoable, run.id];
    try {
      sessionStorage.setItem(undoKey, JSON.stringify(undoable));
    } catch {
      // storage blocked: Undo works until the page is left
    }
  }

  /** Every file on the page: the selected photos with the rest of their stacks. */
  const fileIds = () => [...new Set(items.flatMap((i) => i.capture.fileIds))];

  /** Runs the preview (again) and shows its stacks; nothing changes in Immich. */
  async function runPreview(ids: string[], force: boolean, edits: RunEdits, settings?: RunSettings): Promise<CullRun> {
    const run = await previewCull(
      ids,
      options,
      force,
      edits,
      (r) => {
        running = `Auto cull: ${runPhase(r)}`;
        activeRun = r.status === 'queued' || r.status === 'running' ? { id: r.id, queued: r.status === 'queued' } : null;
        // Each shot's own measurements as soon as the culler has them; the report replaces them.
        if (r.partial?.items.length) items = withLiveStacks(withMeasured(items, r.partial.items), r.partial.items, cullerStacked);
      },
      settings,
    );
    const ignored = run.report?.edits?.ignored ?? [];
    if (ignored.length) throw new Error(`The culler couldn't: ${[...new Set(ignored.map((x) => x.why))].join('; ')}`);
    preview = { run, ids, force, edits };
    if (run.report) items = previewItems(items, run.report, cullerStacked);
    return run;
  }

  /** Stops the Auto cull preview going on; what it measured so far stays with the culler for the next one. */
  async function stopActive() {
    if (!activeRun || stopping) return;
    stopping = true;
    try {
      await stopRun(activeRun.id);
    } catch (e) {
      stopping = false;
      notice = `Couldn't stop: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  /** While this preview waits: stops the culler's run ahead of it (another page's, or the watcher's). */
  async function stopAhead() {
    const mine = activeRun?.id;
    try {
      const ahead = (await listRuns(20)).filter((r) => r.status === 'running' && r.id !== mine);
      await Promise.all(ahead.map((r) => stopRun(r.id)));
    } catch (e) {
      notice = `Couldn't stop the other run: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  /** Auto cull: stack, pick the best, set aside and mark for deletion, as a preview to save or discard. */
  function runAuto() {
    if (!culler || !handoff || busy) return;
    showOptions = false;
    running = 'Auto cull: starting…';
    let done = '';
    void act('Auto cull', async () => {
      // A new Auto cull starts over: the photos as they are in Immich, without an earlier preview.
      if (preview) {
        preview = null;
        await refresh();
      }
      const run = await runPreview(fileIds(), force, { remove: [], join: {} });
      force = false;
      done = describeRun(run.summary ?? run.report?.counts);
      expanded = false;
    }).then(() => {
      if (done) notice = `Auto cull preview: ${done}. Nothing is in Immich yet: Save to Immich keeps these stacks.`;
    });
  }

  /**
   * With "Faster: RAW exposure from Immich's preview" on: Auto cull again (a preview, or the one on
   * show), with the chosen photos' bursts measured from their RAW files. The culler keeps those
   * measurements, so later Auto culls judge these bursts exactly too.
   */
  function exactExposure() {
    if (!culler || !handoff || busy || !selected.size) return;
    const chosen = [...new Set(chosenEntries.flatMap((e) => e.shots.flatMap((i) => i.capture.fileIds)))];
    const p = preview;
    showOptions = false;
    running = 'Exact exposure: starting…';
    let done = '';
    void act('Exact exposure', async () => {
      const run = await runPreview(p?.ids ?? fileIds(), p?.force ?? force, p?.edits ?? { remove: [], join: {} }, { lighting: { raw_ids: chosen } });
      if (!p) force = false;
      done = describeRun(run.summary ?? run.report?.counts);
      selected = new Set();
    }).then(() => {
      if (done) notice = `Exact exposure from the RAW files: ${done}. Nothing is in Immich yet: Save to Immich keeps these stacks.`;
    });
  }

  /** Saves the preview to Immich: the culler applies exactly the run shown. */
  function savePreview(): Promise<void> {
    const p = preview;
    if (!p || busy) return Promise.resolve();
    running = 'Saving to Immich…';
    let done = '';
    return act('Saved to Immich', async () => {
      const run = await saveCull(p.run.id, (r) => (running = `Saving to Immich: ${runPhase(r)}`));
      remember(run);
      preview = null;
      await refresh();
      done = describeRun(run.summary);
    }).then(() => {
      if (done) notice = `Saved to Immich: ${done}. Undo takes it back.`;
    });
  }

  /** The culler's stacks and verdicts in Immich on these photos (not a preview's). */
  const autoStacks = $derived(preview ? 0 : new Set(items.flatMap((i) => (i.ai?.groupId ? [i.ai.groupId] : []))).size);
  const autoVerdicts = $derived(preview ? 0 : items.filter((i) => i.ai).length);

  /** Takes every stack (and verdict) of the culler on these photos apart, after asking. */
  function askRemoveAutoStacks() {
    if (!culler || busy || preview || !autoVerdicts) return;
    const what = autoStacks ? `all ${autoStacks} AI ${autoStacks === 1 ? 'stack' : 'stacks'}` : 'the AI verdicts';
    confirmAsk = {
      text: `Take ${what} on these photos apart in Immich? Their verdicts (best, runner-up, set aside) go too; marks for deletion and your own stars, picks and rejects stay. Undo takes it back, and a later Auto cull may stack them again.`,
      button: 'Remove AI stacks',
      run: async () => {
        running = 'Removing the AI stacks…';
        let done = '';
        await act('Removed the AI stacks', async () => {
          const run = await removeAutoStacks(fileIds(), (r) => (running = `Removing the AI stacks: ${runPhase(r)}`));
          remember(run);
          await refresh();
          done = `Removed ${what}. Undo takes it back.`;
        });
        if (done) notice = done;
      },
    };
  }

  /** Removes everything Auto cull knows of these photos (stacks, verdicts, measurements), after
   * asking: to try Auto cull again from scratch. */
  function askRemoveAutoCullData() {
    if (!culler || busy || preview) return;
    const n = items.length;
    confirmAsk = {
      text: `Remove the Auto cull data of these ${n} ${n === 1 ? 'photo' : 'photos'}? Its stacks and verdicts in Immich are taken apart, and what it measured (exposure, sharpness, faces, eyes, aesthetic scores) is forgotten, so the next Auto cull measures every photo again (slow for RAW files). Marks for deletion and your own stars, picks and rejects stay. Undo brings the stacks back, not the measurements.`,
      button: 'Remove Auto cull data',
      run: async () => {
        running = 'Removing the Auto cull data…';
        let done = '';
        await act('Removed the Auto cull data', async () => {
          const run = await removeAutoCullData(fileIds(), (r) => (running = `Removing the Auto cull data: ${runPhase(r)}`));
          remember(run);
          await refresh();
          const forgotten = run.report?.forgotten ?? 0;
          done = `Removed the Auto cull data: ${forgotten} ${forgotten === 1 ? 'photo' : 'photos'} will be measured again by the next Auto cull.`;
        });
        if (done) notice = done;
      },
    };
  }

  /** Drops the preview: the photos as they are in Immich again. */
  function discardPreview() {
    if (!preview || busy) return;
    preview = null;
    void act('Preview discarded: nothing was saved to Immich', refresh);
  }

  /** A change of the culler's stacks while a preview is on: it goes into the preview (run again). */
  function editPreview(label: string, edits: RunEdits, focus: string | null) {
    const p = preview;
    if (!p || busy) return;
    running = `${label}…`;
    void act(`${label} (in the preview)`, async () => {
      await runPreview(p.ids, p.force, mergeEdits(p.edits, edits));
      selected = new Set();
      if (focus && items.some((i) => i.capture.id === focus)) currentId = focus;
    });
  }

  /** A change of the stacks, then the photos read again; `focus`: the shot to show after it. */
  function changeStacks(label: string, work: () => Promise<StackChange>, focus: string | null) {
    if (busy) return;
    running = `${label}…`;
    void act(label, async () => {
      remember((await work()).run);
      await refresh();
      selected = new Set();
      if (focus && items.some((i) => i.capture.id === focus)) currentId = focus;
    });
  }

  /** Ctrl+G: the chosen photos (with their stacks) become one stack. */
  function stackChosen() {
    const chosen = chosenEntries;
    if (chosen.length < 2) {
      notice = 'Choose two or more photos to stack: Ctrl-click (⌘-click) or Shift-click them, or Shift+← →.';
      return;
    }
    const n = chosen.reduce((k, e) => k + e.shots.length, 0);
    if (preview) editPreview(`Stacked ${n} photos`, stackEdits(chosen), current?.capture.id ?? null);
    else changeStacks(`Stacked ${n} photos`, () => stackEntries(chosen, !!culler, options), current?.capture.id ?? null);
  }

  /** Ctrl+Shift+G: the stack on show is taken apart. */
  function unstack(e: Entry | null) {
    if (!e || e.shots.length < 2) return;
    if (preview && e.groupId) editPreview(`Took the stack of ${e.shots.length} apart`, { remove: e.shots.map(frameIdOf), join: {} }, current?.capture.id ?? null);
    else changeStacks(`Took the stack of ${e.shots.length} apart${e.groupId ? ' (Auto cull leaves these photos alone now)' : ''}`, () => unstackEntry(e, options), current?.capture.id ?? null);
  }

  /** O: the shot on show leaves its stack. */
  function takeOutCurrent() {
    const e = currentEntry;
    const shot = current;
    if (!e || !shot || e.shots.length < 2) return;
    if (preview && e.groupId) editPreview(`Took ${shot.capture.name} out of its stack`, { remove: [frameIdOf(shot)], join: {} }, shot.capture.id);
    else changeStacks(`Took ${shot.capture.name} out of its stack`, () => takeOut(e, shot, options), shot.capture.id);
  }

  /** B: this shot goes in front of its stack. */
  function makeBest(i: ReviewItem | null) {
    const ai = i?.ai;
    if (!i || !ai?.groupId || ai.role === 'best' || busy) return;
    if (preview) {
      notice = 'Save the preview to Immich first, then choose the best of a stack.';
      return;
    }
    void act('Made the best of its stack', async () => {
      await makeBestOf(ai.groupId!, i.capture);
      await refresh();
    });
  }

  async function undo() {
    const top = undoable.at(-1);
    if (!top || busy || preview) return;
    running = 'Undoing…';
    let notes: string[] = [];
    await act('Undone', async () => {
      notes = await undoCull(top);
      undoable = undoable.slice(0, -1);
      try {
        sessionStorage.setItem(undoKey, JSON.stringify(undoable));
      } catch {
        // storage blocked
      }
      await refresh();
    });
    if (notes.length) notice = `Undone. ${notes.join(' ')}`;
  }

  /** Back to Immich: with a preview not saved, asks whether to save it first. */
  function leave(e: MouseEvent) {
    if (!preview) return;
    e.preventDefault();
    const go = async () => {
      preview = null;
      location.href = backUrl;
    };
    confirmAsk = {
      text: 'The Auto cull preview is not saved. Save its stacks to Immich before going back?',
      button: 'Save and go back',
      danger: false,
      run: async () => {
        await savePreview();
        if (!preview) location.href = backUrl;
      },
      alt: { button: 'Go back without saving', run: go },
    };
  }

  function setOptions(o: CullOptions) {
    options = o;
    saveCullOptions(o);
  }

  // ---- moving around ------------------------------------------------------------------------------

  /** Shows this shot (and remembers it as the one its stack shows). */
  function show(id: string) {
    // A zoom stays on (at the same spot) from one photo to the next, to compare details.
    currentId = id;
    const e = entryOf.get(id);
    if (e && e.shots.length > 1) front = { ...front, [e.key]: id };
  }

  function setFilter(f: ReviewFilter) {
    filter = f;
    const list = visible(items, f);
    if (!list.some((i) => i.capture.id === currentId)) currentId = list[0]?.capture.id ?? null;
  }

  async function reveal() {
    await tick();
    grid?.querySelector<HTMLElement>('.cell.current')?.scrollIntoView({ block: 'nearest' });
  }

  /** ← →: the photo (or stack) before or after; with Shift the choice grows. */
  function go(to: number, extend = false) {
    if (!seq.length) return;
    const i = Math.max(0, Math.min(seq.length - 1, to));
    if (extend && current) selected = new Set([...selected, current.capture.id, seq[i]!.capture.id]);
    else if (!extend) selected = new Set();
    show(seq[i]!.capture.id);
    void reveal();
  }

  /** ↑ ↓: the shot before or after in the stack. */
  function stackStep(d: number) {
    if (!currentEntry || stackPos < 0) return;
    // Comparing: the reference stays on the left, ↑ ↓ go through the others on the right.
    const next = view === 'compare' && reference ? others[Math.max(0, others.indexOf(current!)) + d] : currentEntry.shots[stackPos + d];
    if (!next) return;
    show(next.capture.id);
    void reveal();
  }

  /** Compare opens with each stack's best on the left. */
  function setView(v: View) {
    if (v === 'compare' && view !== 'compare') refs = {};
    view = v;
  }

  /** R: compare against the shot on show: it goes to the left, the one there to the right. */
  function compareAgainst() {
    if (!currentEntry || !reference || !current || current === reference) return;
    const old = reference;
    refs = { ...refs, [currentEntry.key]: current.capture.id };
    show(old.capture.id);
    if (view !== 'compare') view = 'compare';
  }

  function columns(): number {
    const first = grid?.querySelector<HTMLElement>('.cell');
    if (!grid || !first) return 1;
    return Math.max(1, Math.round(grid.clientWidth / first.offsetWidth));
  }

  function clickCell(e: MouseEvent, i: ReviewItem) {
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected);
      if (!next.size && current) next.add(current.capture.id);
      if (next.has(i.capture.id)) next.delete(i.capture.id);
      else next.add(i.capture.id);
      selected = next;
    } else if (e.shiftKey && current) {
      const [a, b] = [index, seq.indexOf(i)].sort((x, y) => x - y);
      selected = new Set([...selected, ...seq.slice(a, b + 1).map((x) => x.capture.id)]);
    } else selected = new Set();
    show(i.capture.id);
  }

  function onKey(e: KeyboardEvent) {
    if (status !== 'ready') return;
    if ((e.target as HTMLElement)?.closest('input, select, textarea')) return;
    if (confirmAsk) {
      if (e.key === 'Escape') confirmAsk = null;
      return;
    }
    const k = e.key;
    // Ctrl+G stacks the chosen photos, Ctrl+Shift+G takes the stack apart (as in Lightroom).
    if ((e.ctrlKey || e.metaKey) && (k === 'g' || k === 'G')) {
      e.preventDefault();
      if (e.shiftKey) unstack(currentEntry);
      else stackChosen();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let handled = true;
    if (k === 'ArrowRight') go(index + 1, e.shiftKey);
    else if (k === 'ArrowLeft') go(index - 1, e.shiftKey);
    else if (k === 'ArrowDown') stackStep(1);
    else if (k === 'ArrowUp') stackStep(-1);
    else if (k === 'PageDown') go(index + (view === 'grid' ? columns() : 1));
    else if (k === 'PageUp') go(index - (view === 'grid' ? columns() : 1));
    else if (k === 'Home') go(0);
    else if (k === 'End') go(seq.length - 1);
    else if (k === 'Tab') go(nextUnreviewed(seq, index));
    else if (k === ' ' || k === 'Enter') view = view === 'grid' ? 'loupe' : 'grid';
    else if (k === 'Escape') {
      if (selected.size) selected = new Set();
      else if (zoomed) zoomed = false;
      else if (showOptions) showOptions = false;
      else view = 'grid';
    } else if (k === 'g' || k === 'G') view = 'grid';
    else if (k === 'c' || k === 'C') setView(view === 'compare' ? 'loupe' : 'compare');
    else if (k === 'r' || k === 'R') compareAgainst();
    else if (k === 'z' || k === 'Z') {
      if (view === 'grid') view = 'loupe';
      zoomed = !zoomed;
    } else if (k === 'f' || k === 'F') nextFace();
    else if (k === 'j' || k === 'J') clipping = !clipping;
    else if (/^[0-5]$/.test(k)) flag(targets(), { kind: 'rate', rating: Number(k) });
    else if (k === 'p' || k === 'P') flag(targets(), { kind: 'pick' });
    else if (k === 'x' || k === 'X') flag(targets(), { kind: 'reject' });
    else if (k === 'u' || k === 'U') flag(targets(), { kind: 'clear' });
    else if (k === 'k' || k === 'K') keep(targets());
    else if (k === 'b' || k === 'B') makeBest(current);
    else if (k === 'o' || k === 'O') takeOutCurrent();
    else if (k === 's' || k === 'S') {
      expanded = !expanded;
      void reveal();
    } else if (k === 'd' || k === 'D') mark(targets());
    else if (k === 'Delete' || k === 'Backspace') askTrash(targets());
    else handled = false;
    if (handled) e.preventDefault();
  }

  function zoomAt(e: MouseEvent) {
    // On the photo itself, not the frame around it: the zoom's origin is a point of the photo.
    const el = (e.currentTarget as HTMLElement).querySelector('img') ?? (e.currentTarget as HTMLElement);
    const r = el.getBoundingClientRect();
    const share = (v: number) => Math.max(0, Math.min(1, v));
    if (!zoomed) origin = [share((e.clientX - r.left) / r.width), share((e.clientY - r.top) / r.height)];
    zoomed = !zoomed;
    faceAt = null;
  }

  // ---- faces: close-ups of the faces Auto cull looked at, and zooming in on their eyes -------------

  /** The faces Auto cull looked at in this shot, and the photo they were measured on. */
  function facesOf(i: ReviewItem): { faces: CullFace[]; on: string } | null {
    const m = i.ai?.metrics.faceList?.length ? i.ai.metrics : i.measured?.metrics;
    return m?.faceList?.length ? { faces: m.faceList, on: m.facesOn ?? i.capture.showId } : null;
  }

  /** The faces' positions fit the photo shown: it is the one measured, or not an edit (same framing). */
  const facesFit = (i: ReviewItem, on: string) => on === i.capture.showId || !i.capture.edited;

  /** The face of this shot zoomed in on, or -1. */
  const activeFace = (i: ReviewItem) => (zoomed && faceAt?.id === i.capture.id ? faceAt.k : -1);

  /** Zooms in on the eyes of face k of this shot; on the face already zoomed in on, zooms out. */
  function zoomFace(i: ReviewItem, k: number) {
    const f = facesOf(i)?.faces[k];
    if (!f) return;
    if (activeFace(i) === k) {
      zoomed = false;
      faceAt = null;
      return;
    }
    const [x, y, w, h] = f.box;
    origin = f.eyes ?? [x + w / 2, y + h / 2];
    faceAt = { id: i.capture.id, k };
    zoomed = true;
  }

  /**
   * F: zooms in on the next face of the shot on show, left to right, then out again. On another shot
   * of the burst it starts at the face zoomed in on before (the same person, as a rule), to compare.
   */
  function nextFace() {
    const i = current;
    const fs = i ? facesOf(i) : null;
    if (!i || !fs || !facesFit(i, fs.on)) {
      notice = i && fs ? 'This photo is shown as its edit: the faces were found on the camera photo' : 'No faces found in this photo';
      return;
    }
    if (view === 'grid') view = 'loupe';
    const k = zoomed && faceAt ? (faceAt.id === i.capture.id ? faceAt.k + 1 : Math.min(faceAt.k, fs.faces.length - 1)) : 0;
    if (k >= fs.faces.length) {
      zoomed = false;
      faceAt = null;
    } else zoomFace(i, k);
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

  // The previews ← → and ↑ ↓ go to next, downloaded ahead so they show at once. Kept referenced
  // until they are no longer neighbours, so the browser doesn't drop them half way.
  let preloads = new Map<string, HTMLImageElement>();
  $effect(() => {
    if (view === 'grid' || !current) return;
    const shots = currentEntry?.shots ?? [];
    const near = [seq[index - 1], seq[index + 1], seq[index + 2], ...shots.slice(Math.max(0, stackPos - 1), stackPos + 3), ...pair];
    const ids = new Set(near.flatMap((i) => (i ? [i.capture.showId] : [])));
    const next = new Map<string, HTMLImageElement>();
    for (const id of ids) {
      let img = preloads.get(id);
      if (!img) {
        img = new Image();
        img.decoding = 'async';
        img.src = previewUrl(id);
      }
      next.set(id, img);
    }
    preloads = next;
  });

  function stars(n: number | null) {
    return n ? '★'.repeat(n) : '';
  }
</script>

<svelte:window onkeydown={onKey} onbeforeunload={onBeforeUnload} />

{#snippet badges(i: ReviewItem, pile = false)}
  {@const m = markOf(i)}
  {@const ai = i.ai ? badgeFor(i.ai) : null}
  {@const e = entryOf.get(i.capture.id)}
  <span class="badges">
    {#if e && e.shots.length > 1}
      <span class="b stack" style:--hue={e.hue} title={pile ? `Stack of ${e.shots.length}: ↑ ↓ go through it (S shows every shot)` : `Shot ${e.shots.indexOf(i) + 1} of ${e.shots.length} in this stack`}
        >{pile ? '▣ ' : ''}{e.shots.indexOf(i) + 1}/{e.shots.length}</span
      >
    {/if}
    {#if ai}
      {@const why = shortWhy(i.ai ?? null)}
      <span class="b ai {ai.tone}" title={`AI: ${ai.label}${why ? ` (${why})` : ''}`}>{ai.icon}{why ? ` ${why}` : ''}</span>
    {/if}
    {#if i.measured}
      {@const score = i.measured.metrics.aesthetic}
      <span class="b measured" title="Measured by Auto cull, not compared with the other shots yet{score != null ? ` · aesthetic ${score.toFixed(1)} of 10` : ''}"
        >✓{score != null ? ` ${score.toFixed(1)}` : ''}</span
      >
      {#if i.measured.mark && !m}<span class="b mark provisional" title="Auto cull will likely mark it for deletion">🗑? {MARK_LABEL[i.measured.mark.reason]}</span>{/if}
    {/if}
    {#if i.capture.favorite}<span class="b pick" title="Picked">♥</span>{/if}
    {#if i.tags.ownReject || (i.tags.rejected && i.ai?.role !== 'rejected')}<span class="b reject" title={i.tags.ownReject ? 'Rejected by you' : 'Rejected'}>✕</span>{/if}
    {#if i.capture.rating}<span class="b stars" title="{i.capture.rating} stars">{stars(i.capture.rating)}</span>{/if}
    {#if i.tags.kept}<span class="b keep" title="Kept: never marked for deletion">✓</span>{/if}
    {#if m}<span class="b mark" title={m === 'user' ? MARK_LABEL.user : MARK_LABEL[m]}>🗑 {MARK_LABEL[m]}</span>{/if}
  </span>
{/snippet}

{#snippet photo(i: ReviewItem)}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="frame" onclick={zoomAt} title="Click to zoom (Z)">
    <!-- Under the photo: seen only until it has loaded. -->
    <span class="loading dim small" aria-hidden="true">Loading…</span>
    <!-- A new element per photo: an <img> given another src keeps showing the old photo until the
         new one has downloaded, so the wrong photo would sit next to the right name. -->
    {#key i.capture.showId}
      <img
        src={zoomed ? fullUrl(i.capture.showId) : previewUrl(i.capture.showId)}
        alt={i.capture.name}
        draggable="false"
        style:transform={zoomed ? 'scale(3)' : 'none'}
        style:transform-origin={`${origin[0] * 100}% ${origin[1] * 100}%`}
      />
    {/key}
    {#if clipping && i === current && !zoomed}<canvas class="clip" bind:this={clipCanvas}></canvas>{/if}
  </div>
  <div class="caption">
    <span class="fname">{i.capture.name}</span>
    {#if i.capture.fileIds.length > 1}<span class="dim">+{i.capture.fileIds.length - 1} file{i.capture.fileIds.length > 2 ? 's' : ''}</span>{/if}
    {@render badges(i)}
  </div>
{/snippet}

{#snippet analysis(i: ReviewItem)}
  {@const m = markOf(i)}
  <dl class="analysis" aria-label={`Auto cull analysis of ${i.capture.name}`}>
    <!-- First, right under the photo: the analysis scrolls. -->
    {@render faceRow(i)}
    {#if i.measured && !i.ai}
      <dt>Verdict</dt><dd class="dim">measured; in no stack (so far: stacks come as each burst is done)</dd>
      {#each metricRows(measuredInfo(i.measured)) as r (r.label)}<dt>{r.label}</dt><dd>{r.value}</dd>{/each}
      {#if i.measured.mark}<dt>Delete?</dt><dd class="bad">likely {MARK_LABEL[i.measured.mark.reason]}: {markDetail(i.measured.mark.reason, i.measured.mark.metrics)}</dd>{/if}
    {:else if i.ai}
      {#each metricRows(i.ai) as r (r.label)}<dt>{r.label}</dt><dd class:bad={r.bad}>{r.value}</dd>{/each}
      {#if i.measured && i.measured.metrics.aesthetic != null && i.ai.metrics.aesthetic == null}<dt>Aesthetic</dt><dd>{i.measured.metrics.aesthetic.toFixed(1)} of 10</dd>{/if}
      {#if i.measured?.mark && !m}<dt>Delete?</dt><dd class="bad">likely {MARK_LABEL[i.measured.mark.reason]}: {markDetail(i.measured.mark.reason, i.measured.mark.metrics)}</dd>{/if}
    {:else}
      <dt>Verdict</dt><dd class="dim">in no stack of Auto cull</dd>
    {/if}
    {#if m}<dt>Delete?</dt><dd class="bad">{MARK_LABEL[m]}{m !== 'user' ? `: ${markDetail(m, i.cullMark?.metrics)}` : ''}</dd>{/if}
  </dl>
{/snippet}

{#snippet faceRow(i: ReviewItem)}
  {@const fs = facesOf(i)}
  {#if fs}
    <dt>Faces</dt>
    <dd><FaceStrip assetId={fs.on} faces={fs.faces} active={activeFace(i)} onzoom={facesFit(i, fs.on) ? (k) => zoomFace(i, k) : undefined} /></dd>
  {/if}
{/snippet}

<div class="page">
  <header>
    <a class="back" href={backUrl} title={backLabel} onclick={leave}>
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
      {#if culler}
        <div class="auto">
          <button
            class="primary"
            onclick={runAuto}
            disabled={busy}
            title="AI: stack the bursts and re-takes, pick the best of each, set the weak shots aside and mark the photos to delete (too dark, too bright, unsharp). A preview: nothing goes to Immich until you save it."
            >✦ Auto cull</button
          >
          <button class="gear" class:active={showOptions} onclick={() => (showOptions = !showOptions)} title="What Auto cull takes into account" aria-label="Auto cull options">⚙</button>
          {#if showOptions}
            <div class="options" role="dialog" aria-label="Auto cull options">
              <CullOptionsFields {options} status={culler} disabled={busy} onChange={setOptions} />
              <label title="Shots you took out of a stack (here or in Immich) are left alone by Auto cull; this stacks them again">
                <input type="checkbox" bind:checked={force} disabled={busy} /> Also restack shots taken out of a stack
              </label>
            </div>
          {/if}
        </div>
        {#if autoVerdicts}
          <button onclick={askRemoveAutoStacks} disabled={busy} title="Take every stack the AI made on these photos apart in Immich, with its verdicts (marks for deletion stay; Undo takes it back)"
            >Remove AI stacks{autoStacks ? ` (${autoStacks})` : ''}</button
          >
        {/if}
        {#if !preview}
          <button onclick={askRemoveAutoCullData} disabled={busy} title="Forget everything Auto cull knows of these photos: its stacks and verdicts, and what it measured, so the next Auto cull measures them from scratch (marks for deletion stay)"
            >Remove Auto cull data</button
          >
        {/if}
        {#if undoable.length && !preview}<button onclick={undo} disabled={busy} title="Take back the last Auto cull or change of the stacks">Undo</button>{/if}
      {/if}
      <button class="collapse" class:active={expanded} onclick={() => ((expanded = !expanded), reveal())} title="Show every shot of every stack (S)">Open stacks</button>
      <div class="views" role="group" aria-label="View">
        <button class:active={view === 'grid'} onclick={() => (view = 'grid')} title="Grid (G)">Grid</button>
        <button class:active={view === 'loupe'} onclick={() => (view = 'loupe')} title="One photo (Space)">Loupe</button>
        <button class:active={view === 'compare'} onclick={() => setView('compare')} title="Side by side (C): in a stack its best on the left (R compares against another shot), ↑ ↓ change the right; else this photo and the next. With the culler's analysis of both">Compare</button>
      </div>
    {/if}
    <a class="manual" href={manualPage('cull')} target="_blank" rel="noopener" title="Manual: how the cull view works, on GitHub" aria-label="Manual">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17v.5" /></svg>
    </a>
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
        <a class="button" href={backUrl}>{backLabel}</a>
      </div>
    </main>
  {:else}
    {#if preview}
      <div class="bar preview" role="region" aria-label="Auto cull preview">
        <span><strong>Preview</strong> · {describeRun(preview.run.summary ?? preview.run.report?.counts)}. Save these stacks to Immich?</span>
        <span class="spacer"></span>
        <button onclick={discardPreview} disabled={busy} title="Drop the preview: the photos as they are in Immich">Discard</button>
        <button class="primary" onclick={() => void savePreview()} disabled={busy} title="Stack the photos in Immich as shown, with the verdicts and marks (Undo takes it back)">Save to Immich</button>
      </div>
    {/if}
    <div class="bar">
      <span class="dim">{seq.length ? `${index + 1} of ${seq.length}` : 'Nothing here'} · {tally.all - tally.unreviewed} of {tally.all} decided</span>
      {#if handoff && handoff.expected > found}<span class="dim">· {handoff.expected - found} selected photos could not be read</span>{/if}
      {#if running}<span class="progress" role="status">{running}</span>
        {#if activeRun}
          <button class="small" onclick={stopActive} disabled={stopping} title="Stop this Auto cull. Nothing changes in Immich; what it measured so far is kept for the next one">{stopping ? 'Stopping…' : 'Stop'}</button>
          {#if activeRun.queued}<button class="small" onclick={stopAhead} title="Stop the culler's run this one waits for (another page's Auto cull, or one started for new uploads)">Stop the other run</button>{/if}
        {/if}
      {:else if notice}<span class="notice" role="status">{notice}</span>{/if}
      {#if lastTrash}<button class="small" onclick={undoTrash} disabled={busy}>Undo trash</button>{/if}
      <span class="spacer"></span>
      {#if selected.size}
        <span class="chosen">{selected.size} chosen</span>
        <button onclick={stackChosen} disabled={busy || chosenEntries.length < 2} title="Make the chosen photos one stack (Ctrl+G)">▣ Stack</button>
        {#if culler && options.previewExposure}
          <button
            onclick={exactExposure}
            disabled={busy}
            title="Auto cull again, with the exposure of the chosen photos' bursts measured on their RAW files instead of Immich's preview: a darker or brighter shot and RAW brackets are found. About 1.5 s per RAW; later Auto culls keep it. A preview: nothing goes to Immich until you save it."
            >☀ Exact exposure</button
          >
        {/if}
        <button class="small" onclick={() => (selected = new Set())} title="Esc">Clear</button>
      {/if}
      {#if markedShown.length}
        <button class="danger" onclick={() => askTrash(markedShown)} disabled={busy}>Move all {markedShown.length} shown to trash…</button>
      {/if}
      <span class="keys dim">← → photos · ↑ ↓ stack · P pick · X reject · 0–5 stars · K keep · D mark · Del trash · Ctrl+G stack · O take out · S open stacks · F faces · Tab next undecided</span>
    </div>

    {#if !seq.length}
      <main class="center"><p class="dim">No photos {filter === 'all' ? 'left' : `in "${FILTERS.find((f) => f.id === filter)?.label}"`}.</p></main>
    {:else}
      <div class="body">
        {#if inStack && currentEntry && current}
          {@const e = currentEntry}
          <aside class="stackcol" style:--hue={e.hue} aria-label="This stack">
            <div class="stack-head">
              <strong>Stack · {e.shots.length} shots</strong>
              <span class="dim small">{e.groupId ? (e.shots[0]?.ai?.closeCall ? 'AI · close call' : 'AI') : 'Immich stack'} · ↑ ↓</span>
            </div>
            <ol class="shots">
              {#each e.shots as s, k (s.capture.id)}
                {@const sb = s.ai ? badgeFor(s.ai) : null}
                {@const cmp = view === 'compare' && reference ? (s === pair[0] ? 'left' : s === pair[1] ? 'right' : null) : null}
                <li>
                  <button class="shot" class:current={cmp ? cmp === 'right' : s === current} class:left={cmp === 'left'} class:dimmed={s.tags.rejected || s.ai?.role === 'rejected'} onclick={() => show(s.capture.id)} aria-label={`${k + 1} of ${e.shots.length}: ${s.capture.name}`}>
                    <img src={thumbUrl(s.capture.showId)} alt="" loading="lazy" draggable="false" />
                    {#if cmp}<span class="side-tag {cmp}">{cmp === 'left' ? '◧ left' : 'right ◨'}</span>{/if}
                    <span class="shot-tag">{k + 1}{sb ? ` ${sb.icon}` : ''}{s.capture.favorite ? ' ♥' : ''}{markOf(s) ? ' 🗑' : ''}</span>
                  </button>
                </li>
              {/each}
            </ol>
            <div class="stack-acts">
              {#if current.ai && current.ai.role !== 'best' && current.ai.role !== 'bracket'}
                <button onclick={() => makeBest(current)} disabled={busy} title="Put this shot in front of its stack (B)">★ Make best</button>
              {/if}
              {#if current !== reference}
                <button onclick={compareAgainst} disabled={busy} title="Compare the other shots against this one: it goes on the left (R)">◧ Compare against</button>
              {/if}
              <button onclick={takeOutCurrent} disabled={busy} title="Take this shot out of the stack (O)">Take out</button>
              <button onclick={() => unstack(e)} disabled={busy} title="Take the whole stack apart (Ctrl+Shift+G)">Unstack</button>
            </div>
          </aside>
        {:else if hasStacks}
          <!-- Kept open on photos in no stack, so the photos don't change size. -->
          <aside class="stackcol empty" aria-label="This stack">
            <div class="stack-head">
              <strong>Not in a stack</strong>
              <span class="dim small">Ctrl+G stacks chosen photos</span>
            </div>
          </aside>
        {/if}

        {#if view === 'grid'}
          <main class="grid" bind:this={grid}>
            {#each seq as i, n (i.capture.id)}
              {@const e = entryOf.get(i.capture.id)}
              {@const pile = !expanded && !!e && e.shots.length > 1}
              <button
                class="cell"
                class:current={i === current}
                class:chosen={selected.has(i.capture.id)}
                class:dimmed={i.tags.rejected || i.ai?.role === 'rejected'}
                class:stacked={!!e && e.shots.length > 1}
                class:pile
                style:--hue={e?.hue}
                data-id={i.capture.id}
                onclick={(ev) => clickCell(ev, i)}
                ondblclick={() => (show(i.capture.id), (view = 'loupe'))}
                aria-label={`${n + 1}: ${i.capture.name}${pile ? ` (stack of ${e!.shots.length})` : ''}`}
              >
                <img src={thumbUrl(i.capture.showId)} alt="" loading="lazy" draggable="false" />
                {@render badges(i, pile)}
              </button>
            {/each}
          </main>
        {:else}
          <main class="stage" class:two={view === 'compare' && pair[1]}>
            {#if view === 'compare' && pair[0] && pair[1]}
              {#each pair as p, side (side)}
                {@const n = currentEntry ? currentEntry.shots.indexOf(p!) + 1 : 0}
                <section class="pane" class:active={p === current}>
                  <span class="side dim small"
                    >{#if !inStack}{side === 0 ? 'This photo' : 'The next photo'}{:else if side === 0}Compared against: {p === currentEntry?.shots[0] ? 'the best' : `${n} of ${currentEntry?.shots.length}`} · R to change{:else}{n} of {currentEntry?.shots.length} · ↑ ↓{/if}</span
                  >
                  {@render photo(p!)}
                  {@render analysis(p!)}
                </section>
              {/each}
            {:else if current}
              <section class="pane">{@render photo(current)}</section>
            {/if}
            {#if current}
              {@const m = markOf(current)}
              <aside class="info">
                {#if histogram}
                  <div class="histo" title="Brightness of the preview (J shows clipped parts: red blown, blue black)">
                    {#each histogram as v, k (k)}<span style:height={`${Math.max(1, v * 100)}%`} class:edge={k === 0 || k === 63}></span>{/each}
                  </div>
                {/if}
                {#if current.measured && !current.ai}
                  <div class="ai-info">
                    <p class="ai-head">✓ Measured, in no stack so far{current.measured.mark ? ` · likely 🗑 ${MARK_LABEL[current.measured.mark.reason]}` : ''}</p>
                    {#each describeMetrics(measuredInfo(current.measured)) as line (line)}<p class="dim small">{line}</p>{/each}
                    {#if current.measured.metrics.aesthetic != null}<p class="dim small">aesthetic {current.measured.metrics.aesthetic.toFixed(1)} of 10</p>{/if}
                  </div>
                {:else if current.ai}
                  {@const ab = badgeFor(current.ai)}
                  <div class="ai-info">
                    <p class="ai-head">{ab?.icon} AI: {ab?.label}{current.ai.groupSize ? ` (${current.ai.rank} of ${current.ai.groupSize})` : ''}</p>
                    {#each describeMetrics(current.ai) as line (line)}<p class="dim small">{line}</p>{/each}
                  </div>
                {/if}
                {#if view !== 'compare'}
                  {@const fs = facesOf(current)}
                  {#if fs}
                    {@const shot = current}
                    <div class="faces-info">
                      <p class="dim small">Faces · F zooms in on each</p>
                      <FaceStrip assetId={fs.on} faces={fs.faces} active={activeFace(shot)} onzoom={facesFit(shot, fs.on) ? (k) => zoomFace(shot, k) : undefined} />
                    </div>
                  {/if}
                {/if}
                {#if m}
                  <p class="why">🗑 {MARK_LABEL[m]}{m !== 'user' ? `: ${markDetail(m, current.cullMark?.metrics)}` : ''}</p>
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
      </div>
    {/if}
  {/if}

  {#if confirmAsk}
    <div class="scrim">
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-text">
        <p id="confirm-text">{confirmAsk.text}</p>
        <div class="row">
          <button onclick={() => (confirmAsk = null)}>Cancel</button>
          {#if confirmAsk.alt}
            <button
              onclick={() => {
                const a = confirmAsk!.alt!;
                confirmAsk = null;
                void a.run();
              }}>{confirmAsk.alt.button}</button
            >
          {/if}
          <button
            class:danger={confirmAsk.danger !== false}
            class:primary={confirmAsk.danger === false}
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
  .manual {
    display: inline-flex;
    padding: 6px;
    color: var(--text-dim);
  }
  .manual:hover {
    color: var(--text-bright);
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
  .bar.preview {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--text-bright);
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
    grid-auto-rows: max-content;
  }
  /* The cells (and the stack column's shots) are 3:2 boxes from a padding, not aspect-ratio: with
     overflow hidden a browser may shrink an aspect-ratio box, and Firefox squeezed every row of a
     long grid into the window. */
  .cell,
  .shot {
    display: block;
    width: 100%;
    height: auto;
    align-self: start;
  }
  .cell::before,
  .shot::before {
    content: '';
    display: block;
    padding-top: 66.667%;
  }
  .cell img,
  .shot img {
    position: absolute;
    inset: 0;
  }
  .cell {
    position: relative;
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
  .b.measured {
    color: #9fd3ff;
  }
  .b.mark.provisional {
    opacity: 0.7;
    border: 1px dashed currentColor;
  }
  .cell.stacked {
    border-top: 3px solid hsl(var(--hue) 60% 50%);
  }
  .cell.stacked.current {
    border-color: var(--accent, #4a90d9);
    border-top-color: hsl(var(--hue) 60% 50%);
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .body > main {
    flex: 1;
    min-width: 0;
  }
  .stackcol {
    width: 150px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-right: 3px solid hsl(var(--hue) 60% 50%);
    background: var(--panel);
    min-height: 0;
  }
  .stackcol.empty {
    border-right-color: var(--line);
  }
  .stack-head {
    display: flex;
    flex-direction: column;
    color: var(--text-bright);
  }
  .shots {
    list-style: none;
    margin: 0;
    padding: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-height: 0;
  }
  .shot {
    position: relative;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 4px;
    background: #000;
    overflow: hidden;
  }
  .shot img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .shot.current {
    border-color: var(--accent, #4a90d9);
  }
  .shot.left {
    border-color: #e0a040;
  }
  .side-tag {
    position: absolute;
    top: 3px;
    right: 3px;
    font-size: 11px;
    border-radius: 3px;
    padding: 0 4px;
    color: #fff;
    background: var(--accent, #4a90d9);
  }
  .side-tag.left {
    background: #b57a1f;
  }
  .shot.dimmed img {
    opacity: 0.45;
  }
  .shot-tag {
    position: absolute;
    left: 3px;
    bottom: 3px;
    font-size: 11px;
    background: rgba(0, 0, 0, 0.7);
    color: #fff;
    border-radius: 3px;
    padding: 0 4px;
  }
  .stack-acts {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .cell.pile {
    box-shadow:
      3px -3px 0 -1px hsl(var(--hue) 45% 35%),
      6px -6px 0 -2px hsl(var(--hue) 45% 25%);
    margin: 6px 6px 0 0;
  }
  .cell.chosen {
    outline: 2px dashed var(--accent, #4a90d9);
    outline-offset: 1px;
  }
  .chosen {
    color: var(--text-bright);
  }
  .progress {
    color: var(--accent, #4a90d9);
  }
  .auto {
    position: relative;
    display: flex;
    gap: 2px;
  }
  .primary {
    background: var(--accent, #4a90d9);
    color: #fff;
  }
  .gear.active {
    border-color: var(--accent, #4a90d9);
  }
  .options {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 5;
    width: 320px;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5);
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
  .stage {
    display: grid;
    grid-template-columns: 1fr 240px;
    gap: 8px;
    padding: 8px;
    min-height: 0;
  }
  .stage.two {
    grid-template-columns: 1fr 1fr 240px;
    /* Both panes share the rows (label, photo, caption, analysis): the photos get the same height. */
    grid-template-rows: auto minmax(0, 1fr) auto auto;
  }
  .stage.two .pane,
  .stage.two .info {
    grid-row: 1 / -1;
  }
  .stage.two .pane {
    display: grid;
    grid-template-rows: subgrid;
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
  .frame .loading {
    position: absolute;
    pointer-events: none;
  }
  .frame img {
    position: relative;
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
  .stage.two .pane:first-child:not(.active) .frame {
    outline: 2px solid #e0a040;
    outline-offset: -2px;
  }
  .pane.active .frame {
    outline: 2px solid var(--accent, #4a90d9);
    outline-offset: -2px;
  }
  .side {
    padding: 0 2px 4px;
  }
  .analysis {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 10px;
    margin: 0;
    padding: 6px 4px;
    font-size: 12px;
    max-height: 240px;
    overflow: auto;
    align-content: start;
  }
  .analysis dt {
    color: var(--text-dim);
  }
  .analysis dd {
    margin: 0;
    color: var(--text-bright);
  }
  .analysis dd.bad {
    color: #ff8a8a;
  }
  .faces-info p {
    margin: 0 0 4px;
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
      grid-template-rows: none;
    }
    .stage.two .pane {
      display: flex;
      grid-row: auto;
    }
    .keys {
      display: none;
    }
    .stackcol {
      width: 96px;
    }
  }
</style>
