#!/usr/bin/env node
// immich-raw MCP server. stdio: one agent, IMMICH_API_KEY. http: any agent with its own Immich API
// key (x-api-key or Authorization: Bearer). See services/editor-mcp/README.md.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Authenticator, keyFromHeaders } from './auth.ts';
import { Browsers } from './browser.ts';
import { USAGE, loadConfig, type Config } from './config.ts';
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

  if (cfg.transport === 'stdio') {
    if (!cfg.apiKey) {
      console.error('Set IMMICH_API_KEY to an Immich API key (Immich: Account Settings → API Keys).');
      process.exit(2);
    }
    const caller = await auth.verify({ key: cfg.apiKey, header: 'x-api-key' });
    log(`stdio, as ${caller.email} on ${cfg.immichUrl}; editor ${editorUrl}${cfg.dev ? '; dev tools on' : ''}`);
    const server = buildServer({ cfg, caller, browsers });
    await server.connect(new StdioServerTransport());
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
