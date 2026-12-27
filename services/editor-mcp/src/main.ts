#!/usr/bin/env node
// immich-raw MCP server. stdio: one agent, IMMICH_API_KEY. http: any agent with its own Immich API
// key (x-api-key or Authorization: Bearer). See services/editor-mcp/README.md.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Authenticator, keyFromHeaders } from './auth.ts';
import { Browsers } from './browser.ts';
import { USAGE, loadConfig, type Config } from './config.ts';
import { TOLERANCE, checkRenderFidelity } from './gpu-check.ts';
import { startHost } from './host.ts';
import { ImmichError } from './immich.ts';
import { buildServer } from './server.ts';

const log = (...a: unknown[]) => console.error('[immich-raw-mcp]', ...a);

async function main(): Promise<void> {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    process.stdout.write(USAGE);
    return;
  }
  let cfg: Config;
  try {
    cfg = loadConfig();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    console.error(USAGE);
    process.exit(2);
  }
  const auth = new Authenticator(cfg.immichUrl);
  const editorUrl = cfg.editorUrl ?? (await startHost(cfg.editorDist, cfg.immichUrl)).url;
  const browsers = new Browsers(cfg, editorUrl);
  const stop = async () => {
    await browsers.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
  // Chromium falls back to SwiftShader without a word when it can't use the GPU: say which it got,
  // and with --gpu stop rather than run 10x slower than asked.
  const renderer = await browsers.renderer();
  log(`WebGL renders with ${renderer}`);
  if (cfg.gpu && /swiftshader|no webgl/i.test(renderer)) {
    console.error(
      `--gpu ${cfg.gpu}: Chromium can't use the GPU (it got ${renderer}). It needs read/write access to /dev/dri/renderD* (the render or video group; in Docker: --device /dev/dri and --group-add with that group's id) and Mesa's drivers (or the vendor's). Try --gpu ${cfg.gpu === 'egl' ? 'vulkan' : 'egl'}, or leave out --gpu for software rendering.`,
    );
    await browsers.shutdown();
    process.exit(2);
  }
  if (cfg.gpu && !cfg.gpuUnchecked) {
    const started = Date.now();
    const results = await browsers.scratchPage(checkRenderFidelity);
    const off = results.filter((r) => !(r.diff <= TOLERANCE));
    const worst = results.reduce((a, b) => (b.diff > a.diff ? b : a));
    if (off.length) {
      console.error(
        `--gpu ${cfg.gpu}: this GPU doesn't render edits like the editor's reference (SwiftShader): ` +
          off.map((r) => `v${r.version} ${r.name} off by ${r.diff.toFixed(2)}/255`).join(', ') +
          ` (allowed: ${TOLERANCE}). ${cfg.gpu === 'egl' ? 'Try --gpu vulkan' : 'Try --gpu egl'}, leave out --gpu for software rendering, or --gpu-unchecked to use it anyway.`,
      );
      await browsers.shutdown();
      process.exit(2);
    }
    log(`GPU check: ${results.length} edit-version fixtures render like their goldens (worst ${worst.diff.toFixed(2)}/255, ${Date.now() - started} ms)`);
  }

  if (cfg.transport === 'stdio') {
    if (!cfg.apiKey) {
      console.error('Set IMMICH_API_KEY to an Immich API key (Immich: Account Settings → API Keys).');
      process.exit(2);
    }
    const caller = await auth.verify({ key: cfg.apiKey, header: 'x-api-key' });
    log(`stdio, as ${caller.email} on ${cfg.immichUrl}; editor ${editorUrl}${cfg.dev ? '; dev tools on' : ''}`);
    const server = buildServer({ cfg, caller, browsers });
    await server.connect(new StdioServerTransport());
    // The client is gone (it exited or crashed): stop, with Chromium, rather than run on orphaned.
    process.stdin.on('end', () => void stop());
    process.stdin.on('close', () => void stop());
    return;
  }

  const httpServer = createServer((req, res) => void handle(req, res));
  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/health') return send(res, 200, { ok: true });
    if (path !== cfg.path) return send(res, 404, { message: 'not found' });
    const cred = keyFromHeaders(req.headers);
    if (!cred) return send(res, 401, { message: 'Send your Immich API key as x-api-key or Authorization: Bearer <key>.' }, { 'www-authenticate': 'Bearer realm="immich"' });
    let caller;
    try {
      caller = await auth.verify(cred);
    } catch (e) {
      const status = e instanceof ImmichError && e.status === 401 ? 401 : 502;
      return send(res, status, { message: e instanceof Error ? e.message : String(e) });
    }
    // Stateless: a server per request, bound to this caller. What lasts between requests (open
    // photos) lives in Browsers, per key.
    const server = buildServer({ cfg, caller, browsers });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (e) {
      log('request failed:', e);
      if (!res.headersSent) send(res, 500, { message: 'internal error' });
    }
  }

  httpServer.listen(cfg.port, cfg.host, () => {
    log(`http on http://${cfg.host}:${cfg.port}${cfg.path}, Immich ${cfg.immichUrl}; editor ${editorUrl}`);
    if (cfg.host !== '127.0.0.1' && cfg.host !== 'localhost') log('Not on localhost: put it behind HTTPS (keys travel in a header).');
  });
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
