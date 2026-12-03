// One headless Chromium for the whole server, one isolated browser context per API key (its own
// storage, cache and models: callers never see each other's photos), and one editor page per open
// photo. Each page is the real editor opened with ?agent; the server talks to it through
// globalThis.__rawAgent (apps/editor/src/lib/agent/bridge.svelte.ts).
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import type { AgentBridge } from '../../../apps/editor/src/lib/agent/protocol.ts';
import { keyId } from './auth.ts';
import { chromiumGpuArgs, type Config } from './config.ts';
import type { Caller } from './immich.ts';

type Bridge = AgentBridge;

/** A photo open in its own editor page. */
export class Photo {
  readonly console: string[] = [];
  lastUsed = Date.now();
  /** The stored edit as Immich had it when the page opened it (or last saved it): see save. */
  fingerprint = '';
  private queue: Promise<unknown> = Promise.resolve();
  readonly page: Page;
  readonly assetId: string;
  readonly copyId: string | null;

  constructor(page: Page, assetId: string, copyId: string | null) {
    this.page = page;
    this.assetId = assetId;
    this.copyId = copyId;
    page.on('console', (m) => this.log(`${m.type()}: ${m.text()}`));
    page.on('pageerror', (e) => this.log(`page error: ${e.message}`));
  }

  private log(line: string): void {
    this.console.push(line.length > 2000 ? `${line.slice(0, 2000)}…` : line);
    if (this.console.length > 300) this.console.splice(0, this.console.length - 300);
  }

  /** Runs `f` after everything asked of this page before (one thing at a time per photo). */
  run<T>(f: () => Promise<T>): Promise<T> {
    this.lastUsed = Date.now();
    const next = this.queue.then(f, f);
    this.queue = next.catch(() => {});
    return next;
  }

  /** Calls a bridge method in the page. */
  call<K extends keyof Bridge>(name: K, ...args: Parameters<Bridge[K]>): Promise<Awaited<ReturnType<Bridge[K]>>> {
    return this.run(
      () =>
        this.page.evaluate(
          async ([n, a]) => {
            const bridge = (globalThis as unknown as { __rawAgent?: Record<string, (...x: unknown[]) => unknown> }).__rawAgent;
            if (!bridge) throw new Error('The editor page has no agent bridge (is the editor built from this checkout?).');
            return bridge[n]!(...a);
          },
          [name, args] as [string, unknown[]],
        ) as Promise<Awaited<ReturnType<Bridge[K]>>>,
    );
  }
}

class Workspace {
  readonly photos = new Map<string, Photo>();
  lastUsed = Date.now();
  readonly context: BrowserContext;
  constructor(context: BrowserContext) {
    this.context = context;
  }
}

const photoKey = (assetId: string, copyId: string | null) => `${assetId}:${copyId ?? ''}`;

export class Browsers {
  private browser: Promise<Browser> | null = null;
  private readonly workspaces = new Map<string, Promise<Workspace>>();
  private heavyQueue: Promise<unknown> = Promise.resolve();
  private readonly sweep: ReturnType<typeof setInterval>;
  private readonly cfg: Config;
  private readonly editorUrl: string;

  constructor(cfg: Config, editorUrl: string) {
    this.cfg = cfg;
    this.editorUrl = editorUrl;
    this.sweep = setInterval(() => void this.closeIdle(), 60_000);
    this.sweep.unref();
  }

  private launch(): Promise<Browser> {
    const env = { ...process.env };
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    const extra = (process.env.RAW_MCP_CHROMIUM_ARGS ?? '').split(/\s+/).filter(Boolean);
    this.browser ??= chromium.launch({ headless: true, env, args: [...chromiumGpuArgs(this.cfg.gpu), '--ozone-platform=headless', ...extra] }).then((b) => {
      b.on('disconnected', () => {
        this.browser = null;
        this.workspaces.clear();
      });
      return b;
    });
    return this.browser;
  }

  private workspace(caller: Caller): Promise<Workspace> {
    const id = keyId(`${caller.header}:${caller.key}`);
    let ws = this.workspaces.get(id);
    if (!ws) {
      ws = (async () => {
        const browser = await this.launch();
        // In memory only: the key never reaches the disk, and closing the context forgets it.
        const context = await browser.newContext({
          // Agents get their pictures from preview, so the on-screen view stays small (every edit
          // renders it too, on the CPU with SwiftShader). --dev screenshots want the real layout.
          viewport: this.cfg.dev ? { width: 1400, height: 900 } : { width: 900, height: 600 },
          extraHTTPHeaders: caller.header === 'authorization' ? { authorization: `Bearer ${caller.key}` } : undefined,
        });
        if (caller.header === 'x-api-key') {
          await context.addInitScript((key) => {
            try {
              localStorage.setItem('raw-editor.apiKey', key);
            } catch {
              // no storage: the editor then asks for a key and the open fails with that message
            }
          }, caller.key);
        }
        return new Workspace(context);
      })();
      this.workspaces.set(id, ws);
      ws.catch(() => this.workspaces.delete(id));
    }
    return ws.then((w) => {
      w.lastUsed = Date.now();
      return w;
    });
  }

