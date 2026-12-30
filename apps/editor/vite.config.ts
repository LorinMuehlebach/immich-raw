import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

// URL path the editor is served under, next to Immich (the proxy configs in deploy/ use the same).
// IMMICH_RAW_BASE changes it for the standalone site (GitHub Pages serves a project's site under
// /<repository>/; a site of its own domain is at /).
const BASE = process.env.IMMICH_RAW_BASE ?? '/immich-raw/';
const here = dirname(fileURLToPath(import.meta.url));
const librawDist = resolve(here, '../../packages/libraw/lib');
// The JPEG XL decoder for DNG 1.7 raws (packages/jxl): its worker loads jxl.js and jxl.wasm next to it.
const jxlDist = resolve(here, '../../packages/jxl/lib');
const injectJs = resolve(here, '../../packages/inject/dist/inject.js');
const nodeModules = resolve(here, '../../node_modules');
/**
 * AI masks: the runtimes load from the editor's own origin, unbundled, under names ending in
 * .js (every server knows that MIME type). ONNX Runtime's threads start its loader by URL,
 * so it can't live inside a bundle. The models themselves come from their CDNs.
 */
const aiRuntime: { name: string; path: string }[] = [
  { name: 'ort/ort.webgpu.min.js', path: join(nodeModules, 'onnxruntime-web/dist/ort.webgpu.min.mjs') },
  { name: 'ort/ort-wasm-simd-threaded.asyncify.js', path: join(nodeModules, 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs') },
  { name: 'ort/ort-wasm-simd-threaded.asyncify.wasm', path: join(nodeModules, 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm') },
  { name: 'mediapipe/vision_bundle.js', path: join(nodeModules, '@mediapipe/tasks-vision/vision_bundle.mjs') },
  { name: 'mediapipe/vision_wasm_module_internal.js', path: join(nodeModules, '@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.js') },
  { name: 'mediapipe/vision_wasm_module_internal.wasm', path: join(nodeModules, '@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm') },
];

// Cross-origin isolation. Nothing needs it any more (the editor also works on plain HTTP, where
// browsers ignore these headers), but it keeps the door open for a multi-threaded decoder.
// The production nginx sends the same headers.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const MIME: Record<string, string> = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.map': 'application/json' };

const repoRoot = resolve(here, '../..');

/**
 * The plugin manifest (/immich-raw/plugin.json), read by immich-plugin-loader. The contract is
 * docs/plugin-contract.md in the immich-plugins repository; the loader checks it with the kit's
 * checkManifest. The culler is optional: the editor hides its controls without it.
 */
/**
 * The release, for the loader's status page: IMMICH_RAW_VERSION (the image workflow passes the
 * tag's version), else `git describe` in a checkout, else "dev".
 */
function releaseVersion(): string {
  if (process.env.IMMICH_RAW_VERSION) return process.env.IMMICH_RAW_VERSION;
  try {
    return execFileSync('git', ['describe', '--tags', '--always'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().replace(/^v/, '') || 'dev';
  } catch {
    return 'dev';
  }
}

function manifest(): string {
  return JSON.stringify(
    {
      manifestVersion: 1,
      apiVersion: 1,
      name: 'immich-raw',
      title: 'RAW editor',
      version: releaseVersion(),
      inject: 'inject.js',
      immich: ['3.3', '3.4', '4.0'],
      services: [{ name: 'culler', path: 'culler/', health: 'culler/api/v1/health', optional: true }],
      shortcut: { title: 'RAW editor', url: '' },
    },
    null,
    2,
  );
}

/**
 * The page behind the editor's ⓘ link: our licence and source link, the third-party notices
 * and every licence text from licenses/. Starts with a BOM so browsers read it as UTF-8 even
 * when the server sends no charset.
 */
function licensesText(): string {
  const read = (p: string) => readFileSync(resolve(repoRoot, p), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  const pkg = JSON.parse(read('package.json')) as { repository?: string | { url?: string } };
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const source = repo ? repo.replace(/^git\+/, '').replace(/\.git$/, '') : 'the immich-raw repository';
  const rule = '='.repeat(78);
  const section = (title: string, body: string) => `\n\n${rule}\n${title}\n${rule}\n\n${body}`;
  const texts = readdirSync(resolve(repoRoot, 'licenses'))
    .sort()
    .map((f) => section(`licenses/${f}`, read(`licenses/${f}`)));
  return (
    '﻿' +
    [
      'immich-raw: licences and source code',
      '',
      'immich-raw is free software, licensed under the GNU Affero General Public License v3.0',
      `(full text at the end). Source code: ${source}`,
      section('THIRD-PARTY-NOTICES.md', read('THIRD-PARTY-NOTICES.md')),
      ...texts,
      section('Lensfun lens database (apps/editor/public/lensfun/LICENSE.md)', read('apps/editor/public/lensfun/LICENSE.md')),
      section('LICENSE: immich-raw, GNU Affero General Public License v3.0', read('LICENSE')),
    ].join('\n') +
    '\n'
  );
}

/** The HEIC settings (heic-config.ts) from HEIC_DECODER and LIBHEIF_URL, as the container's nginx writes them. */
function heicConfig(): string {
  return JSON.stringify({ heicDecoder: process.env.HEIC_DECODER ?? 'device', libheifUrl: process.env.LIBHEIF_URL ?? '' });
}

/**
 * Ships libraw-wasm (packages/libraw/lib) unbundled under /immich-raw/libraw/ (it resolves its
 * worker and libraw.wasm relative to itself), the Immich button script as /immich-raw/inject.js
 * and the plugin manifest as /immich-raw/plugin.json.
 */
function staticRuntimeFiles(standalone: boolean): Plugin {
  const files = (): { name: string; path: string }[] => [
    ...readdirSync(librawDist)
      .filter((f) => !f.endsWith('.map') && !f.endsWith('.d.ts'))
      .map((f) => ({ name: `libraw/${f}`, path: join(librawDist, f) })),
    ...readdirSync(jxlDist)
      .filter((f) => /\.(js|wasm)$/.test(f))
      .map((f) => ({ name: `jxl/${f}`, path: join(jxlDist, f) })),
    ...(existsSync(injectJs) && !standalone ? [{ name: 'inject.js', path: injectJs }] : []),
    ...aiRuntime,
  ];
  return {
    name: 'immich-raw-static-runtime',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        if (url === `${BASE}plugin.json`) {
          res.setHeader('Content-Type', 'application/json');
          res.end(manifest());
          return;
        }
        if (url === `${BASE}config.json`) {
          // In the container nginx writes this from the same variables (deploy/nginx.conf.template).
          res.setHeader('Content-Type', 'application/json');
          res.end(heicConfig());
          return;
        }
        if (url === `${BASE}licenses.txt`) {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          for (const [k, v] of Object.entries(isolation)) res.setHeader(k, v);
          res.end(licensesText());
          return;
        }
        const hit = files().find((f) => url === `${BASE}${f.name}`);
        if (!hit) return next();
        // By the served name: the ONNX Runtime and MediaPipe files are .mjs on disk, served as .js.
        res.setHeader('Content-Type', MIME[extname(hit.name)] ?? 'application/octet-stream');
        res.setHeader('Content-Length', statSync(hit.path).size);
        for (const [k, v] of Object.entries(isolation)) res.setHeader(k, v);
        createReadStream(hit.path).pipe(res);
      });
    },
    generateBundle() {
      for (const f of files()) this.emitFile({ type: 'asset', fileName: f.name, source: readFileSync(f.path) });
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: licensesText() });
      if (standalone) {
        // A static site has no proxy to write the HEIC settings: they are fixed at build time.
        this.emitFile({ type: 'asset', fileName: 'config.json', source: heicConfig() });
        return;
      }
      if (!existsSync(injectJs)) this.warn('packages/inject/dist/inject.js missing: run `npm run build -w @immich-raw/inject` first');
      this.emitFile({ type: 'asset', fileName: 'plugin.json', source: manifest() });
    },
  };
}

// `--mode standalone` (npm run build:standalone): the editor without Immich, as a static site
// (apps/editor/src/lib/standalone/mode.ts). Without the Immich button script and plugin manifest.
export default defineConfig(({ mode }) => ({
  base: BASE,
  plugins: [svelte(), staticRuntimeFiles(mode === 'standalone')],
  define: mode === 'standalone' ? { 'import.meta.env.VITE_STANDALONE': JSON.stringify('1') } : {},
  server: {
    port: 5173,
    headers: isolation,
    // Dev: talk to the test Immich (e2e/docker-compose.immich.yml) through the Vite server; the
    // culler is reached through the same nginx.
    proxy: {
      '/api': { target: process.env.IMMICH_URL ?? 'http://127.0.0.1:8088', changeOrigin: false },
      [`${BASE}culler`]: { target: process.env.IMMICH_URL ?? 'http://127.0.0.1:8088', changeOrigin: false },
    },
  },
  preview: { headers: isolation },
  // Pre-bundling would move the encoders away from their .wasm files (found next to the module).
  optimizeDeps: { exclude: ['@jsquash/jpeg', '@jsquash/webp', '@jsquash/avif', '@jsquash/jxl'] },
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
}));
