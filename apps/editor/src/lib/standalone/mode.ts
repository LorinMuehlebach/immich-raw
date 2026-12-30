// Standalone: the editor without Immich. Photos are opened from this device and kept in this
// browser (store.ts); a small stand-in for Immich's API (local-api.ts) answers the editor's
// requests from there, so the editor, its filmstrip, drafts, virtual copies, snapshots and
// history work as they do with Immich. Saving keeps the edit in this browser; Export downloads it.
//
// On with `?local` in the address, or always in a standalone build (VITE_STANDALONE=1, see
// apps/editor/package.json build:standalone): a site that serves the editor without Immich.

/** Built without Immich: every page is standalone. */
export const STANDALONE_BUILD = import.meta.env.VITE_STANDALONE === '1';

/** Whether an address opens the editor standalone. */
export function isStandaloneUrl(search: string): boolean {
  return STANDALONE_BUILD || new URLSearchParams(search).has('local');
}

/** This page runs without Immich. */
export const STANDALONE = typeof location !== 'undefined' && isStandaloneUrl(location.search);

/** The name the pages show: standalone, the editor has nothing to do with Immich. */
export const APP_NAME = STANDALONE ? 'RAW editor' : 'immich-raw';

/** The page listing the photos kept in this browser, scrolled to `assetId` when given. */
export function libraryUrl(assetId?: string | null): string {
  return `${import.meta.env.BASE_URL}?local${assetId ? `#${assetId}` : ''}`;
}

/** The editor on a photo kept in this browser. */
export function localEditorUrl(assetId: string): string {
  return `${import.meta.env.BASE_URL}?local&asset=${encodeURIComponent(assetId)}`;
}
