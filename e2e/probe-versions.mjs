// Old edits must render as before. Renders every recipe in packages/recipe/src/fixtures/versions/
// (recipes as each immich-raw edit version saved them) with the current pipeline, after the
// migration the editor runs on load, and compares the pixels with the golden that version
// rendered (e2e/versions-harness/golden/v<N>.json).
//
// Usage: node e2e/probe-versions.mjs            check every version
//        node e2e/probe-versions.mjs --update   write the golden of the CURRENT version only
//                                               (when it is new or its fixtures changed);
//                                               goldens of older versions are never rewritten.
// Needs `npx playwright-core install chromium` once. See CLAUDE.md "Edit versions".
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, 'versions-harness');
const fixturesDir = join(here, '..', 'packages', 'recipe', 'src', 'fixtures', 'versions');
const goldenDir = join(root, 'golden');
/** Largest difference allowed per 16 x 16 block mean, 0..255 (GPU rounding). */
const TOLERANCE = 1;

const recipeSrc = readFileSync(join(here, '..', 'packages', 'recipe', 'src', 'recipe.ts'), 'utf8');
const current = Number(/export const RECIPE_VERSION = (\d+);/.exec(recipeSrc)?.[1]);
if (!current) throw new Error('RECIPE_VERSION not found');
const update = process.argv.includes('--update');
const versions = readdirSync(fixturesDir)
  .map((f) => /^v(\d+)\.json$/.exec(f)?.[1])
  .filter(Boolean)
  .map(Number)
  .sort((a, b) => a - b);

const server = await createServer({ root, configFile: false, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const env = { ...process.env };
delete env.WAYLAND_DISPLAY;
delete env.DISPLAY;
const browser = await chromium.launch({ headless: true, env, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ozone-platform=headless'] });
let failed = 0;
try {
  const page = await browser.newPage();
  page.on('console', (m) => m.type() === 'error' && console.error('page:', m.text()));
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => typeof globalThis.__renderStored === 'function', null, { timeout: 60000 });
  for (const v of versions) {
    const stored = JSON.parse(readFileSync(join(fixturesDir, `v${v}.json`), 'utf8'));
    const rendered = await page.evaluate((s) => globalThis.__renderStored(s), stored);
    const goldenPath = join(goldenDir, `v${v}.json`);
    if (update && v === current) {
      writeFileSync(goldenPath, `${JSON.stringify(rendered)}\n`);
      console.log(`wrote golden of version ${v}`);
      continue;
    }
    if (!existsSync(goldenPath)) {
      console.log(`FAIL version ${v}: no golden (${goldenPath})`);
      failed++;
      continue;
    }
    const golden = JSON.parse(readFileSync(goldenPath, 'utf8'));
    for (const name of Object.keys(stored)) {
      const a = rendered[name];
      const b = golden[name];
      if (!b) {
        console.log(`FAIL v${v} ${name}: not in the golden`);
        failed++;
        continue;
      }
      const diff = Math.max(...a.map((x, i) => Math.abs(x - b[i])));
      const ok = a.length === b.length && diff <= TOLERANCE;
      console.log(`${ok ? 'ok  ' : 'FAIL'} v${v} ${name} renders as before (max diff ${diff.toFixed(2)})`);
      if (!ok) failed++;
    }
  }
  if (!versions.includes(current)) {
    console.log(`FAIL no fixtures for the current version ${current}`);
    failed++;
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
