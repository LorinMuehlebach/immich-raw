// AI Denoise in the editor with the real model (SCUNet, downloaded from Hugging Face the first
// time, ~77 MB), on a noisy DNG made from the landscape in docs/images/masks/ai-landscape.jpg,
// against a mocked Immich API. It runs on the CPU here (about a minute for the 1000 x 670 photo).
// Usage: node e2e/probe-denoise.mjs [screenshot.png]   (needs `npx playwright-core install chromium` once)
import { readFileSync } from 'node:fs';
import { checker, landscapeDng, launch, mockImmich, openEditor, startEditor } from './offline.mjs';

const editor = await startEditor();
const browser = await launch();
const { check, failed } = checker();
try {
  const { raw, width, height } = await landscapeDng(browser, 1.5);
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await mockImmich(page, raw, 'noisy.dng');
  await openEditor(page, editor.base);

  /** Mean absolute difference between neighbouring pixels of the sky (top fifth): its noise. */
  const skyNoise = (rgba, w, h) => {
    let s = 0;
    let n = 0;
    for (let y = 0; y < Math.floor(h * 0.2); y++) {
      for (let x = 1; x < w; x++) {
        const i = (y * w + x) * 4;
        s += Math.abs(rgba[i + 1] - rgba[i - 3]);
        n++;
      }
    }
    return s / n;
  };
  const rendered = await page.evaluate(async () => {
    const ed = globalThis.__editor;
    const p = await ed.renderer.exportPixels(JSON.parse(JSON.stringify(ed.recipe)), await ed.session.full(), { space: 'srgb', bits: 8 });
    return { w: p.width, h: p.height, data: Array.from(p.data) };
  });
  const before = skyNoise(rendered.data, rendered.w, rendered.h);

  // AI Upscale & Denoise panel: Denoise, then Download (the model download is asked for first).
  await page.getByRole('button', { name: 'Denoise', exact: true }).click();
  check('Denoise hides the scale buttons', (await page.getByRole('group', { name: 'Scale' }).count()) === 0);
  check('the panel says the size stays', await page.getByText('Same size, noise removed').isVisible());
  const downloadP = page.waitForEvent('download', { timeout: 600000 });
  await page.getByRole('button', { name: 'Download', exact: true }).and(page.locator('[title^="Denoise"]')).click();
  const ask = page.getByRole('alertdialog').getByRole('button', { name: 'Download' });
  await ask.waitFor({ timeout: 30000 });
  check('asks before downloading the denoise model', true);
  await ask.click();
  const dl = await downloadP;
  check('downloads a file named as denoised', dl.suggestedFilename() === 'noisy-denoised.jpg', dl.suggestedFilename());
  const file = readFileSync(await dl.path());
  const out = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, data: Array.from(g.getImageData(0, 0, bmp.width, bmp.height).data) };
  }, file.toString('base64'));
  check('keeps the size', out.w === width && out.h === height, `${out.w} x ${out.h}`);
  const after = skyNoise(out.data, out.w, out.h);
  check('removes most of the noise in the sky', after < before * 0.5, JSON.stringify({ before, after }));
  const notice = await page.evaluate(() => globalThis.__editor.notice ?? '');
  check('the notice names the file', /noisy-denoised\.jpg/.test(notice), notice);

  // Preview a detail: a 128 px patch, run as one 192 px tile (SCUNet takes multiples of 64 only).
  await page.getByRole('button', { name: 'Preview a detail' }).click();
  await page.waitForFunction(() => {
    const up = globalThis.__editor.upscale;
    return up.preview || up.previewError;
  }, null, { timeout: 300000 });
  const preview = await page.evaluate(() => {
    const up = globalThis.__editor.upscale;
    const p = up.preview;
    return { error: up.previewError, w: p?.after.width, h: p?.after.height, bw: p?.before.width };
  });
  check('the detail preview runs', !preview.error && preview.w === preview.bw && preview.w === 128, JSON.stringify(preview));
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
} finally {
  await browser.close();
  await editor.close();
}
process.exit(failed() ? 1 : 0);
