// Serves the built editor to the headless browser, the way Immich's proxy does in production:
// the editor under /immich-raw/, Immich's API under /api (forwarded to IMMICH_URL), the culler
// under /immich-raw/culler. Listens on 127.0.0.1 only: it is for this process's own browser. The
// page sends the caller's API key itself, so nothing here can reach Immich without a key.
import { createReadStream, statSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { extname, resolve, sep } from 'node:path';

export const BASE = '/immich-raw/';

const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8',
  '.cube': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

/** The file under `root` a URL path names, or null (outside it, or a folder). */
export function fileFor(root: string, urlPath: string): string | null {
  if (!urlPath.startsWith(BASE)) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.slice(BASE.length));
  } catch {
    return null;
  }
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = resolve(root, rel);
  return file.startsWith(resolve(root) + sep) ? file : null;
}

function forward(target: URL, req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? '/', target);
  const headers = { ...req.headers, host: target.host };
  delete headers.origin;
  delete headers.referer;
  delete headers.cookie;
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const out = send(url, { method: req.method, headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  out.on('error', (e) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
    res.end(`Cannot reach Immich: ${e.message}`);
  });
  req.pipe(out);
}

/** Starts the host; resolves to the editor's URL (http://127.0.0.1:<port>/immich-raw/). */
export async function startHost(editorDist: string, immichUrl: string): Promise<{ url: string; server: Server }> {
  const target = new URL(`${immichUrl}/`);
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path.startsWith('/api/') || path.startsWith(`${BASE}culler/`)) return forward(target, req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    const file = fileFor(editorDist, path);
    let size = -1;
    try {
      if (file) size = statSync(file).isFile() ? statSync(file).size : -1;
    } catch {
      size = -1;
    }
    if (!file || size < 0) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'content-length': size, 'cache-control': 'no-cache', ...ISOLATION });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}${BASE}`, server };
}
