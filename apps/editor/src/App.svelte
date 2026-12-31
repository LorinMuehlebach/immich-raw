<script lang="ts">
  import type { AssetResponseDto } from '@immich/sdk';
  import { MANUAL_URL } from './lib/manual.ts';
  import { APP_NAME, libraryUrl } from './lib/standalone/mode.ts';
  import { DEFAULT_GROUPS, type GroupId, type Recipe } from '@immich-raw/recipe';
  import { onMount, untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { shotSettings } from './lib/immich/context.ts';
  import { badgeFor } from './lib/immich/cull-view.ts';
  import { looks } from './lib/immich/looks.ts';
  import { factsOf, flag, flagStatus } from './lib/immich/photo-facts.svelte.ts';
  import type { FlagAction } from './lib/immich/shot-flags.ts';
  import { compareCandidate, factsText, type Neighbours } from './lib/immich/strip-view.ts';
  import { draftPhotos } from './lib/drafts/drafts.svelte.ts';
  import type { CullInfo } from './lib/immich/culler.ts';
  import type { StackFrame } from './lib/immich/stack-view.ts';
  import { PresetStore } from './lib/state/presets.ts';
  import { editor, NAVIGATOR_SIZE } from './lib/state/editor.svelte.ts';
  import { notRawExplanation, notRawTag } from './lib/image-open.ts';
  import { VIEW_PAD, wheelFactor } from './lib/state/zoom.ts';
  import AiDownloadDialog from './lib/ui/AiDownloadDialog.svelte';
  import FujiLooksDialog from './lib/ui/FujiLooksDialog.svelte';
  import { FUJI_LOOKS_MB } from './lib/fuji-looks.svelte.ts';
  import BasicPanel from './lib/ui/BasicPanel.svelte';
  import CalibrationPanel from './lib/ui/CalibrationPanel.svelte';
  import CameraPanel from './lib/ui/CameraPanel.svelte';
  import EffectsPanel from './lib/ui/EffectsPanel.svelte';
  import BatchExportDialog from './lib/ui/BatchExportDialog.svelte';
  import ExportPanel from './lib/ui/ExportPanel.svelte';
  import ExportSettingsDialog from './lib/ui/ExportSettingsDialog.svelte';
  import ColorGradingPanel from './lib/ui/ColorGradingPanel.svelte';
  import ColorMixerPanel from './lib/ui/ColorMixerPanel.svelte';
  import ConvertDngDialog from './lib/ui/ConvertDngDialog.svelte';
  import MergeHdrDialog from './lib/ui/MergeHdrDialog.svelte';
  import CopySettingsDialog from './lib/ui/CopySettingsDialog.svelte';
  import CompareView from './lib/ui/CompareView.svelte';
  import LeaveDialog from './lib/ui/LeaveDialog.svelte';
  import CropOverlay from './lib/ui/CropOverlay.svelte';
  import Navigator from './lib/ui/Navigator.svelte';
  import CropPanel from './lib/ui/CropPanel.svelte';
  import DetailPanel from './lib/ui/DetailPanel.svelte';
  import Filmstrip from './lib/ui/Filmstrip.svelte';
  import OpenProgress from './lib/ui/OpenProgress.svelte';
  import Scopes from './lib/ui/Scopes.svelte';
  import HistoryPanel from './lib/ui/HistoryPanel.svelte';
  import LensPanel from './lib/ui/LensPanel.svelte';
  import TransformPanel from './lib/ui/TransformPanel.svelte';
  import CopyMenu from './lib/ui/CopyMenu.svelte';
  import ShortcutsDialog from './lib/ui/ShortcutsDialog.svelte';
  import UpscaleOverlay from './lib/ui/UpscaleOverlay.svelte';
  import DenoiseOverlay from './lib/ui/DenoiseOverlay.svelte';
  import UprightOverlay from './lib/ui/UprightOverlay.svelte';
  import HealOverlay from './lib/ui/HealOverlay.svelte';
  import HealPanel from './lib/ui/HealPanel.svelte';
  import UpscalePanel from './lib/ui/UpscalePanel.svelte';
  import MaskOverlay from './lib/ui/MaskOverlay.svelte';
  import MaskPanel from './lib/ui/MaskPanel.svelte';
  import PresetsPanel from './lib/ui/PresetsPanel.svelte';
  import RawFilePanel from './lib/ui/RawFilePanel.svelte';
  import SnapshotsPanel from './lib/ui/SnapshotsPanel.svelte';
  import ToneCurvePanel from './lib/ui/ToneCurvePanel.svelte';

  let canvas: HTMLCanvasElement;
  let stage: HTMLElement;
  let stageW = $state(800);
  let stageH = $state(600);
  let apiKey = $state('');
  let copyOpen = $state(false);
  // Keyboard shortcuts (? or the header's keyboard button).
  let shortcutsOpen = $state(false);
  let neighbours = $state<Neighbours>({ prev: null, next: null, prevStack: null, nextStack: null, nearby: [], order: [], stack: [] });
  // Compare (C): the photo shown next to the one being edited (not on narrow screens).
  let compareWith = $state<string | null>(null);
  $effect(() => {
    if (compareWith && (compareWith === editor.asset?.id || layout === 'stacked')) compareWith = null;
  });
  // Photos picked in the filmstrip (Ctrl/Cmd-click, Shift-click, long press): stars, flags and
  // Sync Settings act on them.
  let selection = $state<string[]>([]);
  // Sync Settings is choosing what to sync onto these photos.
  let syncFor = $state<string[] | null>(null);
  // Stars, pick and reject of the open photo (shown in the title line).
  const flagsText = $derived(editor.asset ? factsText(factsOf(editor.asset.id)) : '');
  // What the culler decided for this photo (shown in the title line).
  let cullInfo = $state<CullInfo | null>(null);
  // The stack window is open on the stack of this photo.
  let stackFor = $state<string | null>(null);
  const cullText = $derived.by(() => {
    const badge = badgeFor(cullInfo);
    if (!cullInfo || !badge) return '';
    if (cullInfo.role === 'best') return `${badge.icon} best of ${cullInfo.groupSize}${cullInfo.pinned ? ' (your pick)' : cullInfo.closeCall ? ' · close call' : ''}`;
    if (cullInfo.role === 'bracket') return `${badge.icon} exposure bracket (${cullInfo.rank} of ${cullInfo.groupSize})`;
    if (cullInfo.role === 'runner-up') return `${badge.icon} runner-up (${cullInfo.rank} of ${cullInfo.groupSize})`;
    return `${badge.icon} ${badge.label.toLowerCase()}`;
  });

  // The photos around this one get ready to open: their originals download once it shows, and
  // they are decoded once its full-resolution decode is done.
  $effect(() => {
    const ids = neighbours.nearby;
    const decode = editor.fullStatus === 'ready' || editor.fullStatus === 'error';
    if (editor.status === 'ready') untrack(() => editor.prefetch(ids, decode));
  });

  // The title line counts down to the full-resolution image.
  let fullNow = $state(0);
  $effect(() => {
    if (!editor.fullEta) return;
    fullNow = performance.now();
    const timer = setInterval(() => (fullNow = performance.now()), 1000);
    return () => clearInterval(timer);
  });
  const fullLeft = $derived(editor.fullEta ? editor.fullEta.estimateMs - (fullNow - editor.fullEta.startedAt) : 0);
  const presetStore = new PresetStore();
  // Built by apps/editor/vite.config.ts: our licence, the third-party notices and the source link.
  const LICENSES_URL = `${import.meta.env.BASE_URL}licenses.txt`;

  // Layouts. desktop: presets on the left, the photo, adjustments on the right. split (tablets,
  // phones held sideways): the photo and one panel on the right with tabs. stacked (phones,
  // tablets held upright): the photo above that panel. Touch screens use split up to large tablets.
  const stackedQuery = new MediaQuery('(max-width: 699px), (orientation: portrait) and (max-width: 1099px)');
  const compactQuery = new MediaQuery('(max-width: 1099px), (pointer: coarse) and (max-width: 1399px)');
  const layout = $derived(stackedQuery.current ? 'stacked' : compactQuery.current ? 'split' : 'desktop');
  const compact = $derived(layout !== 'desktop');
  // Phones (also held sideways): the filmstrip starts collapsed to leave the photo the room.
  const shortQuery = new MediaQuery('(max-height: 499px)');

  // Split and stacked layouts: the panel's tabs. Presets holds what the desktop's left column has.
  type Tab = 'edit' | 'crop' | 'heal' | 'mask' | 'presets';
  const TABS: { id: Tab; label: string; edits?: boolean }[] = [
    { id: 'edit', label: 'Edit' },
    { id: 'crop', label: 'Crop', edits: true },
    { id: 'heal', label: 'Heal', edits: true },
    { id: 'mask', label: 'Masks', edits: true },
    { id: 'presets', label: 'Presets' },
  ];
  let presetsTab = $state(false);
  // Crop, spot removal and masking (also from the keyboard) show their own panel.
  const tab = $derived<Tab>(editor.tool === 'crop' || editor.tool === 'heal' || editor.tool === 'mask' ? editor.tool : presetsTab ? 'presets' : 'edit');
  // Stacked layout: the panel folds away to give the photo the screen.
  let panelFolded = $state(false);
  let menuOpen = $state(false);

  function selectTab(t: Tab) {
    panelFolded = false;
    presetsTab = t === 'presets';
    const tool = t === 'crop' || t === 'heal' || t === 'mask' ? t : 'edit';
    // The white balance picker and the targeted adjustment are part of Edit.
    if (tool === 'edit' ? editor.tool === 'crop' || editor.tool === 'mask' || editor.tool === 'upright' || editor.tool === 'heal' : editor.tool !== tool) editor.setTool(tool);
  }

  function fromMenu(action: () => void) {
    menuOpen = false;
    action();
  }

  const PAD = VIEW_PAD;
  const zoomed = $derived(editor.zoom.on && !editor.wholeView);
  // The editor's picture stands in for the photo until it is fully drawn; a change of view (a
  // tool, Before, zoom, a mask or clipping view) shows the photo as it is right away.
  $effect(() => {
    void [editor.tool, editor.before, editor.maskView, editor.clipping, zoomed];
    untrack(() => editor.uncover());
  });
  /** The navigator's longer side; small stages get a smaller one. */
  const navSize = $derived(Math.round(Math.min(NAVIGATOR_SIZE, stageW * 0.3, stageH * 0.3)));
  /** The photo's size on screen at this aspect: as big as fits the stage, with a margin. */
  function fit(aspect: number): { w: number; h: number } {
    const maxW = Math.max(50, stageW - PAD * 2);
    const maxH = Math.max(50, stageH - PAD * 2);
    let w = maxW;
    let h = w / aspect;
    if (h > maxH) {
      h = maxH;
      w = h * aspect;
    }
    return { w: Math.round(w), h: Math.round(h) };
  }
  const display = $derived(zoomed ? { w: Math.round(stageW), h: Math.round(stageH) } : fit(editor.frame.width / editor.frame.height));

  // While a photo loads, Immich's preview of it takes the photo's place at the same size, so
  // nothing moves when the photo is ready (unless the edit crops it). Its aspect is known once
  // it has loaded.
  let previewAspect = $state<number | null>(null);
  $effect(() => {
    void editor.previewUrl;
    previewAspect = null;
  });
  const previewBox = $derived(previewAspect ? fit(previewAspect) : null);

  const info = $derived(shotSettings(editor.asset?.exifInfo).join('   '));

  const camera = $derived([editor.asset?.exifInfo?.make, editor.asset?.exifInfo?.model].filter(Boolean).join(' '));

  onMount(() => {
    const ro = new ResizeObserver(([entry]) => {
      stageW = entry!.contentRect.width;
      stageH = entry!.contentRect.height;
      editor.setViewport(stageW, stageH, devicePixelRatio || 1);
    });
    ro.observe(stage);
    // Not passive: Ctrl + wheel must not also zoom the browser page.
    stage.addEventListener('wheel', onWheel, { passive: false });
    editor.load(canvas);
    // Drafts (drafts/) live only while the page is open: closing or reloading it with drafts, or
    // while a save runs, makes the browser ask. Going back to Immich asks with LeaveDialog.
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (unloading) return;
      void editor.keepDraft();
      if (editor.saving || editor.dirty || draftPhotos.size > 0) e.preventDefault();
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') void editor.keepDraft();
    };
    addEventListener('beforeunload', beforeUnload);
    addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onHide);
    addEventListener('popstate', onPopState);
    return () => {
      ro.disconnect();
      stage.removeEventListener('wheel', onWheel);
      removeEventListener('beforeunload', beforeUnload);
      removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onHide);
      removeEventListener('popstate', onPopState);
    };
  });

  /** The page is being left on purpose (after LeaveDialog): the browser mustn't ask. */
  let unloading = false;
  /** Leaving for Immich while photos have drafts: where to, and which photos (LeaveDialog). */
  let leaving = $state<{ target: () => string; ids: Set<string> } | null>(null);

  /** Back to Immich. The target is a function: after saving, it points at the new render. */
  async function toImmich(target: () => string) {
    await editor.waitForRender();
    unloading = true;
    location.href = target();
  }

  /** The original edit (null) or a virtual copy of this RAW; the edit left keeps its draft. */
  function switchEdit(copyId: string | null) {
    void editor.openEdit(copyId);
  }

  /** Leaves the editor for Immich; with drafts, asks first whether to save them (they'd be lost). */
  async function leave(target: () => string) {
    await editor.keepDraft();
    if (draftPhotos.size) leaving = { target, ids: new Set(draftPhotos) };
    else await toImmich(target);
  }

  function goBack() {
    void leave(() => editor.backUrl());
  }

  /** Back to the Immich grid the photo was opened from, scrolled to it. */
  function goToGrid() {
    void leave(() => editor.gridUrl());
  }

  async function leaveSaving() {
    const l = leaving;
    leaving = null;
    // A save that fails or is cancelled keeps the editor open; the notice says what happened.
    if (l && (await editor.saveDrafts(l.ids))) await toImmich(l.target);
  }

  function leaveDiscarding() {
    const l = leaving;
    leaving = null;
    if (l) void toImmich(l.target);
  }

  /**
   * Another photo (the filmstrip, the arrow keys): it opens in this page, without loading it again.
   * The photo left keeps its unsaved changes as a draft.
   */
  function openAsset(id: string, asset?: AssetResponseDto) {
    if (id === editor.asset?.id) return;
    stackFor = null;
    // The filmstrip's look of it shows at once (looks.ts).
    void editor.switchPhoto(id, 'push', looks.hint(id, asset));
  }

  /** Back and Forward between photos opened in this page. */
  function onPopState() {
    const id = new URLSearchParams(location.search).get('asset');
    const open = editor.asset?.id;
    if (!id || id === open) return;
    if (editor.saving) {
      // Not while saving: the open photo's address goes back.
      if (open) history.pushState(null, '', editor.urlFor(open));
      return;
    }
    stackFor = null;
    void editor.switchPhoto(id, 'none', looks.hint(id));
  }

  /**
   * "Delete others" in the stack window trashed this photo: go on with the shot that was kept, in
   * this page (the other photos' drafts stay), or back to Immich when it has nothing to edit.
   */
  function afterCurrentDeleted(kept: StackFrame) {
    editor.discardDraft();
    if (kept.source) {
      // In place of the trashed photo in the browser's history.
      history.replaceState(null, '', editor.urlFor(kept.source.id));
      void editor.switchPhoto(kept.source.id, 'none');
      return;
    }
    const gone = editor.asset?.id;
    const back = editor.returnPath;
    void leave(() => (back && gone && back.includes(gone) ? back.replaceAll(gone, kept.face.id) : `/photos/${kept.face.id}`));
  }

  function isTyping(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
    return el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'range';
  }

  function onKey(e: KeyboardEvent) {
    if (menuOpen && e.key === 'Escape') {
      menuOpen = false;
      return;
    }
    if (isTyping(e.target) || copyOpen || shortcutsOpen || syncFor || leaving || editor.dngDialog || editor.hdrDialog || editor.exportDialog || stackFor) return;
    if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      shortcutsOpen = true;
      return;
    }
    if (e.key === 'Escape' && selection.length) {
      selection = [];
      return;
    }
    if (editor.saving) return;
    if (editor.status !== 'ready') {
      if (editor.status === 'loading' || editor.status === 'error') onKeyWhileOpening(e);
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const onRange = (e.target as HTMLElement | null)?.tagName === 'INPUT';
    if (flagKey(e)) return;
    if (!mod && !e.altKey && compareKey(e, key, onRange)) return;
    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) editor.redo();
      else editor.undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      editor.redo();
    } else if (mod && key === 's') {
      e.preventDefault();
      editor.save();
    } else if (mod && (e.shiftKey || e.altKey) && key === 'c') {
      e.preventDefault();
      copyOpen = true;
    } else if (mod && e.altKey && key === 'v') {
      e.preventDefault();
      editor.pastePrevious();
    } else if (mod && e.shiftKey && key === 'v') {
      e.preventDefault();
      editor.pasteSettings();
    } else if (mod && !e.shiftKey && !e.altKey && key === 'u') {
      e.preventDefault();
      editor.autoTone();
    } else if (mod && e.shiftKey && !e.altKey && key === 'u') {
      // Lightroom's Auto White Balance.
      e.preventDefault();
      editor.autoWhiteBalance();
    } else if (mod && e.key === '[') {
      e.preventDefault();
      editor.rotate90(-1);
    } else if (mod && e.key === ']') {
      e.preventDefault();
      editor.rotate90(1);
    } else if (mod && !e.shiftKey && !e.altKey && (e.key === "'" || e.code === 'Quote')) {
      // Lightroom's Create Virtual Copy.
      e.preventDefault();
      void editor.newVirtualCopy();
    } else if (mod || e.altKey) {
      return;
    } else if ((key === 'g' || key === 'e') && !e.shiftKey) {
      // Lightroom's G (Library grid) and E (Loupe): straight back to Immich, to the grid or to the
      // photo, whatever tool or zoom is on.
      if (key === 'g') goToGrid();
      else goBack();
    } else if (key === 't' && e.shiftKey) {
      editor.setTool(editor.tool === 'upright' ? 'edit' : 'upright');
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && editor.tool === 'upright' && !onRange) {
      if (editor.uprightSel !== null) {
        e.preventDefault();
        editor.removeUprightGuide(editor.uprightSel);
      }
    } else if (e.key === 'Enter' && editor.tool === 'upright') {
      editor.setTool('edit');
    } else if (key === 'q') {
      editor.setTool(editor.tool === 'heal' ? 'edit' : 'heal');
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && editor.tool === 'heal' && !onRange) {
      if (editor.spotSel) {
        e.preventDefault();
        editor.removeSpot(editor.spotSel);
      }
    } else if ((e.key === '[' || e.key === ']') && editor.tool === 'heal') {
      // Size, in steps that feel even at every size.
      const r = (editor.selectedSpot ?? editor.spotDefaults).r;
      editor.setSpotSetting({ r: e.key === ']' ? r * 1.15 : r / 1.15 }, true);
    } else if (e.key === '/' && editor.tool === 'heal') {
      e.preventDefault();
      editor.newSpotSource();
    } else if (e.key === 'Enter' && editor.tool === 'heal') {
      editor.setTool('edit');
    } else if (key === 'w' && e.shiftKey) {
      editor.setTool(editor.tool === 'mask' ? 'edit' : 'mask');
    } else if (key === 'm') {
      editor.masking.start(e.shiftKey ? 'radial' : 'linear');
    } else if (key === 'k' && e.shiftKey) {
      editor.masking.start('polygon');
    } else if (key === 'k') {
      editor.masking.start('brush');
    } else if ((e.key === '[' || e.key === ']') && editor.masking.painting) {
      // Brush size, in steps that feel even at every size.
      const s = editor.masking.ui.brush.size;
      editor.masking.setBrush({ size: e.key === ']' ? Math.min(100, s + Math.max(1, Math.round(s * 0.12))) : Math.max(1, s - Math.max(1, Math.round(s * 0.12))) });
    } else if (key === 'o' && editor.tool === 'mask') {
      editor.masking.toggleOverlay();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && editor.masking.ui.draft?.kind === 'polygon' && !onRange) {
      // Takes back the last corner of the polygon being drawn.
      e.preventDefault();
      editor.masking.removePolygonPoint();
    } else if (e.key === 'Enter' && editor.masking.ui.draft?.kind === 'polygon') {
      editor.masking.closePolygon();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && editor.tool === 'mask' && !onRange) {
      const m = editor.masking.selectedMask;
      const c = editor.masking.selectedComponent;
      if (m && c) {
        e.preventDefault();
        editor.masking.deleteComponent(m.id, c.id);
      }
    } else if (e.code === 'Backslash' || e.key === '\\') {
      e.preventDefault();
      editor.toggleBefore();
    } else if (key === 'j') {
      editor.toggleClipping();
    } else if (key === 'r') {
      editor.setTool(editor.tool === 'crop' ? 'edit' : 'crop');
    } else if (key === 'w') {
      editor.setTool(editor.tool === 'wb' ? 'edit' : 'wb');
    } else if (key === 'z' && !editor.wholeView) {
      editor.toggleZoom();
    } else if (key === 'x' && editor.tool === 'crop') {
      editor.togglePortrait();
    } else if (e.key === 'Enter' && editor.tool === 'crop') {
      editor.setTool('edit');
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !onRange) {
      const id = e.key === 'ArrowLeft' ? neighbours.prev : neighbours.next;
      if (id) openAsset(id);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !onRange) {
      e.preventDefault();
      const id = e.key === 'ArrowUp' ? neighbours.prevStack : neighbours.nextStack;
      if (id) openAsset(id);
    } else if (e.key === 'Escape') {
      if (editor.masking.ui.draft) editor.masking.cancelDraft();
      else if (editor.tool !== 'edit') editor.setTool('edit');
      else if (editor.zoom.on) editor.setZoom(false);
      else goBack();
    }
  }

  /** While a photo opens (or failed to): moving on to another photo, its flags, and back to Immich. */
  function onKeyWhileOpening(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (flagKey(e)) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const id = e.key === 'ArrowLeft' ? neighbours.prev : neighbours.next;
      if (id) openAsset(id);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const id = e.key === 'ArrowUp' ? neighbours.prevStack : neighbours.nextStack;
      if (id) openAsset(id);
    } else if (e.key === 'Escape' || (e.key.toLowerCase() === 'e' && !e.shiftKey)) {
      goBack();
    } else if (e.key.toLowerCase() === 'g' && !e.shiftKey) {
      goToGrid();
    }
  }

  /**
   * C opens and closes Compare; while it is open, ← → show another photo and Enter opens it.
   * True when the key was used.
   */
  function compareKey(e: KeyboardEvent, key: string, onRange: boolean): boolean {
    const open = editor.asset?.id;
    if (!open || layout === 'stacked' || editor.tool !== 'edit') return false;
    if (!compareWith) {
      if (key !== 'c') return false;
      compareWith = compareCandidate(neighbours, open, null, 1);
      return true;
    }
    if (key === 'c' || e.key === 'Escape') {
      compareWith = null;
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !onRange) {
      compareWith = compareCandidate(neighbours, open, compareWith, e.key === 'ArrowLeft' ? -1 : 1);
    } else if (e.key === 'Enter') {
      const id = compareWith;
      compareWith = null;
      openAsset(id);
    } else {
      return false;
    }
    e.preventDefault();
    return true;
  }

  /**
   * 0-5 (stars), P (pick), X (reject; in the crop tool it turns the crop), U (neither) on the
   * selected photos' shots, else the open photo's. True when the key was one of them.
   */
  function flagKey(e: KeyboardEvent): boolean {
    const id = editor.asset?.id;
    if (!id || editor.readOnly || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key.toLowerCase();
    let action: FlagAction | null = null;
    if (/^[0-5]$/.test(e.key)) action = { kind: 'rate', rating: Number(e.key) };
    else if (k === 'p') action = { kind: 'pick' };
    else if (k === 'x' && editor.tool !== 'crop') action = { kind: 'reject' };
    else if (k === 'u') action = { kind: 'clear' };
    if (!action) return false;
    e.preventDefault();
    void flag(selection.length ? [...selection] : [id], action);
    return true;
  }

  // ------------------------------------------------------- view: tap / double-tap / pan
  let drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  let lastTap = { t: 0, x: 0, y: 0 };
  /** Targeted adjustment drag (Color Mixer tool). */
  let tat: { id: number; y: number } | null = null;
  let tatHint = $state('');
  let tatHintAt = 0;

  // Two-finger pinch on a touch screen: zooms and pans, keeping the photo point that was between
  // the fingers at the start between them.
  const touches = new Map<number, [number, number]>();
  let pinch: { dist: number; anchor: { scale: number; p: [number, number] } } | null = null;

  function viewPoint(e: PointerEvent | MouseEvent): [number, number] {
    return viewPointAt(e.clientX, e.clientY);
  }

  function viewPointAt(clientX: number, clientY: number): [number, number] {
    const r = canvas.getBoundingClientRect();
    return [(clientX - r.left) / r.width, (clientY - r.top) / r.height];
  }

  function fingers(): { mid: [number, number]; dist: number } {
    const [a, b] = [...touches.values()] as [[number, number], [number, number]];
    return { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])) };
  }

  function onViewDown(e: PointerEvent) {
    if (editor.wholeView || editor.status !== 'ready' || e.button > 0) return;
    if (e.pointerType === 'touch' && editor.tool !== 'tat') {
      touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (touches.size > 2) return;
      if (touches.size === 2) {
        // The second finger turns the tap or pan into a pinch.
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        drag = null;
        lastTap.t = 0;
        const { mid, dist } = fingers();
        const anchor = editor.zoomAnchor(...viewPointAt(mid[0], mid[1]));
        pinch = anchor ? { dist, anchor } : null;
        return;
      }
    }
    if (editor.tool === 'tat') {
      const [x, y] = viewPoint(e);
      if (editor.beginTargeted(x, y)) {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
        tat = { id: e.pointerId, y: e.clientY };
      }
      return;
    }
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  }

  function onViewMove(e: PointerEvent) {
    if (touches.has(e.pointerId)) {
      touches.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && touches.size === 2) {
        const { mid, dist } = fingers();
        const s = stage.getBoundingClientRect();
        editor.zoomFrom(pinch.anchor, dist / pinch.dist, [mid[0] - s.left, mid[1] - s.top]);
        return;
      }
    }
    if (editor.tool === 'tat') {
      if (tat && tat.id === e.pointerId) editor.dragTargeted(e.clientY - tat.y);
      else if (!tat && performance.now() - tatHintAt > 60) {
        tatHintAt = performance.now();
        const [x, y] = viewPoint(e);
        tatHint = editor.bandsAt(x, y) ?? '';
      }
      return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if (zoomed) editor.pan(dx, dy);
    drag.x = e.clientX;
    drag.y = e.clientY;
  }

  function onViewUp(e: PointerEvent) {
    if (touches.delete(e.pointerId) && pinch) {
      // Lifting a finger ends the pinch; the finger left on the photo neither pans nor taps.
      if (touches.size < 2) pinch = null;
      return;
    }
    if (tat && tat.id === e.pointerId) {
      tat = null;
      editor.endTargeted();
      return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    const wasDrag = drag.moved;
    drag = null;
    if (wasDrag) return;
    const [x, y] = viewPoint(e);
    if (editor.tool === 'wb') {
      editor.pickWhiteBalance(x, y);
      return;
    }
    // Spot removal: a tap (or click) adds a spot. Only on the way up, so that a pan or a pinch, which
    // also starts with a finger down, adds none; and no double-tap zoom, which would follow two spots.
    if (editor.tool === 'heal') {
      if (!editor.before) {
        const p = editor.viewToMask(x, y);
        if (p) editor.addSpot(p[0], p[1]);
      }
      return;
    }
    // Double-click / double-tap toggles 100 % zoom at that point.
    const now = performance.now();
    if (now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      lastTap.t = 0;
      editor.toggleZoom(x, y);
    } else {
      lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
  }

  /** Ctrl + mouse wheel (and trackpad pinch, which arrives as one) zooms around the cursor. */
  function onWheel(e: WheelEvent) {
    if (!e.ctrlKey || editor.status !== 'ready' || editor.wholeView) return;
    e.preventDefault();
    const [x, y] = viewPoint(e);
    const s = stage.getBoundingClientRect();
    editor.zoomBy(wheelFactor(e), x, y, [e.clientX - s.left, e.clientY - s.top]);
  }

  function confirmCopy(groups: GroupId[]) {
    copyOpen = false;
    editor.copySettings(groups);
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="app {layout}" class:folded={layout === 'stacked' && panelFolded}>
  <header class="top">
    <button class="icon back" onclick={goBack} title={editor.standalone ? 'Your photos (E)' : 'Back to Immich (E)'} aria-label={editor.standalone ? 'Your photos' : 'Back to Immich'}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z" /></svg>
    </button>
    <div class="title">
      <div class="name">{editor.asset?.originalFileName ?? APP_NAME}</div>
      <div class="sub">
        {camera}
        {#if editor.asset && !editor.isRaw}<span class="not-raw" title={notRawExplanation(editor.asset.originalFileName)}>· {notRawTag(editor.asset.originalFileName)}</span>{/if}
        {#if editor.status === 'ready'}
          {#if editor.fullStatus === 'decoding'}· decoding full resolution{fullLeft >= 1500 ? ` (about ${Math.round(fullLeft / 1000)} s)` : ''}…{/if}
          {#if editor.readOnly}· view only{/if}
          {#if editor.saved}· saved{/if}
          {#if editor.dirty}
            · unsaved changes
            {#if !editor.readOnly}<button class="discard" onclick={() => editor.discardDraft()} title="Back to the saved edit; the draft kept in this browser goes">Discard</button>{/if}
          {/if}
          {#if flagsText}<span class="flags" class:rejected={flagsText.startsWith('rejected')}>· {flagsText}</span>{/if}
          {#if flagStatus.error}<span class="cull rejected" title={flagStatus.error}>· {flagStatus.error}</span>{/if}
          {#if cullText}
            {#if (cullInfo?.groupSize ?? 0) > 1}
              <button class="cull" class:rejected={cullInfo?.role === 'rejected'} onclick={() => (stackFor = editor.asset?.id ?? null)} title="Compare the photos of this stack">· {cullText}</button>
            {:else}
              <span class="cull" class:rejected={cullInfo?.role === 'rejected'}>· {cullText}</span>
            {/if}
          {/if}
        {/if}
      </div>
    </div>
    <CopyMenu onSwitch={switchEdit} />
    <div class="spacer"></div>
    <button class="icon" onclick={() => editor.undo()} disabled={!editor.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12.5 8c-2.65 0-5.05 1-6.9 2.6L2 7v9h9l-3.62-3.62A7.98 7.98 0 0 1 20.48 16l2.37-.78A10.5 10.5 0 0 0 12.5 8z" /></svg>
    </button>
    <button class="icon" onclick={() => editor.redo()} disabled={!editor.canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M18.4 10.6A10.46 10.46 0 0 0 11.5 8 10.5 10.5 0 0 0 1.15 15.22l2.37.78A8 8 0 0 1 16.62 12.38L13 16h9V7z" /></svg>
    </button>
    {#if compact}
      <!-- Crop and Masks are tabs of the panel; zoom, DNG, the manual and the licences go in the menu. -->
      <button class="icon" class:active={editor.before} onclick={() => editor.toggleBefore()} disabled={editor.status !== 'ready'} title="Before / after" aria-label="Before / after" aria-pressed={editor.before}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /><path d="M4 5h8v14H4z" fill="currentColor" stroke="none" /></svg>
      </button>
      <button class="primary" onclick={() => editor.save()} disabled={editor.status !== 'ready' || editor.readOnly || !!editor.saving || editor.saved} title={editor.standalone ? 'Save the edit in this browser' : 'Save to Immich'}>Save</button>
      <div class="more">
        <button class="icon" onclick={() => (menuOpen = !menuOpen)} aria-label="More" aria-haspopup="menu" aria-expanded={menuOpen}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
        </button>
        {#if menuOpen}
          <div class="menu-shade" role="presentation" onpointerdown={() => (menuOpen = false)}></div>
          <div class="menu" role="menu">
            <button role="menuitem" onclick={() => fromMenu(() => (zoomed ? editor.setZoom(false) : editor.toggleZoom()))} disabled={editor.status !== 'ready' || editor.wholeView}>
              {zoomed ? 'Fit to screen' : 'Zoom to 100 %'}
            </button>
            {#if editor.isRaw && !editor.standalone}
              <button role="menuitem" onclick={() => fromMenu(() => editor.openHdrDialog())} disabled={editor.status !== 'ready' || !!editor.saving}>Merge to HDR…</button>
              <button role="menuitem" onclick={() => fromMenu(() => editor.openDngDialog())} disabled={editor.status !== 'ready' || editor.readOnly || !!editor.saving}>Convert to DNG…</button>
            {/if}
            <button role="menuitem" onclick={() => fromMenu(() => (shortcutsOpen = true))}>Keyboard shortcuts</button>
            <a role="menuitem" href={MANUAL_URL} target="_blank" rel="noopener" onclick={() => (menuOpen = false)}>Manual</a>
            <a role="menuitem" href={LICENSES_URL} target="_blank" rel="noopener" onclick={() => (menuOpen = false)}>Licences and source code</a>
          </div>
        {/if}
      </div>
    {:else}
      <button class:active={zoomed} onclick={() => (zoomed ? editor.setZoom(false) : editor.toggleZoom())} disabled={editor.status !== 'ready' || editor.wholeView} title="Zoom 100 % (Z, or double-click the photo; Ctrl + mouse wheel zooms freely)">
        {zoomed ? 'Fit' : '1:1'}
      </button>
      <button class:active={editor.before} onclick={() => editor.toggleBefore()} disabled={editor.status !== 'ready'} title="Before / after (\)">Before</button>
      <button class:active={editor.tool === 'crop'} onclick={() => editor.setTool(editor.tool === 'crop' ? 'edit' : 'crop')} disabled={editor.status !== 'ready' || editor.readOnly} title="Crop & straighten (R)">Crop</button>
      <button class:active={editor.tool === 'heal'} onclick={() => editor.setTool(editor.tool === 'heal' ? 'edit' : 'heal')} disabled={editor.status !== 'ready' || editor.readOnly} title="Spot removal: heal or clone spots, dust and small distractions (Q)">
        Heal{editor.spots.length ? ` (${editor.spots.length})` : ''}
      </button>
      <button class:active={editor.tool === 'mask'} onclick={() => editor.setTool(editor.tool === 'mask' ? 'edit' : 'mask')} disabled={editor.status !== 'ready' || editor.readOnly} title="Masking: local adjustments with gradients and ranges (Shift+W)">
        Masks{editor.recipe.masks.length ? ` (${editor.recipe.masks.length})` : ''}
      </button>
      <button class="primary" onclick={() => editor.save()} disabled={editor.status !== 'ready' || editor.readOnly || !!editor.saving || editor.saved} title={editor.standalone ? 'Save the edit in this browser (Ctrl+S); Export downloads the photo' : 'Save to Immich (Ctrl+S)'}>
        {editor.recipe.render || editor.standalone ? 'Save' : 'Save to Immich'}
      </button>
      <button class="about keys-button" onclick={() => (shortcutsOpen = true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7 14h10" /></svg>
      </button>
      <a class="about" href={MANUAL_URL} target="_blank" rel="noopener" title="Manual: a guide for every feature, on GitHub" aria-label="Manual">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17v.5" /></svg>
      </a>
      <a class="about" href={LICENSES_URL} target="_blank" rel="noopener" title="immich-raw: licences and source code" aria-label="Licences and source code">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></svg>
      </a>
    {/if}
  </header>

  <!-- The left column on desktops, the Presets tab otherwise. -->
  {#snippet library()}
    <PresetsPanel
      store={presetStore}
      getCurrent={() => $state.snapshot(editor.recipe) as Recipe}
      onApply={(patch, name) => editor.applyPreset(patch, name)}
      amount={editor.presetAmount}
      onAmount={(v) => editor.setPresetAmount(v)}
      onAmountCommit={() => editor.commitPresetAmount()}
      onPreview={(patch) => editor.previewPatch(patch)}
      parseXmp={(text, filename) => editor.parseXmpPreset(text, filename)}
      disabled={editor.readOnly}
    />
    <SnapshotsPanel
      snapshots={editor.snapshots}
      onCreate={(name) => editor.createSnapshot(name)}
      onApply={(id) => editor.applySnapshot(id)}
      onRename={(id, name) => editor.renameSnapshot(id, name)}
      onDelete={(id) => editor.deleteSnapshot(id)}
      disabled={editor.readOnly}
    />
    <HistoryPanel steps={editor.historySteps} index={editor.historyIndex} onJump={(i) => editor.jumpToHistory(i)} />
    <!-- The settings above, what leaves the editor below. -->
    <div class="divider" aria-hidden="true"></div>
    <ExportPanel />
    <UpscalePanel />
    {#if editor.isRaw && !editor.standalone}
      <RawFilePanel />
    {/if}
  {/snippet}

  <!-- Pinned under the column, like Lightroom's Copy and Paste. -->
  {#snippet copyBar()}
    <div class="copy" role="group" aria-label="Copy and paste settings">
      <button onclick={() => (copyOpen = true)} title="Copy settings (Ctrl+Shift+C)">Copy…</button>
      <button onclick={() => editor.pasteSettings()} disabled={!editor.hasClipboard || editor.readOnly} title="Paste settings (Ctrl+Shift+V)">Paste</button>
      <button onclick={() => editor.pastePrevious()} disabled={!editor.hasPrevious || editor.readOnly} title="Paste settings of the last saved photo (Ctrl+Alt+V)">Previous</button>
    </div>
  {/snippet}

  {#if layout === 'desktop'}
    <aside class="left">
      {#if editor.status === 'ready'}
        <div class="library">{@render library()}</div>
        {@render copyBar()}
      {/if}
    </aside>
  {/if}

  <section class="center">
    <div class="views">
    <main class="stage" bind:this={stage}>
      <div
        class="frame"
        style:width="{display.w}px"
        style:height="{display.h}px"
        class:hidden={editor.status !== 'ready'}
        class:zoomed
        class:picking={editor.tool === 'wb'}
        class:targeting={editor.tool === 'tat'}
        role="presentation"
        onpointerdown={onViewDown}
        onpointermove={onViewMove}
        onpointerup={onViewUp}
        onpointercancel={(e) => {
          drag = null;
          touches.delete(e.pointerId);
          if (touches.size < 2) pinch = null;
          if (tat) onViewUp(e);
        }}
        onpointerleave={() => (tatHint = '')}
      >
        <canvas bind:this={canvas} style:width="{display.w}px" style:height="{display.h}px"></canvas>
        {#if editor.tool === 'crop' && editor.status === 'ready'}
          <CropOverlay width={display.w} height={display.h} />
        {/if}
        {#if editor.tool === 'mask' && editor.status === 'ready' && !editor.before}
          <MaskOverlay width={display.w} height={display.h} />
        {/if}
        {#if editor.tool === 'heal' && editor.status === 'ready' && !editor.before}
          <HealOverlay width={display.w} height={display.h} />
        {/if}
        {#if editor.tool === 'upscale' && editor.status === 'ready' && !editor.before}
          <UpscaleOverlay width={display.w} height={display.h} />
        {/if}
        {#if editor.tool === 'denoise' && editor.status === 'ready' && !editor.before}
          <DenoiseOverlay width={display.w} height={display.h} />
        {/if}
        {#if editor.tool === 'upright' && editor.status === 'ready'}
          <UprightOverlay width={display.w} height={display.h} />
          <div class="badge bottom">
            {editor.uprightFailed
              ? 'These guides would turn the photo too far: move or remove one'
              : 'Guided Upright: drag along edges that should be vertical or horizontal · Enter when done'}
          </div>
        {/if}
        {#if editor.before}
          <!-- Beside the navigator, which takes the top left corner while zoomed in. -->
          <div class="badge" style:left={zoomed && editor.status === 'ready' ? `${navSize + 20}px` : null}>Before</div>
        {/if}
        {#if editor.tool === 'tat'}
          <div class="badge bottom">
            Targeted {editor.recipe.profile === 'monochrome' ? 'B&W' : editor.tatTarget === 'bw' ? 'saturation' : editor.tatTarget}{tatHint ? ` · ${tatHint}` : ''} — drag up/down
          </div>
        {/if}
        {#if editor.maskView !== 'none'}<div class="badge right">{editor.maskView === 'sharpenMask' ? 'Sharpening mask' : editor.maskView === 'highlights' ? 'Highlight clipping' : 'Shadow clipping'}</div>{/if}
      </div>
      {#if zoomed && editor.status === 'ready'}
        <!-- Where the zoomed view is in the photo, in the top left corner. -->
        <Navigator maxSize={navSize} />
      {/if}

      {#if editor.status === 'loading' || (editor.status === 'ready' && editor.covered)}
        <!-- The editor's own picture of the photo (kept from the last visit, or its draft's) stays
             until the photo is fully drawn, with the progress as a note under it; another picture
             (Immich's preview, the camera's JPEG) shows behind the loading screen. -->
        {@const cover = editor.status === 'ready'}
        {@const box = cover ? display : previewBox}
        <div class="center-msg" class:cover>
          {#if editor.previewUrl}
            <img
              class="preview"
              class:sized={box}
              src={editor.previewUrl}
              alt=""
              style:width={box ? `${box.w}px` : null}
              style:height={box ? `${box.h}px` : null}
              onload={(e) => {
                const img = e.currentTarget as HTMLImageElement;
                if (img.naturalWidth && img.naturalHeight) previewAspect = img.naturalWidth / img.naturalHeight;
              }}
            />
          {/if}
          {#if editor.keptLook && editor.previewUrl}
            <div class="progress-note">
              <OpenProgress compact steps={editor.openSteps} fallback={editor.loadingText} note={cover ? editor.finishing : null} />
            </div>
          {:else}
            <div class="progress-over">
              <OpenProgress steps={editor.openSteps} fallback={editor.loadingText} />
            </div>
          {/if}
        </div>
      {:else if editor.status === 'auth'}
        <div class="center-msg card">
          <h2>Log in to Immich first</h2>
          <p>The editor uses your Immich session. <a href="/auth/login">Open Immich</a>, log in, then reload this page.</p>
          <p>No Immich? <a href={libraryUrl()}>Edit photos from this device</a>: they stay in this browser.</p>
          <details>
            <summary>Use an API key instead</summary>
            <p class="dim">For setups where the editor runs on a different address than Immich. The key is stored in this browser only.</p>
            <div class="row"><input placeholder="API key" bind:value={apiKey} /><button onclick={() => editor.useApiKey(apiKey)}>Use key</button></div>
          </details>
        </div>
      {:else if editor.status === 'error'}
        <div class="center-msg card">
          <h2>Can't open this photo</h2>
          <p>{editor.error}</p>
          <button onclick={goBack}>{editor.standalone ? 'Your photos' : 'Back to Immich'}</button>
        </div>
      {/if}

      {#if editor.draftConflict}
        <div class="banner">
          <div>
            <strong>This draft is older than the saved edit.</strong>
            Your unsaved changes from {new Date(editor.draftConflict.at).toLocaleString()} were kept in this browser; the edit was saved again since (in another tab or browser).
          </div>
          <button class="primary" onclick={() => editor.keepOlderDraft()}>Keep draft</button>
          <button onclick={() => editor.discardDraft()}>Use saved</button>
        </div>
      {:else if editor.sidecarOffer}
        <div class="banner">
          <div>
            <strong>Lightroom settings found.</strong>
            This RAW's XMP sidecar has {editor.sidecarOffer.applied} settings the editor can apply{editor.sidecarOffer.unmapped ? ` (${editor.sidecarOffer.unmapped} not supported yet)` : ''}.
            {#each editor.sidecarOffer.warnings.slice(0, 3) as w (w)}<div class="dim">{w}</div>{/each}
          </div>
          <button class="primary" onclick={() => editor.applySidecar()}>Apply</button>
          <button onclick={() => editor.dismissSidecar()}>Ignore</button>
        </div>
      {:else if editor.fujiOffer}
        <div class="banner">
          <div>
            {#if editor.fujiOffer.reason === 'camera'}
              <strong>Shot with {editor.fujiOffer.label}.</strong>
              Download the Fujifilm film looks (about {FUJI_LOOKS_MB} MB) to start from it?
            {:else}
              <strong>This edit uses the {editor.fujiOffer.label} film look.</strong>
              It isn't downloaded in this browser yet, so the photo shows with Color (about {FUJI_LOOKS_MB} MB).
            {/if}
            <div class="dim">Community look tables by abpy (CC BY-NC-SA 4.0), kept in this browser. Your photo is not uploaded.</div>
          </div>
          <button class="primary" onclick={() => editor.acceptFujiOffer()}>Download</button>
          <button onclick={() => editor.dismissFujiOffer()}>Not now</button>
          {#if editor.fujiOffer.reason === 'camera'}<button onclick={() => editor.dismissFujiOffer(true)}>Don't ask again</button>{/if}
        </div>
      {:else if editor.notRawNote && editor.status === 'ready'}
        <div class="banner not-raw-note">
          <div>
            <strong>{editor.notRawNote.title}</strong>
            {editor.notRawNote.text}
          </div>
          <button class="primary" onclick={() => editor.dismissNotRawNote()}>OK</button>
        </div>
      {/if}

      {#if editor.saving}
        <div class="saving">
          <div class="card">
            <div>{editor.saving.label}…</div>
            <div class="bar"><i style:width="{Math.round(editor.saving.fraction * 100)}%"></i></div>
            {#if editor.saving.cancel}<button class="cancel" onclick={() => editor.saving?.cancel?.()}>Cancel</button>{/if}
          </div>
        </div>
      {/if}

      {#if editor.status === 'ready' && (editor.notice || editor.error || editor.warning)}
        <div class="toast" class:err={!!editor.error}>
          <span>{editor.error ?? editor.notice ?? editor.warning}</span>
          {#if editor.notice && editor.recipe.render && !editor.error && !editor.dirty}
            <button onclick={goBack}>{editor.standalone ? 'Your photos' : 'Back to Immich'}</button>
          {/if}
          <button class="icon" aria-label="Dismiss" onclick={() => ((editor.notice = null), (editor.error = null), (editor.warning = null))}>✕</button>
        </div>
      {/if}
    </main>
    {#if compareWith && editor.status === 'ready'}
      <CompareView candidateId={compareWith} name={looks.hint(compareWith).asset?.originalFileName ?? ''} zoom={editor.zoom} frame={editor.frame} />
    {/if}
    </div>
    <!-- Stays while the next photo loads, so it keeps its place and its list. -->
    {#if editor.asset && editor.status !== 'auth'}
      <Filmstrip
        ctx={editor.ctx}
        current={editor.asset}
        onSelect={openAsset}
        onNeighbours={(n) => (neighbours = n)}
        canCull={!editor.readOnly}
        canCullView={!editor.standalone}
        onCurrentCull={(info) => (cullInfo = info)}
        bind:stackFor
        unsaved={editor.dirty}
        onCurrentDeleted={afterCurrentDeleted}
        onSaveDrafts={editor.readOnly ? undefined : (ids) => void editor.saveDrafts(ids)}
        currentRenderId={editor.recipe.render?.assetId ?? null}
        bind:selected={selection}
        onSync={editor.readOnly ? undefined : (ids) => (syncFor = ids)}
        startCollapsed={layout === 'stacked' || shortQuery.current}
      />
    {/if}
  </section>

  <aside class="side">
    {#if compact}
      <nav class="tabs" aria-label="Panels">
        {#each TABS as t (t.id)}
          <button class:active={tab === t.id} aria-pressed={tab === t.id} disabled={editor.status !== 'ready' || (t.edits && editor.readOnly)} onclick={() => selectTab(t.id)}>
            {t.label}{t.id === 'mask' && editor.recipe.masks.length ? ` (${editor.recipe.masks.length})` : t.id === 'heal' && editor.spots.length ? ` (${editor.spots.length})` : ''}
          </button>
        {/each}
        {#if layout === 'stacked'}
          <button class="icon fold" onclick={() => (panelFolded = !panelFolded)} aria-label={panelFolded ? 'Show the panel' : 'Hide the panel'} aria-expanded={!panelFolded}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d={panelFolded ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></svg>
          </button>
        {/if}
      </nav>
    {/if}
    <div class="panels">
      {#if compact && tab === 'presets'}
        {#if editor.status === 'ready'}{@render library()}{/if}
      {:else}
        <Scopes
          kind={editor.scope}
          histogram={editor.histogram}
          data={editor.scopeData}
          clipping={editor.clipping}
          onToggleClipping={() => editor.toggleClipping()}
          onKind={(k) => editor.setScope(k)}
          {info}
        />
        {#if editor.status === 'ready'}
          {#if editor.tool === 'crop'}
            <CropPanel />
          {:else if editor.tool === 'mask'}
            <MaskPanel />
          {:else if editor.tool === 'heal'}
            <HealPanel />
          {:else}
            <BasicPanel />
            <ToneCurvePanel />
            <ColorMixerPanel />
            <ColorGradingPanel />
            <DetailPanel />
            <LensPanel />
            <TransformPanel />
            <EffectsPanel />
            <CalibrationPanel />
            <CameraPanel />
          {/if}
        {/if}
      {/if}
    </div>
    {#if compact && tab === 'presets' && editor.status === 'ready'}{@render copyBar()}{/if}
  </aside>
</div>

{#if shortcutsOpen}
  <ShortcutsDialog standalone={editor.standalone} onClose={() => (shortcutsOpen = false)} />
{/if}
<ConvertDngDialog />
<MergeHdrDialog />
<AiDownloadDialog />
<FujiLooksDialog />

{#if editor.exportDialog === 'settings'}
  <ExportSettingsDialog />
{:else if editor.exportDialog === 'album'}
  <BatchExportDialog onClose={() => (editor.exportDialog = null)} />
{/if}

{#if leaving}
  <LeaveDialog
    count={leaving.ids.size}
    fileName={leaving.ids.size === 1 && editor.asset && leaving.ids.has(editor.asset.id) ? editor.asset.originalFileName : null}
    onSave={leaveSaving}
    onDiscard={leaveDiscarding}
    onCancel={() => (leaving = null)}
  />
{/if}

{#if syncFor}
  <CopySettingsDialog
    title="Sync Settings"
    confirmLabel="Sync"
    initial={DEFAULT_GROUPS}
    onConfirm={(groups) => {
      const ids = syncFor;
      syncFor = null;
      if (ids) void editor.syncSettings(ids, groups);
    }}
    onCancel={() => (syncFor = null)}
  />
{/if}

{#if copyOpen}
  <CopySettingsDialog title="Copy Settings" confirmLabel="Copy" initial={DEFAULT_GROUPS} onConfirm={confirmCopy} onCancel={() => (copyOpen = false)} />
{/if}

<style>
  .app {
    display: grid;
    grid-template-columns: 230px 1fr 320px;
    grid-template-rows: 48px 1fr;
    height: 100%;
    /* Phones: the height left by the browser's toolbars. */
    height: 100dvh;
  }
  .app.split {
    grid-template-columns: minmax(0, 1fr) 300px;
  }
  .app.stacked {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 48px minmax(0, 1fr) auto;
  }
  .top {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    background: var(--panel);
    border-bottom: 1px solid #111;
  }
  .title {
    min-width: 0;
  }
  .name {
    color: var(--text-bright);
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  button.cull {
    background: none;
    border: none;
    padding: 0;
    font: inherit;
    color: inherit;
    text-decoration: underline dotted;
    text-underline-offset: 2px;
  }
  button.cull:hover {
    color: var(--text-bright);
  }
  .cull.rejected,
  button.cull.rejected:hover {
    color: var(--danger);
  }
  .flags {
    color: #ffd54a;
  }
  .not-raw {
    color: #e0b43a;
    cursor: help;
  }
  .flags.rejected {
    color: var(--danger);
  }
  button.discard {
    background: none;
    border: none;
    padding: 0 0 0 4px;
    font: inherit;
    color: inherit;
    text-decoration: underline dotted;
    text-underline-offset: 2px;
  }
  button.discard:hover {
    color: var(--text-bright);
  }
  .sub {
    color: var(--text-dim);
    font-size: 11px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .app:not(.desktop) .top {
    gap: 4px;
    padding: 0 6px;
  }
  .more {
    position: relative;
  }
  .menu-shade {
    position: fixed;
    inset: 0;
    z-index: 50;
  }
  .menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 51;
    min-width: 210px;
    display: flex;
    flex-direction: column;
    padding: 4px;
    background: var(--panel-2);
    border: 1px solid var(--line);
    border-radius: 6px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
  }
  .menu button,
  .menu a {
    text-align: left;
    background: none;
    border: none;
    border-radius: 4px;
    padding: 10px 12px;
    color: var(--text);
    text-decoration: none;
  }
  .menu button:hover:not(:disabled),
  .menu a:hover {
    background: var(--line);
    color: var(--text-bright);
  }
  .spacer {
    flex: 1;
  }
  .back {
    border: none;
    background: none;
  }
  .about {
    color: var(--text-dim);
    line-height: 0;
    padding: 4px;
  }
  .about:hover {
    color: var(--text-bright);
  }
  .keys-button {
    background: none;
    border: none;
    border-radius: 4px;
  }
  .left,
  .side {
    background: var(--panel);
    min-height: 0;
  }
  .left {
    display: flex;
    flex-direction: column;
    border-right: 1px solid #111;
  }
  .library {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  /* Between the settings (Presets, Snapshots, History) and what leaves the editor (Export, ...). */
  .divider {
    height: 10px;
    background: var(--bg);
    border-bottom: 1px solid #111;
  }
  .side {
    display: flex;
    flex-direction: column;
    border-left: 1px solid #111;
  }
  .panels {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .app.stacked .side {
    height: 44dvh;
    border-left: none;
    border-top: 1px solid #111;
  }
  .app.stacked.folded .side {
    height: auto;
  }
  .app.stacked.folded .panels {
    display: none;
  }
  .tabs {
    flex: none;
    display: flex;
    gap: 2px;
    padding: 4px;
    border-bottom: 1px solid #111;
  }
  .tabs button {
    flex: 1;
    min-width: 0;
    background: none;
    border: 1px solid transparent;
    border-radius: 4px;
    padding: 7px 4px;
    font-size: 13px;
    color: var(--text-dim);
    white-space: nowrap;
  }
  .tabs button.active {
    background: var(--panel-2);
    border-color: transparent;
    color: var(--accent);
  }
  .tabs .fold {
    flex: none;
    padding: 7px 10px;
  }
  .copy {
    flex: none;
    display: flex;
    gap: 6px;
    padding: 8px 10px;
    border-top: 1px solid #111;
    background: var(--panel-2);
  }
  .app.stacked.folded .copy {
    display: none;
  }
  .copy button {
    flex: 1;
    padding: 4px 4px;
  }
  .center {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  /* The photo, and Compare's photo next to it. */
  .views {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    background: var(--bg-view);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .frame {
    position: relative;
    box-shadow: 0 2px 18px rgba(0, 0, 0, 0.6);
    cursor: zoom-in;
    touch-action: none;
  }
  .frame.zoomed {
    position: absolute;
    inset: 0;
    box-shadow: none;
    cursor: grab;
  }
  .frame.zoomed:active {
    cursor: grabbing;
  }
  .frame.hidden {
    visibility: hidden;
    position: absolute;
  }
  .frame.picking {
    cursor: crosshair;
  }
  .frame.targeting,
  .frame.targeting:active {
    cursor: ns-resize;
  }
  canvas {
    display: block;
  }
  .badge {
    position: absolute;
    top: 8px;
    left: 8px;
    background: rgba(0, 0, 0, 0.6);
    padding: 2px 8px;
    border-radius: 3px;
    color: var(--text-bright);
    pointer-events: none;
  }
  .badge.right {
    left: auto;
    right: 8px;
  }
  .badge.bottom {
    top: auto;
    bottom: 8px;
  }
  .center-msg {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }
  /* Where the photo will be drawn, like .frame; hidden until its size is known. */
  .preview {
    visibility: hidden;
    box-shadow: 0 2px 18px rgba(0, 0, 0, 0.6);
  }
  .preview.sized {
    visibility: visible;
  }
  .progress-over {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }
  .progress-over > :global(*) {
    pointer-events: auto;
  }
  /* Over the photo, which is open already: the photo takes the clicks (an edit ends the cover). */
  .center-msg.cover {
    pointer-events: none;
  }
  .progress-note {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 12px;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  .bar {
    height: 4px;
    background: #333;
    border-radius: 2px;
    margin-top: 8px;
    overflow: hidden;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.15s;
  }
  .card {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 18px 22px;
    max-width: 460px;
    margin: auto;
  }
  .center-msg.card {
    position: absolute;
    inset: auto;
  }
  .card h2 {
    margin: 0 0 8px;
    font-size: 16px;
    color: var(--text-bright);
  }
  .card a {
    color: var(--accent);
  }
  .dim {
    color: var(--text-dim);
  }
  .row {
    display: flex;
    gap: 8px;
  }
  .row input {
    flex: 1;
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 4px;
    padding: 4px 8px;
  }
  .banner {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    background: var(--panel);
    border: 1px solid var(--accent);
    border-radius: 6px;
    padding: 10px 12px;
    max-width: 80%;
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.5);
  }
  .banner button {
    white-space: nowrap;
  }
  .banner.not-raw-note {
    border-color: #e0b43a;
  }
  .saving {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .saving .card {
    min-width: 300px;
  }
  .saving .cancel {
    display: block;
    margin: 10px auto 0;
  }
  .toast {
    position: absolute;
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 6px;
    padding: 8px 10px 8px 14px;
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.5);
    max-width: 80%;
  }
  .toast.err {
    border-color: var(--danger);
  }
  /* Phones: messages span the photo instead of floating in its middle. */
  @media (max-width: 599px) {
    .banner,
    .toast {
      left: 8px;
      right: 8px;
      transform: none;
      max-width: none;
    }
    .banner {
      flex-wrap: wrap;
    }
    .card {
      max-width: calc(100% - 24px);
      padding: 16px;
    }
    .saving .card {
      min-width: 0;
      width: calc(100% - 48px);
    }
  }
</style>