  /** The open photo, or null. */
  async find(caller: Caller, assetId: string, copyId: string | null): Promise<Photo | null> {
    const ws = await this.workspace(caller);
    return ws.photos.get(photoKey(assetId, copyId)) ?? null;
  }

  /**
   * Opens the photo in an editor page (or returns the page it is open in). `reload` opens it
   * again (after rebuilding the editor; unsaved changes come back as the editor's draft).
   */
  async open(caller: Caller, assetId: string, copyId: string | null, opts: { reload?: boolean } = {}): Promise<{ photo: Photo; opened: boolean }> {
    const ws = await this.workspace(caller);
    const key = photoKey(assetId, copyId);
    const have = ws.photos.get(key);
    if (have && !opts.reload) return { photo: have, opened: false };
    if (have) {
      ws.photos.delete(key);
      await have.page.close().catch(() => {});
    }
    // Room for it: the photo used longest ago closes (its unsaved changes stay as a draft).
    while (ws.photos.size >= this.cfg.maxPhotos) {
      const oldest = [...ws.photos.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0]!;
      ws.photos.delete(oldest[0]);
      await oldest[1].page.close().catch(() => {});
    }
    const page = await ws.context.newPage();
    const photo = new Photo(page, assetId, copyId);
    ws.photos.set(key, photo);
    try {
      const q = new URLSearchParams({ asset: assetId });
      if (copyId) q.set('copy', copyId);
      q.set('agent', '');
      if (this.cfg.dev) q.set('debug', '');
      const timeout = this.cfg.openTimeout * 1000;
      await page.goto(`${this.editorUrl}?${q}`, { timeout });
      await page.waitForFunction(() => '__rawAgent' in globalThis, null, { timeout: 60_000 });
      await photo.call('waitReady', timeout);
      return { photo, opened: true };
    } catch (e) {
      ws.photos.delete(key);
      await page.close().catch(() => {});
      throw e;
    }
  }

  async close(caller: Caller, assetId: string, copyId: string | null): Promise<boolean> {
    const ws = await this.workspace(caller);
    const key = photoKey(assetId, copyId);
    const photo = ws.photos.get(key);
    if (!photo) return false;
    ws.photos.delete(key);
    await photo.page.close().catch(() => {});
    return true;
  }

  async openPhotos(caller: Caller): Promise<Photo[]> {
    return [...(await this.workspace(caller)).photos.values()];
  }

  private rendererInfo: Promise<string> | null = null;

  /** Runs `f` on a page of a throwaway context of this browser (no key, nothing kept). */
  async scratchPage<T>(f: (page: Page) => Promise<T>): Promise<T> {
    const context = await (await this.launch()).newContext();
    try {
      return await f(await context.newPage());
    } finally {
      await context.close();
    }
  }

  /** What WebGL renders with in this browser, e.g. "ANGLE (AMD, Vulkan 1.4 (AMD Radeon 780M Graphics (RADV PHOENIX)), radv)". */
  renderer(): Promise<string> {
    this.rendererInfo ??= this.scratchPage((page) =>
      page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return 'no WebGL2';
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      }),
    );
    this.rendererInfo.catch(() => (this.rendererInfo = null));
    return this.rendererInfo;
  }

  /** Saves and exports render at full size (GBs of memory): one at a time across all callers. */
  heavy<T>(f: () => Promise<T>): Promise<T> {
    const next = this.heavyQueue.then(f, f);
    this.heavyQueue = next.catch(() => {});
    return next;
  }

  private async closeIdle(): Promise<void> {
    const limit = Date.now() - this.cfg.idleMinutes * 60_000;
    for (const [id, wsP] of this.workspaces) {
      const ws = await wsP.catch(() => null);
      if (!ws) continue;
      const busy = [...ws.photos.values()].some((p) => p.lastUsed > limit);
      if (ws.lastUsed > limit || busy) continue;
      this.workspaces.delete(id);
      await ws.context.close().catch(() => {});
    }
  }

  async shutdown(): Promise<void> {
    clearInterval(this.sweep);
    const b = this.browser;
    this.browser = null;
    this.workspaces.clear();
    if (b) await (await b).close().catch(() => {});
  }
}
