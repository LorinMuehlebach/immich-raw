// Adds to Immich's pages, through the immich-plugins runtime (registerPlugin):
// - in the asset viewer: "Edit RAW" ("Edit" on a photo that has no RAW) and, for photos in a
//   culler stack, "Compare stack" (the editor's stack window);
// - in the toolbar shown while photos are selected: "Export" (the editor's export page),
//   "Auto-stack" (two or more photos, where the culler serves this user), "Geotag" (positions
//   from GPS tracks) and "Cull" (the cull view).
// Loaded into Immich's page by immich-plugin-loader (/immich-raw/inject.js). Without the loader
// (this container's own pass-through) registerPlugin starts the runtime bundled with the kit.
// The runtime places the buttons, keeps them across Immich's re-renders, leaves out shared
// links, trash and the locked folder, and reads the full selection.
import { withHandoff } from '@immich-frontend-plugins/kit/handoff';
import { openPluginPage } from '@immich-frontend-plugins/kit/pwa';
import { refreshPlugin, registerPlugin, type ClickContext, type SelectedAssets, type ViewerRoute } from '@immich-frontend-plugins/kit/register';
import { serviceAvailable } from '@immich-frontend-plugins/kit/services';
import { createCullerCheck } from './culler.ts';
import { HANDOFF_PREFIX } from './handoff.ts';
import { createEditTargetResolver } from './raw.ts';
import { editorUrl, stackPageUrl } from './routes.ts';
import { createCullerStackResolver } from './stack.ts';

const NAME = 'immich-raw';
const EDITOR_BASE = `/${NAME}/`;
const CULLER_API = `${EDITOR_BASE}culler/api/v1`;

// Material Design Icons "camera-iris" (Apache-2.0), the icon set Immich uses.
const ICON_PATH =
  'M13.73,15L9.83,21.76C10.53,21.91 11.25,22 12,22C14.4,22 16.6,21.15 18.32,19.75L14.66,13.4M2.46,15C3.38,17.92 5.61,20.26 8.45,21.34L12.12,15M8.54,12L4.64,5.25C3,7 2,9.39 2,12C2,12.68 2.07,13.35 2.2,14H9.69M21.8,10H14.31L14.6,10.5L19.36,18.75C21,16.97 22,14.6 22,12C22,11.31 21.93,10.64 21.8,10M21.54,9C20.62,6.07 18.39,3.74 15.55,2.66L11.88,9M9.4,10.5L14.17,2.24C13.47,2.09 12.75,2 12,2C9.6,2 7.4,2.84 5.68,4.25L9.34,10.6L9.4,10.5Z';

// Material Design Icons "camera-burst" (Apache-2.0), Immich's own icon for stacks.
const STACK_ICON_PATH =
  'M1,5H3V19H1V5M5,5H7V19H5V5M22,5H10A1,1 0 0,0 9,6V18A1,1 0 0,0 10,19H22A1,1 0 0,0 23,18V6A1,1 0 0,0 22,5M11,17L13.5,13.85L15.29,16L17.79,12.78L21,17H11Z';

// Material Design Icons "export-variant" (Apache-2.0).
const EXPORT_ICON_PATH =
  'M12,1L8,5H11V14H13V5H16M18,23H6C4.89,23 4,22.1 4,21V9A2,2 0 0,1 6,7H9V9H6V21H18V9H15V7H18A2,2 0 0,1 20,9V21A2,2 0 0,1 18,23Z';

// Material Design Icons "star-box-multiple-outline" (Apache-2.0): a stack of photos, the best starred.
const CULL_ICON_PATH =
  'M4 6V20H18V22H3C2.4 22 2 21.6 2 21V6H4M12.1 10.6L10.2 8.8L12.8 8.4L14 6L15.2 8.4L17.8 8.8L15.9 10.7L16.3 13.3L14 12L11.6 13.2L12.1 10.6M8 2H20C21.11 2 22 2.9 22 4V16C22 17.11 21.11 18 20 18H8C6.9 18 6 17.11 6 16V4C6 2.9 6.9 2 8 2M8 4V16H20V4H8Z';

// Material Design Icons "map-marker" (Apache-2.0).
const GEOTAG_ICON_PATH =
  'M12,11.5A2.5,2.5 0 0,1 9.5,9A2.5,2.5 0 0,1 12,6.5A2.5,2.5 0 0,1 14.5,9A2.5,2.5 0 0,1 12,11.5M12,2A7,7 0 0,0 5,9C5,14.25 12,22 12,22C12,22 19,14.25 19,9A7,7 0 0,0 12,2Z';

