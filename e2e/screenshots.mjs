// Takes the screenshots of the guides in docs/ (docs/images/<section>/<name>.jpg) on a test Immich
// with the demo's eight RAWs (deploy/demo/fetch-photos.mjs): the try-it demo (deploy/demo).
// Usage: node e2e/screenshots.mjs [section ...] [--only name,...]      (default: all sections)
//   --only: write just these screenshots of the sections (e.g. --only tone-curve); the rest of each
//   section still runs, as later pictures may build on it.
//   sections: getting-started editing upright heal masks polygon workflow scopes copies export upscale dng stacking cull mobile readme standalone
//   standalone needs no Immich: it starts the editor's dev server and adds the demo's files from
//   DEMO_PHOTOS_DIR (the folder deploy/demo/fetch-photos.mjs wrote).
//   IMMICH_URL (default http://127.0.0.1:8088); HEADED=1 shows the browser; BROWSER_CHANNEL=chromium
//   on Linux (Edge by default).
// - Needs internet once, for the AI mask and upscale models and the Fujifilm looks. They stay in
//   the browser profile in e2e/out/screenshots-profile.
// - stacking and cull need the culler and the demo's bursts (deploy/demo with --profile culler).
// - It changes the instance: it resets venice-dawn (e2e/reset.mjs) and saves an edit of it, makes the
//   albums "immich-raw samples" and "immich-raw bursts" if missing, and stacks the bursts and takes
//   the stacks apart again. It turns off Immich's check for new versions.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { LR_PRESET } from '../packages/xmp/src/fixtures/preset.ts';

const BASE = process.env.IMMICH_URL ?? 'http://127.0.0.1:8088';
const OUT = 'docs/images';
// The demo's photos (deploy/demo/fetch-photos.mjs), by the start of their file names.
const DEMO_PHOTOS = ['venice-dawn', 'night-piazza', 'signal-hill', 'sky-on-fire', 'lighthouse', 'kitten', 'cat', 'fog-sunrise'];
const LOGIN = { email: 'admin@example.com', password: 'raw-editor-e2e' };
// --lang: Immich takes its date format from the browser's language, not from the locale setting.
// The GPU through Direct3D on Windows and Vulkan elsewhere; without it Chromium renders in software
// (SwiftShader) and the editor is too slow for the timeouts below.
const ANGLE = process.platform === 'win32' ? ['--use-angle=d3d11'] : ['--use-angle=vulkan', '--enable-features=Vulkan'];
const ARGS = ['--enable-gpu', ...ANGLE, '--enable-unsafe-webgpu', '--lang=en-US'];
const HEADLESS = !process.env.HEADED;
const CHANNEL = process.env.BROWSER_CHANNEL ?? 'msedge';
const SECTIONS = {
  'getting-started': gettingStarted,
  editing,
  upright,
  heal,
  masks,
  polygon,
  workflow,
  scopes,
  copies,
  export: exporting,
  upscale,
  dng,
  stacking,
  cull,
  mobile,
  readme,
  standalone,
};
const args = process.argv.slice(2);
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? new Set((args[onlyAt + 1] ?? '').split(',').filter(Boolean)) : null;
const chosen = onlyAt < 0 ? args : args.filter((_, i) => i !== onlyAt && i !== onlyAt + 1);
for (const s of chosen) if (!SECTIONS[s]) throw new Error(`unknown section "${s}"; the sections are: ${Object.keys(SECTIONS).join(' ')}`);

const errors = [];
/** @type {import('playwright-core').BrowserContext} */
let ctx;
/** @type {import('playwright-core').Page} */
let page;
let editorsOpened = 0;
// Only the standalone section works without Immich.
if (!chosen.length || chosen.some((s) => s !== 'standalone')) await launch();

/**
 * (Re)starts the browser. A kept profile: the AI models, the upscale model and the film looks
 * download once. Restarting every few editor pages keeps the GPU memory from running out.
 */
async function launch() {
  if (ctx) await ctx.close();
  page = undefined;
  ctx = await chromium.launchPersistentContext('e2e/out/screenshots-profile', {
    channel: CHANNEL,
    headless: HEADLESS,
    args: ARGS,
    viewport: { width: 1600, height: 1000 },
    locale: 'en-US',
    acceptDownloads: true,
  });
  await ctx.addInitScript(noFujiBanner);
  await ctx.request.post(`${BASE}/api/auth/login`, { data: LOGIN });
  await noVersionNotice();
}

/** Turns off Immich's check for new versions on the test instance: its notice covers the pages. */
async function noVersionNotice() {
  const config = await api('GET', '/system-config');
  if (!config?.newVersionCheck?.enabled) return;
  config.newVersionCheck.enabled = false;
  await api('PUT', '/system-config', config);
}

// --- sections ---------------------------------------------------------------------------------------

async function gettingStarted() {
  const raw = await find('venice-dawn');
  execFileSync('node', ['e2e/reset.mjs', 'venice-dawn'], { stdio: 'inherit', env: { ...process.env, IMMICH_URL: BASE } });
  // Immich's viewer with the Edit RAW button, outlined.
  await newPage();
  await page.goto(`${BASE}/photos/${raw.id}`);
  const button = page.locator('[data-immich-plugin^="immich-raw:edit"]').first();
  await button.waitFor({ timeout: 30000 });
  await page.waitForTimeout(2500);
  await outline('[data-immich-plugin^="immich-raw:edit"]');
  await shot('getting-started', 'immich-button');
  // The editor, opened through the button: Auto tone plus a few sliders.
  await button.click();
  await page.waitForURL(/\/immich-raw\/\?asset=/, { timeout: 30000 });
  await ready();
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  await setSlider('Vibrance', 25);
  await setSlider('Clarity', 15);
  await setSlider('Dehaze', 10);
  await settle(1500);
  await shot('getting-started', 'editor');
  // Saved, with the way back to Immich.
  await page.keyboard.press('Control+s');
  await page.locator('.toast', { hasText: 'Saved to Immich' }).waitFor({ timeout: 300000 });
  await shot('getting-started', 'saved');
  // Back in Immich: the edited JPEG on top of the RAW's stack.
  await page.keyboard.press('Escape');
  await page.waitForURL((u) => !u.pathname.startsWith('/immich-raw/'), { timeout: 60000 });
  await page.waitForTimeout(4000);
  await shot('getting-started', 'immich-result');
}

