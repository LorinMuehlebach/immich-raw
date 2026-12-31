// Tone Curve › Point Curve (Linear, Medium Contrast, Strong Contrast) and Refine Saturation, in the
// standalone editor (no Immich) on a synthetic DNG of strong colours: the presets set the RGB curve,
// Refine Saturation 0 takes the colour the contrast curve adds back out while the brightness stays,
// 100 is no setting at all (as edits without it), and both go into the XMP sidecar.
// Usage: node e2e/probe-tone-curve.mjs [screenshot.png]
import { readFileSync } from 'node:fs';
import { checker, launch, startEditor, syntheticDng } from './offline.mjs';

const shotPath = process.argv[2];
const editor = await startEditor();
const browser = await launch();
const c = checker();
const check = (ok, name) => c.check(name, !!ok);
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const ed = (fn, arg) => page.evaluate(fn, arg);
  /** Mean saturation (max - min) and brightness of the fitted render, 0..255. */
  const measure = async () => {
    await page.waitForTimeout(400);
    return ed(() => {
      const img = globalThis.__editor.renderer.scopeImage(256);
      let sat = 0;
      let luma = 0;
      const n = img.width * img.height;
      for (let i = 0; i < n; i++) {
        const [r, g, b] = [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]];
        sat += Math.max(r, g, b) - Math.min(r, g, b);
        luma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      return { sat: sat / n, luma: luma / n };
    });
  };

  await page.goto(`${editor.base}?local`);
  // Strong colours in bands (red, green, blue, yellow, magenta, cyan), darker to brighter downwards.
  const hues = [[1, 0.15, 0.1], [0.15, 0.8, 0.15], [0.12, 0.2, 1], [0.9, 0.8, 0.1], [0.85, 0.15, 0.8], [0.1, 0.8, 0.85]];
  const dng = await syntheticDng(600, 400, (x, y) => hues[Math.min(5, Math.floor((x / 600) * 6))].map((v) => v * (0.15 + (0.6 * y) / 400)));
  await page.locator('input[type=file]').setInputFiles({ name: 'colours.dng', mimeType: 'image/x-adobe-dng', buffer: dng });
  await page.waitForURL(/[?&]asset=/, { timeout: 60000 });
  await page.goto(`${page.url()}&debug`);
  await page.waitForFunction(() => globalThis.__editor?.status === 'ready' && globalThis.__editor.renderer, null, { timeout: 120000 });

  await page.locator('section header .toggle', { hasText: 'Tone Curve' }).click();
  await page.getByRole('button', { name: 'RGB', exact: true }).click();
  const point = page.locator('label.line:has(.lbl:text-is("Point Curve")) select');
  await point.waitFor();
  check((await point.inputValue()) === 'Linear', 'Point Curve starts at Linear');
  const linear = await measure();

  await point.selectOption('Strong Contrast');
  const master = await ed(() => JSON.stringify(globalThis.__editor.recipe.toneCurve.point.master));
  check(master === JSON.stringify([[0, 0], [32, 16], [64, 50], [128, 128], [192, 202], [255, 255]]), `Strong Contrast sets Lightroom's points (${master})`);
  check((await ed(() => globalThis.__editor.historySteps.at(-1)?.label)) === 'Tone Curve: Strong Contrast', 'one history step, named');
  const strong = await measure();
  check(strong.sat > linear.sat * 1.03, `the contrast curve adds colour, per channel (saturation ${linear.sat.toFixed(1)} → ${strong.sat.toFixed(1)})`);

  // Refine Saturation 0, through the slider as a user moves it.
  const refine = page.locator('.refine input[type=range]');
  await refine.evaluate((el) => {
    el.value = '0';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  check((await ed(() => globalThis.__editor.recipe.toneCurve.refineSaturation)) === 0, 'the slider sets Refine Saturation 0');
  const refined = await measure();
  check(refined.sat < strong.sat * 0.97, `Refine Saturation 0 takes colour out (saturation ${strong.sat.toFixed(1)} → ${refined.sat.toFixed(1)})`);
  check(Math.abs(refined.luma - strong.luma) < strong.luma * 0.06, `…while the brightness stays (${strong.luma.toFixed(1)} → ${refined.luma.toFixed(1)})`);
  if (shotPath) await page.screenshot({ path: shotPath });

  // The sidecar has both.
  const download = page.waitForEvent('download', { timeout: 60000 });
  await page.getByRole('button', { name: 'XMP sidecar' }).click();
  const xmp = readFileSync(await (await download).path(), 'utf8');
  check(/crs:CurveRefineSaturation="0"/.test(xmp) && /crs:ToneCurveName2012="Strong Contrast"/.test(xmp), 'the XMP sidecar has Refine Saturation and the curve name');

  // Back to 100 (double-click resets): no setting at all, and the render is the per-channel one again.
  await page.locator('.refine .label').dblclick();
  check((await ed(() => 'refineSaturation' in globalThis.__editor.recipe.toneCurve)) === false, 'at 100 the edit has no Refine Saturation (as edits made before it)');
  const back = await measure();
  check(Math.abs(back.sat - strong.sat) < 0.05 && Math.abs(back.luma - strong.luma) < 0.05, 'and renders exactly as before it');

  // A point of its own makes it Custom.
  await ed(() => globalThis.__editor.setCurvePoints('master', [[0, 0], [100, 80], [255, 255]], true));
  check((await point.inputValue()) === 'Custom', 'a curve changed by hand shows as Custom');
  check(errors.length === 0, `no page errors (${errors.join(' | ')})`);
} finally {
  await browser.close();
  await editor.close();
}
if (c.failed()) {
  console.log(`\n${c.failed()} failed`);
  process.exit(1);
}
console.log('\nall passed');
