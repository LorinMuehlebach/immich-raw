import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import BatchExportPage from './lib/ui/BatchExportPage.svelte';
import GeotagPage from './lib/ui/GeotagPage.svelte';
import ReviewPage from './lib/ui/ReviewPage.svelte';
import StackPage from './lib/ui/StackPage.svelte';
import { installDoubleTap } from './lib/touch.ts';

installDoubleTap();
// ?export=<key> / ?geotag=<key> / ?review=<key>: the export, geotag and cull view pages Immich's
// selection buttons open (?cull=<key>, the old auto-stack page, opens the cull view on Stacks).
// ?stack=<asset id>: the stack window Immich's "Compare stack" button opens. Otherwise the editor.
const params = new URLSearchParams(location.search);
const Page = params.has('export') ? BatchExportPage : params.has('geotag') ? GeotagPage : params.has('review') || params.has('cull') ? ReviewPage : params.has('stack') ? StackPage : App;
mount(Page, { target: document.getElementById('app')! });
