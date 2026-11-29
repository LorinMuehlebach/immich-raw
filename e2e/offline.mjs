// Helpers for probes that run the editor without Immich: the editor's Vite dev server, headless
// Chromium with software WebGL2, a mocked Immich API serving one RAW, and synthetic DNGs.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { buildDng } from '../packages/dng/src/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const repo = join(here, '..');
const editorRoot = join(repo, 'apps', 'editor');

export const ASSET_ID = '11111111-1111-4111-8111-111111111111';

/** The editor's dev server; returns its base URL (…/immich-raw/) and a close function. */
export async function startEditor() {
  const server = await createServer({ root: editorRoot, configFile: join(editorRoot, 'vite.config.ts'), logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  return { base: server.resolvedUrls.local[0], close: () => server.close() };
}

/**
 * Headless Chromium with software WebGL2 (SwiftShader). Headless Ozone and no display
 * variables: under Wayland or X11 (e.g. a VS Code dev container) ANGLE otherwise looks for a
 * window surface and WebGL is off.
 */
export function launch() {
  const env = { ...process.env };
  delete env.WAYLAND_DISPLAY;
  delete env.DISPLAY;
  return chromium.launch({ headless: true, env, args: ['--ozone-platform=headless', '--enable-unsafe-swiftshader'] });
}

/** Immich's asset for the mocked RAW. */
export function mockAsset(raw, name = 'test.dng') {
  return {
    id: ASSET_ID,
    ownerId: 'u',
    owner: { id: 'u', name: 'Test', email: 't@example.com' },
    originalFileName: name,
    originalMimeType: 'image/dng',
    checksum: 'abc',
    type: 'IMAGE',
    isFavorite: false,
    isArchived: false,
    isTrashed: false,
    visibility: 'timeline',
    localDateTime: '2024-06-01T08:00:00.000Z',
    fileCreatedAt: '2024-06-01T08:00:00.000Z',
    fileModifiedAt: '2024-06-01T08:00:00.000Z',
    updatedAt: '2024-06-01T08:00:00.000Z',
    exifInfo: { make: 'Immich-RAW', model: 'Test Camera', fileSizeInByte: raw.length },
    tags: [],
    people: [],
    stack: null,
    hasMetadata: true,
    duration: '0:00:00.00000',
    thumbhash: null,
  };
}

/** Answers the editor's Immich API calls for one RAW; everything else is a 404. */
export async function mockImmich(page, raw, name) {
  const asset = mockAsset(raw, name);
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/users/me') return route.fulfill({ json: { id: 'u', name: 'Test', email: 't@example.com' } });
    if (path === '/api/server/version') return route.fulfill({ json: { major: 3, minor: 4, patch: 0 } });
    if (path === `/api/assets/${ASSET_ID}` && req.method() === 'GET') return route.fulfill({ json: asset });
    if (path === `/api/assets/${ASSET_ID}/metadata`) return route.fulfill({ json: [] });
    if (path === `/api/assets/${ASSET_ID}/original`) return route.fulfill({ body: raw, headers: { 'content-type': 'application/octet-stream' } });
    if (path === '/api/search/metadata') return route.fulfill({ json: { assets: { items: [asset], total: 1, count: 1, nextPage: null, facets: [] }, albums: { items: [], total: 0, count: 0, facets: [] } } });
    if (path === '/api/tags') return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { message: 'not mocked' } });
  });
  return asset;
}

/** Opens the mocked RAW in the editor (?debug exposes it as globalThis.__editor) and waits until it shows. */
export async function openEditor(page, base) {
  await page.goto(`${base}?asset=${ASSET_ID}&debug`);
  await page.waitForFunction(() => globalThis.__editor?.status === 'ready' && globalThis.__editor?.renderer, null, { timeout: 180000 });
}

const BLACK = 512;
const WHITE = 16383;
const XYZ_TO_SRGB = [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252];

/**
 * An RGGB DNG of a "camera" that sees linear sRGB. `rgb(x, y)` gives linear RGB 0..1 per pixel;
 * `meta` adds DNG fields (e.g. opcodeList2).
 */
export async function syntheticDng(width, height, rgb, meta = {}) {
  const data = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = y % 2 === 0 ? (x % 2 === 0 ? 0 : 1) : x % 2 === 0 ? 1 : 2;
      data[y * width + x] = BLACK + Math.round(Math.min(1, Math.max(0, rgb(x, y)[c])) * (WHITE - BLACK));
    }
  }
  const dng = await buildDng(
    {
      make: 'Immich-RAW',
      model: 'Test Camera',
      uniqueCameraModel: 'Immich-RAW Test Camera',
      software: 'immich-raw e2e',
      orientation: 1,
      colorMatrix1: XYZ_TO_SRGB,
      calibrationIlluminant1: 21,
      asShotNeutral: [1, 1, 1],
      dateTime: '2024:06:01 08:00:00',
      exif: { dateTimeOriginal: '2024:06:01 08:00:00', exposureTime: 1 / 250, fNumber: 4, iso: 100 },
      ...meta,
    },
    { kind: 'cfa', width, height, data, patternWidth: 2, patternHeight: 2, pattern: [0, 1, 1, 2], black: [BLACK, BLACK, BLACK, BLACK], white: WHITE },
  );
  return Buffer.from(dng);
}

/** Reports checks; `failed()` is how many went wrong. */
export function checker() {
  let failed = 0;
  return {
    check(name, ok, detail = '') {
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`);
      if (!ok) failed++;
    },
    failed: () => failed,
  };
}
