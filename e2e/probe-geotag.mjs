// The geotag page against a mocked Immich API (no Immich needed): loads three photos, adds a
// GPX track, checks the plan and what is written.
// Usage: node e2e/probe-geotag.mjs [screenshot.png]   (needs `npx playwright-core install chromium` once)
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const editor = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'editor');
const server = await createServer({ root: editor, configFile: join(editor, 'vite.config.ts'), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const base = server.resolvedUrls.local[0];

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const asset = (id, name, local, original, timeZone, lat = null, lon = null) => ({
  id,
  originalFileName: name,
  localDateTime: local,
  type: 'IMAGE',
  isTrashed: false,
  exifInfo: { dateTimeOriginal: original, timeZone, latitude: lat, longitude: lon },
});
const assets = [
  // On the track (Zurich summer time, UTC+2): 08:00:30 UTC.
  asset(ids[0], 'a.dng', '2024-06-01T10:00:30.000Z', '2024-06-01T08:00:30.000Z', 'Europe/Zurich'),
  // Already located.
  asset(ids[1], 'b.dng', '2024-06-01T10:00:45.000Z', '2024-06-01T08:00:45.000Z', 'Europe/Zurich', 1, 2),
  // Hours after the track.
  asset(ids[2], 'c.dng', '2024-06-01T18:00:00.000Z', '2024-06-01T16:00:00.000Z', 'Europe/Zurich'),
];
const gpx = `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>
<trkpt lat="46.0" lon="7.0"><time>2024-06-01T08:00:00Z</time></trkpt>
<trkpt lat="46.1" lon="7.2"><time>2024-06-01T08:01:00Z</time></trkpt>
</trkseg></trk></gpx>`;

const env = { ...process.env };
delete env.WAYLAND_DISPLAY;
delete env.DISPLAY;
const browser = await chromium.launch({ headless: true, env, args: ['--ozone-platform=headless'] });
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failed++;
};
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 1100 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  const writes = [];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/users/me') return route.fulfill({ json: { id: 'u', name: 'Test', email: 't@example.com' } });
    if (path === '/api/search/metadata') {
      const body = req.postDataJSON();
      const wanted = new Set((body.filter?.or ?? []).map((f) => f.id.eq));
      const items = assets.filter((a) => wanted.has(a.id)).map((a) => (body.withExif ? a : { ...a, exifInfo: undefined }));
      return route.fulfill({ json: { assets: { items, total: items.length, count: items.length, nextPage: null, facets: [] }, albums: { items: [], total: 0, count: 0, facets: [] } } });
    }
    const put = /^\/api\/assets\/([0-9a-f-]{36})$/.exec(path);
    if (put && req.method() === 'PUT') {
      writes.push({ id: put[1], ...req.postDataJSON() });
      return route.fulfill({ json: { id: put[1] } });
    }
    return route.fulfill({ status: 404, json: { message: `not mocked: ${req.method()} ${path}` } });
  });
  await page.addInitScript((h) => localStorage.setItem('immich-raw.export.k1', JSON.stringify(h)), {
    ids,
    context: 'timeline',
    expected: 3,
    returnPath: '/photos',
    createdAt: Date.now(),
  });
  await page.goto(`${base}?geotag=k1`);
  await page.getByText('Positions from GPS tracks for 3 photos').waitFor({ timeout: 60000 });
  check('loads the selected photos', true);
  check('names how many photos have a zone', (await page.locator('select').first().innerText()).includes('(3 of 3)'));
  await page.locator('input[type=file]').setInputFiles({ name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) });
  await page.getByText('walk.gpx').waitFor();
  const summary = await page.locator('section p').filter({ hasText: 'new position' }).innerText();
  check('plans one new position, one located, one off the track', /1\s+new position/.test(summary) && summary.includes('1 already have one') && summary.includes('1 not on the track'), summary);
  check('draws the sketch', (await page.locator('svg.sketch circle').count()) === 2);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });
  await page.getByRole('button', { name: /Write 1 position to Immich/ }).click();
  await page.getByText('1 position written.').waitFor();
  check('writes the interpolated position of the photo on the track', writes.length === 1 && writes[0].id === ids[0] && writes[0].latitude === 46.05 && writes[0].longitude === 7.1, JSON.stringify(writes));
  check('the written photo now counts as located', (await page.getByRole('button', { name: /Write 0 positions/ }).isDisabled()) === true);
  // One zone for all photos, set wrong by an hour: the photo on the track moves off it.
  await page.getByLabel('Replace positions').check();
  await page.locator('select').first().selectOption('fixed');
  await page.getByLabel('Time zone', { exact: true }).selectOption('60');
  const after = await page.locator('section p').filter({ hasText: 'new position' }).innerText();
  check('a wrong fixed zone takes the photos off the track', after.includes('3 not on the track') || /0\s+new positions/.test(after), after);
  check('says why nothing matches', await page.getByText('None of the photos is on the track').isVisible());
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
