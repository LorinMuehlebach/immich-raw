// The timeline filmstrip goes on past the open photo's day: uploads 400 small JPEGs an hour apart
// (17 days, in 1990, before anything else in the test Immich), opens the middle one from the
// timeline, and checks that the strip starts with a page either side, loads the next photos when
// scrolled to either end (keeping its place when older ones go in front) and when a photo near
// the end is opened. Deletes what it uploaded.
// Usage: node e2e/probe-timeline.mjs <out-dir>   (IMMICH_URL, INSECURE=1 as in smoke.mjs)
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { API_BASE, PAGE_BASE, browserArgs, expectedConsoleError, loginOnPageOrigin } from './insecure.mjs';

const [outDir] = process.argv.slice(2);
if (!outDir) {
  console.error('Usage: node e2e/probe-timeline.mjs <out-dir>');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const LOGIN = { email: 'admin@example.com', password: 'raw-editor-e2e' };
const COUNT = 400;
const PAGE = 150; // TIMELINE_PAGE in apps/editor/src/lib/immich/context.ts
const results = [];
const check = (name, ok, details = {}) => {
  results.push({ name, ok, details });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${JSON.stringify(details)}`);
};

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL ?? 'msedge',
  headless: process.env.HEADED ? false : true,
  args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', ...browserArgs],
});
const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
await context.request.post(`${API_BASE}/api/auth/login`, { data: LOGIN });
await loginOnPageOrigin(context, LOGIN);
const run = Date.now().toString(36);
const name = (k) => `timeline-${run}-${String(k).padStart(3, '0')}.jpg`;
const uploaded = [];

try {
  const page = await context.newPage();
  const errors = [];
  // 502: the culler (optional) isn't running.
  page.on('console', (m) => m.type() === 'error' && !expectedConsoleError(m.text()) && !/status of 502/.test(m.text()) && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  // ---- the photos: numbered squares, an hour apart
  await page.goto(`${PAGE_BASE}/immich-raw/`);
  const jpegs = await page.evaluate(async (n) => {
    const out = [];
    for (let k = 0; k < n; k++) {
      const c = new OffscreenCanvas(96, 64);
      const g = c.getContext('2d');
      g.fillStyle = `hsl(${(k * 37) % 360} 60% 45%)`;
      g.fillRect(0, 0, 96, 64);
      g.fillStyle = '#fff';
      g.font = '28px sans-serif';
      g.fillText(String(k), 10, 42);
      const u = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer());
      let s = '';
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      out.push(btoa(s));
    }
    return out;
  }, COUNT);
  const ids = [];
  for (let k = 0; k < COUNT; k++) {
    const bytes = Buffer.from(jpegs[k], 'base64');
    const date = new Date(Date.UTC(1990, 0, 1) + k * 3600_000).toISOString();
    const res = await context.request.post(`${API_BASE}/api/assets`, {
      headers: { 'x-immich-checksum': createHash('sha1').update(bytes).digest('base64') },
      multipart: { assetData: { name: name(k), mimeType: 'image/jpeg', buffer: bytes }, fileCreatedAt: date, fileModifiedAt: date, filename: name(k) },
    });
    const { id } = await res.json();
    ids.push(id);
    uploaded.push(id);
  }
  errors.length = 0; // the editor without a photo, used only to draw them, says so

  const cells = () => page.locator('.strip .cell img').evaluateAll((imgs) => imgs.map((i) => i.alt));
  const ours = async () => (await cells()).filter((n) => n.startsWith(`timeline-${run}-`)).map((n) => Number(n.slice(-7, -4)));
  const settle = async (want) => {
    for (let t = 0; t < 40; t++) {
      if (want(await ours())) return true;
      await page.waitForTimeout(250);
    }
    return false;
  };
  const open = async (k) => {
    await page.goto(`${PAGE_BASE}/immich-raw/?asset=${ids[k]}&ctx=timeline&debug`);
    await page.waitForFunction(() => globalThis.__editor?.status === 'ready', null, { timeout: 120000 });
    await page.waitForFunction(() => document.querySelector('.filmstrip .count')?.textContent?.includes(' of '), null, { timeout: 30000 });
    await page.waitForTimeout(500);
  };

  // ---- opened from the timeline: a page either side, over many days
  await open(200);
  const first = await ours();
  check('a page either side of the open photo', first[0] === 201 - PAGE && first.at(-1) === 199 + PAGE && first.length === 2 * PAGE - 1, { from: first[0], to: first.at(-1), n: first.length });
  check('past the open photo’s day', first.at(-1) - first[0] > 48, { hours: first.at(-1) - first[0] });
  await page.screenshot({ path: join(outDir, 'timeline-open.png') });

  // ---- scrolled to the start: the older photos go in front, the strip keeps its place
  const strip = page.locator('.filmstrip .strip');
  const leftOf = (k) => page.locator(`.strip .cell img[alt="${name(k)}"]`).evaluate((img) => img.closest('.cell').getBoundingClientRect().left);
  await strip.evaluate((el) => (el.scrollLeft = 0));
  const loadedOlder = await settle((l) => l[0] === 0);
  // The photo that was first stays at the strip's left edge; without that it would be 50 cells on.
  const keptPlace = (await leftOf(first[0])) - (await strip.evaluate((el) => el.getBoundingClientRect().left));
  const older = await ours();
  check('scrolling to the start loads the older photos', loadedOlder && older.length === first.length + first[0], { from: older[0], n: older.length });
  check('the strip keeps its place', Math.abs(keptPlace) < 150, { fromLeftEdge: keptPlace });

  // ---- scrolled to the end: the newer photos
  await strip.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  const loadedNewer = await settle((l) => l.at(-1) === COUNT - 1);
  check('scrolling to the end loads the newer photos', loadedNewer, { to: (await ours()).at(-1) });

  // ---- opening a photo near the end loads what comes after it, without scrolling
  await open(20);
  const near = await ours();
  check('opened near the start: only the photos before it so far', near[0] === 0 && near.at(-1) === 19 + PAGE, { from: near[0], to: near.at(-1) });
  await page.locator(`.strip .cell img[alt="${name(19 + PAGE - 5)}"]`).click();
  await page.waitForFunction(() => globalThis.__editor?.status === 'ready', null, { timeout: 120000 });
  const next = await settle((l) => l.at(-1) === 19 + 2 * PAGE);
  check('opening a photo near the end loads the next page', next, { to: (await ours()).at(-1) });
  check('the address bar follows', new URL(page.url()).searchParams.get('asset') === ids[19 + PAGE - 5]);

  check('no console errors', errors.length === 0, { errors: errors.slice(0, 5) });
} finally {
  if (uploaded.length) await context.request.fetch(`${API_BASE}/api/assets`, { method: 'DELETE', data: { ids: uploaded, force: true } });
  await browser.close();
  writeFileSync(join(outDir, 'probe-timeline.json'), JSON.stringify(results, null, 2));
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
