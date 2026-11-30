// The cull view (?review=<key>) against a mocked Immich: five captures (a RAW + JPEG pair in one
// stack, a marked dark photo, a photo the user marked, a kept one, a plain one), the keys, keep,
// mark, trash and undo, stacking by hand as an Immich stack. First without the culler (its API
// answers 404: marks come from tags), then with a mocked culler: a stack is one place (← → between
// photos, ↑ ↓ through the stack in its column), the AI filters, B (make best), Auto cull in one
// step and its Undo, taking a shot out (O), stacking by hand (Ctrl+G) and taking a stack apart.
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

// ---- the mocked culler (on once `cullerOn`)
let cullerOn = false;
const verdict = (groupId, frameId, role, reason, rank, size, closeCall) => ({ groupId, frameId, role, reason, rank, groupSize: size, pinned: false, closeCall, metrics: {} });
// DSC3, DSC4, DSC5 are one stack: DSC4 best, DSC3 runner-up, DSC5 set aside (blur); a close call.
const lookup = {
  [id(5)]: verdict('g1', id(5), 'best', null, 1, 3, true),
  [id(4)]: verdict('g1', id(4), 'runner-up', null, 2, 3, true),
  [id(6)]: { ...verdict('g1', id(6), 'rejected', 'blur', 3, 3, true), metrics: { sharpPct: 41, evVsBest: 0.1, sharpOn: 'photo' } },
};
const runs = { 'r-best': { id: 'r-best', status: 'done', dryRun: false, summary: { changes: 1 }, report: { groups: [], singles: [] } } };
let runNo = 0;
/** A culler run on the mocked stack g1: its edits change the lookup as the culler would. */
function cullRun(body) {
  const edits = body.edits ?? { remove: [], join: {} };
  for (const f of edits.remove) delete lookup[f];
  for (const f of Object.keys(edits.join)) lookup[f] = verdict('g1', f, 'runner-up', null, 9, 0, false);
  const members = Object.values(lookup).filter((v) => v.groupId === 'g1');
  if (members.length < 2) for (const v of members) delete lookup[v.frameId];
  members.sort((x, y) => x.rank - y.rank).forEach((v, k) => Object.assign(v, { rank: k + 1, groupSize: members.length }));
  const rid = `r-${++runNo}`;
  runs[rid] = { id: rid, status: 'done', dryRun: false, summary: { photos: 6, frames: 5, groups: 1, changes: 2, marked: { dark: 1 } }, report: { edits: { ignored: [] } } };
  return rid;
}
async function culler(route, method, path, body) {
  if (!cullerOn) return route.fulfill({ status: 404, json: {} });
  const p = path.replace(/^.*\/culler\/api\/v1/, '');
  if (p === '/me') return route.fulfill({ json: { ok: true, tagRoot: ROOT, eyes: true, people: true, owner: 'u' } });
  if (p === '/assets/lookup') return route.fulfill({ json: { items: Object.fromEntries(body.ids.filter((a) => lookup[a]).map((a) => [a, lookup[a]])), marks: {} } });
  if (p === '/groups/g1/best') {
    calls.push(['best', body.assetId]);
    for (const v of Object.values(lookup)) if (v.role === 'best') [v.role, v.rank] = ['runner-up', 2];
    Object.assign(lookup[body.assetId], { role: 'best', reason: null, rank: 1, pinned: true });
    return route.fulfill({ json: { runId: 'r-best' } });
  }
  if (p === '/runs' && method === 'POST') {
    calls.push(['run', body]);
    return route.fulfill({ json: { runId: cullRun(body) } });
  }
  const undo = /^\/runs\/([^/]+)\/undo$/.exec(p);
  if (undo) {
    calls.push(['undo', undo[1]]);
    runs['r-undo'] = { id: 'r-undo', status: 'done', dryRun: false, summary: { changes: 2, notes: [] }, report: null };
    return route.fulfill({ json: { runId: 'r-undo' } });
  }
  const run = /^\/runs\/([^/?]+)$/.exec(p);
  if (run && runs[run[1]]) return route.fulfill({ json: runs[run[1]] });
  return route.fulfill({ status: 404, json: { message: `culler: not mocked ${method} ${p}` } });
}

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
  const handler = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const body = req.postDataJSON?.() ?? null;
    const live = () => assets.filter((a) => !trashed.has(a.id));
    if (path.includes('/culler/')) return culler(route, method, path, body);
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
    if (path === '/api/stacks' && method === 'POST') {
      calls.push(['stack', body.assetIds]);
      return route.fulfill({ json: { id: 'stack-new', primaryAssetId: body.assetIds[0], assets: [] } });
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
  };
  await page.route('**/api/**', handler);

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
  check('without the culler: no AI filters and no Auto cull', (await page.getByRole('button', { name: /^Close calls/ }).count()) === 0 && (await page.getByRole('button', { name: /Auto cull/ }).count()) === 0);
  // Stacking by hand without the culler: an Immich stack, the shot on show in front.
  await page.keyboard.press('g');
  await page.locator('.cell').nth(1).click();
  await page.locator('.cell').nth(2).click({ modifiers: ['Control'] });
  await page.keyboard.press('Control+g');
  await page.waitForFunction(() => /Stacked/.test(document.querySelector('.notice')?.textContent ?? ''), null, { timeout: 15000 });
  const made = calls.find((c) => c[0] === 'stack');
  check('Ctrl+G stacks the chosen photos in Immich', made?.[1]?.[0] === id(3) && made[1].length === 2, JSON.stringify(made));

  // ---- With the culler (AI).
  cullerOn = true;
  const ai = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  ai.on('pageerror', (e) => console.error('page error:', e.message));
  await ai.addInitScript(
    ([key, ids]) => {
      localStorage.setItem(`immich-raw.export.${key}`, JSON.stringify({ ids, context: 'timeline', expected: ids.length, returnPath: '/photos', createdAt: Date.now() }));
    },
    ['k2', [id(2), id(3), id(4), id(5), id(6)]],
  );
  await ai.route('**/api/**', handler);
  await ai.goto(`${editor.base}?review=k2`);
  await ai.locator('.cell').first().waitFor({ timeout: 60000 });
  const aiCount = async (label) => Number(await ai.getByRole('button', { name: new RegExp(`^${label}`) }).locator('.n').innerText());
  const cellNames = async () => ai.locator('.cell').evaluateAll((cs) => cs.map((c) => c.getAttribute('aria-label')));
  const settle = async (text) => ai.waitForFunction((t) => new RegExp(t).test(document.querySelector('.notice')?.textContent ?? ''), text, { timeout: 15000 });
  check('a stack is one place in the grid, its best in front', (await ai.locator('.cell').count()) === 3 && (await ai.locator('.cell.pile .b.stack', { hasText: '▣ 1/3' }).count()) === 1, JSON.stringify(await cellNames()));
  check('AI filters: close calls and set aside', (await aiCount('Close calls')) === 3 && (await aiCount('Set aside by AI')) === 1);
  await ai.keyboard.press('End');
  check('on a stack, its column lists the shots, best first', (await ai.locator('.stackcol .shot').count()) === 3 && /DSC4/.test((await ai.locator('.stackcol .shot').first().getAttribute('aria-label')) ?? ''));
  await ai.keyboard.press('ArrowDown');
  const down = await ai.locator('.stackcol .shot.current').getAttribute('aria-label');
  check('↓ goes to the next shot of the stack, and the grid shows it', /^2 of 3: DSC3/.test(down ?? '') && (await ai.locator('.cell.current .b.stack').innerText()) === '▣ 2/3', down);
  const gridWidth = async () => (await ai.locator('main.grid').boundingBox())?.width;
  const inStackWidth = await gridWidth();
  await ai.keyboard.press('ArrowLeft');
  check('on a photo in no stack the stack column stays open (empty), the grid keeps its size', (await ai.locator('.stackcol.empty').count()) === 1 && (await gridWidth()) === inStackWidth, { inStackWidth, single: await gridWidth() });
  await ai.keyboard.press('ArrowRight');
  check('← → leave the stack and come back to the shot last looked at', /DSC3/.test((await ai.locator('.cell.current').getAttribute('aria-label')) ?? ''));
  await ai.keyboard.press('s');
  check('S opens the stacks: every shot', (await ai.locator('.cell').count()) === 5);
  await ai.keyboard.press('s');

  // In the grid, why a shot wasn't the best is on it.
  await ai.keyboard.press('s');
  const whyText = await ai.locator('.cell[aria-label*="DSC5"] .b.ai').innerText();
  check("the grid says why a shot wasn't the best", /not sharp · 41 %/.test(whyText), whyText);
  await ai.keyboard.press('s');
  // Compare in a stack: the best stays on the left, ↑ ↓ change the right; the analysis under both.
  await ai.keyboard.press('c');
  const paneNames = async () => ai.locator('.stage .pane .fname').allInnerTexts();
  const before = await paneNames();
  await ai.keyboard.press('ArrowDown');
  const after = await paneNames();
  await ai.keyboard.press('ArrowUp');
  await ai.keyboard.press('ArrowUp');
  const top = await paneNames();
  const rows = await ai.locator('.stage .pane').nth(1).locator('.analysis dd.bad').allInnerTexts();
  check('compare in a stack: the best on the left, ↓ ↑ change the right only', before.join() === 'DSC4.JPG,DSC3.JPG' && after.join() === 'DSC4.JPG,DSC5.JPG' && top.join() === 'DSC4.JPG,DSC3.JPG', { before, after, top });
  await ai.keyboard.press('ArrowDown');
  const badRows = await ai.locator('.stage .pane').nth(1).locator('.analysis dd.bad').allInnerTexts();
  check("compare shows the analysis, the deciding measurement in red", (await ai.locator('.stage .pane .analysis').count()) === 2 && badRows.some((t) => /41 % of best/.test(t)), { rows, badRows });
  const heights = await ai.locator('.stage .pane .frame').evaluateAll((fs) => fs.map((f) => Math.round(f.getBoundingClientRect().height)));
  check('both photos in compare have the same height', heights.length === 2 && heights[0] === heights[1] && heights[0] > 100, heights);
  // R: compare against the shot on the right; it goes left, the old one right.
  await ai.keyboard.press('r');
  const swapped = await paneNames();
  await ai.keyboard.press('ArrowDown');
  const afterSwap = await paneNames();
  await ai.keyboard.press('c');
  await ai.keyboard.press('c');
  const reopened = await paneNames();
  check('R compares against another shot; compare opens on the best again', swapped.join() === 'DSC5.JPG,DSC4.JPG' && afterSwap.join() === 'DSC5.JPG,DSC3.JPG' && reopened[0] === 'DSC4.JPG', { swapped, afterSwap, reopened });
  const leftThumb = await ai.locator('.stackcol .shot.left').getAttribute('aria-label');
  const rightThumb = await ai.locator('.stackcol .shot.current').getAttribute('aria-label');
  check('the stack column shows which shots are compared, left and right', /DSC4/.test(leftThumb ?? '') && /DSC3/.test(rightThumb ?? '') && (await ai.locator('.stackcol .side-tag').count()) === 2, { leftThumb, rightThumb });
  await ai.keyboard.press('z');
  await ai.keyboard.press('ArrowDown');
  const zoom = await ai.locator('.stage .pane .frame img').evaluateAll((is) => is.map((i) => i.style.transform));
  check('a zoom stays on when the shot changes', zoom.length === 2 && zoom.every((t) => t === 'scale(3)'), zoom);
  await ai.keyboard.press('z');
  await ai.keyboard.press('ArrowUp');
  if (reopened[1] !== 'DSC5.JPG') await ai.keyboard.press('ArrowDown');
  await ai.keyboard.press('g');
  await ai.keyboard.press('ArrowUp');
  // B on the set-aside shot (DSC5, the last of the stack) makes it the best.
  await ai.keyboard.press('Space');
  await ai.keyboard.press('ArrowDown');
  await ai.locator('.ai-head').waitFor({ timeout: 10000 });
  const head = await ai.locator('.ai-head').innerText();
  await ai.keyboard.press('b');
  await settle('Made the best');
  check('B makes the shot the best of its stack', /Rejected: not sharp/.test(head) && calls.some((c) => c[0] === 'best' && c[1] === id(6)), head);
  await ai.keyboard.press('g');
  check('the grid shows the new best on the stack', /DSC5/.test((await ai.locator('.cell.pile').getAttribute('aria-label')) ?? ''));

  // Auto cull: one applied run with the options, then Undo.
  await ai.getByRole('button', { name: '✦ Auto cull' }).click();
  await settle('Auto cull:');
  const auto = calls.findLast((c) => c[0] === 'run')?.[1];
  check('Auto cull stacks and marks in one applied run of the selection', auto?.dryRun === false && auto.scope.ids.length === 5 && !!auto.options && /1 marked for deletion/.test(await ai.locator('.notice').innerText()), JSON.stringify(auto));
  await ai.getByRole('button', { name: 'Undo' }).click();
  await settle('Undone');
  check('Undo takes the run back', calls.some((c) => c[0] === 'undo' && c[1] === `r-${runNo}`));

  // O: the shot on show leaves its stack (the culler remembers it).
  await ai.locator('.cell.pile').click();
  await ai.keyboard.press('ArrowDown');
  const outName = await ai.locator('.stackcol .shot.current').getAttribute('aria-label');
  await ai.keyboard.press('o');
  await settle('out of its stack');
  const out = calls.findLast((c) => c[0] === 'run')?.[1];
  check('O takes the shot out of its stack', out?.edits?.remove?.length === 1 && (await ai.locator('.cell').count()) === 4 && (await ai.locator('.stackcol .shot').count()) === 0, JSON.stringify({ outName, edits: out?.edits }));

  // Ctrl+G: the single photo DSC2 joins the stack.
  await ai.locator('.cell').nth(1).click();
  await ai.locator('.cell.pile').click({ modifiers: ['Control'] });
  check('Ctrl-click chooses photos', (await ai.locator('.cell.chosen').count()) === 2);
  await ai.keyboard.press('Control+g');
  await settle('Stacked');
  const joined = calls.findLast((c) => c[0] === 'run')?.[1];
  check('Ctrl+G adds the chosen photo to the stack', JSON.stringify(Object.keys(joined?.edits?.join ?? {})) === JSON.stringify([id(3)]) && (await ai.locator('.cell.pile .b.stack').innerText()).endsWith('/3'), JSON.stringify(joined?.edits));

  // Unstack: the whole stack taken apart.
  await ai.locator('.cell.pile').click();
  await ai.getByRole('button', { name: 'Unstack' }).click();
  await settle('apart');
  const apart = calls.findLast((c) => c[0] === 'run')?.[1];
  check('Unstack takes every shot out', apart?.edits?.remove?.length === 3 && (await ai.locator('.cell.pile').count()) === 0 && (await ai.locator('.cell').count()) === 5, JSON.stringify(apart?.edits));
  if (process.argv[2]) await ai.screenshot({ path: process.argv[2] });
} finally {
  await browser.close();
  await editor.close();
}
process.exit(failed() ? 1 : 0);
