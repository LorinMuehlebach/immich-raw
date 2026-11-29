// Renders synthetic images with the real WebGL2 pipeline in headless Chromium (no Immich, no
// RAW) and checks the creative LUT and the DNG lens shading stages.
// Usage: node e2e/probe-pipeline.mjs   (needs `npx playwright-core install chromium` once)
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), 'pipeline-harness');
const server = await createServer({ root, configFile: false, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const url = server.resolvedUrls.local[0];
// Software WebGL2 (SwiftShader). Headless Ozone: under Wayland (e.g. a VS Code dev container)
// ANGLE otherwise asks Vulkan for a Wayland or X11 surface and WebGL is off.
const env = { ...process.env };
delete env.WAYLAND_DISPLAY;
delete env.DISPLAY;
const browser = await chromium.launch({ headless: true, env, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ozone-platform=headless'] });
let failed = 0;
try {
  const page = await browser.newPage();
  page.on('console', (m) => m.type() === 'error' && console.error('page:', m.text()));
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(url);
  await page.waitForFunction(() => typeof globalThis.__run === 'function', null, { timeout: 60000 });
  const r = await page.evaluate(() => globalThis.__run());
  console.log(JSON.stringify(r, null, 1));
  const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  const check = (name, ok) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) failed++;
  };
  check('a missing LUT renders as without one', near(r.lutMissing.all, r.base.all, 0.01));
  check('LUT 100 % inverts', near(r.lut100.left, r.base.left.map((v) => 255 - v), 1.5) && near(r.lut100.right, r.base.right.map((v) => 255 - v), 1.5));
  check('LUT 50 % is half way (mid grey)', near(r.lut50.all, [127.5, 127.5, 127.5], 1.5));
  check('LUT 0 % is off', near(r.lut0.all, r.base.all, 0.01));
  check('wide-gamut 16-bit export: LUT 100 % changes it, 0 % does not', !near(r.wideLut100.all, r.wideBase.all, 20) && near(r.wideLut0.all, r.wideBase.all, 0.01));
  check('a removed LUT renders as without one', near(r.lutRemoved.all, r.base.all, 0.01));
  check('shading brightens red on the left only', r.shade.left[0] > r.linear.left[0] + 10 && near(r.shade.left.slice(1), r.linear.left.slice(1), 1) && near(r.shade.right, r.linear.right, 1));
  check('an edit saved without lens shading renders without it', near(r.shadeOlder.all, r.base.all, 0.01));
  check('profile Vignetting 0 turns shading off', near(r.shadeOff.all, r.base.all, 0.01));
  check('lens profile off turns shading off', near(r.shadeNoProfile.all, r.base.all, 0.01));
  check('no shading after the lens data is cleared', near(r.shadeCleared.all, r.base.all, 0.01));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
