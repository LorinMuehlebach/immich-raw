// The editor on a small synthetic DNG, against a mocked Immich API (no Immich, no sample RAWs):
// lens shading from a GainMap, the creative LUT, a preset's Amount and Copy image.
// Usage: node e2e/probe-editor-offline.mjs [screenshot.png]   (needs `npx playwright-core install chromium` once)
import { buildOpcodeList } from '../packages/dng/src/opcodes.ts';
import { checker, launch, mockImmich, openEditor, startEditor, syntheticDng } from './offline.mjs';

// ---- A 600 x 400 grey Bayer DNG whose red sites get gain 2 at the left edge, 1 at the right.
const W = 600;
const H = 400;
function gainMap(top, left, gains) {
  const p = new Uint8Array(76 + 4 * gains.length);
  const v = new DataView(p.buffer);
  [top, left, H, W, 0, 1, 2, 2, 2, 2].forEach((x, i) => v.setUint32(4 * i, x));
  [1, 1, 0, 0].forEach((x, i) => v.setFloat64(40 + 8 * i, x));
  v.setUint32(72, 1);
  gains.forEach((g, i) => v.setFloat32(76 + 4 * i, g));
  return { id: 9, version: 0x01030000, flags: 0, params: p };
}
// RGGB: R sites at (0, 0); the other three maps are flat.
const raw = await syntheticDng(W, H, () => [0.18, 0.18, 0.18], {
  opcodeList2: buildOpcodeList([gainMap(0, 0, [2, 1, 2, 1]), gainMap(0, 1, [1, 1, 1, 1]), gainMap(1, 0, [1, 1, 1, 1]), gainMap(1, 1, [1, 1, 1, 1])]),
});

const LUT = ['TITLE "invert"', 'LUT_3D_SIZE 2'];
for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) LUT.push(`${1 - r} ${1 - g} ${1 - b}`);

