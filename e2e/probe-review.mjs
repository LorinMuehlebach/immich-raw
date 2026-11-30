// The cull view (?review=<key>) against a mocked Immich: five captures (a RAW + JPEG pair in one
// stack, a marked dark photo, a photo the user marked, a kept one, a plain one), the keys, keep,
// mark, trash and undo. The culler isn't there (its API answers 404), so marks come from tags.
// Usage: node e2e/probe-review.mjs [screenshot.png]   (needs `npx playwright-core install chromium` once)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checker, launch, repo, startEditor } from './offline.mjs';

const ROOT = 'Culling';
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const T0 = Date.parse('2024-06-01T08:00:00Z');
const asset = (n, name, sec, extra = {}) => ({
  id: id(n),
  ownerId: 'u',
  originalFileName: name,
  originalMimeType: name.endsWith('.ARW') ? 'image/x-sony-arw' : 'image/jpeg',
  fileCreatedAt: new Date(T0 + sec * 1000).toISOString(),
  localDateTime: new Date(T0 + sec * 1000).toISOString(),
  type: 'IMAGE',
  isFavorite: false,
  isTrashed: false,
  visibility: 'timeline',
  stack: null,
  exifInfo: { make: 'Sony', model: 'A7', rating: null },
  ...extra,
});
const STACK = 'stack-1';
const assets = [
  asset(1, 'DSC1.ARW', 0, { stack: { id: STACK, primaryAssetId: id(2), assetCount: 2 } }),
  asset(2, 'DSC1.JPG', 0.4, { stack: { id: STACK, primaryAssetId: id(2), assetCount: 2 } }),
  asset(3, 'DSC2.JPG', 60),
  asset(4, 'DSC3.JPG', 120),
  asset(5, 'DSC4.JPG', 180),
  asset(6, 'DSC5.JPG', 240),
];
const tags = { 't-dark': `${ROOT}/Delete?/Too dark`, 't-user': `${ROOT}/Delete?`, 't-keep': `${ROOT}/Keep` };
const tagged = { 't-dark': new Set([id(3), id(5)]), 't-user': new Set([id(4)]), 't-keep': new Set([id(5)]) };
const trashed = new Set();
const calls = [];
const jpeg = readFileSync(join(repo, 'docs/images/masks/ai-landscape.jpg'));