// An image with a check mark, after Material Design Icons "image-check-outline" (Apache-2.0).
const REVIEW_ICON_PATH =
  'M21,9V19A2,2 0 0,1 19,21H5A2,2 0 0,1 3,19V5A2,2 0 0,1 5,3H15V5H5V19H19V9H21M7,15L10,11L12,13.5L15,10L18,15H7M21.5,2.5L17.5,6.5L15.5,4.5L14.5,5.5L17.5,8.5L22.5,3.5L21.5,2.5Z';

const editTarget = createEditTargetResolver();
const inCullerStack = createCullerStackResolver(CULLER_API);
const cullerServesUser = createCullerCheck(CULLER_API);

/** The page Immich is on, to come back to from the editor. */
const returnPath = () => location.pathname + location.search;

async function editHref(route: ViewerRoute): Promise<string> {
  const t = await editTarget(route.assetId);
  if (!t) throw new Error('no edit target');
  return editorUrl(EDITOR_BASE, t.sourceId, route.context, returnPath(), t.copyId);
}

/** Whether the culler works for this user. The loader's health check (when there is a loader) saves the request while it is down. */
let lastCuller: boolean | null = null;
async function cullerAvailable(): Promise<boolean> {
  const ok = (await serviceAvailable(NAME, 'culler')) !== false && (await cullerServesUser());
  // A changed answer (the culler came up, or another user logged in) asks the buttons again.
  if (lastCuller !== null && ok !== lastCuller) refreshPlugin(NAME);
  lastCuller = ok;
  return ok;
}

/** Opens an editor page (`?<param>=<handoff key>`) for the selected photos. */
const openWith = (param: string) => (sel: SelectedAssets, ctx: ClickContext) =>
  openPluginPage(withHandoff(EDITOR_BASE, param, HANDOFF_PREFIX, sel), { newTab: ctx.newTab });

registerPlugin({
  name: NAME,
  apiVersion: 1,
  viewerButtons: [
    // One of the two shows: their label depends on whether the photo to edit is a RAW.
    {
      id: 'edit-raw',
      label: 'Edit RAW',
      icon: ICON_PATH,
      order: 10,
      visible: async (route) => (await editTarget(route.assetId))?.isRaw === true,
      href: editHref,
    },
    {
      id: 'edit',
      label: 'Edit',
      title: "Edit with immich-raw: this photo isn't a RAW, so the result won't be as good as from a RAW",
      icon: ICON_PATH,
      order: 10,
      visible: async (route) => (await editTarget(route.assetId))?.isRaw === false,
      href: editHref,
    },
    {
      id: 'stack',
      label: 'Compare stack',
      title: 'Compare stack with immich-raw: look through the shots of this stack, pick the best, delete the others',
      icon: STACK_ICON_PATH,
      order: 11,
      visible: (route) => inCullerStack(route.assetId),
      href: (route) => stackPageUrl(EDITOR_BASE, route.assetId, route.context, returnPath()),
    },
  ],
  selectionButtons: [
    {
      id: 'export',
      label: 'Export with immich-raw',
      title: 'Export with immich-raw: renders the selected photos (with their edit) in the browser',
      icon: EXPORT_ICON_PATH,
      order: 10,
      onClick: openWith('export'),
    },
    {
      id: 'auto-stack',
      label: 'Auto-stack and pick the best',
      title: 'Auto-stack with immich-raw: stacks similar photos of the selection and picks the best of each (you choose what counts first)',
      icon: CULL_ICON_PATH,
      order: 11,
      visible: async (ctx) => ctx.count >= 2 && (await cullerAvailable()),
      onClick: openWith('cull'),
    },
    {
      id: 'geotag',
      label: 'Geotag with immich-raw',
      title: 'Geotag with immich-raw: positions for the selected photos from GPS tracks (GPX, KML, TCX)',
      icon: GEOTAG_ICON_PATH,
      order: 12,
      onClick: openWith('geotag'),
    },
    {
      id: 'review',
      label: 'Cull with immich-raw',
      title: 'Cull with immich-raw: look through the selected photos, pick, reject, and review the ones marked for deletion',
      icon: REVIEW_ICON_PATH,
      order: 13,
      onClick: openWith('review'),
    },
  ],
});
