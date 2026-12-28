// The deployment's HEIC settings, from /immich-raw/config.json: the container fills it in from
// HEIC_DECODER and LIBHEIF_URL (deploy/nginx.conf.template), the dev server from the same
// variables. Without the file (an older proxy, the MCP server's editor) the defaults apply: the
// device's own HEVC decoder only.
import { setHeicSettings, type HeicMode } from '@immich-raw/decoder';

const MODES: readonly HeicMode[] = ['device', 'libheif', 'off'];

let loaded: Promise<void> | null = null;

/** Reads config.json once; later calls wait for the same read. Never rejects. */
export function loadHeicSettings(): Promise<void> {
  loaded ??= (async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}config.json`, { cache: 'no-cache' });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return;
      applyHeicConfig(await res.json());
    } catch {
      // defaults
    }
  })();
  return loaded;
}

/** Takes the HEIC settings out of config.json's content; anything unknown keeps the default. */
export function applyHeicConfig(config: unknown): void {
  if (!config || typeof config !== 'object') return;
  const { heicDecoder, libheifUrl } = config as { heicDecoder?: unknown; libheifUrl?: unknown };
  const mode = typeof heicDecoder === 'string' ? heicDecoder.trim().toLowerCase() : '';
  setHeicSettings({
    ...(MODES.includes(mode as HeicMode) ? { mode: mode as HeicMode } : {}),
    ...(typeof libheifUrl === 'string' && libheifUrl.trim() ? { libheifUrl: libheifUrl.trim() } : {}),
  });
}
