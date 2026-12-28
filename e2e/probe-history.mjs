// History kept across visits: edit and save a RAW, open it again (a new page), and the history goes
// on from where it was saved, back to the photo before its first edit; a second visit's steps add
// to it. Saves to Immich: the edit, its history and JPEG, and the stack they made, are removed at
// the end. Pick a RAW with no edit and no stack.
// Usage: node e2e/probe-history.mjs <out-dir> [filename-part]   (default: nikon-z7)
//   IMMICH_URL, INSECURE=1 as in smoke.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { API_BASE, PAGE_BASE, browserArgs, expectedConsoleError, loginOnPageOrigin } from './insecure.mjs';

const [outDir, namePart = 'nikon-z7'] = process.argv.slice(2);
if (!outDir) {
  console.error('Usage: node e2e/probe-history.mjs <out-dir> [filename-part]');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const LOGIN = { email: 'admin@example.com', password: 'raw-editor-e2e' };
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
const api = async (method, path, data) => {
  const r = await context.request.fetch(`${API_BASE}/api${path}`, { method, ...(data ? { data } : {}) });
  return r.status() === 204 ? null : r.json().catch(() => null);
};
const found = await api('POST', '/search/metadata', { originalFileName: namePart, size: 10 });
const raw = found?.assets?.items?.find((a) => /\.(arw|nef|cr3|raf|dng)$/i.test(a.originalFileName) && !a.isTrashed);
if (!raw) throw new Error('seed the instance first: node e2e/seed.mjs <samples>');
const metadata = async () => (await api('GET', `/assets/${raw.id}/metadata`)) ?? [];
const value = async (key) => (await metadata()).find((i) => i.key === key)?.value ?? null;
const keysBefore = new Set((await metadata()).map((i) => i.key));
const stackBefore = (await api('GET', `/assets/${raw.id}`))?.stack ?? null;
if (keysBefore.has('raw-editor.recipe') || stackBefore) throw new Error(`${raw.originalFileName} has an edit or a stack: pick another RAW`);
const made = new Set();

try {
  const page = await context.newPage();
  const errors = [];
  // 502: the culler (optional) isn't running.
  page.on('console', (m) => m.type() === 'error' && !expectedConsoleError(m.text()) && !/status of 502/.test(m.text()) && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const open = async () => {
    await page.goto(`${PAGE_BASE}/immich-raw/?asset=${raw.id}&debug`);
    await page.waitForFunction(() => globalThis.__editor?.status === 'ready', null, { timeout: 240000 });
    await page.waitForTimeout(800);
  };
  const ed = (fn, arg) => page.evaluate(fn, arg);
  const history = () =>
    ed(() => {
      const e = globalThis.__editor;
      return { labels: e.historySteps.map((s) => s.label), index: e.historyIndex, exposure: e.recipe.basic.exposure, contrast: e.recipe.basic.contrast };
    });
  const set = async (label, v) => {
    const input = page.locator(`input[aria-label="${label}"]`).first();
    await input.fill(String(v));
    await input.press('Enter');
    await page.waitForTimeout(300);
  };
  const save = async () => {
    const ok = await ed(() => globalThis.__editor.save());
    const render = (await value('raw-editor.recipe'))?.render?.assetId;
    if (render) made.add(render);
    return ok;
  };

  // ---- first visit: two edits, saved
  await open();
  await set('Exposure', 0.7);
  await set('Contrast', 25);
  const first = await history();
  check('first visit: Open and two steps', first.labels.length === 3 && first.labels[0] === 'Open', first);
  check('first save', await save(), { error: await ed(() => globalThis.__editor.error), notice: await ed(() => globalThis.__editor.notice) });
  const stored = await value('raw-editor.steps');
  check('the history is stored with the edit', stored?.schema === 1 && stored.count === 3 && stored.index === 2 && typeof stored.gz === 'string', { ...stored, gz: stored?.gz?.length });

  // ---- second visit (a new page): the history goes on
  await open();
  const second = await history();
  check('opening again shows the saved history, no extra step', JSON.stringify(second.labels) === JSON.stringify(first.labels) && second.index === 2, second);
  check('the edit is the saved one', second.exposure === 0.7 && second.contrast === 25, second);
  await set('Exposure', -0.3);
  check('second save', await save());
  check('the second visit adds to the stored history', (await value('raw-editor.steps'))?.count === 4);

  // ---- third visit: back to the photo before its first edit, in the History panel
  await open();
  const third = await history();
  check('three visits later, every step is there', third.labels.length === 4 && third.labels[0] === 'Open' && third.index === 3, third);
  await page.locator('button.toggle', { hasText: /^\W*History\s*$/ }).click();
  await page.locator('.step', { hasText: /^\s*Open\s*$/ }).click();
  await page.waitForTimeout(500);
  const back = await history();
  check('clicking Open goes back to the unedited photo', back.index === 0 && back.exposure === 0 && back.contrast === 0, back);
  await page.screenshot({ path: join(outDir, 'history-back-to-open.png') });
  await ed(() => globalThis.__editor.redo());
  await page.waitForTimeout(300);
  const redo = await history();
  check('redo goes forward again', redo.index === 1 && redo.exposure === 0.7, redo);
  const titles = await page.locator('.step').evaluateAll((b) => b.map((x) => x.getAttribute('title')));
  check('steps carry their time', titles.every((t) => !!t), { titles });

  // ---- a save without the history (an older version, elsewhere): the saved edit becomes a step
  const recipe = await value('raw-editor.recipe');
  await api('PUT', `/assets/${raw.id}/metadata`, { items: [{ key: 'raw-editor.recipe', value: { ...recipe, basic: { ...recipe.basic, exposure: 1.5 } } }] });
  await open();
  const elsewhere = await history();
  check('an edit saved without its history is added as a step', elsewhere.labels.length === 5 && elsewhere.labels[4] === 'Open (saved edit)' && elsewhere.exposure === 1.5 && elsewhere.index === 4, elsewhere);

  check('no console errors', errors.length === 0, { errors: errors.slice(0, 5) });
} finally {
  // Put the RAW back: the keys this made, its JPEGs, the stack they made.
  for (const i of await metadata()) if (!keysBefore.has(i.key)) await api('DELETE', `/assets/${raw.id}/metadata/${encodeURIComponent(i.key)}`);
  const now = (await api('GET', `/assets/${raw.id}`))?.stack;
  if (now?.id) await api('DELETE', `/stacks/${now.id}`);
  if (made.size) await api('DELETE', '/assets', { ids: [...made], force: true });
  await browser.close();
  writeFileSync(join(outDir, 'probe-history.json'), JSON.stringify(results, null, 2));
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