async function editing() {
  const main = await find('venice-dawn');
  // A film look, downloading the looks when they aren't in the browser yet.
  await openEditor(main);
  const profile = page.locator('aside.side .line:has(.lbl:text-is("Profile")) select');
  await profile.selectOption('fuji-classic-chrome');
  await page.waitForTimeout(800);
  const ask = page.getByRole('alertdialog');
  if (await ask.count()) await ask.getByRole('button', { name: 'Download', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('option[value="fuji-classic-chrome"]')?.textContent?.includes('download'), null, { timeout: 180000 });
  if ((await profile.inputValue()) !== 'fuji-classic-chrome') await profile.selectOption('fuji-classic-chrome');
  await settle(1500);
  await shot('editing', 'profile');

  await openEditor(main);
  const curve = await openPanel('Tone Curve');
  await curve.getByRole('button', { name: 'RGB', exact: true }).click();
  await ed(() => globalThis.__editor.setCurvePoints('master', [[0, 0], [64, 46], [192, 212], [255, 255]], true));
  await settle();
  await shot('editing', 'tone-curve');

  // The sunset: orange clouds in a blue sky.
  await openEditor(await find('sky-on-fire'));
  const mixer = await openPanel('Color Mixer');
  await mixer.locator('.tabs button', { hasText: 'Saturation' }).first().click();
  await setIn(mixer, 'Orange', 40);
  await setIn(mixer, 'Blue', -40);
  await mixer.getByRole('button', { name: 'Targeted adjustment' }).click();
  await page.mouse.move(...(await at(0.6, 0.385)));
  await settle();
  await shot('editing', 'color-mixer', undefined, { keepMouse: true });
  await page.keyboard.press('Escape');

  await openEditor(main);
  await openPanel('Color Grading');
  await ed(() => {
    const e = globalThis.__editor;
    e.setWheel('shadows', 200, 35, true);
    e.setWheel('highlights', 40, 30, true);
  });
  await settle();
  await shot('editing', 'color-grading');

  // Detail at 100 %, on a window box with flowers.
  await openEditor(main);
  await ed(() => globalThis.__editor.applyPatch({ detail: { sharpenAmount: 70, nrLuminance: 20 } }, 'Detail'));
  await openPanel('Detail');
  await page.waitForFunction(() => globalThis.__editor.fullStatus === 'ready', null, { timeout: 180000 });
  await page.mouse.dblclick(...(await at(0.42, 0.19)));
  await settle(1500);
  await shot('editing', 'detail');

  // Lensfun's profile of the Canon kit zoom: the dark corners and the distortion go.
  await openEditor(await find('signal-hill'));
  await page.waitForFunction(() => !globalThis.__editor.lensInfo.searching, null, { timeout: 30000 });
  await ed(() => {
    const e = globalThis.__editor;
    e.setLensFlag('profile', true);
    e.setLensFlag('removeCA', true);
  });
  await openPanel('Lens Corrections');
  await settle();
  await shot('editing', 'lens');

  await openEditor(main);
  await ed(() => globalThis.__editor.applyPatch({ transform: { vertical: -12 } }, 'Transform'));
  await openPanel('Transform');
  await settle();
  await shot('editing', 'transform');

  await openEditor(main);
  await ed(() => globalThis.__editor.applyPatch({ effects: { vignetteAmount: -45, grainAmount: 35 } }, 'Effects'));
  await openPanel('Effects');
  await settle();
  await shot('editing', 'effects');

  await openEditor(main);
  await page.keyboard.press('r');
  await ed(() => globalThis.__editor.setAspect('1:1'));
  await page.locator('input[aria-label="Angle"]').fill('3');
  await settle();
  await shot('editing', 'crop');
  await page.keyboard.press('Enter');
}

/** A polygon mask (in the masks guide): the passage under the arch, clicked corner by corner. */
async function polygon() {
  await openEditor(await find('venice-dawn'));
  await page.keyboard.press('Shift+W');
  await page.waitForTimeout(300);
  await page.keyboard.press('Shift+K');
  for (const p of [[0.588, 0.575], [0.588, 0.37], [0.615, 0.305], [0.668, 0.272], [0.722, 0.305], [0.75, 0.37], [0.75, 0.575]]) {
    await page.mouse.click(...(await at(...p)));
    await page.waitForTimeout(100);
  }
  await page.keyboard.press('Enter');
  await setSlider('Exposure', 0.8);
  await setSlider('Shadows', 40);
  await blur();
  await page.keyboard.press('o');
  await settle();
  await shot('masks', 'polygon');
}

/** Guided Upright (in the editing guide): guides along the house's left corner and the arch's pillar. */
async function upright() {
  await openEditor(await find('venice-dawn'));
  await settle();
  const guides = await ed(() => {
    const e = globalThis.__editor;
    const seg = (x0, y0, x1, y1) => [...e.viewToMask(x0, y0), ...e.viewToMask(x1, y1)];
    return [seg(0.193, 0.13, 0.195, 0.56), seg(0.771, 0.3, 0.768, 0.56)];
  });
  await openPanel('Transform');
  await page.keyboard.press('Shift+T');
  await ed((gs) => {
    for (const g of gs) globalThis.__editor.addUprightGuide(g);
  }, guides);
  await settle(1200);
  await shot('editing', 'upright');
  await page.keyboard.press('Enter');
}

/** Spot removal (in the editing guide): the dark mark on the paving, healed. */
async function heal() {
  await openEditor(await find('venice-dawn'));
  await page.keyboard.press('q');
  await ed(() => globalThis.__editor.setSpotSetting({ r: 0.028 }, true));
  await page.mouse.click(...(await at(0.21, 0.861)));
  await settle(1500);
  await shot('editing', 'heal');
  await page.keyboard.press('Escape');
}

async function masks() {
  const main = await find('venice-dawn');
  await openEditor(main);
  await page.keyboard.press('Shift+W');
  await page.waitForTimeout(300);
  // A function: the browser restarts now and then (openEditor), and with it the page.
  const masking = () => page.locator('aside.side section', { has: page.locator('.toggle', { hasText: 'Masking' }) });
  const maskSettings = () => masking().locator('[role="group"][aria-label="Mask settings"]');

  // A linear gradient over the square, darker and cooler; O shows the overlay again after the sliders.
  await page.keyboard.press('m');
  await drag([0.5, 0.98], [0.5, 0.62]);
  await setSlider('Exposure', -0.6);
  await setSlider('Temp', -12);
  await blur();
  await page.keyboard.press('o');
  await settle();
  await shot('masks', 'linear');

  await page.keyboard.press('Shift+M');
  // A radial gradient around the arch.
  await drag([0.668, 0.42], [0.79, 0.62]);
  await setSlider('Exposure', 0.5);
  await blur();
  await page.keyboard.press('o');
  await settle();
  await shot('masks', 'radial');

  // The radial mask's edge settings.
  await page.locator('.mask-row').nth(1).locator('.gear').click();
  await page.locator('.edge input[aria-label="Offset"]').fill('20');
  await page.locator('.edge input[aria-label="Feather"]').fill('60');
  await settle();
  await shot('masks', 'edges', maskSettings());

  await page.keyboard.press('k');
  await ed(() => globalThis.__editor.masking.setBrush({ size: 40, feather: 60, flow: 100, density: 100 }));
  const path = [];
  for (let i = 0; i <= 30; i++) path.push(await at(0.25 + 0.3 * (i / 30), 0.5 - 0.04 * Math.sin((i / 30) * Math.PI)));
  await page.mouse.move(...path[0]);
  await page.mouse.down();
  for (const p of path) await page.mouse.move(...p);
  await page.mouse.up();
  await setSlider('Exposure', 0.8);
  await blur();
  await page.keyboard.press('o');
  await settle();
  await shot('masks', 'brush');

  // A colour range: a click on the orange wall.
  await masking().locator('.create button', { hasText: /^Color$/ }).click();
  await page.mouse.click(...(await at(0.3, 0.25)));
  await settle();
  await shot('masks', 'color-range');

  // AI masks on the lighthouse: sky, sea and the tower.
  await openEditor(await find('lighthouse'));
  await page.keyboard.press('Shift+W');
  await page.waitForTimeout(300);
  const ai = (label) => masking().locator('.create.ai button', { hasText: label });
  await ai('Sky').click();
  await aiDone();
  await shot('masks', 'ai-sky');

  await ai('Landscape').click();
  await page.locator('.picker').getByLabel('Sky', { exact: true }).uncheck();
  await page.locator('.picker').getByLabel('Water', { exact: true }).check();
  await page.locator('.picker button', { hasText: 'Create mask' }).click();
  await aiDone();
  await shot('masks', 'ai-landscape');

  await ai('Objects').click();
  await drag([0.29, 0.07], [0.47, 0.66]);
  await aiDone();
  await shot('masks', 'ai-objects');

  await ai('People').click();
  await page.locator('.picker').waitFor();
  await shot('masks', 'ai-people', maskSettings());
}

/** The waveform and the vectorscope (in the workflow guide). */
async function scopes() {
  // The sunset: the sky's gradient in the waveform, its orange and blue in the vectorscope.
  await openEditor(await find('sky-on-fire'));
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  await setSlider('Vibrance', 30);
  await blur();
  await page.getByRole('button', { name: 'Waveform', exact: true }).click();
  await settle();
  await shot('workflow', 'waveform');
  await page.getByRole('button', { name: 'Vectorscope', exact: true }).click();
  await settle();
  await shot('workflow', 'vectorscope', page.locator('.scopes'));
  // The scope is kept in the browser profile: leave the histogram for the other sections.
  await page.getByRole('button', { name: 'Histogram', exact: true }).click();
  await settle(300);
}

/** Virtual copies (in the workflow guide): a black-and-white copy and the menu. */
async function copies() {
  await openEditor(await find('venice-dawn'), { reset: false });
  // A copy for the picture, deleted again afterwards.
  await ed(() => globalThis.__editor.newVirtualCopy());
  await page.waitForFunction(() => !!globalThis.__editor.copyId);
  await ed(() => globalThis.__editor.renameCopy(globalThis.__editor.copyId, 'Black & white'));
  await page.locator('aside.side .line:has(.lbl:text-is("Profile")) select').selectOption('monochrome');
  await blur();
  await settle(1200);
  await page.locator('.copies .switch').click();
  await settle(300);
  await shot('workflow', 'virtual-copies', page, { clip: { x: 0, y: 0, width: 1000, height: 460 } });
  await page.keyboard.press('Escape');
  await ed(() => globalThis.__editor.deleteCopy(globalThis.__editor.copyId));
}

async function workflow() {
  const main = await find('venice-dawn');
  const samples = await sampleAlbum();
  // A clean start: no snapshots stored on the RAW (e2e/reset.mjs leaves them), no presets in the browser.
  const cleared = await ctx.request.delete(`${BASE}/api/assets/${main.id}/metadata/raw-editor.history`);
  if (!cleared.ok() && cleared.status() !== 404) console.log(`snapshots not cleared: ${cleared.status()}`);
  await newPage();
  await page.goto(`${BASE}/api/server/ping`);
  await page.evaluate(() => new Promise((done) => {
    const r = indexedDB.deleteDatabase('raw-editor');
    r.onsuccess = r.onerror = r.onblocked = () => done();
  }));
  await openEditor(main, { context: `album:${samples}` });
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  await setSlider('Vibrance', 25);
  await setSlider('Clarity', 15);
  await blur();
  await page.keyboard.press('Backslash');
  await settle();
  await shot('workflow', 'before-after');
  await page.keyboard.press('Backslash');

  // Zoomed in to 100 %, with the navigator.
  await page.mouse.dblclick(...(await at(0.42, 0.19)));
  await page.locator('.navigator').waitFor({ timeout: 10000 });
  await settle(1500);
  await shot('workflow', 'navigator');
  await page.keyboard.press('z');
  await settle();

  await setSlider('Exposure', 1.0);
  await blur();
  await page.keyboard.press('j');
  await settle();
  await shot('workflow', 'clipping');
  await page.keyboard.press('j');

  const left = page.locator('aside.left');
  const snapshots = await openLeft('Snapshots');
  await left.getByRole('button', { name: 'New snapshot' }).click();
  await left.locator('input[aria-label="Snapshot name"]').fill('Bright');
  await left.locator('input[aria-label="Snapshot name"]').press('Enter');
  const history = await openLeft('History');
  await shot('workflow', 'history-snapshots', page, { clip: await union(snapshots, history) });

  const presets = await openLeft('Presets');
  await left.locator('input[type=file][accept*=".xmp"]').setInputFiles({ name: 'Warm Film.xmp', mimeType: 'application/octet-stream', buffer: Buffer.from(LR_PRESET) });
  await presets.locator('.result').waitFor({ timeout: 10000 });
  await shot('workflow', 'presets', presets);

  await page.locator('.copy').getByRole('button', { name: 'Copy…' }).click();
  const copy = page.getByRole('dialog');
  await copy.waitFor();
  await shot('workflow', 'copy-settings', copy);
  await copy.getByRole('button', { name: 'Cancel' }).click();

  await page.locator('.filmstrip .slot').nth(4).waitFor({ timeout: 60000 });
  await settle();
  await shot('workflow', 'filmstrip');

  await page.keyboard.press('?');
  const keys = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await keys.waitFor();
  await shot('workflow', 'shortcuts', keys);
  await page.keyboard.press('Escape');
}

async function exporting() {
  const main = await find('venice-dawn');
  const samples = await sampleAlbum();
  await openEditor(main, { context: `album:${samples}`, reset: false });
  await shot('export', 'panel', await openLeft('Export'));

  await page.getByRole('button', { name: 'Export settings' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('tab', { name: /Medium/ }).click();
  await shot('export', 'settings', settings);
  const watermark = settings.getByLabel('Add a watermark');
  await watermark.check();
  const text = settings.locator('label.row', { hasText: 'Text' }).locator('input');
  await text.fill('© 2026 immich-raw demo');
  await text.press('Tab');
  await settings.getByText('Add a watermark').scrollIntoViewIfNeeded();
  await shot('export', 'watermark', settings);
  await watermark.uncheck(); // the export settings are kept in the browser profile
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Export album…' }).click();
  const album = page.getByRole('dialog');
  await album.locator('.summary').waitFor({ timeout: 60000 });
  await settle();
  await shot('export', 'album', album);
  await page.keyboard.press('Escape');

  // Immich: two photos of the album selected (two captures: an edit and its RAW sit side by side),
  // the export icon outlined.
  await newPage();
  await page.goto(`${BASE}/albums/${samples}`);
  const thumbs = page.locator('[data-thumbnail-focus-container]');
  await thumbs.nth(3).waitFor({ timeout: 60000 });
  await thumbs.first().hover();
  await thumbs.first().locator('[role="checkbox"]').click();
  await thumbs.nth(2).click();
  const button = page.locator('[data-immich-plugin="immich-raw:export"]');
  await button.waitFor({ timeout: 10000 });
  await page.waitForTimeout(1000);
  await outline('[data-immich-plugin="immich-raw:export"]');
  await shot('export', 'immich-selection');
  const [exportPage] = await Promise.all([ctx.waitForEvent('page'), button.click({ modifiers: ['Shift'] })]);
  await exportPage.locator('.summary b').first().waitFor({ timeout: 60000 });
  await exportPage.waitForTimeout(1000);
  if (!only || only.has('selected-page')) {
    await exportPage.screenshot({ path: imagePath('export', 'selected-page'), type: 'jpeg', quality: 85 });
    console.log(`wrote ${imagePath('export', 'selected-page')}`);
  }
  await exportPage.close();
}

async function upscale() {
  await openEditor(await find('venice-dawn'), { reset: false });
  await upscalePreview(0.42, 0.19);
  await shot('upscale', 'preview');
  const panel = page.locator('aside.left section', { has: page.locator('.toggle', { hasText: 'AI Upscale' }) });
  await panel.scrollIntoViewIfNeeded();
  await shot('upscale', 'panel', panel);
  await page.getByRole('button', { name: 'Hide preview' }).click();
}

async function dng() {
  await openEditor(await find('venice-dawn'), { reset: false });
  await page.getByRole('button', { name: 'Convert to DNG…' }).click();
  await page.locator('input[name="dng-mode"]').first().check();
  await page.getByRole('button', { name: 'Create DNG' }).click();
  await page.getByRole('button', { name: 'Replace original' }).waitFor({ timeout: 600000 });
  await settle(500);
  await shot('dng', 'dialog', page.getByRole('dialog'));
  await page.getByRole('button', { name: 'Cancel' }).click(); // the RAW stays
}

async function stacking() {
  const health = await ctx.request.get(`${BASE}/immich-raw/culler/api/v1/health`).catch(() => null);
  const bursts = ((await api('POST', '/search/metadata', { originalFileName: 'burst_', size: 50 }))?.assets?.items ?? []).filter((a) => !a.isTrashed);
  if (!health?.ok() || bursts.length < 12) {
    console.log('skipped: needs the culler and the demo bursts (deploy/demo with --profile culler)');
    return;
  }
  const albumId = await albumOf('immich-raw bursts', bursts.map((a) => a.id));
  const first = bursts.find((a) => a.originalFileName === 'burst_a0.dng');
  await undoCullerRuns(); // in case an earlier run stopped half-way
  // The editor: Auto-stack… on the album, then the stacks in the filmstrip.
  await openEditor(first, { context: `album:${albumId}`, reset: false });
  await page.getByRole('button', { name: 'Auto-stack…' }).click();
  const panel = () => page.locator('.panel[role="dialog"][aria-label="Auto-stack"]'); // the page changes below
  await panel().getByRole('button', { name: 'Preview', exact: true }).click();
  await panel().locator('p', { hasText: 'from' }).waitFor({ timeout: 180000 });
  await shot('stacking', 'auto-stack-panel', panel());
  await panel().getByRole('button', { name: 'Apply', exact: true }).click();
  await page.locator('.filmstrip .badge').first().waitFor({ timeout: 180000 });
  await panel().getByRole('button', { name: 'Close' }).click(); // Esc would leave the editor
  await settle(1500);
  await shot('stacking', 'filmstrip');

  // The stack window on the shot that lost last: the measurement it lost for in red.
  await page.locator('.filmstrip .gcount').first().click();
  const win = page.locator('.window[role="dialog"]');
  await win.locator('.pos').waitFor({ timeout: 60000 });
  await page.keyboard.press('End');
  await settle(1500);
  await shot('stacking', 'stack-window');
  await page.keyboard.press('Escape');

  // Immich's viewer: Compare stack, outlined.
  await newPage();
  await page.goto(`${BASE}/photos/${first.id}`);
  const compare = page.locator('[data-immich-plugin="immich-raw:stack"]');
  await compare.waitFor({ timeout: 45000 });
  await page.waitForTimeout(1500);
  if (await page.locator('[data-dialog-overlay][data-state="open"]').count()) await page.keyboard.press('Escape');
  await outline('[data-immich-plugin="immich-raw:stack"]');
  await shot('stacking', 'immich-compare');

  // Take the stacks apart again, so that the next run starts from the same photos.
  await undoCullerRuns();
}

async function cull() {
  const health = await ctx.request.get(`${BASE}/immich-raw/culler/api/v1/health`).catch(() => null);
  const bursts = ((await api('POST', '/search/metadata', { originalFileName: 'burst_', size: 50 }))?.assets?.items ?? []).filter((a) => !a.isTrashed);
  if (!health?.ok() || bursts.length < 12) {
    console.log('skipped: needs the culler and the demo bursts (deploy/demo with --profile culler)');
    return;
  }
  // The bursts and the demo's photos: stacks and single photos.
  const samples = [];
  for (const part of DEMO_PHOTOS) samples.push(await find(part));
  const albumId = await albumOf('immich-raw cull', [...bursts, ...samples].map((a) => a.id));
  await undoCullerRuns(); // the photos as uploaded

  // Immich: the album's photos selected, the cull button outlined.
  await newPage();
  await page.goto(`${BASE}/albums/${albumId}`);
  const thumbs = page.locator('[data-thumbnail-focus-container]');
  await thumbs.nth(3).waitFor({ timeout: 60000 });
  await thumbs.first().hover();
  await thumbs.first().locator('[role="checkbox"]').click();
  await page.keyboard.press('Control+a');
  const button = '[data-immich-plugin="immich-raw:review"]';
  await page.locator(button).waitFor({ timeout: 15000 });
  // Down to the bursts' day, a row of photos under the selection bar.
  await page.mouse.move(800, 500);
  for (let k = 0; k < 12; k++) {
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(2500);
  await page.addStyleTag({ content: `${button}{outline:4px solid #ff3b30 !important;outline-offset:2px;border-radius:9999px}` });
  await shot('cull', 'immich-select', undefined, { clip: { x: 0, y: 0, width: 1600, height: 700 } });
  const immich = page;
  const [cullPage] = await Promise.all([ctx.waitForEvent('page'), page.locator(button).click({ modifiers: ['Shift'] })]);
  page = cullPage;
  page.on('pageerror', (e) => errors.push(e.message));
  await immich.close();
  await page.setViewportSize({ width: 1800, height: 1000 }); // the header on one line

  // From scratch: no stacks or verdicts of earlier runs, nothing measured.
  await page.locator('.cell img').first().waitFor({ timeout: 60000 });
  for (const name of ['Remove AI stacks', 'Remove Auto cull data']) {
    const remove = page.getByRole('button', { name });
    if (!(await remove.count())) continue;
    await remove.click();
    await page.locator('[role="alertdialog"]').getByRole('button', { name }).click();
    await page.locator('[role="alertdialog"]').waitFor({ state: 'detached' });
    await page.waitForTimeout(500);
    await page.waitForFunction(() => !document.querySelector('.bar .progress'), null, { timeout: 300000 });
    console.log(`reset: ${await page.locator('.notice').textContent().catch(() => '')}`);
  }
  // The page keeps showing the removed stacks until it loads again.
  await page.reload();
  await page.locator('.cell img').first().waitFor({ timeout: 60000 });

  await page.waitForTimeout(3000);

  // Auto cull's options.
  await page.getByRole('button', { name: 'Auto cull options' }).click();
  const options = page.locator('.options[role="dialog"]');
  await options.waitFor();
  const box = await options.boundingBox();
  const x = Math.max(0, box.x - 340);
  await shot('cull', 'options', undefined, { clip: { x, y: 0, width: Math.min(1800 - x, box.width + 680), height: box.y + box.height + 16 } });
  // Shots taken out of a stack on earlier runs of this instance are stacked again.
  await options.getByLabel('Also restack shots taken out of a stack').check();
  await page.getByRole('button', { name: 'Auto cull options' }).click();

  // Auto cull, then its preview.
  await page.getByRole('button', { name: '✦ Auto cull' }).click();
  await page.locator('[aria-label="Auto cull preview"]').waitFor({ timeout: 900000 });
  await page.waitForTimeout(3000);
  await shot('cull', 'preview');

  // A stack in the loupe: its column on the left, its second shot on show, the histogram.
  await page.keyboard.press('Home');
  await page.locator('.cell.pile').first().click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press(' ');
  await page.locator('.histo').waitFor({ timeout: 30000 });
  await page.waitForTimeout(2500);
  await shot('cull', 'loupe');

  // The shot set aside for its lighting, with J's clipping.
  const lighting = page.locator('.stackcol .shot', { hasText: '☀' });
  if (await lighting.count()) {
    await lighting.first().click();
    await page.keyboard.press('j');
    await page.waitForTimeout(2500);
    await shot('cull', 'clipping');
    await page.keyboard.press('j');
    await page.keyboard.press('ArrowUp');
  }

  // Compare: the best on the left, a shot set aside on the right, with the analysis of both.
  await page.keyboard.press('c');
  await page.locator('.analysis').nth(1).waitFor({ timeout: 30000 });
  for (let k = 0; k < 6 && !(await page.locator('.pane .analysis dd.bad').count()); k++) {
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(2500);
  await shot('cull', 'compare');

  // Zoomed in on both, at the same spot.
  await page.locator('.pane .frame').first().click({ position: { x: 300, y: 200 } });
  await page.waitForTimeout(4000);
  await shot('cull', 'zoom', undefined, { keepMouse: true });
  await page.keyboard.press('Escape');
  await page.keyboard.press('g');

  // Open stacks: every shot in the grid.
  await page.keyboard.press('s');
  await page.waitForTimeout(2500);
  await shot('cull', 'open-stacks');
  await page.keyboard.press('s');

  // Marked for deletion, when Auto cull marked any.
  const marked = page.locator('nav.filters button', { hasText: 'Marked for deletion' });
  if (await marked.isEnabled()) {
    await marked.click();
    await page.waitForTimeout(2500);
    await shot('cull', 'marked');
  } else console.log('nothing marked for deletion: cull/marked not written');
  const setAside = page.locator('nav.filters button', { hasText: 'Set aside by AI' });
  if (await setAside.isEnabled()) {
    await setAside.click();
    await page.waitForTimeout(2500);
    await shot('cull', 'set-aside');
  }
  await page.locator('nav.filters button', { hasText: 'All' }).first().click();

  // Stacking by hand: two single photos chosen.
  const singles = page.locator('.cell:not(.stacked)');
  if ((await singles.count()) >= 2) {
    await singles.nth(0).click();
    await singles.nth(1).click({ modifiers: ['Control'] });
    await page.waitForTimeout(1500);
    await shot('cull', 'chosen');
    await page.keyboard.press('Escape');
  }

  // Nothing goes to Immich: the preview is discarded.
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await page.waitForTimeout(2000);
}

/** Undoes every applied culler run, newest first (the culler only allows that order). */
async function undoCullerRuns() {
  const culler = `${BASE}/immich-raw/culler/api/v1`;
  const runs = (await (await ctx.request.get(`${culler}/runs?limit=50`)).json()).runs ?? [];
  for (const run of runs.filter((r) => !r.dryRun && r.origin !== 'undo' && r.status === 'done' && !r.undoneAt)) {
    const started = await ctx.request.post(`${culler}/runs/${run.id}/undo`, { headers: { 'X-Raw-Editor': '1' } });
    const { runId } = await started.json();
    for (let i = 0; i < 300; i++) {
      const status = (await (await ctx.request.get(`${culler}/runs/${runId}`)).json()).status;
      if (status === 'done' || status === 'failed') {
        console.log(`undid culler run ${run.id}: ${status}`);
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

/**
 * The README's pictures (docs/images/readme): each on another photo, cropped to the photo and the
 * panel on the right, so that they look different side by side.
 */
/** The standalone editor's list of photos (docs/standalone.md), without Immich. */
async function standalone() {
  const dir = process.env.DEMO_PHOTOS_DIR;
  if (!dir) throw new Error('standalone: set DEMO_PHOTOS_DIR to the folder with the demo photos (deploy/demo/fetch-photos.mjs)');
  const { startEditor } = await import('./offline.mjs');
  const server = await startEditor();
  const browser = await chromium.launch({ channel: CHANNEL, headless: HEADLESS, args: ARGS });
  const before = page;
  try {
    // A fresh browser: no photos in it yet.
    page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US' });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${server.base}?local`);
    const files = ['venice-dawn.ARW', 'lighthouse.NEF', 'fog-sunrise.RAF', 'signal-hill.DNG', 'kitten.CR2', 'sky-on-fire.DNG', 'night-piazza.ARW', 'cat.ARW'];
    await page.locator('input[type=file]').setInputFiles(files.map((f) => join(dir, f)));
    await page.waitForFunction((n) => document.querySelectorAll('li img').length === n, files.length, { timeout: 300000 });
    // An edit of one, so the list shows a photo edited (with its look).
    const id = (await page.locator('li', { hasText: 'signal-hill' }).getAttribute('id')).slice(2);
    await page.goto(`${server.base}?local&asset=${id}&debug`);
    await ready();
    await page.getByRole('button', { name: 'Auto', exact: true }).click();
    await settle();
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => globalThis.__editor.saved && !globalThis.__editor.saving, null, { timeout: 60000 });
    await settle(1500);
    await page.goto(`${server.base}?local`);
    await page.locator('li img[data-look=edit]').waitFor({ timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll('li img')].every((i) => i.complete));
    await shot('standalone', 'list', undefined, { clip: { x: 0, y: 0, width: 1600, height: 540 } });
  } finally {
    page = before;
    await browser.close();
    await server.close();
  }
}

async function readme() {
  const TILE = { x: 232, y: 48, width: 1368, height: 852 };
  // The first picture: the whole editor.
  await openEditor(await find('signal-hill'));
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  await setSlider('Vibrance', 25);
  await setSlider('Clarity', 15);
  await setSlider('Dehaze', 10);
  await settle(1500);
  await shot('readme', 'editor');

  // A film look on the Fujifilm's foggy sunrise.
  await openEditor(await find('fog-sunrise'));
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  const profile = page.locator('aside.side .line:has(.lbl:text-is("Profile")) select');
  await profile.selectOption('fuji-classic-chrome');
  await page.waitForTimeout(800);
  const ask = page.getByRole('alertdialog');
  if (await ask.count()) await ask.getByRole('button', { name: 'Download', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('option[value="fuji-classic-chrome"]')?.textContent?.includes('download'), null, { timeout: 180000 });
  if ((await profile.inputValue()) !== 'fuji-classic-chrome') await profile.selectOption('fuji-classic-chrome');
  await setSlider('Vibrance', 20);
  await blur();
  await settle(1500);
  await shot('readme', 'film-look', page, { clip: TILE });

  // The AI sky mask on the lighthouse, darker and bluer.
  await openEditor(await find('lighthouse'));
  await page.keyboard.press('Shift+W');
  await page.waitForTimeout(300);
  const masking = page.locator('aside.side section', { has: page.locator('.toggle', { hasText: 'Masking' }) });
  await masking.locator('.create.ai button', { hasText: 'Sky' }).click();
  await aiDone();
  await setSlider('Exposure', -0.7);
  await setSlider('Temp', -15);
  await blur();
  await settle(1200);
  await shot('readme', 'sky-mask', page, { clip: TILE });

  // The night piazza: brighter, shadows up, the lamps' highlights down.
  await openEditor(await find('night-piazza'));
  await setSlider('Exposure', 0.8);
  await setSlider('Highlights', -70);
  await setSlider('Shadows', 60);
  await setSlider('Vibrance', 25);
  await blur();
  await settle(1500);
  await shot('readme', 'night', page, { clip: TILE });

  // AI Upscale on the kitten's eye and the fur below it.
  await openEditor(await find('kitten'));
  await page.getByRole('button', { name: 'Auto', exact: true }).click();
  await blur();
  await upscalePreview(0.45, 0.7);
  await shot('readme', 'upscale', page, { clip: TILE });
  await page.getByRole('button', { name: 'Hide preview' }).click();
}

async function mobile() {
  const main = await find('venice-dawn');
  const browser = await chromium.launch({ channel: CHANNEL, headless: HEADLESS, args: ARGS });
  const devices = [
    { name: 'phone', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
    { name: 'tablet', viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 },
  ];
  for (const d of devices) {
    const context = await browser.newContext({ viewport: d.viewport, deviceScaleFactor: d.deviceScaleFactor, isMobile: true, hasTouch: true, locale: 'en-US' });
    await context.addInitScript(noFujiBanner);
    await context.request.post(`${BASE}/api/auth/login`, { data: LOGIN });
    const p = await context.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`${BASE}/immich-raw/?asset=${main.id}`);
    await p.locator('.frame:not(.hidden) canvas').waitFor({ timeout: 120000 });
    await p.waitForTimeout(2500);
    console.log(`${d.name}: coarse pointer ${await p.evaluate(() => matchMedia('(pointer: coarse)').matches)}`);
    await p.screenshot({ path: imagePath('mobile', d.name), type: 'jpeg', quality: 85 });
    console.log(`wrote ${imagePath('mobile', d.name)}`);
    if (d.name === 'phone') {
      await p.locator('nav.tabs[aria-label="Panels"] button', { hasText: 'Masks' }).tap();
      await p.waitForTimeout(1000);
      await p.screenshot({ path: imagePath('mobile', 'phone-masks'), type: 'jpeg', quality: 85 });
      console.log(`wrote ${imagePath('mobile', 'phone-masks')}`);
    }
    await context.close();
  }
  await browser.close();
}

// --- helpers -----------------------------------------------------------------------------------------

/** Answers the Fujifilm looks banner with "not now", unless a section has downloaded them. */
function noFujiBanner() {
  try {
    if (!localStorage.getItem('raw-editor.fujiLooks')) localStorage.setItem('raw-editor.fujiLooks', 'never');
  } catch {}
}

async function api(method, path, data) {
  const r = await ctx.request.fetch(`${BASE}/api${path}`, { method, data });
  return r.status() === 204 ? null : r.json().catch(() => null);
}

/** The seeded RAW whose file name contains `part`. */
async function find(part) {
  const found = await api('POST', '/search/metadata', { originalFileName: part, size: 50 });
  const raw = (found?.assets?.items ?? []).find((a) => /\.(arw|nef|cr2|cr3|raf|dng)$/i.test(a.originalFileName) && !a.isTrashed);
  if (!raw) throw new Error(`no seeded RAW matching "${part}": use the demo (deploy/demo) or node e2e/seed.mjs <samples>`);
  return raw;
}

/** The album `name` with `ids` in it, made if missing; returns its id. */
async function albumOf(name, ids) {
  const existing = ((await api('GET', '/albums')) ?? []).find((a) => a.albumName === name);
  if (existing) {
    await api('PUT', `/albums/${existing.id}/assets`, { ids });
    return existing.id;
  }
  return (await api('POST', '/albums', { albumName: name, assetIds: ids })).id;
}

async function sampleAlbum() {
  const ids = [];
  for (const part of DEMO_PHOTOS) ids.push((await find(part)).id);
  return albumOf('immich-raw samples', ids);
}

async function newPage() {
  if (page && !page.isClosed()) await page.close(); // no unsaved-changes prompt: runBeforeUnload is off
  page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
}

async function ready() {
  await page.locator('.frame:not(.hidden) canvas').waitFor({ timeout: 120000 });
  // The full-size decode keeps the page busy for a while: clicks before it is done time out.
  await page.waitForFunction(() => !globalThis.__editor || globalThis.__editor.fullStatus === 'ready', null, { timeout: 180000 }).catch(() => console.log('full-size photo not ready after 3 min'));
  await page.waitForTimeout(1500);
}

/** Opens the editor on a fresh page; by default starts from the default settings. */
async function openEditor(asset, { context, reset = true } = {}) {
  if (++editorsOpened % 4 === 0) await launch();
  await newPage();
  await page.goto(`${BASE}/immich-raw/?asset=${asset.id}${context ? `&ctx=${context}` : ''}&debug`);
  await ready();
  if (reset) {
    await ed(() => globalThis.__editor.resetAll());
    await settle();
  }
}

const ed = (fn, arg) => page.evaluate(fn, arg);
const settle = (ms = 800) => page.waitForTimeout(ms);
const blur = () => page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
const outline = (selector) => page.addStyleTag({ content: `${selector}{outline:4px solid #ff3b30 !important;outline-offset:4px;border-radius:9999px}` });

function imagePath(section, name) {
  const path = join(OUT, section, `${name}.jpg`);
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

/** Screenshot of the page, or of `target` (a locator); no hover or focus tooltips in it. */
async function shot(section, name, target, { keepMouse = false, clip } = {}) {
  if (only && !only.has(name)) return;
  if (!keepMouse) await page.mouse.move(800, 2);
  await blur();
  await page.waitForTimeout(300);
  for (const failed of ['graphics context was lost', 'failed']) {
    if (await page.locator('.toast', { hasText: failed }).count()) throw new Error(`${section}/${name}: ${await page.locator('.toast').first().textContent()}`);
  }
  const path = imagePath(section, name);
  await (target ?? page).screenshot({ path, type: 'jpeg', quality: 85, ...(clip ? { clip } : {}) });
  console.log(`wrote ${path}`);
}

/** The rectangle around several elements, for a screenshot of just those. */
async function union(...locators) {
  const boxes = await Promise.all(locators.map((l) => l.boundingBox()));
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x, y, width: right - x, height: bottom - y };
}

async function setSlider(label, value) {
  const input = page.locator(`input[aria-label="${label}"]`).first();
  await input.fill(String(value));
  await input.press('Enter');
}

async function setIn(scope, label, value) {
  const input = scope.locator(`input[aria-label="${label}"]`).first();
  await input.fill(String(value));
  await input.press('Enter');
}

/** Screen position of (fx, fy) of the photo. */
async function at(fx, fy) {
  const box = await page.locator('.frame:not(.hidden) > canvas').first().boundingBox();
  return [box.x + box.width * fx, box.y + box.height * fy];
}

async function drag(from, to) {
  const [x0, y0] = await at(...from);
  const [x1, y1] = await at(...to);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * i) / 10);
  await page.mouse.up();
  await page.waitForTimeout(300);
}

// The title, after the triangle; a list section (Snapshots, History) has its count after it.
const toggleName = (name) => new RegExp(`^\\W*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d*$`);

/** Opens one right-hand panel and closes the others; returns the panel. */
async function openPanel(name) {
  const side = page.locator('aside.side');
  for (const t of await side.locator('button.toggle[aria-expanded="true"]').all()) {
    if (!toggleName(name).test(((await t.textContent()) ?? '').trim())) await t.click();
  }
  const toggle = side.locator('button.toggle', { hasText: toggleName(name) });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  // `has` takes a locator relative to the section, so it starts from the page.
  const section = side.locator('section', { has: page.locator('button.toggle', { hasText: toggleName(name) }) });
  await section.scrollIntoViewIfNeeded();
  await settle(400);
  return section;
}

/** Opens a section of the left column; returns it. */
async function openLeft(name) {
  const left = page.locator('aside.left');
  const toggle = left.locator('button.toggle', { hasText: toggleName(name) });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const section = left.locator('section', { has: page.locator('button.toggle', { hasText: toggleName(name) }) });
  await section.scrollIntoViewIfNeeded();
  await settle(400);
  return section;
}

/** Waits until the selected mask's AI part is done; agrees to the model download. */
async function aiDone(timeout = 600000) {
  const t0 = Date.now();
  for (;;) {
    const ask = page.locator('[role=alertdialog]', { hasText: 'Download the AI models' });
    if (await ask.isVisible().catch(() => false)) await ask.getByRole('button', { name: 'Download', exact: true }).click();
    const status = await ed(() => {
      const e = globalThis.__editor;
      const s = e.ai.status[e.masking.ui.sel.comp];
      return s ? { state: s.state, message: s.message } : null;
    });
    if (status?.state === 'failed') throw new Error(`AI mask failed: ${status.message}`);
    if (status && status.state !== 'working') break;
    if (Date.now() - t0 > timeout) throw new Error('AI mask timed out');
    await page.waitForTimeout(500);
  }
  await settle(1000);
}

/**
 * Opens AI Upscale's preview (agreeing to the model download) and drags its square to (fx, fy)
 * of the photo; waits until the loupe shows the result.
 */
async function upscalePreview(fx, fy) {
  await openLeft('AI Upscale');
  await page.getByRole('button', { name: 'Preview a detail' }).click();
  const square = page.locator('.overlay .square');
  await square.waitFor({ timeout: 30000 });
  const s = await square.boundingBox();
  const [tx, ty] = await at(fx, fy);
  const [sx, sy] = [s.x + s.width / 2, s.y + s.height / 2];
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(sx + ((tx - sx) * i) / 10, sy + ((ty - sy) * i) / 10);
  await page.mouse.up();
  await page.waitForTimeout(1000);
  // The model download is asked for once the full-resolution photo is decoded.
  const consent = page.getByRole('alertdialog');
  await page.locator('.loupe .tag.r').or(consent).first().waitFor({ timeout: 180000 });
  if (await consent.isVisible()) await consent.getByRole('button', { name: 'Download' }).click();
  await page.locator('.loupe .tag.r').waitFor({ timeout: 180000 });
  await page.locator('.loupe .msg').waitFor({ state: 'detached', timeout: 180000 });
  await page.waitForTimeout(500);
}

// --- run (last, so that the helpers above are defined) -------------------------------------------

for (const name of chosen.length ? chosen : Object.keys(SECTIONS)) {
  console.log(`\n== ${name}`);
  try {
    await SECTIONS[name]();
  } catch (e) {
    // What the page showed when it failed, for finding out why.
    mkdirSync('e2e/out', { recursive: true });
    await page?.screenshot({ path: `e2e/out/screenshots-failed-${name}.png` }).catch(() => {});
    throw e;
  }
}
if (errors.length) console.log('\npage errors:', errors);
await ctx?.close();
