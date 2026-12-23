// The agent bridge: what the MCP server (services/editor-mcp) calls in an editor page it opened
// headless with ?agent. Everything goes through the real Editor, so an agent's edit renders,
// saves and lands in History exactly like one made by hand. Every method returns plain JSON.
import { applyPatch, normalizeRecipe, type Recipe } from '@immich-raw/recipe';
import { fujiLooks } from '../fuji-looks.svelte.ts';
import type { Editor } from '../state/editor.svelte.ts';
import type { AgentBridge, AgentState } from './protocol.ts';
import { imageStats } from './stats.ts';

const plain = <T>(v: T): T => $state.snapshot(v) as T;

const frames = (n: number) =>
  new Promise<void>((resolve) => {
    const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
    step(n);
  });

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function installAgentBridge(editor: Editor): void {
  const state = (): AgentState => ({
    status: editor.status,
    error: editor.error,
    warning: editor.warning,
    notice: editor.notice,
    asset: editor.asset ? { id: editor.asset.id, originalFileName: editor.asset.originalFileName, isRaw: editor.isRaw, ownerId: editor.asset.ownerId } : null,
    readOnly: editor.readOnly,
    dirty: editor.dirty,
    copyId: editor.copyId,
    copies: editor.copies.map((c) => ({ id: c.id, name: c.name })),
    recipe: plain(editor.recipe),
    start: editor.startingRecipe(),
    history: { steps: editor.historySteps.map((s) => s.label), index: editor.historyIndex },
    fullStatus: editor.fullStatus,
  });

  const ready = () => {
    if (editor.status !== 'ready' || !editor.renderer) throw new Error(editor.error ?? `The photo is not open (${editor.status}).`);
    return editor.renderer;
  };

  /** A change refused because the photo is read-only leaves a notice instead of throwing. */
  const writable = () => {
    ready();
    if (editor.readOnly) throw new Error('This photo belongs to someone else: it can be previewed but not edited.');
  };

  const bridge: AgentBridge = {
    async waitReady(timeoutMs) {
      const until = performance.now() + timeoutMs;
      while (editor.status === 'loading') {
        if (performance.now() > until) throw new Error('Opening the photo took too long.');
        await new Promise((r) => setTimeout(r, 100));
      }
      if (editor.status === 'auth') throw new Error('Immich did not accept the API key.');
      if (editor.status !== 'ready') throw new Error(editor.error ?? 'The photo could not be opened.');
      // The first render ran; one more lets the lens profile and looks loaded since apply.
      editor.requestRender();
      await frames(2);
      return state();
    },

    state,

    async preview(patch, maxSide, quality) {
      const renderer = ready();
      const base = plain(editor.recipe);
      const recipe = patch ? normalizeRecipe(applyPatch(structuredClone(base), plain(patch))) : base;
      // A render on screen syncs the lens and AI masks with the edit first.
      editor.requestRender();
      await frames(2);
      await editor.ai.ready(recipe);
      const { image } = renderer.renderSmall(recipe, maxSide);
      const canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext('2d')!.putImageData(image, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
      return {
        jpeg: base64(new Uint8Array(await blob.arrayBuffer())),
        width: image.width,
        height: image.height,
        stats: imageStats(image.data, image.width, image.height),
      };
    },

    edit(patch, label, reset) {
      writable();
      if (reset) editor.resetAll();
      if (Object.keys(patch).length) editor.applyPatch(patch, label);
      return state();
    },

    autoTone() {
      writable();
      editor.autoTone();
      return state();
    },

    undo(steps) {
      writable();
      for (let i = 0; i < steps && editor.canUndo; i++) editor.undo();
      return state();
    },

    async save(allowLookDownload) {
      writable();
      // A Fujifilm film look not in this browser asks before downloading: answer for the agent.
      const answer = setInterval(() => {
        if (fujiLooks.asking) fujiLooks.answer(allowLookDownload);
      }, 100);
      try {
        editor.error = null;
        const ok = await editor.save();
        return { ok, notice: editor.notice, error: editor.error, renderId: editor.recipe.render?.assetId ?? null, state: state() };
      } finally {
        clearInterval(answer);
      }
    },

    async exportFile(preset) {
      ready();
      const out = await editor.exportForAgent(preset);
      if (!out) throw new Error('The editor is busy (saving or exporting).');
      return { base64: base64(out.file.bytes), name: out.name, mime: out.file.mime, width: out.file.width, height: out.file.height, notes: out.notes };
    },
  };
  (globalThis as { __rawAgent?: AgentBridge }).__rawAgent = bridge;
}
