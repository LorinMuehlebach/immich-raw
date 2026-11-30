// How Immich's selection buttons hand the selected photos to an editor page (export: ?export=<key>,
// auto-stack: ?cull=<key>, geotag: ?geotag=<key>, cull view: ?review=<key>): the asset ids go into
// localStorage (Immich and the editor share the origin) under a one-off key. A URL would be too
// long for thousands of ids. The mechanics are @immich-frontend-plugins/kit's (withHandoff, takeHandoff).

// Every page uses it. Older than the kit's "<name>.handoff." default and kept, so handoffs
// written by an older inject.js still open.
export const HANDOFF_PREFIX = 'immich-raw.export.';

export { HANDOFF_MAX_AGE_MS, parseHandoff, type SelectionHandoff } from '@immich-frontend-plugins/kit/handoff';
