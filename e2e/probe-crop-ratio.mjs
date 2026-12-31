// Crop › Aspect › Enter a ratio… in the standalone editor (no Immich), on a small synthetic DNG:
// the ratio holds the crop box, Escape closes the fields (not the crop tool), a bad ratio says so,
// the ratio is remembered after a reload and saved with the edit, and X turns it.
// Usage: node e2e/probe-crop-ratio.mjs [screenshot.png]
import { checker, launch, startEditor, syntheticDng } from './offline.mjs';

const shotPath = process.argv[2];
const editor = await startEditor();
const browser = await launch();
const c = checker();
const check = (ok, name) => c.check(name, !!ok);
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const ready = () => page.waitForFunction(() => globalThis.__editor?.status === 'ready' && globalThis.__editor.renderer, null, { timeout: 120000 });
  const ed = (fn) => page.evaluate(fn);
  /** The crop box's shape in the photo's pixels. */
  const boxRatio = () => ed(() => {
    const e = globalThis.__editor;
    const { w, h } = e.uprightProxySize();
    return (e.recipe.crop.w * w) / (e.recipe.crop.h * h);
  });

  await page.goto(`${editor.base}?local`);
  const dng = await syntheticDng(600, 400, (x, y) => [0.2 + (0.6 * x) / 600, 0.35, 0.2 + (0.6 * y) / 400]);
  await page.locator('input[type=file]').setInputFiles({ name: 'ratio.dng', mimeType: 'image/x-adobe-dng', buffer: dng });
  await page.waitForURL(/[?&]asset=/, { timeout: 60000 });
  const url = `${page.url()}&debug`;
  await page.goto(url);
  await ready();

  await page.keyboard.press('r');
  const aspect = page.locator('.line:has(.lbl:text-is("Aspect")) select');
  await aspect.selectOption('enter');
  const width = page.getByLabel('Ratio width');
  const height = page.getByLabel('Ratio height');
  await width.waitFor();
  check(await width.inputValue() === '16' && (await height.inputValue()) === '9', 'the fields start at 16 × 9');
  check((await aspect.inputValue()) === 'original', 'the list keeps showing the ratio in use while typing');

  await width.fill('30');
  await height.fill('1');
  await height.press('Enter');
  check(await page.getByText('at most 20 times').isVisible(), 'a ratio past 20:1 is refused with the reason');
  await page.keyboard.press('Escape');
  check(!(await width.isVisible()) && (await ed(() => globalThis.__editor.tool)) === 'crop', 'Escape closes the fields and stays in the crop tool');

  await aspect.selectOption('enter');
  await width.fill('65');
  await height.fill('24');
  await page.getByRole('button', { name: 'Apply' }).click();
  check((await ed(() => globalThis.__editor.recipe.crop.aspect)) === '65:24', 'Apply keeps the crop to 65:24');
  check(Math.abs((await boxRatio()) - 65 / 24) < 0.01, `the crop box is 65:24 (${(await boxRatio()).toFixed(3)})`);
  check((await aspect.inputValue()) === '65:24' && (await aspect.locator('option:checked').innerText()) === '65 × 24', 'the list shows it as 65 × 24');
  if (shotPath) await page.screenshot({ path: shotPath });

  await page.keyboard.press('x');
  check(Math.abs((await boxRatio()) - 24 / 65) < 0.01, `X turns it to 24:65 (${(await boxRatio()).toFixed(3)})`);
  await page.keyboard.press('x');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => globalThis.__editor.saved, null, { timeout: 60000 });

  // Another visit: the edit keeps it, and the list offers it again after choosing a preset.
  await page.goto(url);
  await ready();
  check((await ed(() => globalThis.__editor.recipe.crop.aspect)) === '65:24', 'the saved edit keeps 65:24');
  await page.keyboard.press('r');
  await aspect.selectOption('1:1');
  check(Math.abs((await boxRatio()) - 1) < 0.01, 'a preset still works after it');
  check((await aspect.locator('option', { hasText: '65 × 24' }).count()) === 1, 'the ratio typed last stays in the list');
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
