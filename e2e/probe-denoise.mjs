// AI Denoise (Detail panel) in the editor with the real model: darktable's RawNIND, which the
// editor serves itself (`node scripts/fetch-rawnind.mjs` puts it there once). On a noisy DNG made from the landscape in
// docs/images/masks/ai-landscape.jpg, against a mocked Immich API. It runs on the CPU here
// (6 tiles for the 1000 x 670 photo, under a minute).
// Usage: node e2e/probe-denoise.mjs [screenshot.png]   (needs `npx playwright-core install chromium` once)
import { checker, landscapeDng, launch, mockImmich, openEditor, startEditor } from './offline.mjs';

const editor = await startEditor();
const browser = await launch();
const { check, failed } = checker();
try {
  const { raw } = await landscapeDng(browser, 1.5);
  const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await mockImmich(page, raw, 'noisy.dng');
  await openEditor(page, editor.base);

  /** The edit at full resolution as an export renders it (with AI Denoise when it is on). */
  const render = () =>
    page.evaluate(async () => {
      const ed = globalThis.__editor;
      const recipe = JSON.parse(JSON.stringify(ed.recipe));
      const full = await ed.session.full();
      const src = (await ed.denoise.forExport(recipe.detail.aiDenoise, full))?.full ?? full;
      const p = await ed.renderer.exportPixels(recipe, src, { space: 'srgb', bits: 8 });
      return { w: p.width, h: p.height, data: Array.from(p.data) };
    });
  /** Mean absolute difference between neighbouring pixels of the sky (top fifth): its noise. */
  const skyNoise = ({ data, w, h }) => {
    let s = 0;
    let n = 0;
    for (let y = 0; y < Math.floor(h * 0.2); y++) {
      for (let x = 1; x < w; x++) {
        const i = (y * w + x) * 4;
        s += Math.abs(data[i + 1] - data[i - 3]);
        n++;
      }
    }
    return s / n;
  };
  const mean = ({ data }) => data.reduce((s, v, i) => (i % 4 === 3 ? s : s + v), 0) / ((data.length / 4) * 3);
  const status = () => page.evaluate(() => globalThis.__editor.denoise.status);
  const setAmount = (v) => page.evaluate((v) => globalThis.__editor.setParam({ path: 'detail.aiDenoise', label: 'AI Denoise', min: 0, max: 100, default: 0, step: 1, decimals: 0 }, v, true), v);

  const before = await render();
  // AI Upscale starts closed: open it to look.
  const upscaleToggle = page.locator('aside button.toggle', { hasText: /^\W*AI Upscale$/ });
  if ((await upscaleToggle.getAttribute('aria-expanded')) !== 'true') await upscaleToggle.click();
  check('AI Upscale no longer offers Denoise', (await page.getByRole('button', { name: 'Preview a detail' }).count()) === 1 && (await page.getByRole('button', { name: 'Denoise', exact: true }).count()) === 0);

  // Detail panel: AI Denoise on. Nothing is computed until asked.
  // The Detail panel (its toggle's name includes the triangle in front of the title).
  await page.locator('section', { has: page.locator('button.toggle', { hasText: /^\W*Detail$/ }) }).locator('button.toggle').click();
  await setAmount(100);
  await page.waitForFunction(() => globalThis.__editor.denoise.status.state === 'missing', null, { timeout: 120000 });
  check('says it is not computed yet, and shows the photo without it', await page.getByText('Not computed for the whole photo').isVisible());

  // Preview a detail: the model on the square only, before computing the whole photo.
  await page.locator('aside.side').getByRole('button', { name: 'Preview a detail' }).click();
  // The square starts in the middle of the view; up into the sky.
  await page.locator('.loupe').waitFor({ timeout: 10000 });
  await page.evaluate(() => (globalThis.__editor.denoise.patch = [0.5, 0.1]));
  const ask = page.getByRole('alertdialog').getByRole('button', { name: 'Download' });
  if (await ask.waitFor({ timeout: 20000 }).then(() => true, () => false)) {
    check('asks before downloading the AI Denoise model', true);
    await ask.click();
  }
  /** The preview once it shows `amount`: before and after as plain arrays. */
  const preview = (amount) =>
    page
      .waitForFunction(
        (amount) => {
          const d = globalThis.__editor.denoise;
          return (d.preview?.amount === amount && !d.previewStatus) || d.previewError;
        },
        amount,
        { timeout: 300000 },
      )
      .then(() =>
        page.evaluate(() => {
          const d = globalThis.__editor.denoise;
          if (!d.preview) return { error: d.previewError };
          const plain = (im) => ({ w: im.width, h: im.height, data: Array.from(im.data) });
          return { before: plain(d.preview.before), after: plain(d.preview.after), patch: [...d.patch] };
        }),
      );
  const p100 = await preview(100);
  check('the preview shows a detail', !p100.error && p100.after.w === 160 && p100.after.h === 160 && (await page.locator('.loupe canvas').first().isVisible()), p100.error ?? '');
  const [pb, pa] = [skyNoise({ ...p100.before, h: p100.before.h * 5 }), skyNoise({ ...p100.after, h: p100.after.h * 5 })];
  check('the preview removes most of the noise', pa < pb * 0.6, JSON.stringify({ before: pb, after: pa }));
  check('the preview leaves the whole photo alone', (await status()).state === 'missing' && (await page.evaluate(() => globalThis.__editor.shownSource === globalThis.__editor.session.half)));
  await page.evaluate(() => (globalThis.__crop = globalThis.__editor.denoise.previewCrop));
  await setAmount(50);
  const p50 = await preview(50);
  const ph = skyNoise({ ...p50.after, h: p50.after.h * 5 });
  const sameRun = await page.evaluate(() => globalThis.__crop === globalThis.__editor.denoise.previewCrop);
  check('the preview follows the amount (no new model run)', sameRun && ph > pa && ph < pb, JSON.stringify({ half: ph, sameRun }));
  await setAmount(100);

  await page.getByRole('button', { name: 'Compute', exact: true }).click();
  check('Compute closes the preview', (await page.evaluate(() => globalThis.__editor.tool)) === 'edit');
  await page.waitForFunction(() => ['ready', 'failed'].includes(globalThis.__editor.denoise.status.state), null, { timeout: 600000 });
  const done = await status();
  check('computes AI Denoise', done.state === 'ready', JSON.stringify(done));
  check('says edits never make it out of date', await page.getByText('changing the edit never makes it out of date').isVisible());
  check('the preview shows it', await page.evaluate(() => globalThis.__editor.shownSource !== globalThis.__editor.session.half));
  // The detail from the whole photo's result, against the preview's (same square, amount 100).
  const same = await page.evaluate(async (patch) => {
    const ed = globalThis.__editor;
    const recipe = JSON.parse(JSON.stringify(ed.recipe));
    const full = await ed.session.full();
    const src = (await ed.denoise.forExport(100, full)).full;
    const { width: W, height: H } = ed.renderer.exportSize(recipe);
    const x = Math.round(Math.max(0, Math.min(W - 160, patch[0] * W - 80)));
    const y = Math.round(Math.max(0, Math.min(H - 160, patch[1] * H - 80)));
    const im = await ed.renderer.exportRegion(recipe, src, { x, y, w: 160, h: 160 });
    return Array.from(im.data);
  }, p100.patch);
  let diff = 0;
  for (let i = 0; i < same.length; i++) if (i % 4 !== 3) diff += Math.abs(same[i] - p100.after.data[i]);
  diff /= (same.length / 4) * 3;
  check('the preview matches the whole photo there', diff < 1.5, `mean difference ${diff.toFixed(2)} of 255`);

  const after = await render();
  const [nb, na] = [skyNoise(before), skyNoise(after)];
  check('removes most of the noise in the sky', na < nb * 0.6, JSON.stringify({ before: nb, after: na }));
  const [mb, ma] = [mean(before), mean(after)];
  check('keeps the brightness', Math.abs(ma - mb) < 0.02 * mb, JSON.stringify({ before: mb, after: ma }));
  await setAmount(50);
  const half = skyNoise(await render());
  check('Amount 50 is in between', half > na && half < nb, JSON.stringify({ half }));
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });

  // Opened again in this browser: the kept result, without running the model.
  await page.reload();
  await openEditor(page, editor.base);
  const seen = [];
  await setAmount(100);
  for (let i = 0; i < 600; i++) {
    const s = await status();
    seen.push(s.state);
    if (s.state === 'ready' || s.state === 'missing' || s.state === 'failed') break;
    await page.waitForTimeout(100);
  }
  check('opened again, it uses the kept result', seen.at(-1) === 'ready' && !seen.includes('working'), seen.join(' > '));
} finally {
  await browser.close();
  await editor.close();
}
process.exit(failed() ? 1 : 0);
