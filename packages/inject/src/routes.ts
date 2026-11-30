// Links into the editor. Which Immich page shows which asset (parseViewerRoute, pageContext, …)
// comes from @immich-frontend-plugins/kit and is re-exported here for the editor.
import { isSafeReturnPath } from '@immich-frontend-plugins/kit/routes';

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