const editor = await startEditor();
const browser = await launch();
const { check, failed } = checker();
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(editor.base).origin });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await mockImmich(page, raw);
  await openEditor(page, editor.base);
  await page.waitForTimeout(1500);

  /** Mean R, G, B (0..255) of the left and right tenth of a full render of the current settings, and R/G. */
  const ratios = () =>
    page.evaluate(async () => {
      const ed = globalThis.__editor;
      const recipe = JSON.parse(JSON.stringify(ed.recipe));
      const p = await ed.renderer.exportPixels(recipe, await ed.session.full(), { space: 'srgb', bits: 8 });
      const strip = (x0, x1) => {
        const s = [0, 0, 0];
        let n = 0;
        for (let y = Math.floor(p.height * 0.3); y < Math.floor(p.height * 0.7); y++) {
          for (let x = Math.floor(x0 * p.width); x < Math.floor(x1 * p.width); x++) {
            for (let c = 0; c < 3; c++) s[c] += p.data[(y * p.width + x) * 4 + c];
            n++;
          }
        }
        return s.map((v) => v / n);
      };
      const l = strip(0.02, 0.1);
      const r = strip(0.9, 0.98);
      return { left: l[0] / l[1], right: r[0] / r[1], l, r };
    });

  const lensLabel = await page.evaluate(() => globalThis.__editor.lensInfo?.profile ?? null);
  check('the lens panel names the shading', lensLabel === 'Lens shading from the DNG', String(lensLabel));
  // Measured with the Linear profile: a look table would move green and blue with the redder red.
  const profile = await page.evaluate(() => {
    const ed = globalThis.__editor;
    const was = ed.recipe.profile;
    ed.recipe.profile = 'linear';
    return was;
  });
  const shaded = await ratios();
  // Raw red gain about 1.9 at the left, 1.1 at the right: after the tone curve the left's R/G
  // is clearly above the right's, green and blue alike on both sides.
  check(
    'the GainMap makes the left redder than the right',
    shaded.left > shaded.right * 1.2 && Math.abs(shaded.l[1] - shaded.r[1]) < 1 && Math.abs(shaded.l[2] - shaded.r[2]) < 1,
    JSON.stringify({ shaded, lensLabel }),
  );
  await page.evaluate(() => {
    globalThis.__editor.recipe.lens.profileVignetting = 0;
  });
  const flat = await ratios();
  check('Vignetting 0 takes the shading off', Math.abs(flat.left / flat.right - 1) < 0.03, JSON.stringify(flat));
  await page.evaluate(() => {
    globalThis.__editor.recipe.lens.profileVignetting = 100;
  });
  // The Lens Shading checkbox (edits saved before shading was applied have it off).
  await page.locator('button.toggle', { hasText: 'Lens Corrections' }).click();
  const box = page.getByLabel('Lens Shading from the DNG');
  check('the Lens Shading checkbox is on for a new edit', await box.isChecked());
  await box.uncheck();
  const unticked = await ratios();
  check('unticking it takes the shading off', Math.abs(unticked.left / unticked.right - 1) < 0.03 && !('shading' in (await page.evaluate(() => globalThis.__editor.recipe.lens))), JSON.stringify(unticked));
  await box.check();
  check('ticking it brings the shading back', Math.abs((await ratios()).left - shaded.left) < 0.01);
  await page.evaluate((was) => {
    globalThis.__editor.recipe.profile = was;
  }, profile);

  // ---- Creative LUT through the Basic panel.
  const lutSelect = page.getByLabel('Creative LUT');
  check('the LUT row is there', await lutSelect.isVisible());
  const before = await ratios();
  await page.locator('input[type=file][accept=".cube"]').setInputFiles({ name: 'Invert.cube', mimeType: 'text/plain', buffer: Buffer.from(LUT.join('\n')) });
  await page.getByText('LUT Amount').waitFor({ timeout: 10000 });
  const lut = await page.evaluate(() => JSON.parse(JSON.stringify(globalThis.__editor.recipe.lut ?? null)));
  check('importing a .cube puts it on the photo', lut?.name === 'Invert' && lut.amount === 100 && /^[0-9a-f]{64}$/.test(lut.id), JSON.stringify(lut));
  check('the select shows it', (await lutSelect.inputValue()) === lut?.id);
  const inverted = await ratios();
  const inv = (a, b) => a.every((v, i) => Math.abs(v - (255 - b[i])) < 2);
  check('the LUT inverts the photo', inv(inverted.l, before.l) && inv(inverted.r, before.r), JSON.stringify({ before, inverted }));
  await lutSelect.selectOption('');
  const off = await page.evaluate(() => globalThis.__editor.recipe.lut ?? null);
  check('None takes it off', off === null);
  const undoBack = await page.evaluate(() => {
    globalThis.__editor.undo();
    return globalThis.__editor.recipe.lut?.name ?? null;
  });
  check('undo brings it back', undoBack === 'Invert');

  // ---- A preset's Amount.
  const exposure = await page.evaluate(() => {
    const ed = globalThis.__editor;
    ed.applyPreset({ basic: { exposure: 2, contrast: 40 } }, 'Bright');
    return ed.recipe.basic.exposure;
  });
  check('applying a preset sets its values', exposure === 2);
  const amountSlider = page.locator('.amount');
  await amountSlider.waitFor({ timeout: 5000 });
  check('the Amount slider names the preset', (await amountSlider.innerText()).includes('Bright'));
  const half = await page.evaluate(() => {
    const ed = globalThis.__editor;
    ed.setPresetAmount(50);
    ed.commitPresetAmount();
    return { exposure: ed.recipe.basic.exposure, contrast: ed.recipe.basic.contrast, step: ed.historySteps[ed.historyIndex]?.label };
  });
  check('Amount 50 % moves the sliders half way', half.exposure === 1 && half.contrast === 20 && half.step === 'Preset: Bright (50 %)', JSON.stringify(half));
  await page.evaluate(() => globalThis.__editor.setParam({ path: 'basic.shadows', label: 'Shadows', min: -100, max: 100, default: 0, step: 1, decimals: 0 }, 10, true));
  check('the slider goes once something else changes', (await amountSlider.count()) === 0);

  // ---- Copy image.
  const copy = page.getByRole('button', { name: 'Copy image' });
  check('Copy image is offered on localhost', await copy.isVisible());
  check('Share is not offered where the browser cannot share', (await page.getByRole('button', { name: 'Share…' }).count()) === 0);
  await copy.click();
  await page.waitForFunction(() => /Copied the photo/.test(document.body.innerText), null, { timeout: 120000 });
  const clip = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const blob = await items[0].getType('image/png');
    const bmp = await createImageBitmap(blob);
    return { types: items[0].types, size: blob.size, w: bmp.width, h: bmp.height };
  });
  check('the clipboard holds a PNG of the photo', clip.types.includes('image/png') && clip.w === W && clip.h === H, JSON.stringify(clip));
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
} finally {
  await browser.close();
  await editor.close();
}
process.exit(failed() ? 1 : 0);
