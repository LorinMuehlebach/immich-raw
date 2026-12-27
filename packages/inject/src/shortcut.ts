// D in Immich's photo viewer opens the editor (Lightroom's key for Develop), like the Edit RAW
// button. Immich 3.4 leaves D free there: it moves by a day in the timeline's grid, and Shift+D
// downloads.
import { parseViewerRoute, type ViewerRoute } from './routes.ts';

/** D alone, pressed once (not held down) and not already handled by the page. */
export function isEditKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat' | 'isComposing' | 'defaultPrevented'>): boolean {
  return e.key.toLowerCase() === 'd' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.repeat && !e.isComposing && !e.defaultPrevented;
}

export interface EditShortcutDeps {
  /** Immich's current path. */
  path(): string;
  /** The key belongs to something else: a text field, or a dialog over the photo. */
  taken(e: KeyboardEvent): boolean;
  /** The editor's page for the photo, or null when it can't be edited (a video). */
  href(route: ViewerRoute): Promise<string | null>;
  open(url: string): void;
}

/** The keydown handler. Does nothing outside the viewer, so D keeps moving by a day in the grid. */
export function createEditShortcut(deps: EditShortcutDeps): (e: KeyboardEvent) => Promise<void> {
  /** The path whose photo is being looked up. */
  let pending: string | null = null;
  return async (e) => {
    if (!isEditKey(e) || deps.taken(e)) return;
    const path = deps.path();
    const route = parseViewerRoute(path);
    if (!route) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (pending === path) return;
    pending = path;
    try {
      const url = await deps.href(route);
      // Not when Immich moved on to another photo meanwhile.
      if (url && deps.path() === path) deps.open(url);
    } catch (err) {
      console.error('[immich-raw] opening the editor', err);
    } finally {
      if (pending === path) pending = null;
    }
  };
}

/** Whether the key was typed into a field, or a dialog is open. */
export function keyTaken(e: KeyboardEvent): boolean {
  const el = e.composedPath()[0];
  if (el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select'))) return true;
  return document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') !== null;
}