const editor = await startEditor();
const browser = await launch();
const { check, failed } = checker();
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.addInitScript(
    ([key, ids]) => {
      localStorage.setItem(`immich-raw.export.${key}`, JSON.stringify({ ids, context: 'timeline', expected: ids.length, returnPath: '/photos', createdAt: Date.now() }));
    },
    ['k1', [id(2), id(3), id(4), id(5), id(6)]],
  );
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const body = req.postDataJSON?.() ?? null;
    const live = () => assets.filter((a) => !trashed.has(a.id));
    if (path.includes('/culler/')) return route.fulfill({ status: 404, json: {} });
    if (path === '/api/users/me') return route.fulfill({ json: { id: 'u', name: 'Test', email: 't@example.com' } });
    if (path === '/api/server/version') return route.fulfill({ json: { major: 3, minor: 4, patch: 0 } });
    if (path === '/api/search/metadata') {
      // As Immich 3.4: the old `page` field can't be combined with `filter`.
      if (body?.filter && body.page !== undefined) return route.fulfill({ status: 400, json: { message: 'Deprecated field page cannot be combined with filter' } });
      const f = body?.metadataSearchDto?.filter ?? body?.filter ?? {};
      const wanted = new Set((f.or ?? []).map((o) => o.id?.eq).filter(Boolean));
      let found = live().filter((a) => !wanted.size || wanted.has(a.id));
      // As Immich: a tag also finds the photos of the tags under it.
      const under = (t) => Object.keys(tags).filter((k) => tags[k] === tags[t] || tags[k].startsWith(`${tags[t]}/`));
      if (f.tagIds?.any) found = found.filter((a) => f.tagIds.any.some((t) => under(t).some((k) => tagged[k]?.has(a.id))));
      return route.fulfill({ json: { assets: { items: found, total: found.length, count: found.length, nextPage: null, facets: [] }, albums: { items: [], total: 0, count: 0, facets: [] } } });
    }
    if (path === `/api/stacks/${STACK}`) return route.fulfill({ json: { id: STACK, primaryAssetId: id(2), assets: live().filter((a) => a.stack?.id === STACK) } });
    if (path === '/api/tags' && method === 'GET') return route.fulfill({ json: Object.entries(tags).map(([i, value]) => ({ id: i, value, name: value.split('/').at(-1) })) });
    if (path === '/api/tags' && method === 'PUT') {
      const out = body.tags.map((value) => {
        let i = Object.keys(tags).find((k) => tags[k] === value);
        if (!i) {
          i = `t-${Object.keys(tags).length + 1}`;
          tags[i] = value;
          tagged[i] = new Set();
        }
        return { id: i, value, name: value.split('/').at(-1) };
      });
      return route.fulfill({ json: out });
    }
    const tagAssets = /^\/api\/tags\/([^/]+)\/assets$/.exec(path);
    if (tagAssets) {
      const set = (tagged[tagAssets[1]] ??= new Set());
      for (const a of body.ids) method === 'PUT' ? set.add(a) : set.delete(a);
      calls.push([method === 'PUT' ? 'tag' : 'untag', tags[tagAssets[1]], [...body.ids].sort()]);
      return route.fulfill({ json: body.ids.map((a) => ({ id: a, success: true })) });
    }
    if (path === '/api/assets' && method === 'PUT') {
      calls.push(['update', body]);
      for (const a of assets.filter((x) => body.ids.includes(x.id))) {
        if ('isFavorite' in body) a.isFavorite = body.isFavorite;
        if ('rating' in body) a.exifInfo.rating = body.rating;
      }
      return route.fulfill({ status: 204, body: '' });
    }
    if (path === '/api/assets' && method === 'DELETE') {
      for (const a of body.ids) trashed.add(a);
      calls.push(['trash', [...body.ids].sort()]);
      return route.fulfill({ status: 204, body: '' });
    }
    if (path === '/api/trash/restore/assets' && method === 'POST') {
      for (const a of body.ids) trashed.delete(a);
      calls.push(['restore', [...body.ids].sort()]);
      return route.fulfill({ json: { count: body.ids.length } });
    }
    const one = /^\/api\/assets\/([^/]+)$/.exec(path);
    if (one && method === 'GET') return route.fulfill({ json: { ...assets.find((a) => a.id === one[1]), tags: Object.entries(tagged).filter(([, s]) => s.has(one[1])).map(([i]) => ({ id: i, value: tags[i] })) } });
    if (/\/thumbnail$/.test(path)) return route.fulfill({ body: jpeg, headers: { 'content-type': 'image/jpeg' } });
    return route.fulfill({ status: 404, json: { message: `not mocked: ${method} ${path}` } });
  });

  await page.goto(`${editor.base}?review=k1`);
  await page.locator('.cell').first().waitFor({ timeout: 60000 });
  const cells = () => page.locator('.cell').count();
  check('one item per capture: the RAW + JPEG stack is one', (await cells()) === 5, String(await cells()));
  const filterCount = async (label) => Number(await page.getByRole('button', { name: new RegExp(`^${label}`) }).locator('.n').innerText());
  check('counts the marked photos (not the kept one)', (await filterCount('Marked for deletion')) === 2);
  check('counts the kept photo', (await filterCount('Kept')) === 1);

  // Keys on the first capture (the pair): 3 stars, then pick; they go on both files.
  await page.keyboard.press('3');
  await page.keyboard.press('p');
  await page.waitForFunction(() => document.querySelector('.cell.current .b.pick'));
  await page.waitForTimeout(300);
  const updates = calls.filter((c) => c[0] === 'update').map((c) => c[1]);
  check('stars go on the RAW and its JPEG', updates.some((u) => u.rating === 3 && u.ids.length === 2));
  check('pick goes on both files', updates.some((u) => u.isFavorite === true && u.ids.length === 2));

  // Marked for deletion: the user's first, then the culler's dark one.
  await page.getByRole('button', { name: /^Marked for deletion/ }).click();
  const names = await page.locator('.cell').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  check('lists the marked photos, yours first', JSON.stringify(names) === JSON.stringify(['1: DSC3.JPG', '2: DSC2.JPG']), JSON.stringify(names));

  // K on DSC3 (the user's mark): kept, its mark goes.
  await page.keyboard.press('k');
  await page.waitForTimeout(400);
  check('keep tags it and takes the marks off', calls.some((c) => c[0] === 'tag' && c[1] === `${ROOT}/Keep` && c[2].includes(id(4))) && calls.some((c) => c[0] === 'untag' && c[1] === `${ROOT}/Delete?`));
  check('a kept photo leaves the marked list', (await cells()) === 1);

  // Trash the dark one, then undo.
  await page.getByRole('button', { name: /Move all 1 shown to trash/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Move to trash' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.cell').length === 0);
  check('trashes the marked photo', calls.some((c) => c[0] === 'trash' && c[1].join() === id(3)));
  await page.getByRole('button', { name: 'Undo trash' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.cell').length === 1);
  check('undo brings it back from the trash', calls.some((c) => c[0] === 'restore' && c[1].join() === id(3)));

  // Loupe and compare; D marks the photo.
  await page.getByRole('button', { name: /^All/ }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Space');
  check('Space opens the loupe', await page.locator('.stage .pane').count() === 1);
  await page.keyboard.press('d');
  await page.waitForTimeout(300);
  check('D marks it for deletion', calls.some((c) => c[0] === 'tag' && c[1] === `${ROOT}/Delete?` && c[2].includes(id(6))));
  await page.keyboard.press('Home');
  await page.keyboard.press('c');
  check('C shows two side by side', (await page.locator('.stage .pane').count()) === 2);
  await page.locator('.histo').waitFor({ timeout: 10000 });
  check('the loupe shows a histogram', (await page.locator('.histo span').count()) === 64);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
} finally {
  await browser.close();
  await editor.close();
}
process.exit(failed() ? 1 : 0);
