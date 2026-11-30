// node spikes/denoise/run.mjs <out-prefix> [iso] [tile]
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
  const ortBase = `/@fs${join(repo, 'node_modules', 'onnxruntime-web', 'dist')}/`;
  const img = `/@fs${join(repo, 'docs/images/masks/ai-landscape.jpg')}`;
  const r = await page.evaluate(([u, o, iso, tile]) => globalThis.__run(u, o, 768, 512, tile, iso), [img, ortBase, Number(process.argv[3] ?? 3200), Number(process.argv[4] ?? 256)]);
  writeFileSync(`${process.argv[2]}-noisy.png`, Buffer.from(r.noisyPng, 'base64'));
  writeFileSync(`${process.argv[2]}-denoised.png`, Buffer.from(r.outPng, 'base64'));
  delete r.noisyPng;
  delete r.outPng;
  console.log(JSON.stringify(r));
} finally {
  await browser.close();
  await server.close();
}
