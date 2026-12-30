// Standalone mode (mode.ts): the page's requests to Immich's API go to the local stand-in
// (local-api.ts) instead of the network. Both the SDK and the editor's own fetches (originals,
// previews) call the page's fetch when they run, so replacing it covers them all. Workers keep
// the network's fetch; none of them calls Immich in standalone mode (the culler is off).
import { apiBaseUrl } from '../immich/api.ts';
import { createLocalApi, type LocalApi } from './local-api.ts';
import { localStore, type LocalStore } from './store.ts';

let installed = false;

/** Answers this page's requests to Immich's API from `store` (this browser's, by default). */
export function installLocalApi(store: LocalStore = localStore()): void {
  if (installed) return;
  installed = true;
  const api = createLocalApi(store);
  const network = globalThis.fetch.bind(globalThis);
  const prefix = new URL(apiBaseUrl(), location.href).pathname.replace(/\/$/, '');
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin || (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`))) return network(input, init);
    return answer(api, url, prefix, input, init);
  };
}

async function answer(api: LocalApi, url: URL, prefix: string, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  signal?.throwIfAborted();
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  const raw = init?.body ?? (input instanceof Request && method !== 'GET' && method !== 'HEAD' ? await input.text() : null);
  let body: unknown = null;
  if (typeof raw === 'string' && raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = null;
    }
  }
  return api(method, url.pathname.slice(prefix.length), url.searchParams, body);
}
