// The standalone editor (?local), without Immich: adds sample RAWs from this machine, edits one,
// saves it in the browser, reloads, checks the edit came back, moves along the filmstrip, flags a
// photo and exports a JPEG. No request may reach Immich's API on the network.
// Usage: node e2e/probe-standalone.mjs [out-dir] [--site <url>]
//   out-dir: screenshots (default e2e/out/standalone). --site: a built standalone site (npm run
//   build:standalone, served as GitHub Pages would) instead of the dev server, e.g.
//   http://127.0.0.1:8090/immich-raw/
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { launch, repo, startEditor, syntheticDng } from './offline.mjs';

const args = process.argv.slice(2);
const site = args.includes('--site') ? args[args.indexOf('--site') + 1] : null;
const out = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--site') ?? join(repo, 'e2e/out/standalone');
mkdirSync(out, { recursive: true });
const samples = ['nikon-z7.NEF', 'fuji-xt5.RAF', 'canon-r5.CR3'].map((f) => join(repo, 'samples', f));
for (const s of samples) statSync(s);

const editor = site ? { base: site, close: async () => {} } : await startEditor();
const browser = await launch();
const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures.push(what);
};
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Immich is not there: any request to its API that leaves the page is a failure.
  const network = [];
  await page.route('**/api/**', (route) => {
    network.push(route.request().url());
    return route.abort();
  });
  const editorPage = async (url) => {
    await page.goto(url.includes('debug') ? url : `${url}&debug`);
    await page.waitForFunction(() => globalThis.__editor?.status === 'ready' || globalThis.__editor?.status === 'error', null, { timeout: 180000 });
    return page.evaluate(() => ({ status: globalThis.__editor.status, error: globalThis.__editor.error }));
  };

  // 1. The empty list; one RAW added goes straight into the editor. A standalone site opens it
  // without ?local.
  await page.goto(site ? editor.base : `${editor.base}?local`);
  await page.getByText('Edit a RAW in your browser').waitFor();
  if (site) check(!(await page.getByText('Use with Immich').count()), 'the standalone site has no way to Immich');
  check((await page.title()).endsWith('RAW editor') && (await page.locator('header .name').innerText()) === 'RAW editor', `called RAW editor, not immich-raw ("${await page.title()}")`);
  await page.screenshot({ path: join(out, '1-empty.png') });
  const t0 = Date.now();
  await page.locator('input[type=file]').setInputFiles(samples[0]);
  await page.waitForURL(/[?&]asset=/, { timeout: 120000 }).catch(async (e) => {
    throw new Error(`adding the NEF didn't open it: ${await page.locator('.bar').innerText().catch(() => 'no message')}`, { cause: e });
  });
  console.log(`     added one NEF in ${Date.now() - t0} ms`);
  const opened = await editorPage(page.url());
  check(opened.status === 'ready', `the NEF opens in the editor (${JSON.stringify(opened)})`);
  const first = await page.evaluate(() => {
    const e = globalThis.__editor;
    return { id: e.asset.id, name: e.asset.originalFileName, make: e.asset.exifInfo?.make, iso: e.asset.exifInfo?.iso, standalone: e.standalone, readOnly: e.readOnly, saved: e.saved };
  });
  check(first.standalone && !first.readOnly, 'standalone and editable');
  check(/nikon/i.test(first.make ?? ''), `camera from the file's EXIF (${first.make}, ISO ${first.iso})`);
  check(!(await page.getByText('Merge to HDR').count()) && !(await page.getByText('Export album…').count()) && !(await page.getByRole('button', { name: 'Cull…' }).count()), 'no HDR, album export or cull view');
  await page.screenshot({ path: join(out, '2-editor.png') });

  // 2. Edit, save in the browser, reload: the edit is back.
  await page.evaluate(() => {
    const e = globalThis.__editor;
    e.setParam({ path: 'basic.exposure', label: 'Exposure', min: -5, max: 5, default: 0, step: 0.01, decimals: 2 }, 0.8, true);
  });
  // Ctrl+S (software WebGL keeps the page busy for a while after a change).
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => globalThis.__editor.saved && !globalThis.__editor.saving, null, { timeout: 120000 });
  const notice = await page.evaluate(() => globalThis.__editor.notice);
  check(/in this browser/.test(notice ?? ''), `saved: "${notice}"`);
  check(await page.getByRole('button', { name: 'Save', exact: true }).isDisabled({ timeout: 60000 }), 'Save is off once the edit is saved');
  await page.screenshot({ path: join(out, '3-saved.png') });
  await editorPage(page.url());
  const reloaded = await page.evaluate(() => ({ exposure: globalThis.__editor.recipe.basic.exposure, saved: globalThis.__editor.saved, dirty: globalThis.__editor.dirty }));
  check(reloaded.exposure === 0.8 && reloaded.saved && !reloaded.dirty, `the saved edit comes back after a reload (${JSON.stringify(reloaded)})`);

  // The edit's settings: a Lightroom sidecar and the whole edit as JSON.
  const fetchDownload = async (label) => {
    const d = page.waitForEvent('download', { timeout: 60000 });
    await page.getByRole('button', { name: label }).click();
    const f = await d;
    const p = join(out, f.suggestedFilename());
    await f.saveAs(p);
    return { name: f.suggestedFilename(), text: readFileSync(p, 'utf8') };
  };
  const xmp = await fetchDownload('XMP sidecar');
  check(xmp.name === 'nikon-z7.xmp' && /crs:Exposure2012="\+0\.80"/.test(xmp.text), `XMP sidecar ${xmp.name} has the exposure`);
  const json = await fetchDownload('Edit as JSON');
  const edit = JSON.parse(json.text);
  check(json.name === 'nikon-z7.edit.json' && edit.basic?.exposure === 0.8 && typeof edit.version === 'number' && !('render' in edit), `JSON ${json.name} is the whole edit, version ${edit.version}`);

  // 3. Back to the list (E): the photo shows as edited; add two more.
  await page.keyboard.press('e');
  await page.waitForURL(/\?local(#|$)/);
  await page.locator('li').first().waitFor();
  check((await page.locator('li .tag', { hasText: 'edited' }).count()) === 1, 'the list marks it edited');
  check((await page.locator('li img[data-look=edit]').count()) === 1, 'the list shows the edited look of it');
  await page.locator('input[type=file]').setInputFiles(samples.slice(1));
  await page.waitForFunction(() => document.querySelectorAll('li').length === 3, null, { timeout: 180000 });
  check((await page.locator('li img').count()) === 3, 'every photo has a picture in the list');
  await page.locator('input[type=file]').setInputFiles(samples[1]);
  await page.waitForURL(/[?&]asset=/, { timeout: 60000 });
  await page.goBack();
  await page.waitForFunction(() => document.querySelectorAll('li').length === 3);
  check(true, 'adding the same file again opens it, without a second copy');
  await page.screenshot({ path: join(out, '4-list.png') });

  // 4. The filmstrip has all three; → opens the next photo in the same page.
  await editorPage(`${editor.base}?local&asset=${first.id}`);
  await page.waitForFunction(() => document.querySelectorAll('.filmstrip .cell, .filmstrip [data-id], .filmstrip img').length >= 3, null, { timeout: 30000 }).catch(() => {});
  const cells = await page.locator('.filmstrip img').count();
  check(cells >= 3, `the filmstrip shows the photos in this browser (${cells})`);
  const before = await page.evaluate(() => globalThis.__editor.asset.id);
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction((id) => globalThis.__editor.asset?.id !== id && globalThis.__editor.status === 'ready', before, { timeout: 180000 });
  const next = await page.evaluate(() => ({ name: globalThis.__editor.asset.originalFileName, url: location.search }));
  check(/[?&]local/.test(next.url), `→ opens ${next.name} and keeps standalone in the address`);

  // 5. Stars and reject on this photo.
  await page.keyboard.press('3');
  await page.keyboard.press('x');
  await page.waitForTimeout(500);
  const flags = await page.evaluate(async () => {
    const id = globalThis.__editor.asset.id;
    const r = await fetch(`/api/assets/${id}`);
    const a = await r.json();
    return { rating: a.exifInfo?.rating, tags: a.tags?.map((t) => t.value) };
  });
  check(flags.rating === 3 && flags.tags?.includes('Culling/Rejected'), `3 stars and reject are kept (${JSON.stringify(flags)})`);
  await page.screenshot({ path: join(out, '5-filmstrip.png') });

  // 6. A change left as a draft: E asks, Save keeps it in this browser without opening the photo again.
  const draftId = await page.evaluate(() => globalThis.__editor.asset.id);
  await page.evaluate(() => globalThis.__editor.setParam({ path: 'basic.contrast', label: 'Contrast', min: -100, max: 100, default: 0, step: 1, decimals: 0 }, 25, true));
  await page.waitForFunction(() => globalThis.__editor.dirty, null, { timeout: 60000 });
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction((id) => globalThis.__editor.asset?.id !== id && globalThis.__editor.status === 'ready', draftId, { timeout: 180000 });
  await page.keyboard.press('e');
  await page.getByText('Save the drafts?').waitFor({ timeout: 60000 });
  const leaveText = await page.locator('#leave-text').innerText();
  check(/in this browser/.test(leaveText), `leaving asks to save the draft in this browser ("${leaveText.trim()}")`);
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await page.waitForURL(/\?local(#|$)/, { timeout: 300000 }).catch(async (e) => {
    const state = await page.evaluate(() => {
      const ed = globalThis.__editor;
      return { saving: ed.saving?.label, notice: ed.notice, error: ed.error, full: ed.fullStatus, status: ed.status };
    });
    throw new Error(`not back at the list: ${JSON.stringify(state)}`, { cause: e });
  });
  const drafted = await page.evaluate(async (id) => {
    const items = await (await fetch(`/api/assets/${id}/metadata`)).json();
    return items.find((i) => i.key === 'raw-editor.recipe')?.value?.basic?.contrast;
  }, draftId);
  check(drafted === 25, `the draft was saved with its change (contrast ${drafted})`);

  // 7. Export Low: a JPEG download. A small DNG, so software WebGL renders it in seconds.
  await page.goto(`${editor.base}?local`);
  await page.locator('li').first().waitFor();
  const dng = await syntheticDng(600, 400, (x, y) => [0.2 + (0.6 * x) / 600, 0.3, 0.2 + (0.6 * y) / 400]);
  await page.locator('input[type=file]').setInputFiles({ name: 'synthetic.dng', mimeType: 'image/x-adobe-dng', buffer: dng });
  await page.waitForURL(/[?&]asset=/, { timeout: 60000 });
  check((await editorPage(page.url())).status === 'ready', 'a DNG added from memory opens');
  const download = page.waitForEvent('download', { timeout: 180000 });
  await page.getByRole('button', { name: 'Low' }).click();
  const file = await download;
  const path = join(out, file.suggestedFilename());
  await file.saveAs(path);
  const size = statSync(path).size;
  const head = readFileSync(path).subarray(0, 2);
  check(size > 2000 && head[0] === 0xff && head[1] === 0xd8, `Export Low downloads a JPEG: ${file.suggestedFilename()} (${size} bytes)`);
  await page.screenshot({ path: join(out, '6-exported.png') });

  check(network.length === 0, `no request reached Immich's API (${network.length}: ${network.slice(0, 3).join(', ')})`);
  check(errors.length === 0, `no page errors (${errors.join(' | ')})`);
} finally {
  await browser.close();
  await editor.close();
}
console.log(failures.length ? `\n${failures.length} failed` : '\nall passed');
process.exit(failures.length ? 1 : 0);
