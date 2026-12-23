// --gpu checks itself before the server takes requests: it renders the edit-version fixtures
// (packages/recipe/src/fixtures/versions/) in this server's own Chromium, with its GPU flags, and
// compares them with the goldens SwiftShader rendered (e2e/versions-harness/golden/), as
// e2e/probe-versions.mjs does. GPU drivers differ: on Mesa's radeonsi through EGL the tone stage
// came out up to 11/255 off, while Vulkan on the same GPU matched. An agent's save must look like
// the editor's, so a GPU that doesn't match isn't used.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { REPO_ROOT } from './config.ts';

/** Largest difference allowed per 16 x 16 block mean, 0..255: probe-versions' TOLERANCE. */
export const TOLERANCE = 1;

export interface FixtureResult {
  version: number;
  name: string;
  /** Largest block difference from the golden, 0..255; Infinity when the sizes differ. */
  diff: number;
}

/** Compares rendered block thumbnails with a golden (width, height, then block means). */
export function compareThumbs(rendered: Record<string, number[]>, golden: Record<string, number[]>, version: number): FixtureResult[] {
  return Object.keys(golden).map((name) => {
    const a = rendered[name];
    const b = golden[name]!;
    const diff = !a || a.length !== b.length ? Infinity : Math.max(...a.map((x, i) => Math.abs(x - b[i]!)));
    return { version, name, diff };
  });
}

/**
 * Renders every version's fixtures in `page`'s browser and compares them with the goldens.
 * `page` must be fresh: it is pointed at the harness.
 */
export async function checkRenderFidelity(page: Page): Promise<FixtureResult[]> {
  const harness = join(REPO_ROOT, 'e2e/versions-harness');
  const fixtures = join(REPO_ROOT, 'packages/recipe/src/fixtures/versions');
  if (!existsSync(harness)) throw new Error(`The render check needs the repository's e2e/versions-harness (not found under ${REPO_ROOT}).`);
  const { createServer } = await import('vite');
  // Vite's cache in the temp folder: the repository may be read-only (the Docker image runs as node).
  const server = await createServer({ root: harness, configFile: false, logLevel: 'error', cacheDir: join(tmpdir(), 'immich-raw-mcp-vite'), server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  try {
    await page.goto(server.resolvedUrls!.local[0]!);
    await page.waitForFunction(() => typeof (globalThis as { __renderStored?: unknown }).__renderStored === 'function', null, { timeout: 120_000 });
    const results: FixtureResult[] = [];
    for (const f of readdirSync(fixtures).sort()) {
      const v = Number(/^v(\d+)\.json$/.exec(f)?.[1]);
      if (!v) continue;
      const golden = join(harness, 'golden', `v${v}.json`);
      if (!existsSync(golden)) continue;
      const stored = JSON.parse(readFileSync(join(fixtures, f), 'utf8')) as Record<string, unknown>;
      const rendered = await page.evaluate((s) => (globalThis as unknown as { __renderStored: (x: unknown) => Promise<Record<string, number[]>> }).__renderStored(s), stored);
      results.push(...compareThumbs(rendered, JSON.parse(readFileSync(golden, 'utf8')), v));
    }
    if (!results.length) throw new Error('The render check found no fixtures with goldens.');
    return results;
  } finally {
    await server.close();
  }
}
