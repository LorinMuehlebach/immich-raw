// JPEG XL DNGs (DNG 1.7) in the standalone editor, without Immich: the fixtures of
// packages/dng/src/fixtures/jxl open through the JPEG XL worker and LibRaw, keep their size, and
// the lossy one's grey half stays grey (the phone's white balance applied on top would turn it
// magenta) while its red patch stays red.
// Usage: node e2e/probe-jxl-dng.mjs [out-dir] [--site <url>]
//   out-dir: a screenshot of each. --site: a built standalone site (npm run build:standalone) instead
//   of the dev server.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { checker, launch, repo, startEditor } from './offline.mjs';

const args = process.argv.slice(2);
const site = args.includes('--site') ? args[args.indexOf('--site') + 1] : null;
const out = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--site');
if (out) mkdirSync(out, { recursive: true });
const fixtures = join(repo, 'packages/dng/src/fixtures/jxl');
const editor = site ? { base: site, close: async () => {} } : await startEditor();
const browser = await launch();
const c = checker();
const check = (ok, name) => c.check(name, !!ok);
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const open = async (name) => {
    await page.goto(site ? editor.base : `${editor.base}?local`);
    await page.locator('input[type=file]').setInputFiles(join(fixtures, name));
    await page.waitForURL(/[?&]asset=/, { timeout: 60000 }).catch(async (e) => {
      throw new Error(`${name} wasn't added: ${await page.locator('.bar').innerText().catch(() => 'no message')}`, { cause: e });
    });
    await page.goto(`${page.url()}&debug`);
    await page.waitForFunction(() => ['ready', 'error'].includes(globalThis.__editor?.status), null, { timeout: 120000 });
    await page.waitForTimeout(800);
    if (out) await page.screenshot({ path: join(out, name.replace('.dng', '.png')) });
    return page.evaluate(() => {
      const e = globalThis.__editor;
      return { status: e.status, error: e.error, width: e.session?.meta.width, height: e.session?.meta.height };
    });
  };
  /** The fitted render's average colour in a box (fractions of the photo), 0..255. */
  const colour = (x0, y0, x1, y1) =>
    page.evaluate(
      ([x0, y0, x1, y1]) => {
        const img = globalThis.__editor.renderer.scopeImage(256);
        const sum = [0, 0, 0];
        let n = 0;
        for (let y = Math.floor(y0 * img.height); y < y1 * img.height; y++) {
          for (let x = Math.floor(x0 * img.width); x < x1 * img.width; x++) {
            for (let k = 0; k < 3; k++) sum[k] += img.data[(y * img.width + x) * 4 + k];
            n++;
          }
        }
        return sum.map((s) => Math.round(s / n));
      },
      [x0, y0, x1, y1],
    );

  const cfa = await open('cfa-lossless.dng');
  check(cfa.status === 'ready' && cfa.width === 128 && cfa.height === 96, `the lossless mosaic opens, 128 × 96 (${JSON.stringify(cfa)})`);
  const linear = await open('linear-lossless.dng');
  check(linear.status === 'ready' && linear.width === 96 && linear.height === 64, `the lossless linear RGB opens, 96 × 64 (${JSON.stringify(linear)})`);
  const lossy = await open('linear-lossy.dng');
  check(lossy.status === 'ready', `the lossy one opens (${JSON.stringify(lossy)})`);
  const grey = await colour(0.2, 0.1, 0.8, 0.4);
  check(Math.max(...grey) - Math.min(...grey) <= 6, `its grey half is grey (${grey})`);
  const red = await colour(0.05, 0.6, 0.28, 0.95);
  check(red[0] > red[1] + 60 && red[0] > red[2] + 60, `its red patch is red (${red})`);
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
