// Spot removal (Q) on a small synthetic DNG, against a mocked Immich API (no Immich, no sample RAWs):
// a dark dot on a grey, lightly textured field. Clicking the dot heals it (in the export too); the
// source can be dragged; Delete and undo work; taking the spot off leaves the photo as decoded.
// Usage: node e2e/probe-heal.mjs [screenshot.png]   (needs `npx playwright-core install chromium` once)
import { checker, launch, mockImmich, openEditor, startEditor, syntheticDng } from './offline.mjs';

const W = 600;
const H = 400;
const DOT = { x: W / 2, y: H / 2, r: 10 };
const raw = await syntheticDng(W, H, (x, y) => {
  const v = 0.18 + 0.01 * Math.sin(x * 0.3) * Math.cos(y * 0.25) - (Math.hypot(x - DOT.x, y - DOT.y) < DOT.r ? 0.15 : 0);
  return [v, v, v];
});

const editor = await startEditor();
const browser = await launch();
const { check, failed } = checker();
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await mockImmich(page, raw);
  await openEditor(page, editor.base);
  await page.waitForTimeout(1500);
  const settle = (ms = 500) => page.waitForTimeout(ms);
  const ed = (f, arg) => page.evaluate(f, arg);

  /** Mean green (0..255) of the full export inside the dot, and in a ring around it. */
  const dotAndRing = () =>
    ed(async () => {
      const e = globalThis.__editor;
      const p = await e.renderer.exportPixels(JSON.parse(JSON.stringify(e.recipe)), await e.session.full(), { space: 'srgb', bits: 8 });
      const cx = p.width / 2;
      const cy = p.height / 2;
      let din = 0;
      let nin = 0;
      let dring = 0;
      let nring = 0;
      for (let y = 0; y < p.height; y++)
        for (let x = 0; x < p.width; x++) {
          const d = Math.hypot(x - cx, y - cy);
          const g = p.data[(y * p.width + x) * 4 + 1];
          if (d < 6) (din += g), nin++;
          else if (d > 30 && d < 40) (dring += g), nring++;
        }
      return { dot: din / nin, ring: dring / nring };
    });

  const canvas = page.locator('.frame:not(.hidden) > canvas').first();
  const at = async (fx, fy) => {
    const box = await canvas.boundingBox();
    return [box.x + box.width * fx, box.y + box.height * fy];
  };

  const before = await dotAndRing();
  check('the dot is there to start with', before.ring - before.dot > 40, JSON.stringify(before));

  await page.keyboard.press('q');
  await settle();
  const tool = await ed(() => globalThis.__editor.tool);
  check('Q opens Spot Removal', tool === 'heal' && (await page.getByText('Spot Removal').count()) > 0 && (await page.locator('svg.heal').count()) === 1, tool);

  for (let i = 0; i < 7; i++) await page.keyboard.press(']');
  const r0 = await ed(() => globalThis.__editor.spotDefaults.r);
  check('] makes the next spot bigger', Math.abs(r0 - 0.015 * 1.15 ** 7) < 0.002, r0);

  const [px, py] = await at(0.5, 0.5);
  await page.mouse.click(px, py);
  await settle(800);
  const spots = await ed(() => JSON.parse(JSON.stringify(globalThis.__editor.recipe.spots ?? [])));
  const s = spots[0];
  check('a click adds a spot where it was clicked', spots.length === 1 && Math.abs(s.x - 0.5) < 0.01 && Math.abs(s.y - H / W / 2) < 0.01 && Math.abs(s.r - r0) < 1e-4, JSON.stringify(spots));
  check('its source is beside it, not on it', s && Math.hypot(s.sx - s.x, s.sy - s.y) >= 2 * s.r, JSON.stringify(s));

  const healed = await dotAndRing();
  check('the export no longer shows the dot', Math.abs(healed.dot - healed.ring) < 6, JSON.stringify(healed));

  // Drag the source circle 40 px to the side.
  const src = await page.locator('svg.heal circle.source').boundingBox();
  if (src) {
    const sx0 = src.x + src.width / 2;
    const sy0 = src.y + src.height / 2;
    await page.mouse.move(sx0, sy0);
    await page.mouse.down();
    await page.mouse.move(sx0, sy0 + 40, { steps: 6 });
    await page.mouse.up();
    await settle();
  }
  const moved = await ed(() => ({ ...globalThis.__editor.recipe.spots[0] }));
  check('dragging the dashed circle moves the source only', src && moved.sy > s.sy + 0.01 && moved.x === s.x && moved.y === s.y, JSON.stringify({ src, moved }));
  await ed(() => globalThis.__editor.undo());
  const undone = await ed(() => ({ ...globalThis.__editor.recipe.spots[0] }));
  check('undo puts the source back', undone.sy === s.sy, JSON.stringify(undone));

  await page.keyboard.press('Delete');
  await settle();
  const afterDelete = await ed(() => ({ has: 'spots' in globalThis.__editor.recipe, sel: globalThis.__editor.spotSel }));
  check('Delete removes the selected spot (and the field)', !afterDelete.has && afterDelete.sel === null, JSON.stringify(afterDelete));
  const back = await dotAndRing();
  check('without spots the photo is as decoded again', Math.abs(back.dot - before.dot) < 1 && Math.abs(back.ring - before.ring) < 1, JSON.stringify({ before, back }));

  await ed(() => globalThis.__editor.undo());
  check('undo brings the spot back', (await ed(() => globalThis.__editor.recipe.spots?.length ?? 0)) === 1);
  await ed(() => {
    globalThis.__editor.undo();
    globalThis.__editor.undo();
  });
  check('undo before the first spot leaves no spots field', !(await ed(() => 'spots' in globalThis.__editor.recipe)));

  await ed(() => globalThis.__editor.redo());
  await page.keyboard.press('Escape');
  await settle();
  check('Escape leaves the tool', (await ed(() => globalThis.__editor.tool)) === 'edit');
  if (process.argv[2]) {
    await page.keyboard.press('q');
    await settle();
    await page.screenshot({ path: process.argv[2] });
  }
} finally {
  await browser.close();
  await editor.close();
}
if (failed()) {
  console.error(`${failed()} check(s) failed`);
  process.exit(1);
}
