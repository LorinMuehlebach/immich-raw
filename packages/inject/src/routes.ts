// Links into the editor. Which Immich page shows which asset (parseViewerRoute, pageContext, …)
// comes from @immich-frontend-plugins/kit and is re-exported here for the editor.
import { isSafeReturnPath, UUID_SOURCE } from '@immich-frontend-plugins/kit/routes';

export { isExcludedPath, isSafeReturnPath, pageContext, parseViewerRoute, type ViewerRoute } from '@immich-frontend-plugins/kit/routes';

export function editorUrl(base: string, rawId: string, context: string, returnPath: string, copyId: string | null = null): string {
  const params = new URLSearchParams({ asset: rawId, ctx: context });
  // A virtual copy's JPEG opens that copy.
  if (copyId) params.set('copy', copyId);
  if (isSafeReturnPath(returnPath)) params.set('return', returnPath);
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}${params.toString()}`;
}

/** The editor's stack window for the stack `assetId` is in, as a page of its own. */
export function stackPageUrl(base: string, assetId: string, context: string, returnPath: string): string {
  const params = new URLSearchParams({ stack: assetId, ctx: context });
  if (isSafeReturnPath(returnPath)) params.set('return', returnPath);
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}${params.toString()}`;
}

const VIEWER_ASSET = new RegExp(`/photos/(${UUID_SOURCE})(?:/|$)`, 'i');

/**
 * The grid an Immich viewer page belongs to, scrolled to its photo (Lightroom's G, Library grid).
 * Immich 3.4 leaves its viewer the same way: it drops `/photos/<id>…` from the path (the timeline's
 * viewer, `/photos/<id>`, becomes `/photos`) and keeps the query; `?at=<id>` scrolls the grid.
 * `assetId`: the photo to scroll to when the path names none.
 */
export function gridPath(viewerPath: string, assetId: string | null = null): string {
  const url = new URL(viewerPath, 'http://immich.invalid');
  const at = VIEWER_ASSET.exec(url.pathname)?.[1] ?? assetId;
  const path = url.pathname.replace(/\/photos(\/.*)?$/, '') || '/photos';
  const params = new URLSearchParams(url.search);
  params.delete('at');
  if (at) params.set('at', at);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
