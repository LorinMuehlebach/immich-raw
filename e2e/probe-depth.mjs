// The Depth Range mask in the editor, with the real depth model (downloaded from Hugging Face the
// first time, ~27 MB), on a DNG made from the landscape in docs/images/masks/ai-landscape.jpg,
// against a mocked Immich API.
// Usage: node e2e/probe-depth.mjs [mask-screenshot.png] [lens-blur-screenshot.png]   (needs `npx playwright-core install chromium` once)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checker, launch, mockImmich, openEditor, repo, startEditor, syntheticDng } from './offline.mjs';

const editor = await startEditor();
const browser = await launch();
const { check, failed } = checker();
try {
  // The photo inside the screenshot (x 254-1256, y 139-810 of 1600 x 1000), as 1000 x 670 linear RGB.
  const scratch = await browser.newPage();
  const jpeg = readFileSync(join(repo, 'docs/images/masks/ai-landscape.jpg')).toString('base64');
  const W = 1000;
  const H = 670;
  const px = await scratch.evaluate(
    async ([b64, w, h]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d');
      g.drawImage(bmp, 254, 139, 1002, 671, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data;
      let s = '';
      for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
      return btoa(s);
    },
    [jpeg, W, H],
  );
  await scratch.close();
  const rgba = Buffer.from(px, 'base64');
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const raw = await syntheticDng(W, H, (x, y) => {
    const i = (y * W + x) * 4;
    return [lin(rgba[i]) * 0.8, lin(rgba[i + 1]) * 0.8, lin(rgba[i + 2]) * 0.8];
  });

  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await mockImmich(page, raw, 'landscape.dng');
  await openEditor(page, editor.base);

  // A Depth Range mask, near (0-30), from the Masks panel; the download is asked for first.
  await page.evaluate(() => globalThis.__editor.setTool('mask'));
  await page.getByRole('button', { name: 'Depth Range' }).click();
  const download = page.getByRole('alertdialog').getByRole('button', { name: 'Download' });
  await download.waitFor({ timeout: 30000 });
  check('asks before downloading the depth model', true);
  await download.click();
  const comp = await page.evaluate(() => globalThis.__editor.recipe.masks[0]?.components[0] ?? null);
  check('adds a Depth Range part with the near range', comp?.target === 'depth' && comp.range?.[0] === 0 && comp.range?.[1] === 30, JSON.stringify(comp));
  await page.waitForFunction((id) => ['ready', 'empty', 'failed'].includes(globalThis.__editor.ai.status[id]?.state), comp.id, { timeout: 300000 });
  const st = await page.evaluate((id) => JSON.parse(JSON.stringify(globalThis.__editor.ai.status[id])), comp.id);
  check('the depth model runs and finds the near range', st.state === 'ready', JSON.stringify(st));
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });

  /** Mean brightness of the top fifth (sky, far) and bottom fifth (bank, near) of a render. */
  const bands = () =>
    page.evaluate(async () => {
      const ed = globalThis.__editor;
      const recipe = JSON.parse(JSON.stringify(ed.recipe));
      const p = await ed.renderer.exportPixels(recipe, await ed.session.full(), { space: 'srgb', bits: 8 });
      const band = (y0, y1) => {
        let s = 0;
        let n = 0;
        for (let y = Math.floor(y0 * p.height); y < Math.floor(y1 * p.height); y++) {
          for (let x = 0; x < p.width; x++) {
            const i = (y * p.width + x) * 4;
            s += p.data[i] + p.data[i + 1] + p.data[i + 2];
            n += 3;
          }
        }
        return s / n;
      };
      return { far: band(0, 0.2), near: band(0.8, 1) };
    });
  const before = await bands();
  await page.evaluate(() => {
    const ed = globalThis.__editor;
    ed.recipe.masks[0].adjust.exposure = -2;
    ed.commit();
  });
  const dark = await bands();
  check('Exposure -2 in the near range darkens the bank, not the sky', dark.near < before.near - 15 && Math.abs(dark.far - before.far) < 2, JSON.stringify({ before, dark }));

  // The far range instead: now the sky darkens and the bank stays.
  await page.evaluate((id) => {
    const ed = globalThis.__editor;
    ed.masking.setAiComponent(ed.recipe.masks[0].id, id, { range: [70, 100] });
  }, comp.id);
  await page.waitForFunction((id) => globalThis.__editor.ai.status[id]?.state === 'ready' && globalThis.__editor.recipe.masks[0].components[0].range[0] === 70, comp.id, { timeout: 60000 });
  await page.waitForTimeout(500);
  const far = await bands();
  check('the far range darkens the sky, not the bank', far.far < before.far * 0.6 && Math.abs(far.near - before.near) < 4, JSON.stringify({ before, far }));
  const label = await page.evaluate(() => globalThis.__editor.historySteps.at(-1)?.label);
  check('the history names the range', /Depth Range 70–100/.test(label ?? ''), label);

  // ---- Lens Blur: the mask off, focus on the near bank; the far shore and the ferry blur.
  await page.evaluate(() => {
    const ed = globalThis.__editor;
    ed.masking.deleteMask(ed.recipe.masks[0].id);
    ed.setTool('edit');
  });
  /** Mean absolute difference between neighbouring pixels (detail) in a band of rows. */
  const detail = () =>
    page.evaluate(async () => {
      const ed = globalThis.__editor;
      const recipe = JSON.parse(JSON.stringify(ed.recipe));
      const p = await ed.renderer.exportPixels(recipe, await ed.session.full(), { space: 'srgb', bits: 8 });
      const band = (y0, y1, x0 = 0, x1 = 1) => {
        let s = 0;
        let n = 0;
        for (let y = Math.floor(y0 * p.height); y < Math.floor(y1 * p.height); y++) {
          for (let x = Math.max(1, Math.floor(x0 * p.width)); x < Math.floor(x1 * p.width); x++) {
            const i = (y * p.width + x) * 4;
            s += Math.abs(p.data[i + 1] - p.data[i - 3]);
            n++;
          }
        }
        return s / n;
      };
      // The ferry and far shore; the grass of the near bank (bottom right).
      return { ferry: band(0.45, 0.65), bank: band(0.9, 1, 0.6, 1) };
    });
  const sharp = await detail();
  await page.locator('button.toggle', { hasText: 'Effects' }).click();
  await page.getByLabel('Lens Blur (AI)').check();
  await page.waitForFunction(() => globalThis.__editor.ai.depth?.state === 'ready', null, { timeout: 120000 });
  await page.evaluate(() => {
    const ed = globalThis.__editor;
    ed.recipe.lensBlur.amount = 100;
    ed.setLensBlurFocus(0, 20, true);
  });
  check('Lens Blur gets the depth map', await page.evaluate(() => !globalThis.__editor.renderer.depthMissing(JSON.parse(JSON.stringify(globalThis.__editor.recipe)))));
  const blurred = await detail();
  check('Lens Blur softens the ferry and the far shore, not the near bank', blurred.ferry < sharp.ferry * 0.75 && blurred.bank > sharp.bank * 0.9, JSON.stringify({ sharp, blurred }));
  await page.evaluate(() => globalThis.__editor.setLensBlurBokeh('hexagon'));
  const hex = await detail();
  check('a hexagonal bokeh renders too', hex.ferry < sharp.ferry * 0.75, JSON.stringify(hex));
  // Focus far instead: now the near bank blurs and the ferry is sharper again.
  await page.evaluate(() => globalThis.__editor.setLensBlurFocus(80, 100, true));
  const farFocus = await detail();
  check('focusing far blurs the near bank instead', farFocus.bank < sharp.bank * 0.5 && farFocus.ferry > hex.ferry, JSON.stringify(farFocus));
  if (process.argv[3]) await page.screenshot({ path: process.argv[3] });
} finally {
  await browser.close();
  await editor.close();
}
process.exit(failed() ? 1 : 0);
