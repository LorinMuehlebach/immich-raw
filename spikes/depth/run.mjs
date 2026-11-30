// node spikes/depth/run.mjs <image url path under the repo> <out.png> [side] [crop x0,y0,x1,y1]
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };
const server = await createServer({ root: here, configFile: false, logLevel: 'error', server: { port: 0, host: '127.0.0.1', headers: isolation, fs: { allow: [repo] } }, optimizeDeps: { exclude: ['onnxruntime-web'] } });
await server.listen();
const env = { ...process.env };
delete env.WAYLAND_DISPLAY;
delete env.DISPLAY;
const browser = await chromium.launch({ headless: true, env, args: ['--ozone-platform=headless'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => typeof globalThis.__run === 'function', null, { timeout: 60000 });
  const crop = process.argv[5]?.split(',').map(Number);
  const ortBase = `/@fs${join(repo, 'node_modules', 'onnxruntime-web', 'dist')}/`;
  const r = await page.evaluate(([u, s, c, o]) => globalThis.__run(u, s, c, o), [`/@fs${join(repo, process.argv[2])}`, Number(process.argv[4] ?? 518), crop, ortBase]);
  writeFileSync(process.argv[3], Buffer.from(r.png, 'base64'));
  delete r.png;
  console.log(JSON.stringify(r));
} finally {
  await browser.close();
  await server.close();
}
