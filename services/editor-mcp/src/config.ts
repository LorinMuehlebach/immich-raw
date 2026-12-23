// Settings, from the command line (--name value) or the environment (RAW_MCP_*).
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '../../..');

export type GpuBackend = 'egl' | 'vulkan';

/** Chromium's flags for each way of rendering WebGL. */
export function chromiumGpuArgs(gpu: GpuBackend | null): string[] {
  if (gpu === 'egl') return ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl'];
  if (gpu === 'vulkan') return ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan'];
  return ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'];
}

/** --gpu's value: nothing / true / vulkan -> vulkan, egl -> egl; unset or false -> null. */
export function parseGpu(value: string | undefined): GpuBackend | null {
  const v = (value ?? '').trim().toLowerCase();
  if (['', '0', 'false', 'no', 'off'].includes(v)) return null;
  if (['1', 'true', 'yes', 'on', 'vulkan'].includes(v)) return 'vulkan';
  if (v === 'egl') return 'egl';
  throw new Error(`--gpu: vulkan or egl, not "${value}"`);
}

export interface Config {
  /** 'stdio': one agent, the key from IMMICH_API_KEY. 'http': many, each with its own key. */
  transport: 'stdio' | 'http';
  /** Immich, as the server reaches it (no trailing slash), e.g. http://immich:2283. */
  immichUrl: string;
  /** The culler's API base (…/api/v1); by default behind Immich's proxy at /immich-raw/culler. */
  cullerUrl: string;
  /** stdio only: the agent's Immich API key. */
  apiKey: string | null;
  /** The built editor (apps/editor/dist), served to the headless browser. */
  editorDist: string;
  /** A running editor to use instead (the Vite dev server: http://127.0.0.1:5173/immich-raw/). */
  editorUrl: string | null;
  host: string;
  port: number;
  /** HTTP path of the MCP endpoint. */
  path: string;
  /** Development tools: screenshots of the editor, evaluate in its page, run the checks. stdio only. */
  dev: boolean;
  /**
   * Render on the machine's GPU instead of SwiftShader (software, on the CPU): through ANGLE on
   * Vulkan ('vulkan', the default) or on EGL/OpenGL ES ('egl', for drivers without Vulkan).
   */
  gpu: GpuBackend | null;
  /** Skip the check that the GPU renders the version fixtures like their goldens (gpu-check.ts). */
  gpuUnchecked: boolean;
  /** Photos kept open per API key (each holds a decoded RAW: up to ~2.4 GB at 61 MP). */
  maxPhotos: number;
  /** Minutes without a call after which an API key's browser context is closed. */
  idleMinutes: number;
  /** How long opening a photo may take, seconds (download + decode on a CPU can be slow). */
  openTimeout: number;
}

function args(argv: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) continue;
    const [k, v] = a.slice(2).split('=', 2) as [string, string | undefined];
    if (v !== undefined) out.set(k, v);
    else if (argv[i + 1] && !argv[i + 1]!.startsWith('--')) out.set(k, argv[++i]!);
    else out.set(k, 'true');
  }
  return out;
}

export const USAGE = `immich-raw MCP server: agents edit and cull photos in Immich with an Immich API key.

  node services/editor-mcp/src/main.ts [options]

  --transport stdio|http   stdio (default): one agent, key from IMMICH_API_KEY.
                           http: any agent, sending its key as x-api-key or Authorization: Bearer.
  --immich-url URL         Immich (IMMICH_URL), default http://127.0.0.1:8088
  --culler-url URL         culler API (RAW_MCP_CULLER_URL), default <immich-url>/immich-raw/culler/api/v1
  --editor-url URL         use a running editor, e.g. the Vite dev server http://127.0.0.1:5173/immich-raw/
  --editor-dist DIR        the built editor, default apps/editor/dist (npm run build)
  --host H --port N        http: where to listen (default 127.0.0.1:8790)
  --path P                 http: MCP endpoint path (default /mcp)
  --dev                    development tools (stdio only)
  --gpu [vulkan|egl]       render on the GPU instead of SwiftShader (vulkan if no value). At start
                           the server checks that it renders the edit-version fixtures like their
                           goldens, and stops if it doesn't or if Chromium can't use the GPU
  --gpu-unchecked          with --gpu: skip that check
  --max-photos N           photos open at once per key (default 3)
  --idle-minutes N         close an idle key's browser context (default 30)
  --open-timeout S         seconds to open a photo (default 600)
`;

export function loadConfig(argv = process.argv.slice(2), env = process.env): Config {
  const a = args(argv);
  const get = (flag: string, name: string) => a.get(flag) ?? env[name];
  const num = (flag: string, name: string, def: number) => {
    const v = Number(get(flag, name) ?? def);
    if (!Number.isFinite(v) || v <= 0) throw new Error(`--${flag}: expected a positive number`);
    return v;
  };
  const transport = get('transport', 'RAW_MCP_TRANSPORT') ?? 'stdio';
  if (transport !== 'stdio' && transport !== 'http') throw new Error('--transport: stdio or http');
  const immichUrl = (get('immich-url', 'IMMICH_URL') ?? 'http://127.0.0.1:8088').replace(/\/+$/, '');
  const flag = (f: string, name: string) => ['1', 'true', 'yes'].includes(String(get(f, name) ?? '').toLowerCase());
  const dev = flag('dev', 'RAW_MCP_DEV');
  if (dev && transport === 'http') throw new Error('--dev works with --transport stdio only: its tools run code and read files on this machine.');
  const editorDist = resolve(get('editor-dist', 'RAW_MCP_EDITOR_DIST') ?? resolve(REPO_ROOT, 'apps/editor/dist'));
  const editorUrl = get('editor-url', 'RAW_MCP_EDITOR_URL') ?? null;
  if (!editorUrl && !existsSync(resolve(editorDist, 'index.html'))) {
    throw new Error(`No built editor in ${editorDist}: run \`npm run build\` first, or pass --editor-url.`);
  }
  return {
    transport,
    immichUrl,
    cullerUrl: (get('culler-url', 'RAW_MCP_CULLER_URL') ?? `${immichUrl}/immich-raw/culler/api/v1`).replace(/\/+$/, ''),
    apiKey: env.IMMICH_API_KEY?.trim() || null,
    editorDist,
    editorUrl: editorUrl ? editorUrl.replace(/\/?$/, '/') : null,
    host: get('host', 'RAW_MCP_HOST') ?? '127.0.0.1',
    port: num('port', 'RAW_MCP_PORT', 8790),
    path: get('path', 'RAW_MCP_PATH') ?? '/mcp',
    dev,
    gpu: parseGpu(get('gpu', 'RAW_MCP_GPU')),
    gpuUnchecked: flag('gpu-unchecked', 'RAW_MCP_GPU_UNCHECKED'),
    maxPhotos: num('max-photos', 'RAW_MCP_MAX_PHOTOS', 3),
    idleMinutes: num('idle-minutes', 'RAW_MCP_IDLE_MINUTES', 30),
    openTimeout: num('open-timeout', 'RAW_MCP_OPEN_TIMEOUT', 600),
  };
}
