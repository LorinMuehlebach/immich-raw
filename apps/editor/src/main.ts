import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import BatchExportPage from './lib/ui/BatchExportPage.svelte';
import GeotagPage from './lib/ui/GeotagPage.svelte';
import LibraryPage from './lib/ui/LibraryPage.svelte';
import ReviewPage from './lib/ui/ReviewPage.svelte';
import StackPage from './lib/ui/StackPage.svelte';
import { installLocalApi } from './lib/standalone/install.ts';
import { APP_NAME, STANDALONE } from './lib/standalone/mode.ts';
import { installDoubleTap } from './lib/touch.ts';

installDoubleTap();
const params = new URLSearchParams(location.search);
// Without Immich (?local, or a standalone build): the photos kept in this browser, and the editor
// on one of them (?local&asset=<id>); requests to Immich's API are answered in the page.
// With Immich: ?export=<key> / ?geotag=<key> / ?review=<key> are the export, geotag and cull view
// pages Immich's selection buttons open (?cull=<key>, the old auto-stack link, opens the cull view
// too); ?stack=<asset id> the stack window Immich's "Compare stack" button opens. Otherwise the editor.
if (STANDALONE) {
  installLocalApi();
  document.title = APP_NAME;
}
const Page = STANDALONE
  ? params.has('asset')
    ? App
    : LibraryPage
  : params.has('export')
    ? BatchExportPage
    : params.has('geotag')
      ? GeotagPage
      : params.has('review') || params.has('cull')
        ? ReviewPage
        : params.has('stack')
          ? StackPage
          : App;
mount(Page, { target: document.getElementById('app')! });
