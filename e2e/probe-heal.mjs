// Spot removal (Q) on a small synthetic DNG, against a mocked Immich API (no Immich, no sample RAWs):
// a dark dot on a grey, lightly textured field. Clicking the dot heals it (in the export too); the
// source can be dragged; Delete and undo work; taking the spot off leaves the photo as decoded.
// Then Remove (AI) on the same dot, with the real inpainting model (MI-GAN, 28 MB): downloaded
// from Hugging Face, or read from MIGAN_ONNX=<path to migan_pipeline_v2.onnx> to run offline.
// Last, Red Eye: its panel, and that it leaves the grey dot alone.
// On a phone (390 x 844, touch): the Heal tab, a tap, a pinch.
// Usage: node e2e/probe-heal.mjs [screenshot.png [phone.png]]   (needs `npx playwright-core install chromium` once)
import { readFileSync } from 'node:fs';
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
  if (process.env.MIGAN_ONNX) {
    const model = readFileSync(process.env.MIGAN_ONNX);
    await context.route('**/migan_pipeline_v2.onnx', (route) => route.fulfill({ status: 200, body: model, headers: { 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' } }));
  }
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

  /** Mean red, green and blue (0..255) on screen of a patch of the field, away from the dot. */
  const onScreen = async () => {
    const [x, y] = await at(0.2, 0.2);
    const png = await page.screenshot({ clip: { x: x - 10, y: y - 10, width: 20, height: 20 } });
    return ed(async (b64) => {
      const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      c.drawImage(bmp, 0, 0);
      const { data } = c.getImageData(0, 0, bmp.width, bmp.height);
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i++) if (i % 4 < 3) sum[i % 4] += data[i];
      return sum.map((v) => v / (data.length / 4));
    }, png.toString('base64'));
  };
  const sameOnScreen = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 3);

  const before = await dotAndRing();
  const screenBefore = await onScreen();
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
  const screenHealed = await onScreen();
  check('the photo on screen stays as it was around the first spot', sameOnScreen(screenBefore, screenHealed), JSON.stringify({ screenBefore, screenHealed }));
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
  // The preview after the drag healed only what changed; it must match healing it all again.
  const proxyDiff = await ed(() => {
    const r = globalThis.__editor.renderer;
    const gl = r.gl;
    const read = () => {
      const t = r.proxy;
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      const out = new Float32Array(t.width * t.height * 4);
      gl.readPixels(0, 0, t.width, t.height, gl.RGBA, gl.FLOAT, out);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { out, w: t.width };
    };
    const a = read();
    const recipe = JSON.parse(JSON.stringify(globalThis.__editor.recipe));
    r.buildProxy(r.cpuSource, recipe);
    const b = read();
    let max = 0;
    let at = null;
    for (let i = 0; i < a.out.length; i++) {
      const d = Math.abs(a.out[i] - b.out[i]);
      if (d > max) (max = d), (at = [Math.floor(i / 4) % a.w, Math.floor(i / 4 / a.w)]);
    }
    return { max, at };
  });
  check('a dragged spot previews as if healed from scratch', proxyDiff.max < 1e-6, JSON.stringify(proxyDiff));
  await ed(() => globalThis.__editor.undo());
  const undone = await ed(() => ({ ...globalThis.__editor.recipe.spots[0] }));
  check('undo puts the source back', undone.sy === s.sy, JSON.stringify(undone));

  await page.keyboard.press('Delete');
  await settle();
  const afterDelete = await ed(() => ({ has: 'spots' in globalThis.__editor.recipe, sel: globalThis.__editor.spotSel }));
  check('Delete removes the selected spot (and the field)', !afterDelete.has && afterDelete.sel === null, JSON.stringify(afterDelete));
  const screenBack = await onScreen();
  check('and after the last spot goes', sameOnScreen(screenBefore, screenBack), JSON.stringify({ screenBefore, screenBack }));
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

  // Remove (AI): the same dot, painted over by the model.
  await ed(() => globalThis.__editor.clearSpots());
  await page.keyboard.press('q');
  await settle();
  await page.getByRole('radio', { name: 'Remove (AI)' }).click();
  await page.mouse.click(px, py);
  await settle(300);
  const rs = await ed(() => JSON.parse(JSON.stringify(globalThis.__editor.recipe.spots ?? [])));
  check('Remove (AI) adds a spot without a source', rs.length === 1 && rs[0].mode === 'remove' && rs[0].sx === rs[0].x && rs[0].sy === rs[0].y, JSON.stringify(rs));
  check('a Remove spot shows no source circle', (await page.locator('svg.heal circle.source').count()) === 0);
  const t0 = Date.now();
  let asked = false;
  for (;;) {
    const dialog = page.locator('[role=alertdialog] button', { hasText: 'Download' });
    if (await dialog.isVisible().catch(() => false)) {
      asked = true;
      await dialog.click();
    }
    const st = await ed(() => JSON.parse(JSON.stringify(globalThis.__editor.fills.status)));
    const states = Object.values(st).map((x) => x.state);
    if (!states.length || states.includes('failed') || Date.now() - t0 > 180000) {
      check('the model fills the spot', !states.length, JSON.stringify(st));
      break;
    }
    await settle(300);
  }
  console.log(`Remove (AI): ${((Date.now() - t0) / 1000).toFixed(1)} s${asked ? ' (asked to download)' : ''}`);
  const removed = await dotAndRing();
  check('the export no longer shows the dot (Remove)', Math.abs(removed.dot - removed.ring) < 8, JSON.stringify(removed));
  // Feather and opacity don't run the model again.
  await ed(() => globalThis.__editor.setSpotSetting({ opacity: 50 }, true));
  await ed(() => globalThis.__editor.requestRender());
  await settle(200);
  check('opacity changes no fill', Object.keys(await ed(() => JSON.parse(JSON.stringify(globalThis.__editor.fills.status)))).length === 0);
  const half = await dotAndRing();
  check('at 50 % opacity the dot shows half', half.dot < removed.dot - 10 && half.dot > before.dot + (removed.dot - before.dot) * 0.3, JSON.stringify({ before, removed, half }));
  await ed(() => globalThis.__editor.setSpotSetting({ mode: 'heal' }, true));
  const healedNow = await ed(() => ({ ...globalThis.__editor.recipe.spots[0] }));
  check('switching to Heal gives the spot a source', healedNow.mode === 'heal' && Math.hypot(healedNow.sx - healedNow.x, healedNow.sy - healedNow.y) >= 2 * healedNow.r, JSON.stringify(healedNow));
  // Red Eye: a spot without a source, with Pupil Size and Darken; it leaves a grey dot alone (not red).
  await ed(() => globalThis.__editor.clearSpots());
  await ed(() => (globalThis.__editor.spotSel = null));
  await settle();
  await page.getByRole('radio', { name: 'Red Eye' }).click();
  check('Red Eye shows Pupil Size and Darken', (await page.getByText('Pupil Size').count()) > 0 && (await page.getByText('Darken').count()) > 0);
  const greyBefore = await dotAndRing();
  await page.mouse.click(px, py);
  await settle(800);
  const es = await ed(() => JSON.parse(JSON.stringify(globalThis.__editor.recipe.spots ?? [])));
  check('Red Eye adds a spot without a source', es.length === 1 && es[0].mode === 'redeye' && es[0].sx === es[0].x && es[0].pupil === 50 && es[0].darken === 50, JSON.stringify(es));
  check('a Red Eye spot shows no source circle', (await page.locator('svg.heal circle.source').count()) === 0);
  const greyAfter = await dotAndRing();
  check('Red Eye leaves a dot that is not red alone', Math.abs(greyAfter.dot - greyBefore.dot) < 1, JSON.stringify({ greyBefore, greyAfter }));
  await ed(() => globalThis.__editor.setSpotSetting({ darken: 80 }, true));
  check('Darken is saved on the spot', (await ed(() => globalThis.__editor.recipe.spots[0].darken)) === 80);
  // A drag on the zoomed photo pans it and adds no spot.
  await ed(() => globalThis.__editor.clearSpots());
  await ed(() => globalThis.__editor.toggleZoom(0.3, 0.3));
  await settle(800);
  await page.mouse.move(px - 100, py);
  await page.mouse.down();
  await page.mouse.move(px + 50, py + 30, { steps: 8 });
  await page.mouse.up();
  await settle();
  check('a drag on the zoomed photo adds no spot', (await ed(() => globalThis.__editor.spots.length)) === 0);
  await ed(() => globalThis.__editor.setZoom(false));
  await page.keyboard.press('Escape');
  await settle();

  // A phone: Heal is a tab; a tap adds a spot; a pinch doesn't.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const pp = await phone.newPage();
  pp.on('pageerror', (e) => console.error('page error (phone):', e.message));
  await mockImmich(pp, raw);
  await openEditor(pp, editor.base);
  await pp.waitForTimeout(1500);
  const healTab = pp.locator('nav.tabs button', { hasText: 'Heal' });
  check('phones have a Heal tab', (await healTab.count()) === 1);
  await healTab.tap();
  await pp.waitForTimeout(500);
  check('the Heal tab opens Spot Removal', (await pp.evaluate(() => globalThis.__editor.tool)) === 'heal' && (await pp.getByRole('radio', { name: 'Red Eye' }).isVisible()));
  const pc = await pp.locator('.frame:not(.hidden) > canvas').first().boundingBox();
  await pp.touchscreen.tap(pc.x + pc.width / 2, pc.y + pc.height / 2);
  await pp.waitForTimeout(800);
  check('a tap adds a spot', (await pp.evaluate(() => globalThis.__editor.spots.length)) === 1);
  check('the tab counts it', (await healTab.textContent()).includes('(1)'));
  // Two fingers down and apart (CDP touch events: Playwright's touchscreen has no pinch).
  const cdp = await phone.newCDPSession(pp);
  const mx = pc.x + pc.width * 0.3;
  const my = pc.y + pc.height / 2;
  const pts = (d) => [{ x: mx - d, y: my, id: 1 }, { x: mx + d, y: my, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pts(20)[0]] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(20) });
  for (const d of [30, 45, 60]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(d) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pp.waitForTimeout(800);
  const afterPinch = await pp.evaluate(() => ({ n: globalThis.__editor.spots.length, zoom: globalThis.__editor.zoom.on }));
  check('a pinch zooms and adds no spot', afterPinch.n === 1 && afterPinch.zoom, JSON.stringify(afterPinch));
  await pp.evaluate(() => globalThis.__editor.setZoom(false));
  await pp.waitForTimeout(500);
  if (process.argv[3]) await pp.screenshot({ path: process.argv[3] });
  await phone.close();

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
